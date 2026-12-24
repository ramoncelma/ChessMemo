import { getSettings } from "./settings";
import type { Line, Study } from "./types";
import type { Source } from "./weights";

// Share of games (in %) that a repertoire handles to the end of its lines.
//
// A line's weight is the probability of the opponent's moves along it. Walking
// the lines as a tree: different opponent replies are disjoint, so they add up;
// different moves of our own are alternatives to the same games, so only the
// best-covered one counts. Lines repeated across chapters count once.
export function coverage(
  lines: Line[],
  orientation: Study["orientation"],
  source: Source,
): number | null {
  const usable = lines.filter(
    (l) => !l.paused && weightOf(l, source) !== undefined,
  );
  if (usable.length === 0) return null;
  const own = orientation === "white" ? "w" : "b";

  const walk = (group: Line[], ply: number): number => {
    let ended = 0;
    const next = new Map<string, Line[]>();
    for (const l of group) {
      const m = l.moves[ply];
      if (!m) ended = Math.max(ended, weightOf(l, source)!);
      else next.set(m.san, [...(next.get(m.san) ?? []), l]);
    }
    if (next.size === 0) return ended;
    const parts = [...next.values()].map((g) => walk(g, ply + 1));
    const color = [...next.values()][0][0].moves[ply].color;
    const total =
      color === own ? Math.max(...parts) : parts.reduce((a, b) => a + b, 0);
    return Math.max(ended, total);
  };
  return Math.min(100, walk(usable, 0));
}

export function weightOf(line: Line, source: Source): number | undefined {
  return source === "gm" ? line.weight : line.weightLichess;
}

export function formatPct(pct: number): string {
  const fmt = new Intl.NumberFormat(getSettings().lang, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return pct > 0 && pct < 0.1 ? `<${fmt.format(0.001)}` : fmt.format(pct / 100);
}
