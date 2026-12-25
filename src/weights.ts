import { get } from "idb-keyval";
import { isRare } from "./coverage";
import { normSan, positionKey, type Side } from "./chessUtil";
import { PersistentCache } from "./persistentCache";
import { politeFetch, RequestQueue, type Priority } from "./requestQueue";
import { getLichessToken, getSettings } from "./settings";
import type { Study, Wdb } from "./types";

// Lichess opening-explorer client plus the per-line "encounter probability".
//
// Two sources: "gm" (/masters) and "lichess" (/lichess, filtered by the user's
// speeds / ratings / years). Both need a personal API token.

// Bump when stored weights must be recomputed. Cached positions are reused, so
// a bump costs few or no requests.
export const WEIGHTS_VERSION = 9;

export type Source = "gm" | "lichess";

export interface MoveWdb {
  white: number;
  draws: number;
  black: number;
}

export interface ExplorerData extends MoveWdb {
  total: number;
  counts: Record<string, number>; // normalised SAN -> games
  movesWdb?: Record<string, MoveWdb>;
}

// --- Filters → cache keys ------------------------------------------------------

// Identifies the filter selection data was fetched under. It prefixes every
// cache key and is stamped on each study.
export function filtersSignature(source: Source): string {
  const s = getSettings();
  if (source === "gm")
    return `y=${s.mastersSinceYear ?? ""}-${s.mastersUntilYear ?? ""}`;
  const speeds = Object.keys(s.lichessSpeeds)
    .filter((k) => s.lichessSpeeds[k as keyof typeof s.lichessSpeeds])
    .sort();
  const ratings = Object.keys(s.lichessRatings)
    .filter((k) => s.lichessRatings[Number(k)])
    .map(Number)
    .sort((a, b) => a - b);
  return `s=${speeds}|r=${ratings}|y=${s.lichessSinceYear ?? ""}-${s.lichessUntilYear ?? ""}`;
}

export const weightsSignature = () =>
  `${filtersSignature("gm")}&${filtersSignature("lichess")}`;

const keyOf = (source: Source, fen: string) =>
  `${filtersSignature(source)}::${positionKey(fen)}`;

type Entries = Record<string, ExplorerData>;

// Older caches used the raw FEN and (for masters) no filter prefix.
export function migrateMastersV2(old: Entries, sig: string): Entries {
  return Object.fromEntries(
    Object.entries(old)
      .filter(([, v]) => v.total === 0 || v.white + v.draws + v.black > 0)
      .map(([fen, v]) => [`${sig}::${positionKey(fen)}`, v]),
  );
}
export function migrateLichessV1(old: Entries): Entries {
  return Object.fromEntries(
    Object.entries(old).map(([k, v]) => {
      const [sig, fen = ""] = k.split("::");
      return [`${sig}::${positionKey(fen)}`, v];
    }),
  );
}

const caches: Record<Source, PersistentCache<ExplorerData>> = {
  gm: new PersistentCache<ExplorerData>("chessmemo.mastersCache.v3", async () => {
    const old = await get<Entries>("chessmemo.mastersCache.v2");
    return old ? migrateMastersV2(old, filtersSignature("gm")) : null;
  }),
  lichess: new PersistentCache<ExplorerData>(
    "chessmemo.lichessCache.v2",
    async () => {
      const old = await get<Entries>("chessmemo.lichessCache.v1");
      return old ? migrateLichessV1(old) : null;
    },
  ),
};

export const ensureCacheLoaded = (source: Source) => caches[source].load();
export const clearExplorerCache = (source: Source) => caches[source].clear();
export const peekExplorer = (source: Source, fen: string) =>
  caches[source].peek(keyOf(source, fen));

// --- Requests ------------------------------------------------------------------

export class ExplorerAuthError extends Error {
  constructor() {
    super("explorer-auth");
  }
}

// The explorer answers in about 0.15 s, so a longer gap is mostly waiting. After a 429 the
// queue halves the pace by itself.
const queue = new RequestQueue(500, 200);

// The documented host first; the previous one as a fallback for networks where
// the new name doesn't resolve yet.
const HOSTS = ["https://explorer.lichess.org", "https://explorer.lichess.ovh"];
let host = 0;

async function explorerFetch(path: string): Promise<Response> {
  const token = getLichessToken();
  const init: RequestInit = {
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  };
  try {
    return await politeFetch(HOSTS[host] + path, init);
  } catch (err) {
    if (!(err instanceof TypeError) || !navigator.onLine) throw err;
    const res = await politeFetch(HOSTS[1 - host] + path, init);
    host = 1 - host;
    return res;
  }
}

