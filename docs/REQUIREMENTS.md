# Requirements

What ChessReMind must do. "Owner decision" marks choices the owner made explicitly:
don't change them without asking.

## Purpose and users

The app is called ChessReMind, with that capitalisation (owner decision; it was ChessMemo,
a name already in use elsewhere).

A chess player keeps their opening repertoires here and practises them until they can
play them from memory. The owner uses it on phone and desktop. Others can use it from the
same address, each with their own account.

It lives at chessremind.com (owner decision). For now it's a web app only, installable from
the browser; no apps in the stores. Costs must grow in steps with use, starting free.

## Functional requirements

### Repertoires

- R1. A repertoire has a name, a side, one or more chapters and the game types it
  applies to.
- R2. Import from pasted PGN or a file, with variations and comments. A file with several
  games (a Lichess study) becomes one chapter per game. Unreadable PGN is reported,
  naming the move, and nothing is saved.
- R7. Import a public or unlisted Lichess study by pasting its link, choosing chapters. Those
  that can't be used (another starting position, variants, no moves) are set apart, never a
  reason to refuse the rest. The name and side come from the study.
- R8. Update a repertoire from the Lichess study it came from, when asked to. The user sees
  what has changed and chooses the chapters. Progress and the user's own changes are kept; a
  line that is now longer keeps its progress but is due at once. What was removed there is
  removed here, unless the user had changed it. Chapters gone from the study stay.
- R3. Add to an existing chapter by merging: shared moves aren't repeated and existing
  progress is kept.
- R4. Build lines by playing them on a board.
- R5. Rename and delete repertoires and chapters. Pause and resume lines. Pause all lines
  rarer than a chosen limit.
- R6. Edit a chapter while reading it: add or change a move's note, delete a line, or delete
  a move and what follows. Other lines keep their progress; a line cut short takes that of
  the weakest line it was part of. A chapter keeps at least one line.

### Practice

- P1. The unit is the complete line. The user plays their own side; the opponent's
  moves play themselves.
- P2. A wrong move, a hint, or more than 30 seconds is a miss.
- P3. After each line the user grades it Again, Hard, Good or Easy. The app suggests one.
- P4. Another move from the same chapter's repertoire is accepted, and practice continues
  along that line.
- P5. Missed lines return at the end of the session until played cleanly, without
  changing the schedule again.
- P6. Practising a line before it's due doesn't move its date when it goes well.
- P7. Optional: accept moves Stockfish rates as equal; replay from the start after a miss;
  ignore misses beyond a chosen depth.
- P8. A mistake can be marked as a slip. That removes only that mistake.
- P9. Position practice: single positions in random order. Doesn't affect the schedule
  unless the user turns that on.
- P12. Lines can be ordered from most to least likely, by GM or Lichess, in the lists and in
  practice (owner decision). Otherwise lists go by moves, and practice by due date.
- P13. After a line comes the next one. Started from a line of a chapter, it goes on through
  that chapter in the order of the list (the due lines, if that one was due); any other
  session goes in the order of P12, from one chapter to another. Closing a session goes back to where it was started
  (owner decision).
- P14. Optional daily packet (owner decision; off by default): so many lines a day, first the
  reviews and then new ones: the most likely of all, or packets by chapter (its most likely
  lines, those alike one after another, starting with the chapter of the most likely line). Each line once a day. The dashboard, the
  calendar, the reminder and each repertoire count only the packet. "Another packet" goes on.
  Dates don't change.
- P15. A chapter shows how many lines are up to date (reviewed and not due), not how many are
  retained: the coloured bar already shows how well they're known (owner decision).
- P10. Vacation mode: nothing new comes due, and there's no backlog on return.
- P11. Optional reminders: a notification with the number of lines due (installed Chromium
  apps only), or a daily event for the user's calendar.

### Scheduling (Settings → Method)

- S1. Fixed levels: a clean review moves up one level, Easy two; Hard repeats the level at
  half its wait; a miss goes back to level 1. Default waits: 8 hours, 2 days, 5 days,
  2 weeks, 1, 2, 3 and 6 months. Names and waits are editable, and levels can be added or
  removed (owner decision).
- S2. FSRS ("Anki"). Changing method must keep each line's progress.
- S3. FSRS's waits adapt to how long the user really remembers, after 100 reviews. The screen
  says what it's based on, and it can be turned off. It never moves dates already set.

### Statistics

- E1. For each line: how often opponents play it, from master games (GM) and from Lichess
  players, with the calculation shown on request; results (White / draw / Black); and the
  Stockfish score at the end.
- E2. Filters: years for both sources; speeds and rating bands for Lichess. Lichess years
  start in 2010 and GM years in 1952. Defaults: blitz, rapid and classical, all ratings
  (owner decision).
- E3. Both sources need the user's own Lichess token. Without it, no probabilities are
  shown (owner decision: "all or nothing", no precomputed databases).
