import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { normSan, positionKey } from "./chessUtil";
import { hasReply, isRare, weightOf } from "./coverage";
import { getLichessToken } from "./settings";
import { coverageReady } from "./studyJobs";
import { getStudies } from "./studyStore";
import { useJobs } from "./useStudies";
import type { Line, Orientation, Study } from "./types";
import {
  ensureCacheLoaded,
  fetchExplorer,
  peekExplorer,
  filtersSignature,
  type ExplorerData,
  type Source,
} from "./weights";

// How the user's games with one colour are shared out between the repertoires for it, or
// between their chapters. Each game counts once, so the shares add up: to 100 % if every
// reply has an answer.
//
// The lines are walked as one tree, joining those that reach a position in another order. A game belongs to whoever has most of the lines at the
// last point where it's still in the tree, so mentioning another chapter's moves in passing
// doesn't take its games. The coverage can't do this: it's lower the longer the lines are.

export interface Share {
  games: number; // % of all the games with that colour
  toEnd: number; // % of all the games: those it follows to the end of a line
}
export interface Shares<T> {
  of: Map<T, Share>; // whoever isn't here only repeats moves that count elsewhere
  missing?: string; // a position to look up before the figures can be trusted
}

// Of our own moves in a position, one with fewer lines than this part of the main one's is an
// aside. Otherwise it's an alternative, and they share the games equally.
const ASIDE = 1 / 4;

// Games (in %) that aren't worth another request to share out more finely: they go whole.
const TOO_FEW = 0.1;

// A reply by the opponent that no line answers.
export interface Gap {
  path: string[]; // the moves before it
  san: string;
  before: string; // the position it's played in
  fen: string; // after it
  share: number; // % of the games in that position
  games: number; // % of all the games: how often the user would meet it
}

// The position after a move, or null if it can't be played there.
const played = new Map<string, string | null>();
function after(fen: string, san: string): string | null {
  const key = `${fen} ${san}`;
  let to = played.get(key);
  if (to === undefined) {
    try {
      const chess = new Chess(fen);
      chess.move(san);
      to = chess.fen();
    } catch {
      to = null;
    }
    played.set(key, to);
  }
  return to;
}

// A line at one of its positions: `ply` moves have been played.
interface At {
  line: Line;
  ply: number;
}

const keys = new WeakMap<Line, string[]>();
// The position after each move of a line.
function keysOf(line: Line): string[] {
  let k = keys.get(line);
  if (!k) keys.set(line, (k = line.moves.map((m) => positionKey(m.fenAfter))));
  return k;
}

