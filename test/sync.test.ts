import { get, set } from "idb-keyval";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  gists = new Map<string, { id: string; description: string; public: boolean; revisions: string[] }>();
  private n = 0;
  handle = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.github.com") throw new Error(`unexpected host ${url.origin}`);
    const [, , id, sub] = url.pathname.split("/");
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (!id && method === "GET") return json([...this.gists.values()].map((g) => this.dto(g)));
    if (!id) {
      const g = { id: `g${++this.n}`, description: body.description, public: body.public, revisions: [body.files["chessmemo.json"].content] };
      this.gists.set(g.id, g);
      return json(this.dto(g), 201);
    }
    const g = this.gists.get(id);
    if (!g) return json({}, 404);
    if (method === "DELETE") return this.gists.delete(id), new Response(null, { status: 204 });
    if (method === "PATCH") g.revisions.push(body.files["chessmemo.json"].content);
    return json(sub === "commits" ? this.dto(g).history : this.dto(g));
  };
  private dto(g: { id: string; description: string; revisions: string[] }) {
    return {
      id: g.id,
      description: g.description,
      files: { "chessmemo.json": { content: g.revisions.at(-1) } },
      history: g.revisions.map((_, i) => ({ version: `${g.id}-v${i}` })).reverse(),
    };
  }
  only() {
    return [...this.gists.values()][0];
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
    await saveStudies(memory); // a score arrives before the page reloads
    expect(await ids()).toEqual(["a", "b"]);

    await syncOnStart();
    await saveStudies([...(await loadStudies()), makeStudy("1. c4", "white", { id: "c" })]);
    expect(await ids()).toEqual(["a", "b", "c"]); // after reloading it can save again

    const before = await loadStudies();
    await pullFromCloud();
    expect(getSyncState().kind).toBe("syncing"); // until the page reloads
    await saveStudies(before);
    expect(await ids()).toEqual(["a", "b"]);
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
});
