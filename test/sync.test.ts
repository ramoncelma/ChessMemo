import { get, set } from "idb-keyval";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { packStudies } from "../src/compact";
import { getLocalChange, markDirty } from "../src/dirty";
import {
  clearDevice, deleteAccount, forgetBase, getAccount, getSyncState, mergeWithCloud, pullFromCloud,
  pushToCloud, signOut, syncOnStart,
} from "../src/sync";
import { getLichessToken, setLichessToken } from "../src/settings";
import { loadStudies, saveStudies } from "../src/storage";
import type { Study } from "../src/types";
import { makeStudy } from "./helpers";
import { TestServer } from "./server";

const STUDIES = "chessmemo.studies";

const ids = async () => ((await get<Study[]>(STUDIES)) ?? []).map((s) => s.id).sort();
const device = (id: string) => set(STUDIES, [makeStudy("1. e4 e5", "white", { id })]);

const unzip = (body: unknown) =>
  new Response(new Blob([new Uint8Array(body as Uint8Array)]).stream().pipeThrough(new DecompressionStream("gzip"))).text();

describe("cloud sync", () => {
  let server: TestServer;
  const serve = () => vi.spyOn(globalThis, "fetch").mockImplementation(server.handle as typeof fetch);
  beforeEach(async () => {
    server = new TestServer();
    serve();
    await clearDevice(); // the previous test's account
    server.log = [];
  });

  // Come back from Google, as the app does.
  async function signIn(sub = "me") {
    await server.signIn(sub);
    await syncOnStart(true);
  }

  const asOwner = () => ({ "X-Account": getAccount()!.id });

  // What the account holds, as the app would read it.
  async function copy(kind = "data") {
    const res = await server.handle(`/api/${kind}`, { headers: asOwner() });
    return unzip(new Uint8Array(await res.arrayBuffer()));
  }
  const revision = async () => server.rows("SELECT revision FROM documents WHERE kind = 'data'")[0]?.revision;
  const uploads = (kind: string) => server.log.filter((l) => l === `PUT /api/${kind}`).length;

  async function replaceCopy(text: string, kind = "data") {
    const body = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    const headers = { ...asOwner(), "X-Expected-Revision": "any" };
    await server.handle(`/api/${kind}`, { method: "PUT", headers, body });
  }

  // The other device has what's in the cloud, except `without`, and adds a study.
  async function otherDevicePushes(id: string, ...without: string[]) {
    const b = JSON.parse(await copy());
    b.data[STUDIES] = [
      ...b.data[STUDIES].filter((s: Study) => !without.includes(s.id)),
      makeStudy("1. d4 d5", "white", { id }),
    ];
    await replaceCopy(JSON.stringify(b));
  }

  it("uploads the first device's data, without its Lichess token", async () => {
    setLichessToken("lip_SECRET");
    await device("a");
    await signIn();
    expect(getAccount()).toMatchObject({ email: "me@example.com" });
    expect(getSyncState().kind).toBe("ok");
    expect(await copy()).not.toContain("SECRET");
    expect(JSON.parse(await copy()).data[STUDIES]).toHaveLength(1);
  });

  it("refuses to overwrite another device's changes, then combines both", async () => {
    await device("a");
    await signIn();
    await otherDevicePushes("b");
    await expect(pushToCloud()).rejects.toMatchObject({ code: "conflict" });
    expect(getSyncState().kind).toBe("conflict");
    expect(await ids()).toEqual(["a"]);
    await mergeWithCloud();
    expect(await ids()).toEqual(["a", "b"]);
    await syncOnStart(); // the reload that follows
    expect(getSyncState().kind).toBe("ok");
    expect(JSON.parse(await copy()).data[STUDIES]).toHaveLength(2);
  });

  it("applies what each device deleted when combining", async () => {
    await set(STUDIES, ["a", "b", "c"].map((id) => makeStudy("1. e4 e5", "white", { id })));
    await signIn();
    await otherDevicePushes("theirs", "b");
    const mine = (await get<Study[]>(STUDIES))!.filter((s) => s.id !== "a");
    await set(STUDIES, [...mine, makeStudy("1. c4", "white", { id: "mine" })]);
    markDirty();
    await mergeWithCloud();
    expect(await ids()).toEqual(["c", "mine", "theirs"]);
  });

  it("background work can't save the app's old data over what was just combined", async () => {
    await device("a");
    await signIn();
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
    await signIn();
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
    await signIn();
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

  it("gets the common copy again if it was lost", async () => {
    await device("a");
    await signIn();
    await forgetBase();
    await syncOnStart();
    await vi.waitFor(async () =>
      expect(await get("chessmemo.syncBase")).toMatchObject({ version: getAccount()!.lastVersion }),
    );
  });

  it("never exports the common copy, and drops it on signing out", async () => {
    await device("a");
    await signIn();
    expect(await get("chessmemo.syncBase")).toBeDefined();
    expect(await copy()).not.toContain("syncBase");
    await signOut();
    expect(await get("chessmemo.syncBase")).toBeUndefined();
  });

  it("doesn't mark the device as synced if the upload after combining fails", async () => {
    await device("a");
    await signIn();
    await otherDevicePushes("b");
    markDirty();
    await mergeWithCloud();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await syncOnStart();
    expect(getSyncState().kind).toBe("offline");
    serve();
    server.log = [];
    await syncOnStart();
    expect(uploads("data")).toBe(1);
  });

  describe("when the answer to an upload is lost", () => {
    const losingAnswers = () =>
      vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
        const res = await server.handle(url, init);
        if (res.ok && init?.method === "PUT" && url === "/api/data") throw new TypeError("lost");
        return res;
      }) as typeof fetch);
    const add = async (id: string) => {
      await set(STUDIES, [...(await get<Study[]>(STUDIES))!, makeStudy("1. d4", "white", { id })]);
      markDirty();
    };
    beforeEach(async () => {
      await device("a");
      await signIn();
      losingAnswers();
      await add("b");
      await expect(pushToCloud()).rejects.toMatchObject({ code: "offline" });
      serve();
    });

    it("isn't taken for another device's on opening the app", async () => {
      await syncOnStart();
      expect(getSyncState().kind).toBe("ok");
      expect(getLocalChange()).toBe(0);
      expect(getAccount()!.lastVersion).toBe(await revision());
    });

    it("isn't taken for another device's on uploading again, with later changes", async () => {
      await add("c");
      await pushToCloud();
      expect(getSyncState().kind).toBe("ok");
      expect(JSON.parse(await copy()).data[STUDIES]).toHaveLength(3);
    });

    it("still sees what another device did afterwards", async () => {
      await otherDevicePushes("theirs");
      await syncOnStart();
      expect(getSyncState().kind).toBe("conflict");
      await mergeWithCloud();
      expect(await ids()).toEqual(["a", "b", "theirs"]);
    });
  });

  it("isn't confused by a first upload whose answer was lost", async () => {
    await device("a");
    vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
      const res = await server.handle(url, init);
      if (res.ok && init?.method === "PUT" && url === "/api/data") throw new TypeError("lost");
      return res;
    }) as typeof fetch);
    await signIn();
    expect(getSyncState().kind).toBe("offline");
    serve();
    server.log = [];
    await syncOnStart();
    expect(getSyncState().kind).toBe("ok");
    expect(uploads("data")).toBe(0);
  });

  it("pulls at start, but asks when both sides changed", async () => {
    await device("a");
    await signIn();
    await otherDevicePushes("b");
    await syncOnStart();
    expect(await ids()).toEqual(["a", "b"]);
    await otherDevicePushes("c");
    markDirty();
    await syncOnStart();
    expect(getSyncState().kind).toBe("conflict");
    expect(await ids()).toEqual(["a", "b"]);
  });

  it("signing in on a device with data of its own keeps both", async () => {
    await device("a");
    await signIn();
    await signOut();
    await device("local");
    await signIn();
    expect(await ids()).toEqual(["a", "local"]);
  });

  it("signing out uploads what's pending, then clears the device", async () => {
    setLichessToken("lip_x");
    await device("a");
    await signIn();
    await device("b");
    markDirty();
    await signOut();
    expect(await ids()).toEqual([]);
    expect(getLichessToken()).toBe("");
    expect(getAccount()).toBeNull();
    await signIn();
    expect(await ids()).toEqual(["b"]);
  });

  it("signing out everywhere ends the other devices' sessions, and needs one here", async () => {
    await device("a");
    await signIn();
    const phone = new Map<string, string>();
    await server.signIn("me", {}, phone);
    await signOut(true);
    expect(await ids()).toEqual([]);
    expect((await server.handle("/api/me", {}, phone)).status).toBe(401);
    await signIn();
    server.exec("DELETE FROM sessions");
    await expect(signOut(true)).rejects.toMatchObject({ code: "auth" });
    expect(await ids()).toEqual(["a"]); // not told that it worked
  });

  it("explains it when the account was deleted and created again", async () => {
    await device("a");
    await signIn();
    const phone = new Map<string, string>();
    await server.signIn("me", {}, phone);
    await server.handle("/api/account", { method: "DELETE", headers: asOwner() }, phone);
    await syncOnStart();
    expect(getSyncState()).toMatchObject({ code: "auth" });
    await signIn();
    expect(getSyncState()).toMatchObject({ code: "other-account", recreated: true });
    expect(await ids()).toEqual(["a"]);
  });

  it("doesn't clear the device if what's pending can't be uploaded", async () => {
    await device("a");
    await signIn();
    markDirty();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await expect(signOut()).rejects.toMatchObject({ code: "offline" });
    expect(await ids()).toEqual(["a"]);
    expect(getAccount()).not.toBeNull();
  });

  it("asks to sign in again when the session ends, keeping the data", async () => {
    await device("a");
    await signIn();
    server.cookies.clear();
    markDirty();
    await syncOnStart();
    expect(getSyncState()).toMatchObject({ kind: "error", code: "auth" });
    expect(await ids()).toEqual(["a"]);
    await signIn();
    expect(getSyncState().kind).toBe("ok");
  });

  it("never mixes the data of two accounts", async () => {
    await device("ana");
    await signIn("ana");
    server.cookies.clear();
    await signIn("bob");
    expect(getSyncState()).toMatchObject({
      kind: "error", code: "other-account", detail: "ana@example.com", recreated: false,
    });
    expect(getAccount()?.email).toBe("ana@example.com");
    // Nothing Ana's screen offers may touch Bob's account.
    for (const action of [() => pushToCloud(), () => pushToCloud(true), pullFromCloud, deleteAccount])
      await expect(action()).rejects.toMatchObject({ code: "other-account" });
    expect(server.rows("SELECT * FROM users")).toHaveLength(2);
    expect(server.rows("SELECT * FROM documents WHERE kind = 'data'")).toHaveLength(1);
    await syncOnStart(); // the next start
    expect(getSyncState()).toMatchObject({ code: "other-account" });
    await clearDevice();
    await signIn("bob");
    expect(await ids()).toEqual([]);
  });

  it("deleting the account keeps what's on the device", async () => {
    await device("a");
    await signIn();
    await deleteAccount();
    expect(getAccount()).toBeNull();
    expect(await ids()).toEqual(["a"]);
    expect(server.rows("SELECT * FROM users")).toHaveLength(0);
  });

  describe("scores and probabilities", () => {
    const EVALS = "chessmemo.evalCache.v2";
    const evals = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, { cp: 20, depth: 40, fetchedAt: 5 }]));
    const stored = async () => Object.keys((await get<object>(EVALS)) ?? {}).sort();
    beforeEach(() => set(EVALS, evals("p1")));

    // This device forgets everything, as if it were another one.
    async function anotherDevice() {
      await signOut();
      await set(EVALS, {});
    }

    it("go in their own document, and the lines without positions", async () => {
      await device("a");
      await signIn();
      const main = await copy();
      expect(main).not.toContain("p1");
      expect(main).not.toContain("fenBefore");
      expect(JSON.parse(main).v).toBe(4); // refused, not misread, by earlier versions
      expect(await copy("stats")).toContain("p1");
    });

    it("reach another device without it waiting for them", async () => {
      await device("a");
      await signIn();
      const before = JSON.stringify(await loadStudies());
      await anotherDevice();
      await signIn();
      expect(JSON.stringify(await loadStudies())).toBe(before);
      await vi.waitFor(async () => expect(await stored()).toEqual(["p1"]));
      server.log = [];
      await syncOnStart();
      expect(server.log).toEqual(["GET /api/me", "GET /api/sync"]); // nothing new
    });

    it("are uploaded only when they've changed, and not each time", async () => {
      await device("a");
      await signIn();
      server.log = [];
      await pushToCloud(false, "now");
      expect(uploads("stats")).toBe(0);
      await set(EVALS, evals("p1", "p2"));
      await pushToCloud(false, "auto");
      expect(uploads("stats")).toBe(0); // too soon
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now + 16 * 60_000);
      await pushToCloud(false, "skip");
      expect(uploads("stats")).toBe(0);
      await pushToCloud(false, "auto");
      await pushToCloud(false, "auto");
      expect(uploads("stats")).toBe(1);
      expect(uploads("data")).toBe(5);
    });

    it("from both devices are kept", async () => {
      await device("a");
      await signIn();
      await set(EVALS, evals("p1", "p2"));
      await pushToCloud(); // as another device
      await set("chessmemo.syncStats", { sig: "old", at: 0, unread: true });
      await set(EVALS, evals("p3"));
      await pushToCloud();
      expect(await stored()).toEqual(["p1", "p2", "p3"]);
      expect(await copy("stats")).toContain("p3");
    });

    it("don't stop the user's data when they fail", async () => {
      await device("a");
      await signIn();
      await set(EVALS, evals("p1", "p2"));
      const before = await revision();
      const failing = async (u: unknown, init: RequestInit = {}) =>
        String(u).includes("/api/stats") && init.method === "PUT"
          ? new Response("", { status: 500 })
          : server.handle(u, init);
      vi.spyOn(globalThis, "fetch").mockImplementation(failing as typeof fetch);
      await pushToCloud();
      expect(await revision()).not.toBe(before);
      expect(getSyncState().kind).toBe("ok");
    });

    it("are still read from copies made by earlier versions", async () => {
      await device("a");
      await signIn();
      const old = { v: 1, exportedAt: 1, data: { [STUDIES]: [makeStudy("1. d4 d5", "white", { id: "old" })], [EVALS]: evals("p9") } };
      await replaceCopy(JSON.stringify(old));
      await syncOnStart();
      expect(await ids()).toEqual(["old"]);
      expect(await stored()).toEqual(["p1", "p9"]);
    });
  });

  describe("repertoires' moves and notes", () => {
    const parts = () => server.rows("SELECT DISTINCT revision FROM chunks WHERE kind = 'part'").map((r) => String(r.revision));
    const traffic = (method: string) => server.log.filter((l) => l.startsWith(`${method} /api/parts/`)).length;
    const studies = async () => (await get<Study[]>(STUDIES))!;
    async function practise(id: string, attempts: number) {
      await set(STUDIES, (await studies()).map((s) =>
        s.id === id ? { ...s, lines: s.lines.map((l) => ({ ...l, attempts, moveTimes: { 1: [900] } })) } : s));
      markDirty();
    }
    const forget = () => clearDevice(); // as if it were another device
    beforeEach(async () => {
      await set(STUDIES, [
        makeStudy("1. e4 {Best by test} e5 (1... c5 {Sicilian}) 2. Nf3", "white", { id: "a" }),
        makeStudy("1. d4 d5", "white", { id: "b" }),
      ]);
      await signIn();
      server.log = [];
    });

    it("aren't uploaded again after practising", async () => {
      expect(parts()).toHaveLength(2);
      expect(await copy()).not.toContain("Sicilian");
      await practise("a", 7);
      await pushToCloud();
      expect(server.log.filter((l) => l.startsWith("PUT"))).toEqual(["PUT /api/data"]);
      const before = await loadStudies();
      await forget();
      await signIn();
      expect(await loadStudies()).toEqual(before);
      expect(before[0].lines[0].attempts).toBe(7);
    });

    it("are uploaded only for the repertoire that changed, and the old ones go", async () => {
      const [a, b] = await studies();
      const old = parts();
      await set(STUDIES, [a, makeStudy("1. d4 Nf6", "white", { id: "b" })]);
      markDirty();
      await pushToCloud();
      expect(traffic("PUT")).toBe(1);
      expect(parts()).toHaveLength(2);
      expect(parts().filter((p) => old.includes(p))).toHaveLength(1);
      expect(b.id).toBe("b");
      await set(STUDIES, []);
      markDirty();
      await pushToCloud();
      expect(parts()).toHaveLength(0);
    });

    it("aren't downloaded if the device has them", async () => {
      const b = JSON.parse(await copy());
      b.data[STUDIES][0].lines[0].attempts = 9; // practised on another device
      await replaceCopy(JSON.stringify(b));
      server.log = [];
      await syncOnStart();
      expect((await studies())[0].lines[0].attempts).toBe(9);
      expect(traffic("GET")).toBe(0);
    });

    it("are read from a copy by the previous version, which is then upgraded", async () => {
      const before = await loadStudies();
      const b = JSON.parse(await copy());
      await replaceCopy(JSON.stringify({ ...b, v: 3, data: { ...b.data, [STUDIES]: await packStudies(before) } }));
      server.exec("DELETE FROM chunks WHERE kind = 'part'");
      await forget();
      await signIn();
      expect(await loadStudies()).toEqual(before);
      markDirty();
      await pushToCloud();
      expect(JSON.parse(await copy()).v).toBe(4);
      expect(parts()).toHaveLength(2);
    });

    it("are sent again if another device's upload removed them", async () => {
      await set(STUDIES, [...(await studies()), makeStudy("1. c4", "white", { id: "c" })]);
      markDirty();
      // Between sending the new part and the data, another device saves without it.
      vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
        const res = await server.handle(url, init);
        if (init?.method === "PUT" && url.startsWith("/api/parts/")) {
          serve();
          const b = await copy();
          const needed = JSON.parse(b).data[STUDIES].map((s: { part: string }) => s.part);
          const body = await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
          const headers = { ...asOwner(), "X-Expected-Revision": String(await revision()), "X-Parts": needed.join(",") };
          expect((await server.handle("/api/data", { method: "PUT", headers, body })).status).toBe(200);
          expect(parts()).toHaveLength(2);
        }
        return res;
      }) as typeof fetch);
      await expect(pushToCloud()).rejects.toMatchObject({ code: "conflict" });
      await mergeWithCloud();
      await syncOnStart();
      expect(getSyncState().kind).toBe("ok");
      expect(parts()).toHaveLength(3);
      await forget();
      await signIn();
      expect(await ids()).toEqual(["a", "b", "c"]);
    });

    it("are read again if another device replaces them meanwhile", async () => {
      const [, b] = await studies();
      const before = await copy();
      const gone = JSON.parse(before).data[STUDIES][0].part;
      await set(STUDIES, [b]);
      markDirty();
      await pushToCloud();
      await forget();
      // The first answer is the copy as it was just before.
      let first = true;
      vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
        const res = await server.handle(url, init);
        if (url !== "/api/data" || init?.method || !first) return res;
        first = false;
        const body = new Blob([before]).stream().pipeThrough(new CompressionStream("gzip"));
        return new Response(body, { headers: { "X-Revision": "old" } });
      }) as typeof fetch);
      await signIn();
      expect(server.log).toContain(`GET /api/parts/${gone}`);
      expect(await ids()).toEqual(["b"]);
      expect(getAccount()!.lastVersion).toBe(await revision());
    });

    it.each([
      ["lost", "DELETE FROM chunks WHERE kind = 'part' AND revision = "],
      ["damaged", "UPDATE chunks SET body = (SELECT body FROM chunks WHERE kind = 'data') WHERE revision = "],
    ])("change nothing here if one is %s", async (_, sql) => {
      const b = JSON.parse(await copy());
      b.data[STUDIES][1].name = "changed elsewhere";
      await replaceCopy(JSON.stringify(b));
      server.exec(`${sql}'${b.data[STUDIES][0].part}'`);
      await set(STUDIES, [makeStudy("1. c4", "white", { id: "mine" })]);
      await expect(pullFromCloud()).rejects.toMatchObject({ code: "invalid-data" });
      markDirty();
      await expect(mergeWithCloud()).rejects.toMatchObject({ code: "invalid-data" });
      expect(await ids()).toEqual(["mine"]);
      await pushToCloud(true); // what the user can do about it
      expect(getSyncState().kind).toBe("ok");
    });

    it("don't fit if the progress is for other lines", async () => {
      const b = JSON.parse(await copy());
      b.data[STUDIES][0].lines.pop();
      await replaceCopy(JSON.stringify(b));
      await expect(pullFromCloud()).rejects.toMatchObject({ code: "invalid-data" });
      expect(await ids()).toEqual(["a", "b"]);
    });
  });

  it("asks to update when the copy is from a later version", async () => {
    await device("a");
    await signIn();
    await replaceCopy(JSON.stringify({ v: 5, data: {} }));
    await syncOnStart();
    expect(getSyncState()).toMatchObject({ kind: "error", code: "newer" });
    expect(await ids()).toEqual(["a"]);
  });
});
