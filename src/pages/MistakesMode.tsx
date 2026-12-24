import { useState } from "react";
import { Chess } from "chess.js";
import { normSan, shuffled } from "../chessUtil";
import { Board } from "../components/Board";
import { BackButton, EmptyState } from "../components/ui";
import type { RealGame } from "../games";
import { useT } from "../i18n";
import type { Orientation } from "../types";

export interface DeviationRef {
  studyName: string;
  orientation: Orientation;
  game: RealGame;
  fullmove: number;
  expected: string[];
}

function positionOf(d: DeviationRef): string | null {
  const chess = new Chess();
  const ply = (d.fullmove - 1) * 2 + (d.orientation === "black" ? 1 : 0);
  try {
    for (const san of d.game.moves.slice(0, ply)) chess.move(san);
    return chess.fen();
  } catch {
    return null;
  }
}

// Replays the positions where the user left their repertoire in real games. The
// move they played then is never mentioned, so the same slip can happen again.
export function MistakesMode({
  deviations,
  onBack,
}: {
  deviations: DeviationRef[];
  onBack: () => void;
}) {
  const t = useT();
  const [order] = useState(() =>
    shuffled(deviations).flatMap((d) => {
      const fen = positionOf(d);
      return fen ? [{ ...d, fen }] : [];
    }),
  );
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"asking" | "wrong" | "right" | "shown">("asking");
  const [after, setAfter] = useState<string | null>(null);
  const dev = order[idx];

  if (!dev)
    return (
      <EmptyState
        title={t(order.length ? "fix.done" : "fix.none")}
        text={t(order.length ? "fix.doneText" : "fix.noneText")}
        action={t("common.back")}
        onAction={onBack}
      />
    );

  function onMove(from: string, to: string): boolean {
    const chess = new Chess(dev.fen);
    let san: string;
    try {
      san = chess.move({ from, to, promotion: "q" }).san;
    } catch {
      return false;
    }
    const ok = dev.expected.some((e) => normSan(e) === normSan(san));
    setPhase(ok ? "right" : "wrong");
    if (ok) setAfter(chess.fen());
    return ok;
  }

  const open = phase === "asking" || phase === "wrong";
  return (
    <div className="page drill">
      <div className="row">
        <BackButton onClick={onBack} />
        <span className="muted small">
          {idx + 1}/{order.length} · {dev.studyName}
        </span>
      </div>
      <p className="muted center-text">
        {t("fix.prompt", { opponent: dev.game.opponent, n: dev.fullmove })}
      </p>
      <Board
        fen={after ?? dev.fen}
        orientation={dev.orientation}
        onMove={open ? onMove : undefined}
      />
      <div className="drill-status" aria-live="polite">
        {phase === "asking" && <span className="turn-pill">{t("games.yourMove")}</span>}
        {phase === "wrong" && (
          <div className="wrong-block">
            <span className="result wrong">✕ {t("games.tryAgain")}</span>
            <button onClick={() => setPhase("shown")}>{t("drill.showAnswer")}</button>
          </div>
        )}
        {!open && (
          <div className="wrong-block">
            <span className={`result ${phase === "right" ? "correct" : "wrong"}`}>
              {phase === "right" ? "✓ " : `${t("drill.linePlays")} `}
              {dev.expected.join(" / ")}
            </span>
            <button
              className="primary big"
              autoFocus
              onClick={() => {
                setIdx(idx + 1);
                setAfter(null);
                setPhase("asking");
              }}
            >
              {t("common.next")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
