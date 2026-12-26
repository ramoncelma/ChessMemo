# Security and privacy

Reviewed in December 2026, before accounts were added; updated when they were.

## What is worth protecting

1. The users' accounts and data on the server: email address, repertoires, progress and
   games.
2. The session cookie: whoever has it is the user.
3. The server's Google client secret and Apple private key, and the Cloudflare and GitHub accounts that can
   change the site.
4. The Lichess token. Created without permissions, it only identifies the account.

## Findings and fixes

| Severity | Finding | Fix |
| --- | --- | --- |
| High | Game links from imported or synced data were used as they came, so a `javascript:` link could run code with access to the tokens | `safeGameUrl` only allows `https` links to Lichess and Chess.com |
| High | No Content Security Policy | Strict policy: only the app's own scripts, and connections only to the listed services |
| High | An upload could overwrite another device's data | Revision check, with a choice to combine |
| Medium | Backups and gist content were saved without checking them | `validate.ts` rebuilds the data field by field |
| Medium | Piece images came from a moving branch on a CDN | Pinned to a commit |
| Medium | The gist was readable by anyone with its link | Replaced by accounts |
| Medium | 17 known vulnerabilities in dependencies (2 critical, 6 high) | Updated. 4 moderate remain, in build tools only |
| Low | The deployment ran with more permissions than needed, and with actions that could change | Least privilege, actions pinned to commits, install scripts disabled, tests before publishing |
| Low | External sites received the referring address | `no-referrer`, and requests without cookies |

## Protections to keep

- Tokens never enter settings, backups, the account's copy or messages. Tests check it.
- Google sign-in only accepts an answer to a request made by this browser (`state` and
  PKCE, in a cookie), and checks the token's issuer, audience, expiry and verified email.
- Apple's answer comes as a form from its own site, so the cookie of a sign-in in progress is
  `SameSite=None` there. It only holds `state` and a `nonce` that must come back inside
  Apple's answer, for 10 minutes. The secret sent to Apple is signed for each sign-in.
- A Google and an Apple sign-in only share an account if both give the same verified
  `@gmail.com` address, or if the user connected them. Other addresses can pass to another
  person, who would get the account.
- Connecting takes an open session, whose token travels in the cookie of the sign-in in
  progress. An identity is never taken from another account. Disconnecting ends the other sessions.
- The session cookie is `__Host-`, `HttpOnly`, `Secure` and `SameSite=Lax`; the database
  keeps only its SHA-256. Changes are refused from any other `Origin`.
- Every query for data is filtered by the session's user. Answers are `no-store`.
- Deleting the account removes every row of it. "Sign out on all devices" ends every session.
- The server logs errors only, not requests, so no IP addresses are kept.
- Outside the code, in Cloudflare: a limit of requests per IP address, TLS 1.2 or later, and a
  DMARC record against mail that pretends to come from the domain.
- A device's data is never mixed with another account's, and signing out removes it.
- Signing in to Lichess asks for no permissions. It only accepts a reply to a request made on
  this device (`state`), once, and the code is useless without a secret that never goes in an
  address (PKCE). The code is removed from the address at once.
- No `dangerouslySetInnerHTML`, `eval` or third-party scripts.
- The page can't run WebAssembly. Stockfish does, in a worker loaded from its own file, which
  the page's policy doesn't cover: that code could reach the network, IndexedDB and, with the
  session cookie, the account. So its files are pinned by checksum (a test checks it) and
  must be reviewed before updating them. Version 19.0.2 only fetches its own `.wasm`.
- A new external host is a decision: add it to the CSP, to `ARCHITECTURE.md`, to the
  privacy text in the Help page and to `public/privacy.html`.

## What remains exposed

| Risk | Why | What can be done |
| --- | --- | --- |
| Whoever runs the server can read users' data | It isn't encrypted beyond Cloudflare's own encryption at rest | Protect the Cloudflare and GitHub accounts with two-step verification |
| The account and the Lichess token can be used by someone with access to the unlocked device or a malicious browser extension | The browser holds them | Sign out on shared computers; "Sign out on all devices" if one is lost, though it keeps its data |
| Anyone with a Google or Apple account can create one here and fill its 50 MB (10 for each of the two documents, 30 for the parts) | No limit on accounts | Watch the database's size; add a limit if it's abused |
| Someone with many IP addresses could use up the day's 100,000 free requests | The limit is per address | Sync stops until midnight UTC and the app keeps working. Move to the paid plan, or block them in Cloudflare |
| A lost or damaged database | One copy, plus D1's Time Travel | Devices keep their data; backups from Settings → Accounts |
| Cloudflare, Google or Apple, Lichess, Chess.com and jsDelivr see the user's IP address and requests | Necessary for those features | Don't use the feature |

## If something leaks

- A Lichess token: Lichess → Preferences → API access tokens, revoke it and connect again.
- The Google client secret: Google Cloud → Credentials → the OAuth client, create a new one,
  replace `GOOGLE_CLIENT_SECRET` in Cloudflare and delete the old one.
- The Apple key: developer.apple.com → Keys, revoke it, create another, and replace
  `APPLE_PRIVATE_KEY` and `APPLE_KEY_ID` in Cloudflare.
- A session: delete the rows of `sessions` in D1; everyone signs in again.

## Reporting a problem

Use the repository's "Security" tab → "Report a vulnerability" if it's enabled, rather than
a public issue. Never include tokens or a backup file.
