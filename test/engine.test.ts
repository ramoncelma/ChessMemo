import { Chess } from "chess.js";
import { describe, expect, it, vi } from "vitest";
import { formatScore, lossFor, positionKey, safeGameUrl } from "../src/chessUtil";
import { arrowsFromEval, fetchEval } from "../src/engine";
import { json } from "./helpers";

const fenAfter = (...moves: string[]) => {
  const c = new Chess();
  moves.forEach((m) => c.move(m));
  return c.fen();
};

describe("engine scores", () => {
  it("are from White's point of view for both sides", () => {
    // Black to move: +100 → +300 is 200 worse for Black, and better for White.
    expect(lossFor("b", { cp: 100 }, { cp: 300 })).toBe(200);
    expect(lossFor("w", { cp: 100 }, { cp: 300 })).toBe(-200);
    expect(formatScore({ cp: 35 })).toMatch(/^\+0[.,]35?/);
  });

  it("treats mate as decisive", () => {
    expect(lossFor("w", { mate: 2 }, { cp: 50 })!).toBeGreaterThan(1000);
    expect(lossFor("w", { cp: 50 }, { mate: -3 })!).toBeGreaterThan(1000);
  });

  it("tells “never analysed” apart from a failure", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    f.mockResolvedValueOnce(json({}, 404));
    expect(await fetchEval(fenAfter())).toEqual({ status: "miss" });
    f.mockRejectedValueOnce(new TypeError("offline"));
    expect(await fetchEval(fenAfter())).toEqual({ status: "error" });
  });

  it("understands Lichess castling and draws arrows for the side to move", async () => {
    const fen = fenAfter("e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      json({ depth: 40, pvs: [{ moves: "e1h1 g8f6", cp: 20 }, { moves: "d2d3 g8f6", cp: 10 }] }),
    );
    const out = await fetchEval(fen, 2);
    if (out.status !== "ok") throw new Error("expected ok");
    expect(out.result.lines[0]).toMatchObject({ pv: ["O-O", "Nf6"], firstUci: "e1g1" });
    expect(arrowsFromEval(out.result, fen)[0].slice(0, 2)).toEqual(["e1", "g1"]);
  });
});

it("recognises transpositions", () => {
  expect(positionKey(fenAfter("d4", "Nf6", "c4", "e6"))).toBe(positionKey(fenAfter("c4", "e6", "d4", "Nf6")));
});

it("only lets game links through to the two chess sites", () => {
  expect(safeGameUrl("https://lichess.org/abc")).toBe("https://lichess.org/abc");
  expect(safeGameUrl("https://www.chess.com/game/live/1")).not.toBe("");
  for (const bad of ["javascript:alert(1)", "http://lichess.org/a", "https://lichess.org.evil.com/a", "data:text/html,x", 5])
    expect(safeGameUrl(bad)).toBe("");
});
