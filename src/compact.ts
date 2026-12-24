import { Chess } from "chess.js";
import { positionKey } from "./chessUtil";
import type { ReviewEntry } from "./storage";
import type { LineMove, Study } from "./types";

// The cloud copy of a line keeps only its moves' names ("e4 e5 Nf3"): the squares and
// positions can be worked out again, and are over 90% of a repertoire's size.

type Move = Omit<LineMove, "comment">;
interface Node {
  move?: Move;
  next: Map<string, Node>;
}

// Lines share most of their moves, so each position is only worked out once.
let root: Node = { next: new Map() };
let nodes = 0;
const MAX_NODES = 50_000;

// Null if a move isn't legal.
function replay(sans: string[]): Move[] | null {
  if (nodes > MAX_NODES) {
    root = { next: new Map() };
    nodes = 0;
  }
  let node = root;
  let chess: Chess | null = null;
  const out: Move[] = [];
  for (const san of sans) {
    let next = node.next.get(san);
    if (!next) {
      try {
        chess ??= new Chess(node.move?.fenAfter);
        const m = chess.move(san);
        next = {
          move: {
            san: m.san,
            from: m.from,
            to: m.to,
            promotion: m.promotion,
            color: m.color,
            fenBefore: m.before,
            fenAfter: m.after,
          },
          next: new Map(),
        };
      } catch {
        return null;
      }
      node.next.set(san, next);
      nodes++;
    } else if (chess) {
      chess.move(san);
    }
    out.push(next.move!);
    node = next;
  }
  return out;
}

const same = (a: Move, b: Move) =>
  a.san === b.san &&
  a.from === b.from &&
  a.to === b.to &&
  a.color === b.color &&
  (a.promotion ?? "") === (b.promotion ?? "") &&
  positionKey(a.fenBefore) === positionKey(b.fenBefore) &&
  positionKey(a.fenAfter) === positionKey(b.fenAfter);

// A line whose moves wouldn't come back the same is kept in full.
function packMoves(moves: LineMove[]): object {
  const back = replay(moves.map((m) => m.san));
  if (!back || !back.every((m, i) => same(m, moves[i]))) return { moves };
  const notes = moves.flatMap((m, i) => (m.comment === undefined ? [] : [[i, m.comment]]));
  return {
    moves: moves.map((m) => m.san).join(" "),
    ...(notes.length ? { notes: Object.fromEntries(notes) } : {}),
  };
}

export async function packStudies(studies: Study[]): Promise<object[]> {
  const out: object[] = [];
  for (const s of studies) {
    const lines: object[] = [];
    for (const [i, l] of s.lines.entries()) {
      // Let the screen respond in between.
      if (i % 25 === 24) await new Promise((r) => setTimeout(r));
      lines.push({ ...l, ...packMoves(l.moves) });
    }
    out.push({ ...s, lines });
  }
  return out;
}

export function unpackMoves(text: string, notes: unknown): LineMove[] | null {
  const n = (typeof notes === "object" && notes !== null ? notes : {}) as Record<string, unknown>;
  const moves = replay(text.split(" "));
  return (
    moves?.map((m, i) => ({
      ...m,
      ...(typeof n[i] === "string" ? { comment: n[i] } : {}),
    })) ?? null
  );
}

// The review log grows every day, so in the cloud each review is a short list:
// [when, remembered] or [when, grade 1-4, line, days, stability].
const GRADES = ["again", "hard", "good", "easy"] as const;

export const packLog = (log: ReviewEntry[]): unknown[][] =>
  log.map((e) =>
    e.grade
      ? [e.ts, GRADES.indexOf(e.grade) + 1, e.line ?? null, e.days ?? null, e.stability ?? null]
      : [e.ts, e.correct ? 1 : 0],
  );

export function unpackReview(v: unknown[]): object {
  if (v.length < 3) return { ts: v[0], correct: v[1] === 1 };
  const grade = GRADES[Number(v[1]) - 1];
  return { ts: v[0], correct: grade !== "again", grade, line: v[2], days: v[3], stability: v[4] };
}
