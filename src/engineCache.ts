import { get } from "idb-keyval";
import { Chess } from "chess.js";
import {
  lossFor,
  positionKey,
  sideToMove,
  type Score,
} from "./chessUtil";
import { fetchEval } from "./engine";
import { PersistentCache } from "./persistentCache";
import type { Priority } from "./requestQueue";

export interface EvalEntry extends Score {
  depth?: number;
  notCached?: boolean; // Lichess had no analysis when we asked
  fetchedAt: number;
}

export interface CachedEval extends Score {
  depth?: number;
  notCached: boolean;
}

// Lichess keeps analysing positions, so ask again after a while.
const MISS_TTL_MS = 30 * 86_400_000;

const cache = new PersistentCache<EvalEntry>("chessmemo.evalCache.v2", async () => {
  // v1 recorded rate-limit errors as "not analysed". Keep only real scores.
  const old = await get<Record<string, EvalEntry>>("chessmemo.evalCache.v1");
  if (!old) return null;
  return Object.fromEntries(Object.entries(old).filter(([, v]) => !v.notCached));
});

export const ensureEngineCacheLoaded = () => cache.load();
export const clearEngineCache = () => cache.clear();

function fresh(fen: string): EvalEntry | undefined {
  const e = cache.peek(positionKey(fen));
  return e?.notCached && Date.now() - e.fetchedAt > MISS_TTL_MS ? undefined : e;
}

const view = (e: EvalEntry): CachedEval => ({ ...e, notCached: !!e.notCached });

// Score of a position, from cache or Lichess. Null = couldn't find out right
// now (offline / rate limited); nothing is remembered in that case.
export async function lookupEval(
  fen: string,
  opts: { priority?: Priority; signal?: AbortSignal } = {},
): Promise<CachedEval | null> {
  await cache.load();
  const hit = fresh(fen);
  if (hit) return view(hit);
  const out = await fetchEval(positionKey(fen), 1, opts);
  if (out.status === "error") return null;
  const best = out.status === "ok" ? out.result.lines[0] : undefined;
  const entry: EvalEntry = best
    ? {
        cp: best.cp,
        mate: best.mate,
        depth: out.status === "ok" ? out.result.depth : undefined,
        fetchedAt: Date.now(),
      }
    : { notCached: true, fetchedAt: Date.now() };
  cache.put(positionKey(fen), entry);
  return view(entry);
}

// Centipawns the side to move loses by playing `played` instead of `expected`
// (SAN). Null when Lichess can't tell. Negative = the played move is better.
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
    const [a, b] = [
      await lookupEval(after(expected), { priority: "interactive" }),
      await lookupEval(after(played), { priority: "interactive" }),
    ];
    if (!a || !b || a.notCached || b.notCached) return null;
    return lossFor(sideToMove(fen), a, b);
  } catch {
    return null;
  }
}
