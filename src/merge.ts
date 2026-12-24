import { rebuildLines } from "./chapterEdit";
import { linkedTo, originOf } from "./lichessStudy";
import { buildLines } from "./pgn";
import { mergeTrees, parsePgn, treeToPgn, type PgnNode } from "./pgnTree";
import type { Chapter, Line, Orientation, Study } from "./types";

// Combining two devices' repertoires. `base` is the copy both started from: what
// it has and one side lacks was deleted there, and what differs from it on one
// side was changed there. Without a base nothing can be told apart from new, so
// everything is kept.
//
// A deletion wins over practising on the other device, but not over adding moves
// or notes to what was deleted.

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// One value, from whichever side changed it. If both did, the first.
function pick<T>(a: T, b: T, base: T | undefined): T {
  return base !== undefined && same(a, base) ? b : a;
}

// Plain objects, key by key.
export function mergeFields<T extends object>(a: T, b: T, base?: Partial<T>): T {
  return Object.fromEntries(
    Object.entries(a).map(([k, v]) => {
      const key = k as keyof T;
      return [k, key in b && base ? pick<unknown>(v, b[key], base[key]) : v];
    }),
  ) as T;
}

// Lists of items with an id.
export function mergeLists<T extends { id: string }>(a: T[], b: T[], base: T[] = []): T[] {
  const [inA, inB, old] = [a, b, base].map((l) => new Map(l.map((x) => [x.id, x])));
  const kept = (x: T) => !old.has(x.id) || !same(x, old.get(x.id));
  return [
    ...a.flatMap((x) => {
      const other = inB.get(x.id);
      return other ? [pick(x, other, old.get(x.id))] : kept(x) ? [x] : [];
    }),
    ...b.filter((x) => !inA.has(x.id) && kept(x)),
  ];
}

// --- Moves ------------------------------------------------------------------------

const find = (nodes: PgnNode[], san: string) => nodes.find((n) => n.san === san);
const note = (n: PgnNode) => n.comment ?? "";

// Moves or notes that weren't there before. Moves taken away don't count.
const extended = (now: PgnNode[], before: PgnNode[]): boolean =>
  now.some((n) => {
    const old = find(before, n.san);
    return !old || note(n) !== note(old) || extended(n.children, old.children);
  });

function mergeNodes(a: PgnNode[], b: PgnNode[], base: PgnNode[]): PgnNode[] {
  const kept = (n: PgnNode) => {
    const old = find(base, n.san);
    return !old || extended([n], [old]);
  };
  return [
    ...a.flatMap((n) => {
      const other = find(b, n.san);
      if (!other) return kept(n) ? [n] : [];
      const old = find(base, n.san);
      const text =
        !old || (note(n) !== note(old) && note(other) !== note(old))
          ? note(n) || note(other)
          : pick(note(n), note(other), note(old));
      return [
        {
          ...n,
          comment: text || undefined,
          children: mergeNodes(n.children, other.children, old?.children ?? []),
        },
      ];
    }),
    ...b.filter((n) => !find(a, n.san) && kept(n)),
  ];
}

export function mergePgn(
  a: string,
  b: string,
  base: string | undefined,
  side: Orientation,
  name: string,
): string {
  if (a === b || b === base) return a;
  if (a === base) return b;
  try {
    const [ta, tb] = [parsePgn(a), parsePgn(b)];
    const old = base === undefined ? [] : parsePgn(base).children;
    const merged = treeToPgn(
      { ...ta, children: mergeNodes(ta.children, tb.children, old) },
      name,
    );
    // Each side deleted what the other kept: better too much than nothing.
    return buildLines(merged, side).length > 0
      ? merged
      : treeToPgn(mergeTrees(ta, tb), name);
  } catch {
    return a; // unreadable on one side
  }
}

// --- Chapters -----------------------------------------------------------------------

// Chapters have no id. For each of `from`, its counterpart in `to` (or -1): the one
// with the same moves, else with lines in common, else with the same name.
function matchChapters(from: Study, to: Study): number[] {
  const out = from.chapters.map(() => -1);
  const home = new Map(to.lines.map((l) => [l.id, l.chapterIdx]));
  const shares = from.chapters.map(() => new Set<number>());
  for (const l of from.lines) {
    const there = home.get(l.id);
    if (there !== undefined) shares[l.chapterIdx]?.add(there);
  }
  const tests: ((i: number, j: number) => boolean)[] = [
    (i, j) => from.chapters[i].pgn === to.chapters[j].pgn,
    (i, j) => shares[i].has(j),
    (i, j) => from.chapters[i].name === to.chapters[j].name,
  ];
  for (const test of tests)
    out.forEach((found, i) => {
      if (found < 0) out[i] = to.chapters.findIndex((_, j) => !out.includes(j) && test(i, j));
    });
  return out;
}

