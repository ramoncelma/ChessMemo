import { useEffect, useMemo, useState } from "react";
import { normSan } from "./chessUtil";
import { isRare } from "./coverage";
import { getLichessToken } from "./settings";
import { useJobs } from "./useStudies";
import type { Line, Orientation, Study } from "./types";
import {
  ensureCacheLoaded,
  fetchExplorer,
  peekExplorer,
  type ExplorerData,
  type Source,
} from "./weights";

// How often the user gets into a chapter, in % of all their games. `pct` is null if it
// doesn't depend on the opponent; `missing` is a position that has to be looked up first.
export type Reach = { pct: number | null } | { missing: string };

// Unlike the coverage, this doesn't depend on how far the chapter's lines go, so it can be
// compared between chapters, and those that split the games between them add up.
//
// A game is in a chapter from the first reply that no other chapter has; or, if another one
// repeats its moves (an introduction), from the first point where its own lines part.
export function reach(
  lines: Line[],
  others: Line[],
  orientation: Orientation,
  look: (fen: string) => ExplorerData | undefined,
): Reach {
  const own = orientation === "white" ? "w" : "b";

  // `p` is how often this point is reached, and `asked` whether that has a reply in it.
  const walk = (group: Line[], rest: Line[], ply: number, p: number, asked: boolean): Reach => {
    const here = { pct: asked ? p * 100 : null };
    if (group.some((l) => l.moves.length <= ply)) return here;
    const next = new Map<string, Line[]>();
    for (const l of group) {
      const { san } = l.moves[ply];
      next.set(san, [...(next.get(san) ?? []), l]);
    }
    const { color, fenBefore } = group[0].moves[ply];
    const following = (san: string) => rest.filter((l) => l.moves[ply]?.san === san);

    if (color === own) {
      // Options of our own are alternatives for the same games. One that ends before any
      // reply says nothing about how often it's met.
      let best: number | null = null;
      for (const [san, g] of next) {
        const r = walk(g, following(san), ply + 1, p, asked);
        if ("missing" in r) return r;
        if (r.pct !== null) best = Math.max(best ?? 0, r.pct);
      }
      return { pct: best };
    }

    const data = look(fenBefore);
    if (!data) return { missing: fenBefore };
    const share = (san: string) =>
      data.total > 0 ? (p * (data.counts[normSan(san)] ?? 0)) / data.total : 0;
    if (next.size > 1)
      return { pct: 100 * [...next.keys()].reduce((sum, san) => sum + share(san), 0) };
    const [[san, g]] = next;
    const q = share(san);
    const left = following(san);
    if (left.length === 0 || q === 0 || isRare(q * 100)) return { pct: q * 100 };
    return walk(g, left, ply + 1, q, true);
  };
  return walk(lines, others, 0, 1, false);
}

const SOURCES = ["gm", "lichess"] as const;

// Of each chapter, by source; null while it isn't known. What the device doesn't have is
// looked up: a few positions, near the start.
export function useReach(study: Study): Record<Source, number | null>[] {
  useJobs();
  const [, refresh] = useState(0);
  const chapters = useMemo(
    () =>
      study.chapters.map((_, i) => ({
        lines: study.lines.filter((l) => l.chapterIdx === i),
        others: study.lines.filter((l) => l.chapterIdx !== i),
      })),
    [study],
  );
  const of = (source: Source) =>
    chapters.map(({ lines, others }) =>
      reach(lines, others, study.orientation, (fen) => peekExplorer(source, fen)),
    );

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      await Promise.all(SOURCES.map(ensureCacheLoaded));
      refresh((n) => n + 1);
      if (!getLichessToken()) return;
      for (const source of SOURCES)
        for (;;) {
          const gap = of(source).find((r) => "missing" in r);
          if (!gap || !("missing" in gap) || stop.signal.aborted) break;
          if (!(await fetchExplorer(source, gap.missing, { signal: stop.signal }))) break;
          refresh((n) => n + 1);
        }
    })().catch(() => {}); // no access to Lichess: another part of the screen says so
    return () => stop.abort();
  }, [chapters]);

  const [gm, lichess] = SOURCES.map((s) => of(s).map((r) => ("pct" in r ? r.pct : null)));
  return study.chapters.map((_, i) => ({ gm: gm[i], lichess: lichess[i] }));
}
