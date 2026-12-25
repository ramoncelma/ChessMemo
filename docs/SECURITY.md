# Security and privacy

Reviewed in December 2026. ChessReMind has no server, so what matters is what is stored in
the browser, what goes to the gist, and what code runs on the page.

## What is worth protecting

1. The GitHub token (`gist` permission): can read, change and delete **all** the user's
   gists, not just ChessReMind's.
2. The user's repertoires and progress.
3. The Lichess token. Created without permissions, it only identifies the account.
4. Usernames and opponents in downloaded games.

## Findings and fixes

| Severity | Finding | Fix |
| --- | --- | --- |
| High | Game links from imported or synced data were used as they came, so a `javascript:` link could run code with access to the tokens | `safeGameUrl` only allows `https` links to Lichess and Chess.com |
| High | No Content Security Policy | Strict policy: only the app's own scripts, and connections only to the listed services |
| High | An upload could overwrite another device's data | Revision check, with a choice to combine |
| Medium | Backups and gist content were saved without checking them | `validate.ts` rebuilds the data field by field |
| Medium | Piece images came from a moving branch on a CDN | Pinned to a commit |
| Medium | The gist is readable by anyone with its link | Optional encryption (AES-256-GCM; key from PBKDF2-SHA-256 with 600,000 rounds) |
| Medium | 17 known vulnerabilities in dependencies (2 critical, 6 high) | Updated. 4 moderate remain, in build tools only |
| Low | The deployment ran with more permissions than needed, and with actions that could change | Least privilege, actions pinned to commits, install scripts disabled, tests before publishing |
| Low | External sites received the referring address | `no-referrer`, and requests without cookies |

## Protections to keep

- Tokens never enter settings, backups, the gist or messages. Tests check it.
- Signing in to Lichess asks for no permissions. It only accepts a reply to a request made on
  this device (`state`), once, and the code is useless without a secret that never goes in an
  address (PKCE). The code is removed from the address at once.
- No `dangerouslySetInnerHTML`, `eval` or third-party scripts.
- The page can't run WebAssembly. Stockfish does, in a worker loaded from its own file, which
  the page's policy doesn't cover: that code could reach the network and IndexedDB, though
  not the tokens in `localStorage`. So its files are pinned by checksum (a test checks it)
  and must be reviewed before updating them. Version 19.0.2 only fetches its own `.wasm`.
- The encryption key can't be extracted from the browser. A readable copy never replaces an
  encrypted one unless the user asks. Turning encryption on creates new gists, for the data
  and for the scores and probabilities, and deletes the old ones with their readable history.
- A new external host is a decision: add it to the CSP, to `ARCHITECTURE.md` and to the
  privacy text in the Help page.

## What remains exposed

| Risk | Why | What the user can do |
| --- | --- | --- |
| Tokens can be read by someone with access to the unlocked device or a malicious browser extension | A web app without a server must keep them in the browser | Sign out on shared computers; set an expiry date; revoke them if in doubt |
| Every GitHub Pages site under `ramoncelma.github.io` shares the same browser storage | Browsers isolate by domain, not by folder | Don't publish untrusted code there; use a custom domain |
| The GitHub token reaches all gists | GitHub has no permission for a single gist | Use a separate GitHub account for sync |
| Without encryption, whoever has the gist's link can read it | That's how "secret" gists work | Turn on encryption |
| The page can be embedded in another site | GitHub Pages can't send the header that prevents it, and it can't go in a `<meta>` tag | None; limited impact |
| A forgotten passphrase makes the cloud copy useless | Nobody else has it | Keep it in a password manager; devices keep their data |
| Lichess, Chess.com, GitHub and jsDelivr see the user's IP address and requests | Necessary for those features | Don't use the feature |

## If a token leaks

1. Revoke it: Lichess → Preferences → API access tokens; GitHub → Settings → Developer
   settings → Personal access tokens.
2. If it was in a gist: Settings → Accounts → Replace the gist, which deletes the history.
3. Create a new one and enter it in ChessReMind.

## Reporting a problem

Use the repository's "Security" tab → "Report a vulnerability" if it's enabled, rather than
a public issue. Never include tokens or a backup file.
