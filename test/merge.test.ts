import { describe, expect, it } from "vitest";
import { editChapter, removeFrom, removeLine, setNote, type Edit } from "../src/chapterEdit";
import { mergeFields, mergeLists, mergeStudies } from "../src/merge";
import { enumerateLines, parsePgn } from "../src/pgnTree";
import type { Line, Study } from "../src/types";
import { makeStudy, sans } from "./helpers";

const PGN = "1. e4 {King} e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 (2... Nf6 3. Nxe5) 3. Bb5 a6 *";
const base = makeStudy([PGN, "1. d4 d5 (1... Nf6 2. c4)"]);

const split = (s: string) => s.split(" ");
const edit = (s: Study, e: Edit, idx = 0): Study => {
  const r = editChapter(s, idx, e);
  if (typeof r === "string") throw new Error(r);
  return r;
};
const without = (s: Study, idx: number): Study => ({
  ...s,
  chapters: s.chapters.filter((_, i) => i !== idx),
  lines: s.lines
    .filter((l) => l.chapterIdx !== idx)
    .map((l) => (l.chapterIdx > idx ? { ...l, chapterIdx: l.chapterIdx - 1 } : l)),
});
const add = (s: Study, path: string, san: string, idx = 0) =>
  // Through a PGN, as the app does it.
  edit(s, (tree) => {
    const extra = parsePgn(`${path} ${san}`);
    const join = (a: typeof tree.children, b: typeof tree.children): typeof a => [
      ...a.map((n) => {
        const m = b.find((x) => x.san === n.san);
        return m ? { ...n, children: join(n.children, m.children) } : n;
      }),
      ...b.filter((n) => !a.some((x) => x.san === n.san)),
    ];
    return { ...tree, children: join(tree.children, extra.children) };
  }, idx);
const practise = (s: Study, match: (l: Line) => boolean, level = 5): Study => ({
  ...s,
  lines: s.lines.map((l) =>
    match(l) ? { ...l, attempts: 9, sched: { level, due: 1e12, lastReview: 1e11 } } : l,
  ),
});
const merge = (a: Study, b: Study, from: Study | undefined = base) =>
  mergeStudies([a], [b], from && [from])[0];
const lines = (s: Study) => s.lines.map(sans).sort();
const both = (fn: (m: typeof merge) => void) => {
  fn(merge);
  fn((a, b, c) => merge(b, a, c)); // the result can't depend on who combines
};

describe("combining with a common copy", () => {
  it("a deleted line stays deleted, even if the other device practised", () =>
    both((m) => {
      const a = edit(base, removeLine(split("e4 e5 Nf3 Nf6 Nxe5")));
      const r = m(a, practise(base, () => true));
      expect(lines(r)).toEqual(lines(a));
      expect(r.lines.every((l) => l.sched.level === 5)).toBe(true);
    }));

  it("each side's deletions and additions all apply", () =>
    both((m) => {
      const a = edit(base, removeFrom(split("e4 c5")));
      const b = add(edit(base, removeFrom(split("e4 e5 Nf3 Nf6"))), "e4 e5", "Nc3");
      expect(lines(m(a, b)).filter((l) => l.startsWith("e4"))).toEqual([
        "e4 e5 Nc3",
        "e4 e5 Nf3 Nc6 Bb5 a6",
      ]);
    }));

  it("something deleted stays if the other device added to it", () =>
    both((m) => {
      const longer = add(base, "e4 c5 Nf3 d6", "d4");
      expect(lines(m(edit(base, removeFrom(split("e4 c5"))), longer))).toContain("e4 c5 Nf3 d6 d4");
      const noted = edit(base, setNote(split("e4 c5 Nf3"), "Open Sicilian"));
      expect(lines(m(edit(base, removeFrom(split("e4 c5"))), noted))).toContain("e4 c5 Nf3 d6");
      expect(m(without(base, 0), longer).chapters).toHaveLength(2);
      expect(mergeStudies([], [longer], [base])).toHaveLength(1);
      expect(mergeStudies([longer], [], [base])).toHaveLength(1);
    }));

  it("deleted chapters and repertoires stay deleted", () => {
    both((m) => {
      const r = m(without(base, 0), practise(base, () => true));
      expect(r.chapters.map((c) => c.name)).toEqual(["Chapter 2"]);
      expect(r.lines.every((l) => l.chapterIdx === 0)).toBe(true);
      expect(lines(r)).toEqual(["d4 Nf6 c4", "d4 d5"]);
    });
    expect(mergeStudies([], [practise(base, () => true)], [base])).toEqual([]);
    expect(mergeStudies([practise(base, () => true)], [], [base])).toEqual([]);
  });

  it("notes, names and pauses come from whichever side changed them", () =>
    both((m) => {
      const a = edit(base, setNote(["e4"], ""));
      const b: Study = {
        ...edit(base, setNote(["e4", "e5"], "Classical")),
        name: "Renamed",
        chapters: edit(base, setNote(["e4", "e5"], "Classical")).chapters.map((c, i) =>
          i === 0 ? { ...c, name: "Open" } : c,
        ),
      };
      b.lines = b.lines.map((l) => (sans(l) === "d4 d5" ? { ...l, paused: true } : l));
      const r = m(a, practise(b, () => false));
      expect(r.name).toBe("Renamed");
      expect(r.chapters.map((c) => c.name)).toEqual(["Open", "Chapter 2"]);
      const tree = parsePgn(r.chapters[0].pgn);
      expect(tree.children[0].comment).toBeUndefined();
      expect(tree.children[0].children[0].comment).toBe("Classical");
      expect(r.lines.find((l) => sans(l) === "d4 d5")!.paused).toBe(true);
    }));

  it("a chapter renamed and edited on one side is still the same chapter", () =>
    both((m) => {
      const a = add(base, "e4 e5", "Nc3");
      const renamed = { ...a, chapters: a.chapters.map((c, i) => (i ? c : { ...c, name: "New" })) };
      const r = m(renamed, add(base, "e4 c5", "Nc3"));
      expect(r.chapters.map((c) => c.name)).toEqual(["New", "Chapter 2"]);
      expect(lines(r)).toEqual(expect.arrayContaining(["e4 e5 Nc3", "e4 c5 Nc3"]));
    }));

  it("never leaves a chapter or a repertoire empty", () =>
    both((m) => {
      const two = makeStudy("1. e4 e5 (1... c5)");
      const r = m(edit(two, removeLine(["e4", "e5"])), edit(two, removeLine(["e4", "c5"])), two);
      expect(lines(r)).toEqual(["e4"]);
      const lone = makeStudy("1. e4 (1. d4)");
      const kept = m(edit(lone, removeLine(["e4"])), edit(lone, removeLine(["d4"])), lone);
      expect(lines(kept)).toEqual(["d4", "e4"]);
      expect(m(without(base, 0), without(base, 1)).chapters).toHaveLength(2);
    }));

  it("an unreadable chapter is left alone", () => {
    const broken = { ...base, chapters: [{ name: "Chapter 1", pgn: "1. e4 e4" }, base.chapters[1]] };
    expect(merge(broken, edit(base, removeFrom(split("e4 c5")))).lines.length).toBeGreaterThan(0);
  });
});

