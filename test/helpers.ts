import { buildLines } from "../src/pgn";
import { SPEEDS } from "../src/settings";
import type { Orientation, Study } from "../src/types";

export function makeStudy(
  pgn: string | string[],
  orientation: Orientation = "white",
  over: Partial<Study> = {},
): Study {
  const chapters = [pgn].flat().map((p, i) => ({ name: `Chapter ${i + 1}`, pgn: p }));
  return {
    id: "study-1",
    name: "Test",
    orientation,
    chapters,
    categories: [...SPEEDS],
    createdAt: 1,
    lines: chapters.flatMap((c, i) =>
      buildLines(c.pgn, orientation).map((l) => ({ ...l, chapterIdx: i })),
    ),
    ...over,
  };
}

export const sans = (l: { moves: { san: string }[] }) => l.moves.map((m) => m.san).join(" ");

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