- E4. Coverage of a repertoire: the share of games it follows to the end of its lines.
  Lines rarer than 1 game in 10,000 add nothing, and what follows isn't looked up, to load
  sooner (owner decision).
  Shown for the repertoire and for each chapter, from both databases (owner decision), as a
  part of the games that go to it.
- E4b. Percentages must be comparable and add up (owner decision): the main figure of a
  repertoire or chapter is the share of games that go to it, however long its lines are. Each
  game counts once, so the repertoires with a colour add up to 100 % if together they answer
  every first move. A line without opponent's moves has none.
- E5. Scores appear when choosing lines and when reading, not during practice, where they
  would give the answer away (owner decision).
- E6. If Lichess hasn't analysed a position, Stockfish works it out on the device, also
  without a connection. It can be turned off, and nothing is downloaded until it's needed.

### Reading and Explorer

- X0. A repertoire with several chapters opens on all of them, in Practice and in Read: with
  a board each, in the position the chapter is about (the default), or ranked by probability
  with bars. Not only as a dropdown, which stays inside a chapter to jump to another. It must
  not look like Chessable: no cards with a progress bar, no progress rings (owner decision).
- X0b. A discreet "!" marks the chapters with the most weight in a repertoire and the lines
  with the most weight in a chapter, without any word like "priority" (owner decision).
- X1. Read a chapter as a tree or line by line. Each move shows its frequency, results and
  score. Lines are listed as in Practice.
- X2. Explorer: a free board with at most 10 moves. Columns: in repertoire, move, number
  of lines through it, Stockfish, GM, Lichess. Repertoire moves come first
  (owner decision).
- X3. Open the Explorer from a repertoire, a chapter or a position while reading.
- X4. "Replies you're missing", linked from each repertoire and the Explorer: replies without
  an answer in any repertoire of that colour, by GM or Lichess, ordered by how often the user
  would really meet them. It says when one is a clear mistake (authors leave those out) or
  when a move of ours goes back to a known position.

### Games (never affect progress; owner decision)

- G1. Guess the move: one move at a time, without showing the rest of the line. Then
  another line, continue, or exit.
- G2. Is this correct?: yes or no. False moves must be at least **three times the engine
  tolerance** worse than the repertoire's. This is our reading of an ambiguous request;
  confirm with the owner if it matters.
- G3. Blunder killer: find the best answer to blunders (100 centipawns or more) by
  opponents in the user's own games with that repertoire.

### Real games

- J1. Fetch games from Lichess and Chess.com, or add them by hand. If one site fails, the
  other still works. Without a start date, the last 12 months.
- J2. Leaving the repertoire from move 3 on is a deviation; earlier it is a different
  opening (owner decision).
- J3. "Fix mistakes" goes back to each position without revealing what was played, and
  allows retries (owner decision).

### Data and sync

- D1. Everything is stored in the browser and works offline, except lookups and sync.
- D1b. Without an account the app only shows two small example repertoires, the Italian with
  White and the Caro-Kann with Black (owner decision; until December 2026 no account was
  needed). They can be read, practised and explored, but nothing is saved, and adding
  repertoires and real games asks to sign in. Repertoires already on a device from before
  aren't shown or lost: a notice offers a backup, and signing in adds them to the account.
- D1c. A guide goes through each part of the menu. It opens by itself the first time, and
  again from the question mark in the menu (owner decision).
- D2. Signing in with Google or Apple (owner decision: these two and no others) keeps the user's data on the
  app's server, like any website with accounts, including stored probabilities and scores so
  other devices don't look them up again (owner decision; it replaces sync through gists).
  Someone signed in with one can connect the other in Settings → Accounts, whatever its
  address, and then either opens the same account (owner decision). They can disconnect one.
- D3. Sync must never overwrite another device's changes silently.
- D4. The Lichess token stays on each device and is never synced (owner decision). The user
  gets it by approving ChessReMind on Lichess, without any permissions, or pastes one.
- D5. The user can delete their account and everything in it from the app. A public privacy
  page says what is stored.
- D6. Export and restore a file with all data, without tokens.
- D7. Deletions reach the other devices. When both sides changed, deleting wins over having
  practised, but not over adding moves or notes to what was deleted.

## Quality requirements

- Six languages, complete: English, Spanish, Catalan, Portuguese (Portugal), French,
  German.
- A polished, modern look, not plain white or black (owner decision): in the light theme a soft
  background of blue and pink, pastel tiles and panels with some depth; the dark one is
  charcoal with touches of the same colours. Strong blue is kept for what can be pressed.
  No flame for the streak.
- Usable from 340 px wide, with touch, mouse and keyboard; zoom allowed; light and dark.
- Contact only the hosts listed in `docs/ARCHITECTURE.md`. No analytics.
- Respect Lichess's limits: one request at a time, wait a minute after a 429, and then ask
  less often.
- The browser's Back button goes up one level at a time, as the app's own does.
- An update never interrupts a practice session: the app offers it and the user chooses.
