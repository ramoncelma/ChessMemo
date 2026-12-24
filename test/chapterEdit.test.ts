import { describe, expect, it } from "vitest";
import { editChapter, removeFrom, removeLine, setNote, type Edit } from "../src/chapterEdit";
import { parsePgn } from "../src/pgnTree";
import type { Study } from "../src/types";
import { makeStudy, sans } from "./helpers";

// Give every line its own progress so losing or swapping it is noticed.
function practised(pgn: string | string[], side: "white" | "black" = "white"): Study {
  const s = makeStudy(pgn, side);
  return {
    ...s,
    lines: s.lines.map((l, i) => ({
      ...l,
      attempts: i + 1,
      sched: { level: i + 2, due: 1000 * (i + 1), lastReview: 5 },
      moveTimes: { 0: [10], 4: [50] },
    })),
  };
}
const edit = (s: Study, e: Edit, idx = 0) => {
  const r = editChapter(s, idx, e);
  if (typeof r === "string") throw new Error(r);
  return r;
};
const levels = (s: Study) => Object.fromEntries(s.lines.map((l) => [sans(l), l.sched.level]));
const split = (s: string) => s.split(" ");

const PGN = "1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5 a6 *";

describe("editing a chapter", () => {
  it("changes a note and nothing else", () => {
    const s = practised(PGN);
    const next = edit(s, setNote(["e4"], "  Best {by}\n[Event \"x\"] test; 1. d4 (yes) "));
    expect(levels(next)).toEqual(levels(s));
    expect(next.lines.map((l) => l.id).sort()).toEqual(s.lines.map((l) => l.id).sort());
    const note = 'Best by [Event "x"] test; 1. d4 (yes)';
    expect(next.lines.every((l) => l.moves[0].comment === note)).toBe(true);
    expect(parsePgn(next.chapters[0].pgn).children[0].comment).toBe(note);
    const cleared = edit(next, setNote(["e4"], " "));
    expect(cleared.lines[0].moves[0].comment).toBeUndefined();
  });

  it("deletes a line but keeps the moves others need", () => {
    const s = practised(PGN);
    const next = edit(s, removeLine(split("e4 e5 Nf3 Nf6 Nxe5")));
    const { "e4 e5 Nf3 Nf6 Nxe5": _gone, ...rest } = levels(s);
    expect(levels(next)).toEqual(rest);
  });

  it("deletes the main line", () => {
    const next = edit(practised(PGN), removeLine(split("e4 e5 Nf3 Nc6 Bb5 a6")));
    expect(next.lines.map(sans).sort()).toEqual(["e4 c5 Nf3 d6", "e4 e5 Nf3 Nf6 Nxe5"]);
  });

  it("a line cut short keeps the progress of the weakest it was part of", () => {
    const s = practised(PGN);
    const before = levels(s);
    const next = edit(edit(s, removeFrom(split("e4 e5 Nf3 Nf6"))), removeFrom(split("e4 e5 Nf3 Nc6")));
    expect(levels(next)["e4 e5 Nf3"]).toBe(before["e4 e5 Nf3 Nc6 Bb5 a6"]);
    const line = next.lines.find((l) => sans(l) === "e4 e5 Nf3")!;
    expect(line.moveTimes).toEqual({ 0: [10] });
  });

  it("won't leave a chapter without lines, or touch one it can't read", () => {
    const s = practised("1. e4 e5");
    expect(editChapter(s, 0, removeLine(["e4", "e5"]))).toBe("last");
    expect(editChapter(practised("1. e4 e5", "black"), 0, removeFrom(["e4", "e5"]))).toBe("last");
    const broken = { ...s, chapters: [{ name: "x", pgn: "1. e4 e4" }] };
    expect(editChapter(broken, 0, setNote(["e4"], "x"))).toBe("invalid");
  });

  it("doesn't bring back a line that is trained in another chapter", () => {
    const both = practised(["1. e4 e5", "1. e4 e5 (1... c5)"]);
    const s = { ...both, lines: both.lines.filter((l) => l.chapterIdx === 0 || sans(l) !== "e4 e5") };
    const next = edit(s, setNote(["e4"], "note"), 1);
    expect(levels(next)).toEqual(levels(s));
    expect(next.lines).toHaveLength(2);
  });

  it("handles files that repeat a move among its variations", () => {
    const s = practised("1. e4 e5 (1... e5 2. Nf3) 2. Bc4");
    expect(edit(s, removeLine(split("e4 e5 Bc4"))).lines.map(sans)).toEqual(["e4 e5 Nf3"]);
  });
});
