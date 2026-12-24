import { get, set, setMany, update } from "idb-keyval";
import { learnFrom } from "./adapt";
import { markDirty } from "./dirty";
import { sanitizeStudies } from "./validate";
import type { Grade } from "./srs";
import type { Study } from "./types";

const STUDIES_KEY = "chessmemo.studies";
const LOG_KEY = "chessmemo.reviewlog";

// Combining, downloading or restoring changes the stored data under the running
// app, whose memory is old until the page reloads. Saving that memory (background
// work does it at any moment) would undo the change, and the next sync would then
// take what's missing for deleted. So nothing is saved until it's read again.
let outdated = false;
export const dataReplaced = () => outdated;

export async function replaceData(entries: [string, unknown][]): Promise<void> {
  const before = outdated;
  outdated = true;
  try {
    await setMany(entries); // all or nothing
  } catch (err) {
    outdated = before;
    throw err;
  }
}

export async function loadStudies(): Promise<Study[]> {
  outdated = false;
  return sanitizeStudies(await get(STUDIES_KEY));
}

export async function saveStudies(studies: Study[]): Promise<void> {
  if (outdated) return;
  await set(STUDIES_KEY, studies);
  markDirty();
}

// Reviews made before 2027 only have the first two fields. The rest is what it takes to
// learn how long this user remembers things, and can't be worked out later.
export interface ReviewEntry {
  ts: number;
  correct: boolean;
  grade?: Grade;
  line?: string; // start of the line's id
  days?: number; // since the line's previous review
  stability?: number; // days FSRS thought it would last, before this review
}

export async function loadReviewLog(): Promise<ReviewEntry[]> {
  const log = (await get<ReviewEntry[]>(LOG_KEY)) ?? [];
  learnFrom(log);
  return log;
}

export async function appendReview(
  review: Omit<ReviewEntry, "ts" | "correct"> & { grade: Grade },
): Promise<void> {
  const entry = { ts: Date.now(), correct: review.grade !== "again", ...review };
  await update<ReviewEntry[]>(LOG_KEY, (log) => {
    const next = [...(log ?? []), entry];
    learnFrom(next);
    return next;
  });
  markDirty();
}
