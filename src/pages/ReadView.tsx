import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Board } from "../components/Board";
import { ChapterLines, useChapterChoice } from "../components/ChapterLines";
import { EnginePanel, useEngine } from "../components/EnginePanel";
import { Icon, type IconName } from "../components/Icon";
import { MoveTree } from "../components/MoveTree";
import { PositionInfo } from "../components/PositionInfo";
import { BackButton, LevelBadge } from "../components/ui";
import { EvalTag, WeightTags } from "../components/WeightTags";
import { formatUntil, useT } from "../i18n";
import { lichessAnalysisUrl } from "../lichess";
import { parsePgn, type PgnNode } from "../pgnTree";
import { isDue } from "../srs";
import { summarizeTimes, type TimeSummary } from "../stats";
import type { Line, LineMove, Study } from "../types";
import { lineItems, type LineItem, type StudyActions } from "../useStudies";

interface Props {
  study: Study;
  initialLineId?: string;
  actions: StudyActions;
  onBack: () => void;
  onPractice: (items: LineItem[]) => void;
  onExplore: (studyId: string, sans: string[]) => void;
}

export default function ReadView(props: Props) {
  const { study, initialLineId, actions, onBack, onPractice, onExplore } = props;
  const t = useT();
  const start = study.lines.find((l) => l.id === initialLineId);
  const choice = useChapterChoice(study, start?.chapterIdx);
  const [openId, setOpenId] = useState(start?.id ?? null);
  const [tree, setTree] = useState(false);
  const line = study.lines.find((l) => l.id === openId);

  if (line)
    return <LineReader {...props} line={line} onBack={() => setOpenId(null)} />;
  if (tree && choice.chapter !== null)
    return (
      <ChapterReader {...props} chapterIdx={choice.chapter} onBack={() => setTree(false)} />
    );

  return (
    <ChapterLines
      study={study}
      choice={choice}
      actions={actions}
      onBack={onBack}
      toolbar={(idx) => (
        <div className="practice-modes">
          <button className="primary" onClick={() => setTree(true)}>
            {t("read.allLines")}
          </button>
          <button onClick={() => onPractice(lineItems(study, idx))}>
            {t("practice.chapter")}
          </button>
          <button onClick={() => onExplore(study.id, [])}>{t("nav.explorer")}</button>
        </div>
      )}
      renderLine={(l, text) => {
        const due = isDue(l.sched);
        return (
          <li key={l.id} className={`line-row ${l.paused ? "paused" : ""}`}>
            <button className="line-open" onClick={() => setOpenId(l.id)}>
              {text}
            </button>
            <div className="line-status">
              <WeightTags line={l} />
              <EvalTag
                cp={l.evalCp}
                mate={l.evalMate}
                depth={l.evalDepth}
                notCached={l.evalNotCached}
                sans={l.moves.map((m) => m.san).join(" ")}
                orientation={study.orientation}
              />
              <LevelBadge level={l.sched.level} />
              {!due && !l.paused && (
                <span className="muted small">
                  {t("read.next", { x: formatUntil(t.lang, l.sched.due - Date.now()) })}
                </span>
              )}
              <button
                className="link icon-only"
                aria-label={t(l.paused ? "lines.resume" : "lines.pause")}
                title={t(l.paused ? "lines.resume" : "lines.pause")}
                onClick={() => actions.setPaused(study.id, l.id, !l.paused)}
              >
                <Icon name={l.paused ? "play" : "pause"} size={18} />
              </button>
              {!l.paused && (
                <button
                  className={due ? "primary small" : "again small"}
                  onClick={() => onPractice([{ studyId: study.id, line: l }])}
                >
                  {due ? t("read.practice") : t("read.practiceAgain")}
                </button>
              )}
            </div>
          </li>
        );
      }}
    />
  );
}

// --- Board + position data + navigation, shared by both readers --------------------

