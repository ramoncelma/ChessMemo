// The real server (worker/index.ts) in memory: D1 as SQLite, and Google and Apple faked. The app's
// requests are answered by it, with a cookie jar standing in for the browser's.
import { generateKeyPairSync, verify } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import worker, { type Database, type Env, type Statement } from "../worker/index";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
// Cloudflare's runtime has these; Node, from version 25.
const bytes = Uint8Array as unknown as { fromBase64?: unknown; prototype: { toBase64?: unknown } };
bytes.fromBase64 ??= (s: string) => new Uint8Array(Buffer.from(s, "base64"));
bytes.prototype.toBase64 ??= function (this: Uint8Array) {
  return Buffer.from(this).toString("base64");
};

type Value = null | number | bigint | string | Uint8Array;

export function migrations(): string[] {
  const folder = new URL("../worker/migrations/", import.meta.url);
  return readdirSync(folder)
    .sort()
    .map((file) => readFileSync(new URL(file, folder), "utf8"));
}

const apple = generateKeyPairSync("ec", { namedCurve: "P-256" });
export const APPLE = {
  APPLE_CLIENT_ID: "com.example.web",
  APPLE_TEAM_ID: "TEAM",
  APPLE_KEY_ID: "KEY",
  APPLE_PRIVATE_KEY: apple.privateKey.export({ type: "pkcs8", format: "pem" }) as string,
};

// As Apple does before giving anything for a code.
function checkAppleSecret(secret: string) {
  const [head, claims, signature] = secret.split(".");
  const ok = verify(
    "sha256",
    Buffer.from(`${head}.${claims}`),
    { key: apple.publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  const read = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString()) as Record<string, unknown>;
  const { iss, sub, aud } = read(claims);
  const right = { alg: "ES256", kid: "KEY", iss: "TEAM", sub: "com.example.web", aud: "https://appleid.apple.com" };
  return ok && JSON.stringify({ ...read(head), iss, sub, aud }) === JSON.stringify(right);
}

function memoryDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  for (const sql of migrations()) sqlite.exec(sql);
  const statement = (sql: string, values: Value[] = []) => {
    const exec = () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } });
    return {
      exec,
      bind: (...v: unknown[]) => statement(sql, v as Value[]),
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
      run: async () => exec(),
    };
  };
  const db = {
    prepare: (sql: string) => statement(sql) as unknown as Statement,
    batch: async (statements: Statement[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => (s as unknown as { exec(): { meta: { changes: number } } }).exec());
        sqlite.exec("COMMIT");
        return results;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  } satisfies Database;
  return { db, sqlite, rows: (sql: string) => sqlite.prepare(sql).all() as Record<string, unknown>[] };
}

export const ORIGIN = "https://chessremind.test";

export class TestServer {
  private memory = memoryDatabase();
  env: Env = {
    DB: this.memory.db,
    ASSETS: { fetch: async () => new Response("the app") },
    GOOGLE_CLIENT_ID: "client-id",
    GOOGLE_CLIENT_SECRET: "client-secret",
  };
  cookies = new Map<string, string>(); // of the browser the tests stand in for
  log: string[] = []; // "PUT /api/data", with the status if it asks for parts first
  rows = (sql: string) => this.memory.rows(sql);
  exec = (sql: string) => this.memory.sqlite.exec(sql);

  constructor(readonly origin = ORIGIN) {}

  // What fetch does in the app, and what a browser does when it follows a link.
  handle = async (
    input: unknown,
    init: RequestInit = {},
    jar = this.cookies,
  ): Promise<Response> => {
    const url = new URL(String(input), this.origin);
    if (url.origin !== this.origin) throw new Error(`unexpected host ${url.origin}`);
    const headers = new Headers(init.headers);
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookie) headers.set("Cookie", cookie);
    const method = init.method ?? "GET";
    if (method !== "GET" && !headers.has("Origin")) headers.set("Origin", this.origin);
    const res = await worker.fetch(new Request(url, { ...init, method, headers }), this.env);
    this.log.push(`${method} ${url.pathname}${res.status === 424 ? " 424" : ""}`);
    for (const set of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set)!;
      if (/Max-Age=0\b/.test(set)) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };

  // The whole round trip through Google. Returns where the app is sent back to.
  async signIn(
    sub = "google-1",
    claims: object = {},
    jar = this.cookies,
    query = "",
  ): Promise<string> {
    const start = await this.handle(`/auth/google${query}`, {}, jar);
    const to = new URL(start.headers.get("Location")!, this.origin);
    if (to.origin === this.origin) return to.href.slice(this.origin.length);
    const payload = {
      iss: "https://accounts.google.com",
      aud: "client-id",
      exp: Date.now() / 1000 + 600,
      sub,
      email: `${sub}@example.com`,
      email_verified: true,
      ...claims,
    };
    const idToken = `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
    const app = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ id_token: idToken });
    try {
      const state = to.searchParams.get("state");
      const back = await this.handle(`/auth/callback?code=c&state=${state}`, {}, jar);
      return back.headers.get("Location")!;
    } finally {
      globalThis.fetch = app;
    }
  }

  // The same through Apple, which answers with a form. `form` is what it sends back.
  async signInWithApple(
    sub = "apple-1",
    claims: object = {},
    jar = this.cookies,
    form: Record<string, string> = { code: "c" },
    query = "",
  ): Promise<string> {
    const start = await this.handle(`/auth/apple${query}`, {}, jar);
    const to = new URL(start.headers.get("Location")!, this.origin);
    if (to.origin === this.origin) return to.href.slice(this.origin.length);
    const crossSite = new Map([...jar].filter(([name]) => name === "__Host-oauth"));
    const payload = {
      iss: "https://appleid.apple.com",
      aud: "com.example.web",
      exp: Date.now() / 1000 + 600,
      nonce: to.searchParams.get("nonce"),
      sub,
      email: `${sub}@example.com`,
      email_verified: "true",
      ...claims,
    };
    const idToken = `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;
    const app = globalThis.fetch;
    globalThis.fetch = async (_, init) =>
      checkAppleSecret((init!.body as URLSearchParams).get("client_secret")!)
        ? Response.json({ id_token: idToken })
        : Response.json({ error: "invalid_client" }, { status: 400 });
    try {
      const back = await this.handle(
        "/auth/apple/callback",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: "https://appleid.apple.com",
          },
          body: new URLSearchParams({ state: to.searchParams.get("state")!, ...form }).toString(),
        },
        // A form from another site only brings the cookies that allow it.
        crossSite,
      );
      for (const name of ["__Host-session", "__Host-oauth"])
        if (crossSite.has(name)) jar.set(name, crossSite.get(name)!);
        else if (name === "__Host-oauth") jar.delete(name);
      return back.headers.get("Location")!;
    } finally {
      globalThis.fetch = app;
    }
  }
}
