import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Chess } from "chess.js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { positionKey, scoreToCp } from "../src/chessUtil";
import { clearEngineCache, lookupEval, lookupPair, moveLoss } from "../src/engineCache";
import { analyseHere, bestMoves, readInfo } from "../src/localEngine";
import { updateSettings } from "../src/settings";
import { json } from "./helpers";

const DIR = "public/engine/";
const FILE = "stockfish-19-lite-single";

// The real engine, as a process instead of a browser worker. Node would take it
// for an ES module inside this project, so it runs from a copy.
const copy = mkdtempSync(join(tmpdir(), "chessmemo-engine-"));
cpSync(DIR, copy, { recursive: true });
afterAll(() => rmSync(copy, { recursive: true }));
let started = 0;
let sent: string[] = [];
let broken = false;
class EngineWorker {
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private p: ChildProcessWithoutNullStreams | null = null;
  constructor(url: string) {
    started++;
    if (broken) {
      setTimeout(() => this.onerror?.());
      return;
    }
    this.p = spawn(process.execPath, [join(copy, url.split("/").at(-1)!)]);
    this.p.on("exit", (code) => code && this.onerror?.());
    createInterface({ input: this.p.stdout }).on("line", (data) => this.onmessage?.({ data }));
  }
  postMessage(s: string) {
    sent.push(s);
    this.p?.stdin.write(`${s}\n`);
  }
  terminate() {
    this.p?.kill();
  }
}

const fenAfter = (moves: string) => {
  const c = new Chess();
  moves.split(" ").filter(Boolean).forEach((m) => c.move(m));
  return c.fen();
};
const cloud = (reply: (fen: string) => Response) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
    reply(new URL(String(url)).searchParams.get("fen")!),
  );
const never = () => json({}, 404);
// Black hangs the queen: 1. e4 e5 2. Nf3 Qh4??
const QUEEN_LOST = fenAfter("e4 e5 Nf3 Qh4");
const WHITE_QUEEN_LOST = fenAfter("e4 e5 Qh5 Nf6 Qxh7");

vi.setConfig({ testTimeout: 20_000 });
vi.stubGlobal("Worker", EngineWorker);
// Requests to Lichess are spaced out; don't wait for that here.
const realTimeout = setTimeout;
vi.stubGlobal("setTimeout", (f: () => void, ms = 0) => realTimeout(f, ms > 0 && ms <= 800 ? 0 : ms));

beforeEach(async () => {
  await clearEngineCache();
  sent = [];
  broken = false;
});

it("ships the engine files exactly as published", () => {
  const sha = (f: string) => createHash("sha256").update(readFileSync(DIR + f)).digest("hex");
  const readme = readFileSync(`${DIR}README.md`, "utf8");
  for (const f of [`${FILE}.js`, `${FILE}.wasm`]) expect(readme).toContain(`${sha(f)}  ${f}`);
});

describe("the engine on this device", () => {
  it("scores from White's point of view, whoever is to move", async () => {
    const score = async (fen: string) => {
      const out = await analyseHere(fen, { depth: 10 });
      if (out.status !== "ok") throw new Error(out.status);
      return scoreToCp(out.result.lines[0])!;
    };
    expect(await score(QUEEN_LOST)).toBeGreaterThan(400); // White to move
    expect(await score(WHITE_QUEEN_LOST)).toBeLessThan(-400); // Black to move
    // Fool's mate: Black mates in one, then White does with colours reversed.
    expect(await score(fenAfter("f3 e5 g4"))).toBeLessThan(-90_000);
    expect(await score(fenAfter("e4 f6 d4 g5"))).toBeGreaterThan(90_000);
  });

  it("gives several variations, best first, that can be played", async () => {
    const updates: number[] = [];
    const out = await analyseHere(fenAfter("e4 e5 Nf3 Nc6 Bc4 Bc5"), {
      multiPv: 3,
      depth: 12,
      onUpdate: (r) => updates.push(r.depth!),
    });
    if (out.status !== "ok") throw new Error(out.status);
    const { lines, depth, local } = out.result;
    expect({ n: lines.length, depth, local }).toEqual({ n: 3, depth: 12, local: true });
    expect(lines.map((l) => l.cp!)).toEqual([...lines.map((l) => l.cp!)].sort((a, b) => b - a));
    for (const l of lines) expect(l.pv.length).toBeGreaterThan(3);
    expect(updates.length).toBeGreaterThan(5);
  });

  it("reads castling and ignores unfinished scores", () => {
    const fen = fenAfter("e4 e5 Nf3 Nc6 Bc4 Bc5");
    const line = (score: string) =>
      `info depth 9 seldepth 12 multipv 2 score ${score} nodes 1 nps 1 hashfull 0 time 1 pv e1g1 g8f6`;
    expect(readInfo(line("cp 30"), fen)).toEqual({
      depth: 9,
      index: 1,
      pv: { cp: 30, pv: ["O-O", "Nf6"], firstUci: "e1g1" },
    });
    expect(readInfo(line("cp 30 lowerbound"), fen)).toBeNull();
    expect(readInfo("info string hello", fen)).toBeNull();
    expect(readInfo("info depth 5 seldepth 5 multipv 1 score mate -2 nodes 1 pv g8f6", fenAfter("e4"))!.pv.mate).toBe(2);
    expect(Object.is(readInfo("info depth 5 seldepth 5 multipv 1 score cp 0 nodes 1 pv g8f6", fenAfter("e4"))!.pv.cp, 0)).toBe(true);
  });

  it("answers finished and impossible positions without the engine", async () => {
    sent = [];
    expect(await analyseHere("7k/5Q2/6K1/8/8/8/8/8 b - -")).toMatchObject({ status: "ok", result: { lines: [{ cp: 0 }] } });
    expect(await analyseHere(fenAfter("f3 e5 g4 Qh4"))).toEqual({ status: "miss" });
    expect(await analyseHere("8/8/8/8/8/8/8/8 w - -")).toEqual({ status: "error" });
    expect(sent).toEqual([]);
  });

  it("stops as soon as the board moves on", async () => {
    const abort = new AbortController();
    const t = Date.now();
    const slow = analyseHere(fenAfter("d4 d5"), { depth: 60, ms: 20_000, signal: abort.signal, onUpdate: () => abort.abort() });
    expect(await slow).toEqual({ status: "error" });
    expect((await analyseHere(QUEEN_LOST, { depth: 8 })).status).toBe("ok");
    expect(Date.now() - t).toBeLessThan(5000);
  });
});

