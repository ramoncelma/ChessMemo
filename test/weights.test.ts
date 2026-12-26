import { beforeEach, describe, expect, it, vi } from "vitest";
import { positionKey } from "../src/chessUtil";
import { coverage } from "../src/coverage";
import { byLikelihood, typicalMove } from "../src/divergence";
import { RequestQueue, RetryLater } from "../src/requestQueue";
import { setLichessToken, updateSettings } from "../src/settings";
import {
  clearExplorerCache,
  computeStudyWeights,
  ExplorerAuthError,
  fetchExplorer,
  migrateMastersV2,
  traceLine,
  traceWeight,
  type ExplorerData,
} from "../src/weights";
import { reach } from "../src/reach";
import { itemsFrom, lineItems, onlyDue, orderedLines } from "../src/useStudies";
import type { Line } from "../src/types";
import { json, makeStudy, sans } from "./helpers";

const data = (total: number, counts: Record<string, number>): ExplorerData => ({
  total, counts, white: total, draws: 0, black: 0,
});

describe("line probability", () => {
  const line = makeStudy("1. e4 e5 2. Nf3 Nc6").lines[0];
  const [, e5, , nc6] = line.moves;

  it("multiplies only the opponent's moves", () => {
    const db = new Map([
      [e5.fenBefore, data(200, { e5: 50 })],
      [nc6.fenBefore, data(10, { Nc6: 8 })],
    ]);
    expect(traceWeight(traceLine(line.moves, "b", (f) => db.get(f)))).toBeCloseTo(20);
  });

  it("keeps unknown and zero apart", () => {
    expect(traceWeight(traceLine(line.moves, "b", () => undefined))).toBeUndefined();
    expect(traceWeight(traceLine(line.moves, "b", () => data(10, { c5: 10 })))).toBe(0);
  });
});

describe("coverage", () => {
  const weigh = (pgn: string, w: Record<string, number>) => {
    const s = makeStudy(pgn);
    return s.lines.map((l) => ({ ...l, weight: w[sans(l)] }));
  };
  it("adds up opponent replies", () => {
    expect(coverage(weigh("1. e4 e5 (1... c5)", { "e4 e5": 40, "e4 c5": 30 }), "white", "gm")).toBe(70);
  });
  it("doesn't add up our own alternatives", () => {
    const w = { "e4 e5 Nf3": 40, "e4 e5 f4": 40 };
    expect(coverage(weigh("1. e4 e5 2. Nf3 (2. f4)", w), "white", "gm")).toBe(40);
  });
  it("counts a line repeated in two chapters once", () => {
    const l = weigh("1. e4 e5", { "e4 e5": 40 });
    expect(coverage([...l, ...l], "white", "gm")).toBe(40);
  });
  it("doesn't count what rare lines share several times", () => {
    const w = { "e4 e5": 40, "e4 c5 Nf3 d6": 0.009, "e4 c5 Nf3 Nc6": 0.009 };
    const pgn = "1. e4 e5 (1... c5 2. Nf3 d6 (2... Nc6))";
    expect(coverage(weigh(pgn, w), "white", "gm")).toBe(40);
  });
  it("is unknown without data", () => {
    expect(coverage(makeStudy("1. e4 e5").lines, "white", "gm")).toBeNull();
  });
});

it("a line without opponent's moves has no probability, and adds nothing", () => {
  const study = makeStudy("1. d4 (1. g3) 1... Nf6 2. Bg5");
  const lines = study.lines.map((l) => ({ ...l, weight: l.moves.length === 1 ? 100 : 40 }));
  expect(coverage(lines, "white", "gm")).toBe(40);
  expect(lines.sort(byLikelihood("gm")).map(sans)).toEqual(["d4 Nf6 Bg5", "g3"]);
  expect(coverage(lines.filter((l) => l.moves.length === 1), "white", "gm")).toBeNull();
});