describe("combining without a common copy", () => {
  it("keeps everything, and drops a line another one continues", () => {
    const a = edit(base, removeFrom(split("e4 c5")));
    const b = add(base, "e4 e5 Nf3 Nf6 Nxe5", "d6");
    const r = mergeStudies([a], [b])[0];
    expect(lines(r)).toContain("e4 c5 Nf3 d6");
    expect(lines(r)).toContain("e4 e5 Nf3 Nf6 Nxe5 d6");
    expect(lines(r)).not.toContain("e4 e5 Nf3 Nf6 Nxe5");
  });
});

// Random edits on both sides: whatever happens, the basic promises hold.
it("holds up under random edits", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const extra = ["a3", "h3", "Na3", "Nh3", "a6", "h6", "Na6", "Nh6"];
  const mutate = (s: Study): Study => {
    let out = s;
    for (let k = rnd(4); k >= 0; k--) {
      const idx = rnd(out.chapters.length);
      const pool = out.lines.filter((l) => l.chapterIdx === idx);
      const moves = pool[rnd(pool.length)].moves.map((m) => m.san);
      const cut = moves.slice(0, 1 + rnd(moves.length));
      const op = rnd(5);
      try {
        if (op === 0) out = edit(out, removeLine(moves), idx);
        else if (op === 1) out = edit(out, removeFrom(cut), idx);
        else if (op === 2) out = edit(out, setNote(cut, `n${rnd(99)}`), idx);
        else if (op === 3) out = add(out, cut.join(" "), extra[rnd(extra.length)], idx);
        else if (out.chapters.length > 1) out = without(out, idx);
      } catch {
        // that edit isn't possible here
      }
    }
    return out;
  };
  const content = (s: Study) => ({ chapters: s.chapters, lines: lines(s) });
  for (let i = 0; i < 300; i++) {
    const [a, b] = [mutate(base), mutate(base)];
    expect(content(merge(a, base))).toEqual(content(a));
    expect(content(merge(base, b))).toEqual(content(b));
    expect(content(merge(a, a))).toEqual(content(a));
    const [ab, ba] = [merge(a, b), merge(b, a)];
    expect(lines(ab)).toEqual(lines(ba));
    // The lines are exactly the ones in the PGNs, each once.
    const fromPgn = ab.chapters.flatMap((c) =>
      enumerateLines(parsePgn(c.pgn)).map((l) => l.map((n) => n.san).join(" ")),
    );
    expect(lines(ab)).toEqual([...new Set(fromPgn)].sort());
    expect(new Set(ab.lines.map((l) => l.id)).size).toBe(ab.lines.length);
    // Nothing either side added is lost.
    const old = new Set(lines(base));
    for (const l of [...lines(a), ...lines(b)])
      if (!old.has(l) && !base.lines.some((x) => sans(x).startsWith(`${l} `)))
        expect(lines(ab).some((x) => x === l || x.startsWith(`${l} `))).toBe(true);
  }
}, 30_000); // GitHub's machines can take three times as long as usual

it("combines settings and games by who changed them", () => {
  const old = { theme: "auto", delay: 1, list: [1] };
  expect(mergeFields({ ...old, delay: 2 }, { ...old, theme: "dark", delay: 3 }, old)).toEqual({ theme: "dark", delay: 2, list: [1] });
  expect(mergeFields({ ...old }, { ...old, theme: "dark" })).toEqual(old);
  const g = (id: string, name = "x") => ({ id, name });
  expect(mergeLists([g("1"), g("3")], [g("2"), g("3", "new"), g("4")], [g("1"), g("2"), g("3")])).toEqual([g("3", "new"), g("4")]);
});
