// Tiny "local data changed" bus. Persistence modules call markDirty() after
// every write; the sync layer subscribes. It lives in its own module so that
// storage/settings don't have to import sync (which would be a cycle).

import { inDemo } from "./demo";

const LOCAL_CHANGE_KEY = "chessmemo.localLastChange";
const listeners = new Set<() => void>();

// Without telling the sync layer: for data replaced just before a reload, which
// uploads it at start.
export function noteLocalChange(): void {
  localStorage.setItem(LOCAL_CHANGE_KEY, String(Date.now()));
}

export function markDirty(): void {
  // Trying the app out isn't a change to bring to an account: its own settings must win.
  if (inDemo()) return;
  noteLocalChange();
  for (const fn of listeners) fn();
}

export function onDirty(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getLocalChange(): number {
  return Number(localStorage.getItem(LOCAL_CHANGE_KEY) ?? 0) || 0;
}

export function clearLocalChange(): void {
  localStorage.removeItem(LOCAL_CHANGE_KEY);
}
