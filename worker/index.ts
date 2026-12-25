// The server of chessremind.com: Google sign-in and each user's data. Everything else is
// the app's files, served without running this (see wrangler.jsonc).
//
// The Lichess token never comes here: it stays on each device (owner decision).

// The parts of Cloudflare's D1 this uses.
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  // One transaction.
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}

export interface Env {
  DB: Database;
  ASSETS: { fetch(request: Request): Promise<Response> };
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

const SESSION = "__Host-session";
const OAUTH = "__Host-oauth"; // a sign-in in progress
const SESSION_S = 180 * 24 * 3600;
const CHUNK = 1_000_000; // before base64, which adds a third: a row can't exceed 2 MB
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_BYTES = 10_000_000; // of one document, gzipped
const KINDS = ["data", "stats"] as const;
type Kind = (typeof KINDS)[number];
// What the "data" document needs besides itself: pieces of content that never change, each
// kept in `chunks` under its name as the revision. The app makes the names (syncParts.ts).
const PART = "part";
const PART_NAME = /^[0-9a-f]{32}$/;
const MAX_PARTS_BYTES = 30_000_000; // of all of a user's parts, as stored

// --- Small tools ---------------------------------------------------------------------

// Built into the runtime, but not yet in TypeScript's types.
const toBase64 = (b: Uint8Array) => (b as Uint8Array & { toBase64(): string }).toBase64();
const fromBase64 = (s: string) =>
  (Uint8Array as unknown as { fromBase64(s: string): Uint8Array<ArrayBuffer> }).fromBase64(s);

const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const base64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));

const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

function readCookie(request: Request, name: string): string {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

// Where the app is told how a sign-in went.
const backToApp = (result: string, cookies: string[] = []) =>
  redirect(`/?signin=${result}#settings/sync`, [cookie(OAUTH, "", 0), ...cookies]);

// --- Sign-in with Google (authorization code with PKCE) ------------------------------

async function startSignIn(env: Env, origin: string): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return backToApp("unavailable");
  const state = random();
  const verifier = random();
  const query = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}/auth/callback`,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: base64url(new Uint8Array(await sha256(verifier))),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${query}`, [
    cookie(OAUTH, `${state}.${verifier}`, 600),
  ]);
}

interface Identity {
  sub: string;
  email: string;
}

// The token comes straight from Google over TLS, so its claims are checked but not its
// signature (OpenID Connect Core 3.1.3.7).
function readIdToken(idToken: unknown, clientId: string): Identity | null {
  try {
    const part = String(idToken).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
    const c = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const ok =
      c.aud === clientId &&
      (c.iss === "https://accounts.google.com" || c.iss === "accounts.google.com") &&
      typeof c.exp === "number" &&
      c.exp * 1000 > Date.now() &&
      c.email_verified === true &&
      typeof c.sub === "string" &&
      typeof c.email === "string";
    return ok ? { sub: c.sub as string, email: c.email as string } : null;
  } catch {
    return null;
  }
}

async function finishSignIn(env: Env, request: Request, url: URL): Promise<Response> {
  const [state, verifier] = readCookie(request, OAUTH).split(".");
  const code = url.searchParams.get("code");
  // Only an answer to a request made from this browser.
  if (!state || url.searchParams.get("state") !== state) return backToApp("error");
  if (!code) return backToApp("cancelled");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: `${url.origin}/auth/callback`,
      code_verifier: verifier ?? "",
    }),
  });
  if (!res.ok) return backToApp("error");
  const who = readIdToken(
    ((await res.json()) as { id_token?: string }).id_token,
    env.GOOGLE_CLIENT_ID ?? "",
  );
  if (!who) return backToApp("error");

  const token = random();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, google_sub, email, created_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email",
    ).bind(crypto.randomUUID(), who.sub, who.email, now),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    env.DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at) " +
        "SELECT ?, id, ? FROM users WHERE google_sub = ?",
    ).bind(hex(await sha256(token)), now + SESSION_S * 1000, who.sub),
  ]);
  return backToApp("ok", [cookie(SESSION, token, SESSION_S)]);
}

// --- Sessions --------------------------------------------------------------------------

interface User {
  id: string;
  email: string;
  token: string;
  tokenHash: string;
  expiresAt: number;
}

async function currentUser(env: Env, request: Request): Promise<User | null> {
  const token = readCookie(request, SESSION);
  if (!token) return null;
  const tokenHash = hex(await sha256(token));
  const row = await env.DB.prepare(
    "SELECT users.id AS id, users.email AS email, sessions.expires_at AS expiresAt " +
      "FROM sessions JOIN users ON users.id = sessions.user_id " +
      "WHERE sessions.token_hash = ? AND sessions.expires_at > ?",
  )
    .bind(tokenHash, Date.now())
    .first<{ id: string; email: string; expiresAt: number }>();
  return row && { ...row, token, tokenHash };
}

