import { useEffect, useState } from "react";
import type { Key } from "./i18n";
import { go, swap, useRoute, type TABS } from "./route";

// The guide: one step for each screen of the menu, opened as it's explained.
export interface Step {
  tab: (typeof TABS)[number];
  title: Key;
  text: Key;
  points?: "help"; // at the guide's own button instead of the screen's
}

export const STEPS: readonly Step[] = [
  { tab: "dashboard", title: "tour.welcome.h", text: "tour.welcome" },
  { tab: "dashboard", title: "nav.dashboard", text: "tour.dashboard" },
  { tab: "practice", title: "nav.practice", text: "tour.practice" },
  { tab: "read", title: "nav.read", text: "tour.read" },
  { tab: "explorer", title: "nav.explorer", text: "tour.explorer" },
  { tab: "realgames", title: "nav.realGames", text: "tour.realGames" },
  { tab: "games", title: "nav.games", text: "tour.games" },
  { tab: "repertoire", title: "nav.repertoire", text: "tour.repertoire" },
  { tab: "settings", title: "nav.settings", text: "tour.settings" },
  { tab: "dashboard", title: "tour.end.h", text: "tour.end", points: "help" },
];

// Only on this device: whoever has seen it doesn't get it again by itself.
const SEEN = "chessmemo.tourSeen";

export interface Tour {
  step: number | null;
  start: () => void;
  show: (step: number) => void;
  close: () => void;
}

// `offer` when it should open by itself, for someone who has just arrived.
export function useTour(offer: boolean): Tour {
  const { tab, path } = useRoute();
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    if (offer && tab === "dashboard" && localStorage.getItem(SEEN) === null)
      setStep((now) => now ?? 0); // it may be here because the guide came back to it
  }, [offer, tab]);

  // The browser's Back has left the guide's screen, and with it the guide.
  const away = step !== null && (STEPS[step].tab !== tab || path.length > 0);
  useEffect(() => {
    if (!away) return;
    localStorage.setItem(SEEN, "1");
    setStep(null);
  }, [away]);

  return {
    step: away ? null : step,
    start: () => {
      go("dashboard");
      setStep(0);
    },
    show: (next) => {
      swap(STEPS[next].tab);
      setStep(next);
    },
    close: () => {
      localStorage.setItem(SEEN, "1");
      swap("dashboard");
      setStep(null);
    },
  };
}