export function shareOut<T>(
  lines: Line[],
  ownerOf: (line: Line) => T,
  opts: {
    orientation: Orientation;
    source: Source;
    look: (fen: string) => ExplorerData | undefined;
    // What to do with games where nobody has over half of the lines: give them to whoever has
    // most, or leave them out.
    always: boolean;
    // Called for each reply without an answer. Then the walk goes through every line, as far
    // as what's known allows, and nothing is worked out about how far they're followed.
    onGap?: (gap: Gap, to: T | undefined) => void;
  },
): Shares<T> {
  const { source, look, always, onGap } = opts;
  const own = opts.orientation === "white" ? "w" : "b";
  const out: Shares<T> = { of: new Map() };
  const add = (to: T | undefined, games: number, toEnd: number) => {
    if (to === undefined) return;
    const s = out.of.get(to) ?? { games: 0, toEnd: 0 };
    out.of.set(to, { games: s.games + games * 100, toEnd: s.toEnd + toEnd * 100 });
  };
  const owner = (group: At[], before: T | undefined): T | undefined => {
    const count = new Map<T, number>();
    for (const { line } of group) count.set(ownerOf(line), (count.get(ownerOf(line)) ?? 0) + 1);
    const [[most, n]] = [...count].sort((a, b) => b[1] - a[1]);
    return n > group.length / 2 || (always && before === undefined) ? most : before;
  };

  // Every line through a position, whatever the order of the moves that led to it.
  const through = new Map<string, At[]>();
  for (const line of lines)
    for (const [i, key] of keysOf(line).entries()) {
      const at = through.get(key);
      if (!at) through.set(key, [{ line, ply: i + 1 }]);
      else if (at[at.length - 1].line !== line) at.push({ line, ply: i + 1 });
    }
  // Up to where each line goes through positions that others have too.
  const shared = new Map<Line, number>();
  for (const at of through.values())
    if (at.some((x) => ownerOf(x.line) !== ownerOf(at[0].line)))
      for (const { line, ply } of at) shared.set(line, Math.max(ply, shared.get(line) ?? 0));
  const byMove = (group: At[]) => {
    const next = new Map<string, At[]>();
    for (const { line, ply } of group) {
      const san = line.moves[ply]?.san;
      if (san && !next.has(san)) next.set(san, through.get(keysOf(line)[ply])!);
    }
    return next;
  };
  const playedShare = (data: ExplorerData, san: string) =>
    data.total > 0 ? (data.counts[normSan(san)] ?? 0) / data.total : 0;

  // How often the opponent plays the moves of a line up to a point.
  const chance = ({ line, ply }: At): number => {
    let p = 1;
    for (const m of line.moves.slice(0, ply)) {
      if (m.color === own || p === 0) continue;
      const data = look(m.fenBefore);
      if (!data) {
        out.missing ??= m.fenBefore;
        return 0;
      }
      p *= playedShare(data, m.san);
    }
    return p;
  };

  // From a position on, the part of the games that some lines follow to the end. As in
  // `coverage`: replies add up, and of our own options the best one counts.
  const followed = (group: At[]): number => {
    const known = group.flatMap((at) => {
      const w = weightOf(at.line, source);
      if (!w || isRare(w)) return [];
      const before = chance(at);
      return before > 0 ? [{ ...at, w: Math.min(1, w / 100 / before) }] : [];
    });
    const walk = (some: typeof known): number => {
      let ended = 0;
      const next = new Map<string, typeof known>();
      for (const k of some) {
        const m = k.line.moves[k.ply];
        if (!m) ended = Math.max(ended, k.w);
        else next.set(m.san, [...(next.get(m.san) ?? []), { ...k, ply: k.ply + 1 }]);
      }
      if (next.size === 0) return ended;
      const mine = [...next.values()][0][0];
      const parts = [...next.values()].map(walk);
      const total =
        mine.line.moves[mine.ply - 1].color === own
          ? Math.max(...parts)
          : parts.reduce((x, y) => x + y, 0);
      return Math.max(ended, total);
    };
    return Math.min(1, walk(known));
  };

  // `p`: how often this position is reached, and `part`: how much of that is left after
  // sharing it between our own alternatives. `asked`: the opponent has moved already.
  // `done`: who has had a line end on the way, and so follows to the end all their games
  // from there on.
  const walk = (
    group: At[],
    p: number,
    part: number,
    asked: boolean,
    done: T[],
    to: T | undefined,
    path: string[],
  ): void => {
    if (out.missing) return;
    const games = p * part;
    // Of `share`, what `who` follows to the end with their lines of the group.
    const toEnd = (who: T | undefined, some: At[], share: number) => {
      if (who === undefined || share === 0 || onGap) return 0;
      if (done.includes(who)) return share;
      return share * followed(some.filter((at) => ownerOf(at.line) === who));
    };
    // Not looked up any further. Whoever is here has a share, if only of 0.
    const few = (who: T | undefined, some: At[], share: number) => {
      for (const at of some) add(ownerOf(at.line), 0, 0);
      add(who, share, toEnd(who, some, share));
    };
    const first = ownerOf(group[0].line);
    const alone = (at: At) =>
      ownerOf(at.line) === first && at.ply >= (shared.get(at.line) ?? 0);
    if (asked && !onGap && group.every(alone))
      return add(first, games, toEnd(first, group, games));
    if (asked)
      done = [...done, ...group.filter((at) => at.line.moves.length <= at.ply).map((at) => ownerOf(at.line))];
    const next = byMove(group);
    // The limit is for lines that repeat positions.
    if (next.size === 0 || path.length > 80)
      return asked ? add(to, games, toEnd(to, group, games)) : undefined;
    if (asked && games * 100 < TOO_FEW) return few(owner(group, to), group, games);
    const going = group.find((at) => at.line.moves.length > at.ply)!;
    const { color, fenBefore } = going.line.moves[going.ply];

    if (color === own) {
      const most = Math.max(...[...next.values()].map((g) => g.length));
      const real = [...next.values()].filter((g) => g.length >= most * ASIDE);
      const asides = [...next.values()].filter((g) => g.length < most * ASIDE);
      const before = new Map(out.of);
      for (const [san, g] of next)
        if (real.includes(g))
          walk(g, p, part / real.length, asked, done, asked ? owner(g, to) : to, [...path, san]);
      // An aside gets no games, but the user may well follow it to the end: of our own
      // options, the best covered counts.
      for (const g of asked ? asides : [])
        for (const who of new Set(g.map((at) => ownerOf(at.line)))) {
          const [was, is] = [before.get(who), out.of.get(who)];
          if (!is) continue;
          const share = (is.games - (was?.games ?? 0)) / 100;
          const end = (is.toEnd - (was?.toEnd ?? 0)) / 100;
          add(who, 0, Math.max(0, toEnd(who, g, share) - end));
        }
      return;
    }

    const data = look(fenBefore);
    if (!data) {
      if (!onGap) out.missing = fenBefore;
      return;
    }
    const answered = new Set([...next.keys()].map(normSan));
    for (const san of Object.keys(data.counts)) {
      const share = playedShare(data, san);
      if (answered.has(san) || share * games * 100 < TOO_FEW) continue;
      const fen = after(fenBefore, san);
      if (!fen) continue;
      // Not in the lines from here, but perhaps in others that get there in another order.
      const known = through.get(positionKey(fen));
      if (known) next.set(san, known);
      else onGap?.({ path, san, before: fenBefore, fen, share: share * 100, games: share * games * 100 }, to);
    }
    let left = p;
    for (const [san, g] of next) {
      const q = p * playedShare(data, san);
      left -= q;
      const theirs = owner(g, to);
      if (q * part * 100 < TOO_FEW) few(theirs, g, q * part);
      else walk(g, q, part, true, done, theirs, [...path, san]);
    }
    left = Math.max(0, left) * part; // replies without an answer
    add(to, left, to !== undefined && done.includes(to) ? left : 0);
  };
  // Studies may start from different positions.
  const starts = new Map<string, At[]>();
  for (const line of lines) {
    const key = positionKey(line.moves[0].fenBefore);
    starts.set(key, [...(starts.get(key) ?? []), { line, ply: 0 }]);
  }
  const main = [...starts.values()].sort((a, b) => b.length - a.length)[0];
  if (main) walk(main, 1, 1, false, [], undefined, []);
  return out;
}

