import { useState, type ReactNode } from "react";
import { hasReply, standOut, weightOf } from "../coverage";
import { sharedPrefixes, sortBySan } from "../divergence";
import { useT } from "../i18n";
import { go, swap, up } from "../route";
import { updateSettings, useSettings } from "../settings";
import { coverageReady } from "../studyJobs";
import type { Line, Study } from "../types";
import { orderedLines, type StudyActions } from "../useStudies";
import { ChapterOverview } from "./ChapterOverview";
import { BackButton, JobsLine, KeyMark, LineText, Segmented, ShareLines, toast } from "./ui";

// Chapter choice + list of its lines: the common body of Practice and Read.
// The chapter is part of the address: "#practice/<study>/<chapter>".
const hasOverview = (study: Study) => study.chapters.length > 1;

// Where a repertoire opens: all its chapters, or straight on the only one.
export const listPath = (study: Study): (string | number)[] =>
  hasOverview(study) ? [study.id] : [study.id, 0];

export function chapterChoice(tab: "practice" | "read", study: Study, part?: string) {
  const overview = hasOverview(study);
  const n = part ? Number(part) : NaN;
  const chapter = study.chapters[n] ? n : overview ? null : 0;
  return {
    chapter,
    pick: (i: number) => (chapter === null ? go : swap)(tab, study.id, i),
    back: () => (overview && chapter !== null ? up(tab, study.id) : up(tab)),
  };
}

export function ChapterLines({
  study,
  choice,
  actions,
  toolbar,
  renderLine,
}: {
  study: Study;
  choice: ReturnType<typeof chapterChoice>;
  actions: StudyActions;
  toolbar: (chapterIdx: number) => ReactNode;
  renderLine: (line: Line, text: ReactNode, shown: Line[]) => ReactNode; // `shown`: the list
}) {
  const t = useT();
  const { coverageThreshold, weightRankingSource: source, chapterView, lineOrder } = useSettings();
  const [query, setQuery] = useState("");
  const { chapter, pick, back } = choice;

  if (chapter === null)
    return (
      <div className="page">
        <div className="row">
          <BackButton onClick={back} />
          <span className="muted small">{study.name}</span>
        </div>
        <JobsLine study={study} />
        <Segmented
          label={t("settings.chapterView")}
          value={chapterView}
          options={[
            { value: "boards", label: t("settings.viewBoards") },
            { value: "likely", label: t("settings.viewLikely") },
          ]}
          onChange={(v) => updateSettings({ chapterView: v })}
        />
        <ChapterOverview study={study} onPick={pick} />
      </div>
    );

  const lines = orderedLines(study, chapter);
  const shared = sharedPrefixes(sortBySan(lines));
  const active = lines.filter((l) => !l.paused);
  const stands = standOut(active.map((l) => (hasReply(l) ? weightOf(l, source) : null)));
  const key = new Set(active.filter((_, i) => stands[i] && coverageReady(study)));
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
        <BackButton onClick={back} />
        <span className="muted small">{study.name}</span>
      </div>

      {hasOverview(study) ? (
        <select
          className="select"
          aria-label={t("common.chapter")}
          value={chapter}
          onChange={(e) => pick(Number(e.target.value))}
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
      <ShareLines study={study} chapterIdx={hasOverview(study) ? chapter : undefined} />
      <JobsLine study={study} />

      <label className="row line-order">
        <span className="muted small">{t("lines.order")}</span>
        <select
          className="select"
          value={lineOrder === "likely" ? source : "moves"}
          onChange={(e) => {
            const v = e.target.value;
            updateSettings(
              v === "gm" || v === "lichess"
                ? { lineOrder: "likely", weightRankingSource: v }
                : { lineOrder: "moves" },
            );
          }}
        >
          <option value="moves">{t("lines.orderMoves")}</option>
          {(["gm", "lichess"] as const).map((s) => (
            <option key={s} value={s}>
              {t("lines.orderLikely", { source: t(`source.${s}.short`) })}
            </option>
          ))}
        </select>
      </label>
      {lineOrder === "likely" && <p className="muted small">{t("lines.orderHelp")}</p>}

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
        {visible.map((l) =>
          renderLine(
            l,
            <>
              {key.has(l) && <KeyMark />}
              <LineText line={l} shared={shared.get(l.id) ?? 0} />
            </>,
            visible,
          ),
        )}
      </ul>
    </div>
  );
}
