import { useEffect, useMemo, useRef, useState } from "react";
import { numberedMoves, positionKey } from "../../chessUtil";
import { Board } from "../../components/Board";
import { useT } from "../../i18n";
import { getSettings } from "../../settings";
import type { Line } from "../../types";
import type { GameProps } from "../Games";
import { eligibleLines, GameFrame, startPly } from "./GameFrame";

type Phase = "asking" | "wrong" | "shown" | "right" | "reply" | "over";

// One move from a random line. After a right answer: another line, go on with
// this one, or leave. The rest of the line is never shown beforehand.
export default function GuessTheMove(props: GameProps) {
  const { study, startMove, onExit } = props;
  const t = useT();
  const side = study.orientation === "white" ? "w" : "b";
  const [pool] = useState(() => eligibleLines(props));
  const pick = (not?: Line): Line | undefined => {
    const rest = pool.length > 1 ? pool.filter((l) => l !== not) : pool;
    return rest[Math.floor(Math.random() * rest.length)];
  };
  const [line, setLine] = useState(() => pick());
  const [ply, setPly] = useState(() => (line ? startPly(line, startMove, side) : 0));
  const [phase, setPhase] = useState<Phase>("asking");
  const [score, setScore] = useState({ right: 0, wrong: 0 });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Any move the repertoire plays in this position is a right answer.
  const answers = useMemo(() => {
    const move = line?.moves[ply];
    if (!move) return [];
    const key = positionKey(move.fenBefore);
    return study.lines.flatMap((l) =>
      l.moves.filter((m) => m.color === side && positionKey(m.fenBefore) === key),
    );
  }, [study, line, ply, side]);

  if (!line)
    return (
      <GameFrame title={t("games.guess")} {...score} onExit={onExit}>
        <p className="muted">{t("games.noLines")}</p>
      </GameFrame>
    );

  const move = line.moves[ply];

  function another() {
    const next = pick(line)!;
    setLine(next);
    setPly(startPly(next, startMove, side));
    setPhase("asking");
  }

  function goOn() {
    if (!line) return;
    const next = ply + 2;
    setPhase(next < line.moves.length ? "reply" : "over");
    if (next < line.moves.length)
      timer.current = setTimeout(() => {
        setPly(next);
        setPhase("asking");
      }, getSettings().opponentDelayMs + 250);
  }

  function onMove(from: string, to: string): boolean {
    const ok = answers.some((a) => a.from === from && a.to === to);
    setScore((s) => (ok ? { ...s, right: s.right + 1 } : { ...s, wrong: s.wrong + 1 }));
    setPhase(ok ? "right" : "wrong");
    return ok;
  }

  const asking = phase === "asking" || phase === "wrong";
  const fen = asking
    ? move.fenBefore
    : phase === "reply" && line.moves[ply + 1]
      ? line.moves[ply + 1].fenAfter
      : move.fenAfter;

  return (
    <GameFrame title={t("games.guess")} {...score} onExit={onExit}>
      <p className="line-context">
        {numberedMoves(line.moves.slice(0, asking ? ply : ply + 1).map((m) => m.san))}
      </p>
      <Board fen={fen} orientation={study.orientation} onMove={asking ? onMove : undefined} />
      <div className="drill-status" aria-live="polite">
        {phase === "asking" && <span className="turn-pill">{t("games.yourMove")}</span>}
        {phase === "wrong" && (
          <div className="wrong-block">
            <span className="result wrong">✕ {t("games.tryAgain")}</span>
            <button onClick={() => setPhase("shown")}>{t("drill.showAnswer")}</button>
          </div>
        )}
        {(phase === "right" || phase === "shown" || phase === "over") && (
          <div className="wrong-block">
            <span className={`result ${phase === "shown" ? "wrong" : "correct"}`}>
              {phase === "shown"
                ? `${t("drill.linePlays")} ${move.san}`
                : phase === "over"
                  ? t("games.lineOver")
                  : `✓ ${move.san}`}
            </span>
            <div className="row wrong-actions wrap">
              <button className="primary" onClick={another}>
                {t("games.another")}
              </button>
              {phase !== "over" && <button onClick={goOn}>{t("games.continue")}</button>}
              <button onClick={onExit}>{t("games.exit")}</button>
            </div>
          </div>
        )}
      </div>
    </GameFrame>
  );
}