// Someone who uses the app never has to sign in again.
async function me(env: Env, user: User): Promise<Response> {
  const headers: Record<string, string> = {};
  if (user.expiresAt - Date.now() < (SESSION_S / 2) * 1000) {
    await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(Date.now() + SESSION_S * 1000, user.tokenHash)
      .run();
    headers["Set-Cookie"] = cookie(SESSION, user.token, SESSION_S);
  }
  return json({ id: user.id, email: user.email }, 200, headers);
}

// --- Documents -------------------------------------------------------------------------

async function revisions(env: Env, user: User): Promise<Response> {
  const { results } = await env.DB.prepare(
    "SELECT kind, revision FROM documents WHERE user_id = ?",
  )
    .bind(user.id)
    .all<{ kind: Kind; revision: string }>();
  const of = (kind: Kind) => results.find((r) => r.kind === kind)?.revision ?? null;
  return json({ data: of("data"), stats: of("stats") });
}

type Rows = { revision: string; body: string | ArrayLike<number> }[];

function contentOf(rows: Rows): Response {
  if (rows.length === 0) return json({ error: "not-found" }, 404);
  // Copies saved before 26 December 2026 are bytes, not text.
  const parts = rows.map(({ body }) =>
    typeof body === "string" ? fromBase64(body) : new Uint8Array(body),
  );
  return new Response(new Blob(parts), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Revision": rows[0].revision,
    },
  });
}

// The content is kept as base64: D1 passes bytes as a list of numbers, and for 140 KB that
// alone took most of the 10 ms of CPU a request has on the free plan.
function insertContent(
  { DB }: Env,
  user: User,
  kind: string,
  revision: string,
  body: Uint8Array,
): Statement[] {
  const statements: Statement[] = [];
  for (let seq = 0; seq * CHUNK < body.length; seq++)
    statements.push(
      DB.prepare(
        "INSERT INTO chunks (user_id, kind, revision, seq, body) VALUES (?, ?, ?, ?, ?)",
      ).bind(user.id, kind, revision, seq, toBase64(body.subarray(seq * CHUNK, (seq + 1) * CHUNK))),
    );
  return statements;
}

// The answer to give instead, if it's empty or too large.
async function readBody(request: Request): Promise<Uint8Array | Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BYTES)
    return json({ error: "too-large" }, 413);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length === 0) return json({ error: "bad-request" }, 400);
  if (body.length > MAX_BYTES) return json({ error: "too-large" }, 413);
  return body;
}

async function readPart(env: Env, user: User, name: string): Promise<Response> {
  const { results } = await env.DB.prepare(
    "SELECT revision, body FROM chunks WHERE user_id = ? AND kind = ? AND revision = ? ORDER BY seq",
  )
    .bind(user.id, PART, name)
    .all<Rows[number]>();
  return contentOf(results);
}

// It stays only if the next "data" that is saved needs it.
async function writePart(env: Env, user: User, name: string, request: Request): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const held = await env.DB.prepare(
    "SELECT SUM(OCTET_LENGTH(body)) AS size FROM chunks WHERE user_id = ? AND kind = ?",
  )
    .bind(user.id, PART)
    .first<{ size: number | null }>();
  if ((held?.size ?? 0) + (body.length * 4) / 3 > MAX_PARTS_BYTES)
    return json({ error: "too-large" }, 413);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM chunks WHERE user_id = ? AND kind = ? AND revision = ?").bind(
      user.id,
      PART,
      name,
    ),
    ...insertContent(env, user, PART, name, body),
  ]);
  return json({});
}

async function readDocument(env: Env, user: User, kind: Kind): Promise<Response> {
  // One query, so that a write in between can't mix two revisions.
  const { results } = await env.DB.prepare(
    "SELECT chunks.revision AS revision, chunks.body AS body FROM documents " +
      "JOIN chunks ON chunks.user_id = documents.user_id AND chunks.kind = documents.kind " +
      "AND chunks.revision = documents.revision " +
      "WHERE documents.user_id = ? AND documents.kind = ? ORDER BY chunks.seq",
  )
    .bind(user.id, kind)
    .all<Rows[number]>();
  return contentOf(results);
}

