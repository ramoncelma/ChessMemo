// The real server (worker/index.ts) in memory: D1 as SQLite, and Google faked. The app's
// requests are answered by it, with a cookie jar standing in for the browser's.
import { readFileSync } from "node:fs";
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

function memoryDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../worker/migrations/0001_accounts.sql", import.meta.url), "utf8"));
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
  async signIn(sub = "google-1", claims: object = {}, jar = this.cookies): Promise<string> {
    const start = await this.handle("/auth/google", {}, jar);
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
}
