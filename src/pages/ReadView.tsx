import { useEffect, useMemo, useState, type ReactNode } from "react";
import { removeFrom, removeLine, setNote, type EditError } from "../chapterEdit";
import { Board } from "../components/Board";
import { chapterChoice, ChapterLines } from "../components/ChapterLines";
import { EnginePanel, useEngine } from "../components/EnginePanel";
import { inDemo } from "../demo";
import { Icon, type IconName } from "../components/Icon";
import { MoveTree } from "../components/MoveTree";
import { PositionInfo } from "../components/PositionInfo";
import { BackButton, LevelBadge, toast } from "../components/ui";
import { EvalTag, WeightTags } from "../components/WeightTags";
import { formatUntil, useT, type TFn } from "../i18n";
import { lichessAnalysisUrl } from "../lichess";
import { parsePgn, type PgnNode } from "../pgnTree";
import { go, up } from "../route";
import { isDue } from "../srs";
import { summarizeTimes, type TimeSummary } from "../stats";
import type { Line, LineMove, Study } from "../types";
import { itemsFrom, lineItems, orderedLines, type LineItem, type StudyActions } from "../useStudies";

interface Props {
  study: Study;
  path: string[]; // [chapter, line id or "all"]
  actions: StudyActions;
  onPractice: (items: LineItem[]) => void;
  onExplore: (studyId: string, sans: string[]) => void;
}

export default function ReadView(props: Props) {
  const { study, path, actions, onPractice, onExplore } = props;
  const t = useT();
  const choice = chapterChoice("read", study, path[0]);
  const { chapter } = choice;
  const line = study.lines.find((l) => l.id === path[1]);

  if (line)
    return (
      <LineReader
        key={line.id}
        {...props}
        line={line}
        onBack={() => up("read", study.id, line.chapterIdx)}
      />
    );
  if (path[1] === "all" && chapter !== null)
    return (
      <ChapterReader
        key={chapter}
        {...props}
        chapterIdx={chapter}
        onBack={() => up("read", study.id, chapter)}
      />
    );

  return (
    <ChapterLines
      study={study}
      choice={choice}
      actions={actions}
      toolbar={(idx) => (
        <div className="practice-modes">
          <button className="primary" onClick={() => go("read", study.id, idx, "all")}>
            {t("read.allLines")}
          </button>
          <button onClick={() => onPractice(lineItems(study, idx))}>
            {t("practice.chapter")}
          </button>
          <button onClick={() => onExplore(study.id, [])}>{t("nav.explorer")}</button>
        </div>
      )}
      renderLine={(l, text, shown) => {
        const due = isDue(l.sched);
        return (
          <li key={l.id} className={`line-row ${l.paused ? "paused" : ""}`}>
            <button className="line-open" onClick={() => go("read", study.id, l.chapterIdx, l.id)}>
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
                  onClick={() => onPractice(itemsFrom(study, l, shown))}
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
  chapterIdx,
  actions,
  remove,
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
  chapterIdx: number;
  actions: StudyActions;
  remove?: { label: string; run: () => void };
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
          {last && (
            <Note
              key={sans.join(" ")}
              text={last.comment ?? ""}
              onSave={(note) =>
                editError(t, actions.editChapter(study.id, chapterIdx, setNote(sans, note)))
              }
            />
          )}
          <PositionInfo
            fen={fen}
            sans={sans.join(" ")}
            orientation={study.orientation}
            lastMove={last}
          />
          <EnginePanel value={engine.value} analyse={engine.analyse} />
          {remove && !inDemo() && (
            <button className="link danger small" onClick={remove.run}>
              {remove.label}
            </button>
          )}
        </div>
        <div className="read-panel">{side}</div>
      </div>
    </div>
  );
}

// Show why an edit wasn't made. True if it was.
function editError(t: TFn, error: EditError | null): boolean {
  if (error) toast(t(error === "last" ? "edit.lastLine" : "import.errInvalid"));
  return !error;
}

function Note({ text, onSave }: { text: string; onSave: (note: string) => boolean }) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null)
    return (
      <div className="note">
        {text && <p className="read-comment">{text}</p>}
        {!inDemo() && (
          <button className="link small" onClick={() => setDraft(text)}>
            {t(text ? "edit.note" : "edit.addNote")}
          </button>
        )}
      </div>
    );
  return (
    <form
      className="note"
      onSubmit={(e) => {
        e.preventDefault();
        if (onSave(draft)) setDraft(null);
      }}
    >
      <textarea
        className="pgn-input"
        rows={3}
        autoFocus
        aria-label={t("manual.comment")}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="row">
        <button type="button" className="link small" onClick={() => setDraft(null)}>
          {t("common.cancel")}
        </button>
        <button className="primary small">{t("common.save")}</button>
      </div>
    </form>
  );
}

function ChapterReader({
  study,
  actions,
  chapterIdx,
  onBack,
  onPractice,
  onExplore,
}: Props & { chapterIdx: number; onBack: () => void }) {
  const t = useT();
  const chapter = study.chapters[chapterIdx];
  const tree = useMemo(() => {
    try {
      return parsePgn(chapter.pgn);
    } catch {
      return null;
    }
  }, [chapter]);
  // Kept as moves, not nodes: editing the chapter builds a new tree.
  const [sans, setSans] = useState<string[]>([]);
  const setPath = (nodes: PgnNode[]) => setSans(nodes.map((n) => n.san));

  if (!tree)
    return (
      <div className="page">
        <BackButton onClick={onBack} />
        <p className="muted">{t("import.errInvalid")}</p>
      </div>
    );

  const path: PgnNode[] = [];
  let next = tree.children;
  for (const san of sans) {
    const node = next.find((n) => n.san === san);
    if (!node) break;
    path.push(node);
    next = node.children;
  }
  const last = path.at(-1);

  function removeHere() {
    const here = path.map((n) => n.san);
    const n = study.lines.filter(
      (l) => l.chapterIdx === chapterIdx && here.every((san, i) => l.moves[i]?.san === san),
    ).length;
    if (!confirm(t("edit.removeFromConfirm", { san: last!.san, n }))) return;
    if (editError(t, actions.editChapter(study.id, chapterIdx, removeFrom(here))))
      setPath(path.slice(0, -1));
  }

  return (
    <Reader
      chapterIdx={chapterIdx}
      actions={actions}
      remove={last && { label: t("edit.removeFrom", { san: last.san }), run: removeHere }}
      study={study}
      title={chapter.name}
      path={path}
      startFen={tree.startFen}
      onBack={onBack}
      onExplore={onExplore}
      onFirst={() => setPath([])}
      onPrev={() => setPath(path.slice(0, -1))}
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
      side={<MoveTree children={tree.children} current={last ?? null} onSelect={setPath} />}
    />
  );
}

function LineReader({
  study,
  actions,
  line,
  onBack,
  onPractice,
  onExplore,
}: Props & { line: Line; onBack: () => void }) {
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

  function remove() {
    if (!confirm(t("edit.removeLineConfirm"))) return;
    const edit = removeLine(line.moves.map((m) => m.san));
    if (editError(t, actions.editChapter(study.id, line.chapterIdx, edit))) onBack();
  }

  return (
    <Reader
      chapterIdx={line.chapterIdx}
      actions={actions}
      remove={{ label: t("edit.removeLine"), run: remove }}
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
          onClick={() => onPractice(itemsFrom(study, line, orderedLines(study, line.chapterIdx)))}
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
