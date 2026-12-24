import { get, set } from "idb-keyval";
import { describe, expect, it } from "vitest";
import { exportAll, importAll, InvalidBackupError, mergeBackups, readBackup } from "../src/backup";
import { decryptJson, deriveSyncKey, encryptJson, isEnvelope } from "../src/crypto";
import { analyzeGame, type RealGame } from "../src/games";
import { PersistentCache } from "../src/persistentCache";
import { getSettings, sanitizeSettings, setLichessToken } from "../src/settings";
import type { Study } from "../src/types";
import { makeStudy, sans } from "./helpers";

const STUDIES = "chessmemo.studies";
const wrap = (studies: unknown, extra: object = {}) => ({ v: 1, exportedAt: 1, data: { [STUDIES]: studies, ...extra } });
const studiesOf = (b: { data: Record<string, unknown> }) => b.data[STUDIES] as Study[];

describe("persistent cache", () => {
  it("doesn't wipe stored data when a tab closes before loading it", async () => {
    await set("c1", { a: 1 });
    await new PersistentCache<number>("c1").flush();
    expect(await get("c1")).toEqual({ a: 1 });
  });

  it("merges what two tabs write", async () => {
    const [x, y] = [new PersistentCache<number>("c2"), new PersistentCache<number>("c2")];
    await Promise.all([x.load(), y.load()]);
    x.put("a", 1);
    y.put("b", 2);
    await x.flush();
    await y.flush();
    expect(await get("c2")).toEqual({ a: 1, b: 2 });
  });
});

describe("backup", () => {
  it("round-trips the user's data", async () => {
    await set(STUDIES, [makeStudy("1. e4 e5 (1... c5)")]);
    const file = JSON.parse(JSON.stringify(await exportAll()));
    await set(STUDIES, []);
    await importAll(file);
    expect((await get<Study[]>(STUDIES))![0].lines).toHaveLength(2);
  });

  it("never contains a credential", async () => {
    setLichessToken("lip_SECRET");
    localStorage.setItem("chessmemo.profile", JSON.stringify({ name: "n", token: "ghp_SECRET", gistId: "g" }));
    expect(JSON.stringify(await exportAll())).not.toContain("SECRET");
    const old = readBackup({ ...wrap([]), settings: { lichessToken: "lip_SECRET" } });
    expect(JSON.stringify(old)).not.toContain("SECRET");
  });

  it("rejects what isn't a backup and leaves the data alone", async () => {
    await set(STUDIES, [makeStudy("1. e4 e5")]);
    for (const bad of [null, [], "x", {}, { v: 2, data: {} }, { v: 1 }])
      await expect(importAll(bad)).rejects.toThrow(InvalidBackupError);
    expect(await get<Study[]>(STUDIES)).toHaveLength(1);
  });

  it("drops hostile content", () => {
    const game = { id: "1", url: "javascript:alert(1)", color: "white", speed: "blitz", createdAt: 1, opponent: "x", moves: ["e4"] };
    const b = readBackup(wrap([makeStudy("1. e4 e5"), { junk: true }, 3], { "chessmemo.lichessGames": [game] }));
    expect(studiesOf(b)).toHaveLength(1);
    expect(JSON.stringify(b)).not.toContain("javascript:");
  });

  it("merging keeps both repertoires and each line's latest progress", () => {
    const base = makeStudy("1. e4 e5 (1... c5)");
    const progress = (sig: string, level: number, lastReview: number): Study => ({
      ...base,
      lines: base.lines.map((l) => (sans(l) === sig ? { ...l, attempts: 1, sched: { level, lastReview, due: lastReview } } : l)),
    });
    const m = mergeBackups(
      wrap([progress("e4 e5", 4, 200), makeStudy("1. d4", "white", { id: "mine" })]),
      wrap([progress("e4 c5", 6, 300), makeStudy("1. c4", "white", { id: "theirs" })]),
    );
    expect(studiesOf(m).map((s) => s.id).sort()).toEqual(["mine", "study-1", "theirs"]);
    const lines = studiesOf(m).find((s) => s.id === "study-1")!.lines;
    expect(Object.fromEntries(lines.map((l) => [sans(l), l.sched.level]))).toEqual({ "e4 e5": 4, "e4 c5": 6 });
  });
});

describe("encryption", () => {
  it("opens with the right passphrase only", async () => {
    const k = await deriveSyncKey("correct horse", undefined, 100_000);
    const e = await encryptJson({ secret: "ñ♞" }, k);
    expect(isEnvelope(e)).toBe(true);
    expect(JSON.stringify(e)).not.toContain("secret");
    expect(await decryptJson(e, await deriveSyncKey("correct horse", e.salt, e.iterations))).toEqual({ secret: "ñ♞" });
    await expect(decryptJson(e, await deriveSyncKey("wrong", e.salt, e.iterations))).rejects.toThrow();
    const flipped = { ...e, data: (e.data[0] === "A" ? "B" : "A") + e.data.slice(1) };
    await expect(decryptJson(flipped, k)).rejects.toThrow();
  });
});

it("falls back to safe settings", () => {
  const s = sanitizeSettings({ srsLevels: "x", theme: "<b>", pieceSet: "../../evil", opponentDelayMs: "NaN" });
  expect(s).toMatchObject({ theme: getSettings().theme, pieceSet: getSettings().pieceSet, opponentDelayMs: getSettings().opponentDelayMs });
  expect(s.srsLevels.length).toBeGreaterThan(1);
});

describe("real games", () => {
  const study = makeStudy("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6");
  const play = (moves: string) => analyzeGame(study, { color: "white", moves: moves.split(" ") } as RealGame);
  it("flags a mistake from move 3 on, and treats earlier ones as another opening", () => {
    expect(play("e4 e5 Nf3 Nc6 Bc4")).toEqual({ kind: "deviation", fullmove: 3, played: "Bc4", expected: ["Bb5"] });
    expect(play("e4 e5 f4").kind).toBe("off");
    expect(play("e4 e5 Nf3 Nc6 Bb5 Nf6").kind).toBe("followed");
  });
});
