import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { nowSrs } from "./clock";
import type { CachedEval } from "./engineCache";
import { editChapter, replaceTree, type Edit, type EditError } from "./chapterEdit";
import { mergeTrees, parsePgn } from "./pgnTree";
import { getSettings, useSettings, type Speed } from "./settings";
import { shuffled, positionKey } from "./chessUtil";
import { isDue } from "./srs";
import { getStudies, openStudies, subscribeStudies, updateStudies as update } from "./studyStore";
import { updateFromStudy } from "./studyUpdate";
import { scheduleEvals, scheduleWeights, subscribeJobs } from "./studyJobs";
import type { StudyChapter } from "./lichessStudy";
import type { Chapter, Line, Orientation, Study } from "./types";
import { weightOf } from "./coverage";
import { byLikelihood, sortBySan } from "./divergence";
import { RETRY_AFTER_MS, WEIGHTS_VERSION, type Source, type WeightsResult } from "./weights";

export type StudyActions = ReturnType<typeof useStudies>["actions"];

const sanSig = (l: Line) => l.moves.map((m) => m.san).join(" ");

const find = (id: string) => getStudies()?.find((s) => s.id === id);

// Single source of truth for the user's repertoires. Every change goes through
// `actions`; each one is applied to the latest state (never to a value captured
// by an old render), so user edits, background jobs and other tabs can't undo each
// other (see `studyStore.ts`).
export function useStudies() {
  const studies = useSyncExternalStore(subscribeStudies, getStudies);
  const settings = useSettings();
  useEffect(openStudies, []);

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

    // Chapters are known by their place, which another tab may have changed: look for the
    // one that was there when the user acted.
    const patchChapter = (id: string, idx: number, fn: (s: Study, idx: number) => Study) => {
      const seen = find(id)?.chapters[idx];
      if (!seen) return;
      patch(id, (s) => {
        const same = (c?: Chapter) => c?.pgn === seen.pgn && c.name === seen.name;
        const at = same(s.chapters[idx])
          ? idx
          : [s.chapters.findIndex(same), s.chapters.findIndex((c) => c.name === seen.name)].find(
              (i) => i >= 0,
            );
        return at === undefined ? s : fn(s, at);
      });
    };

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
        patchChapter(id, idx, (s, i) => {
          const merged = mergeTrees(parsePgn(s.chapters[i].pgn), parsePgn(pgn));
          return replaceTree(s, i, merged) ?? s;
        }),

      // Bring in what has changed in chapters of a Lichess study.
      updateFromLichess: (id: string, sources: StudyChapter[]) =>
        patch(id, (s) => updateFromStudy(s, sources)),

      // Change notes or remove moves. Says why when it can't.
      editChapter: (id: string, idx: number, edit: Edit): EditError | null => {
        const study = find(id);
        if (!study?.chapters[idx]) return "invalid";
        const next = editChapter(study, idx, edit);
        if (typeof next === "string") return next;
        patchChapter(id, idx, (s, i) => {
          const edited = s === study ? next : editChapter(s, i, edit);
          return typeof edited === "string" ? s : edited;
        });
        return null;
      },

      renameChapter: (id: string, idx: number, name: string) =>
        patchChapter(id, idx, (s, at) => ({
          ...s,
          chapters: s.chapters.map((c, i) => (i === at ? { ...c, name } : c)),
        })),

      removeChapter: (id: string, idx: number) =>
        patchChapter(id, idx, (s, at) => ({
          ...s,
          chapters: s.chapters.filter((_, i) => i !== at),
          lines: s.lines
            .filter((l) => l.chapterIdx !== at)
            .map((l) => (l.chapterIdx > at ? { ...l, chapterIdx: l.chapterIdx - 1 } : l)),
        })),

      // After practising it: its moves and its chapter stay as they are.
      updateLine: (id: string, line: Line) =>
        patchLines(
          id,
          (l) => l.id === line.id,
          (l) => ({ ...line, moves: l.moves, chapterIdx: l.chapterIdx }),
        ),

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
          find(id)?.lines.filter(rare).length ?? 0;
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
  }, []);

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
    [],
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
    [],
  );

  useEffect(() => {
    if (!studies) return;
    const run = () => {
      for (const s of getStudies() ?? []) {
        scheduleWeights(s, applyWeights);
        scheduleEvals(s, applyEvals);
      }
    };
    // Let bursts (typing a year, ticking filters, several edits) settle first.
    const timer = setTimeout(run, 2500);
    const again = setInterval(run, RETRY_AFTER_MS); // what gave up, for instance offline
    return () => {
      clearTimeout(timer);
      clearInterval(again);
    };
  }, [
    studies,
    settings.mastersSinceYear,
    settings.mastersUntilYear,
    settings.lichessSpeeds,
    settings.lichessRatings,
    settings.lichessSinceYear,
    settings.lichessUntilYear,
    settings.localEngine,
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

// The most likely first, if the user chose so; otherwise as they come.
function byChoice<T>(items: T[], lineOf: (item: T) => Line): T[] {
  const { lineOrder, weightRankingSource } = getSettings();
  if (lineOrder !== "likely") return items;
  const compare = byLikelihood(weightRankingSource);
  return items.slice().sort((a, b) => compare(lineOf(a), lineOf(b)));
}

// As a list shows them, paused ones included.
export function orderedLines(study: Study, chapterIdx?: number): Line[] {
  const lines = study.lines.filter((l) => chapterIdx === undefined || l.chapterIdx === chapterIdx);
  return byChoice(
    sortBySan(lines).sort((a, b) => a.chapterIdx - b.chapterIdx),
    (l) => l,
  );
}

export function lineItems(study: Study, chapterIdx?: number): LineItem[] {
  return orderedLines(study, chapterIdx)
    .filter((l) => !l.paused)
    .map((line) => ({ studyId: study.id, line }));
}

// What to review first: the most likely, if the user chose so; otherwise what has been due
// longest, which is what they're closest to forgetting.
export function onlyDue(items: LineItem[]): LineItem[] {
  const now = nowSrs();
  return byChoice(
    items
      .filter((it) => isDue(it.line.sched, now))
      .sort((a, b) => a.line.sched.due - b.line.sched.due),
    (it) => it.line,
  );
}

// Start with one line of a list and go on with the ones after it, then those before. If it's
// due, only through the due ones.
export function itemsFrom(study: Study, line: Line, list: Line[]): LineItem[] {
  const now = nowSrs();
  const due = isDue(line.sched, now);
  const at = list.findIndex((l) => l.id === line.id);
  const rest = [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].filter(
    (l) => !l.paused && (!due || isDue(l.sched, now)),
  );
  return [line, ...rest].map((l) => ({ studyId: study.id, line: l }));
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
