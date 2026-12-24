import { afterEach, describe, expect, it, vi } from "vitest";
import { addPgn, type Target } from "../src/addToRepertoire";
import { fetchStudy, isLink, mainSide, readStudy, studyIdFrom } from "../src/lichessStudy";
import { setLichessToken } from "../src/settings";
import type { StudyActions } from "../src/useStudies";
import { makeStudy } from "./helpers";

const chapter = (name: string, moves: string, side = "black", extra = "") =>
  `[Event "My study: ${name}"]\n[Opening "French Defense"]\n[StudyName "My study"]\n[ChapterName "${name}"]\n${extra}[Orientation "${side}"]\n\n${moves} *\n\n\n`;
const STUDY =
  chapter("Main", "1. e4 e6 { [%cal Gd2d4] } 2. d4 (2. Nf3 d5) 2... d5") +
  chapter("Endgame", "1. Kf2", "white", '[FEN "4k3/8/8/8/8/8/8/4K3 w - - 0 1"]\n[SetUp "1"]\n') +
  chapter("Crazyhouse", "1. e4 d5 2. exd5 P@e4", "white") +
  chapter("Words only", "{ Hello }") +
  chapter("Exchange", "1. e4 e6 2. d4 d5 3. exd5") +
  chapter("For White", "1. e4 e6 2. d4", "white");

describe("Lichess studies", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("recognises the links people copy, and no others", () => {
    for (const link of [
      "https://lichess.org/study/e4s1Z54z",
      " https://lichess.org/study/e4s1Z54z/ViCfZ2Yq#12\n",
      "lichess.org/study/e4s1Z54z",
      "https://lichess.org/study/embed/e4s1Z54z/ViCfZ2Yq?theme=blue",
      "https://lichess.org/study/e4s1Z54z.pgn",
      "https://lichess.org/api/study/e4s1Z54z.pgn",
    ]) {
      expect(isLink(link), link).toBe(true);
      expect(studyIdFrom(link), link).toBe("e4s1Z54z");
    }
    for (const other of [
      "https://lichess.org/study/by/someone",
      "https://lichess.org/study/topic/Openings",
      "https://lichess.org/abcdefgh",
      "https://evil.example/https://lichess.org/study/e4s1Z54z",
      "https://lichess.org.evil.example/study/e4s1Z54z",
    ]) {
      expect(isLink(other), other).toBe(true);
      expect(studyIdFrom(other), other).toBeNull();
    }
    expect(isLink('[Site "https://lichess.org/study/e4s1Z54z"]\n\n1. e4 e5')).toBe(false);
  });

  it("sets apart the chapters that can't be used, and says why", () => {
    const { name, chapters } = readStudy(STUDY);
    expect(name).toBe("My study");
    // One without moves isn't a game for `splitPgn` unless it has notes.
    expect(chapters.map((c) => [c.name, c.problem])).toEqual([
      ["Main", undefined],
      ["Endgame", "start"],
      ["Crazyhouse", "moves"],
      ["Words only", "empty"],
      ["Exchange", undefined],
      ["For White", undefined],
    ]);
    expect(mainSide(chapters)).toBe("black");
  });

  it("asks without the user's token, and tells the failures apart", async () => {
    setLichessToken("lip_SECRET");
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(STUDY));
    expect((await fetchStudy("e4s1Z54z")).chapters).toHaveLength(6);
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("SECRET");
    for (const [status, code] of [[404, "missing"], [403, "private"], [401, "private"], [429, "busy"], [502, "offline"]] as const) {
      fetch.mockImplementation(async () => new Response("", { status }));
      await expect(fetchStudy("e4s1Z54z")).rejects.toMatchObject({ code });
    }
    fetch.mockRejectedValue(new TypeError("offline"));
    await expect(fetchStudy("e4s1Z54z")).rejects.toMatchObject({ code: "offline" });
  });

  it("counts only the lines that are new", () => {
    const actions = { addStudy: vi.fn(), addChapters: vi.fn(), addToChapter: vi.fn() };
    const add = (text: string, over: Partial<Target> = {}) =>
      addPgn(text, { chapter: "new", name: "", chapterName: "", side: "black", categories: [], ...over }, actions as unknown as StudyActions, { study: "?", chapter: String });
    const twice = chapter("A", "1. e4 e6") + chapter("B", "1. e4 e6") + chapter("C", "1. e4 c5");
    expect(add(twice)).toEqual({ lines: 2, known: 1 });
    expect(actions.addStudy.mock.calls[0][0].name).toBe("My study");
    const existing = makeStudy(["1. e4 e6", "1. e4 c5"], "black");
    actions.addChapters.mockClear();
    expect(add(twice, { existing })).toEqual({ lines: 0, known: 3 });
    expect(actions.addChapters).not.toHaveBeenCalled();
    expect(add(twice, { existing, chapter: 0 }).lines).toBe(0);
    expect(actions.addToChapter).toHaveBeenCalledTimes(3); // it may bring notes
  });
});
