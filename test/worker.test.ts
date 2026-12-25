import { describe, expect, it, vi } from "vitest";
import * as entry from "../worker/index";
import { ORIGIN, TestServer } from "./server";

// As the app does: saying whose data it means, which is the signed-in user's unless told.
async function call(server: TestServer, path: string, init: RequestInit = {}) {
  const me = (await (await server.handle("/api/me")).json()) as { id?: string };
  const headers = new Headers(init.headers);
  if (!headers.has("X-Account")) headers.set("X-Account", me.id ?? "");
  return server.handle(path, { ...init, headers });
}

const put = (server: TestServer, body: BodyInit, expected: string, kind = "data") =>
  call(server, `/api/${kind}`, { method: "PUT", headers: { "X-Expected-Revision": expected }, body });

const revisionOf = async (res: Response) => ((await res.json()) as { revision: string }).revision;

// Cloudflare refuses to start a server whose entry file exports anything but handlers.
it("exports only the handler", () => expect(Object.keys(entry)).toEqual(["default"]));

describe("sign-in", () => {
  it("creates the user once, and keeps only a hash of the session", async () => {
    const server = new TestServer();
    expect(await server.signIn()).toBe("/?signin=ok#settings/sync");
    const me = await (await server.handle("/api/me")).json();
    expect(me).toMatchObject({ email: "google-1@example.com" });
    const token = server.cookies.get("__Host-session")!;
    await server.signIn();
    expect(server.rows("SELECT * FROM users")).toHaveLength(1);
    expect(JSON.stringify(server.rows("SELECT * FROM sessions"))).not.toContain(token);
    expect([...server.cookies.keys()]).toEqual(["__Host-session"]); // the sign-in one is gone
  });

  it("sends the browser to Google with a proof only it can complete", async () => {
    const server = new TestServer();
    const res = await server.handle("/auth/google");
    const to = new URL(res.headers.get("Location")!);
    expect(to.origin).toBe("https://accounts.google.com");
    expect(to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/callback`);
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    expect(res.headers.get("Set-Cookie")).toMatch(/__Host-oauth=.*HttpOnly; Secure; SameSite=Lax/);
  });

  it("refuses an answer to a request this browser didn't make", async () => {
    const server = new TestServer();
    const fetched = vi.spyOn(globalThis, "fetch");
    await server.handle("/auth/google");
    const res = await server.handle("/auth/callback?code=c&state=forged");
    expect(res.headers.get("Location")).toBe("/?signin=error#settings/sync");
    expect(fetched).not.toHaveBeenCalled();
    expect(server.cookies.size).toBe(0);
  });

  it.each([
    ["another app", { aud: "other" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["expired", { exp: 1 }],
    ["an unverified address", { email_verified: false }],
  ])("refuses a token for %s", async (_, claims) => {
    const server = new TestServer();
    expect(await server.signIn("google-1", claims)).toBe("/?signin=error#settings/sync");
    expect(server.rows("SELECT * FROM users")).toHaveLength(0);
  });

  it("says so while Google isn't set up", async () => {
    const server = new TestServer();
    delete server.env.GOOGLE_CLIENT_SECRET;
    expect(await server.signIn()).toBe("/?signin=unavailable#settings/sync");
  });
});

describe("data", () => {
  it("needs a session", async () => {
    const server = new TestServer();
    expect((await call(server, "/api/data")).status).toBe(401);
    server.cookies.set("__Host-session", "made-up");
    expect((await server.handle("/api/me")).status).toBe(401);
  });

  it("is only replaced by a copy based on it", async () => {
    const server = new TestServer();
    await server.signIn();
    expect((await call(server, "/api/data")).status).toBe(404);
    const first = await revisionOf(await put(server, "one", "none"));
    expect((await put(server, "other", "none")).status).toBe(412);
    expect((await put(server, "other", "made-up")).status).toBe(412);
    const second = await revisionOf(await put(server, "two", first));
    expect((await put(server, "late", first)).status).toBe(412);
    const res = await call(server, "/api/data");
    expect(await res.text()).toBe("two");
    expect(res.headers.get("X-Revision")).toBe(second);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(server.rows("SELECT * FROM chunks")).toHaveLength(1); // nothing left over
    await put(server, "three", "any");
    expect(await (await call(server, "/api/data")).text()).toBe("three");
  });

  it("is kept whole when it takes several rows", async () => {
    const server = new TestServer();
    await server.signIn();
    const big = new Uint8Array(2_500_000).map((_, i) => i % 251);
    await put(server, big, "none", "stats");
    expect(server.rows("SELECT * FROM chunks")).toHaveLength(3);
    const got = new Uint8Array(await (await call(server, "/api/stats")).arrayBuffer());
    expect(Buffer.from(got).equals(Buffer.from(big))).toBe(true);
  });

  // D1 turns bytes into a list of numbers, which takes too much CPU for the free plan.
  it("is stored as text, and copies stored as bytes are still read", async () => {
    const server = new TestServer();
    await server.signIn();
    await put(server, "hello", "none");
    expect(server.rows("SELECT typeof(body) AS type FROM chunks")).toEqual([{ type: "text" }]);
    server.exec("UPDATE chunks SET body = CAST('before' AS BLOB)");
    expect(await (await call(server, "/api/data")).text()).toBe("before");
  });

  it("lets the app name the revision", async () => {
    const server = new TestServer();
    await server.signIn();
    const send = (name: string) =>
      call(server, "/api/data", {
        method: "PUT",
        headers: { "X-Expected-Revision": "any", "X-Revision": name },
        body: "x",
      });
    const id = crypto.randomUUID();
    expect(await revisionOf(await send(id))).toBe(id);
    expect((await send("made-up")).status).toBe(400);
  });

  describe("in parts", () => {
    const [A, B] = ["a".repeat(32), "b".repeat(32)];
    const putPart = (server: TestServer, name: string, body = name) =>
      call(server, `/api/parts/${name}`, { method: "PUT", body });
    const putData = (server: TestServer, expected: string, ...parts: string[]) =>
      call(server, "/api/data", {
        method: "PUT",
        headers: { "X-Expected-Revision": expected, "X-Parts": parts.join(",") },
        body: "x",
      });
    const names = (server: TestServer) =>
      server.rows("SELECT revision FROM chunks WHERE kind = 'part' ORDER BY revision").map((r) => r.revision);

    it("isn't saved until they're all here", async () => {
      const server = new TestServer();
      await server.signIn();
      await putPart(server, A);
      const res = await putData(server, "none", A, B);
      expect(res.status).toBe(424);
      expect(await res.json()).toMatchObject({ missing: [B] });
      expect(server.rows("SELECT * FROM documents")).toHaveLength(0);
      await putPart(server, B);
      expect((await putData(server, "none", A, B)).status).toBe(200);
      expect(await (await call(server, `/api/parts/${B}`)).text()).toBe(B);
    });

    it("removes those no longer needed only once it's saved", async () => {
      const server = new TestServer();
      await server.signIn();
      await putPart(server, A);
      const first = await revisionOf(await putData(server, "none", A));
      await putPart(server, B);
      expect((await putData(server, "made-up", B)).status).toBe(412);
      expect(names(server)).toEqual([A, B]);
      await put(server, "stats", "any", "stats");
      await put(server, "by an earlier version", first);
      expect(names(server)).toEqual([A, B]);
      const now = String(server.rows("SELECT revision FROM documents WHERE kind = 'data'")[0].revision);
      expect((await putData(server, now, B)).status).toBe(200);
      expect(names(server)).toEqual([B]);
    });

    it("refuses what it couldn't keep consistent, and made-up names", async () => {
      const server = new TestServer();
      await server.signIn();
      expect((await putData(server, "any")).status).toBe(400);
      expect((await putData(server, "none", "made-up")).status).toBe(400);
      expect((await putPart(server, "made-up")).status).toBe(404);
    });

    it("keeps each user's apart, and has a limit", async () => {
      const server = new TestServer();
      await server.signIn("ana");
      await putPart(server, A);
      await server.signIn("bob");
      expect((await call(server, `/api/parts/${A}`)).status).toBe(404);
      expect((await putData(server, "none", A)).status).toBe(424);
      await putPart(server, B);
      expect((await putData(server, "none", B)).status).toBe(200);
      expect(names(server)).toEqual([A, B]);
      server.exec("INSERT INTO chunks SELECT user_id, 'part', 'big', 0, zeroblob(30000000) FROM chunks WHERE revision = '" + B + "'");
      expect((await putPart(server, A)).status).toBe(413);
    });
  });

  it("has a size limit", async () => {
    const server = new TestServer();
    await server.signIn();
    expect((await put(server, new Uint8Array(10_000_001), "none")).status).toBe(413);
  });

  it("is private to its owner", async () => {
    const server = new TestServer();
    await server.signIn("ana");
    await put(server, "ana's", "none");
    await server.signIn("bob");
    expect((await call(server, "/api/data")).status).toBe(404);
  });

  it("refuses a request about another account's data", async () => {
    const server = new TestServer();
    await server.signIn("ana");
    const ana = ((await (await server.handle("/api/me")).json()) as { id: string }).id;
    await server.signIn("bob");
    const asAna = { "X-Account": ana, "X-Expected-Revision": "any" };
    for (const [method, path] of [["GET", "/api/data"], ["PUT", "/api/data"], ["DELETE", "/api/account"], ["GET", `/api/parts/${"a".repeat(32)}`]])
      expect((await server.handle(path, { method, headers: asAna })).status).toBe(409);
    expect(server.rows("SELECT * FROM users")).toHaveLength(2);
    expect(server.rows("SELECT * FROM documents")).toHaveLength(0);
  });

  it("can't be changed from another site", async () => {
    const server = new TestServer();
    await server.signIn();
    for (const [method, path] of [["PUT", "/api/data"], ["DELETE", "/api/account"], ["POST", "/api/logout"]])
      expect((await server.handle(path, { method, headers: { Origin: "https://evil.example" } })).status).toBe(403);
  });

  it("signs out every device of the user, and nobody else's", async () => {
    const server = new TestServer();
    const phone = new Map<string, string>();
    const bob = new Map<string, string>();
    await server.signIn("ana", {}, phone);
    await server.signIn("bob", {}, bob);
    await server.signIn("ana");
    expect((await call(server, "/api/logout-all", { method: "POST" })).status).toBe(200);
    expect(server.cookies.size).toBe(0);
    expect((await server.handle("/api/me", {}, phone)).status).toBe(401);
    expect((await server.handle("/api/me", {}, bob)).status).toBe(200);
  });

  it("goes with the account", async () => {
    const server = new TestServer();
    await server.signIn("bob");
    await put(server, "bob's", "none");
    await server.signIn("ana");
    await put(server, "ana's", "none");
    expect((await call(server, "/api/account", { method: "DELETE" })).status).toBe(200);
    expect(server.cookies.size).toBe(0);
    for (const table of ["users", "sessions", "documents", "chunks"])
      expect(server.rows(`SELECT * FROM ${table}`)).toHaveLength(1); // only bob's
  });
});
