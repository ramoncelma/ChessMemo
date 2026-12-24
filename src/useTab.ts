import { useCallback, useSyncExternalStore } from "react";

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

// The current screen lives in the URL hash so the browser's (and the phone's)
// back button moves between screens instead of leaving the app.
function subscribe(fn: () => void) {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
}
const read = () => window.location.hash.slice(1);

export function useTab(): [Tab, (tab: Tab) => void] {
  const hash = useSyncExternalStore(subscribe, read);
  const tab: Tab =
    hash === "drill" || (TABS as readonly string[]).includes(hash)
      ? (hash as Tab)
      : "dashboard";
  const go = useCallback((next: Tab) => {
    window.location.hash = next;
  }, []);
  return [tab, go];
}
