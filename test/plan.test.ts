import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daysToSeeAll, doneToday, moreItems, planDays, todayItems, upToDate } from "../src/plan";
import { sanitizeSettings, updateSettings } from "../src/settings";
import { grade } from "../src/srs";
import type { Line, Study } from "../src/types";
import { lineItems } from "../src/useStudies";
import { makeStudy } from "./helpers";

const HOUR = 3_600_000;
const NOON = new Date(2026, 4, 10, 12).getTime();
const FIRST = ["a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5"];

// Ten lines by White's 1. e4, the last ones the most likely.
function ten(over: (l: Line, i: number) => Partial<Line> = () => ({})): Study {
  const study = makeStudy(`1. e4 ${FIRST[0]} ${FIRST.slice(1).map((m) => `(1... ${m})`).join(" ")}`);
  study.lines = study.lines.map((l) => {
    const i = FIRST.indexOf(l.moves[1].san);
    return { ...l, weight: i, sched: { level: 0, due: NOON - HOUR }, ...over(l, i) };
  });
  return study;
}
const names = (items: { line: Line }[]) => items.map((it) => it.line.moves[1].san).join(" ");
const review = (s: Study, items: { line: Line }[], at: number): Study => ({
  ...s,
  lines: s.lines.map((l) =>
    items.some((it) => it.line.id === l.id) ? { ...l, sched: grade(l.sched, "good", at) } : l),
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ["Date"] });
  updateSettings({ dailyLines: 3, lineOrder: "moves", weightRankingSource: "gm" });
});
afterEach(() => {
  updateSettings({ dailyLines: 0 });
  vi.useRealTimers();
});

describe("daily packet", () => {
  it("offers so many, reviews first and then the most likely new ones", () => {
    const study = ten((_, i) =>
      i === 0 ? { sched: { level: 2, due: NOON - 1, lastReview: NOON - 60 * HOUR } }
      : i === 9 ? { paused: true } : {});
    expect(names(todayItems([study]))).toBe("a6 e6 d5");
    updateSettings({ dailyLines: 0 });
    expect(todayItems([study])).toHaveLength(9);
  });

  it("ends for the day, although its lines are due again in some hours, and can go on", () => {
    let study = ten();
    study = review(study, todayItems([study]).slice(0, 2), NOON);
    expect([doneToday([study]), names(todayItems([study]))]).toEqual([2, "d5"]);
    study = review(study, todayItems([study]), NOON);
    vi.setSystemTime(NOON + 10 * HOUR);
    expect(todayItems([study])).toEqual([]);
    expect(names(moreItems(lineItems(study)))).toBe("d6 c5 c6");
    expect(study.lines.filter(upToDate)).toHaveLength(3);
    vi.setSystemTime(NOON + 24 * HOUR);
    expect(names(todayItems([study]))).toBe("e5 e6 d5"); // reviews fill the day
  });

  it("plans the coming days without going over, and says when all have been seen", () => {
    const study = ten();
    const before = JSON.stringify(study);
    const days = planDays([study], 14);
    expect(days.slice(0, 3).map(names)).toEqual(["e5 e6 d5", "e5 e6 d5", "d6 c5 c6"]);
    expect(Math.max(...days.map((d) => d.length))).toBe(3);
    const all = daysToSeeAll([study])!;
    const seen = (n: number) => new Set(planDays([study], n).flat().map((it) => it.line.id)).size;
    expect([seen(all), seen(all - 1)]).toEqual([10, 9]);
    expect(JSON.stringify(study)).toBe(before);
  });
});

it("a line is up to date once reviewed, whatever its level, until it's due again", () => {
  updateSettings({ dailyLines: 0 });
  let study = ten();
  expect(study.lines.filter(upToDate)).toHaveLength(0);
  study = review(study, lineItems(study).slice(0, 4), NOON);
  expect(study.lines.filter(upToDate)).toHaveLength(4);
  vi.setSystemTime(NOON + 9 * HOUR);
  expect(study.lines.filter(upToDate)).toHaveLength(0);
});

it("only takes a sensible size", () => {
  expect([undefined, "20", -5, 12.4, 9999].map((dailyLines) => sanitizeSettings({ dailyLines }).dailyLines))
    .toEqual([0, 0, 0, 12, 500]);
});