describe("scores", () => {
  it("come from Lichess if it has them, and from here if not", async () => {
    const f = cloud((fen) => (fen === positionKey(QUEEN_LOST) ? json({ depth: 40, pvs: [{ moves: "f3h4", cp: 900 }] }) : never()));
    sent = [];
    expect(await lookupEval(QUEEN_LOST)).toMatchObject({ cp: 900, depth: 40, notCached: false });
    expect(sent).toEqual([]);
    const here = await lookupEval(WHITE_QUEEN_LOST);
    expect(here).toMatchObject({ notCached: false, local: true });
    expect(await lookupEval(WHITE_QUEEN_LOST)).toEqual(here); // remembered
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("ask Lichess again after a month, and keep the score meanwhile", async () => {
    const f = cloud(never);
    const here = await lookupEval(QUEEN_LOST);
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 31 * 86_400_000);
    expect((await lookupEval(QUEEN_LOST))!.cp).toBe(here!.cp);
    expect(f).toHaveBeenCalledTimes(2);
    await lookupEval(QUEEN_LOST);
    expect(f).toHaveBeenCalledTimes(2); // asked just now
    vi.spyOn(Date, "now").mockImplementation(() => now + 62 * 86_400_000);
    cloud(() => json({ depth: 40, pvs: [{ moves: "f3h4", cp: 901 }] }));
    const deep = await lookupEval(QUEEN_LOST);
    expect(deep).toMatchObject({ cp: 901 });
    expect(deep!.local).toBeUndefined();
  });

  it("work offline, and ask Lichess once there's a connection", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    // Background work waits for Lichess instead.
    expect(await lookupEval(QUEEN_LOST, { priority: "background" })).toBeNull();
    expect(await lookupEval(QUEEN_LOST)).toMatchObject({ local: true });
    cloud(() => json({ depth: 40, pvs: [{ moves: "f3h4", cp: 900 }] }));
    expect(await lookupEval(QUEEN_LOST)).toMatchObject({ cp: 900 });
  });

  it("stay unknown if this is turned off or the engine can't start", async () => {
    cloud(never);
    updateSettings({ localEngine: false });
    expect(await lookupEval(QUEEN_LOST)).toMatchObject({ notCached: true });
    updateSettings({ localEngine: true });
    expect(await lookupEval(QUEEN_LOST)).toMatchObject({ local: true }); // no need to wait a month
  });

  it("are compared only with others from the same place", async () => {
    const [a, b] = [fenAfter("e4 e5 Nf3 Nc6"), fenAfter("e4 e5 Nf3 d6")];
    cloud((fen) => (fen === positionKey(a) ? json({ depth: 50, pvs: [{ moves: "f1b5", cp: 7777 }] }) : never()));
    const pair = await lookupPair(a, b);
    expect(pair!.map((e) => e.local)).toEqual([true, true]);
    expect(pair![0].cp).toBeLessThan(200);
    expect(await lookupEval(a)).toMatchObject({ cp: 7777 }); // Lichess's is still the one shown
    expect((await lookupPair(b, a))!.map((e) => e.local)).toEqual([true, true]);
  });

  it("tell a blunder from a good move, for both sides", async () => {
    cloud(never);
    expect(await moveLoss(fenAfter("e4 e5 Nf3"), "Nc6", "Qh4")).toBeGreaterThan(400);
    expect(await moveLoss(fenAfter("e4 e5 Qh5 Nf6"), "Qxe5+", "Qxh7")).toBeGreaterThan(300);
    expect(Math.abs((await moveLoss(fenAfter("e4 e5 Nf3"), "Nc6", "Nf6"))!)).toBeLessThan(80);
  });

  it("“best moves” prefers Lichess and falls back here", async () => {
    cloud(() => json({ depth: 40, pvs: [{ moves: "f3h4", cp: 900 }] }));
    const deep = await bestMoves(QUEEN_LOST, 1);
    expect(deep.status === "ok" && !deep.result.local).toBe(true);
    cloud(never);
    expect(await bestMoves(QUEEN_LOST, 1, { depth: 8 })).toMatchObject({ status: "ok", result: { local: true, lines: [{ pv: expect.arrayContaining(["Nxh4"]) }] } });
    updateSettings({ localEngine: false });
    expect(await bestMoves(QUEEN_LOST, 1)).toEqual({ status: "miss" });
  });
});

// Last: it closes the running engine.
it("copes with an engine that can't start", async () => {
  vi.resetModules();
  const { analyseHere: fresh } = await import("../src/localEngine");
  broken = true;
  const before = started;
  expect(await fresh(QUEEN_LOST)).toEqual({ status: "error" });
  expect(await fresh(QUEEN_LOST, { priority: "background" })).toEqual({ status: "error" });
  expect(started).toBe(before + 1); // background work doesn't insist
  broken = false;
  expect((await fresh(QUEEN_LOST, { depth: 8 })).status).toBe("ok"); // the user can
});
