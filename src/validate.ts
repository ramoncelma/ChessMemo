import { safeGameUrl, uuid } from "./chessUtil";
import { unpackMoves, unpackReview } from "./compact";
import type { RealGame } from "./games";
import { buildLines } from "./pgn";
import { SPEEDS } from "./settings";
import { newSchedule, type Schedule } from "./srs";
import type { ReviewEntry } from "./storage";
import type { Chapter, Line, LineMove, Study, Wdb } from "./types";

// Everything read from IndexedDB, a backup file or the cloud passes through
// here. It upgrades shapes written by older versions and drops whatever is
// malformed, so bad data can't crash the app on every start.

type Raw = Record<string, unknown>;

export const isObj = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const nums = (v: unknown): number[] =>
  list(v).filter((x): x is number => num(x) !== undefined);

function move(v: unknown): LineMove | null {
  if (!isObj(v)) return null;
  const { san, from, to, color, fenBefore, fenAfter } = v;
  if (
    typeof san !== "string" ||
    typeof from !== "string" ||
    typeof to !== "string" ||
    typeof fenBefore !== "string" ||
    typeof fenAfter !== "string" ||
    (color !== "w" && color !== "b")
  )
    return null;
  return {
    san,
    from,
    to,
    color,
    fenBefore,
    fenAfter,
    ...(typeof v.promotion === "string" ? { promotion: v.promotion } : {}),
    ...(typeof v.comment === "string" ? { comment: v.comment } : {}),
  };
}

function schedule(v: unknown): Schedule {
  const due = isObj(v) ? num(v.due) : undefined;
  if (!isObj(v) || due === undefined) return newSchedule();
  const f = v.fsrs;
  const goodCard =
    isObj(f) &&
    !Number.isNaN(Date.parse(str(f.due))) &&
    [f.stability, f.difficulty, f.reps, f.lapses, f.state].every(
      (x) => num(x) !== undefined,
    );
  return {
    level: Math.max(0, Math.floor(num(v.level) ?? 0)),
    due,
    lastReview: num(v.lastReview),
    ...(goodCard ? { fsrs: f as unknown as Schedule["fsrs"] } : {}),
  };
}

function wdb(v: unknown): Wdb | undefined {
  if (!isObj(v)) return undefined;
  const [w, d, b, total] = [num(v.w), num(v.d), num(v.b), num(v.total)];
  return w !== undefined && d !== undefined && b !== undefined && total
    ? { w, d, b, total }
    : undefined;
}

function line(v: unknown, chapters: number): Line | null {
  if (!isObj(v)) return null;
  const moves =
    typeof v.moves === "string"
      ? (unpackMoves(v.moves, v.notes) ?? [])
      : list(v.moves).map(move);
  if (moves.length === 0 || moves.some((m) => !m)) return null;
  const chapterIdx = num(v.chapterIdx) ?? 0;
  if (chapterIdx < 0 || chapterIdx >= chapters) return null;
  const moveTimes: Record<number, number[]> = {};
  if (isObj(v.moveTimes))
    for (const [k, t] of Object.entries(v.moveTimes))
      if (/^\d+$/.test(k)) moveTimes[Number(k)] = nums(t);
  return {
    id: str(v.id) || uuid(),
    chapterIdx,
    moves: moves as LineMove[],
    attempts: num(v.attempts) ?? 0,
    misses: num(v.misses) ?? 0,
    sched: schedule(v.sched),
    lineTimes: nums(v.lineTimes),
    moveTimes,
    paused: v.paused === true,
    weight: num(v.weight),
    weightLichess: num(v.weightLichess),
    gmWdb: wdb(v.gmWdb),
    lichessWdb: wdb(v.lichessWdb),
    evalCp: num(v.evalCp),
    evalMate: num(v.evalMate),
    evalDepth: num(v.evalDepth),
    evalNotCached: v.evalNotCached === true || undefined,
  };
}

// The ids end up in a request to Lichess.
function studyOrigin(v: unknown): Pick<Chapter, "origin"> {
  if (!isObj(v) || !str(v.pgn)) return {};
  const [study, chapter] = [str(v.study), str(v.chapter)];
  if (![study, chapter].every((id) => /^[A-Za-z0-9]{8}$/.test(id))) return {};
  return { origin: { study, chapter, pgn: str(v.pgn) } };
}

export function sanitizeStudies(raw: unknown): Study[] {
  const out: Study[] = [];
  for (const s of list(raw)) {
    if (!isObj(s)) continue;
    const orientation = s.orientation === "black" ? "black" : "white";
    const chapters: Chapter[] = Array.isArray(s.chapters)
      ? s.chapters
          .filter(isObj)
          .map((c, i) => ({
            name: str(c.name, `Chapter ${i + 1}`),
            pgn: str(c.pgn),
            ...studyOrigin(c.origin),
          }))
      : typeof s.pgn === "string" // first versions: a single PGN per study
        ? [{ name: "Chapter 1", pgn: s.pgn }]
        : [];
    const lines = Array.isArray(s.lines)
      ? s.lines
          .map((l) => line(l, Math.max(1, chapters.length)))
          .filter((l): l is Line => l !== null)
      : chapters.flatMap((c, i) => {
          try {
            return buildLines(c.pgn, orientation, i);
          } catch {
            return [];
          }
        });
    if (chapters.length + lines.length === 0) continue; // nothing usable
    out.push({
      id: str(s.id) || uuid(),
      name: str(s.name, "Untitled").slice(0, 200),
      orientation,
      chapters,
      categories: Array.isArray(s.categories)
        ? SPEEDS.filter((sp) => (s.categories as unknown[]).includes(sp))
        : [...SPEEDS],
      createdAt: num(s.createdAt) ?? 0,
      lines,
      weightsVersion: num(s.weightsVersion),
      lichessFiltersSignature: str(s.lichessFiltersSignature) || undefined,
    });
  }
  return out;
}

export function sanitizeGames(raw: unknown): RealGame[] {
  return list(raw)
    .filter(isObj)
    .filter((g) => typeof g.id === "string" && Array.isArray(g.moves))
    .map((g) => ({
      id: g.id as string,
      url: safeGameUrl(g.url),
      color: g.color === "black" ? "black" : "white",
      speed: str(g.speed),
      createdAt: num(g.createdAt) ?? 0,
      opponent: str(g.opponent, "?").slice(0, 200),
      moves: list(g.moves).filter((m): m is string => typeof m === "string"),
    }));
}

export function sanitizeLog(raw: unknown): ReviewEntry[] {
  return list(raw)
    .map((e) => (Array.isArray(e) ? unpackReview(e) : e))
    .filter(isObj)
    .filter((e) => num(e.ts) !== undefined)
    .map((e) => {
      const grade = (["again", "hard", "good", "easy"] as const).find((g) => g === e.grade);
      const [days, stability] = [num(e.days), num(e.stability)];
      return {
        ts: e.ts as number,
        correct: e.correct === true,
        ...(grade ? { grade } : {}),
        ...(typeof e.line === "string" ? { line: e.line.slice(0, 8) } : {}),
        ...(days !== undefined ? { days } : {}),
        ...(stability !== undefined ? { stability } : {}),
      };
    });
}

// Cache entries are plain numbers keyed by position; keep the well-formed ones.
export function sanitizeCache(raw: unknown): Record<string, unknown> {
  if (!isObj(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([, v]) =>
        isObj(v) &&
        (isObj(v.counts) ? num(v.total) !== undefined : num(v.fetchedAt) !== undefined),
    ),
  );
}
