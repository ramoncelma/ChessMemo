import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { positionKey } from "../chessUtil";
import { Board } from "../components/Board";
import { Icon } from "../components/Icon";
import { moveLoss } from "../engineCache";
import { useT } from "../i18n";
import { lichessAnalysisUrl } from "../lichess";
import { getSettings } from "../settings";
import { grade, isDue, memoryOf, RESPONSE_TIMEOUT_MS, type Grade } from "../srs";
import { appendReview } from "../storage";
import type { Line, Study } from "../types";
import type { LineItem } from "../useStudies";

interface Props {
  items: LineItem[];
  studies: Study[];
  updateLine: (studyId: string, line: Line) => void;
  onOpenRead: (studyId: string, lineId: string) => void;
  onDone: () => void;
}

type Phase =
  | { kind: "awaiting" }
  | { kind: "played"; fen: string } // right move shown; the reply is on its way
  | { kind: "checking" } // asking Stockfish about a different move
  | { kind: "equivalent" }
  | { kind: "wrong" }
  | { kind: "done" };

const MAX_TIMES = 20; // response times kept per line and per move
const GRADES: Grade[] = ["again", "hard", "good", "easy"];

const from = (line: Line, ply: number, side: string) => {
  while (ply < line.moves.length && line.moves[ply].color !== side) ply++;
  return ply;
};

// Play lines from memory, one after another. Opponent moves play themselves. Lines that went
// wrong come back at the end of the session until they're played cleanly; those
// extra rounds don't change the schedule.
export default function LineDrill({
  items,
  studies,
  updateLine,
  onOpenRead,
  onDone,
}: Props) {
  const t = useT();
  const [queue] = useState(items);
  const [index, setIndex] = useState(0);
  const [backlog, setBacklog] = useState<LineItem[]>([]);
  const [round, setRound] = useState(0); // bumps on every new line shown
  const [cleanCount, setCleanCount] = useState(0);

  const inMain = index < queue.length;
  const item = inMain ? queue[index] : backlog[0];

  if (!item) {
    const pct = queue.length ? Math.round((cleanCount / queue.length) * 100) : 0;
    return (
      <div className="page center">
        <div className="done-card">
          <div className="done-emoji">♟</div>
          <h2>{t("drill.sessionComplete")}</h2>
          <p className="muted">{t("drill.linesSummary", { n: queue.length, pct })}</p>
          <button className="primary big" autoFocus onClick={onDone}>
            {t("common.back")}
          </button>
        </div>
      </div>
    );
  }

  function finished(missed: boolean) {
    if (inMain) {
      setIndex((i) => i + 1);
      if (missed) setBacklog((b) => [...b, item]);
      else setCleanCount((n) => n + 1);
    } else {
      setBacklog(([head, ...rest]) => (missed ? [...rest, head] : rest));
    }
    setRound((r) => r + 1);
  }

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
      {!inMain && <p className="retry-banner">{t("drill.secondChance")}</p>}
      <OneLine
        key={round}
        item={item}
        studies={studies}
        graded={inMain}
        last={inMain ? index + 1 === queue.length && backlog.length === 0 : backlog.length === 1}
        updateLine={updateLine}
        onOpenRead={onOpenRead}
        onFinished={finished}
      />
    </div>
  );
}

