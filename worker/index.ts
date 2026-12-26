// The server of chessremind.com: sign-in with Google or Apple, and each user's data. Everything else is
// the app's files, served without running this (see wrangler.jsonc).
//
// The Lichess token never comes here: it stays on each device (owner decision).

import { appleSecret, base64url, hasApple, type AppleEnv } from "./apple";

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

export interface Env extends AppleEnv {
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
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));

const cookie = (name: string, value: string, maxAge: number, sameSite = "Lax") =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${sameSite}`;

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
const backToApp = (result: string, cookies: string[] = [], screen = "dashboard") =>
  redirect(`/?signin=${result}#${screen}`, [cookie(OAUTH, "", 0), ...cookies]);

// --- Sign-in (OpenID Connect, authorization code) --------------------------------------

type Provider = "google" | "apple";
interface Identity {
  sub: string; // the provider's permanent id of the person
  email: string; // may be empty: Apple's school accounts don't have to have one
}

// To connect a second way of signing in to an account, the sign-in in progress also carries
// the session, because the session's own cookie doesn't come with Apple's form. It's the token
// itself: with only the user's id, anyone could write another person's.
const linking = (request: Request, url: URL): string =>
  url.searchParams.has("link") ? `.${readCookie(request, SESSION)}` : "";

// With PKCE: `verifier` proves that whoever finishes is whoever started.
async function startGoogle(env: Env, origin: string, link: string): Promise<Response> {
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
    cookie(OAUTH, `${state}.${verifier}${link}`, 600),
  ]);
}

// Apple has no PKCE. A `nonce`, which comes back inside its signed answer, does the same job.
function startApple(env: Env, origin: string, link: string): Response {
  if (!hasApple(env)) return backToApp("unavailable");
  const state = random();
  const nonce = random();
  const query = new URLSearchParams({
    client_id: env.APPLE_CLIENT_ID ?? "",
    redirect_uri: `${origin}/auth/apple/callback`,
    response_type: "code",
    response_mode: "form_post", // Apple's condition for giving the address
    scope: "email",
    state,
    nonce,
  });
  // Its answer is a form sent from Apple's site, and only "None" lets a cookie go with that.
  return redirect(`https://appleid.apple.com/auth/authorize?${query}`, [
    cookie(OAUTH, `${state}.${nonce}${link}`, 600, "None"),
  ]);
}

// The token comes straight from the provider over TLS, so its claims are checked but not its
// signature (OpenID Connect Core 3.1.3.7).
function readIdToken(
  idToken: unknown,
  { aud, iss, nonce }: { aud: string; iss: string[]; nonce?: string },
): Identity | null {
  try {
    const part = String(idToken).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(part), (c) => c.charCodeAt(0));
    const c = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const ok =
      c.aud === aud &&
      iss.includes(c.iss as string) &&
      typeof c.exp === "number" &&
      c.exp * 1000 > Date.now() &&
      (nonce === undefined || c.nonce === nonce) &&
      typeof c.sub === "string" &&
      c.sub !== "";
    if (!ok) return null;
    const email = typeof c.email === "string" ? c.email : "";
    // Apple may send it as text.
    if (email && c.email_verified !== true && c.email_verified !== "true") return null;
    return { sub: c.sub as string, email };
  } catch {
    return null;
  }
}

async function exchange(url: string, body: Record<string, string>): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", ...body }),
  });
  return res.ok ? ((await res.json()) as { id_token?: unknown }).id_token : undefined;
}

async function finishGoogle(env: Env, request: Request, url: URL): Promise<Response> {
  const [state, verifier, link] = readCookie(request, OAUTH).split(".");
  const code = url.searchParams.get("code");
  // Only an answer to a request made from this browser.
  if (!state || url.searchParams.get("state") !== state) return backToApp("error");
  if (!code) return backToApp("cancelled");
  const aud = env.GOOGLE_CLIENT_ID ?? "";
  const idToken = await exchange("https://oauth2.googleapis.com/token", {
    code,
    client_id: aud,
    client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
    redirect_uri: `${url.origin}/auth/callback`,
    code_verifier: verifier ?? "",
  });
  const who = readIdToken(idToken, {
    aud,
    iss: ["https://accounts.google.com", "accounts.google.com"],
  });
  if (!who?.email) return backToApp("error");
  return link === undefined ? openSession(env, "google", who) : connect(env, "google", who, link);
}

async function finishApple(env: Env, request: Request, url: URL): Promise<Response> {
  const [state, nonce, link] = readCookie(request, OAUTH).split(".");
  const form = new URLSearchParams(await request.text());
  const code = form.get("code");
  if (!state || !nonce || form.get("state") !== state) return backToApp("error");
  if (!code) return backToApp("cancelled");
  const aud = env.APPLE_CLIENT_ID ?? "";
  const idToken = await exchange("https://appleid.apple.com/auth/token", {
    code,
    client_id: aud,
    client_secret: await appleSecret(env),
    redirect_uri: `${url.origin}/auth/apple/callback`,
  });
  const who = readIdToken(idToken, { aud, iss: ["https://appleid.apple.com"], nonce });
  if (!who) return backToApp("error");
  return link === undefined ? openSession(env, "apple", who) : connect(env, "apple", who, link);
}

const columnOf = (provider: Provider) => (provider === "google" ? "google_sub" : "apple_sub");

