import { weightOf } from "./coverage";
import type { Line, LineMove } from "./types";
import type { Source } from "./weights";

// Lines sorted so that siblings of the same variation sit together.
export function sortBySan(lines: Line[]): Line[] {
  return lines.slice().sort((a, b) => {
    const n = Math.max(a.moves.length, b.moves.length);
    for (let i = 0; i < n; i++) {
      const x = a.moves[i]?.san ?? "";
      const y = b.moves[i]?.san ?? "";
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  });
}

// The most likely first. Where one database can't tell them apart (most lines have no
// master games), the other one does; unknown goes last, after "no games". Ties keep their order.
export function byLikelihood(source: Source): (a: Line, b: Line) => number {
  const other = source === "gm" ? "lichess" : "gm";
  const of = (l: Line, s: Source) => weightOf(l, s) ?? -1;
  return (a, b) => of(b, source) - of(a, source) || of(b, other) - of(a, other);
}

// Put lines that share their first moves one after another, the longer the shared part the
// closer. Otherwise they keep their order: each branch comes where its first line was.
export function alikeTogether(lines: Line[], ply = 0): Line[] {
  if (lines.length < 3) return lines;
  const next = new Map<string | undefined, Line[]>();
  for (const l of lines) {
    const san = l.moves[ply]?.san;
    const group = next.get(san);
    if (group) group.push(l);
    else next.set(san, [l]);
  }
  return [...next].flatMap(([san, group]) =>
    san === undefined ? group : alikeTogether(group, ply + 1),
  );
}

// The move that best tells what a chapter is about: follow its lines while most of them agree.
const TYPICAL_PLIES = 12;
export function typicalMove(lines: Line[]): LineMove | undefined {
  let group = lines;
  let last: LineMove | undefined;
  for (let ply = 0; ply < TYPICAL_PLIES; ply++) {
    const next = new Map<string, Line[]>();
    for (const l of group) {
      const san = l.moves[ply]?.san;
      if (san) next.set(san, [...(next.get(san) ?? []), l]);
    }
    const most = [...next.values()].sort((a, b) => b.length - a.length)[0];
    if (!most || most.length < lines.length * 0.6) break;
    group = most;
    last = most[0].moves[ply];
  }
  return last;
}

// For lines already in sortBySan order: how many leading plies each one shares
// with another line. The closest relative is always a neighbour, so comparing
// adjacent lines is enough.
export function sharedPrefixes(sorted: Line[]): Map<string, number> {
  const common = (a: Line | undefined, b: Line): number => {
    if (!a) return 0;
    let k = 0;
    while (k < a.moves.length && k < b.moves.length && a.moves[k].san === b.moves[k].san)
      k++;
    return k;
  };
  return new Map(
    sorted.map((l, i) => [
      l.id,
      Math.max(common(sorted[i - 1], l), common(sorted[i + 1], l)),
    ]),
  );
}
