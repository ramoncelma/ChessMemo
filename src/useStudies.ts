import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nowSrs } from "./clock";
import type { CachedEval } from "./engineCache";
import { buildLines } from "./pgn";
import { mergeTrees, parsePgn, treeToPgn } from "./pgnTree";
import { useSettings, type Speed } from "./settings";
import { shuffled, positionKey } from "./chessUtil";
import { isDue } from "./srs";
import { loadStudies, saveStudies } from "./storage";
import { scheduleEvals, scheduleWeights, subscribeJobs } from "./studyJobs";
import type { Chapter, Line, Orientation, Study } from "./types";
import { weightOf } from "./coverage";
import { WEIGHTS_VERSION, type Source, type WeightsResult } from "./weights";

export type StudyActions = ReturnType<typeof useStudies>["actions"];

const sanSig = (l: Line) => l.moves.map((m) => m.san).join(" ");

// Single source of truth for the user's repertoires. Every change goes through
// `actions`; each one is applied to the latest state (never to a value captured
// by an old render), so user edits and background jobs can't undo each other.
export function useStudies() {
  const [studies, setStudies] = useState<Study[] | null>(null);
  const latest = useRef<Study[]>([]);
  const settings = useSettings();

  useEffect(() => {
    let alive = true;
    void loadStudies().then((s) => {
      if (!alive) return;
      latest.current = s;
      setStudies(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const update = useCallback((fn: (prev: Study[]) => Study[]) => {
    const next = fn(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    setStudies(next);
    void saveStudies(next);
  }, []);

  const actions = useMemo(() => {
    const patch = (id: string, fn: (s: Study) => Study) =>
      update((all) => all.map((s) => (s.id === id ? fn(s) : s)));
    const patchLines = (
      id: string,
      match: (l: Line) => boolean,
      fn: (l: Line) => Line,
    ) =>
      patch(id, (s) => ({
        ...s,
        lines: s.lines.map((l) => (match(l) ? fn(l) : l)),
      }));

    return {
      addStudy: (study: Study) => update((all) => [...all, study]),
      removeStudy: (id: string) => update((all) => all.filter((s) => s.id !== id)),
      renameStudy: (id: string, name: string) => patch(id, (s) => ({ ...s, name })),
      setCategories: (id: string, categories: Speed[]) =>
        patch(id, (s) => ({ ...s, categories })),

      // Append chapters. Lines the study already trains are not duplicated.
      addChapters: (id: string, chapters: { chapter: Chapter; lines: Line[] }[]) =>
        patch(id, (s) => {
          const seen = new Set(s.lines.map(sanSig));
          const lines = [...s.lines];
          chapters.forEach(({ lines: more }, i) => {
            for (const l of more) {
              if (seen.has(sanSig(l))) continue;
              seen.add(sanSig(l));
              lines.push({ ...l, chapterIdx: s.chapters.length + i });
            }
          });
          return {
            ...s,
            chapters: [...s.chapters, ...chapters.map((c) => c.chapter)],
            lines,
          };
        }),

      // Overlay a PGN onto a chapter: the trees are merged, known lines keep
      // their progress and new ones start fresh. Callers validate the PGN.
      addToChapter: (id: string, idx: number, pgn: string) =>
        patch(id, (s) => {
          const chapter = s.chapters[idx];
          if (!chapter) return s;
          const merged = treeToPgn(
            mergeTrees(parsePgn(chapter.pgn), parsePgn(pgn)),
            chapter.name,
          );
          const known = new Map(
            s.lines.filter((l) => l.chapterIdx === idx).map((l) => [sanSig(l), l]),
          );
          return {
            ...s,
            chapters: s.chapters.map((c, i) => (i === idx ? { ...c, pgn: merged } : c)),
            lines: [
              ...s.lines.filter((l) => l.chapterIdx !== idx),
              ...buildLines(merged, s.orientation, idx).map((l) => {
                const old = known.get(sanSig(l));
                return old ? { ...old, moves: l.moves } : l;
              }),
            ],
          };
        }),

      renameChapter: (id: string, idx: number, name: string) =>
        patch(id, (s) => ({
          ...s,
          chapters: s.chapters.map((c, i) => (i === idx ? { ...c, name } : c)),
        })),

      removeChapter: (id: string, idx: number) =>
        patch(id, (s) => ({
          ...s,
          chapters: s.chapters.filter((_, i) => i !== idx),
          lines: s.lines
            .filter((l) => l.chapterIdx !== idx)
            .map((l) => (l.chapterIdx > idx ? { ...l, chapterIdx: l.chapterIdx - 1 } : l)),
        })),

      updateLine: (id: string, line: Line) =>
        patchLines(id, (l) => l.id === line.id, () => line),

      setPaused: (id: string, lineId: string, paused: boolean) =>
        patchLines(id, (l) => l.id === lineId, (l) => ({ ...l, paused })),

      // Pause lines rarer than the threshold (in %). Unknown weights are left
      // alone. Returns how many lines were paused.
      pauseRare: (id: string, idx: number, minPct: number, source: Source) => {
        const rare = (l: Line) => {
          const w = weightOf(l, source);
          return l.chapterIdx === idx && !l.paused && w !== undefined && w < minPct;
        };
        const n =
          latest.current.find((s) => s.id === id)?.lines.filter(rare).length ?? 0;
        if (n > 0) patchLines(id, rare, (l) => ({ ...l, paused: true }));
        return n;
      },

      resumeChapter: (id: string, idx: number) =>
        patchLines(
          id,
          (l) => l.chapterIdx === idx && !!l.paused,
          (l) => ({ ...l, paused: false }),
        ),

      // Vacation ended: whatever would have come due during it moves forward by
      // the time away, so there's no pile-up on return.
      endVacation: (startedAt: number) => {
        const away = Date.now() - startedAt;
        update((all) =>
          all.map((s) => ({
            ...s,
            lines: s.lines.map((l) =>
              l.sched.due > startedAt && (l.sched.lastReview ?? 0) < startedAt
                ? { ...l, sched: { ...l.sched, due: l.sched.due + away } }
                : l,
            ),
          })),
        );
      },

      // Forget stored Stockfish scores / weight stamps so they're computed again.
      resetEvals: () =>
        update((all) =>
          all.map((s) => ({
            ...s,
            lines: s.lines.map((l) => ({
              ...l,
              evalCp: undefined,
              evalMate: undefined,
              evalDepth: undefined,
              evalNotCached: undefined,
            })),
          })),
        ),
      resetWeights: () =>
        update((all) => all.map((s) => ({ ...s, weightsVersion: undefined }))),
    };
  }, [update]);

  // --- Background jobs -------------------------------------------------------------

  const applyWeights = useCallback(
    (id: string, r: WeightsResult) =>
      update((all) =>
        all.map((s) => {
          if (s.id !== id) return s;
          const sameFilters = s.lichessFiltersSignature === r.signature;
          return {
            ...s,
            // The numbers now belong to these filters even if some are missing.
            lichessFiltersSignature: r.signature,
            weightsVersion: r.completed ? WEIGHTS_VERSION : undefined,
            lines: s.lines.map((l) => {
              const w = r.lines.get(l.id);
              if (!w) return l;
              // Couldn't be fetched: keep the old value only if comparable.
              const old = sameFilters ? l : undefined;
              return {
                ...l,
                weight: w.weight ?? old?.weight,
                weightLichess: w.weightLichess ?? old?.weightLichess,
                gmWdb: w.gmWdb ?? old?.gmWdb,
                lichessWdb: w.lichessWdb ?? old?.lichessWdb,
              };
            }),
          };
        }),
      ),
    [update],
  );

  const applyEvals = useCallback(
    (id: string, evals: Map<string, CachedEval>) =>
      update((all) => {
        const study = all.find((s) => s.id === id);
        const news = study?.lines.some((l) => {
          const e = evals.get(l.id);
          return e && (e.cp !== l.evalCp || e.mate !== l.evalMate || e.notCached !== !!l.evalNotCached);
        });
        if (!news) return all;
        return all.map((s) =>
          s.id !== id
            ? s
            : {
                ...s,
                lines: s.lines.map((l) => {
                  const e = evals.get(l.id);
                  return e
                    ? {
                        ...l,
                        evalCp: e.cp,
                        evalMate: e.mate,
                        evalDepth: e.depth,
                        evalNotCached: e.notCached || undefined,
                      }
                    : l;
                }),
              },
        );
      }),
    [update],
  );

  useEffect(() => {
    if (!studies) return;
    const run = () => {
      for (const s of latest.current) {
        scheduleWeights(s, applyWeights);
        scheduleEvals(s, applyEvals);
      }
    };
    // Let bursts (typing a year, ticking filters, several edits) settle first.
    const timer = setTimeout(run, 2500);
    return () => clearTimeout(timer);
  }, [
    studies,
    settings.mastersSinceYear,
    settings.mastersUntilYear,
    settings.lichessSpeeds,
    settings.lichessRatings,
    settings.lichessSinceYear,
    settings.lichessUntilYear,
    applyWeights,
    applyEvals,
  ]);

  return { studies, actions };
}

// Re-render on background-job progress.
export function useJobs(): void {
  const [, bump] = useState(0);
  useEffect(() => {
    const off = subscribeJobs(() => bump((n) => n + 1));
    return () => {
      off();
    };
  }, []);
}

// --- Practice queues -----------------------------------------------------------------
// Paused lines never enter practice. Read-mode screens use `study.lines` directly.

export interface LineItem {
  studyId: string;
  line: Line;
}

export function lineItems(study: Study, chapterIdx?: number): LineItem[] {
  return study.lines
    .filter((l) => !l.paused && (chapterIdx === undefined || l.chapterIdx === chapterIdx))
    .map((line) => ({ studyId: study.id, line }));
}

export function onlyDue(items: LineItem[]): LineItem[] {
  const now = nowSrs();
  return items
    .filter((it) => isDue(it.line.sched, now))
    .sort((a, b) => a.line.sched.due - b.line.sched.due);
}

export interface PositionItem {
  studyId: string;
  lineId: string;
  orientation: Orientation;
  fenBefore: string;
  // Every move the repertoire plays here; any of them is a right answer.
  answers: { from: string; to: string; promotion?: string; san: string }[];
}

// Random positions (after 3+ plies) where it's the trainee's turn.
export function buildPositions(
  study: Study,
  items: LineItem[],
  limit = 20,
): PositionItem[] {
  const want = study.orientation === "white" ? "w" : "b";
  const byPosition = new Map<string, PositionItem>();
  for (const { line } of items) {
    line.moves.forEach((m, i) => {
      if (m.color !== want || i < 3) return;
      const key = positionKey(m.fenBefore);
      const item = byPosition.get(key) ?? {
        studyId: study.id,
        lineId: line.id,
        orientation: study.orientation,
        fenBefore: m.fenBefore,
        answers: [],
      };
      if (!item.answers.some((a) => a.san === m.san))
        item.answers.push({ from: m.from, to: m.to, promotion: m.promotion, san: m.san });
      byPosition.set(key, item);
    });
  }
  return shuffled([...byPosition.values()]).slice(0, limit);
}
