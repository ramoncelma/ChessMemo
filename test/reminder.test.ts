import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { set } from "idb-keyval";
import { describe, expect, it, vi } from "vitest";
import { calendarFile, googleCalendarUrl } from "../src/reminder";
import { makeStudy } from "./helpers";

const event = { title: "Review, please", url: "https://example.org/app/", time: "07:05" };

describe("calendar reminder", () => {
  it("starts the next time the clock shows that hour, every day", () => {
    const early = calendarFile(event, new Date(2026, 11, 31, 6, 0));
    expect(early).toContain("DTSTART:20261231T070500\r\n");
    expect(early).toContain("DTEND:20261231T071500\r\n");
    expect(early).toContain("RRULE:FREQ=DAILY\r\n");
    expect(early).toContain("SUMMARY:Review\\, please\r\n");
    expect(calendarFile(event, new Date(2026, 11, 31, 8, 0))).toContain("DTSTART:20270101T070500");
  });

  it("makes the same event for Google Calendar", () => {
    const q = new URL(googleCalendarUrl(event, new Date(2026, 11, 31, 6, 0))).searchParams;
    expect(q.get("dates")).toBe("20261231T070500/20261231T071500");
    expect(q.get("recur")).toBe("RRULE:FREQ=DAILY");
  });
});

describe("service worker reminder", () => {
  // Run the real file with a stand-in for the service worker's globals.
  async function wake(windows: { visibilityState: string }[] = []) {
    const on: Record<string, (e: unknown) => void> = {};
    const showNotification = vi.fn();
    const self = {
      addEventListener: (type: string, fn: (e: unknown) => void) => (on[type] = fn),
      clients: { matchAll: async () => windows },
      registration: { showNotification },
    };
    runInNewContext(readFileSync("public/reminder-sw.js", "utf8"), { self, indexedDB, Intl, Date });
    let work: Promise<void> | undefined;
    on.periodicsync({ tag: "due-lines", waitUntil: (p: Promise<void>) => (work = p) });
    await work;
    return showNotification.mock.calls.map(([, o]) => o.body);
  }
  const text = { lang: "es", due: "{n} línea|{n} líneas", vacation: false };
  const study = makeStudy("1. e4 e5 (1... c5) (1... e6)");
  const [a, b, c] = study.lines;
  const later = { ...c, sched: { ...c.sched, due: Date.now() + 1e9 } };

  it("says how many lines are due", async () => {
    await set("chessmemo.reminder", text);
    await set("chessmemo.studies", [{ ...study, lines: [a, b, later] }]);
    expect(await wake()).toEqual(["2 líneas"]);
    await set("chessmemo.studies", [{ ...study, lines: [a, { ...b, paused: true }, later] }]);
    expect(await wake()).toEqual(["1 línea"]);
  });

  it("stays quiet with nothing due, on vacation, without data or with the app in view", async () => {
    expect(await wake()).toEqual([]);
    await set("chessmemo.reminder", text);
    await set("chessmemo.studies", [{ ...study, lines: [later] }]);
    expect(await wake()).toEqual([]);
    await set("chessmemo.studies", [study]);
    expect(await wake([{ visibilityState: "visible" }])).toEqual([]);
    await set("chessmemo.reminder", { ...text, vacation: true });
    expect(await wake()).toEqual([]);
  });
});
