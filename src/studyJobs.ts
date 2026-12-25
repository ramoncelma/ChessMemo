import { ensureEngineCacheLoaded, lookupEval, type CachedEval } from "./engineCache";
import { getLichessToken, getSettings } from "./settings";
import type { Study } from "./types";
import {
  computeStudyWeights,
  ExplorerAuthError,
  RETRY_AFTER_MS,
  weightsSignature,
  WEIGHTS_VERSION,
  type WeightsResult,
} from "./weights";

// Background work per study: explorer weights and Stockfish scores. Each kind of
// job runs for one study at a time and at most once per session for the same
// inputs, so editing or reloading never loops against the API.

export interface JobStatus {
  done: number;
  total: number;
}

type Kind = "weights" | "evals";

const status = new Map<string, JobStatus>();
const listeners = new Set<() => void>();
const attempted = new Map<string, string>();
const chains: Record<Kind, Promise<void>> = {
  weights: Promise.resolve(),
  evals: Promise.resolve(),
};
let authFailed = false;

export function subscribeJobs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const getJobStatus = (kind: Kind, studyId: string) =>
  status.get(`${kind}:${studyId}`) ?? null;

// Adding up a repertoire while its first numbers arrive would show too little.
export const coverageReady = (study: Study) =>
  study.weightsVersion !== undefined || !getJobStatus("weights", study.id);

// The explorer rejected the token (revoked or mistyped).
export const explorerAuthFailed = () => authFailed;

function notify() {
  for (const fn of listeners) fn();
}

// Forget what was tried this session: a manual refresh or a new token.
export function resetJobs(kind: Kind): void {
  for (const k of [...attempted.keys()])
    if (k.startsWith(`${kind}:`)) attempted.delete(k);
  if (kind === "weights") authFailed = false;
  notify();
}

function schedule(
  kind: Kind,
  study: Study,
  inputs: string,
  // `stale`: the inputs changed meanwhile, and another job is waiting to replace this one.
  run: (report: (s: JobStatus) => void, stale: () => boolean) => Promise<void>,
): void {
  const id = `${kind}:${study.id}`;
  if (attempted.get(id) === inputs) return;
  attempted.set(id, inputs);
  const stale = () => attempted.get(id) !== inputs;
  chains[kind] = chains[kind].then(async () => {
    if (stale()) return;
    try {
      await run((s) => {
        status.set(id, s);
        notify();
      }, stale);
    } catch (err) {
      if (err instanceof ExplorerAuthError) authFailed = true;
      else console.warn(`${kind} job failed`, err);
    } finally {
      status.delete(id);
      notify();
    }
  });
}

export function needsWeights(study: Study): boolean {
  return (
    study.weightsVersion !== WEIGHTS_VERSION ||
    study.lichessFiltersSignature !== weightsSignature() ||
    study.lines.some((l) => l.weight === undefined)
  );
}

export function scheduleWeights(
  study: Study,
  apply: (studyId: string, result: WeightsResult) => void,
): void {
  if (!getLichessToken() || study.lines.length === 0 || !needsWeights(study)) return;
  const inputs = `${weightsSignature()}|${study.lines.map((l) => l.id).join()}`;
  schedule("weights", study, inputs, async (report, stale) => {
    report({ done: 0, total: 0 });
    const result = await computeStudyWeights(study, {
      onProgress: (done, total) => report({ done, total }),
      onPartial: (partial) => apply(study.id, partial),
      stop: stale,
    });
    if (result.signature === weightsSignature()) apply(study.id, result);
    if (result.gaveUp)
      setTimeout(() => {
        if (!stale()) attempted.delete(`weights:${study.id}`);
      }, RETRY_AFTER_MS);
  });
}

export function scheduleEvals(
  study: Study,
  apply: (studyId: string, evals: Map<string, CachedEval>) => void,
): void {
  const todo = study.lines.filter(
    (l) => l.moves.length > 0 && l.evalCp === undefined && l.evalMate === undefined,
  );
  if (todo.length === 0) return;
  const inputs = `${getSettings().localEngine}|${todo.map((l) => l.id).join()}`;
  schedule("evals", study, inputs, async (report) => {
    await ensureEngineCacheLoaded();
    const evals = new Map<string, CachedEval>();
    let failures = 0;
    for (const [i, line] of todo.entries()) {
      report({ done: i, total: todo.length });
      const r = await lookupEval(line.moves.at(-1)!.fenAfter, {
        priority: "background",
      });
      if (r) evals.set(line.id, r);
      else if (++failures >= 5) break; // offline or blocked: try next session
    }
    if (evals.size > 0) apply(study.id, evals);
  });
}
