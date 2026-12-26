# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Start here

ChessReMind is a React/TypeScript PWA for memorising chess openings. It works in the
browser; a small Cloudflare Worker (`worker/`) adds sign-in with Google or Apple and keeps each user's
data in D1. The owner uses it daily with real data, on several devices.

1. **A push is a release.** Pushing to `claude/chess-spaced-repetition-app-bH1jZ` (also
   the default branch) makes Cloudflare deploy https://chessremind.com. There is no
   staging. Run `npm run check` first. The old address,
   https://ramoncelma.github.io/ChessReMind/, only shows the notice in `oldsite/`.
2. **Never lose user data.** Any change to a stored format needs a migration and a test.
3. **Never let a token leave the device.** See "Credentials" below.

Read before a sizeable change: `docs/REQUIREMENTS.md` (what the owner asked for and
decided), `docs/ARCHITECTURE.md`, `docs/ROADMAP.md` (known problems and past mistakes),
`docs/SECURITY.md`. Update them in the same commit when you change what they describe.

## Commands

```bash
npm run dev                      # Vite dev server (no server, CSP or service worker)
npx wrangler dev                 # the built app with its server and a local database
npm run check                    # typecheck + tests + build: run before every push
npm test                         # vitest, all tests
npx vitest run test/srs.test.ts  # one file
npx vitest run -t "coverage"     # tests whose name matches
npm run e2e                      # browser tests, on the last build (run `npm run build` first)
npm run preview                  # serve the production build, with CSP and service worker
```

`test/` covers the core logic, in Node with fake-indexeddb; `test/server.ts` runs the real
server over SQLite, with Google and Apple faked. Cloudflare's runtime is stricter (the server's entry
file may only export the handler), so try `npx wrangler dev` after changing `worker/`. `e2e/` covers the main flows
in a browser, on the production build, because a blocked CSP host or a React error only
shows up there; run it for any UI change. It never touches the network: `e2e/fixtures.ts`
stands in for Lichess, Google, Apple and jsDelivr, signs in unless a test says `visitor: true`, runs the real server in memory, and fails on any
other host. Say so when you
report what you verified. Keep `@playwright/test` at the version whose browser is
preinstalled in cloud sessions, and don't run `playwright install` there.

## Invariants

- **The unit of review is the line** (a root-to-leaf path in a chapter), never a move
  or a position. A chapter's PGN is the source of truth; lines are derived from it.
- **Engine scores are from White's point of view**, whoever is to move, as Lichess
  returns them. Compare moves with `lossFor(side, best, played)`; never flip signs by
  hand. (UCI is the other way round; only `readInfo` in `localEngine.ts` converts it.)
- **The app is called ChessReMind; its stored names still say `chessmemo`** (storage keys,
  calendar event id). Existing data is found by them:
  don't rename them without a migration. The repository was renamed to ChessReMind.
- **Unknown is not zero.** "Couldn't ask", "never analysed" and "no games" are three
  different results. Failed requests are never cached, and a missing weight is
  `undefined`, not `0`.
- **Compare positions with `positionKey(fen)` and moves with `normSan(san)`**, never
  with raw strings.
- **Without an account, nothing is saved** (`demo.ts`): new code that stores the user's data must
  check `inDemo()`, and must never touch what the device already had.
- **Probabilities are all or nothing**: from the user's own Lichess token, or not shown.
  Don't ship precomputed databases (tried and rejected).
- Use `nowSrs()` rather than `Date.now()` to decide what is due: it honours vacation
  mode.
- Games and position practice never change the schedule. The one exception is position
  practice when `positionMissResetsLine` is on.

## Credentials

- Lichess token: `localStorage["chessmemo.lichessToken"]`; sign-in in progress:
  `chessmemo.lichessLogin`. It never reaches our server (owner decision).
- The session is an `HttpOnly` cookie, so the page can't read it; the database keeps only
  its hash. `GOOGLE_CLIENT_SECRET` and `APPLE_PRIVATE_KEY` are secrets in
  Cloudflare, never in the repository.
- No credential may appear in `Settings`, backups, the account's copy, logs, URLs or error
  messages. `test/storage.test.ts` and `test/sync.test.ts` guard this.
- Never ask the owner to paste a token in a chat or commit one.

## Conventions

- **State**: study changes go through `useStudies().actions`; settings through
  `updateSettings()`. Anything that should sync must end in `markDirty()`.
- **Server**: every request for data is checked against the session's user; a change also
  needs the same `Origin`. A new table or column is a new file in `worker/migrations/`,
  applied to the database before the code that needs it is pushed.
  A change to the studies must depend only on the studies it's given: it may be applied again
  on what another tab saved (`studyStore.ts`).
- **Stored or imported data is untrusted**: it goes through `validate.ts` or
  `sanitizeSettings`. A new field in `Line`, `Study` or `Settings` must be added there or
  it is silently dropped.
- **Network**: use the queues in `engine.ts` and `weights.ts`; never call `fetch` for
  Lichess from a component. For a score use `lookupEval`, and `lookupPair` to compare two. A new host must be added to the CSP in `vite.config.ts`.
- **Navigation**: screens and sub-screens live in the URL (`route.ts`), not in `useState`,
  so Back works. Every part of the address may be invalid.
- **Links to games** go through `safeGameUrl`.
- **Text**: every visible string is `t("key")` and exists in all six files in `src/i18n/`
  (tests fail otherwise). `"one|other"` picks a plural by the parameter `n`. Write plain,
  short sentences; avoid internal terms such as "cache", "SRS" or "ply".
- **Help page**: behaviour described in Settings → Help (`about.*`) must be updated when
  it changes.
- **Styling**: one stylesheet, `src/index.css`, with the variables at its top. Check light
  and dark, 340 px wide and desktop.
- `ts-fsrs` stays on 4.x on purpose: see the roadmap.
- Commits: explain the user-visible effect and the reason. No pull requests unless asked.
