import { rebuildLines } from "./chapterEdit";
import { linkedTo, originOf, type LichessStudy, type StudyChapter } from "./lichessStudy";
import { mergePgn } from "./merge";
import { buildLines } from "./pgn";
import { parsePgn, type PgnNode } from "./pgnTree";
import type { Chapter, Line, Study } from "./types";

// Bringing the changes in a Lichess study to the repertoire made from it. As with two
// devices, there are three copies: the chapter here, the one on Lichess now, and the one
// last taken from there. What the user changed here stays.

const signature = (l: Line) => l.moves.map((m) => m.san).join(" ");
const extendsLine = (long: string, short: string) => long.startsWith(`${short} `);

// The chapter with Lichess's changes, and its lines. Null if it can't be done.
function merged(chapter: Chapter, theirs: StudyChapter, study: Study) {
  const base = originOf(chapter);
  const origin = originOf(theirs);
  if (!base || !origin || theirs.problem) return null;
  try {
    const pgn = mergePgn(chapter.pgn, theirs.pgn, base.pgn, study.orientation, chapter.name);
    const lines = buildLines(pgn, study.orientation);
    return lines.length ? { chapter: linkedTo({ name: chapter.name, pgn }, origin), lines } : null;
  } catch {
    return null;
  }
}

const sourceKey = (c: Chapter | StudyChapter) => {
  const o = originOf(c);
  return o && `${o.study}/${o.chapter}`;
};

export interface ChapterChange {
  source: StudyChapter;
  idx: number;
  added: number;
  changed: number; // lines made longer or shorter
  removed: number;
  notes: boolean;
}
export interface UpdatePlan {
  changes: ChapterChange[];
  fresh: { source: StudyChapter; lines: number }[]; // not in the repertoire
  left: string[]; // chapters that are gone from the study or can't be used any more
}

const notesDiffer = (a: PgnNode[], b: PgnNode[]): boolean =>
  a.some((n) => {
    const other = b.find((x) => x.san === n.san);
    return (
      !!other &&
      ((n.comment ?? "") !== (other.comment ?? "") || notesDiffer(n.children, other.children))
    );
  });

export const studiesBehind = (study: Study): string[] => [
  ...new Set(study.chapters.flatMap((c) => originOf(c)?.study ?? [])),
];

export function planUpdate(study: Study, found: LichessStudy[]): UpdatePlan {
  const plan: UpdatePlan = { changes: [], fresh: [], left: [] };
  const theirs = new Map(found.flatMap((s) => s.chapters).map((c) => [sourceKey(c), c]));
  const read = new Set([...theirs.values()].map((c) => originOf(c)?.study));
  const mine = new Set(study.chapters.map(sourceKey));

  study.chapters.forEach((chapter, idx) => {
    const key = sourceKey(chapter);
    if (!key || !read.has(originOf(chapter)!.study)) return;
    const source = theirs.get(key);
    const next = source && merged(chapter, source, study);
    if (!next) return void plan.left.push(chapter.name);
    let before: string[];
    try {
      before = buildLines(chapter.pgn, study.orientation).map(signature);
    } catch {
      return;
    }
    const after = next.lines.map(signature);
    const related = (a: string, b: string) => extendsLine(a, b) || extendsLine(b, a);
    const [gone, come] = [
      before.filter((l) => !after.includes(l)),
      after.filter((l) => !before.includes(l)),
    ];
    const changed = come.filter((l) => gone.some((g) => related(l, g))).length;
    const change = {
      source,
      idx,
      added: come.length - changed,
      changed,
      removed: gone.filter((g) => !come.some((l) => related(l, g))).length,
      notes: notesDiffer(parsePgn(chapter.pgn).children, parsePgn(next.chapter.pgn).children),
    };
    if (come.length + gone.length > 0 || change.notes) plan.changes.push(change);
  });

  const known = new Set(study.lines.map(signature));
  for (const [key, source] of theirs) {
    if (!key || mine.has(key) || source.problem) continue;
    const lines = buildLines(source.pgn, study.orientation).filter(
      (l) => !known.has(signature(l)),
    ).length;
    if (lines > 0) plan.fresh.push({ source, lines });
  }
  return plan;
}

// Take these chapters of the Lichess study: update the ones made from them and add the
// others. Lines that go on longer keep their progress but are due now, as they have moves
// the user hasn't seen.
export function updateFromStudy(study: Study, sources: StudyChapter[], now = Date.now()): Study {
  let next = study;
  for (const source of sources) {
    const key = sourceKey(source);
    if (!key || source.problem) continue;
    let known = false;
    study.chapters.forEach((chapter, idx) => {
      if (sourceKey(chapter) !== key) return;
      known = true;
      const r = merged(chapter, source, study);
      if (!r) return;
      next = {
        ...next,
        chapters: next.chapters.map((c, i) => (i === idx ? r.chapter : c)),
        lines: rebuildLines(
          next.lines,
          r.lines.map((l) => ({ ...l, chapterIdx: idx })),
          idx,
        ),
      };
    });
    if (known) continue;
    const idx = next.chapters.length;
    const have = new Set(next.lines.map(signature));
    next = {
      ...next,
      chapters: [...next.chapters, { name: source.name, pgn: source.pgn }],
      lines: [
        ...next.lines,
        ...buildLines(source.pgn, study.orientation, idx).filter((l) => !have.has(signature(l))),
      ],
    };
  }
  return next === study ? study : keepProgress(study, next, now);
}

function keepProgress(before: Study, after: Study, now: number): Study {
  const ids = new Set(before.lines.map((l) => l.id));
  const have = new Set(after.lines.map(signature));
  const old = new Map(before.lines.map((l) => [signature(l), l]));
  const gone = [...old].filter(([sig]) => !have.has(sig));

  const lines = after.lines.map((l) => {
    if (ids.has(l.id)) return l;
    const sig = signature(l);
    const moved = old.get(sig); // it was in another chapter
    if (moved) return { ...moved, moves: l.moves, chapterIdx: l.chapterIdx };
    const shorter = gone
      .filter(([g]) => extendsLine(sig, g))
      .sort(([a], [b]) => b.length - a.length)[0]?.[1];
    if (!shorter) return l;
    const { attempts, misses, sched, moveTimes, paused } = shorter;
    return {
      ...l,
      attempts,
      misses,
      sched: { ...sched, due: Math.min(sched.due, now) },
      moveTimes,
      paused,
    };
  });

  // A line that several chapters have is kept in one of them. If it's gone from that one,
  // it goes on in another.
  const missing = new Map(gone);
  after.chapters.forEach((c, chapterIdx) => {
    if (missing.size === 0) return;
    try {
      for (const { moves } of buildLines(c.pgn, after.orientation)) {
        const sig = moves.map((m) => m.san).join(" ");
        const line = missing.get(sig);
        if (line) lines.push({ ...line, moves, chapterIdx });
        missing.delete(sig);
      }
    } catch {
      // unreadable: it can't have any
    }
  });
  return { ...after, lines };
}