const SOURCES = ["gm", "lichess"] as const;
export type BySource<T> = Record<Source, T>;

export const chapterKey = (studyId: string, chapterIdx: number) => `${studyId}/${chapterIdx}`;

type Owners = Map<Line, string>;
type Level = "study" | "chapter";

// Several parts of a screen ask for the same shares: they're worked out once for the same
// studies and filters.
let ownersFor: Study[] | null = null;
const ownersBy = new Map<string, Owners>();
function ownersOf(studies: Study[] | null, orientation: Orientation, level: Level): Owners {
  if (ownersFor !== studies) ownersBy.clear();
  ownersFor = studies;
  const key = `${orientation} ${level}`;
  let owners = ownersBy.get(key);
  if (!owners) {
    owners = new Map();
    for (const s of studies ?? [])
      if (s.orientation === orientation)
        for (const l of s.lines)
          if (!l.paused) owners.set(l, level === "study" ? s.id : chapterKey(s.id, l.chapterIdx));
    ownersBy.set(key, owners);
  }
  return owners;
}
const results = new WeakMap<Owners, Map<string, Shares<string>>>();
function remembered(owners: Owners, source: Source, work: () => Shares<string>) {
  const known = results.get(owners) ?? new Map<string, Shares<string>>();
  results.set(owners, known);
  const key = `${source} ${filtersSignature(source)}`;
  const before = known.get(key);
  if (before) return before;
  const now = work();
  if (!now.missing) known.set(key, now);
  return now;
}

