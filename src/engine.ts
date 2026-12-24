import { Chess } from "chess.js";
import { sideToMove, scoreToCp, type Score, type Side } from "./chessUtil";
import { politeFetch, RequestQueue, type Priority } from "./requestQueue";

// Client for Lichess Cloud Eval. Scores are from WHITE's point of view (see the
// CloudEval schema in lichess-org/api) — never flip them by side to move.

export interface PvLine extends Score {
  pv: string[]; // SAN sequence
  firstUci?: string;
}

export interface EvalResult {
  depth?: number;
  lines: PvLine[];
  local?: boolean; // worked out on this device, not by Lichess
}

// "miss" = Lichess has never analysed the position. "error" = we couldn't ask
// (offline, rate limit…), which must not be remembered as a miss.
export type EvalOutcome =
  | { status: "ok"; result: EvalResult }
  | { status: "miss" }
  | { status: "error" };

// ~1.2 requests per second.
const queue = new RequestQueue(800);

// Cloud Eval writes castling as "king takes own rook" (e1h1). Convert it to the
// usual king destination (e1g1) so it can be played and compared.
function toStandardUci(chess: Chess, uci: string): string {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const king = chess.get(from as never);
  const rook = chess.get(to as never);
  if (king?.type === "k" && rook?.type === "r" && king.color === rook.color)
    return `${from}${to[0] > from[0] ? "g" : "c"}${from[1]}`;
  return uci;
}

export function readPv(fen: string, moves: string): { pv: string[]; firstUci?: string } {
  const chess = new Chess(fen);
  const pv: string[] = [];
  let firstUci: string | undefined;
  for (const raw of moves.split(" ").filter(Boolean)) {
    const uci = toStandardUci(chess, raw);
    try {
      pv.push(
        chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci[4],
        }).san,
      );
      firstUci ??= uci;
    } catch {
      break;
    }
  }
  return { pv, firstUci };
}

export function fetchEval(
  fen: string,
  multiPv = 1,
  opts: { priority?: Priority; signal?: AbortSignal } = {},
): Promise<EvalOutcome> {
  const url = `https://lichess.org/api/cloud-eval?${new URLSearchParams({
    fen,
    multiPv: String(Math.max(1, Math.min(5, multiPv))),
  })}`;
  return queue
    .run<EvalOutcome>(
      async () => {
        const res = await politeFetch(url);
        if (res.status === 404) return { status: "miss" };
        if (!res.ok) return { status: "error" };
        const data = (await res.json()) as {
          depth?: number;
          pvs?: { moves: string; cp?: number; mate?: number }[];
        };
        if (!data.pvs?.length) return { status: "miss" };
        return {
          status: "ok",
          result: {
            depth: data.depth,
            lines: data.pvs.map((pv) => ({
              cp: pv.cp,
              mate: pv.mate,
              ...readPv(fen, pv.moves),
            })),
          },
        };
      },
      { priority: opts.priority ?? "interactive", signal: opts.signal },
    )
    .catch(() => ({ status: "error" }) as const);
}

// Arrows for the engine's top moves. The best one is solid; the others fade
// with how far they trail it (200 cp or more = faintest).
export function arrowsFromEval(
  result: EvalResult | null,
  fen: string,
): [string, string, string][] {
  const best = result?.lines[0];
  if (!result || !best) return [];
  const side: Side = sideToMove(fen);
  const value = (l: PvLine) => (scoreToCp(l) ?? 0) * (side === "w" ? 1 : -1);
  const rgb = ["46, 130, 60", "200, 145, 30", "170, 70, 70"];
  return result.lines
    .filter((l) => l.firstUci)
    .map((l, i) => {
      const gap = Math.max(0, value(best) - value(l));
      const opacity = i === 0 ? 0.9 : Math.max(0.2, 0.9 - gap / 200);
      return [
        l.firstUci!.slice(0, 2),
        l.firstUci!.slice(2, 4),
        `rgba(${rgb[Math.min(i, 2)]}, ${opacity})`,
      ];
    });
}
