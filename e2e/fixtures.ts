import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";

export { expect };

// Stand-ins for the services the app talks to. Nothing here reaches the network,
// and a request to any other host fails the test.

export type Gists = Map<string, { description: string; versions: string[] }>;

export async function mockServices(context: BrowserContext, gists: Gists, problems: string[]) {
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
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
      if (url.hostname === "api.github.com") {
        const [, , id, sub] = url.pathname.split("/");
        const body = req.postData() ? req.postDataJSON() : null;
        const content = body?.files["chessmemo.json"].content as string;
        const dto = (key: string) => {
          const g = gists.get(key)!;
          return {
            id: key,
            description: g.description,
            files: { "chessmemo.json": { content: g.versions.at(-1) } },
            history: g.versions.map((_, i) => ({ version: `${key}-${i}` })).reverse(),
          };
        };
        if (!id && req.method() === "GET") return json([...gists.keys()].map(dto));
        if (!id) {
          const key = `gist${gists.size + 1}`;
          gists.set(key, { description: body.description, versions: [content] });
          return json(dto(key), 201);
        }
        if (!gists.has(id)) return json({}, 404);
        if (body) gists.get(id)!.versions.push(content);
        return json(sub ? dto(id).history : dto(id));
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
    if (m.type() === "error" && !m.text().includes("status of 404"))
      problems.push(`console: ${m.text()}`);
  });
}

// Every test fails on page errors, blocked resources or unexpected hosts.
export const test = base.extend<{ problems: string[]; gists: Gists }>({
  problems: async ({}, use) => {
    const problems: string[] = [];
    await use(problems);
    expect(problems).toEqual([]);
  },
  gists: async ({}, use) => use(new Map()),
  context: async ({ context, gists, problems }, use) => {
    await mockServices(context, gists, problems);
    await use(context);
  },
  page: async ({ page, problems }, use) => {
    watch(page, problems);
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
