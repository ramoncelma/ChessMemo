import { chapterNameFromPgn, headerOf, splitPgn } from "./pgn";
import { parsePgn, PgnError } from "./pgnTree";
import type { Chapter, Orientation, StudyOrigin } from "./types";

// Public and unlisted Lichess studies, from their link. The request goes without the
// user's token: reading private ones would need a permission that ChessReMind doesn't ask for.

// Links to a study, to one of its chapters, embedded or to its PGN.
const LINK =
  /^(?:https?:\/\/)?(?:www\.)?lichess\.org\/(?:api\/)?study\/(?:embed\/)?([A-Za-z0-9]{8})(?:[/.?#]\S*)?$/i;

export const studyIdFrom = (text: string): string | null => LINK.exec(text.trim())?.[1] ?? null;
export const isLink = (text: string): boolean => /^(https?:\/\/|(www\.)?lichess\.org\/)\S*$/i.test(text.trim());

// Lichess's own export says which chapter it is, so a chapter that hasn't been edited here
// needs nothing else. Editing it rewrites the PGN, and then it goes in `origin`.
const HEADER =
  /^\s*\[(?:ChapterURL|Site)\s+"https:\/\/lichess\.org\/study\/([A-Za-z0-9]{8})\/([A-Za-z0-9]{8})"\]/m;

export function originOf(c: Pick<Chapter, "pgn" | "origin">): StudyOrigin | undefined {
  if (c.origin) return c.origin;
  const m = HEADER.exec(c.pgn);
  return m ? { study: m[1], chapter: m[2], pgn: c.pgn } : undefined;
}

export function linkedTo(c: Chapter, origin: StudyOrigin | undefined): Chapter {
  const { origin: _old, ...chapter } = c;
  const own = originOf(chapter);
  return !origin ||
    (own?.study === origin.study && own.chapter === origin.chapter && own.pgn === origin.pgn)
    ? chapter
    : { ...chapter, origin };
}

export interface StudyChapter {
  name: string;
  pgn: string;
  side?: Orientation; // the side the board is seen from
  problem?: "start" | "moves" | "empty"; // why it can't be used
}

export interface LichessStudy {
  name: string;
  chapters: StudyChapter[];
}

export class StudyError extends Error {
  constructor(readonly code: "offline" | "missing" | "private" | "busy") {
    super(`study-${code}`);
  }
}

function problemOf(pgn: string): StudyChapter["problem"] {
  try {
    return parsePgn(pgn).children.length ? undefined : "empty";
  } catch (e) {
    return e instanceof PgnError && e.code === "custom-start" ? "start" : "moves";
  }
}

export function readStudy(text: string): LichessStudy {
  const games = splitPgn(text);
  return {
    name: headerOf(games[0] ?? "", "StudyName") ?? "",
    chapters: games.map((pgn, i) => {
      const side = headerOf(pgn, "Orientation");
      return {
        name: chapterNameFromPgn(pgn, String(i + 1)),
        pgn,
        side: side === "white" || side === "black" ? side : undefined,
        problem: problemOf(pgn),
      };
    }),
  };
}

export async function fetchStudy(id: string): Promise<LichessStudy> {
  let text: string;
  let status: number;
  try {
    const res = await fetch(`https://lichess.org/api/study/${id}.pgn?orientation=true&clocks=false`, {
      credentials: "omit",
      signal: AbortSignal.timeout(30_000),
    });
    status = res.status;
    text = res.ok ? await res.text() : "";
  } catch {
    throw new StudyError("offline");
  }
  if (status === 404) throw new StudyError("missing");
  if (status === 401 || status === 403) throw new StudyError("private");
  if (status === 429) throw new StudyError("busy");
  if (status !== 200) throw new StudyError("offline");
  return readStudy(text);
}

// The side most usable chapters are seen from.
export function mainSide(chapters: StudyChapter[]): Orientation {
  const black = chapters.filter((c) => !c.problem && c.side === "black").length;
  const white = chapters.filter((c) => !c.problem && c.side !== "black").length;
  return black > white ? "black" : "white";
}
