import { get } from "idb-keyval";
import { Chess } from "chess.js";
import {
  lossFor,
  positionKey,
  sideToMove,
  type Score,
} from "./chessUtil";
import { fetchEval } from "./engine";
import { analyseHere } from "./localEngine";
import { PersistentCache } from "./persistentCache";
import type { Priority } from "./requestQueue";

export interface EvalEntry extends Score {
  depth?: number;
  notCached?: boolean; // Lichess had no analysis when we asked
  local?: boolean; // worked out on this device
  fetchedAt: number; // when Lichess was last asked; 0 = never
}

export interface CachedEval extends Score {
  depth?: number;
  notCached: boolean;
  local?: boolean;
}

// Lichess keeps analysing positions, so ask again after a while.
const RETRY_MS = 30 * 86_400_000;

const cache = new PersistentCache<EvalEntry>("chessmemo.evalCache.v2", async () => {
  // v1 recorded rate-limit errors as "not analysed". Keep only real scores.
  const old = await get<Record<string, EvalEntry>>("chessmemo.evalCache.v1");
  if (!old) return null;
  return Object.fromEntries(Object.entries(old).filter(([, v]) => !v.notCached));
});

export const ensureEngineCacheLoaded = () => cache.load();
export const clearEngineCache = () => cache.clear();

const view = (e: EvalEntry): CachedEval => ({ ...e, notCached: !!e.notCached });

interface LookupOptions {
  priority?: Priority;
  signal?: AbortSignal;
  skipLichess?: boolean; // it surely doesn't know this position
}

async function scoreHere(
  key: string,
  fetchedAt: number,
  opts: LookupOptions,
): Promise<CachedEval | null> {
  const out = await analyseHere(key, opts);
  if (out.status !== "ok") return null;
  const { cp, mate } = out.result.lines[0];
  const entry: EvalEntry = { cp, mate, depth: out.result.depth, local: true, fetchedAt };
  cache.put(key, entry);
  return view(entry);
}

// Score of a position: from the cache, from Lichess, or worked out on this
// device if Lichess doesn't have it. Null = couldn't find out right now; nothing
// is remembered in that case.
export async function lookupEval(
  fen: string,
  opts: LookupOptions = {},
): Promise<CachedEval | null> {
  await cache.load();
  const key = positionKey(fen);
  let known = cache.peek(key);
  const scored = known && !known.notCached;
  const settled = scored && !known!.local; // Lichess's own scores don't expire
  const recent = known && Date.now() - known.fetchedAt <= RETRY_MS;

  if (!settled && !recent && !opts.skipLichess) {
    const out = await fetchEval(key, 1, opts);
    if (out.status === "ok") {
      const { cp, mate } = out.result.lines[0];
      known = { cp, mate, depth: out.result.depth, fetchedAt: Date.now() };
      cache.put(key, known);
      return view(known);
    }
    if (out.status === "miss") {
      known = { ...(scored ? known : { notCached: true }), fetchedAt: Date.now() };
      cache.put(key, known);
    } else if (!known && opts.priority === "background") return null; // later
  }
  if (known && !known.notCached) return view(known);
  if (!opts.signal?.aborted) {
    const here = await scoreHere(key, known?.fetchedAt ?? 0, opts);
    if (here) return here;
  }
  return known ? view(known) : null;
}

// Scores of two positions to compare with each other, or null if either is
// unknown. Lichess's deep analysis and a quick one made here can differ by more
// than the user's tolerance, so both must come from the same place.
export async function lookupPair(
  fenA: string,
  fenB: string,
  opts: LookupOptions = {},
): Promise<[CachedEval, CachedEval] | null> {
  const a = await lookupEval(fenA, opts);
  if (!a || a.notCached) return null;
  const b = await lookupEval(fenB, { ...opts, skipLichess: opts.skipLichess || a.local });
  if (!b || b.notCached) return null;
  if (!a.local === !b.local) return [a, b];
  const out = await analyseHere(positionKey(a.local ? fenB : fenA), opts);
  if (out.status !== "ok") return [a, b];
  const again: CachedEval = { ...out.result.lines[0], notCached: false, local: true };
  return a.local ? [a, again] : [again, b];
}

// Centipawns the side to move loses by playing `played` instead of `expected`
// (SAN). Null when it can't be known. Negative = the played move is better.
export async function moveLoss(
  fen: string,
  expected: string,
  played: string,
): Promise<number | null> {
  const after = (san: string) => {
    const c = new Chess(fen);
    c.move(san);
    return c.fen();
  };
  try {
    const pair = await lookupPair(after(expected), after(played));
    return pair && lossFor(sideToMove(fen), ...pair);
  } catch {
    return null;
  }
}
