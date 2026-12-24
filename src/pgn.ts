import { uuid } from "./chessUtil";
import { newSchedule } from "./srs";
import { enumerateLines, parsePgn } from "./pgnTree";
import type { Line, LineMove, Orientation } from "./types";

// Turn every complete line in a PGN (mainline + variations) into a spaced-
// repetition line, keeping only those that contain at least one move by the
// trainee. Deduplicates identical move sequences.
export function buildLines(
  pgn: string,
  orientation: Orientation,
  chapterIdx = 0,
): Line[] {
  const tree = parsePgn(pgn); // throws on invalid PGN
  const want = orientation === "white" ? "w" : "b";
  const paths = enumerateLines(tree);
  const lines: Line[] = [];
  const seen = new Set<string>();

  for (const path of paths) {
    if (!path.some((n) => n.color === want)) continue;
    const sig = path.map((n) => n.san).join(" ");
    if (seen.has(sig)) continue;
    seen.add(sig);
    const moves: LineMove[] = path.map((n) => ({
      san: n.san,
      from: n.from,
      to: n.to,
      promotion: n.promotion,
      color: n.color,
      fenBefore: n.fenBefore,
      fenAfter: n.fenAfter,
      comment: n.comment,
    }));
    lines.push({
      id: uuid(),
      chapterIdx,
      moves,
      attempts: 0,
      misses: 0,
      sched: newSchedule(),
      lineTimes: [],
      moveTimes: {},
    });
  }

  return lines;
}

export function headerOf(pgn: string, tag: string): string | undefined {
  const v = new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`).exec(pgn)?.[1]?.trim();
  return v && v !== "?" ? v : undefined;
}

export function studyNameFromPgn(pgn: string, fallback: string): string {
  return (
    headerOf(pgn, "StudyName") ??
    headerOf(pgn, "Opening") ??
    headerOf(pgn, "Event") ??
    fallback
  );
}

export function chapterNameFromPgn(pgn: string, fallback: string): string {
  return (
    headerOf(pgn, "ChapterName") ?? headerOf(pgn, "Event") ?? fallback
  );
}

// Split a file holding several games — e.g. a Lichess study export, one game per
// chapter — into individual PGNs. Text without headers is a single game.
export function splitPgn(text: string): string[] {
  const games: string[] = [];
  let cur: string[] = [];
  let inMoves = false;
  let depth = 0; // inside a {comment}, where a line may start with "["
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const isHeader = depth === 0 && /^\s*\[\w+\s+"/.test(line);
    if (isHeader && inMoves) {
      games.push(cur.join("\n").trim());
      cur = [];
      inMoves = false;
    } else if (!isHeader && line.trim()) {
      inMoves = true;
    }
    if (!isHeader)
      for (const ch of line) {
        if (ch === "{") depth = 1;
        else if (ch === "}") depth = 0;
      }
    cur.push(line);
  }
  games.push(cur.join("\n").trim());
  return games.filter((g) => g.replace(/^\s*\[.*$/gm, "").replace(/\*|\s/g, ""));
}