// `expected` is the revision the caller's copy comes from: "none" if there must be none
// yet, "any" to replace whatever there is. The caller may name the new revision, to be able
// to recognise it if this answer never reaches it.
//
// `X-Parts` names every part the content needs. If one isn't here nothing is saved and the
// answer says which. Parts are only removed together with saving content that doesn't need
// them, so if one goes after looking, the revision has changed too and this is refused.
// That needs a revision to compare: "any" can't be used with parts. Earlier versions of the
// app don't send the header, and then no part is touched.
async function writeDocument(
  env: Env,
  user: User,
  kind: Kind,
  request: Request,
): Promise<Response> {
  const expected = request.headers.get("X-Expected-Revision");
  if (!expected) return json({ error: "bad-request" }, 400);
  const { DB } = env;
  const list = request.headers.get("X-Parts");
  const parts = list?.split(",").filter(Boolean);
  if (parts) {
    if (kind !== "data" || expected === "any" || !parts.every((p) => PART_NAME.test(p)))
      return json({ error: "bad-request" }, 400);
    const { results } = await DB.prepare(
      "SELECT value FROM json_each(?) WHERE value NOT IN " +
        "(SELECT revision FROM chunks WHERE user_id = ? AND kind = ?)",
    )
      .bind(JSON.stringify(parts), user.id, PART)
      .all<{ value: string }>();
    if (results.length) {
      // Of no use if this is going to be refused anyway.
      const now = await DB.prepare("SELECT revision FROM documents WHERE user_id = ? AND kind = ?")
        .bind(user.id, kind)
        .first<{ revision: string }>();
      if ((now?.revision ?? "none") !== expected) return json({ error: "conflict" }, 412);
      return json({ error: "missing", missing: results.map((r) => r.value) }, 424);
    }
  }
  const body = await readBody(request);
  if (body instanceof Response) return body;

  const named = request.headers.get("X-Revision");
  if (named && !UUID.test(named)) return json({ error: "bad-request" }, 400);
  const revision = named ?? crypto.randomUUID();
  const statements = insertContent(env, user, kind, revision, body);
  const now = Date.now();
  const insert =
    "INSERT INTO documents (user_id, kind, revision, updated_at) VALUES (?, ?, ?, ?) " +
    "ON CONFLICT (user_id, kind) DO ";
  const point = statements.length;
  statements.push(
    expected === "none"
      ? DB.prepare(insert + "NOTHING").bind(user.id, kind, revision, now)
      : expected === "any"
        ? DB.prepare(
            insert + "UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at",
          ).bind(user.id, kind, revision, now)
        : DB.prepare(
            "UPDATE documents SET revision = ?, updated_at = ? " +
              "WHERE user_id = ? AND kind = ? AND revision = ?",
          ).bind(revision, now, user.id, kind, expected),
  );
  // Whatever isn't the current revision goes: the previous one, or this one if refused.
  statements.push(
    DB.prepare(
      "DELETE FROM chunks WHERE user_id = ? AND kind = ? AND revision IS NOT " +
        "(SELECT revision FROM documents WHERE user_id = ? AND kind = ?)",
    ).bind(user.id, kind, user.id, kind),
  );
  // And the parts it doesn't need, but only if it was saved.
  if (parts)
    statements.push(
      DB.prepare(
        "DELETE FROM chunks WHERE user_id = ? AND kind = ? " +
          "AND revision NOT IN (SELECT value FROM json_each(?)) " +
          "AND EXISTS (SELECT 1 FROM documents WHERE user_id = ? AND kind = ? AND revision = ?)",
      ).bind(user.id, PART, JSON.stringify(parts), user.id, kind, revision),
    );
  const results = await DB.batch(statements);
  if (results[point].meta.changes !== 1) return json({ error: "conflict" }, 412);
  return json({ revision });
}

async function deleteAccount(env: Env, user: User): Promise<Response> {
  await env.DB.batch(
    [
      "DELETE FROM chunks WHERE user_id = ?",
      "DELETE FROM documents WHERE user_id = ?",
      "DELETE FROM sessions WHERE user_id = ?",
      "DELETE FROM users WHERE id = ?",
    ].map((sql) => env.DB.prepare(sql).bind(user.id)),
  );
  return json({}, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
}

// --- Routes ----------------------------------------------------------------------------

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (method === "GET" && pathname === "/auth/google") return startSignIn(env, url.origin);
  if (method === "GET" && pathname === "/auth/callback") return finishSignIn(env, request, url);
  if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

  // Another site must not be able to change anything with the user's cookie.
  if (method !== "GET" && request.headers.get("Origin") !== url.origin)
    return json({ error: "forbidden" }, 403);
  const user = await currentUser(env, request);
  if (!user) return json({ error: "auth" }, 401);

  if (method === "GET" && pathname === "/api/me") return me(env, user);
  if (method === "POST" && pathname === "/api/logout") {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash).run();
    return json({}, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
  }
  // The request says whose data it is about. The cookie may be another account's by now,
  // and one person's data must never be written over, or into, another's.
  if (request.headers.get("X-Account") !== user.id) return json({ error: "other-account" }, 409);
  if (method === "GET" && pathname === "/api/sync") return revisions(env, user);
  if (method === "POST" && pathname === "/api/logout-all") {
    await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
    return json({}, 200, { "Set-Cookie": cookie(SESSION, "", 0) });
  }
  const kind = KINDS.find((k) => pathname === `/api/${k}`);
  if (kind && method === "GET") return readDocument(env, user, kind);
  if (kind && method === "PUT") return writeDocument(env, user, kind, request);
  const part = /^\/api\/parts\/([^/]+)$/.exec(pathname)?.[1];
  if (part && PART_NAME.test(part)) {
    if (method === "GET") return readPart(env, user, part);
    if (method === "PUT") return writePart(env, user, part, request);
  }
  if (method === "DELETE" && pathname === "/api/account") return deleteAccount(env, user);
  return json({ error: "not-found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (err) {
      console.error(err instanceof Error ? err.message : "error");
      return json({ error: "server" }, 500);
    }
  },
};
