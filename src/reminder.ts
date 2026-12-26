import { set } from "idb-keyval";
import type { TFn } from "./i18n";
import { todayItems } from "./plan";
import { getSettings } from "./settings";
import type { Study } from "./types";

// Reminders without a server. Two ways: a notification from the service worker
// (`public/reminder-sw.js`), which only installed Chromium apps allow, and a daily
// calendar event, which works everywhere.

const TAG = "due-lines";
const TEXT_KEY = "chessmemo.reminder"; // read by the service worker; device only

interface PeriodicSync {
  register(tag: string, options: { minInterval: number }): Promise<void>;
  unregister(tag: string): Promise<void>;
  getTags(): Promise<string[]>;
}

async function periodicSync(): Promise<PeriodicSync | undefined> {
  if (!("serviceWorker" in navigator) || !("Notification" in window)) return undefined;
  const reg = await navigator.serviceWorker.getRegistration();
  return (reg as { periodicSync?: PeriodicSync } | undefined)?.periodicSync;
}

export type ReminderStatus = "on" | "off" | "unsupported" | "install" | "denied";

export async function reminderStatus(): Promise<ReminderStatus> {
  const sync = await periodicSync();
  if (!sync) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const on = (await sync.getTags()).includes(TAG);
  return on && Notification.permission === "granted" ? "on" : "off";
}

export async function setReminder(on: boolean): Promise<ReminderStatus> {
  const sync = await periodicSync();
  if (!sync) return "unsupported";
  if (!on) {
    await sync.unregister(TAG);
    return "off";
  }
  // Browsers only allow this to installed apps. Check before asking for anything.
  const allowed = await navigator.permissions
    .query({ name: "periodic-background-sync" as PermissionName })
    .catch(() => null);
  if (allowed && allowed.state !== "granted") return "install";
  if ((await Notification.requestPermission()) !== "granted")
    return Notification.permission === "denied" ? "denied" : "off";
  try {
    await sync.register(TAG, { minInterval: 20 * 3_600_000 });
    return "on";
  } catch {
    return "install";
  }
}

// Leave the service worker what it needs, and show the count on the app's icon
// where the system allows it.
let written = "";
export async function updateReminder(t: TFn, studies: Study[], vacation: boolean) {
  const text = { lang: t.lang, due: t("reminder.due"), vacation, daily: getSettings().dailyLines };
  if (JSON.stringify(text) !== written) {
    written = JSON.stringify(text);
    await set(TEXT_KEY, text);
  }
  const n = todayItems(studies).length;
  // Not every browser has these, and some reject without notification permission.
  await (n > 0 ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch(() => {});
}

// --- Calendar ---------------------------------------------------------------------

export interface DailyEvent {
  title: string;
  url: string;
  time: string; // "HH:MM", local
}

const stamp = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
};

// The next time the clock shows `time`, and ten minutes later.
function slot(time: string, now: Date): [string, string] {
  const [h, m] = time.split(":").map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (start <= now) start.setDate(start.getDate() + 1);
  return [stamp(start), stamp(new Date(start.getTime() + 600_000))];
}

export function calendarFile({ title, url, time }: DailyEvent, now = new Date()): string {
  const [start, end] = slot(time, now);
  const text = title.replace(/[\\;,]/g, "\\$&");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ChessReMind//EN",
    "BEGIN:VEVENT",
    "UID:daily-review@chessmemo", // fixed, so a new time replaces the old one
    `SEQUENCE:${Math.floor(now.getTime() / 1000)}`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d+/g, "")}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    "RRULE:FREQ=DAILY",
    `SUMMARY:${text}`,
    `URL:${url}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${text}`,
    "TRIGGER:PT0M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function googleCalendarUrl({ title, url, time }: DailyEvent, now = new Date()): string {
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    details: url,
    dates: slot(time, now).join("/"),
    recur: "RRULE:FREQ=DAILY",
  })}`;
}