function chapterExtended(now: Chapter, before: Chapter): boolean {
  if (now.pgn === before.pgn) return false;
  try {
    return extended(parsePgn(now.pgn).children, parsePgn(before.pgn).children);
  } catch {
    return true;
  }
}

function studyExtended(now: Study, before: Study): boolean {
  return matchChapters(now, before).some(
    (k, i) => k < 0 || chapterExtended(now.chapters[i], before.chapters[k]),
  );
}

// --- Repertoires ----------------------------------------------------------------------

const lineSig = (l: Line) => l.moves.map((m) => m.san).join(" ");

// Of two copies of a line keep the one practised last.
function moreRecent(a: Line, b: Line): Line {
  const at = a.sched.lastReview ?? 0;
  const bt = b.sched.lastReview ?? 0;
  return bt > at || (bt === at && b.attempts > a.attempts) ? b : a;
}

function mergeStudy(a: Study, b: Study, base?: Study): Study {
  const none = (s: Study) => s.chapters.map(() => -1);
  const [oldA, oldB] = [a, b].map((s) => (base ? matchChapters(s, base) : none(s)));
  const direct = matchChapters(a, b);
  const pairs = a.chapters.map((_, i) =>
    oldA[i] >= 0
      ? oldB.indexOf(oldA[i])
      : direct[i] >= 0 && oldB[direct[i]] < 0
        ? direct[i]
        : -1,
  );

  const chapters: Chapter[] = [];
  const rebuild: number[] = [];
  const toA = none(a); // where each chapter ends up; -1 if it was deleted
  const toB = none(b);
  a.chapters.forEach((ch, i) => {
    const j = pairs[i];
    const old = base?.chapters[oldA[i]];
    if (j < 0) {
      if (!old || chapterExtended(ch, old)) toA[i] = chapters.push(ch) - 1;
      return;
    }
    const other = b.chapters[j];
    const name = pick(ch.name, other.name, old?.name);
    const pgn = mergePgn(ch.pgn, other.pgn, old?.pgn, a.orientation, name);
    const [oa, ob] = [originOf(ch), originOf(other)];
    const origin = oa && ob ? pick(oa, ob, old && originOf(old)) : (oa ?? ob);
    toA[i] = toB[j] = chapters.push(linkedTo({ name, pgn }, origin)) - 1;
    if (ch.pgn !== other.pgn) rebuild.push(toA[i]);
  });
  b.chapters.forEach((ch, j) => {
    if (pairs.includes(j)) return;
    const old = base?.chapters[oldB[j]];
    if (!old || chapterExtended(ch, old)) toB[j] = chapters.push(ch) - 1;
  });
  // Between them they deleted every chapter: better too much than nothing.
  if (chapters.length === 0 && base) return mergeStudy(a, b);

  const lines = new Map<string, Line>();
  const oldLines = new Map(base?.lines.map((l) => [l.id, l]));
  const add = (l: Line, chapterIdx: number) => {
    if (chapterIdx < 0) return;
    const k = `${chapterIdx}|${lineSig(l)}`;
    const mine = lines.get(k);
    if (!mine) return void lines.set(k, { ...l, chapterIdx });
    const old = oldLines.get(mine.id) ?? oldLines.get(l.id);
    lines.set(k, {
      ...moreRecent(mine, l),
      chapterIdx,
      id: mine.id,
      paused: old ? pick(!!mine.paused, !!l.paused, !!old.paused) : moreRecent(mine, l).paused,
    });
  };
  for (const l of a.lines) add(l, toA[l.chapterIdx] ?? 0);
  for (const l of b.lines) add(l, toB[l.chapterIdx] ?? 0);

  let all = [...lines.values()];
  for (const idx of rebuild) {
    try {
      all = rebuildLines(all, buildLines(chapters[idx].pgn, a.orientation, idx), idx);
    } catch {
      // unreadable PGN: keep the lines both had
    }
  }
  return {
    ...b,
    ...a,
    name: pick(a.name, b.name, base?.name),
    categories: pick(a.categories, b.categories, base?.categories),
    chapters,
    lines: all,
  };
}

export function mergeStudies(a: Study[], b: Study[], base: Study[] = []): Study[] {
  const [inA, inB, old] = [a, b, base].map((l) => new Map(l.map((s) => [s.id, s])));
  const kept = (s: Study) => {
    const before = old.get(s.id);
    return !before || studyExtended(s, before);
  };
  return [
    ...a.flatMap((s) => {
      const other = inB.get(s.id);
      return other ? [mergeStudy(s, other, old.get(s.id))] : kept(s) ? [s] : [];
    }),
    ...b.filter((s) => !inA.has(s.id) && kept(s)),
  ];
}
