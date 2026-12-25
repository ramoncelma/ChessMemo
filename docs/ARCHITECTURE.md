# Architecture

React 19, TypeScript and Vite. No router, state library or backend.

```
pages/ + components/        screens and shared pieces of interface
        │
useStudies   settings   sync        state the screens use
        │        │        │
srs  weights  engine  games  pgn    logic, without React
        │
storage  persistentCache  validate  backup  crypto
```

## Modules

| Area | Files | Notes |
| --- | --- | --- |
| Shell | `App.tsx`, `route.ts` | The screen is in the URL hash, e.g. `#read/<study>/<chapter>/<line>`. `go` opens a screen, `swap` changes it without a history step, `up` is the app's own Back. Pages load on demand. |
| Repertoires | `pgnTree.ts`, `pgn.ts`, `chapterEdit.ts`, `addToRepertoire.ts`, `useStudies.ts`, `studyStore.ts` | PGN → tree → lines. `useStudies` owns every change. `replaceTree` rewrites a chapter and keeps the progress of the lines that remain. |
| Scheduling | `srs.ts`, `adapt.ts`, `clock.ts`, `stats.ts` | Fixed levels or FSRS. `clock.ts` freezes time during vacations. |
| Probabilities | `weights.ts`, `coverage.ts` | Explorer client, line probability, coverage. |
| Engine | `engine.ts`, `localEngine.ts`, `engineCache.ts` | Lichess Cloud Eval first, then Stockfish on the device. `lookupEval` gives a position's score, `lookupPair` two that can be compared, `moveLoss` compares two moves. |
| Background work | `studyJobs.ts`, `requestQueue.ts` | Fills in probabilities and scores. What the user is looking at goes first. |
| Lichess sign-in | `lichessAuth.ts` | OAuth with PKCE. Lichess comes back to the app's address with `?code=…`, which `App.tsx` handles before drawing the first screen. |
| Lichess studies | `lichessStudy.ts`, `studyUpdate.ts` | Reading a study from its link, and updating the repertoire made from it with the same three-way merge as sync (`mergePgn`). The common copy is the chapter's own PGN while it's unedited (its headers say where it came from), and `Chapter.origin` after that: always read it with `originOf`, and rewrite a PGN through `linkedTo`. |
| Real games | `games.ts` | Fetching and comparing with repertoires. |
| Data | `storage.ts`, `persistentCache.ts`, `validate.ts`, `backup.ts` | Loading, checking, exporting, merging. |
| Sync | `sync.ts`, `syncStats.ts`, `gist.ts`, `compact.ts`, `merge.ts`, `crypto.ts`, `dirty.ts` | Gist, conflicts, encryption. |
| Reminders | `reminder.ts`, `public/reminder-sw.js` | The second file is loaded by the service worker. It reads IndexedDB directly, so it depends on the keys and shape of `chessmemo.studies`. |
| Text | `i18n/` | One file per language; all but English load on demand. |

## How key things work

**Probability of a line.** The product, over the opponent's moves, of games with that move
divided by games in that position. The user's own moves count as certain. A missing
position makes the result unknown (`undefined`); a move nobody played makes it 0.

**Adapting FSRS.** Each entry in the review log has the days since the line's previous review
and how long FSRS thought it would last (its stability). `adapt.ts` finds the single factor on
that stability that best explains what was remembered, pulled towards 1 while there are few
reviews, and `srs.ts` multiplies the waits by it. The stored stability isn't touched, so the
estimate doesn't feed on itself and can be turned off at any time. `test/adapt.test.ts` checks
it with simulated learners.

**Coverage.** Walks a repertoire's lines as a tree. Opponent replies add up; alternatives
of our own don't, and the best covered one counts.

**Sync.** The profile stores the gist revision it last saw. Before uploading, the app
compares it with the current one:

| Local changes | Gist changed | Result |
| --- | --- | --- |
| no | no | nothing |
| yes | no | upload |
| no | yes | download at start-up, or offer it if the app is already open |
| yes | yes | conflict: the user combines, or picks a side |

Combining (`merge.ts`) compares both sides with the copy they last had in common, kept in
`chessmemo.syncBase` with its gist revision. What is in that copy and missing on one side
was deleted there; what differs from it was changed there. This works move by move on the
PGN trees, and the lines are then derived again. If the revision isn't the one the profile
last saw, the copy is ignored and everything from both sides is kept. For each line, the
progress practised last wins.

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

The check and the upload are two requests, so two devices uploading within the same second
can still collide; the gist's history keeps both versions.

What's uploaded isn't a backup file but a smaller form of it (`v: 3`; backup files are
`v: 1`, and `readBackup` takes them all). Lines keep only their moves' names, and `compact.ts`
works the positions out again; a line that wouldn't come back the same is kept in full.
Versions of the app that don't know a format must refuse it, not drop what they can't
read: raise `v` whenever an earlier version would misread the change.

Scores and probabilities go compressed in a second gist, "ChessMemo statistics: name"
(`syncStats.ts`): they are most of the data and rarely change, and GitHub answers each
upload with the contents of all the gist's files, so a second file in the same gist would
be downloaded every time. The profile's gist says which gist it is and a signature of what
it holds. It's uploaded when that changes, at most every 15 minutes unless the user presses
"Upload now", and read in the background, without delaying the start. If it fails or
disappears, the user's data still syncs and the next upload makes it again.

**Updates.** The service worker waits. The app shows a notice, and reloads when the user
accepts or on the next start.

## Stored data

The app was called ChessMemo until December 2026. The names below, the gist file names and
descriptions, and the calendar event's id keep the old name on purpose: browsers, other
devices (which may still run an older version) and calendars find existing data by them.

IndexedDB (`idb-keyval`):

| Key | Content | In backups and gist |
| --- | --- | --- |
| `chessmemo.studies` | `Study[]` (see `types.ts`) | yes |
| `chessmemo.reviewlog` | each review: date, grade, line, days since the previous one and expected duration (the last four, since December 2026) | yes |
| `chessmemo.lichessGames`, `chessmemo.manualGames` | games | yes |
| `chessmemo.mastersCache.v3`, `chessmemo.lichessCache.v2` | explorer results, keyed `filters::position` | current filters only |
| `chessmemo.evalCache.v2` | engine scores | yes |
| `chessmemo.reminder` | text for the reminder notification | no |
| `chessmemo.studiesRev` | revision of the stored repertoires | no |
| `chessmemo.syncBase` | copy last in common with the cloud, readable even if the gist is encrypted | **no** |
| `chessmemo.syncStats` | which gist holds the scores and probabilities, and what it had | only the gist and signature |
| `chessmemo.syncKey` | encryption key, not extractable | **no** |

localStorage:

| Key | Content | In backups and gist |
| --- | --- | --- |
| `chessmemo.settings` | settings | yes |
| `chessmemo.lichessToken` | Lichess token | **no** |
| `chessmemo.lichessLogin` | sign-in in progress: one use, 30 minutes | **no** |
| `chessmemo.profile` | profile name, GitHub token, gist id and revision | **no** |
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
| `api.github.com`, `gist.githubusercontent.com` | sync | GitHub token, `gist` permission |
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

`.github/workflows/deploy.yml` installs, tests, builds, runs the browser
tests on that build and publishes it to GitHub Pages. Pull requests are only tested. The
CSP is added by a small plugin in `vite.config.ts`, only in production builds.
