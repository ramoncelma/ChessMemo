import { useMemo } from "react";
import { DEFAULT_POSITION } from "chess.js";
import { formatPct, standOut } from "../coverage";
import { typicalMove } from "../divergence";
import { useT } from "../i18n";
import { updateSettings, useSettings } from "../settings";
import { todayItems, upToDate } from "../plan";
import { chapterKey, useShares } from "../reach";
import { getStudies } from "../studyStore";
import type { Study } from "../types";
import { Icon } from "./Icon";
import { MiniBoard } from "./MiniBoard";
import { KeyMark, LevelStrip, Segmented } from "./ui";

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
  const { chapterView, weightRankingSource: main } = useSettings();
  const shares = useShares(study.orientation, "chapter");
  const whole = useShares(study.orientation, "study");
  const about = useMemo(
    () =>
      study.chapters.map((ch, idx) => {
        const lines = study.lines.filter((l) => l.chapterIdx === idx);
        return {
          idx,
          name: ch.name,
          lines,
          current: lines.filter(upToDate).length,
          move: typicalMove(lines),
        };
      }),
    [study],
  );
  // Null when nothing is known yet, which isn't the same as 0 %.
  const of = (s: (typeof SOURCES)[number], idx: number) =>
    shares[s]?.get(chapterKey(study.id, idx))?.games ?? null;
  const chapters = about.map((c) => ({
    ...c,
    likely: { gm: of("gm", c.idx), lichess: of("lichess", c.idx) },
  }));
  const stands = standOut(chapters.map((c) => c.likely[main]));
  type Chapter = (typeof chapters)[number];
  const known = chapters.some((c) => c.likely.gm !== null || c.likely.lichess !== null);

  // Games that leave the repertoire before a chapter begins, at moves that several share.
  const rest = SOURCES.flatMap((s) => {
    const total = whole[s]?.get(study.id)?.games;
    if (total === undefined || !shares[s]) return [];
    const left = total - chapters.reduce((sum, c) => sum + (c.likely[s] ?? 0), 0);
    return left >= 0.5 ? [`${t(`source.${s}.short`)} ${formatPct(left)}`] : [];
  });
  const help = (
    <p className="muted small">
      {t(known ? "chapters.likelyHelp" : "chapters.unknown")}
      {rest.length > 0 && ` ${t("chapters.rest", { pct: rest.join(" · ") })}`}
    </p>
  );

  const figures = (c: Chapter, sources: readonly (typeof SOURCES)[number][]) =>
    sources.map((s) => {
      const pct = c.likely[s];
      return pct === null ? null : (
        <span key={s}>
          {t(`source.${s}.short`)} <strong>{formatPct(pct)}</strong>
        </span>
      );
    });
  const today = new Set(todayItems(getStudies() ?? []).map((it) => it.line.id));
  const status = (c: Chapter) => {
    const due = c.lines.filter((l) => today.has(l.id)).length;
    return (
      <>
        <span title={t("practice.varsCountHelp")}>
          {t("practice.varsCount", { n: c.current, total: c.lines.length })}
        </span>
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
        {known && help}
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
                <span className="chapter-title">
                  {stands[c.idx] && <KeyMark />}
                  {c.name}
                </span>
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
      {help}
      <div className="chapter-ranking">
        {ranked.map((c) => {
          const pct = c.likely[main];
          return (
            <button key={c.idx} className="chapter-rank" onClick={() => onPick(c.idx)}>
              <span className="chapter-rank-head">
                <span className="chapter-title">
                  {stands[c.idx] && <KeyMark />}
                  {c.name}
                </span>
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
