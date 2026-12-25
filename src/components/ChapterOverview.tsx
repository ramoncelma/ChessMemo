import { useMemo } from "react";
import { DEFAULT_POSITION } from "chess.js";
import { coverage, formatPct } from "../coverage";
import { typicalMove } from "../divergence";
import { useT } from "../i18n";
import { updateSettings, useSettings } from "../settings";
import { getRetainedLevel } from "../srs";
import { coverageReady } from "../studyJobs";
import type { Study } from "../types";
import { lineItems, onlyDue, useJobs } from "../useStudies";
import { Icon } from "./Icon";
import { MiniBoard } from "./MiniBoard";
import { LevelStrip, Segmented } from "./ui";

const SOURCES = ["gm", "lichess"] as const;

// All the chapters of a repertoire. "boards": each with the position it's about, in the
// order of the study. "likely": ranked by how often the user will meet them, with bars to
// compare. The colours are those of the levels of their lines.
export function ChapterOverview({
  study,
  onPick,
}: {
  study: Study;
  onPick: (chapterIdx: number) => void;
}) {
  const t = useT();
  useJobs();
  const { chapterView, weightRankingSource: main } = useSettings();
  const ready = coverageReady(study);
  const retained = getRetainedLevel();
  const chapters = useMemo(
    () =>
      study.chapters.map((ch, idx) => {
        const lines = study.lines.filter((l) => l.chapterIdx === idx);
        // Null when nothing is known yet, which isn't the same as 0 %.
        const of = (source: (typeof SOURCES)[number]) =>
          ready ? coverage(lines, study.orientation, source) : null;
        return {
          idx,
          name: ch.name,
          lines,
          learned: lines.filter((l) => l.sched.level >= retained).length,
          move: typicalMove(lines),
          likely: { gm: of("gm"), lichess: of("lichess") },
        };
      }),
    [study, ready, retained],
  );
  type Chapter = (typeof chapters)[number];
  const known = chapters.some((c) => c.likely.gm !== null || c.likely.lichess !== null);

  const figures = (c: Chapter, sources: readonly (typeof SOURCES)[number][]) =>
    sources.map((s) => {
      const pct = c.likely[s];
      return pct === null ? null : (
        <span key={s}>
          {t(`source.${s}.short`)} <strong>{formatPct(pct)}</strong>
        </span>
      );
    });
  const status = (c: Chapter) => {
    const due = onlyDue(lineItems(study, c.idx)).length;
    return (
      <>
        <span>{t("practice.varsCount", { learned: c.learned, total: c.lines.length })}</span>
        {due > 0 && (
          <span className="chapter-due" title={t("chapters.due", { n: due })}>
            <Icon name="clock" size={16} />
            <span aria-hidden="true">{due}</span>
            <span className="sr-only">{t("chapters.due", { n: due })}</span>
          </span>
        )}
      </>
    );
  };

  if (chapterView === "boards")
    return (
      <>
        {known && <p className="muted small">{t("chapters.likelyHelp")}</p>}
        <div className="chapter-boards">
          {chapters.map((c) => (
            <button key={c.idx} className="chapter-board" onClick={() => onPick(c.idx)}>
              <MiniBoard
                fen={c.move?.fenAfter ?? DEFAULT_POSITION}
                orientation={study.orientation}
                marked={c.move && [c.move.from, c.move.to]}
              />
              <LevelStrip lines={c.lines} />
              <span className="chapter-text">
                <span className="chapter-title">{c.name}</span>
                <span className="chapter-meta">{figures(c, SOURCES)}</span>
                <span className="chapter-meta">{status(c)}</span>
              </span>
            </button>
          ))}
        </div>
      </>
    );

  const other = main === "gm" ? "lichess" : "gm";
  const top = Math.max(...chapters.map((c) => c.likely[main] ?? 0));
  const ranked = chapters
    .slice()
    .sort(
      (a, b) =>
        (b.likely[main] ?? -1) - (a.likely[main] ?? -1) ||
        (b.likely[other] ?? -1) - (a.likely[other] ?? -1),
    );
  return (
    <>
      <Segmented
        compact
        label={t("lines.order")}
        value={main}
        options={SOURCES.map((s) => ({ value: s, label: t(`source.${s}.short`) }))}
        onChange={(weightRankingSource) => updateSettings({ weightRankingSource })}
      />
      <p className="muted small">{t(known ? "chapters.likelyHelp" : "chapters.unknown")}</p>
      <div className="chapter-ranking">
        {ranked.map((c) => {
          const pct = c.likely[main];
          return (
            <button key={c.idx} className="chapter-rank" onClick={() => onPick(c.idx)}>
              <span className="chapter-rank-head">
                <span className="chapter-title">{c.name}</span>
                <strong>{pct === null ? "—" : formatPct(pct)}</strong>
              </span>
              <span className="chapter-rank-track">
                {!!pct && (
                  <span style={{ width: `${Math.max(2, (100 * pct) / top)}%` }}>
                    <LevelStrip lines={c.lines} />
                  </span>
                )}
              </span>
              <span className="chapter-meta">
                {status(c)}
                {figures(c, [other])}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
