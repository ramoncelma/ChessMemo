import { get, set } from "idb-keyval";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { markDirty } from "../src/dirty";
import {
  createProfile, enableEncryption, forgetBase, getProfile, getSyncState, linkProfile, mergeWithCloud, pullFromCloud,
  pushToCloud, signOut, syncOnStart,
} from "../src/sync";
import { loadStudies, saveStudies } from "../src/storage";
import type { Study } from "../src/types";
import { json, makeStudy } from "./helpers";

const STUDIES = "chessmemo.studies";

// A tiny in-memory GitHub.
class FakeGitHub {
  gists = new Map<string, { id: string; description: string; public: boolean; file: string; revisions: string[] }>();
  private n = 0;
  log: string[] = [];
  handle = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.github.com") throw new Error(`unexpected host ${url.origin}`);
    const [, , id, sub] = url.pathname.split("/");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const [file] = Object.keys(body?.files ?? {});
    this.log.push(`${method} ${file ?? ""}`.trim());
    if (!id && method === "GET") return json([...this.gists.values()].map((g) => this.dto(g)));
    if (!id) {
      const g = { id: `g${++this.n}`, description: body.description, public: body.public, file, revisions: [body.files[file].content] };
      this.gists.set(g.id, g);
      return json(this.dto(g), 201);
    }
    const g = this.gists.get(id);
    if (!g) return json({}, 404);
    if (method === "DELETE") return this.gists.delete(id), new Response(null, { status: 204 });
    if (method === "PATCH") g.revisions.push(body.files[file].content);
    return json(sub === "commits" ? this.dto(g).history : this.dto(g));
  };
  private dto(g: { id: string; description: string; file: string; revisions: string[] }) {
    return {
      id: g.id,
      description: g.description,
      files: { [g.file]: { content: g.revisions.at(-1) } },
      history: g.revisions.map((_, i) => ({ version: `${g.id}-v${i}` })).reverse(),
    };
  }
  of = (kind: string) => [...this.gists.values()].filter((g) => g.description.startsWith(`ChessMemo ${kind}: `));
  only() {
    expect(this.of("profile")).toHaveLength(1);
    return this.of("profile")[0];
  }
}

const ids = async () => ((await get<Study[]>(STUDIES)) ?? []).map((s) => s.id).sort();
const device = (id: string) => set(STUDIES, [makeStudy("1. e4 e5", "white", { id })]);

