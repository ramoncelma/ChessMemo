import { describe, expect, it } from "vitest";
import { packStudies } from "../src/compact";
import { editChapter, removeFrom, removeLine, setNote, type Edit } from "../src/chapterEdit";
import { originOf, readStudy, type LichessStudy } from "../src/lichessStudy";
import { mergeStudies } from "../src/merge";
import { parsePgn } from "../src/pgnTree";
import { planUpdate, studiesBehind, updateFromStudy } from "../src/studyUpdate";
import type { Study } from "../src/types";
import { sanitizeStudies } from "../src/validate";
import { makeStudy, sans } from "./helpers";

const NOW = 5e12;
const DAY = 864e5;
// What Lichess gives for these chapters: [id, moves].
const onLichess = (...chapters: [string, string][]): LichessStudy =>
  readStudy(
    chapters
      .map(
        ([id, moves]) =>
          `[Event "S: ${id}"]\n[StudyName "S"]\n[ChapterName "${id}"]\n[ChapterURL "https://lichess.org/study/Study123/${id}"]\n[Orientation "white"]\n\n${moves} *`,
      )
      .join("\n\n\n"),
  );
const A = "ChapterA";
const B = "ChapterB";
const MOVES = "1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5";

// The repertoire made from it, with every line practised to a different level.
function imported(s: LichessStudy): Study {
  const study = makeStudy(s.chapters.map((c) => c.pgn));
  return {
    ...study,
    chapters: study.chapters.map((c, i) => ({ ...c, name: s.chapters[i].name })),
    lines: study.lines.map((l, i) => ({
      ...l,
      attempts: 3,
      sched: { level: i + 1, due: NOW + (i + 1) * DAY, lastReview: NOW - DAY },
    })),
  };
}
const edit = (s: Study, e: Edit, idx = 0) => {
  const r = editChapter(s, idx, e);
  if (typeof r === "string") throw new Error(r);
  return r;
};
const update = (s: Study, l: LichessStudy) => updateFromStudy(s, l.chapters, NOW);
const levels = (s: Study) => Object.fromEntries(s.lines.map((l) => [sans(l), l.sched.level]));
const split = (s: string) => s.split(" ");
const plan = (s: Study, l: LichessStudy) => {
  const { changes, fresh, left } = planUpdate(s, [l]);
  return {
    changes: changes.map(({ source: _s, ...c }) => c),
    fresh: fresh.map((f) => [f.source.name, f.lines]),
    left,
  };
};
const NONE = { changes: [], fresh: [], left: [] };

