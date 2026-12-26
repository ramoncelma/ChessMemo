import { inDemo } from "./demo";
import { loadStudies, onSavedElsewhere, saveStudies } from "./storage";
import type { Study } from "./types";

// The user's repertoires in memory. Every change is a function, applied at once here and
// then saved. If another tab has saved in the meantime, the change is applied again to
// what that tab left, so neither undoes the other. For that reason a change must depend
// only on the studies it's given, not on values read earlier from memory.

type Change = (studies: Study[]) => Study[];

let current: Study[] | null = null; // null until loaded
let pending: Change[] = []; // in memory, not saved yet
let stale = false; // another tab has saved something newer
let busy = false;
let opened = false;
const listeners = new Set<() => void>();

const redo = (changes: Change[], studies: Study[]) =>
  changes.reduce((s, change) => change(s), studies);

function show(studies: Study[]) {
  current = studies;
  for (const fn of listeners) fn();
}

export const getStudies = () => current;

export function subscribeStudies(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Example repertoires: only in memory (see `demo.ts`).
export const openDemo = (studies: Study[]): void => show(studies);

export function openStudies(): void {
  if (opened || inDemo()) return;
  opened = true;
  const refresh = () => {
    stale = true;
    void work();
  };
  onSavedElsewhere(refresh);
  refresh();
}

export function updateStudies(change: Change): void {
  if (!current) return;
  const next = change(current);
  if (next === current) return;
  if (inDemo()) return show(next);
  pending.push(change);
  show(next);
  // Changes made together are saved together.
  queueMicrotask(() => void work());
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    while (stale || pending.length > 0) {
      if (stale) {
        stale = false;
        const stored = await loadStudies();
        show(redo(pending, stored));
        continue;
      }
      const batch = pending;
      pending = [];
      try {
        const merged = await saveStudies(current!, (stored) => redo(batch, stored));
        if (merged) show(redo(pending, merged));
      } catch (err) {
        pending = [...batch, ...pending]; // tried again with the next change
        throw err;
      }
    }
  } catch (err) {
    console.error("couldn't read or save the repertoires", err);
  } finally {
    busy = false;
  }
}