describe("cloud sync", () => {
  let gh: FakeGitHub;
  beforeEach(async () => {
    await signOut();
    gh = new FakeGitHub();
    vi.spyOn(globalThis, "fetch").mockImplementation(gh.handle as typeof fetch);
  });
  afterEach(() => void vi.restoreAllMocks());

  // The other device has what's in the cloud, except `without`, and adds a study.
  async function otherDevicePushes(id: string, ...without: string[]) {
    const b = JSON.parse(gh.only().revisions.at(-1)!);
    b.data[STUDIES] = [
      ...b.data[STUDIES].filter((s: Study) => !without.includes(s.id)),
      makeStudy("1. d4 d5", "white", { id }),
    ];
    gh.only().revisions.push(JSON.stringify(b));
  }

  it("creates an unlisted gist without the token in it", async () => {
    await device("a");
    await createProfile("me", "ghp_SECRET");
    expect(gh.only().public).toBe(false);
    expect(gh.only().revisions[0]).not.toContain("SECRET");
  });

  it("refuses to overwrite another device's changes, then combines both", async () => {
    await device("a");
    await createProfile("me", "t");
    await otherDevicePushes("b");
    await expect(pushToCloud()).rejects.toMatchObject({ code: "conflict" });
    expect(getSyncState().kind).toBe("conflict");
    expect(gh.only().revisions).toHaveLength(2);
    await mergeWithCloud();
    expect(await ids()).toEqual(["a", "b"]);
    await syncOnStart(); // the reload that follows
    expect(getSyncState().kind).toBe("ok");
    expect(gh.only().revisions).toHaveLength(3);
    expect(JSON.parse(gh.only().revisions[2]).data[STUDIES]).toHaveLength(2);
  });

  it("applies what each device deleted when combining", async () => {
    await set(STUDIES, ["a", "b", "c"].map((id) => makeStudy("1. e4 e5", "white", { id })));
    await createProfile("me", "t");
    await otherDevicePushes("theirs", "b");
    const mine = (await get<Study[]>(STUDIES))!.filter((s) => s.id !== "a");
    await set(STUDIES, [...mine, makeStudy("1. c4", "white", { id: "mine" })]);
    markDirty();
    await mergeWithCloud();
    expect(await ids()).toEqual(["c", "mine", "theirs"]);
  });

  it("background work can't save the app's old data over what was just combined", async () => {
    await device("a");
    await createProfile("me", "t");
    const memory = await loadStudies(); // the app is running
    await otherDevicePushes("b");
    markDirty();
    await mergeWithCloud();
    await saveStudies(memory, () => memory); // a score arrives before the page reloads
    expect(await ids()).toEqual(["a", "b"]);

    await syncOnStart();
    const three = [...(await loadStudies()), makeStudy("1. c4", "white", { id: "c" })];
    await saveStudies(three, () => three);
    expect(await ids()).toEqual(["a", "b", "c"]); // after reloading it can save again

    const before = await loadStudies();
    await pullFromCloud();
    expect(getSyncState().kind).toBe("syncing"); // until the page reloads
    await saveStudies(before, () => before);
    expect(await ids()).toEqual(["a", "b"]);
  });

  it("combining keeps what another tab saves meanwhile", async () => {
    await device("a");
    await createProfile("me", "t");
    await otherDevicePushes("b");
    markDirty();
    vi.resetModules();
    const tab = await import("../src/storage");
    const c = makeStudy("1. c4", "white", { id: "c" });
    const before = await tab.loadStudies();
    await tab.saveStudies(before, () => before); // so that its connection is open
    const all = [...before, c];
    // Just after the repertoires have been read to combine them.
    const real = IDBObjectStore.prototype.get;
    let saved = false;
    vi.spyOn(IDBObjectStore.prototype, "get").mockImplementation(function (this: IDBObjectStore, key) {
      if (key === "chessmemo.lichessCache.v2" && !saved) {
        saved = true;
        void tab.saveStudies(all, (now) => [...now, c]);
      }
      return real.call(this, key);
    });
    await mergeWithCloud();
    expect(saved).toBe(true);
    expect(await ids()).toEqual(["a", "b", "c"]);
  });

  it("keeps everything when it doesn't know what both had in common", async () => {
    await device("a");
    await createProfile("me", "t");
    await otherDevicePushes("b", "a");
    await forgetBase();
    markDirty();
    await mergeWithCloud();
    expect(await ids()).toEqual(["a", "b"]);

    // A base from another revision is as good as none.
    await syncOnStart();
    await otherDevicePushes("c", "a");
    await set("chessmemo.syncBase", { ...(await get<object>("chessmemo.syncBase")), version: "other" });
    markDirty();
    await mergeWithCloud();
    expect(await ids()).toEqual(["a", "b", "c"]);
  });

  it("gets the common copy once on devices synced by earlier versions", async () => {
    await device("a");
    await createProfile("me", "t");
    await forgetBase();
    await syncOnStart();
    await vi.waitFor(async () =>
      expect(await get("chessmemo.syncBase")).toMatchObject({ version: getProfile()!.lastVersion }),
    );
  });

  it("never exports the common copy, and drops it on signing out", async () => {
    await device("a");
    await createProfile("me", "t");
    expect(await get("chessmemo.syncBase")).toBeDefined();
    expect(gh.only().revisions[0]).not.toContain("syncBase");
    await signOut();
    expect(await get("chessmemo.syncBase")).toBeUndefined();
  });

  it("doesn't mark the device as synced if the upload after combining fails", async () => {
    await device("a");
    await createProfile("me", "t");
    await otherDevicePushes("b");
    markDirty();
    await mergeWithCloud();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await syncOnStart();
    expect(getSyncState().kind).toBe("offline");
    vi.spyOn(globalThis, "fetch").mockImplementation(gh.handle as typeof fetch);
    await syncOnStart();
    expect(gh.only().revisions).toHaveLength(3);
  });

  it("pulls at start, but asks when both sides changed", async () => {
    await device("a");
    await createProfile("me", "t");
    await otherDevicePushes("b");
    await syncOnStart();
    expect(await ids()).toEqual(["a", "b"]);
    await otherDevicePushes("c");
    markDirty();
    await syncOnStart();
    expect(getSyncState().kind).toBe("conflict");
    expect(await ids()).toEqual(["a", "b"]);
  });

  it("linking a device keeps what it had", async () => {
    await device("a");
    await createProfile("me", "t");
    await signOut();
    await device("local");
    await linkProfile("me", "t", "");
    expect(await ids()).toEqual(["a", "local"]);
  });

  it("encrypting replaces the readable gist, and needs the passphrase to link", async () => {
    await device("a");
    await createProfile("me", "t");
    const readable = gh.only().id;
    await enableEncryption("a long passphrase");
    expect(gh.gists.has(readable)).toBe(false);
    expect(gh.only().revisions.join()).not.toContain(STUDIES);
    await signOut();
    await expect(linkProfile("me", "t", "")).rejects.toMatchObject({ code: "passphrase" });
    await expect(linkProfile("me", "t", "nope")).rejects.toMatchObject({ code: "bad-passphrase" });
    expect(getProfile()).toBeNull();
    await set(STUDIES, []);
    await linkProfile("me", "t", "a long passphrase");
    expect(await ids()).toEqual(["a"]);
  }, 30_000);

  describe("scores and probabilities", () => {
    const EVALS = "chessmemo.evalCache.v2";
    const evals = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, { cp: 20, depth: 40, fetchedAt: 5 }]));
    const stored = async () => Object.keys((await get<object>(EVALS)) ?? {}).sort();
    const stats = () => gh.of("statistics")[0];
    const uploads = () => gh.log.filter((l) => l === "PATCH chessmemo-stats.json").length;
    beforeEach(() => set(EVALS, evals("p1")));

    // This device forgets everything, as if it were another one.
    async function anotherDevice() {
      await signOut();
      await set(STUDIES, []);
      await set(EVALS, {});
    }

    it("go in their own unlisted gist, and the lines without positions", async () => {
      await device("a");
      await createProfile("me", "ghp_SECRET");
      const main = gh.only().revisions[0];
      expect(main).not.toContain("p1");
      expect(main).not.toContain("fenBefore");
      expect(JSON.parse(main).v).toBe(3); // refused, not misread, by earlier versions
      expect(stats().public).toBe(false);
      expect(main + stats().revisions[0]).not.toContain("SECRET");
    });

    it("reach another device without it waiting for them", async () => {
      await device("a");
      await createProfile("me", "t");
      const before = JSON.stringify(await loadStudies());
      await anotherDevice();
      await linkProfile("me", "t", "");
      expect(JSON.stringify(await loadStudies())).toBe(before);
      await syncOnStart();
      await vi.waitFor(async () => expect(await stored()).toEqual(["p1"]));
      gh.log = [];
      await syncOnStart();
      expect(gh.log).toEqual(["GET"]); // nothing new: only the revision is asked for
    });

    it("are uploaded only when they've changed, and not each time", async () => {
      await device("a");
      await createProfile("me", "t");
      await pushToCloud(false, "now");
      expect(uploads()).toBe(0);
      await set(EVALS, evals("p1", "p2"));
      await pushToCloud(false, "auto");
      expect(uploads()).toBe(0); // too soon
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 16 * 60_000);
      await pushToCloud(false, "skip");
      expect(uploads()).toBe(0);
      await pushToCloud(false, "auto");
      await pushToCloud(false, "auto");
      expect(uploads()).toBe(1);
      expect(gh.log.filter((l) => l === "PATCH chessmemo.json")).toHaveLength(5);
    });

    it("from both devices are kept", async () => {
      await device("a");
      await createProfile("me", "t");
      const other = stats().revisions[0];
      await set(EVALS, evals("p1", "p2"));
      await pushToCloud(); // as another device
      await set("chessmemo.syncStats", { gist: stats().id, sig: "old", at: 0, unread: true });
      await set(EVALS, evals("p3"));
      await pushToCloud();
      expect(await stored()).toEqual(["p1", "p2", "p3"]);
      expect(stats().revisions).toHaveLength(3);
      expect(stats().revisions[2]).not.toBe(other);
    });

    it("don't stop the user's data when they fail, and are made again if lost", async () => {
      await device("a");
      await createProfile("me", "t");
      await set(EVALS, evals("p1", "p2"));
      const failing = async (u: unknown, init: RequestInit = {}) =>
        String(init.body).includes("chessmemo-stats.json") ? json({}, 422) : gh.handle(u, init);
      vi.spyOn(globalThis, "fetch").mockImplementation(failing as typeof fetch);
      await pushToCloud();
      expect(gh.only().revisions).toHaveLength(2);
      expect(getSyncState().kind).toBe("ok");
      vi.spyOn(globalThis, "fetch").mockImplementation(gh.handle as typeof fetch);
      gh.gists.delete(stats().id);
      await pushToCloud();
      await pushToCloud();
      expect(JSON.parse(gh.only().revisions.at(-1)!).stats.gist).toBe(stats().id);
    });

    it("leave no readable copy when the profile is encrypted", async () => {
      await device("a");
      await createProfile("me", "t");
      const readable = stats().id;
      await enableEncryption("a long passphrase");
      expect(gh.gists.has(readable)).toBe(false);
      expect(gh.of("statistics")).toHaveLength(1);
      expect(JSON.parse(stats().revisions[0]).enc).toBe("A256GCM");
      await anotherDevice();
      await linkProfile("me", "t", "a long passphrase");
      await syncOnStart();
      await vi.waitFor(async () => expect(await stored()).toEqual(["p1"]));
    }, 30_000);

    it("are still read from copies made by earlier versions", async () => {
      await device("a");
      await createProfile("me", "t");
      const old = { v: 1, exportedAt: 1, data: { [STUDIES]: [makeStudy("1. d4 d5", "white", { id: "old" })], [EVALS]: evals("p9") } };
      gh.only().revisions.push(JSON.stringify(old));
      await syncOnStart();
      expect(await ids()).toEqual(["old"]);
      expect(await stored()).toEqual(["p1", "p9"]);
    });
  });

  it("asks to update when the copy is from a later version", async () => {
    await device("a");
    await createProfile("me", "t");
    gh.only().revisions.push(JSON.stringify({ v: 4, data: {} }));
    await syncOnStart();
    expect(getSyncState()).toMatchObject({ kind: "error", code: "newer" });
    expect(await ids()).toEqual(["a"]);
  });
});
