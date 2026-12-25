import type { CSSProperties } from "react";
import { coverage, formatPct } from "../coverage";
import { useT } from "../i18n";
import type { ChapterView } from "../settings";
import { getRetainedLevel } from "../srs";
import { coverageReady } from "../studyJobs";
import type { Study } from "../types";
import { lineItems, onlyDue, useJobs } from "../useStudies";
import { Icon } from "./Icon";

// All the chapters with their progress and how likely each one is, as cards or as a list
// with rings. "Learned" = scheduled a month or more out.
export function ChapterGrid({
  study,
  view,
  onPick,
}: {
  study: Study;
  view: ChapterView;
  onPick: (chapterIdx: number) => void;
}) {
  const t = useT();
  useJobs();
  const retained = getRetainedLevel();
  const ready = coverageReady(study);
  const chapters = study.chapters.map((ch, i) => {
    const lines = study.lines.filter((l) => l.chapterIdx === i);
    const learned = lines.filter((l) => l.sched.level >= retained).length;
    return {
      name: ch.name,
      total: lines.length,
      learned,
      pct: lines.length ? Math.floor((learned / lines.length) * 100) : 0,
      due: onlyDue(lineItems(study, i)).length,
      // Null when nothing is known yet, which isn't the same as 0 %.
      likely: (["gm", "lichess"] as const).flatMap((source) => {
        const pct = ready ? coverage(lines, study.orientation, source) : null;
        return pct === null ? [] : [{ source, pct }];
      }),
    };
  });

  return (
    <>
      {chapters.some((c) => c.likely.length > 0) && (
        <p className="muted small">{t("chapters.likelyHelp")}</p>
      )}
      <div className={view === "grid" ? "chapter-grid" : "chapter-rings"}>
        {chapters.map((c, i) => {
          const progress = (
            <span className="chapter-count">
              {t("practice.varsCount", { learned: c.learned, total: c.total })}
            </span>
          );
          const due = c.due > 0 && (
            <span className="chapter-due" title={t("chapters.due", { n: c.due })}>
              <Icon name="clock" size={16} />
              <span aria-hidden="true">{c.due}</span>
              <span className="sr-only">{t("chapters.due", { n: c.due })}</span>
            </span>
          );
          const likely = c.likely.length > 0 && (
            <span className="chapter-likely">
              {c.likely.map(({ source, pct }) => (
                <span key={source}>
                  {t(`source.${source}.short`)} <strong>{formatPct(pct)}</strong>
                </span>
              ))}
            </span>
          );
          return view === "grid" ? (
            <button key={i} className="chapter-card" title={c.name} onClick={() => onPick(i)}>
              <span className="chapter-card-name">{c.name}</span>
              {likely}
              <span className="chapter-meta">
                {progress}
                {due}
              </span>
              <span className="chapter-card-bar">
                <span className="chapter-card-fill" style={{ width: `${c.pct}%` }} />
              </span>
            </button>
          ) : (
            <button key={i} className="chapter-ring-row" onClick={() => onPick(i)}>
              <span className="chapter-ring" style={{ "--pct": `${c.pct}%` } as CSSProperties}>
                <span>{c.pct}%</span>
              </span>
              <span className="chapter-ring-text">
                <span className="chapter-title">{c.name}</span>
                <span className="chapter-meta">
                  {progress}
                  {due}
                </span>
                {likely}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
