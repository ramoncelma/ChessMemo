import { describe, expect, it, vi } from "vitest";
import * as entry from "../worker/index";
import { createRequire } from "node:module";
import { APPLE, migrations, ORIGIN, TestServer } from "./server";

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
    expect(await server.signIn()).toBe("/?signin=ok#dashboard");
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
    expect(res.headers.get("Location")).toBe("/?signin=error#dashboard");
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
    expect(await server.signIn("google-1", claims)).toBe("/?signin=error#dashboard");
    expect(server.rows("SELECT * FROM users")).toHaveLength(0);
  });

  it("says so while Google isn't set up", async () => {
    const server = new TestServer();
    delete server.env.GOOGLE_CLIENT_SECRET;
    expect(await server.signIn()).toBe("/?signin=unavailable#dashboard");
  });
});

describe("sign-in with Apple", () => {
  const setUp = () => {
    const server = new TestServer();
    Object.assign(server.env, APPLE);
    return server;
  };
  const me = async (server: TestServer) => (await server.handle("/api/me")).json();

  it("creates the user once", async () => {
    const server = setUp();
    expect(await server.signInWithApple()).toBe("/?signin=ok#dashboard");
    expect(await me(server)).toMatchObject({ email: "apple-1@example.com", provider: "apple" });
    await server.signInWithApple();
    expect(server.rows("SELECT * FROM users")).toHaveLength(1);
    expect([...server.cookies.keys()]).toEqual(["__Host-session"]);
  });

  it("asks for the address, with a cookie that comes back with Apple's form", async () => {
    const res = await setUp().handle("/auth/apple");
    const to = new URL(res.headers.get("Location")!);
    expect(to.origin).toBe("https://appleid.apple.com");
    expect(Object.fromEntries(to.searchParams)).toMatchObject({
      redirect_uri: `${ORIGIN}/auth/apple/callback`,
      response_mode: "form_post",
      scope: "email",
    });
    expect(res.headers.get("Set-Cookie")).toMatch(/__Host-oauth=.*HttpOnly; Secure; SameSite=None/);
  });

  it.each([
    ["another app", { aud: "other" }],
    ["another issuer", { iss: "https://accounts.google.com" }],
    ["expired", { exp: 1 }],
    ["another request", { nonce: "other" }],
    ["an unverified address", { email_verified: "false" }],
  ])("refuses a token for %s", async (_, claims) => {
    const server = setUp();
    expect(await server.signInWithApple("apple-1", claims)).toBe("/?signin=error#dashboard");
    expect(server.rows("SELECT * FROM users")).toHaveLength(0);
  });

  it("refuses a forged answer, and understands a cancelled one", async () => {
    const server = setUp();
    const back = (form: Record<string, string>) =>
      server.signInWithApple("apple-1", {}, server.cookies, form);
    expect(await back({ code: "c", state: "forged" })).toBe("/?signin=error#dashboard");
    expect(await back({ error: "user_cancelled_authorize" })).toBe("/?signin=cancelled#dashboard");
    expect(server.cookies.size).toBe(0);
  });

  it("goes back to the app if the key is wrong", async () => {
    const server = setUp();
    server.env.APPLE_PRIVATE_KEY = "nonsense";
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await server.signInWithApple()).toBe("/?signin=error#dashboard");
  });

  it("takes a key whose line breaks were lost when it was pasted", async () => {
    const server = setUp();
    server.env.APPLE_PRIVATE_KEY = APPLE.APPLE_PRIVATE_KEY.replace(/\n/g, "\\n");
    expect(await server.signInWithApple()).toBe("/?signin=ok#dashboard");
  });

  it("works without an address, and keeps the one it had", async () => {
    const server = setUp();
    await server.signInWithApple("school", { email: undefined });
    expect(await me(server)).toMatchObject({ email: "Apple" });
    await server.signInWithApple("apple-1");
    await server.signInWithApple("apple-1", { email: undefined });
    expect(await me(server)).toMatchObject({ email: "apple-1@example.com" });
  });

  it("is only offered once it's set up", async () => {
    const providers = async (s: TestServer) => (await s.handle("/auth/providers")).json();
    expect(await providers(setUp())).toEqual({ apple: true });
    const without = new TestServer();
    expect(await providers(without)).toEqual({ apple: false });
    expect(await without.signInWithApple()).toBe("/?signin=unavailable#dashboard");
  });

  it("is the same account as Google's with the same Gmail address, whichever came first", async () => {
    const email = "someone@gmail.com";
    for (const first of ["google", "apple"]) {
      const server = setUp();
      const google = () => server.signIn("g", { email });
      const apple = () => server.signInWithApple("a", { email: "Someone@Gmail.com" });
      await (first === "google" ? google : apple)();
      const { id } = (await me(server)) as { id: string };
      await (first === "google" ? apple : google)();
      await apple();
      await google();
      expect(await me(server)).toMatchObject({ id, provider: "google" });
      expect(server.rows("SELECT * FROM users")).toHaveLength(1);
    }
  });

  it("is another account with any other address, which may have changed hands", async () => {
    const server = setUp();
    await server.signIn("g", { email: "someone@example.com" });
    await server.signInWithApple("a", { email: "someone@example.com" });
    expect(server.rows("SELECT * FROM users")).toHaveLength(2);
  });
});

