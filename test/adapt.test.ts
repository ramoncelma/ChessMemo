import { beforeEach, describe, expect, it } from "vitest";
import { fitWaits, learnFrom, MIN_REVIEWS, waitFactor } from "../src/adapt";
import { packLog } from "../src/compact";
import { getSettings, updateSettings } from "../src/settings";
import { grade, memoryOf, newSchedule, type Schedule } from "../src/srs";
import { appendReview, loadReviewLog, type ReviewEntry } from "../src/storage";
import { sanitizeLog } from "../src/validate";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 0, 1);
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// Someone whose memory lasts `truth` times what FSRS thinks, practising every line on its
// date for a while. Returns the log and how much they remembered in the second half.
function live(truth: number, reviews: number, adapt: boolean, seed: number, lines = 60) {
  updateSettings({ memorizationMethod: "fsrs", adaptWaits: adapt });
  learnFrom([]);
  const rnd = random(seed);
  const log: ReviewEntry[] = [];
  const deck: Schedule[] = Array.from({ length: lines }, () => newSchedule(NOW));
  let useful = 0;
  while (useful < reviews) {
    const i = deck.reduce((min, s, j) => (s.due < deck[min].due ? j : min), 0);
    // Steps of minutes are done the next day, as people do.
    const at = Math.max(deck[i].due, (deck[i].lastReview ?? 0) + DAY);
    const m = memoryOf(deck[i], at);
    const p = m.stability ? (1 + (19 / 81) * (m.days! / (m.stability * truth))) ** -0.5 : 1;
    const g = rnd() < p ? "good" : "again";
    log.push({ ts: at, correct: g === "good", grade: g, ...m });
    if (m.stability) useful++;
    if (adapt && log.length % 40 === 0) learnFrom(log);
    deck[i] = grade(deck[i], g, at);
  }
  const later = log.filter((e) => e.stability).slice(reviews / 2);
  return { log, kept: later.filter((e) => e.correct).length / later.length };
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const seeds = [11, 22, 33, 44, 55, 66];

describe("waits adapted to the user", () => {
  beforeEach(() => learnFrom([]));

  it("finds how long this person's memory lasts", () => {
    for (const truth of [0.6, 1, 1.6]) {
      const found = seeds.map((s) => fitWaits(live(truth, 600, false, s).log).factor);
      expect(Math.abs(Math.log(mean(found) / truth)), `${truth}: ${found}`).toBeLessThan(0.15);
    }
  }, 30_000);

  it("brings what is remembered closer to 90%", () => {
    for (const truth of [0.55, 1.8]) {
      const off = mean(seeds.map((s) => live(truth, 600, false, s).kept));
      const on = mean(seeds.map((s) => live(truth, 600, true, s).kept));
      // Not all the way: it starts after 100 reviews, and cautiously.
      expect(Math.abs(on - 0.9), `${truth}: ${off} -> ${on}`).toBeLessThan(0.6 * Math.abs(off - 0.9));
    }
  }, 30_000);

  it("hardly changes anything for a typical person, even with few reviews", () => {
    for (const s of seeds) {
      const { factor } = fitWaits(live(1, MIN_REVIEWS, false, s).log);
      expect(factor).toBeGreaterThan(0.7);
      expect(factor).toBeLessThan(1.4);
    }
  });

  it("does nothing without enough reviews, or with ones that say nothing", () => {
    const few = live(0.5, MIN_REVIEWS - 1, false, 7).log;
    expect(fitWaits(few)).toMatchObject({ used: MIN_REVIEWS - 1, factor: 1 });
    const old = Array.from({ length: 500 }, (_, i) => ({ ts: i, correct: false }));
    const sameDay = old.map((e) => ({ ...e, days: 0.2, stability: 5 }));
    expect(fitWaits([...old, ...sameDay])).toMatchObject({ used: 0, factor: 1 });
  });

  it("stays within half and double, and only while turned on", () => {
    updateSettings({ memorizationMethod: "fsrs", adaptWaits: true });
    const all = (correct: boolean): ReviewEntry[] =>
      Array.from({ length: 1000 }, (_, i) => ({ ts: i, correct, days: 10, stability: 10 }));
    learnFrom(all(false));
    expect(waitFactor()).toBe(0.5);
    learnFrom(all(true));
    expect(waitFactor()).toBeCloseTo(2, 1);
    const s = grade({ level: 4, lastReview: NOW - 14 * DAY, due: NOW }, "good", NOW);
    updateSettings({ adaptWaits: false });
    const plain = grade({ level: 4, lastReview: NOW - 14 * DAY, due: NOW }, "good", NOW);
    expect((s.due - NOW) / (plain.due - NOW)).toBeCloseTo(2, 1);
    expect(Date.parse(s.fsrs!.due)).toBe(s.due);
    expect(s.fsrs!.stability).toBe(plain.fsrs!.stability); // only the date changes
  });

  it("leaves fixed levels alone", () => {
    learnFrom(Array.from({ length: 1000 }, (_, i) => ({ ts: i, correct: false, days: 10, stability: 10 })));
    updateSettings({ memorizationMethod: "sr", adaptWaits: true });
    expect(grade({ level: 2, due: NOW }, "good", NOW).due).toBe(NOW + getSettings().srsLevels[3].intervalMs);
    expect(memoryOf({ level: 2, due: NOW, lastReview: NOW - 2 * DAY }, NOW)).toEqual({ days: 2 });
  });
});

describe("review log", () => {
  it("keeps what later learning needs, also through the cloud", async () => {
    await appendReview({ grade: "hard", line: "abcd1234", days: 12.5, stability: 9.75 });
    await appendReview({ grade: "again", line: "abcd1234" });
    const log = [{ ts: 1, correct: true }, { ts: 2, correct: false }, ...(await loadReviewLog())];
    expect(log[2]).toMatchObject({ correct: true, grade: "hard", days: 12.5 });
    expect(sanitizeLog(JSON.parse(JSON.stringify(packLog(log))))).toEqual(log);
    expect(sanitizeLog(JSON.parse(JSON.stringify(log)))).toEqual(log);
    expect(sanitizeLog([[], ["x", 3, 1, 2, 3], [5, 9, null, null, null], null])).toEqual([{ ts: 5, correct: true }]);
  });
});