function Reader({
  study,
  title,
  path,
  startFen,
  onBack,
  onPractice,
  onExplore,
  onFirst,
  onPrev,
  onNext,
  below,
  side,
}: {
  study: Study;
  title: string;
  path: (LineMove | PgnNode)[];
  startFen: string;
  onBack: () => void;
  onPractice: ReactNode;
  onExplore: Props["onExplore"];
  onFirst: () => void;
  onPrev: () => void;
  onNext?: () => void;
  below?: ReactNode;
  side: ReactNode;
}) {
  const t = useT();
  const last = path.at(-1);
  const fen = last?.fenAfter ?? startFen;
  const sans = path.map((m) => m.san);
  const engine = useEngine(fen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      const run = { ArrowLeft: onPrev, ArrowRight: onNext, Home: onFirst }[e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const nav = (icon: IconName, label: string, run?: () => void) => (
    <button
      className="nav-btn"
      disabled={!run}
      aria-label={label}
      title={label}
      onClick={run}
    >
      <Icon name={icon} />
    </button>
  );

  return (
    <div className="page read-page">
      <div className="row wrap">
        <BackButton onClick={onBack} />
        <span className="muted small grow">{title}</span>
        {onPractice}
        <button className="small" onClick={() => onExplore(study.id, sans)}>
          {t("nav.explorer")}
        </button>
      </div>
      <div className="read-layout">
        <div className="read-board">
          <Board fen={fen} orientation={study.orientation} arrows={engine.arrows} />
          <div className="read-controls">
            {nav("first", t("read.first"), path.length ? onFirst : undefined)}
            {nav("back", t("read.prev"), path.length ? onPrev : undefined)}
            {nav("next", t("read.nextBtn"), onNext)}
            <a
              className="nav-btn"
              href={lichessAnalysisUrl(sans, study.orientation)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Lichess <Icon name="external" size={16} />
            </a>
          </div>
          {below}
          {last?.comment && <p className="read-comment">{last.comment}</p>}
          <PositionInfo
            fen={fen}
            sans={sans.join(" ")}
            orientation={study.orientation}
            lastMove={last}
          />
          <EnginePanel value={engine.value} analyse={engine.analyse} />
        </div>
        <div className="read-panel">{side}</div>
      </div>
    </div>
  );
}

function ChapterReader({
  study,
  chapterIdx,
  onBack,
  onPractice,
  onExplore,
}: Props & { chapterIdx: number }) {
  const t = useT();
  const chapter = study.chapters[chapterIdx];
  const tree = useMemo(() => {
    try {
      return parsePgn(chapter.pgn);
    } catch {
      return null;
    }
  }, [chapter]);
  const [path, setPath] = useState<PgnNode[]>([]);

  if (!tree)
    return (
      <div className="page">
        <BackButton onClick={onBack} />
        <p className="muted">{t("import.errInvalid")}</p>
      </div>
    );

  const next = path.at(-1)?.children ?? tree.children;
  return (
    <Reader
      study={study}
      title={chapter.name}
      path={path}
      startFen={tree.startFen}
      onBack={onBack}
      onExplore={onExplore}
      onFirst={() => setPath([])}
      onPrev={() => setPath((p) => p.slice(0, -1))}
      onNext={next.length ? () => setPath([...path, next[0]]) : undefined}
      onPractice={
        <button
          className="primary small"
          onClick={() => onPractice(lineItems(study, chapterIdx))}
        >
          {t("practice.chapter")}
        </button>
      }
      below={
        next.length > 1 && (
          <div className="move-choices" role="group" aria-label={t("read.options")}>
            {next.map((n, i) => (
              <button
                key={n.san}
                className={`move-choice ${i === 0 ? "main" : ""}`}
                onClick={() => setPath([...path, n])}
              >
                {n.san}
              </button>
            ))}
          </div>
        )
      }
      side={<MoveTree children={tree.children} current={path.at(-1) ?? null} onSelect={setPath} />}
    />
  );
}

function LineReader({
  study,
  line,
  onBack,
  onPractice,
  onExplore,
}: Props & { line: Line }) {
  const t = useT();
  const [ply, setPly] = useState(0);
  const due = isDue(line.sched);
  const lineStats = summarizeTimes(line.lineTimes);
  const moveStats = ply > 0 ? summarizeTimes(line.moveTimes[ply - 1] ?? []) : null;
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  const stats = (label: string, s: TimeSummary | null) =>
    s && (
      <div className="time-row small">
        <span className="muted">{label}</span>
        <span>
          {t("read.statsAvg", { avg: secs(s.avg), min: secs(s.min), max: secs(s.max) })}
        </span>
      </div>
    );

  return (
    <Reader
      study={study}
      title={study.chapters[line.chapterIdx]?.name ?? ""}
      path={line.moves.slice(0, ply)}
      startFen={line.moves[0].fenBefore}
      onBack={onBack}
      onExplore={onExplore}
      onFirst={() => setPly(0)}
      onPrev={() => setPly((p) => Math.max(0, p - 1))}
      onNext={ply < line.moves.length ? () => setPly(ply + 1) : undefined}
      onPractice={
        <button
          className={due ? "primary small" : "again small"}
          onClick={() => onPractice([{ studyId: study.id, line }])}
        >
          {due ? t("read.practice") : t("read.practiceAgain")}
        </button>
      }
      side={
        <>
          <div className="line-notation">
            {line.moves.map((m, i) => (
              <span key={i}>
                {i % 2 === 0 && <span className="moveno">{i / 2 + 1}.</span>}
                <button
                  className={`move ${ply === i + 1 ? "current" : ""}`}
                  onClick={() => setPly(i + 1)}
                >
                  {m.san}
                </button>
              </span>
            ))}
          </div>
          {stats(t("read.lineStats", { n: line.lineTimes.length }), lineStats)}
          {ply > 0 &&
            stats(
              t("read.moveStats", { san: line.moves[ply - 1].san, n: moveStats?.n ?? 0 }),
              moveStats,
            )}
        </>
      }
    />
  );
}
