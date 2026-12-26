# Roadmap

Known problems, ideas, and lessons from past mistakes. Remove an entry once it's done.

## Known problems

| Problem | Effect | Notes |
| --- | --- | --- |
| Combining for the first time | Something deleted on one device can come back when a device is linked, or after restoring a backup | There's no common copy to compare with, so everything is kept on purpose. |
| Google and Apple used before connecting them | Someone gets two accounts, and has to delete one to connect them | Joining two accounts would have to combine their data. |
| Reminder notifications | Only in installed Chrome or Edge apps, at a time the browser picks | Better ones would need the server to send push messages. The calendar event covers the rest. |
| Rewriting a PGN | Adding to or editing a chapter drops `!`, `?` and drawn arrows from its PGN | The app doesn't show them. `treeToPgn` would have to keep them. |
| PGNs that don't start from the initial position | Rejected with a message | |
| Underpromotion by dragging | Always a queen, except when the repertoire's move is another piece | Needs a piece picker in `Board`. |
| Two sources of scores | Next to each other, a score from Lichess (depth 30 or more) and one made on the device (about 18) can differ by a few tenths of a pawn | Decisions compare scores from the same source (`lookupPair`); lists don't. |
| Checkmate on the board | Shows "analyse ↗" instead of a score | A `Score` can't say who has been mated. |
| 4 moderate `npm audit` warnings | None in the app: they're in `glob`/`minimatch`, used by the service-worker generator while building | Wait for `vite-plugin-pwa` to update. |

## To check by hand

What the automatic tests can't cover: they run in Chromium, with stand-ins for Lichess and
Google. Only the owner can do these. Remove each one once the owner confirms it works, and
don't describe it as verified until then. Before starting: download a backup, open the app
on every device and close old tabs.

| Check | How | What should happen |
| --- | --- | --- |
| Signing in with Google | Press the button on chessremind.com, also from the installed app on iPhone | Back in the app, with your address in Settings → Accounts |
| Signing in with Apple | Once its keys are in Cloudflare (`ARCHITECTURE.md`): press the button on an iPhone, in Safari and from the installed app, and on a computer | Back in the app, with your address in Settings → Accounts |
| Connecting Apple to a Google account | Settings → Accounts → Connect Apple; then sign out and in with Apple | The same repertoires |
| Sync between devices | Change something on one device and delete a line on another | Both end up the same |
| Connecting to Lichess | Press the button and accept on Lichess's page | Probabilities appear |
| Updating from a Lichess study | Import one of your own, change it on Lichess, then Repertoire → Manage → Update from Lichess | It shows the changes, and progress is kept |
| iPhone, Safari and the installed app | Practise, go back, open a position Lichess hasn't analysed | Everything responds, and Stockfish gives a score |
| Opening a PGN file on iPhone | Repertoire → Import → Open file, and pick a `.pgn` | The file isn't grey, and its text appears |
| Two tabs in Edge and Safari | Practise in one | The other updates by itself |
| Reminder | Add the event to the calendar | The calendar notifies |

Also waiting: pull request 1 (Dependabot, TypeScript 7) hasn't been reviewed. Don't merge it
before running `npm run check` and the browser tests on it.

## Planned improvements

**Later**

- Fit all of FSRS's parameters to the user, instead of one correction (`adapt.ts`). The review
  log has what it takes since December 2026, but it needs 1,000 reviews or more.

**Decided against** (don't propose again without a new reason)

- A precomputed masters database shipped with the app: incomplete and quickly out of date.
- Syncing the Lichess token (owner decision: each device connects once).
- Scheduling by position or by move.

## Upgrading ts-fsrs

It stays on 4.x. Versions 5 and 6 change the default parameters and the stored card, so
upgrading would move everyone's review dates. To do it: migrate stored cards, compare
dates before and after with a real backup, and tell the owner what changes.

## Lessons from past mistakes

Found in the December 2026 audit unless noted. Each has a test where possible.

| Mistake | Lesson |
| --- | --- |
| Engine scores were assumed to be from the side to move, so everything was inverted for Black | Read the API's schema before using a value |
| Closing the tab wrote caches that hadn't loaded, erasing the stored ones; the missing Lichess data was then blamed on something else | Find the cause before explaining it; never write state that hasn't been loaded |
| Network errors were stored as "not analysed" or 0 % | Keep "failed", "nothing there" and "zero" apart |
| Uploads overwrote what another device had saved | Check the revision before writing |
| Linking a device threw away its local data | Combine; don't replace |
| The review log kept only the date and whether it was right, so years of reviews couldn't teach anything about the user | Record what happened in full: it can't be worked out later |
| Changing to FSRS restarted every line | Treat scheduling changes as data migrations |
| Custom levels were saved but never shown | Test a feature from the user's side |
| New screens were written only in English | Tests now compare the six languages |
| After combining two devices, a failed upload left the app running with its old data, which could then overwrite the combined copy | After replacing stored data, reload before doing anything else |
| A restored backup wasn't marked as a change, so the next sync could undo it | Every way of changing data must say whether it has to be uploaded |
| A notice shown while the app was starting never appeared | A component that subscribes in an effect must also read what it missed |
| In the moment between replacing the stored data and reloading, background work could save the old repertoires over the new ones, and the next sync took what was missing for deleted. The app also said "Up to date" too early, so a change made then was lost | After replacing stored data, block saving from memory (`replaceData`) and don't report success until the reload. Both were found by investigating a test that failed only under load |
| Chapters were compared by coverage, which is lower the longer their lines, and an aside of one move ("1. g3") gave its chapter 100 %. Later, two repertoires that answer everything showed 42 % and 21 % | Before showing figures side by side, check that they measure the same thing, with a real repertoire |
| Each open tab saved its whole copy of the repertoires, settings and games, undoing what another tab had done | Save changes, not copies, on top of what is stored. And check that a test fails without the fix: one here didn't |
| The Lichess token was uploaded to the gist (earlier, twice) | Tokens live outside anything exported |
