import { getMaxLevel, getRetainedLevel, isDue } from "./srs";
import { nowSrs } from "./clock";
import type { ReviewEntry } from "./storage";
import type { Line, Study } from "./types";

export interface Retention {
  levels: number[]; // count of lines per level
  retainedPct: number; // 0..100
  total: number;
}

export function retention(lines: Line[]): Retention {
  const max = getMaxLevel();
  const retainedLvl = getRetainedLevel();
  const levels = new Array<number>(max + 1).fill(0);
  let retained = 0;
  for (const l of lines) {
    const lvl = Math.min(l.sched.level, max);
    levels[lvl]++;
    if (lvl >= retainedLvl) retained++;
  }
  const total = lines.length;
  return {
    levels,
    total,
    retainedPct: total === 0 ? 0 : Math.round((retained / total) * 100),
  };
}

export interface TimeSummary {
  n: number;
  avg: number;
  min: number;
  max: number;
}

export function summarizeTimes(times: number[]): TimeSummary | null {
  if (times.length === 0) return null;
  let sum = 0;
  let min = Infinity;
  let max = 0;
  for (const t of times) {
    sum += t;
    if (t < min) min = t;
    if (t > max) max = t;
  }
  return { n: times.length, avg: Math.round(sum / times.length), min, max };
}

export function dueCount(studies: Study[], now: number = nowSrs()): number {
  let n = 0;
  for (const s of studies)
    for (const l of s.lines)
      if (!l.paused && isDue(l.sched, now)) n++;
  return n;
}

export function accuracy(lines: Line[]): number | null {
  let attempts = 0;
  let misses = 0;
  for (const l of lines) {
    attempts += l.attempts;
    misses += l.misses;
  }
  if (attempts === 0) return null;
  return Math.round(((attempts - misses) / attempts) * 100);
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function currentStreak(log: ReviewEntry[], now = new Date()): number {
  if (log.length === 0) return 0;
  const days = new Set(log.map((e) => dayKey(e.ts)));
  let streak = 0;
  const cursor = new Date(now);
  if (!days.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export interface ForecastDay {
  date: Date;
  count: number;
  today: boolean;
}

export interface DueLineRef {
  studyId: string;
  studyName: string;
  line: Line;
}

// The lines that fall on a given forecast day (overdue counts as day 0).
export function linesDueOnDay(
  studies: Study[],
  dayIndex: number,
  now = nowSrs(),
): DueLineRef[] {
  const dayMs = 86400000;
  const todayMid = new Date(now);
  todayMid.setHours(0, 0, 0, 0);
  const base = todayMid.getTime();
  const out: DueLineRef[] = [];
  for (const s of studies) {
    for (const l of s.lines) {
      if (l.paused) continue;
      const dm = new Date(l.sched.due);
      dm.setHours(0, 0, 0, 0);
      const idx = Math.max(0, Math.round((dm.getTime() - base) / dayMs));
      if (idx === dayIndex) out.push({ studyId: s.id, studyName: s.name, line: l });
    }
  }
  return out;
}

// How many lines come due on each of the next `days` days.
export function forecast(studies: Study[], days = 14, now = new Date(nowSrs())): ForecastDay[] {
  const dayMs = 86400000;
  const todayMid = new Date(now);
  todayMid.setHours(0, 0, 0, 0);
  const base = todayMid.getTime();
  const buckets = new Array(days).fill(0);

  for (const s of studies) {
    for (const l of s.lines) {
      if (l.paused) continue;
      const dm = new Date(l.sched.due);
      dm.setHours(0, 0, 0, 0);
      let idx = Math.round((dm.getTime() - base) / dayMs);
      if (idx < 0) idx = 0;
      if (idx < days) buckets[idx]++;
    }
  }

  return buckets.map((count, i) => {
    const date = new Date(base);
    date.setDate(date.getDate() + i);
    return { date, count, today: i === 0 };
  });
}
