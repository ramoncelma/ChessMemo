import { get, set, setMany, update } from "idb-keyval";
import { markDirty } from "./dirty";
import { sanitizeStudies } from "./validate";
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

export interface ReviewEntry {
  ts: number;
  correct: boolean;
}

export async function loadReviewLog(): Promise<ReviewEntry[]> {
  return (await get<ReviewEntry[]>(LOG_KEY)) ?? [];
}

export async function appendReview(correct: boolean): Promise<void> {
  await update<ReviewEntry[]>(LOG_KEY, (log) => [
    ...(log ?? []),
    { ts: Date.now(), correct },
  ]);
  markDirty();
}
