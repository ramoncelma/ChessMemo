// Memorization scheduling. The unit is always a whole line. Two methods, chosen
// in Settings → Method:
//   - "sr"   — fixed-interval levels (user-editable). Clean run = up one level,
//              miss = back to level 1.
//   - "fsrs" — ts-fsrs with its default parameters, and its waits adjusted to the
//              user (see `adapt.ts`). `level` is still filled in
//              (closest configured level by interval) so badges and charts work.

import {
  State,
  createEmptyCard,
  fsrs as makeFsrs,
  Rating,
  type Card,
} from "ts-fsrs";
import { waitFactor } from "./adapt";
import { nowSrs } from "./clock";
import { getSettings } from "./settings";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export const RESPONSE_TIMEOUT_MS = 30_000;

export function getMaxLevel(): number {
  return getSettings().srsLevels.length - 1;
}

// "Retained" = next review at least a month away.
export function getRetainedLevel(): number {
  const levels = getSettings().srsLevels;
  const i = levels.findIndex((l) => l.intervalMs >= 30 * DAY);
  return i > 0 ? i : Math.max(1, Math.floor(levels.length / 2));
}

// FSRS card as persisted (dates as ISO strings so JSON round-trips).
export interface FsrsCardState {
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  state: number;
  last_review?: string;
}

export interface Schedule {
  level: number;
  due: number; // ms timestamp
  lastReview?: number;
  fsrs?: FsrsCardState;
}

export type Grade = "again" | "hard" | "good" | "easy";

const RATINGS = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;

function intervalForLevel(level: number): number {
  const levels = getSettings().srsLevels;
  return levels[Math.max(0, Math.min(level, levels.length - 1))].intervalMs;
}

// Closest reviewed level (never 0 = "new") for an interval.
function levelForInterval(intervalMs: number): number {
  const levels = getSettings().srsLevels;
  let best = 1;
  for (let i = 2; i < levels.length; i++) {
    const d = Math.abs(levels[i].intervalMs - intervalMs);
    if (d < Math.abs(levels[best].intervalMs - intervalMs)) best = i;
  }
  return best;
}

// The FSRS card for a schedule. A line learned under fixed intervals has no
// card yet; seed one from its current interval so switching method doesn't
// throw its history away and send it back to "new".
function cardFor(s: Schedule, now: number): Card {
  if (s.fsrs) {
    return {
      ...s.fsrs,
      due: new Date(s.fsrs.due),
      last_review: s.fsrs.last_review
        ? new Date(s.fsrs.last_review)
        : undefined,
    } as Card;
  }
  if (s.level === 0 || !s.lastReview) return createEmptyCard(new Date(now));
  const days = Math.max(0.3, (s.due - s.lastReview) / DAY);
  return {
    ...createEmptyCard(new Date(now)),
    due: new Date(s.due),
    stability: days,
    difficulty: 5,
    scheduled_days: Math.round(days),
    reps: s.level,
    state: State.Review,
    last_review: new Date(s.lastReview),
  };
}

const scheduler = makeFsrs();

function gradeFsrs(s: Schedule, kind: Grade, now: number): Schedule {
  const card = cardFor(s, now);
  // The clock can run "backwards" across devices; ts-fsrs rejects that.
  const at = Math.max(now, card.last_review?.getTime() ?? 0);
  const next = scheduler.next(card, new Date(at), RATINGS[kind]).card;
  // Steps of minutes, for lines being learnt, stay as they are.
  const days =
    next.state === State.Review && next.scheduled_days >= 1
      ? Math.max(1, next.scheduled_days * waitFactor())
      : null;
  const due = days ? Math.round(at + days * DAY) : next.due.getTime();
  return {
    level: levelForInterval(due - now),
    due,
    lastReview: now,
    fsrs: {
      due: new Date(due).toISOString(),
      stability: next.stability,
      difficulty: next.difficulty,
      elapsed_days: next.elapsed_days,
      scheduled_days: days ? Math.round(days) : next.scheduled_days,
      reps: next.reps,
      lapses: next.lapses,
      state: next.state,
      last_review: next.last_review?.toISOString(),
    },
  };
}

function gradeLevels(s: Schedule, kind: Grade, now: number): Schedule {
  const at = (level: number, interval = intervalForLevel(level)): Schedule => ({
    level,
    due: now + interval,
    lastReview: now,
  });
  const max = getMaxLevel();
  const cur = Math.min(s.level, max);
  switch (kind) {
    case "again":
      return at(1);
    case "good":
      return at(Math.min(cur + 1, max));
    case "easy":
      return at(Math.min(cur + 2, max));
    case "hard": {
      const level = Math.max(1, cur);
      return at(level, Math.max(HOUR, intervalForLevel(level) / 2));
    }
  }
}

// What the review log keeps about a line just before grading it.
export function memoryOf(s: Schedule, now = Date.now()): { days?: number; stability?: number } {
  if (!s.lastReview || now <= s.lastReview) return {};
  const round = (x: number) => Math.round(x * 100) / 100;
  const days = round((now - s.lastReview) / DAY);
  if (getSettings().memorizationMethod !== "fsrs") return { days };
  const card = cardFor(s, now);
  return card.state === State.Review ? { days, stability: round(card.stability) } : { days };
}

export function newSchedule(now = Date.now()): Schedule {
  return { level: 0, due: now };
}

export function isDue(s: Schedule, now: number = nowSrs()): boolean {
  return s.due <= now;
}

export function grade(s: Schedule, kind: Grade, now = Date.now()): Schedule {
  return getSettings().memorizationMethod === "fsrs"
    ? gradeFsrs(s, kind, now)
    : gradeLevels(s, kind, now);
}
