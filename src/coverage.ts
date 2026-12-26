import { getSettings } from "./settings";
import type { Line, Study } from "./types";
import type { Source } from "./weights";

// Below this (in %), a line is too rare to look up any further: 1 game in 10,000. Its
// weight is then only "less than this", but never 0, which means that nobody played it.
export const RARE_PCT = 0.01;
export const isRare = (weight: number) => weight > 0 && weight < RARE_PCT;

// Share of games (in %) that a repertoire handles to the end of its lines.
//
// A line's weight is the probability of the opponent's moves along it. Walking
// the lines as a tree: different opponent replies are disjoint, so they add up;
// different moves of our own are alternatives to the same games, so only the
// best-covered one counts. Lines repeated across chapters count once. Rare lines
// add nothing: several may carry the weight of the same earlier position.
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
      const w = weightOf(l, source)!;
      if (!m) ended = Math.max(ended, isRare(w) ? 0 : w);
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

// Which of these percentages carry the most weight: the fewest that make up three
// quarters of the total. Equal ones stand or fall together, and if that's over a third of them, nobody stands
// out by it. Unknown and rare ones never do.
export function standOut(pcts: (number | null | undefined)[]): boolean[] {
  const sorted = pcts.filter((p): p is number => !!p && !isRare(p)).sort((a, b) => b - a);
  const enough = sorted.reduce((sum, p) => sum + p, 0) * 0.75;
  let sum = 0;
  const last = sorted.find((p) => (sum += p) >= enough) ?? Infinity;
  const most = Math.max(1, Math.floor(pcts.length / 3));
  const fits = sorted.filter((p) => p >= last).length <= most;
  return pcts.map(
    (p) => pcts.length > 1 && !!p && !isRare(p) && (fits ? p >= last : p > sorted[most]),
  );
}

// A line with a single move has none by the opponent ("1. g3", an aside in a study). It's
// met whenever the user wants, so 100 % would pass it off as the most likely of all.
export const hasReply = (line: Line) => line.moves.length > 1;

export function weightOf(line: Line, source: Source): number | undefined {
  if (!hasReply(line)) return undefined;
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
