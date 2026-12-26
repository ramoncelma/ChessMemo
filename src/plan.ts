import { nowSrs } from "./clock";
import { byLikelihood } from "./divergence";
import { getSettings } from "./settings";
import { grade, isDue, type Schedule } from "./srs";
import { lineItems, onlyDue, type LineItem } from "./useStudies";
import type { Line, Study } from "./types";

// The daily packet (`dailyLines` in the settings, 0 = off). With hundreds of lines due, only
// so many are offered each day: first the reviews, so that nothing learnt is lost, then new
// lines, always the most likely first. A day full of reviews brings no new lines, so the work
// never piles up. It only chooses what to offer: no date changes, and turning it off brings
// everything back.
//
// A line counts once a day. What was reviewed today and is due again in some hours waits for
// tomorrow, or the packet would never end.

const started = (s: Schedule) => s.level > 0 || s.lastReview !== undefined;

function midnight(t: number, days = 0): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}
const isToday = (s: Schedule) => (s.lastReview ?? 0) >= midnight(Date.now());

// In the order of the plan: reviews, then new lines.
function inPlanOrder(items: LineItem[]): LineItem[] {
  const likely = byLikelihood(getSettings().weightRankingSource);
  return items
    .slice()
    .sort(
      (a, b) =>
        Number(started(b.line.sched)) - Number(started(a.line.sched)) || likely(a.line, b.line),
    );
}

const waiting = (items: LineItem[]) => {
  const now = nowSrs();
  return inPlanOrder(items.filter(({ line: l }) => isDue(l.sched, now) && !isToday(l.sched)));
};

export const planOn = () => getSettings().dailyLines > 0;

export function doneToday(studies: Study[]): number {
  return studies.flatMap((s) => s.lines).filter((l) => !l.paused && isToday(l.sched)).length;
}

// What to practise now: today's packet, or everything due without one.
export function todayItems(studies: Study[]): LineItem[] {
  const items = studies.flatMap((s) => lineItems(s));
  if (!planOn()) return onlyDue(items);
  const left = getSettings().dailyLines - doneToday(studies);
  return left > 0 ? waiting(items).slice(0, left) : [];
}

// Another packet, for who wants to go on. Empty without a plan.
export const moreItems = (items: LineItem[]): LineItem[] =>
  planOn() ? waiting(items).slice(0, getSettings().dailyLines) : [];

// Reviewed, and not due again yet.
export const upToDate = (l: Line): boolean =>
  started(l.sched) && (l.paused || !isDue(l.sched) || (planOn() && isToday(l.sched)));

// What each day will bring if every line goes well, starting today.
function* days(studies: Study[]): Generator<LineItem[]> {
  const { dailyLines, weightRankingSource } = getSettings();
  const likely = byLikelihood(weightRankingSource);
  const all = studies.flatMap((s) => lineItems(s));
  const fresh = inPlanOrder(all.filter((it) => !started(it.line.sched)));
  const known = all
    .filter((it) => started(it.line.sched))
    .map((it) => ({ it, sched: it.line.sched }));
  const today = todayItems(studies);
  let next = 0;
  for (let day = 0; ; day++) {
    const at = midnight(Date.now(), day) + 12 * 3_600_000;
    const end = midnight(Date.now(), day + 1);
    const inToday = new Set(day === 0 ? today.map((it) => it.line) : []);
    let due = known.filter((k) => (day === 0 ? inToday.has(k.it.line) : k.sched.due < end));
    if (due.length > dailyLines)
      due = due.sort((a, b) => likely(a.it.line, b.it.line)).slice(0, dailyLines);
    const room = day === 0 ? today.length - due.length : dailyLines - due.length;
    const added = fresh.slice(next, next + room).map((it) => ({ it, sched: it.line.sched }));
    next += added.length;
    known.push(...added);
    yield [...due, ...added].map((k) => k.it);
    for (const k of [...due, ...added])
      k.sched = grade(k.sched, "good", Math.max(at, k.sched.lastReview ?? 0));
  }
}

export function planDays(studies: Study[], count: number): LineItem[][] {
  const out: LineItem[][] = [];
  for (const items of days(studies)) if (out.push(items) >= count) break;
  return out;
}

// Days until every line has been seen once; null if it's over `limit`.
export function daysToSeeAll(studies: Study[], limit = 4000): number | null {
  let left = studies
    .flatMap((s) => s.lines)
    .filter((l) => !l.paused && !started(l.sched)).length;
  const seen = new Set<Line>();
  let day = 0;
  for (const items of days(studies)) {
    if (left <= 0) return day;
    if (++day > limit) return null;
    for (const { line } of items)
      if (!started(line.sched) && !seen.has(line)) {
        seen.add(line);
        left--;
      }
  }
  return null;
}