function OneLine({
  item,
  studies,
  graded,
  last,
  updateLine,
  onOpenRead,
  onFinished,
}: {
  item: LineItem;
  studies: Study[];
  graded: boolean;
  last: boolean;
  updateLine: Props["updateLine"];
  onOpenRead: Props["onOpenRead"];
  onFinished: (missed: boolean) => void;
}) {
  const t = useT();
  const study = studies.find((s) => s.id === item.studyId);
  const orientation = study?.orientation ?? "white";
  const side = orientation === "white" ? "w" : "b";

  // The line being played. It changes if the user transposes into, or prefers,
  // another line of the chapter.
  const [line, setLine] = useState(item.line);
  const [ply, setPly] = useState(() => from(item.line, 0, side));
  const [phase, setPhase] = useState<Phase>({ kind: "awaiting" });
  const [misses, setMisses] = useState<number[]>([]); // plies
  const [hintPly, setHintPly] = useState<number | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [now, setNow] = useState(0);
  const times = useRef(new Map<number, number>());
  const startedAt = useRef(Date.now());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  // Moves of the chapter by position, to recognise other prepared answers.
  const others = useMemo(() => {
    const map = new Map<string, { line: Line; ply: number }[]>();
    for (const l of study?.lines ?? []) {
      if (l.chapterIdx !== item.line.chapterIdx) continue;
      l.moves.forEach((m, i) => {
        if (m.color !== side) return;
        const key = positionKey(m.fenBefore);
        map.set(key, [...(map.get(key) ?? []), { line: l, ply: i }]);
      });
    }
    return map;
  }, [study, item, side]);

  const move = line.moves[ply];
  const awaiting = phase.kind === "awaiting";

  useEffect(() => {
    if (!awaiting) return;
    startedAt.current = Date.now();
    setNow(0);
    const id = setInterval(() => setNow(Date.now() - startedAt.current), 500);
    return () => clearInterval(id);
  }, [awaiting, ply, line]);

  const miss = (at: number) => setMisses((m) => (m.includes(at) ? m : [...m, at]));
  const forgive = (at: number) => setMisses((m) => m.filter((x) => x !== at));

  function goOn(l: Line, after: number) {
    const next = from(l, after + 1, side);
    setPly(next);
    setPhase({ kind: next >= l.moves.length ? "done" : "awaiting" });
  }

  function accept(l: Line, at: number) {
    const ms = Date.now() - startedAt.current;
    if (!replaying) times.current.set(at, ms);
    if (ms > RESPONSE_TIMEOUT_MS) miss(at);
    setLine(l);
    setPhase({ kind: "played", fen: l.moves[at].fenAfter });
    timer.current = setTimeout(() => goOn(l, at), getSettings().opponentDelayMs);
  }

  function onMove(a: string, b: string): boolean {
    if (!awaiting) return false;
    const chess = new Chess(move.fenBefore);
    let san: string;
    try {
      san = chess.move({ from: a, to: b, promotion: move.promotion ?? "q" }).san;
    } catch {
      return false;
    }
    if (a === move.from && b === move.to) {
      accept(line, ply);
      return true;
    }
    const known = others
      .get(positionKey(move.fenBefore))
      ?.find((o) => o.line.moves[o.ply].from === a && o.line.moves[o.ply].to === b);
    if (known) {
      accept(known.line, known.ply);
      return true;
    }
    miss(ply);
    if (!getSettings().forgiveIfEngineEquivalent) {
      setPhase({ kind: "wrong" });
      return false;
    }
    setPhase({ kind: "checking" });
    void moveLoss(move.fenBefore, move.san, san).then((loss) =>
      setPhase((p) =>
        p.kind !== "checking"
          ? p
          : {
              kind:
                loss !== null && loss <= getSettings().forgiveCpTolerance
                  ? "equivalent"
                  : "wrong",
            },
      ),
    );
    return false;
  }

  function continueAfterMiss() {
    if (getSettings().replayFromStartOnMiss) {
      setReplaying(true);
      setPly(from(line, 0, side));
      setPhase({ kind: "awaiting" });
    } else goOn(line, ply);
  }

  // Slips beyond the depth the user wants memorised don't count.
  const counted = misses.filter((p) => p < getSettings().maxMemorizationDepth);
  const suggested: Grade = counted.length > 0 ? "again" : "good";

  function finish(g: Grade) {
    if (graded) {
      const live =
        studies.find((s) => s.id === item.studyId)?.lines.find((l) => l.id === line.id) ??
        line;
      const due = isDue(live.sched);
      const moveTimes = { ...live.moveTimes };
      let total = 0;
      for (const [at, ms] of times.current) {
        total += ms;
        moveTimes[at] = [...(moveTimes[at] ?? []), ms].slice(-MAX_TIMES);
      }
      // Extra practice of a line that isn't due yet: a good run leaves its date
      // alone, anything else is graded as usual.
      const keep = g === "good" && !due;
      updateLine(item.studyId, {
        ...live,
        attempts: live.attempts + 1,
        misses: live.misses + (g === "again" ? 1 : 0),
        sched: keep ? live.sched : grade(live.sched, g),
        lineTimes: [...live.lineTimes, total].slice(-MAX_TIMES),
        moveTimes,
      });
      void appendReview({ grade: g, line: line.id.slice(0, 8), ...memoryOf(live.sched) });
    }
    onFinished(g === "again");
  }

  // Keyboard: 1–4 grade, Enter = suggested / continue, H = hint.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest("button, a, input") && e.key === "Enter") return;
      if (phase.kind === "done") {
        const g = e.key === "Enter" ? suggested : GRADES[Number(e.key) - 1];
        if (g) finish(g);
      } else if (phase.kind === "wrong" && e.key === "Enter") continueAfterMiss();
      else if (awaiting && e.key.toLowerCase() === "h") hint();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function hint() {
    setHintPly(ply);
    miss(ply);
  }

  const fen =
    phase.kind === "done"
      ? line.moves.at(-1)!.fenAfter
      : phase.kind === "played"
        ? phase.fen
        : phase.kind === "wrong"
          ? move.fenAfter // show the answer
          : move.fenBefore;
  const played = line.moves.slice(0, phase.kind === "done" ? undefined : ply);
  const over = now > RESPONSE_TIMEOUT_MS;

  return (
    <>
      {replaying && <p className="retry-banner">{t("drill.replaying")}</p>}
      {line.id !== item.line.id && (
        <p className="muted small center-text">{t("drill.otherLine")}</p>
      )}
      <p className="line-context">
        {played.map((m) => m.san).join(" ") || t("common.startingPosition")}
      </p>

      <Board
        fen={fen}
        orientation={orientation}
        onMove={awaiting ? onMove : undefined}
        hintSquare={awaiting && hintPly === ply ? move.from : undefined}
        arrows={
          phase.kind === "wrong" ? [[move.from, move.to, "rgba(46, 130, 60, 0.85)"]] : []
        }
      />

      <div className="drill-status" aria-live="polite">
        {(awaiting || phase.kind === "played") && (
          <div className="awaiting-row">
            <span className="turn-pill">
              {t("drill.toMove", { side: t(`side.${orientation}`) })}
            </span>
            <span className={`timer ${over ? "over" : ""}`}>
              {Math.floor(now / 1000)}s{over && t("drill.timedOut")}
            </span>
            <button
              className="hint-btn"
              disabled={!awaiting || hintPly === ply}
              onClick={hint}
            >
              {t("drill.hint")}
            </button>
          </div>
        )}

        {phase.kind === "checking" && (
          <p className="muted">{t("drill.checking")}</p>
        )}

        {phase.kind === "equivalent" && (
          <div className="wrong-block">
            <span className="result correct">{t("drill.equivalent")}</span>
            <p className="muted small center-text">{t("drill.equivalentHelp")}</p>
            <div className="row wrong-actions">
              <button onClick={() => setPhase({ kind: "wrong" })}>
                {t("drill.showAnswer")}
              </button>
              <button
                className="primary"
                autoFocus
                onClick={() => {
                  forgive(ply);
                  setPhase({ kind: "awaiting" });
                }}
              >
                {t("common.retry")}
              </button>
            </div>
          </div>
        )}

        {phase.kind === "wrong" && (
          <div className="wrong-block">
            <span className="result wrong">
              ✕ {t("drill.linePlays")} <b>{move.san}</b>
            </span>
            {move.comment && <p className="read-comment">{move.comment}</p>}
            <div className="row wrong-actions">
              <button
                title={t("drill.slipHelp")}
                onClick={() => {
                  forgive(ply);
                  goOn(line, ply);
                }}
              >
                {t("drill.slip")}
              </button>
              <button className="primary" onClick={continueAfterMiss}>
                {t("drill.continue")}
              </button>
            </div>
            <div className="wrong-links">
              <a
                className="analyze-link"
                href={lichessAnalysisUrl(played.map((m) => m.san), orientation)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("drill.analyze")}
              </a>
              <button
                className="analyze-link"
                onClick={() => onOpenRead(item.studyId, line.id)}
              >
                {t("drill.openRead")}
              </button>
            </div>
          </div>
        )}

        {phase.kind === "done" && (
          <div className="wrong-block">
            <span className={`result ${misses.length ? "wrong" : "correct"}`}>
              {misses.length ? t("drill.hadMistake") : t("drill.clean")}
            </span>
            {misses.length > 0 && counted.length === 0 && (
              <p className="muted small center-text">{t("drill.lateOnly")}</p>
            )}
            {graded ? (
              <div className="grade-row">
                {GRADES.map((g, i) => (
                  <button
                    key={g}
                    className={`grade ${g} ${g === suggested ? "suggested" : ""}`}
                    onClick={() => finish(g)}
                  >
                    {t(`grade.${g}`)}
                    <kbd>{i + 1}</kbd>
                  </button>
                ))}
              </div>
            ) : (
              <button
                className="primary big"
                onClick={() => onFinished(misses.length > 0)}
              >
                {last && misses.length === 0 ? t("drill.finish") : t("drill.nextLine")}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
