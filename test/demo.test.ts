import { get, set } from "idb-keyval";
import { afterEach, beforeEach, expect, it } from "vitest";
import { inDemo, setDemo } from "../src/demo";
import { demoStudies } from "../src/demoStudies";
import { getLocalChange } from "../src/dirty";
import { LANG_IDS, loadT } from "../src/i18n";
import { updateSettings } from "../src/settings";
import { appendReview, hasStoredStudies, loadReviewLog } from "../src/storage";
import { getStudies, openDemo, openStudies, updateStudies } from "../src/studyStore";
import { makeStudy } from "./helpers";

beforeEach(() => setDemo(true));
afterEach(() => setDemo(false));

it("the example repertoires can be read in every language", async () => {
  for (const lang of LANG_IDS) {
    const [italian, caro] = demoStudies(await loadT(lang));
    expect([italian.orientation, italian.lines.length]).toEqual(["white", 5]);
    expect([caro.orientation, caro.lines.length]).toEqual(["black", 4]);
    const lines = [...italian.lines, ...caro.lines];
    expect(new Set(lines.map((l) => l.id)).size).toBe(9);
    const notes = new Set(lines.flatMap((l) => l.moves.flatMap((m) => m.comment ?? [])));
    expect(notes.size).toBe(5);
  }
});

it("nothing done with the example is stored, and what was stored stays", async () => {
  const mine = [makeStudy("1. d4 d5")];
  await set("chessmemo.studies", mine);
  await set("chessmemo.reviewlog", [{ ts: 1, correct: true }]);
  expect(inDemo()).toBe(true);
  expect(await hasStoredStudies()).toBe(true);

  openStudies(); // must not bring in the stored ones
  openDemo(demoStudies(await loadT("en")));
  updateStudies((all) => all.map((s) => ({ ...s, name: "Changed" })));
  await appendReview({ grade: "good" });
  updateSettings({ theme: "dark" });
  await new Promise((done) => setTimeout(done, 20));

  expect(getStudies()!.map((s) => s.name)).toEqual(["Changed", "Changed"]);
  expect(await loadReviewLog()).toHaveLength(1);
  expect(await get("chessmemo.studies")).toEqual(mine);
  expect(await get("chessmemo.reviewlog")).toEqual([{ ts: 1, correct: true }]);
  expect(getLocalChange()).toBe(0);
});