describe("Google and Apple on one account", () => {
  const LINKED = "/?signin=linked#settings/sync";
  const setUp = () => {
    const server = new TestServer();
    Object.assign(server.env, APPLE);
    return server;
  };
  const me = async (server: TestServer, jar = server.cookies) =>
    (await server.handle("/api/me", {}, jar)).json() as Promise<Record<string, unknown>>;
  const linkApple = (s: TestServer, sub = "a", jar = s.cookies) =>
    s.signInWithApple(sub, { email: "me@icloud.com" }, jar, { code: "c" }, "?link");
  const linkGoogle = (s: TestServer) => s.signIn("g", { email: "me@gmail.com" }, s.cookies, "?link");

  it("connects either to the other, with different addresses", async () => {
    for (const first of ["google", "apple"]) {
      const server = setUp();
      if (first === "google") await server.signIn("g", { email: "me@gmail.com" });
      else await server.signInWithApple("a", { email: "me@icloud.com" });
      const { id, both } = await me(server);
      expect(both).toBe(false);
      expect(await (first === "google" ? linkApple(server) : linkGoogle(server))).toBe(LINKED);
      const phone = new Map<string, string>();
      await server.signInWithApple("a", { email: "me@icloud.com" }, phone);
      expect(await me(server, phone)).toEqual({ id, email: "me@gmail.com", provider: "google", both: true });
      expect(server.rows("SELECT * FROM users")).toHaveLength(1);
    }
  });

  it("needs an open session", async () => {
    const server = setUp();
    expect(await linkApple(server)).toBe("/?signin=error#settings/sync");
    await server.signIn("g");
    server.exec("DELETE FROM sessions");
    expect(await linkApple(server)).toBe("/?signin=error#settings/sync");
    expect(server.rows("SELECT * FROM users WHERE apple_sub IS NOT NULL")).toHaveLength(0);
  });

  it("doesn't take one that has an account, nor replace the one connected", async () => {
    const server = setUp();
    await server.signInWithApple("a", {}, new Map());
    await server.signIn("g");
    expect(await linkApple(server)).toBe("/?signin=taken#settings/sync");
    expect(await linkApple(server, "b")).toBe(LINKED);
    expect(await linkApple(server, "c")).toBe("/?signin=error#settings/sync");
    expect(server.rows("SELECT google_sub, apple_sub FROM users ORDER BY apple_sub").map((r) => ({ ...r }))).toEqual([
      { google_sub: null, apple_sub: "a" },
      { google_sub: "g", apple_sub: "b" },
    ]);
  });

  it("disconnects one and closes the other sessions, but never the last", async () => {
    const server = setUp();
    await server.signIn("g");
    const remove = (p: string) => call(server, `/api/connected/${p}`, { method: "DELETE" });
    const phone = new Map<string, string>();
    await server.signIn("g", {}, phone);
    expect((await remove("google")).status).toBe(400);
    expect(await me(server, phone)).toHaveProperty("id"); // refused: nobody is signed out
    await linkApple(server);
    expect((await remove("apple")).status).toBe(200);
    expect(await me(server)).toMatchObject({ provider: "google", both: false });
    expect(await me(server, phone)).toEqual({ error: "auth" });
    expect((await remove("google")).status).toBe(400);
  });
});

it("the change for Apple keeps the accounts there were", () => {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const [accounts, apple] = migrations();
  db.exec(accounts);
  db.exec("INSERT INTO users VALUES ('u1', 'g1', 'a@b.c', 5), ('u2', 'g2', 'd@e.f', 6)");
  db.exec("INSERT INTO sessions VALUES ('hash', 'u1', 9)");
  db.exec(apple);
  expect(db.prepare("SELECT * FROM users ORDER BY id").all().map((r) => ({ ...r }))).toEqual([
    { id: "u1", google_sub: "g1", apple_sub: null, email: "a@b.c", created_at: 5 },
    { id: "u2", google_sub: "g2", apple_sub: null, email: "d@e.f", created_at: 6 },
  ]);
  expect(db.prepare("SELECT * FROM sessions").all()).toHaveLength(1);
  // What the server running until then does when someone signs in.
  db.exec(
    "INSERT INTO users (id, google_sub, email, created_at) VALUES ('x', 'g1', 'new@b.c', 7) " +
      "ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email",
  );
  expect(db.prepare("SELECT email FROM users WHERE id = 'u1'").get()).toMatchObject({ email: "new@b.c" });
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