function queryPath(source: Source, fen: string): string | null {
  const s = getSettings();
  const q = new URLSearchParams({ fen: positionKey(fen), moves: "50", topGames: "0" });
  const add = (k: string, v: string | number | null) =>
    v !== null && q.set(k, String(v));
  if (source === "gm") {
    add("since", s.mastersSinceYear);
    add("until", s.mastersUntilYear);
    return `/masters?${q}`;
  }
  const on = <T extends object>(o: T) =>
    Object.keys(o).filter((k) => (o as Record<string, boolean>)[k]);
  const speeds = on(s.lichessSpeeds);
  const ratings = on(s.lichessRatings);
  if (speeds.length === 0 || ratings.length === 0) return null;
  q.set("speeds", speeds.join(","));
  q.set("ratings", ratings.join(","));
  q.set("recentGames", "0");
  add("since", s.lichessSinceYear && `${s.lichessSinceYear}-01`);
  add("until", s.lichessUntilYear && `${s.lichessUntilYear}-12`);
  return `/lichess?${q}`;
}

function parse(data: {
  white?: number;
  draws?: number;
  black?: number;
  moves?: { san: string; white?: number; draws?: number; black?: number }[];
}): ExplorerData {
  const { white = 0, draws = 0, black = 0 } = data;
  const counts: Record<string, number> = {};
  const movesWdb: Record<string, MoveWdb> = {};
  for (const m of data.moves ?? []) {
    const w = { white: m.white ?? 0, draws: m.draws ?? 0, black: m.black ?? 0 };
    counts[normSan(m.san)] = w.white + w.draws + w.black;
    movesWdb[normSan(m.san)] = w;
  }
  return { total: white + draws + black, white, draws, black, counts, movesWdb };
}

// Positions that failed recently, so a background pass doesn't insist.
const failedAt = new Map<string, number>();
export const RETRY_AFTER_MS = 600_000;

// Explorer data for a position, from cache or the network. Null = unavailable
// right now. Throws ExplorerAuthError when the token is missing or rejected.
export async function fetchExplorer(
  source: Source,
  fen: string,
  opts: { priority?: Priority; signal?: AbortSignal } = {},
): Promise<ExplorerData | null> {
  await caches[source].load();
  const key = keyOf(source, fen);
  const hit = caches[source].peek(key);
  if (hit) return hit;
  const path = queryPath(source, fen);
  if (!path) return null;
  if (!getLichessToken()) throw new ExplorerAuthError();
  const quiet = opts.priority === "interactive" ? 10_000 : RETRY_AFTER_MS;
  if (Date.now() - (failedAt.get(key) ?? 0) < quiet) return null;
  try {
    const data = await queue.run(async () => {
      const again = caches[source].peek(key);
      if (again) return again;
      const res = await explorerFetch(path);
      if (res.status === 401 || res.status === 403) throw new ExplorerAuthError();
      return res.ok ? parse(await res.json()) : null;
    }, opts);
    if (data) caches[source].put(key, data);
    else failedAt.set(key, Date.now());
    return data;
  } catch (err) {
    if (err instanceof ExplorerAuthError) throw err;
    if (!opts.signal?.aborted) failedAt.set(key, Date.now());
    return null;
  }
}

// --- Encounter probability -------------------------------------------------------

export interface WeightTraceStep {
  san: string;
  ply: number;
  status: "ok" | "rare" | "unplayed" | "no-games" | "missing";
  count?: number;
  total?: number;
  conditional?: number;
  cumulative?: number;
}

// Walk the opponent's moves of a line, multiplying the share of games in which
// each one was played. The user's own moves count as certain. Stops at the
// first move without games ("unplayed" / "no-games") or without data, and once the line is
// so rare that the rest isn't worth asking for ("rare").
export function traceLine(
  moves: { color: Side; san: string; fenBefore: string }[],
  opponent: Side,
  look: (fen: string) => ExplorerData | undefined,
): WeightTraceStep[] {
  const steps: WeightTraceStep[] = [];
  let p = 1;
  for (let ply = 0; ply < moves.length; ply++) {
    const { color, san, fenBefore } = moves[ply];
    if (color !== opponent) continue;
    const data = look(fenBefore);
    if (!data || data.total === 0) {
      steps.push({ san, ply, status: data ? "no-games" : "missing", total: data?.total });
      break;
    }
    const count = data.counts[normSan(san)] ?? 0;
    p *= count / data.total;
    const rare = isRare(p * 100);
    steps.push({
      san,
      ply,
      status: count === 0 ? "unplayed" : rare ? "rare" : "ok",
      count,
      total: data.total,
      conditional: count / data.total,
      cumulative: p,
    });
    if (count === 0 || rare) break;
  }
  return steps;
}

// Percentage for a trace; undefined when data was missing — unknown is not zero.
export function traceWeight(steps: WeightTraceStep[]): number | undefined {
  const last = steps.at(-1);
  if (!last) return 100; // no opponent moves: always reached
  if (last.status === "missing") return undefined;
  return last.status === "ok" || last.status === "rare" ? last.cumulative! * 100 : 0;
}

export const opponentOf = (study: Study): Side =>
  study.orientation === "white" ? "b" : "w";

export function traceLineWeight(
  study: Study,
  lineId: string,
  source: Source,
): WeightTraceStep[] {
  const line = study.lines.find((l) => l.id === lineId);
  return line
    ? traceLine(line.moves, opponentOf(study), (fen) => peekExplorer(source, fen))
    : [];
}