// The shares of the repertoires with a colour (by id), or of their chapters (by
// `chapterKey`); null while they aren't known. What the device doesn't have is looked up: a
// few positions, near the start.
export function useShares(
  orientation: Orientation,
  level: Level,
): BySource<Map<string, Share> | null> {
  useJobs();
  const [loaded, refresh] = useState(0);
  const studies = getStudies();
  const all = useMemo(() => ownersOf(studies, orientation, level), [studies, orientation, level]);
  const of = (source: Source) =>
    remembered(all, source, () => shareOut([...all.keys()], (l) => all.get(l)!, {
      orientation,
      source,
      look: (fen) => peekExplorer(source, fen),
      always: level === "study",
    }));

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      await Promise.all(SOURCES.map(ensureCacheLoaded));
      refresh((n) => n + 1);
      if (!getLichessToken()) return;
      for (const source of SOURCES)
        for (;;) {
          const { missing } = of(source);
          if (!missing || stop.signal.aborted) break;
          if (!(await fetchExplorer(source, missing, { signal: stop.signal }))) break;
          refresh((n) => n + 1);
        }
    })().catch(() => {}); // no access to Lichess: another part of the screen says so
    return () => stop.abort();
  }, [all]);

  const known = (source: Source) => {
    if (loaded === 0 || all.size === 0) return null;
    const r = of(source);
    return r.missing ? null : r.of;
  };
  return { gm: known("gm"), lichess: known("lichess") };
}

export const hasProbabilities = (study: Study, source?: Source) =>
  study.lines.some(
    (l) =>
      hasReply(l) &&
      (source ? weightOf(l, source) : (l.weight ?? l.weightLichess)) !== undefined,
  );

// How much of its games a repertoire or chapter follows to the end, in %. Not until its lines
// have their probabilities: it would be too low.
export function endShare(study: Study, source: Source, share: Share | undefined): number | null {
  if (!share || share.games === 0 || !coverageReady(study)) return null;
  return hasProbabilities(study, source) ? (100 * share.toEnd) / share.games : null;
}

// Replies that a repertoire has no answer to, the ones the user would meet most often first.
// What another repertoire of the same colour answers isn't missing.
export function gapsOf(study: Study, source: Source): Gap[] {
  const owners = ownersOf(getStudies(), study.orientation, "study");
  const found = new Map<string, Gap>();
  shareOut([...owners.keys()], (l) => owners.get(l)!, {
    orientation: study.orientation,
    source,
    look: (fen) => peekExplorer(source, fen),
    always: true,
    onGap: (gap, to) => {
      if (to !== undefined && to !== study.id) return;
      const key = positionKey(gap.fen);
      const same = found.get(key);
      const main = same && same.games > gap.games ? same : gap;
      found.set(key, { ...main, games: gap.games + (same?.games ?? 0) });
    },
  });
  return [...found.values()].sort((a, b) => b.games - a.games);
}

// Our move, if there's one, that goes from a gap to a position that's already in the lines.
export function wayBack(study: Study, gap: Gap): string | null {
  const known = new Set(
    [...ownersOf(getStudies(), study.orientation, "study").keys()].flatMap(keysOf),
  );
  const chess = new Chess(gap.fen);
  return chess.moves({ verbose: true }).find((m) => known.has(positionKey(m.after)))?.san ?? null;
}
