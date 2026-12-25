import { packStudies } from "./compact";
import { readPart, SyncError } from "./cloud";
import type { Study } from "./types";
import { isObj } from "./validate";

// In the account's copy, what a repertoire says (chapters, moves and notes) is kept apart
// from how it's going (progress and probabilities). The first is most of the size and
// rarely changes; the second changes with every line practised.
//
// Each repertoire's first half is a "part", named after its own content and never modified:
// the user's data says which ones it needs. So the two can't get out of step, and only a
// repertoire that has changed is uploaded again.

export type Parts = Map<string, string>; // name -> JSON

async function nameOf(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash).subarray(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Anything not named here stays in the user's data, new fields included.
export async function splitStudies(
  studies: Study[],
): Promise<{ studies: object[]; parts: Parts }> {
  const parts: Parts = new Map();
  const out: object[] = [];
  for (const packed of (await packStudies(studies)) as Record<string, unknown>[]) {
    const { chapters, lines, ...study } = packed;
    const fixed: object[] = [];
    const rest: object[] = [];
    for (const l of lines as Record<string, unknown>[]) {
      const { id, chapterIdx, moves, notes, ...progress } = l;
      fixed.push({ id, chapterIdx, moves, notes });
      rest.push(progress);
    }
    const text = JSON.stringify({ chapters, lines: fixed });
    const part = await nameOf(text);
    parts.set(part, text);
    out.push({ ...study, part, lines: rest });
  }
  return { studies: out, parts };
}

export const partsNeeded = (studies: unknown): string[] => [
  ...new Set(
    (Array.isArray(studies) ? studies : []).flatMap((s) =>
      isObj(s) && typeof s.part === "string" ? [s.part] : [],
    ),
  ),
];

// Null if the account no longer has one of them. Those in `here` aren't downloaded.
export async function fetchParts(names: string[], here: Parts): Promise<Parts | null> {
  const found = await Promise.all(
    names.map(async (name) => {
      const mine = here.get(name);
      if (mine !== undefined) return [name, mine] as const;
      const text = await readPart(name);
      if (text !== null && (await nameOf(text)) !== name) throw new SyncError("invalid-data");
      return text === null ? null : ([name, text] as const);
    }),
  );
  return found.includes(null) ? null : new Map(found as [string, string][]);
}

// Rejects rather than leave anything out: what is missing would be taken for deleted.
export function joinStudies(studies: unknown, parts: Parts): unknown {
  if (!Array.isArray(studies)) throw new SyncError("invalid-data");
  return studies.map((s: unknown) => {
    if (!isObj(s) || s.part === undefined) return s;
    const { part, lines: progress, ...study } = s;
    const fixed: unknown = JSON.parse(parts.get(String(part)) ?? "null");
    if (
      !isObj(fixed) ||
      !Array.isArray(fixed.lines) ||
      !Array.isArray(progress) ||
      fixed.lines.length !== progress.length
    )
      throw new SyncError("invalid-data");
    const lines = fixed.lines.map((l: object, i) => ({ ...(progress[i] as object), ...l }));
    return { ...study, chapters: fixed.chapters, lines };
  });
}
