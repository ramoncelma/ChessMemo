import type { ReactNode } from "react";
import { BackButton } from "../../components/ui";
import { useT } from "../../i18n";
import type { Line } from "../../types";
import type { GameProps } from "../Games";

export function GameFrame({
  title,
  right,
  wrong,
  onExit,
  children,
}: {
  title: string;
  right: number;
  wrong: number;
  onExit: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="page drill">
      <div className="row">
        <BackButton onClick={onExit} label={t("games.title")} />
        <span className="muted small">{title}</span>
        <span className="counter" aria-label={t("games.score", { right, wrong })}>
          ✓ {right} · ✕ {wrong}
        </span>
      </div>
      {children}
    </div>
  );
}

// First ply at or after the chosen move where it's the trainee's turn.
export function startPly(line: Line, startMove: number, side: "w" | "b"): number {
  const i = (startMove - 1) * 2 + (side === "b" ? 1 : 0);
  return i < line.moves.length ? i : -1;
}

export function eligibleLines({ study, chapterIdx, startMove }: GameProps): Line[] {
  const side = study.orientation === "white" ? "w" : "b";
  return study.lines.filter(
    (l) =>
      !l.paused &&
      (chapterIdx === null || l.chapterIdx === chapterIdx) &&
      startPly(l, startMove, side) >= 0,
  );
}
