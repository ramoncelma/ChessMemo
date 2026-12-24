import { describe, expect, it, vi } from "vitest";
import { positionKey } from "../src/chessUtil";
import { coverage } from "../src/coverage";
import { setLichessToken } from "../src/settings";
import {
  computeStudyWeights,
  ExplorerAuthError,
  fetchExplorer,
  migrateMastersV2,
  traceLine,
  traceWeight,
  type ExplorerData,
} from "../src/weights";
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
  it("is unknown without data", () => {
    expect(coverage(makeStudy("1. e4 e5").lines, "white", "gm")).toBeNull();
  });
});

describe("explorer requests", () => {
  it("never calls Lichess without a token", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    await expect(fetchExplorer("gm", makeStudy("1. e4").lines[0].moves[0].fenAfter)).rejects.toThrow(ExplorerAuthError);
    expect(f).not.toHaveBeenCalled();
  });

  it("a failed request leaves the probability unknown, not 0 %", async () => {
    setLichessToken("lip_test");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({}, 400));
    const study = makeStudy("1. d4 d5");
    const out = await computeStudyWeights(study);
    expect(out.completed).toBe(false);
    expect(out.lines.get(study.lines[0].id)?.weight).toBeUndefined();
  }, 20_000);
});

it("keeps masters data cached by earlier versions", () => {
  const fen = makeStudy("1. e4").lines[0].moves[0].fenAfter;
  const out = migrateMastersV2({ [fen]: data(5, { e5: 5 }) }, "y=-");
  expect(Object.keys(out)).toEqual([`y=-::${positionKey(fen)}`]);
});
