# ChessReMind

Memorise your chess openings with spaced repetition. ChessReMind is an installable
web app that runs entirely in the browser: no account, no server.

**Use it:** https://ramoncelma.github.io/ChessReMind/

- Import a PGN or a whole Lichess study, and update it when the study changes, or build
  lines on a board.
- Practise complete lines, scheduled by fixed levels you can edit or by FSRS
  (the algorithm Anki uses).
- See how often each line is played by masters and by Lichess players, and what
  Stockfish thinks of it, from Lichess or worked out on your device.
- Explore positions, find gaps in your repertoire, and check your real Lichess and
  Chess.com games against it.
- Optionally sync devices through a secret GitHub gist, with end-to-end encryption
  if you want it.
- English, Spanish, Catalan, Portuguese, French and German.

## Develop

Needs Node 22.12 or later.

```bash
npm install
npm run dev      # development server
npm run check    # type-check, tests and production build
npm run e2e      # browser tests, on the last build
```

Pushing to `claude/chess-spaced-repetition-app-bH1jZ` deploys to production.

## Credits

Includes [Stockfish.js](public/engine/README.md), under the GNU GPL v3.

## Documentation

| File | What's in it |
| --- | --- |
| [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) | What the app must do, and the decisions behind it |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the code is organised, data formats and external APIs |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Known problems, planned improvements, and mistakes not to repeat |
| [docs/SECURITY.md](docs/SECURITY.md) | Threats, protections and what remains exposed |
| [CLAUDE.md](CLAUDE.md) | Instructions for AI agents working on this repository |
