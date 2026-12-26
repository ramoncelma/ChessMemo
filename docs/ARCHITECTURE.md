# Architecture

React 19, TypeScript and Vite. No router or state library. The server is one Cloudflare Worker.

```
pages/ + components/        screens and shared pieces of interface
        │
useStudies   settings   sync        state the screens use
        │        │        │
srs  weights  engine  games  pgn    logic, without React
        │
storage  persistentCache  validate  backup  cloud ──> worker/ (sign-in, D1)
```

## Modules

| Area | Files | Notes |
| --- | --- | --- |
| Shell | `App.tsx`, `route.ts` | The screen is in the URL hash, e.g. `#read/<study>/<chapter>/<line>`. `go` opens a screen, `swap` changes it without a history step, `up` is the app's own Back. Pages load on demand. |
| Repertoires | `pgnTree.ts`, `pgn.ts`, `chapterEdit.ts`, `addToRepertoire.ts`, `useStudies.ts`, `studyStore.ts` | PGN → tree → lines. `useStudies` owns every change. `replaceTree` rewrites a chapter and keeps the progress of the lines that remain. |
| Scheduling | `srs.ts`, `adapt.ts`, `clock.ts`, `stats.ts` | Fixed levels or FSRS. `clock.ts` freezes time during vacations. |
| Probabilities | `weights.ts`, `coverage.ts`, `reach.ts` | Explorer client, line probability, coverage, how the games are shared out. |
| Engine | `engine.ts`, `localEngine.ts`, `engineCache.ts` | Lichess Cloud Eval first, then Stockfish on the device. `lookupEval` gives a position's score, `lookupPair` two that can be compared, `moveLoss` compares two moves. |
| Background work | `studyJobs.ts`, `requestQueue.ts` | Fills in probabilities and scores. What the user is looking at goes first. |
| Lichess sign-in | `lichessAuth.ts` | OAuth with PKCE. Lichess comes back to the app's address with `?code=…`, which `App.tsx` handles before drawing the first screen. |
| Lichess studies | `lichessStudy.ts`, `studyUpdate.ts` | Reading a study from its link, and updating the repertoire made from it with the same three-way merge as sync (`mergePgn`). The common copy is the chapter's own PGN while it's unedited (its headers say where it came from), and `Chapter.origin` after that: always read it with `originOf`, and rewrite a PGN through `linkedTo`. |
| Real games | `games.ts` | Fetching and comparing with repertoires. |
| Data | `storage.ts`, `persistentCache.ts`, `validate.ts`, `backup.ts` | Loading, checking, exporting, merging. |
| Accounts and sync | `sync.ts`, `syncStats.ts`, `cloud.ts`, `compact.ts`, `merge.ts`, `dirty.ts` | Sign-in state, uploads, conflicts. |
| Without an account | `demo.ts`, `demoStudies.ts`, `components/SignIn.tsx` | Example repertoires in memory. `inDemo()` stops `studyStore`, `storage` and `dirty` from saving. |
| Guide | `tour.ts`, `components/TourCard.tsx` | One step per screen of the menu; a new screen needs a step. |
| Server | `worker/index.ts`, `worker/apple.ts`, `worker/migrations/` | See "The server". |
| Reminders | `reminder.ts`, `public/reminder-sw.js` | The second file is loaded by the service worker. It reads IndexedDB directly, so it depends on the keys and shape of `chessmemo.studies`. |
| Text | `i18n/` | One file per language; all but English load on demand. |

## How key things work

**Probability of a line.** The product, over the opponent's moves, of games with that move
divided by games in that position. The user's own moves count as certain. A missing
position makes the result unknown (`undefined`); a move nobody played makes it 0.