describe("how often a chapter comes up", () => {
  const start = makeStudy("1. d4 Nf6 2. Bg5 e6 3. e4 h6").lines[0].moves;
  const db = new Map([
    [start[1].fenBefore, data(100, { Nf6: 60, d5: 40 })],
    [start[3].fenBefore, data(100, { e6: 50, c5: 30, g6: 15, b6: 5 })],
    [start[5].fenBefore, data(100, { h6: 80, Be7: 20 })],
  ]);
  const of = (chapters: string[], known = db) => {
    const { lines } = makeStudy(chapters);
    return chapters.map((_, i) => {
      const mine = (l: { chapterIdx: number }) => l.chapterIdx === i;
      const r = reach(lines.filter(mine), lines.filter((l) => !mine(l)), "white", (f) => known.get(f));
      return "pct" in r ? r.pct && Math.round(r.pct * 100) / 100 : "missing";
    });
  };
  const long = "4. Bxf6 Qxf6 5. Nc3 d6 6. Qd2 g5 7. O-O-O Bg7";

  it("doesn't depend on how long its lines are, and adds up", () => {
    const chapters = ["1. d4 Nf6 2. Bg5 g6 (2... b6)", `1. d4 Nf6 2. Bg5 e6 3. e4 h6 ${long}`,
      "1. d4 Nf6 2. Bg5 e6 3. e4 Be7", "1. d4 Nf6 2. Bg5 c5"];
    expect(of(chapters)).toEqual([12, 24, 6, 18]); // of the 60 with 1... Nf6
    expect(of([chapters[0], "1. d4 Nf6 2. Bg5 e6 3. e4 h6", ...chapters.slice(2)])[1]).toBe(24);
  });

  it("isn't changed by an aside of one move, nor by an introduction repeating the others", () => {
    const intro = "1. d4 (1. g3) 1... Nf6 2. Bg5 e6 (2... c5) (2... g6)";
    expect(of([intro, "1. d4 Nf6 2. Bg5 e6 3. e4 h6 (3... Be7)", "1. d4 Nf6 2. Bg5 c5"])).toEqual([57, 30, 18]);
  });

  it("counts our own alternatives once", () => {
    expect(of(["1. d4 Nf6 (1... d5) 2. Bg5 (2. c4 e6)"])[0]).toBe(100);
    expect(of(["1. d4 (1. g3) 1... Nf6", "1. d4 d5"])).toEqual([60, 40]);
  });

  it("tells unknown, never and not up to the opponent apart", () => {
    expect(of(["1. d4 Nf6", "1. d4 d5"], new Map())).toEqual(["missing", "missing"]);
    expect(of(["1. d4 a5", "1. g3"])).toEqual([0, null]);
  });
});

describe("most likely first", () => {
  const study = makeStudy("1. e4 a5 (1... b5) (1... c5) (1... d5) (1... e5)");
  // [GM, Lichess] for each reply, in the order of the PGN.
  const known: [number?, number?][] = [[0, 1], [undefined, undefined], [30, 5], [0, 2], [40, 5]];
  study.lines = study.lines.map((l) => {
    const i = ["a5", "b5", "c5", "d5", "e5"].indexOf(l.moves[1].san);
    return { ...l, weight: known[i][0], weightLichess: known[i][1], sched: { ...l.sched, due: i } };
  });
  const replies = (lines: { moves: { san: string }[] }[]) => lines.map((l) => l.moves[1].san).join(" ");

  it("asks the other database when one can't tell, and leaves the unknown for last", () => {
    expect(replies(study.lines.slice().sort(byLikelihood("gm")))).toBe("e5 c5 d5 a5 b5");
  });

  it("goes on from a line through the list, and only through the due ones if it was due", () => {
    const from = (reply: string, s = study) => {
      const list = orderedLines(s, 0);
      const line = list.find((l) => l.moves[1].san === reply)!;
      return replies(itemsFrom(s, line, list).map((it) => it.line));
    };
    expect(from("c5")).toBe("c5 d5 e5 a5 b5");
    updateSettings({ lineOrder: "likely" });
    expect(from("c5")).toBe("c5 d5 a5 b5 e5");
    const later = (l: Line) => ({ ...l, sched: { ...l.sched, due: Date.now() + 1e9 } });
    const some = { ...study, lines: study.lines.map((l) =>
      l.moves[1].san === "d5" ? later(l) : l.moves[1].san === "b5" ? { ...l, paused: true } : l) };
    expect(from("c5", some)).toBe("c5 a5 e5");
    expect(from("d5", some)).toBe("d5 a5 e5 c5");
  });

  it("reviews what has been due longest, unless the most likely go first", () => {
    const two = makeStudy(["1. e4 e5 (1... c5)", "1. d4 d5 (1... b5)"]);
    two.lines = two.lines.map((l) => ({ ...l, weight: { e5: 10, c5: 40, d5: 30, b5: 20 }[l.moves[1].san],
      sched: { ...l.sched, due: ["b5", "e5", "d5", "c5"].indexOf(l.moves[1].san) } }));
    const all = () => replies(onlyDue(lineItems(two)).map((it) => it.line));
    expect(all()).toBe("b5 e5 d5 c5");
    updateSettings({ lineOrder: "likely" });
    expect(all()).toBe("c5 d5 b5 e5");
  });

  it("orders practice only if the user chose so", () => {
    const due = () => replies(onlyDue(lineItems(study)).map((it) => it.line));
    expect(due()).toBe("a5 b5 c5 d5 e5");
    updateSettings({ lineOrder: "likely" });
    expect(due()).toBe("e5 c5 d5 a5 b5");
  });
});

