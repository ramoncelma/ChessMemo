import { createHash } from "node:crypto";
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { APPLE, TestServer } from "../test/server";

export { expect };

// Stand-ins for the services the app talks to. Nothing here reaches the network,
// and a request to any other host fails the test. The app's own server is the real
// one (worker/), run here in memory.

const chapter = (name: string, moves: string, side: string, extra = "") =>
  `[StudyName "My French"]\n[ChapterName "${name}"]\n[ChapterURL "https://lichess.org/study/Study123/${name.replace(/ /g, "").padEnd(8, "x").slice(0, 8)}"]\n${extra}[Orientation "${side}"]\n\n${moves} *\n\n\n`;
const STUDY =
  chapter("Classical", "1. e4 e6 2. d4 d5 3. Nc3 (3. e5 c5) 3... Nf6", "black") +
  chapter("An endgame", "1. Kf2", "white", '[FEN "4k3/8/8/8/8/8/8/4K3 w - - 0 1"]\n') +
  chapter("Against it", "1. e4 e6 2. d4 d5 3. exd5", "white") +
  chapter("Exchange", "1. e4 e6 2. d4 d5 3. exd5 exd5", "black");
// The same study after its author has worked on it.
export const STUDY_LATER =
  chapter("Classical", "1. e4 {King's pawn} e6 2. d4 d5 3. Nc3 (3. e5 c5 4. c3) (3. Nd2 c5) 3... Nf6", "black") +
  chapter("Against it", "1. e4 e6 2. d4 d5 3. exd5", "white") +
  chapter("Advance", "1. e4 e6 2. d4 d5 3. e5 c5 4. Nf3 Nc6", "black");

// Each browser context is a device, with its own session cookie.
export async function mockServices(context: BrowserContext, server: TestServer, problems: string[]) {
  const cookies = new Map<string, string>();
  await context.route(
    (url) => url.origin === server.origin && /^\/(api|auth)\//.test(url.pathname),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === "/auth/google" || url.pathname === "/auth/apple") {
        // Google or Apple, and back.
        const to = await (url.pathname === "/auth/google"
          ? server.signIn("tester", {}, cookies, url.search)
          : server.signInWithApple("apple-tester", {}, cookies, { code: "c" }, url.search));
        return route.fulfill({
          contentType: "text/html",
          body: `<link rel="icon" href="data:,"><meta http-equiv="refresh" content="0;url=${to}">`,
        });
      }
      const sent = req.postDataBuffer();
      const res = await server.handle(
        url.href,
        { method: req.method(), headers: req.headers(), body: sent && new Uint8Array(sent) },
        cookies,
      );
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    },
  );
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  let challenge = "";
  const tokens = new Set<string>();
  await context.route(
    (url) => url.hostname !== "localhost",
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const json = (body: unknown, status = 200) => route.fulfill({ status, headers, json: body });
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (url.hostname === "cdn.jsdelivr.net")
        return route.fulfill({
          headers,
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4" cy="4" r="3"/></svg>',
        });
      if (url.hostname === "lichess.org" && url.pathname === "/api/cloud-eval")
        return json({ error: "Not found" }, 404);
      if (url.hostname === "lichess.org" && url.pathname === "/oauth") {
        // The approval page: "Authorise" and "Cancel" go back to the app.
        const q = url.searchParams;
        challenge = q.get("code_challenge")!;
        const back = (p: Record<string, string>) =>
          `${q.get("redirect_uri")}?${new URLSearchParams({ ...p, state: q.get("state")! })}`.replace(/&/g, "&amp;");
        return route.fulfill({
          contentType: "text/html",
          body: `<link rel="icon" href="data:,"><a href="${back({ code: "liu_code" })}">Authorise</a> <a href="${back({ error: "access_denied" })}">Cancel</a>`,
        });
      }
      if (url.hostname === "lichess.org" && url.pathname === "/api/study/Study123.pgn")
        return route.fulfill({ contentType: "application/x-chess-pgn", headers, body: STUDY });
      if (url.hostname === "lichess.org" && url.pathname.startsWith("/api/study/"))
        return route.fulfill({ status: 404, headers });
      if (url.hostname === "lichess.org" && url.pathname === "/api/token") {
        if (req.method() === "DELETE") {
          tokens.delete(req.headers().authorization);
          return route.fulfill({ status: 204, headers });
        }
        const verifier = new URLSearchParams(req.postData()!).get("code_verifier")!;
        if (createHash("sha256").update(verifier).digest("base64url") !== challenge)
          return json({ error: "invalid_grant" }, 400);
        tokens.add("Bearer lio_test");
        return json({ token_type: "Bearer", access_token: "lio_test", expires_in: 31536000 });
      }
      if (url.hostname === "explorer.lichess.org") {
        if (!tokens.has(req.headers().authorization)) return json({}, 401);
        const move = { uci: "e7e5", san: "e5", white: 30, draws: 10, black: 10 };
        return json({ white: 60, draws: 20, black: 20, moves: [move], topGames: [], recentGames: [] });
      }
      problems.push(`unexpected request to ${url.origin}${url.pathname}`);
      return route.abort();
    },
  );
}

export function watch(page: Page, problems: string[]) {
  page.on("pageerror", (e) => problems.push(`error: ${e.message}`));
  page.on("console", (m) => {
    // Chrome logs every 404, and an unanalysed position is one.
    // It also logs the server's refusal of an upload based on an older copy, and its
    // asking for the parts it lacks before saving one.
    if (m.type() === "error" && !/status of (404|412|424)/.test(m.text()))
      problems.push(`console: ${m.text()}`);
  });
}

export const seenTour = () => {
  if (location.protocol !== "about:") localStorage.setItem("chessmemo.tourSeen", "1");
};

// Every test starts with an account and past the guide, unless it says `visitor: true`.
// Every test fails on page errors, blocked resources or unexpected hosts.
export const test = base.extend<{ problems: string[]; server: TestServer; visitor: boolean }>({
  visitor: [false, { option: true }],
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems).toEqual([]);
  },
  server: async ({ baseURL }, use) => {
    const server = new TestServer(new URL(baseURL!).origin);
    Object.assign(server.env, APPLE);
    await use(server);
  },
  context: async ({ context, server, problems }, use) => {
    await mockServices(context, server, problems);
    await use(context);
  },
  page: async ({ page, problems, visitor }, use) => {
    watch(page, problems);
    if (!visitor) {
      await page.addInitScript(seenTour);
      await page.goto("./auth/google");
      await expect(page.getByText("Start in three steps")).toBeVisible();
    }
    await use(page);
  },
});

export const PGN = `[Event "Open games"]

1. e4 {King's pawn} e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5 *`;

export async function importPgn(page: Page, pgn = PGN, name = "My openings") {
  await page.goto("./#repertoire");
  await page.getByLabel("PGN", { exact: true }).fill(pgn);
  await page.getByLabel("Repertoire name").fill(name);
  await page.getByRole("button", { name: "Create repertoire" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

// Tap the piece, then where it goes.
export async function play(page: Page, from: string, to: string) {
  await page.locator(`[data-square="${from}"]`).click();
  await page.locator(`[data-square="${to}"]`).click();
}
