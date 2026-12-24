import { get, set } from "idb-keyval";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Study } from "../src/types";
import { makeStudy } from "./helpers";

const STUDIES = "chessmemo.studies";
const study = (id: string) => makeStudy("1. e4 e5", "white", { id, name: id });
const add = (id: string) => (all: Study[]) => [...all, study(id)];
const rename = (id: string, name: string) => (all: Study[]) =>
  all.map((s) => (s.id === id ? { ...s, name } : s));
const stored = async () => ((await get<Study[]>(STUDIES)) ?? []).map((s) => s.name).sort();

// Each tab has its own copy of the app's modules, on the same storage. A deaf one doesn't
// hear the others, as when both save at the same instant.
async function openTab({ deaf = false } = {}) {
  vi.resetModules();
  const real = globalThis.BroadcastChannel;
  if (deaf) Object.assign(globalThis, { BroadcastChannel: undefined });
  const store = await import("../src/studyStore");
  const storage = await import("../src/storage");
  Object.assign(globalThis, { BroadcastChannel: real });
  store.openStudies();
  await vi.waitFor(() => expect(store.getStudies()).not.toBeNull());
  return { ...store, ...storage, names: () => store.getStudies()!.map((s) => s.name).sort() };
}

describe("two tabs of the app", () => {
  beforeEach(() => set(STUDIES, [study("a")]));

  it("see each other's changes", async () => {
    const [one, two] = [await openTab(), await openTab()];
    one.updateStudies(add("b"));
    await vi.waitFor(() => expect(two.names()).toEqual(["a", "b"]));
    two.updateStudies((all) => all.filter((s) => s.id !== "a"));
    await vi.waitFor(() => expect(one.names()).toEqual(["b"]));
    expect(await stored()).toEqual(["b"]);
  });

  it("don't undo each other, even saving at the same time", async () => {
    const [one, two] = [await openTab({ deaf: true }), await openTab({ deaf: true })];
    one.updateStudies(add("b"));
    two.updateStudies(rename("a", "A"));
    one.updateStudies(add("c"));
    two.updateStudies(add("d"));
    await vi.waitFor(async () => expect(await stored()).toEqual(["A", "b", "c", "d"]));
    // The one that saved last has it all; the other gets it with its next change.
    for (const tab of [one, two]) tab.updateStudies((all) => [...all]);
    await vi.waitFor(() => {
      expect(one.names()).toEqual(["A", "b", "c", "d"]);
      expect(two.names()).toEqual(["A", "b", "c", "d"]);
    });
  });

  it("hold up under many changes at random moments", async () => {
    const tabs = [await openTab(), await openTab(), await openTab({ deaf: true })];
    const expected = ["a"];
    let seed = 3;
    for (let i = 0; i < 60; i++) {
      seed = (seed * 48271) % 2147483647;
      tabs[seed % 3].updateStudies(add(`s${i}`));
      expected.push(`s${i}`);
      if (seed % 5 < 2) await new Promise((r) => setTimeout(r, seed % 4));
    }
    await vi.waitFor(async () => expect(await stored()).toEqual(expected.sort()));
  });

  it("save changes made together in one go, and keep them if saving fails", async () => {
    const tab = await openTab();
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    tab.updateStudies(add("b"));
    tab.updateStudies(rename("b", "B"));
    await vi.waitFor(async () => expect(await stored()).toEqual(["B", "a"]));
    expect(put.mock.calls.filter(([, key]) => key === STUDIES)).toHaveLength(1);

    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    put.mockImplementationOnce(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    tab.updateStudies(add("c"));
    await vi.waitFor(() => expect(quiet).toHaveBeenCalled());
    vi.restoreAllMocks();
    const other = await openTab({ deaf: true });
    other.updateStudies(add("d"));
    await vi.waitFor(async () => expect(await stored()).toEqual(["B", "a", "d"]));
    tab.updateStudies(add("e"));
    await vi.waitFor(async () => expect(await stored()).toEqual(["B", "a", "c", "d", "e"]));
  });

  it("don't write combined data over something newer", async () => {
    const [one, two] = [await openTab(), await openTab()];
    const basis = { revision: await one.storedRevision() };
    two.updateStudies(add("b"));
    await vi.waitFor(async () => expect(await stored()).toEqual(["a", "b"]));
    await expect(one.replaceData([[STUDIES, []]], basis)).rejects.toThrow(one.ChangedError);
    expect(one.dataReplaced()).toBe(false);
    await one.replaceData([[STUDIES, [study("z")]]], { revision: await one.storedRevision() });
    await vi.waitFor(() => expect(two.names()).toEqual(["z"]));
  });

  it("add their own games without losing the other's", async () => {
    const game = (id: string) => ({ id, url: "", color: "white" as const, speed: "", createdAt: 1, opponent: id, moves: ["e4"] });
    const { updateManualGames } = await import("../src/games");
    await Promise.all(["x", "y", "z"].map((id) => updateManualGames((all) => [...all, game(id)])));
    expect(((await get("chessmemo.manualGames")) as { id: string }[]).map((g) => g.id)).toEqual(["x", "y", "z"]);
  });
});
