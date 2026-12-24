import { useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Board } from "../components/Board";
import { Icon } from "../components/Icon";
import { useT } from "../i18n";
import { getSettings } from "../settings";
import { grade } from "../srs";
import type { Line, Study } from "../types";
import type { PositionItem } from "../useStudies";

// Recognition practice: one random position at a time. It only touches the
// schedule if the user asked for misses to reset their line.
export default function PositionDrill({
  positions,
  studies,
  updateLine,
  onDone,
}: {
  positions: PositionItem[];
  studies: Study[];
  updateLine: (studyId: string, line: Line) => void;
  onDone: () => void;
}) {
  const t = useT();
  const [queue] = useState(positions);
  const [index, setIndex] = useState(0);
  const [backlog, setBacklog] = useState<PositionItem[]>([]);
  const [answer, setAnswer] = useState<{ fen: string; san: string; ok: boolean } | null>(null);
  const [hinted, setHinted] = useState(false);
  const [clean, setClean] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const inMain = index < queue.length;
  const current = inMain ? queue[index] : backlog[0];

  if (!current) {
    const pct = queue.length ? Math.round((clean / queue.length) * 100) : 0;
    return (
      <div className="page center">
        <div className="done-card">
          <div className="done-emoji">🎯</div>
          <h2>{t("drill.sessionComplete")}</h2>
          <p className="muted">{t("drill.posSummary", { n: queue.length, pct })}</p>
          <button className="primary big" autoFocus onClick={onDone}>
            {t("common.backHome")}
          </button>
        </div>
      </div>
    );
  }

  function next(good: boolean) {
    if (inMain) {
      if (good) setClean((n) => n + 1);
      else {
        setBacklog((b) => [...b, current]);
        const line = studies
          .find((s) => s.id === current.studyId)
          ?.lines.find((l) => l.id === current.lineId);
        if (line && getSettings().positionMissResetsLine)
          updateLine(current.studyId, {
            ...line,
            attempts: line.attempts + 1,
            misses: line.misses + 1,
            sched: grade(line.sched, "again"),
          });
      }
      setIndex((i) => i + 1);
    } else {
      setBacklog(([head, ...rest]) => (good ? rest : [...rest, head]));
    }
    setHinted(false);
    setAnswer(null);
  }

  function onMove(from: string, to: string): boolean {
    const legal = new Chess(current.fenBefore)
      .moves({ verbose: true })
      .some((m) => m.from === from && m.to === to);
    if (!legal) return false;
    const right = current.answers.find((a) => a.from === from && a.to === to);
    const shown = right ?? current.answers[0];
    const after = new Chess(current.fenBefore);
    after.move(shown.san);
    setAnswer({ fen: after.fen(), san: shown.san, ok: !!right });
    if (right) timer.current = setTimeout(() => next(!hinted), 650);
    return !!right;
  }

  const first = current.answers[0];
  return (
    <div className="page drill">
      <div className="drill-top">
        <button className="icon-btn" onClick={onDone} aria-label={t("drill.end")}>
          <Icon name="close" size={20} />
        </button>
        <progress max={queue.length} value={inMain ? index : queue.length} />
        <span className="counter">
          {inMain ? `${index + 1}/${queue.length}` : `↻ ${backlog.length}`}
        </span>
      </div>
      <p className="line-context">{t("drill.guessMove")}</p>
      <Board
        fen={answer?.fen ?? current.fenBefore}
        orientation={current.orientation}
        onMove={answer ? undefined : onMove}
        hintSquare={hinted && !answer ? first.from : undefined}
        arrows={
          answer && !answer.ok ? [[first.from, first.to, "rgba(46, 130, 60, 0.85)"]] : []
        }
      />
      <div className="drill-status" aria-live="polite">
        {!answer && (
          <div className="awaiting-row">
            <span className="turn-pill">
              {t("drill.toMove", { side: t(`side.${current.orientation}`) })}
            </span>
            <button className="hint-btn" disabled={hinted} onClick={() => setHinted(true)}>
              {t("drill.hint")}
            </button>
          </div>
        )}
        {answer?.ok && <span className="result correct">✓ {answer.san}</span>}
        {answer && !answer.ok && (
          <div className="wrong-block">
            <span className="result wrong">
              ✕ {t("drill.linePlays")}{" "}
              <b>{current.answers.map((a) => a.san).join(" / ")}</b>
            </span>
            <button className="primary big" autoFocus onClick={() => next(false)}>
              {t("common.next")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