**Looking probabilities up.** Lichess allows one request at a time and doesn't say how many, so
the point is to ask for less and in the right order (`planLookups`). The position reached most
often goes first; the results at the end of the lines go last; and after a move nobody plays,
the rest of the line isn't asked for. Nor is it once the line is rarer than 1 game in 10,000
(`RARE_PCT`): its weight is then only an upper bound, shown as "less than 1 in 10,000", and
adds nothing to the coverage, because several lines may carry the same one. Partial results are saved further and further apart,
because each one is synced; meanwhile the coverage, which would be too low, isn't shown.
Background requests start at least 0.5 s apart, and those the user is waiting for, 0.2 s. (In
December 2026, 700 requests in a row to the masters database at that pace got no 429, and each
took about 0.15 s. The Lichess database wasn't measured: it needs a token.) After a
429 everything stops for a minute and then goes at half the pace. Five failures in a row end the
job, which is tried again after 10 minutes.

**Adapting FSRS.** Each entry in the review log has the days since the line's previous review
and how long FSRS thought it would last (its stability). `adapt.ts` finds the single factor on
that stability that best explains what was remembered, pulled towards 1 while there are few
reviews, and `srs.ts` multiplies the waits by it. The stored stability isn't touched, so the
estimate doesn't feed on itself and can be turned off at any time. `test/adapt.test.ts` checks
it with simulated learners.

**Daily packet** (`plan.ts`). A choice of what to offer, worked out from the dates of the lines
each time: nothing is stored but its size, so it can't disagree between devices. `todayItems`
is the only answer to "what's due now" for screens and the badge; the reminder's service worker
repeats the count. The calendar and the estimate play the coming days, as if all went well.

**Coverage.** Walks a repertoire's lines as a tree. Opponent replies add up; alternatives
of our own don't, and the best covered one counts.

**Whose games they are** (`reach.ts`). Coverage shrinks as lines get longer, so it can't
compare chapters or repertoires, and two that complete each other don't reach 100 %. The
main figure is the share of games each one gets. All the repertoires with a colour are walked
as one tree, joining lines that reach a
position in another order, and each game goes to one owner: whoever has most of the lines at the last point
where the game is still in the tree. So a mention of another chapter's moves doesn't take its
games. Alternatives of our own share them equally, unless one has far fewer lines (an aside).
Between chapters, games that leave where no chapter has over half of the lines belong to
none, and the overview says how many. It's worked out from the explorer data on the device,
not stored. Branches with under 0.1 % of the games aren't looked up any further.
The same walk finds the replies without an answer (`gapsOf`), so they agree with the figures.

A line with a single move has no reply, so it has no probability (`hasReply`) and adds nothing.

**Sync.** The account has one copy of the data, with a revision that changes on every write.
The device remembers the one it last saw (`chessmemo.account`), and the server only accepts
an upload based on the current one:

| Local changes | Copy changed | Result |
| --- | --- | --- |
| no | no | nothing |
| yes | no | upload |
| no | yes | download at start-up, or offer it if the app is already open |
| yes | yes | conflict: the user combines, or picks a side |

Combining (`merge.ts`) compares both sides with the copy they last had in common, kept in
`chessmemo.syncBase` with its revision. What is in that copy and missing on one side
was deleted there; what differs from it was changed there. This works move by move on the
PGN trees, and the lines are then derived again. If the revision isn't the one the device
last saw, the copy is ignored and everything from both sides is kept. For each line, the
progress practised last wins.

The device names the revision of each upload and notes it in `chessmemo.syncSent` until the
answer arrives. If it never does (the phone was locked, the network failed) and the account
turns out to hold that revision, it's this device's own upload and not a conflict.

Combining or downloading changes the stored data under the running app, so the page must
reload at once: the result is uploaded at the next start. Until then `saveStudies` does
nothing, so background work can't save the old data over the new (`replaceData`).

**Several tabs.** `studyStore.ts` keeps the repertoires in memory and each change as a
function. Every save gives the stored copy a new revision (`chessmemo.studiesRev`). If it
isn't the one this tab last saw, the pending changes are made again on what is stored, in
the same transaction. Tabs also tell each other when they save (`BroadcastChannel`), so they
normally work on the latest. Combining checks the revision too, and starts again if something
was saved meanwhile. Settings are read again before changing one. Only one tab syncs at a
time (`navigator.locks`).

The check and the write are one transaction, so two devices can't overwrite each other.
The server keeps only the latest copy; D1's Time Travel can restore the database to any
minute of the last 7 days (30 on the paid plan).

What's uploaded isn't a backup file but a smaller form of it (`v: 4`; backup files are
`v: 1`), gzipped. `sync.ts` puts version 4 together again before `readBackup`, which takes all
the earlier ones and refuses a 4 that hasn't been. Lines keep only their moves' names, and
`compact.ts` works the positions out again; a line that wouldn't come back the same is kept
in full. Versions of the app that don't know a format must refuse it, not drop what they
can't read: raise `v` whenever an earlier version would misread the change.

**Parts** (`syncParts.ts`). Every line practised uploads the user's data, so what rarely
changes isn't in it. Each repertoire's chapters, moves and notes are a part, named after a
hash of its content and never modified; the data keeps the progress and probabilities, in the
same order as the part's lines, and says which parts it needs. The app sends the data with
those names; if the server lacks any it saves nothing and says which (424), and the app
uploads them and sends the data again. The server removes parts only in the transaction that
saves data without them. So the data never needs a part that isn't there, whatever two
devices do at once. A device reading the copy just as another replaces it may find a part
gone, and reads the data again. A part that is lost or damaged is an error, never a smaller
repertoire: what's missing would be taken for deleted. With a 729-line study, practising a
line uploads 36 KB instead of 174.

Scores and probabilities are a second document (`syncStats.ts`): they are most of the data
and rarely change. The user's data holds a signature of what it has, so other devices only
download it when that changes. It's uploaded then, at most every 15 minutes unless the user
presses "Upload now", and read in the background. If it fails, the user's data still syncs.

**Without an account.** `App.tsx` decides once per page load: no account on the device means the
example. Changes to it are applied in memory only, and settings changed meanwhile aren't marked
as changes to upload, so that signing in takes the account's. What the device had stored isn't
read or written, and combines with the account on signing in as always.

**Signing in and out.** A device's data belongs to one account. Signing in on a device that
has data combines it with the account's copy. Signing out uploads what's pending (and
refuses if it can't), then removes the data and the Lichess token from the device. If
another account signs in on a device that wasn't signed out, nothing is mixed: the app
offers to remove the local data. If both have the same address, the person deleted the account
and made it again, and the notice says so. "Sign out on all devices" ends every session; the
other devices keep their data, because nothing can be removed from them remotely.

## The server

`worker/index.ts`, on Cloudflare Workers. The app's files are served directly, without
running it; only `/api/*` and `/auth/*` reach it (`wrangler.jsonc`).

| Request | Does |
| --- | --- |
| `GET /auth/google`, `/auth/callback` | Sign-in with Google: authorization code with PKCE and `state` in a 10-minute cookie. Sends the app back to `/?signin=ok` (or `cancelled`, `error`, `unavailable`). |
| `GET /auth/apple`, `POST /auth/apple/callback` | The same with Apple, which has no PKCE (a `nonce` instead) and answers with a form. |
| `/auth/google?link`, `/auth/apple?link` | Connect a second way in to the account of the open session. Back with `linked`, or `taken` if it has an account of its own. |
| `DELETE /api/connected/<google or apple>` | Disconnect one, if the other remains. |
| `GET /auth/providers` | Whether Apple is set up; if not, its button isn't shown. |
| `GET /api/me` | Who is signed in; extends a session past half its 180 days. |
| `GET /api/sync` | The revision of each document. |
| `GET`, `PUT /api/data`, `/api/stats` | A document. `PUT` says which revision it replaces in `X-Expected-Revision` (`none`, `any` or the revision) and gets 412 otherwise. It can name the new one in `X-Revision` (a UUID). Up to 10 MB gzipped. |
| `GET`, `PUT /api/parts/<name>` | A part of `/api/data`. `PUT /api/data` lists the parts it needs in `X-Parts` and gets 424 with the missing ones if any isn't there. A user's parts can take up to 30 MB as stored. |
| `POST /api/logout`, `/api/logout-all` | End this session; end all the user's sessions. |
| `DELETE /api/account` | Delete the account and all its data. |

`/api/sync`, the documents, `/api/logout-all`, `/api/connected` and `/api/account` also need `X-Account`, the id of the account the
device's data belongs to, and get 409 if the session is someone else's.

D1 tables: `users` (with Google's id of the person, Apple's or both), `sessions` (hashes), `documents` (current revision) and `chunks` (the
content, in pieces of 1 MB because a row can't exceed 2 MB; a part is there under the kind
`part`, with its name as the revision, and has no row in `documents`). The content is stored as base64
text: D1 passes bytes as a list of numbers, which for 140 KB took 9 of the 10 ms of CPU that
the free plan allows a request. Rows from before 26 December 2026 may still be bytes. The
tests can't measure this: look at the CPU time in Cloudflare after changing how data is stored.

Cloudflare only logs errors. The log of every request is off, because it would keep IP
addresses, and the privacy page says they aren't kept.

**Updates.** The service worker waits. The app shows a notice, and reloads when the user
accepts or on the next start.

## Stored data

The app was called ChessMemo until December 2026. The names below and the calendar event's
id keep the old name on purpose: browsers and calendars find existing data by them.

IndexedDB (`idb-keyval`):

| Key | Content | In backups and the account |
| --- | --- | --- |
| `chessmemo.studies` | `Study[]` (see `types.ts`) | yes |
| `chessmemo.reviewlog` | each review: date, grade, line, days since the previous one and expected duration (the last four, since December 2026) | yes |
| `chessmemo.lichessGames`, `chessmemo.manualGames` | games | yes |
| `chessmemo.mastersCache.v3`, `chessmemo.lichessCache.v2` | explorer results, keyed `filters::position` | current filters only |
| `chessmemo.evalCache.v2` | engine scores | yes |
| `chessmemo.reminder` | text for the reminder notification | no |
| `chessmemo.studiesRev` | revision of the stored repertoires | no |
| `chessmemo.syncBase` | copy last in common with the account | **no** |
| `chessmemo.syncSent` | revision and content of an upload not yet confirmed | **no** |
| `chessmemo.syncStats` | signature of the account's scores and probabilities | only the signature |

localStorage:

| Key | Content | In backups and the account |
| --- | --- | --- |
| `chessmemo.settings` | settings | yes |
| `chessmemo.lichessToken` | Lichess token | **no** |
| `chessmemo.lichessLogin` | sign-in in progress: one use, 30 minutes | **no** |
| `chessmemo.account` | the signed-in account's id and email, and the revision last seen | **no** |
| `chessmemo.tourSeen` | the guide has been seen or skipped on this device | no |
| `chessmemo.localLastChange` | there are changes to upload | no |

To change a format: use a new key version, migrate from the old one, accept the old one in
`readBackup` (other devices may still upload it), and add a test.

## The engine on the device

`public/engine/` holds an unmodified light build of Stockfish.js (GPL v3; see its README).
It's used when Lichess hasn't analysed a position or can't be reached, unless the
`localEngine` setting is off.

- It runs in a worker, one search at a time, for up to a second (five for "Best moves").
  Leaving the position stops the search, and the worker closes after a minute without use.
- The files aren't part of the app's first download. The service worker keeps them from
  the first use on, so a new version must have new file names.
- UCI gives scores from the side to move. `readInfo` is the only place that turns them to
  White's point of view.
- A score made here is cached with `local: true` and the date Lichess was last asked
  (0 = never). After 30 days Lichess is asked again, and its answer replaces it.

## External services

| Host | Used for | Authentication |
| --- | --- | --- |
| `lichess.org` | Cloud Eval, game and study downloads, sign-in | none; the token, only to revoke it |
| `explorer.lichess.org` (`.ovh` as fallback) | GM and Lichess statistics | Lichess token |
| `api.chess.com` | game downloads | none |
| the app's own `/api` and `/auth` | account and sync | session cookie |
| `accounts.google.com`, `oauth2.googleapis.com` | sign-in (the first is visited, the second only by the server) | Google OAuth client |
| `appleid.apple.com` | sign-in (visited by the browser, and by the server for the answer) | a token signed with our Apple key |
| `cdn.jsdelivr.net` | piece images, pinned to one commit | none |

Lichess details that have caused bugs:

- Cloud Eval scores are from White's point of view. Castling is written as king takes rook
  (`e1h1`). A 404 means the position has never been analysed.
- The explorer accepts years as `YYYY` for masters and `YYYY-MM` for Lichess. Rating group
  2200 means 2200–2499.
- Apps don't need to be registered for OAuth. Tokens last a year and can't be renewed: the
  user connects again. Those from OAuth start with `lio_`, and personal ones with `lip_`.
- The API schema is at https://github.com/lichess-org/api.

## Build and deployment

Cloudflare's builds run `npm run check` and `npx wrangler deploy` on each push to the branch
named in `CLAUDE.md`. `wrangler.jsonc` has the domain, the database and the server;
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in Cloudflare's dashboard, and so are
`APPLE_CLIENT_ID` (the Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID` and the secret
`APPLE_PRIVATE_KEY` (the contents of the `.p8` file). In Apple's developer account the Services ID
needs the domain `chessremind.com` and the return URL
`https://chessremind.com/auth/apple/callback`. Database
changes are applied first: `npx wrangler d1 migrations apply chessremind --remote`.

Set in Cloudflare's dashboard, not in this repository: preview builds of other branches are
off (they always failed: they need a `previews` block with a database that isn't the real
one); "Always Use HTTPS"; TLS 1.2 or later; a
rate limit of 30 requests in 10 seconds per IP address to `/api/` and `/auth/` (the free plan
allows one such rule), which answers 429; a DMARC record that rejects mail claiming to come
from this domain, which sends none (change it before sending any); a redirect rule
from `www.chessremind.com` to `chessremind.com`, with a proxied `AAAA 100::` record for `www`;
and Email Routing, which forwards `privacy@chessremind.com`, the privacy page's contact.

`.github/workflows/deploy.yml` runs the tests, with the browser tests, on pushes and pull
requests. On GitHub Pages, where the app used to be, it only publishes `oldsite/`: a notice
with the new address, a button to download the repertoires still in that browser as a backup
file, and a service worker that makes installed copies of the old app show it. That worker
deletes the app's offline files, never what the user stored.

The typeface is Plus Jakarta Sans (`src/fonts/`, Open Font License), served from our own site so that no
other host is contacted. It's only the Latin part, which covers the six languages; other
alphabets use the device's font.

The CSP is added by a small plugin in `vite.config.ts`, only in production builds;
`public/_headers` adds what a `<meta>` tag can't.
