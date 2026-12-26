import { useSyncExternalStore } from "react";

export const TABS = [
  "dashboard",
  "practice",
  "read",
  "explorer",
  "realgames",
  "games",
  "repertoire",
  "settings",
] as const;
export type Tab = (typeof TABS)[number] | "drill";

// The current screen lives in the URL hash ("#read/<study>/<chapter>/<line>") so
// the browser's and the phone's back button go up one level at a time. Every part
// after the tab may be stale or typed by hand: screens must cope with any value.
export interface Route {
  tab: Tab;
  path: string[];
  back: boolean; // reached by going back, so restore the scroll position
}

let back = false;
let cached: { hash: string; back: boolean; route: Route } | null = null;
const listeners = new Set<() => void>();

const hashOf = (tab: Tab, path: (string | number)[]) =>
  "#" + [tab, ...path.map((p) => encodeURIComponent(p))].join("/");

export function parseHash(hash: string): Omit<Route, "back"> {
  const [tab, ...rest] = hash.replace(/^#/, "").split("/");
  if (tab !== "drill" && !(TABS as readonly string[]).includes(tab))
    return { tab: "dashboard", path: [] };
  try {
    return { tab: tab as Tab, path: rest.map(decodeURIComponent) };
  } catch {
    return { tab: tab as Tab, path: [] }; // malformed escape
  }
}

function getRoute(): Route {
  const { hash } = window.location;
  if (cached?.hash !== hash || cached.back !== back)
    cached = { hash, back, route: { ...parseHash(hash), back } };
  return cached.route;
}

function notify(isBack: boolean) {
  back = isBack;
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  if (listeners.size === 0) window.addEventListener("popstate", onPopState);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) window.removeEventListener("popstate", onPopState);
  };
}
const onPopState = () => notify(true);

export const useRoute = () => useSyncExternalStore(subscribe, getRoute);

// Open a screen.
export function go(tab: Tab, ...path: (string | number)[]): void {
  const hash = hashOf(tab, path);
  if (hash === window.location.hash) return;
  window.history.pushState({ from: window.location.hash }, "", hash);
  notify(false);
}

// Change the current screen without adding a step to go back through: switching
// between chapters, tabs or sections.
export function swap(tab: Tab, ...path: (string | number)[]): void {
  window.history.replaceState(window.history.state, "", hashOf(tab, path));
  notify(false);
}

// Back to wherever this screen was opened from.
export function leave(): void {
  if ((window.history.state as { from?: string } | null)?.from !== undefined)
    window.history.back();
  else go("dashboard");
}

// The app's own "Back". Goes back if that's where the user came from; otherwise
// (opened from another screen or a link) takes the place of the current screen.
export function up(tab: Tab, ...path: (string | number)[]): void {
  const hash = hashOf(tab, path);
  if ((window.history.state as { from?: string } | null)?.from === hash)
    window.history.back();
  else {
    window.history.replaceState(window.history.state, "", hash);
    notify(true);
  }
}
