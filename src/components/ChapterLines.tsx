import { useState, type ReactNode } from "react";
import { sharedPrefixes, sortBySan } from "../divergence";
import { useT } from "../i18n";
import { useSettings } from "../settings";
import type { Line, Study } from "../types";
import type { StudyActions } from "../useStudies";
import { ChapterGrid } from "./ChapterGrid";
import { BackButton, CoverageLine, JobsLine, LineText, toast } from "./ui";

// Chapter choice + list of its lines: the common body of Practice and Read.
export function useChapterChoice(study: Study | null, initial?: number) {
  const { chapterView } = useSettings();
  const grid = chapterView === "grid" && (study?.chapters.length ?? 0) > 1;
  const [picked, setPicked] = useState<number | null>(initial ?? null);
  return { grid, chapter: picked ?? (grid ? null : 0), setChapter: setPicked };
}

export function ChapterLines({
  study,
  choice,
  actions,
  onBack,
  toolbar,
  renderLine,
}: {
  study: Study;
  choice: ReturnType<typeof useChapterChoice>;
  actions: StudyActions;
  onBack: () => void;
  toolbar: (chapterIdx: number) => ReactNode;
  renderLine: (line: Line, text: ReactNode) => ReactNode;
}) {
  const t = useT();
  const { coverageThreshold, weightRankingSource: source } = useSettings();
  const [query, setQuery] = useState("");
  const { grid, chapter, setChapter } = choice;

  if (chapter === null)
    return (
      <div className="page">
        <div className="row">
          <BackButton onClick={onBack} />
          <span className="muted small">{study.name}</span>
        </div>
        <ChapterGrid study={study} onPick={setChapter} />
      </div>
    );

  const lines = sortBySan(study.lines.filter((l) => l.chapterIdx === chapter));
  const shared = sharedPrefixes(lines);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = words.length
    ? lines.filter((l) => {
        const text = ` ${l.moves.map((m) => m.san).join(" ").toLowerCase()} `;
        return words.every((w) => text.includes(` ${w}`));
      })
    : lines;
  const paused = lines.filter((l) => l.paused).length;

  return (
    <div className="page">
      <div className="row">
        <BackButton onClick={() => (grid ? setChapter(null) : onBack())} />
        <span className="muted small">{study.name}</span>
      </div>

      {study.chapters.length > 1 && !grid ? (
        <select
          className="select"
          aria-label={t("common.chapter")}
          value={chapter}
          onChange={(e) => setChapter(Number(e.target.value))}
        >
          {study.chapters.map((c, i) => (
            <option key={i} value={i}>
              {c.name}
            </option>
          ))}
        </select>
      ) : (
        <h2 className="chapter-title">{study.chapters[chapter]?.name}</h2>
      )}

      {toolbar(chapter)}
      <CoverageLine study={study} chapterIdx={chapter} />
      <JobsLine study={study} />

      <div className="row wrap">
        <input
          className="text-input line-search"
          type="search"
          placeholder={t("lines.search")}
          aria-label={t("lines.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          className="link small"
          title={t("lines.pauseRareHelp")}
          onClick={() => {
            const n = actions.pauseRare(study.id, chapter, 100 / coverageThreshold, source);
            toast(t("lines.pausedN", { n }));
          }}
        >
          {t("lines.pauseRare", {
            limit: coverageThreshold,
            source: t(`source.${source}.short`),
          })}
        </button>
        {paused > 0 && (
          <button
            className="link small"
            onClick={() => actions.resumeChapter(study.id, chapter)}
          >
            {t("lines.resumeAll", { n: paused })}
          </button>
        )}
      </div>

      {visible.length === 0 && <p className="muted">{t("lines.none")}</p>}
      <ul className="list">
        {visible.map((l) => renderLine(l, <LineText line={l} shared={shared.get(l.id) ?? 0} />))}
      </ul>
    </div>
  );
}
