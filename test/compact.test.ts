import { describe, expect, it } from "vitest";
import { packStudies } from "../src/compact";
import type { Study } from "../src/types";
import { sanitizeStudies } from "../src/validate";
import { makeStudy, sans } from "./helpers";

const PGN = `1. e4 {King's pawn} e5 (1... d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 e6 5. bxa8=Q) 2. Nf3 Nc6
  3. Bb5 a6 4. O-O (4. Bxc6 dxc6 {Exchange}) 4... Nf6`;
const travel = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const roundTrip = async (s: Study[]) => sanitizeStudies(travel(await packStudies(s)));

describe("compact repertoires", () => {
  it("come back exactly the same, with notes, progress and promotions", async () => {
    const study = makeStudy(PGN);
    study.lines[0] = { ...study.lines[0], attempts: 7, misses: 2, moveTimes: { 2: [900] }, paused: true, weight: 12.5 };
    const packed = JSON.stringify(await packStudies([study]));
    expect(packed).not.toContain("fenBefore");
    expect(packed.length).toBeLessThan(JSON.stringify([study]).length / 3);
    expect(await roundTrip([study])).toEqual(sanitizeStudies(travel([study])));
  });

  it("accept positions written by an older chess.js, which differ in en passant", async () => {
    const study = travel(makeStudy("1. e4 e5"));
    study.lines[0].moves[0].fenAfter = study.lines[0].moves[0].fenAfter.replace(" - 0 1", " e3 0 1");
    expect(JSON.stringify(await packStudies([study]))).not.toContain("fenAfter");
  });

  it("keep in full a line that couldn't be worked out again", async () => {
    const study = travel(makeStudy("1. e4 e5 2. Nf3"));
    study.lines[0].moves.shift();
    expect(await roundTrip([study])).toEqual(sanitizeStudies(travel([study])));
  });

  it("drop only the damaged line", async () => {
    const [packed] = travel(await packStudies([makeStudy(["1. e4 e5", "1. d4 d5"])])) as { lines: { moves: string }[] }[];
    packed.lines[0].moves = "e4 Ke4";
    expect(sanitizeStudies([packed])[0].lines.map(sans)).toEqual(["d4 d5"]);
  });
});
