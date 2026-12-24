import { linkedTo, originOf } from "./lichessStudy";
import { buildLines } from "./pgn";
import { parsePgn, treeToPgn, type PgnNode, type PgnTree } from "./pgnTree";
import type { Line, Study } from "./types";

// Changes to a chapter's moves and notes. The PGN is rewritten and the lines are
// derived from it again; those that still exist keep their progress.

const signature = (moves: { san: string }[]) => moves.map((m) => m.san).join(" ");

// A line cut short was already known as part of longer ones: start from the
// weakest of those rather than from zero.
function shortened(line: Line, old: Line[]): Line {
  const sig = `${signature(line.moves)} `;
  const longer = old.filter((l) => signature(l.moves).startsWith(sig));
  if (longer.length === 0) return line;
  const weakest = longer.reduce((a, b) =>
    b.sched.level < a.sched.level ||
    (b.sched.level === a.sched.level && b.sched.due < a.sched.due)
      ? b
      : a,
  );
  return {
    ...line,
    attempts: weakest.attempts,
    misses: weakest.misses,
    sched: weakest.sched,
    paused: longer.every((l) => l.paused),
    moveTimes: Object.fromEntries(
      Object.entries(weakest.moveTimes).filter(([ply]) => Number(ply) < line.moves.length),
    ),
  };
}

// Replace a chapter's tree. Null if it would leave the chapter without lines.
export function replaceTree(study: Study, idx: number, tree: PgnTree): Study | null {
  const chapter = study.chapters[idx];
  const pgn = treeToPgn(tree, chapter.name);
  const built = buildLines(pgn, study.orientation, idx);
  if (built.length === 0) return null;

  return {
    ...study,
    chapters: study.chapters.map((c, i) => (i === idx ? linkedTo({ ...c, pgn }, originOf(c)) : c)),
    lines: rebuildLines(study.lines, built, idx),
  };
}

// Put the lines just built from a chapter's PGN in place of the ones it had,
// carrying over their progress.
export function rebuildLines(lines: Line[], built: Line[], idx: number): Line[] {
  const old = lines.filter((l) => l.chapterIdx === idx);
  const others = lines.filter((l) => l.chapterIdx !== idx);
  const known = new Map(old.map((l) => [signature(l.moves), l]));
  const elsewhere = new Set(others.map((l) => signature(l.moves)));
  return [
    ...others,
    ...built.flatMap((l) => {
      const sig = signature(l.moves);
      const same = known.get(sig);
      if (same) return [{ ...same, moves: l.moves }];
      // Each line is trained once, even if two chapters contain it.
      return elsewhere.has(sig) ? [] : [shortened(l, old)];
    }),
  ];
}

export type Edit = (tree: PgnTree) => PgnTree;
export type EditError = "last" | "invalid";

export function editChapter(study: Study, idx: number, edit: Edit): Study | EditError {
  let tree: PgnTree;
  try {
    tree = parsePgn(study.chapters[idx].pgn);
  } catch {
    return "invalid";
  }
  return replaceTree(study, idx, edit(tree)) ?? "last";
}

// Rebuild the nodes along a path of moves, applying `fn` to the last one.
// Returning null removes that move and everything after it.
function mapAt(
  nodes: PgnNode[],
  [san, ...rest]: string[],
  fn: (n: PgnNode) => PgnNode | null,
): PgnNode[] {
  return nodes.flatMap((n) => {
    if (n.san !== san) return [n];
    if (rest.length > 0) return [{ ...n, children: mapAt(n.children, rest, fn) }];
    return fn(n) ?? [];
  });
}

export const setNote =
  (sans: string[], note: string): Edit =>
  (tree) => ({
    ...tree,
    children: mapAt(tree.children, sans, (n) => ({
      ...n,
      comment: note.replace(/\s+/g, " ").trim() || undefined,
    })),
  });

export const removeFrom =
  (sans: string[]): Edit =>
  (tree) => ({ ...tree, children: mapAt(tree.children, sans, () => null) });

// Remove a complete line: only the moves no other line needs.
export const removeLine =
  (sans: string[]): Edit =>
  (tree) => {
    let nodes = tree.children;
    let cut = 1;
    sans.forEach((san, i) => {
      if (nodes.length > 1) cut = i + 1;
      nodes = nodes.find((n) => n.san === san)?.children ?? [];
    });
    // Not a leaf (any more): other lines continue from here.
    return nodes.length > 0 ? tree : removeFrom(sans.slice(0, cut))(tree);
  };
