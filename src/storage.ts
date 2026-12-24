import { get, set, update } from "idb-keyval";
import { markDirty } from "./dirty";
import { sanitizeStudies } from "./validate";
import type { Study } from "./types";

const STUDIES_KEY = "chessmemo.studies";
const LOG_KEY = "chessmemo.reviewlog";

export async function loadStudies(): Promise<Study[]> {
  return sanitizeStudies(await get(STUDIES_KEY));
}

export async function saveStudies(studies: Study[]): Promise<void> {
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
