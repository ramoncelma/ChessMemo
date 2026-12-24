import type { Schedule } from "./srs";
import type { Speed } from "./settings";

export type Orientation = "white" | "black";

// One move within a line.
export interface LineMove {
  san: string;
  from: string;
  to: string;
  promotion?: string;
  color: "w" | "b";
  fenBefore: string;
  fenAfter: string;
  comment?: string;
}

// Win/draw/black-wins totals at a single position. Stored on each line for
// the leaf position so the line list can display "W36 D37 B27" alongside
// the encounter probability.
export interface Wdb {
  w: number;
  d: number;
  b: number;
  total: number;
}

// A complete line (root to leaf) — the unit of spaced repetition.
export interface Line {
  id: string;
  chapterIdx: number;
  moves: LineMove[];
  attempts: number;
  misses: number;
  sched: Schedule;
  lineTimes: number[]; // response times (ms) to complete the line
  moveTimes: Record<number, number[]>; // move index -> response times (ms)
  paused?: boolean; // excluded from practice and SRS calendars
  weight?: number; // 0..100 — GM (Masters explorer) encounter probability
  weightLichess?: number; // 0..100 — Lichess online encounter probability
  gmWdb?: Wdb; // GM W/D/B at the leaf position
  lichessWdb?: Wdb; // Lichess W/D/B at the leaf position
  // Stockfish score for the leaf position, from Lichess or from this device.
  // Either cp OR mate is set when known; both undefined while pending.
  // evalNotCached = Lichess has none and it couldn't be worked out here; it's
  // tried again every session.
  evalCp?: number;
  evalMate?: number;
  evalDepth?: number;
  evalNotCached?: boolean;
}

// A single PGN added to an opening. An opening can hold several.
export interface Chapter {
  name: string;
  pgn: string;
  // The Lichess study chapter it was made from, once its own PGN no longer says so.
  // Read it with `originOf`.
  origin?: StudyOrigin;
}

export interface StudyOrigin {
  study: string; // Lichess ids
  chapter: string;
  pgn: string; // as it was when last taken from there
}

export interface Study {
  id: string;
  name: string;
  orientation: Orientation;
  chapters: Chapter[];
  categories: Speed[]; // game modes this repertoire is for
  createdAt: number;
  lines: Line[];
  // Bumped whenever the weight algorithm or data source changes, so older
  // computed weights can be detected and refreshed automatically.
  weightsVersion?: number;
  // weightsSignature() (GM + Lichess filters) the stored weights were computed
  // under; a mismatch triggers a recompute. The name predates the GM filters.
  lichessFiltersSignature?: string;
}
