import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { normSan, numberedMoves, positionKey, shuffled } from "../../chessUtil";
import { Board } from "../../components/Board";
import { moveLoss } from "../../engineCache";
import { useT } from "../../i18n";
import { getSettings } from "../../settings";
import { peekExplorer, ensureCacheLoaded } from "../../weights";
import type { GameProps } from "../Games";
import { eligibleLines, GameFrame, startPly } from "./GameFrame";

interface Round {
  fen: string;
  before: string[];
  from: string;
  to: string;
  san: string;
  inRepertoire: boolean;
}

// Is the move on the board part of the repertoire? Half of the rounds show a
// move that isn't, and that Stockfish puts at least 3× the engine tolerance
// behind the prepared one, so "no" is never a matter of taste.
export default function IsThisCorrect(props: GameProps) {
  const { study, startMove, onExit } = props;
  const t = useT();
  const side = study.orientation === "white" ? "w" : "b";
  const [pool] = useState(() => eligibleLines(props));
  const [round, setRound] = useState<Round | null>(null);
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [score, setScore] = useState({ right: 0, wrong: 0 });
  const run = useRef(0);

  const deal = useCallback(async () => {
    const id = ++run.current;
    setRound(null);
    setAnswer(null);
    await Promise.all([ensureCacheLoaded("gm"), ensureCacheLoaded("lichess")]);
    const wantWrong = Math.random() < 0.5;
    for (const line of shuffled(pool).slice(0, wantWrong ? 4 : 1)) {
      const own: number[] = [];
      for (let i = startPly(line, startMove, side); i < line.moves.length; i += 2)
        own.push(i);
      const ply = own[Math.floor(Math.random() * own.length)];
      const move = line.moves[ply];
      const base = {
        fen: move.fenBefore,
        before: line.moves.slice(0, ply).map((m) => m.san),
      };
      if (!wantWrong) {
        if (run.current === id) setRound({ ...base, ...move, inRepertoire: true, fen: base.fen });
        return;
      }
      const key = positionKey(move.fenBefore);
      const known = new Set(
        study.lines.flatMap((l) =>
          l.moves.filter((m) => positionKey(m.fenBefore) === key).map((m) => normSan(m.san)),
        ),
      );
      const popular = (["gm", "lichess"] as const).flatMap((s) =>
        Object.keys(peekExplorer(s, move.fenBefore)?.counts ?? {}),
      );
      const legal = new Chess(move.fenBefore).moves({ verbose: true });
      const others = legal.filter((m) => !known.has(normSan(m.san)));
      // Moves people really play make better traps than random ones.
      const ranked = [
        ...shuffled(others.filter((m) => popular.includes(normSan(m.san)))),
        ...shuffled(others.filter((m) => !popular.includes(normSan(m.san)))),
      ];
      for (const m of ranked.slice(0, 4)) {
        const loss = await moveLoss(move.fenBefore, move.san, m.san);
        if (run.current !== id) return;
        if (loss !== null && loss >= 3 * getSettings().forgiveCpTolerance) {
          setRound({ ...base, from: m.from, to: m.to, san: m.san, inRepertoire: false });
          return;
        }
      }
    }
    // No verifiable wrong move found (engine data missing): ask a right one.
    const line = pool[Math.floor(Math.random() * pool.length)];
    const ply = startPly(line, startMove, side);
    const move = line.moves[ply];
    if (run.current === id)
      setRound({
        fen: move.fenBefore,
        before: line.moves.slice(0, ply).map((m) => m.san),
        from: move.from,
        to: move.to,
        san: move.san,
        inRepertoire: true,
      });
  }, [pool, side, startMove, study]);

  useEffect(() => {
    if (pool.length > 0) void deal();
    return () => {
      run.current++;
    };
  }, [deal, pool]);

  function reply(yes: boolean) {
    if (!round) return;
    const ok = yes === round.inRepertoire;
    setAnswer(ok);
    setScore((s) => (ok ? { ...s, right: s.right + 1 } : { ...s, wrong: s.wrong + 1 }));
  }

  return (
    <GameFrame title={t("games.correct")} {...score} onExit={onExit}>
      {pool.length === 0 ? (
        <p className="muted">{t("games.noLines")}</p>
      ) : !round ? (
        <p className="muted center-text" role="status">
          {t("games.preparing")}
        </p>
      ) : (
        <>
          <p className="line-context">{numberedMoves(round.before)}</p>
          <Board
            fen={round.fen}
            orientation={study.orientation}
            arrows={[[round.from, round.to, "rgba(60, 120, 230, 0.85)"]]}
          />
          <div className="drill-status" aria-live="polite">
            <div className="wrong-block">
              {answer === null ? (
                <>
                  <span className="result">{t("games.isIn", { san: round.san })}</span>
                  <div className="row wrong-actions">
                    <button className="yes" onClick={() => reply(true)}>
                      {t("common.yes")}
                    </button>
                    <button className="no" onClick={() => reply(false)}>
                      {t("common.no")}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className={`result ${answer ? "correct" : "wrong"}`}>
                    {answer ? "✓" : "✕"}{" "}
                    {t(round.inRepertoire ? "games.wasIn" : "games.wasOut", {
                      san: round.san,
                    })}
                  </span>
                  <button className="primary big" autoFocus onClick={() => void deal()}>
                    {t("common.next")}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </GameFrame>
  );
}
