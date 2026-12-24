import type { Line } from "./types";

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
