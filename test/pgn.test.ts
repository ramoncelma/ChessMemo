import { describe, expect, it } from "vitest";
import { buildLines, splitPgn } from "../src/pgn";
import { enumerateLines, mergeTrees, parsePgn, PgnError, treeToPgn } from "../src/pgnTree";
import { sans } from "./helpers";

const PGN = '[Event "X"]\n\n1. e4 {best} e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6) 2. Nf3 $1 Nc6 *';

describe("PGN", () => {
  it("turns every variation into a line", () => {
    expect(buildLines(PGN, "white").map(sans).sort()).toEqual([
      "e4 c5 Nf3 d6",
      "e4 c5 c3 d5",
      "e4 e5 Nf3 Nc6",
    ].sort());
  });

  it("round-trips through a tree", () => {
    const again = parsePgn(treeToPgn(parsePgn(PGN), "X"));
    const list = (t: typeof again) => enumerateLines(t).map((l) => l.map((n) => n.san).join(" ")).sort();
    expect(list(again)).toEqual(list(parsePgn(PGN)));
    expect(again.children[0].comment).toBe("best");
  });

  it("merges trees without repeating shared moves", () => {
    const t = mergeTrees(parsePgn("1. e4 e5"), parsePgn("1. e4 c5"));
    expect(t.children).toHaveLength(1);
    expect(t.children[0].children.map((n) => n.san)).toEqual(["e5", "c5"]);
  });

  it("names the illegal move", () => {
    expect(() => parsePgn("1. e4 e5 2. Ke3")).toThrowError(PgnError);
    try {
      parsePgn("1. e4 e5 2. Ke3");
    } catch (e) {
      expect(e).toMatchObject({ code: "illegal", detail: expect.stringContaining("Ke3") });
    }
  });

  it("splits a study export into chapters", () => {
    const text = '[Event "A"]\n\n1. e4 {note\n[Event "not a header"]} e5 *\n\n\n[Event "B"]\n\n1. d4 *\n';
    expect(splitPgn(text)).toHaveLength(2);
    expect(splitPgn("1. e4 e5")).toHaveLength(1);
  });
});
