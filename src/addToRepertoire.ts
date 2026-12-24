import { uuid } from "./chessUtil";
import { buildLines, chapterNameFromPgn, splitPgn, studyNameFromPgn } from "./pgn";
import type { Speed } from "./settings";
import type { Orientation, Study } from "./types";
import type { StudyActions } from "./useStudies";

export interface Target {
  existing?: Study;
  chapter: "new" | number;
  name: string;
  chapterName: string;
  side: Orientation;
  categories: Speed[];
}

export type AddResult = { chapters: number; lines: number };

// Add a PGN (one game or a whole study export) to a repertoire. Everything is
// parsed before anything is saved; throws PgnError if any part is unreadable.
export function addPgn(
  text: string,
  target: Target,
  actions: StudyActions,
  names: { study: string; chapter: (n: number) => string },
): AddResult {
  const games = splitPgn(text);
  const { existing, chapter } = target;

  if (existing && chapter !== "new") {
    const lines = games.flatMap((g) => buildLines(g, existing.orientation)).length;
    if (lines > 0)
      for (const g of games) actions.addToChapter(existing.id, chapter, g);
    return { chapters: 0, lines };
  }

  const first = existing?.chapters.length ?? 0;
  const chapters = games
    .map((pgn, i) => ({
      chapter: {
        name:
          (games.length === 1 && target.chapterName.trim()) ||
          chapterNameFromPgn(pgn, names.chapter(first + i + 1)),
        pgn,
      },
      lines: buildLines(pgn, target.side),
    }))
    .filter((c) => c.lines.length > 0);
  const lines = chapters.reduce((n, c) => n + c.lines.length, 0);
  if (lines === 0) return { chapters: 0, lines: 0 };

  if (existing) actions.addChapters(existing.id, chapters);
  else {
    const id = uuid();
    actions.addStudy({
      id,
      name: target.name.trim() || studyNameFromPgn(games[0], names.study),
      orientation: target.side,
      chapters: [],
      categories: target.categories,
      createdAt: Date.now(),
      lines: [],
    });
    actions.addChapters(id, chapters);
  }
  return { chapters: chapters.length, lines };
}
