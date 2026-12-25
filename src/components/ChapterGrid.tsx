import { coverage, formatPct } from "../coverage";
import { useT } from "../i18n";
import { getRetainedLevel } from "../srs";
import { coverageReady } from "../studyJobs";
import type { Study } from "../types";
import { useJobs } from "../useStudies";

// Chapters as cards with progress. "Learned" = scheduled a month or more out.
export function ChapterGrid({
  study,
  onPick,
}: {
  study: Study;
  onPick: (chapterIdx: number) => void;
}) {
  const t = useT();
  useJobs();
  const retained = getRetainedLevel();
  return (
    <div className="chapter-grid">
      {study.chapters.map((ch, i) => {
        const lines = study.lines.filter((l) => l.chapterIdx === i);
        const learned = lines.filter((l) => l.sched.level >= retained).length;
        const pct = lines.length ? Math.round((learned / lines.length) * 100) : 0;
        const cov = coverageReady(study) ? coverage(lines, study.orientation, "gm") : null;
        return (
          <button key={i} className="chapter-card" onClick={() => onPick(i)}>
            <span className="chapter-card-name">{ch.name}</span>
            <span className="muted small">
              {t("practice.varsCount", { learned, total: lines.length })} · {pct}%
            </span>
            <span className="chapter-card-bar">
              <span className="chapter-card-fill" style={{ width: `${pct}%` }} />
            </span>
            {!!cov && (
              <span className="muted small">
                {t("coverage.label")} GM {formatPct(cov)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
