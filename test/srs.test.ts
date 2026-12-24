import { describe, expect, it } from "vitest";
import { getSettings, updateSettings } from "../src/settings";
import { getMaxLevel, grade, newSchedule } from "../src/srs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 0, 1);

describe("fixed levels", () => {
  it("moves up on a clean run and back to 1 on a miss", () => {
    const one = grade(newSchedule(NOW), "good", NOW);
    expect(one.level).toBe(1);
    expect(one.due - NOW).toBe(8 * 3_600_000);
    const two = grade(one, "good", NOW);
    expect(two.level).toBe(2);
    expect(two.due - NOW).toBe(2 * DAY);
    expect(grade({ ...two, level: 7 }, "again", NOW).level).toBe(1);
  });

  it("skips a level on easy, halves the wait on hard, and stops at the top", () => {
    expect(grade({ level: 2, due: NOW }, "easy", NOW).level).toBe(4);
    const hard = grade({ level: 2, due: NOW }, "hard", NOW);
    expect([hard.level, hard.due - NOW]).toEqual([2, DAY]);
    expect(grade({ level: getMaxLevel(), due: NOW }, "easy", NOW).level).toBe(getMaxLevel());
  });

  it("uses the user's own levels", () => {
    const levels = getSettings().srsLevels.slice(0, 3);
    updateSettings({ srsLevels: [levels[0], { name: "a", intervalMs: DAY }, { name: "b", intervalMs: 9 * DAY }] });
    expect(grade({ level: 8, due: NOW }, "good", NOW)).toMatchObject({ level: 2, due: NOW + 9 * DAY });
  });
});

describe("FSRS", () => {
  it("keeps the progress a line had under fixed levels", () => {
    updateSettings({ memorizationMethod: "fsrs" });
    const month = { level: 5, lastReview: NOW - 30 * DAY, due: NOW };
    const next = grade(month, "good", NOW);
    expect(next.due - NOW).toBeGreaterThan(30 * DAY);
    expect(next.level).toBeGreaterThanOrEqual(5);
  });

  it("survives a JSON round trip and orders the four grades", () => {
    updateSettings({ memorizationMethod: "fsrs" });
    const s = JSON.parse(JSON.stringify(grade({ level: 4, lastReview: NOW - 14 * DAY, due: NOW }, "good", NOW)));
    const at = s.due;
    const due = (["again", "hard", "good", "easy"] as const).map((g) => grade(s, g, at).due);
    expect(due).toEqual([...due].sort((a, b) => a - b));
  });

  it("accepts a clock that runs behind the last review", () => {
    updateSettings({ memorizationMethod: "fsrs" });
    expect(() => grade({ level: 3, lastReview: NOW + DAY, due: NOW + 5 * DAY }, "good", NOW)).not.toThrow();
  });
});
