# Roadmap

Known problems, ideas, and lessons from past mistakes. Remove an entry once it's done.

## Known problems

| Problem | Effect | Notes |
| --- | --- | --- |
| Back button inside Read, Games and Practice's line list | Leaves the section instead of going up one level | `useTab` only records tabs. Add the sub-view to the hash. |
| A line extended by a merge between devices | The old shorter line may remain next to the longer one | Harmless; could be cleaned up in `mergeStudy`. |
| Deletions aren't synced as such | Combining brings back a repertoire deleted on only one device | Needs deletion records with a date. |
| PGNs that don't start from the initial position | Rejected with a message | |
| Underpromotion by dragging | Always a queen, except when the repertoire's move is another piece | Needs a piece picker in `Board`. |
| Gist size | With large repertoires each upload sends everything | See "Lighter sync". |
| Cloud Eval coverage | Unusual positions have no score, so "Blunder killer" and "Is this correct?" find less material | See "Engine on the device". |
| 4 moderate `npm audit` warnings | None in the app: they're in `glob`/`minimatch`, used by the service-worker generator while building | Wait for `vite-plugin-pwa` to update. |

## Planned improvements

**Next**

- Back button for sub-views.
- Automated browser tests (Playwright) in CI for: import, practise, read, sync conflict.
- Edit a chapter: delete a line or change a comment without importing again.
- Reminder when there are lines to review.

**Later**

- Engine on the device (Stockfish in WebAssembly) for positions Lichess hasn't analysed.
  Needs a CSP change (`wasm-unsafe-eval`) and about 7 MB downloaded on demand.
- Sign in to Lichess with OAuth (PKCE) instead of pasting a token.
- Lighter sync: caches in a separate gist file, uploaded less often.
- FSRS adjusted to the user's own review history.
- Import directly from a Lichess study link.
- A custom domain, which would also isolate the app's storage (see `SECURITY.md`).

**Decided against** (don't propose again without a new reason)

- A precomputed masters database shipped with the app: incomplete and quickly out of date.
- Syncing the Lichess token: Lichess revokes tokens found on GitHub.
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
| Changing to FSRS restarted every line | Treat scheduling changes as data migrations |
| Custom levels were saved but never shown | Test a feature from the user's side |
| New screens were written only in English | Tests now compare the six languages |
| The Lichess token was uploaded to the gist (earlier, twice) | Tokens live outside anything exported |