it("a chapter's position is the last one most of its lines agree on", () => {
  const at = (pgn: string) => typicalMove(makeStudy(pgn).lines)?.san;
  expect(at("1. d4 (1. g3 g6) 1... Nf6 2. Bg5 e6 (2... c5) (2... d5)")).toBe("Bg5");
  expect(at("1. e4 e5 2. Nf3")).toBe("Nf3");
  expect(typicalMove([])).toBeUndefined();
});

describe("explorer requests", () => {
  beforeEach(async () => {
    await Promise.all([clearExplorerCache("gm"), clearExplorerCache("lichess")]);
  });

  // Stands in for the explorer. `games` gives each position's moves; the time is simulated.
  function explorer(games: Record<string, Record<string, number>>) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    setLichessToken("lip_test");
    const asked: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      const fen = url.searchParams.get("fen")!;
      asked.push(url.pathname + " " + fen);
      const moves = Object.entries(games[fen] ?? {}).map(([san, white]) => ({ san, white }));
      return json({ white: moves.reduce((n, m) => n + m.white, 0), moves });
    });
    return asked;
  }
  async function settle<T>(work: Promise<T>): Promise<T> {
    let done = false;
    void work.finally(() => (done = true)).catch(() => {});
    while (!done) await vi.advanceTimersByTimeAsync(500);
    return work;
  }
  const before = (study: ReturnType<typeof makeStudy>, line: string, ply: number) =>
    positionKey(study.lines.find((l) => sans(l) === line)!.moves[ply].fenBefore);

  it("asks for the most common lines first, and nothing after a move nobody plays", async () => {
    const study = makeStudy("1. e4 e5 (1... c5 2. Nf3 d6) (1... a5 2. d4 b6 3. c4 c6) 2. Nf3 Nc6");
    const [e4e5, sicilian, odd] = ["e4 e5 Nf3 Nc6", "e4 c5 Nf3 d6", "e4 a5 d4 b6 c4 c6"];
    const asked = explorer({
      [before(study, e4e5, 1)]: { c5: 60, e5: 40 },
      [before(study, e4e5, 3)]: { Nc6: 10 },
      [before(study, sicilian, 3)]: { d6: 5, Nc6: 5 },
    });
    const progress: number[] = [];
    const out = await settle(
      computeStudyWeights(study, { onProgress: (done, total) => progress.push(done / total) }),
    );
    const weightOf = (line: string) =>
      out.lines.get(study.lines.find((l) => sans(l) === line)!.id)!.weight;
    expect([sicilian, e4e5, odd].map(weightOf)).toEqual([30, 40, 0]);
    expect(asked.filter((a) => a.startsWith("/masters")).slice(0, 3)).toEqual(
      [before(study, e4e5, 1), before(study, sicilian, 3), before(study, e4e5, 3)].map(
        (f) => `/masters ${f}`,
      ),
    );
    // Three positions and the ends of two lines, in each database.
    expect(asked).toHaveLength(10);
    expect(new Set(asked).size).toBe(10);
    expect(out.completed).toBe(true);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(1);
  });

  it("doesn't look up the rest of a line that is already rare, nor call it unplayed", async () => {
    const study = makeStudy("1. e4 e5 (1... a5 2. d4 b6 3. c4 c6) 2. Nf3 Nc6");
    const [common, rare] = ["e4 e5 Nf3 Nc6", "e4 a5 d4 b6 c4 c6"];
    const asked = explorer({
      [before(study, common, 1)]: { e5: 99_995, a5: 5 },
      [before(study, common, 3)]: { Nc6: 10 },
    });
    const out = await settle(computeStudyWeights(study));
    const weight = out.lines.get(study.lines.find((l) => sans(l) === rare)!.id)!.weight!;
    expect(weight).toBeCloseTo(0.005);
    expect(asked).toHaveLength(6); // two positions and one end, in each database
    expect(out.completed).toBe(true);
  });

  it("shows what it knows before it ends", async () => {
    const moves = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6";
    const study = makeStudy(moves + " (7... O-O)");
    const line = study.lines[0];
    const games: Record<string, Record<string, number>> = {};
    for (const m of line.moves)
      games[positionKey(m.fenBefore)] = { [m.san]: 9, h6: 1 };
    explorer(games);
    const partial: (number | undefined)[] = [];
    const out = await settle(
      computeStudyWeights(study, {
        onPartial: (r) => {
          expect(r.completed).toBe(false);
          partial.push(r.lines.get(line.id)!.weight);
        },
      }),
    );
    expect(partial.length).toBeGreaterThan(0);
    expect(out.lines.get(line.id)!.weight).toBeCloseTo(100 * 0.9 ** 7);
  });

  it("gives up when Lichess can't be reached, instead of trying every position", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    setLichessToken("lip_test");
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({}, 400));
    const replies = ["e5", "c5", "e6", "c6", "d6", "g6", "Nf6", "d5"];
    const study = makeStudy(replies.map((r) => `1. e4 ${r} 2. ${r === "d5" ? "exd5" : "a3"} a6`));
    // Give the first position, so that there are many next ones.
    const fen = positionKey(study.lines[0].moves[1].fenBefore);
    f.mockImplementation(async (input) =>
      new URL(String(input)).searchParams.get("fen") === fen
        ? json({ white: 80, moves: replies.map((san) => ({ san, white: 10 })) })
        : json({}, 400),
    );
    const out = await settle(computeStudyWeights(study));
    expect(out).toMatchObject({ completed: false, gaveUp: true });
    expect(f).toHaveBeenCalledTimes(7); // the first position in each database, and 5 failures
  });

  it("what the user is waiting for doesn't wait like the background work", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const t0 = Date.now();
    const at: Record<string, number> = {};
    const task = (name: string) => async () => void (at[name] = Date.now() - t0);
    const queue = new RequestQueue(1000, 200);
    void queue.run(task("one"));
    void queue.run(task("two"));
    await vi.advanceTimersByTimeAsync(300);
    void queue.run(task("urgent"), { priority: "interactive" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(at).toEqual({ one: 0, urgent: 300, two: 1300 });
  });

  it("slows down for good when Lichess asks for fewer requests", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    const t0 = Date.now();
    const at: number[] = [];
    const queue = new RequestQueue(1000, 200);
    for (let i = 0; i < 3; i++)
      void queue.run(async () => {
        at.push(Date.now() - t0);
        if (at.length === 1) throw new RetryLater(60_000, true);
      });
    await vi.advanceTimersByTimeAsync(30_000);
    void queue.run(async () => void at.push(Date.now() - t0), { priority: "interactive" });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(at).toEqual([0, 60_000, 62_000, 64_000, 66_000]); // nobody jumps the pause
  });

  it("never calls Lichess without a token", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    await expect(fetchExplorer("gm", makeStudy("1. e4").lines[0].moves[0].fenAfter)).rejects.toThrow(ExplorerAuthError);
    expect(f).not.toHaveBeenCalled();
  });

  it("a failed request leaves the probability unknown, not 0 %", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    setLichessToken("lip_test");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({}, 400));
    const study = makeStudy("1. d4 d5");
    const out = await settle(computeStudyWeights(study));
    expect(out.completed).toBe(false);
    expect(out.lines.get(study.lines[0].id)?.weight).toBeUndefined();
  });
});

it("keeps masters data cached by earlier versions", () => {
  const fen = makeStudy("1. e4").lines[0].moves[0].fenAfter;
  const out = migrateMastersV2({ [fen]: data(5, { e5: 5 }) }, "y=-");
  expect(Object.keys(out)).toEqual([`y=-::${positionKey(fen)}`]);
});