export interface LineWeights {
  weight?: number;
  weightLichess?: number;
  gmWdb?: Wdb;
  lichessWdb?: Wdb;
}

export interface WeightsResult {
  lines: Map<string, LineWeights>;
  signature: string;
  completed: boolean; // enough answers to stop retrying
  gaveUp?: boolean; // too many failures in a row
}

function leafWdb(data: ExplorerData | undefined): Wdb | undefined {
  return data && data.total > 0
    ? { w: data.white, d: data.draws, b: data.black, total: data.total }
    : undefined;
}

interface Needed {
  source: Source;
  fen: string;
  key: string; // in its source's cache
}

// What's left to look up, and what to ask next: the position reached most often, so that
// the lines that matter get their numbers first. Results at the end of a line come after
// all the probabilities. Once nobody has played a move, or the line is rare, the rest of it
// isn't needed.
function planLookups(
  study: Study,
  sources: Source[],
): { total: number; next: (failed: Set<string>) => { ask?: Needed; left: number } } {
  const opponent = opponentOf(study);
  const all = new Set<string>();
  const lines = sources.flatMap((source) => {
    const need = (fen: string): Needed => {
      const key = keyOf(source, fen);
      all.add(source + key);
      return { source, fen, key };
    };
    return study.lines.map((line) => ({
      steps: line.moves
        .filter((m) => m.color === opponent)
        .map((m) => ({ san: normSan(m.san), at: need(m.fenBefore) })),
      leaf: line.moves.length > 0 ? need(line.moves.at(-1)!.fenAfter) : undefined,
    }));
  });

  const next = (failed: Set<string>) => {
    const left = new Set<string>();
    let ask: Needed | undefined;
    let best = -Infinity;
    for (const { steps, leaf } of lines) {
      const wanted: Needed[] = [];
      let p = 1;
      let rank: number | undefined;
      for (const { san, at } of steps) {
        const data = caches[at.source].peek(at.key);
        if (!data) {
          wanted.push(at);
          rank ??= p;
        } else if (rank === undefined) {
          p *= data.total > 0 ? (data.counts[san] ?? 0) / data.total : 0;
          if (p === 0 || isRare(p * 100)) break;
        }
      }
      if (p === 0 || isRare(p * 100)) continue;
      if (leaf && !caches[leaf.source].peek(leaf.key)) {
        wanted.push(leaf);
        rank ??= p - 1; // after every probability, which are above 0
      }
      const first = wanted[0];
      if (!first || failed.has(first.source + first.key)) continue;
      for (const w of wanted) left.add(w.source + w.key);
      if (rank! > best) {
        best = rank!;
        ask = first;
      }
    }
    return { ask, left: left.size };
  };
  return { total: all.size, next };
}

const MAX_FAILURES = 5; // in a row: offline or blocked

export async function computeStudyWeights(
  study: Study,
  opts: {
    onProgress?: (done: number, total: number) => void;
    onPartial?: (result: WeightsResult) => void; // what's known so far, now and then
    stop?: () => boolean;
  } = {},
): Promise<WeightsResult> {
  await Promise.all([caches.gm.load(), caches.lichess.load()]);
  const signature = weightsSignature();
  const opponent = opponentOf(study);
  const sources = (["gm", "lichess"] as const).filter((s) =>
    queryPath(s, "8/8/8/8/8/8/8/8 w -"),
  );

  const result = (completed: boolean, gaveUp = false): WeightsResult => {
    const lines = new Map<string, LineWeights>();
    for (const line of study.lines) {
      const leaf = line.moves.at(-1)?.fenAfter;
      const of = (s: Source) =>
        traceWeight(traceLine(line.moves, opponent, (f) => peekExplorer(s, f)));
      lines.set(line.id, {
        weight: of("gm"),
        weightLichess: of("lichess"),
        gmWdb: leaf ? leafWdb(peekExplorer("gm", leaf)) : undefined,
        lichessWdb: leaf ? leafWdb(peekExplorer("lichess", leaf)) : undefined,
      });
    }
    return { lines, signature, completed, gaveUp };
  };

  const { total, next } = planLookups(study, sources);
  const failed = new Set<string>();
  let inARow = 0;
  // Each partial result is saved and synced, so they get further apart.
  let pause = 10_000;
  let shownAt = Date.now();
  for (;;) {
    const { ask, left } = next(failed);
    opts.onProgress?.(total - left, total);
    if (!ask) break;
    // Filters or lines changed under us: abandon, the caller will reschedule.
    if (weightsSignature() !== signature || opts.stop?.()) return result(false);
    if (await fetchExplorer(ask.source, ask.fen)) {
      inARow = 0;
      if (Date.now() - shownAt >= pause && weightsSignature() === signature) {
        opts.onPartial?.(result(false));
        shownAt = Date.now();
        pause = Math.min(pause * 2, 120_000);
      }
    } else {
      failed.add(ask.source + ask.key);
      if (++inARow >= MAX_FAILURES) return result(false, true);
    }
  }
  return result(failed.size <= total * 0.05);
}