// Add a second way of signing in to the account of an open session.
async function connect(
  { DB }: Env,
  provider: Provider,
  who: Identity,
  session: string,
): Promise<Response> {
  const column = columnOf(provider);
  const owner = await DB.prepare(
    "SELECT user_id AS id FROM sessions WHERE token_hash = ? AND expires_at > ?",
  )
    .bind(hex(await sha256(session)), Date.now())
    .first<{ id: string }>();
  if (!owner) return backToApp("error", [], "settings/sync");
  await DB.prepare(
    `UPDATE users SET ${column} = ?1${provider === "google" ? ", email = ?3" : ""} ` +
      `WHERE id = ?2 AND ${column} IS NULL AND ?3 IS NOT NULL ` +
      `AND NOT EXISTS (SELECT 1 FROM users WHERE ${column} = ?1)`,
  )
    .bind(who.sub, owner.id, who.email)
    .run();
  const holder = await DB.prepare(`SELECT id FROM users WHERE ${column} = ?`)
    .bind(who.sub)
    .first<{ id: string }>();
  // Never taken from another account: its data would be left with no way in.
  const result = !holder ? "error" : holder.id === owner.id ? "linked" : "taken";
  return backToApp(result, [], "settings/sync");
}

async function openSession(env: Env, provider: Provider, who: Identity): Promise<Response> {
  const { DB } = env;
  const column = columnOf(provider);
  const token = random();
  const now = Date.now();
  const statements: Statement[] = [];
  // Someone who uses Google on one device and Apple on another expects one account. Only for
  // Gmail addresses, which never pass from one person to another; others may.
  if (/@gmail\.com$/i.test(who.email))
    statements.push(
      DB.prepare(
        `UPDATE users SET ${column} = ? WHERE id = (SELECT id FROM users WHERE LOWER(email) = ? ` +
          `AND ${column} IS NULL ORDER BY created_at LIMIT 1) ` +
          `AND NOT EXISTS (SELECT 1 FROM users WHERE ${column} = ?)`,
      ).bind(who.sub, who.email.toLowerCase(), who.sub),
    );
  // With both connected, the address shown is always Google's.
  const email = !who.email
    ? "email"
    : provider === "google"
      ? "excluded.email"
      : "CASE WHEN google_sub IS NULL THEN excluded.email ELSE email END";
  statements.push(
    DB.prepare(
      `INSERT INTO users (id, ${column}, email, created_at) VALUES (?, ?, ?, ?) ` +
        `ON CONFLICT (${column}) DO UPDATE SET email = ${email}`,
    ).bind(crypto.randomUUID(), who.sub, who.email || "Apple", now),
    DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
    DB.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at) " +
        `SELECT ?, id, ? FROM users WHERE ${column} = ?`,
    ).bind(hex(await sha256(token)), now + SESSION_S * 1000, who.sub),
  );
  await DB.batch(statements);
  return backToApp("ok", [cookie(SESSION, token, SESSION_S)]);
}

// Remove one of the two. Whoever came in with it must not stay in: other sessions end.
async function disconnect(env: Env, user: User, provider: Provider): Promise<Response> {
  const [column, other] =
    provider === "google" ? ["google_sub", "apple_sub"] : ["apple_sub", "google_sub"];
  const [done] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET ${column} = NULL WHERE id = ? AND ${other} IS NOT NULL`,
    ).bind(user.id),
    env.DB.prepare(
      "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? " +
        `AND EXISTS (SELECT 1 FROM users WHERE id = ? AND ${column} IS NULL)`,
    ).bind(user.id, user.tokenHash, user.id),
  ]);
  return done.meta.changes === 1 ? json({}) : json({ error: "only-one" }, 400);
}

// The person sees the app and a message, never a bare error of the server's.
async function orBack(finish: Promise<Response>): Promise<Response> {
  try {
    return await finish;
  } catch (err) {
    console.error("sign-in:", err instanceof Error ? err.message : "error");
    return backToApp("error");
  }
}

// --- Sessions --------------------------------------------------------------------------

interface User {
  id: string;
  email: string;
  provider: Provider; // Google, if it has both
  both: number; // 1 if it can be opened with either
  token: string;
  tokenHash: string;
  expiresAt: number;
}

async function currentUser(env: Env, request: Request): Promise<User | null> {
  const token = readCookie(request, SESSION);
  if (!token) return null;
  const tokenHash = hex(await sha256(token));
  const row = await env.DB.prepare(
    "SELECT users.id AS id, users.email AS email, sessions.expires_at AS expiresAt, " +
      "CASE WHEN users.google_sub IS NULL THEN 'apple' ELSE 'google' END AS provider, " +
      "users.google_sub IS NOT NULL AND users.apple_sub IS NOT NULL AS both " +
      "FROM sessions JOIN users ON users.id = sessions.user_id " +
      "WHERE sessions.token_hash = ? AND sessions.expires_at > ?",
  )
    .bind(tokenHash, Date.now())
    .first<Omit<User, "token" | "tokenHash">>();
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
  const { id, email, provider, both } = user;
  return json({ id, email, provider, both: !!both }, 200, headers);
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

  if (method === "GET" && pathname === "/auth/google")
    return startGoogle(env, url.origin, linking(request, url));
  if (method === "GET" && pathname === "/auth/callback")
    return orBack(finishGoogle(env, request, url));
  if (method === "GET" && pathname === "/auth/apple")
    return startApple(env, url.origin, linking(request, url));
  if (method === "POST" && pathname === "/auth/apple/callback")
    return orBack(finishApple(env, request, url));
  // Which buttons to show.
  if (method === "GET" && pathname === "/auth/providers") return json({ apple: hasApple(env) });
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
  const provider = (["google", "apple"] as const).find((p) => pathname === `/api/connected/${p}`);
  if (provider && method === "DELETE") return disconnect(env, user, provider);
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
