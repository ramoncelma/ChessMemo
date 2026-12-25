import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { lossFor, shuffled } from "../../chessUtil";
import { Board } from "../../components/Board";
import { lookupPair } from "../../engineCache";
import { analyzeGame, loadGames, loadManualGames, type RealGame } from "../../games";
import { useT } from "../../i18n";
import { bestMoves } from "../../localEngine";
import { getSettings } from "../../settings";
import type { GameProps } from "../Games";
import { GameFrame } from "./GameFrame";

interface Puzzle {
  id: string;
  fen: string; // after the blunder, user to move
  blunder: string;
  move: number;
  opponent: string;
  best: { from: string; to: string; san: string };
  good: string[]; // from+to of every move about as strong
}

const MIN_BLUNDER_CP = 100;
const MAX_LOOKUPS = 60; // new positions per search, to stay polite with Lichess
const LAST_PLY = 40; // ChessReMind is about the opening

// Opponents' blunders in the user's own games with this repertoire. Positions
// are scored as the search goes, so it fills the cache by itself.
export default function BlunderKiller({ study, onExit }: GameProps) {
  const t = useT();
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [state, setState] = useState<"searching" | "asking" | "wrong" | "done" | "none" | "nogames">("searching");
  const [exhausted, setExhausted] = useState(false);
  const [checked, setChecked] = useState(0);
  const [score, setScore] = useState({ right: 0, wrong: 0 });
  const [solved, setSolved] = useState(false);
  const run = useRef(0);
  // Games gone through to the end, and positions already examined ("game:ply").
  const seen = useRef(new Set<string>());

  const search = useCallback(async () => {
    const id = ++run.current;
    const live = () => run.current === id;
    setPuzzle(null);
    setSolved(false);
    setChecked(0);
    setState("searching");
    const all: RealGame[] = [...(await loadGames()), ...(await loadManualGames())];
    const games = all.filter((g) => analyzeGame(study, g).kind !== "off");
    if (!live()) return;
    if (games.length === 0) return setState("nogames");

    const side = study.orientation === "white" ? "w" : "b";
    const theirs = side === "w" ? 1 : 0;
    let lookups = 0;
    for (const game of shuffled(games).filter((g) => !seen.current.has(g.id))) {
      const chess = new Chess();
      let offBook = false; // Lichess won't know the rest of this game either
      for (let ply = 0; ply < Math.min(LAST_PLY, game.moves.length); ply++) {
        const before = chess.fen();
        let san: string;
        try {
          san = chess.move(game.moves[ply]).san;
        } catch {
          break;
        }
        const key = `${game.id}:${ply}`;
        if (ply % 2 !== theirs || ply < 4 || seen.current.has(key)) continue;
        if (++lookups > MAX_LOOKUPS) return setState("none");
        setChecked(lookups);
        const pair = await lookupPair(before, chess.fen(), { skipLichess: offBook });
        if (!live()) return;
        if (!pair) break; // no way to score the rest
        offBook ||= pair.some((e) => e.local);
        seen.current.add(key);
        const loss = lossFor(side === "w" ? "b" : "w", ...pair);
        if (loss === null || loss < MIN_BLUNDER_CP) continue;
        const out = await bestMoves(chess.fen(), 5, { ms: 2000, skipLichess: offBook });
        if (!live()) return;
        const lines = out.status === "ok" ? out.result.lines.filter((l) => l.firstUci) : [];
        if (lines.length === 0) continue;
        const best = lines[0];
        setPuzzle({
          id: key,
          fen: chess.fen(),
          blunder: san,
          move: Math.floor(ply / 2) + 1,
          opponent: game.opponent,
          best: {
            from: best.firstUci!.slice(0, 2),
            to: best.firstUci!.slice(2, 4),
            san: best.pv[0],
          },
          good: lines
            .filter((l) => (lossFor(side, best, l) ?? 1e9) <= getSettings().forgiveCpTolerance)
            .map((l) => l.firstUci!.slice(0, 4)),
        });
        return setState("asking");
      }
      seen.current.add(game.id);
    }
    setExhausted(true);
    setState("none");
  }, [study]);

  useEffect(() => {
    void search();
    return () => {
      run.current++;
    };
  }, [search]);

  function onMove(from: string, to: string): boolean {
    if (!puzzle) return false;
    const legal = new Chess(puzzle.fen)
      .moves({ verbose: true })
      .some((m) => m.from === from && m.to === to);
    if (!legal) return false;
    const ok = puzzle.good.includes(from + to);
    setScore((s) => (ok ? { ...s, right: s.right + 1 } : { ...s, wrong: s.wrong + 1 }));
    setSolved(ok);
    setState(ok ? "done" : "wrong");
    return false;
  }

  return (
    <GameFrame title={t("games.blunder")} {...score} onExit={onExit}>
      {state === "searching" && (
        <div className="center-text">
          <p className="muted" role="status">
            {t("games.searching", { n: checked })}
          </p>
          <progress max={MAX_LOOKUPS} value={checked} />
        </div>
      )}
      {state === "nogames" && <p className="muted">{t("games.noGames")}</p>}
      {state === "none" && (
        <div className="wrong-block">
          <p className="muted center-text">{t("games.noBlunders")}</p>
          {!exhausted && (
            <button className="primary" onClick={() => void search()}>
              {t("games.searchMore")}
            </button>
          )}
        </div>
      )}
      {puzzle && state !== "searching" && state !== "none" && (
        <>
          <p className="center-text">
            {t("games.blunderIntro", {
              opponent: puzzle.opponent,
              move: `${puzzle.move}${study.orientation === "white" ? "…" : "."} ${puzzle.blunder}`,
            })}
          </p>
          <Board
            fen={puzzle.fen}
            orientation={study.orientation}
            onMove={state === "done" ? undefined : onMove}
            arrows={
              state === "done"
                ? [[puzzle.best.from, puzzle.best.to, "rgba(46, 130, 60, 0.85)"]]
                : []
            }
          />
          <div className="drill-status" aria-live="polite">
            {state === "asking" && <span className="turn-pill">{t("games.punish")}</span>}
            {state === "wrong" && (
              <div className="wrong-block">
                <span className="result wrong">✕ {t("games.tryAgain")}</span>
                <button onClick={() => setState("done")}>{t("drill.showAnswer")}</button>
              </div>
            )}
            {state === "done" && (
              <div className="wrong-block">
                <span className={`result ${solved ? "correct" : "wrong"}`}>
                  {solved ? "✓ " : ""}
                  {t("games.best", { san: puzzle.best.san })}
                </span>
                <button className="primary big" autoFocus onClick={() => void search()}>
                  {t("common.next")}
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </GameFrame>
  );
}
