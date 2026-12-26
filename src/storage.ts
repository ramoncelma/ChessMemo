import { createStore, get, getMany, promisifyRequest, update } from "idb-keyval";
import { learnFrom } from "./adapt";
import { uuid } from "./chessUtil";
import { inDemo } from "./demo";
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

// Which version of the repertoires is stored. Each save gives it a new value, so a tab can
// tell whether another one has saved since it last read or wrote them.
const REV_KEY = "chessmemo.studiesRev";
let known: string | undefined;
export const storedRevision = () => get<string>(REV_KEY);

const channel =
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("chessmemo.studies");
const announce = () => channel?.postMessage("saved");
export function onSavedElsewhere(fn: () => void): void {
  channel?.addEventListener("message", fn);
}

// One transaction: other tabs can't write in the middle of it.
const db = createStore("keyval-store", "keyval"); // idb-keyval's own
function transaction(run: (store: IDBObjectStore, revision: string | undefined) => void) {
  return db("readwrite", (store) => {
    const revision = store.get(REV_KEY);
    revision.onsuccess = () => run(store, revision.result as string | undefined);
    return promisifyRequest(store.transaction);
  });
}

export class ChangedError extends Error {}

// `basis` is the revision the new data was worked out from: if it's no longer the stored
// one, nothing is written.
export async function replaceData(
  entries: [string, unknown][],
  basis?: { revision: string | undefined },
): Promise<void> {
  const before = outdated;
  outdated = true;
  let changed = false;
  try {
    await transaction((store, revision) => {
      changed = !!basis && basis.revision !== revision;
      if (changed) return;
      for (const [key, value] of entries) store.put(value, key);
      store.put(uuid(), REV_KEY);
    });
    if (changed) throw new ChangedError("changed in another tab");
  } catch (err) {
    outdated = before;
    throw err;
  }
  announce();
}

export const hasStoredStudies = async (): Promise<boolean> =>
  sanitizeStudies(await get<unknown>(STUDIES_KEY)).length > 0;

export async function loadStudies(): Promise<Study[]> {
  const [studies, revision] = await getMany<unknown>([STUDIES_KEY, REV_KEY]);
  outdated = false;
  known = revision as string | undefined;
  return sanitizeStudies(studies);
}

// Save the app's repertoires. If another tab has saved since, `redo` makes this tab's
// changes again on what is stored, and the result is returned.
export async function saveStudies(
  studies: Study[],
  redo: (stored: Study[]) => Study[],
): Promise<Study[] | null> {
  if (outdated) return null;
  const revision = uuid();
  const result: { redone: Study[] | null } = { redone: null };
  await transaction((store, stored) => {
    const write = (value: Study[]) => {
      store.put(value, STUDIES_KEY);
      store.put(revision, REV_KEY);
    };
    if (stored === known) return write(studies);
    const theirs = store.get(STUDIES_KEY);
    theirs.onsuccess = () => {
      result.redone = redo(sanitizeStudies(theirs.result));
      write(result.redone);
    };
  });
  known = revision;
  announce();
  markDirty();
  return result.redone;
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

const demoLog: ReviewEntry[] = [];

export async function loadReviewLog(): Promise<ReviewEntry[]> {
  if (inDemo()) return demoLog;
  const log = (await get<ReviewEntry[]>(LOG_KEY)) ?? [];
  learnFrom(log);
  return log;
}

export async function appendReview(
  review: Omit<ReviewEntry, "ts" | "correct"> & { grade: Grade },
): Promise<void> {
  const entry = { ts: Date.now(), correct: review.grade !== "again", ...review };
  if (inDemo()) return void demoLog.push(entry);
  await update<ReviewEntry[]>(LOG_KEY, (log) => {
    const next = [...(log ?? []), entry];
    learnFrom(next);
    return next;
  });
  markDirty();
}
