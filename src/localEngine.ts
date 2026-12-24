import { Chess } from "chess.js";
import { sideToMove, type Score } from "./chessUtil";
import { fetchEval, readPv, type EvalOutcome, type EvalResult, type PvLine } from "./engine";
import { RequestQueue, type Priority } from "./requestQueue";
import { getSettings } from "./settings";

// Stockfish running on this device, for positions Lichess hasn't analysed. It's
// a separate program (public/engine/) that lives in a worker and is downloaded
// the first time it's needed. It speaks UCI, which scores positions from the
// point of view of the side to move: `readInfo` turns them to White's.

const ENGINE = `${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`;
const START_TIMEOUT_MS = 60_000; // includes the download
const IDLE_MS = 60_000; // then the worker is closed to free its memory
const RETRY_MS = 60_000; // background work doesn't insist if it can't start

interface Search {
  multiPv?: number;
  depth?: number;
  ms?: number;
  priority?: Priority;
  signal?: AbortSignal;
  onUpdate?: (r: EvalResult) => void;
}

const queue = new RequestQueue(0); // one search at a time
let starting: Promise<Worker> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let failedAt = 0;

function start(): Promise<Worker> {
  starting ??= new Promise<Worker>((resolve, reject) => {
    const worker = new Worker(ENGINE);
    const fail = (why: string) => {
      clearTimeout(timer);
      worker.terminate();
      starting = null;
      failedAt = Date.now();
      reject(new Error(why));
    };
    const timer = setTimeout(() => fail("The engine took too long to start"), START_TIMEOUT_MS);
    worker.onerror = () => fail("The engine couldn't start");
    worker.onmessage = (e: MessageEvent<unknown>) => {
      if (e.data !== "uciok") return;
      clearTimeout(timer);
      resolve(worker);
    };
    worker.postMessage("uci");
  });
  return starting;
}

function stop(worker: Worker): void {
  worker.terminate();
  starting = null;
}

// One "info" line, or null if it isn't a finished evaluation.
export function readInfo(
  line: string,
  fen: string,
): { depth: number; index: number; pv: PvLine } | null {
  const m =
    /^info depth (\d+) .*?\bmultipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).*? pv (.+)$/.exec(line);
  if (!m) return null;
  const value = Number(m[4]) * (sideToMove(fen) === "w" ? 1 : -1) || 0; // never -0
  const score: Score = m[3] === "cp" ? { cp: value } : { mate: value };
  return { depth: Number(m[1]), index: Number(m[2]) - 1, pv: { ...score, ...readPv(fen, m[5]) } };
}

async function search(fen: string, o: Search): Promise<EvalResult> {
  clearTimeout(idle);
  const worker = await start();
  const ms = o.ms ?? 1000;
  return new Promise<EvalResult>((resolve, reject) => {
    const lines: PvLine[] = [];
    let depth = 0;
    const result = (): EvalResult => ({ depth, lines: lines.filter(Boolean), local: true });
    const halt = () => worker.postMessage("stop"); // it still answers "bestmove"
    const done = () => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", halt);
      idle = setTimeout(() => stop(worker), IDLE_MS);
    };
    const fail = (why: string) => {
      done();
      clearTimeout(idle);
      stop(worker);
      reject(new Error(why));
    };
    const timer = setTimeout(() => fail("The engine stopped answering"), ms + 10_000);
    worker.onerror = () => fail("The engine stopped working");
    worker.onmessage = (e: MessageEvent<unknown>) => {
      const text = String(e.data);
      if (text.startsWith("bestmove")) {
        done();
        if (o.signal?.aborted) reject(new DOMException("Aborted", "AbortError"));
        else if (lines.length === 0) reject(new Error("The engine gave no answer"));
        else resolve(result());
        return;
      }
      const info = readInfo(text, fen);
      if (!info) return;
      lines[info.index] = info.pv;
      depth = info.depth;
      if (!o.signal?.aborted) o.onUpdate?.(result());
    };
    o.signal?.addEventListener("abort", halt);
    worker.postMessage(`setoption name MultiPV value ${o.multiPv ?? 1}`);
    worker.postMessage(`position fen ${fen}`);
    worker.postMessage(`go depth ${o.depth ?? 18} movetime ${ms}`);
    if (o.signal?.aborted) halt();
  });
}

// "miss" = there's nothing to analyse, or the user turned this off.
export async function analyseHere(fen: string, o: Search = {}): Promise<EvalOutcome> {
  if (!getSettings().localEngine || typeof Worker === "undefined") return { status: "miss" };
  if (o.priority === "background" && Date.now() - failedAt < RETRY_MS) return { status: "error" };
  try {
    const chess = new Chess(fen); // the engine crashes on impossible positions
    if (chess.isCheckmate()) return { status: "miss" };
    if (chess.isStalemate() || chess.isInsufficientMaterial())
      return { status: "ok", result: { lines: [{ cp: 0, pv: [] }], local: true } };
    const full = chess.fen();
    const result = await queue.run(() => search(full, o), {
      priority: o.priority ?? "interactive",
      signal: o.signal,
    });
    return { status: "ok", result };
  } catch {
    return { status: "error" };
  }
}

// The best moves in a position: from Lichess, or else worked out here.
export async function bestMoves(
  fen: string,
  multiPv: number,
  o: Search & { skipLichess?: boolean } = {},
): Promise<EvalOutcome> {
  const known: EvalOutcome = o.skipLichess
    ? { status: "miss" }
    : await fetchEval(fen, multiPv, { signal: o.signal });
  if (known.status === "ok") return known;
  const here = await analyseHere(fen, { ...o, multiPv });
  return here.status === "ok" ? here : known;
}