describe("updating from a Lichess study", () => {
  it("does nothing when nothing has changed, edited here or not", () => {
    const study = onLichess([A, MOVES]);
    const mine = imported(study);
    expect(studiesBehind(mine)).toEqual(["Study123"]);
    expect(plan(mine, study)).toEqual(NONE);
    const edited = edit(edit(mine, removeFrom(split("e4 c5"))), setNote(["e4"], "Mine"));
    expect(studiesBehind(edited)).toEqual(["Study123"]);
    expect(plan(edited, study)).toEqual(NONE);
    expect(levels(update(edited, study))).toEqual(levels(edited));
    // The same moves in another order.
    expect(plan(mine, onLichess([A, "1. e4 c5 (1... e5 2. Nf3 Nf6 (2... Nc6 3. Bb5) 3. Nxe5) 2. Nf3 d6"]))).toEqual(NONE);
  });

  it("brings new lines and notes, removes lines, and keeps progress", () => {
    const mine = imported(onLichess([A, MOVES]));
    const now = onLichess([A, "1. e4 {Best} e5 2. Nf3 Nc6 (2... Nf6 3. Nxe5) (2... d6 3. d4) 3. Bb5"]);
    expect(plan(mine, now).changes).toEqual([{ idx: 0, added: 1, changed: 0, removed: 1, notes: true }]);
    const next = update(mine, now);
    const { "e4 c5 Nf3 d6": _gone, ...kept } = levels(mine);
    expect(levels(next)).toEqual({ ...kept, "e4 e5 Nf3 d6 d4": 0 });
    expect(next.lines[0].moves[0].comment).toBe("Best");
    expect(plan(next, now)).toEqual(NONE);
    expect(next.chapters[0].origin).toBeUndefined(); // its own PGN says it
  });

  it("keeps what the user changed here", () => {
    let mine = imported(onLichess([A, MOVES]));
    mine = edit(mine, removeLine(split("e4 e5 Nf3 Nf6 Nxe5")));
    mine = edit(mine, setNote(["e4"], "Mine"));
    mine = edit(mine, setNote(split("e4 c5 Nf3"), "Open"));
    // There: another note on e4, the Sicilian removed, the Petroff goes on, a new line.
    const now = onLichess([A, "1. e4 {Theirs} e5 2. Nf3 Nc6 (2... Nf6 3. Nxe5) (2... d6 3. d4) 3. Bb5"]);
    const next = update(mine, now);
    expect(Object.keys(levels(next)).sort()).toEqual([
      "e4 c5 Nf3 d6",
      "e4 e5 Nf3 Nc6 Bb5",
      "e4 e5 Nf3 d6 d4",
    ]);
    expect(parsePgn(next.chapters[0].pgn).children[0].comment).toBe("Mine");
    expect(plan(next, now)).toEqual(NONE);
    // And the update after that starts from here.
    const later = onLichess([A, "1. e4 {Theirs} e5 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5"]);
    expect(plan(next, later).changes).toEqual([{ idx: 0, added: 0, changed: 0, removed: 1, notes: false }]);
  });

  it("a line that goes on longer keeps its progress, and is due now", () => {
    const mine = imported(onLichess([A, MOVES]));
    mine.lines[0].paused = true; // the main line
    const now = onLichess([A, `${MOVES} a6 4. Ba4 (4. Bxc6)`]);
    expect(plan(mine, now).changes).toEqual([{ idx: 0, added: 0, changed: 2, removed: 0, notes: false }]);
    const next = update(mine, now);
    const longer = next.lines.filter((l) => sans(l).startsWith("e4 e5 Nf3 Nc6 Bb5 a6"));
    expect(longer).toHaveLength(2);
    for (const l of longer) {
      expect(l).toMatchObject({ attempts: 3, paused: true, sched: { level: 1, due: NOW, lastReview: NOW - DAY } });
    }
    expect(new Set(next.lines.map((l) => l.id)).size).toBe(next.lines.length);
    expect(next.lines.find((l) => sans(l) === "e4 c5 Nf3 d6")!.sched.due).toBeGreaterThan(NOW);
  });

  it("a line cut short, or moved to another chapter, keeps its progress", () => {
    const before = onLichess([A, "1. e4 e5 2. Nf3 (2. Nc3)"], [B, "1. d4 d5"]);
    const mine = imported(before);
    const short = update(mine, onLichess([A, "1. e4 e5 (1... c5) 2. Nc3"], [B, "1. d4"]));
    expect(levels(short)).toEqual({ "e4 e5 Nc3": 2, "e4 c5": 0, d4: 3 });
    for (const now of [
      onLichess([A, "1. e4 e5 2. Nc3"], [B, "1. d4 d5 (1... Nf6)"], ["ChapterC", "1. e4 e5 2. Nf3"]),
      onLichess([A, "1. e4 e5 2. Nf3 (2. Nc3) (2. f4)"], [B, "1. d4 d5"]),
    ])
      expect(levels(update(mine, now))).toMatchObject({ "e4 e5 Nf3": 1, "e4 e5 Nc3": 2, "d4 d5": 3 });
    const swapped = update(mine, onLichess([A, "1. e4 e5 2. Nc3"], [B, "1. d4 (1. e4 e5 2. Nf3) d5"]));
    expect(levels(swapped)).toEqual(levels(mine));
    expect(swapped.lines.find((l) => sans(l) === "e4 e5 Nf3")!.chapterIdx).toBe(1);
  });

  it("a line two chapters have goes on in the other when one drops it", () => {
    const [with_, without] = ["1. e4 e5 (1... c5)", "1. e4 e5"];
    const [also, only] = ["1. d4 (1. e4 c5) d5", "1. d4 d5"];
    // The one that has it, before or after the one that gets it and keeps it.
    for (const order of [(x: [string, string][]) => x, (x: [string, string][]) => x.reverse()]) {
      const lichess = (a: string, b: string) => onLichess(...order([[A, a], [B, b]]));
      const mine = imported(lichess(with_, only));
      const both = update(mine, lichess(with_, also));
      expect(both.lines).toHaveLength(3);
      const next = update(both, lichess(without, also));
      expect(levels(next)).toEqual(levels(mine));
      const home = next.lines.find((l) => sans(l) === "e4 c5")!.chapterIdx;
      expect(next.chapters[home].name).toBe(B);
    }
  });

  it("offers chapters that aren't here, and leaves alone the ones gone there", () => {
    const mine = imported(onLichess([A, MOVES], [B, "1. d4 d5"]));
    const now = onLichess([A, MOVES], ["ChapterC", "1. c4 e5 (1... c5)"], ["ChapterD", "1. d4 d5"]);
    expect(plan(mine, now)).toEqual({ changes: [], fresh: [["ChapterC", 2]], left: [B] });
    const next = updateFromStudy(mine, [now.chapters[1]], NOW);
    expect(next.chapters.map((c) => c.name)).toEqual([A, B, "ChapterC"]);
    expect(levels(next)).toEqual({ ...levels(mine), "c4 e5": 0, "c4 c5": 0 });
    expect(plan(next, now)).toEqual({ ...NONE, left: [B] });
    // Emptied, or now from another position.
    const empty = onLichess([A, "{ Soon }"], [B, "1. d4 d5"]);
    expect(plan(mine, empty)).toEqual({ ...NONE, left: [A] });
    expect(update(mine, empty)).toEqual(mine);
  });

  it("only takes the chosen chapters, and a repertoire without a study is left alone", () => {
    const mine = imported(onLichess([A, MOVES], [B, "1. d4 d5"]));
    const now = onLichess([A, "1. e4 e6"], [B, "1. d4 d5 2. c4"]);
    const next = updateFromStudy(mine, [now.chapters[1]], NOW);
    expect(next.chapters[0]).toEqual(mine.chapters[0]);
    expect(plan(next, now).changes.map((c) => c.idx)).toEqual([0]);
    expect(studiesBehind(makeStudy(MOVES))).toEqual([]);
  });

  it("the link survives saving, the cloud and combining", async () => {
    const study = onLichess([A, MOVES]);
    const base = imported(study);
    const mine = edit(base, setNote(["e4"], "Mine"));
    const origin = { study: "Study123", chapter: A, pgn: study.chapters[0].pgn };
    expect(mine.chapters[0].origin).toEqual(origin);
    expect(sanitizeStudies(JSON.parse(JSON.stringify([mine])))[0].chapters).toEqual(mine.chapters);
    const cloud = JSON.parse(JSON.stringify(await packStudies([mine])));
    expect(sanitizeStudies(cloud)[0].chapters).toEqual(mine.chapters);
    for (const bad of ["../../x1", "Study1234", 5, null]) {
      const [s] = sanitizeStudies([{ ...mine, chapters: [{ ...mine.chapters[0], origin: { ...origin, study: bad } }] }]);
      expect(s.chapters[0].origin).toBeUndefined();
      expect(s.lines).toHaveLength(mine.lines.length);
    }
    // One device updates and the other edits, whoever combines.
    const now = onLichess([A, `${MOVES} a6`]);
    const other = update(base, now);
    for (const [a, b] of [[mine, other], [other, mine]]) {
      const [r] = mergeStudies([a], [b], [base]);
      expect(originOf(r.chapters[0])?.pgn).toBe(now.chapters[0].pgn);
      expect(parsePgn(r.chapters[0].pgn).children[0].comment).toBe("Mine");
      expect(plan(r, now)).toEqual(NONE);
    }
  });
});
