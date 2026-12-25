import { del, get, set, update } from "idb-keyval";
import { CACHES } from "./backup";
import { readDocument, SyncError, writeDocument } from "./cloud";
import { absorb } from "./persistentCache";
import { isObj, sanitizeCache } from "./validate";

// The account's copy of what has been looked up: scores and probabilities. It's most of
// the data and rarely changes, so it's a document of its own, uploaded now and then. The
// user's data says what it holds, so other devices only download it when it has changed.
//
// Losing it only means looking things up again: it never stops the user's data from
// being uploaded.

type Stats = Record<string, Record<string, unknown>>;

export interface StatsRef {
  sig: string;
}
interface Known extends StatsRef {
  at: number; // last upload from this device
  unread?: boolean; // another device uploaded it and it isn't here yet
}

const KNOWN_KEY = "chessmemo.syncStats"; // IndexedDB, never exported
const INTERVAL_MS = 15 * 60_000;

export const forgetStats = () => del(KNOWN_KEY);

// Take note of what the user's data, just read, says there is.
export async function noteStats(raw: unknown): Promise<void> {
  if (!isObj(raw) || typeof raw.sig !== "string") return;
  const { sig } = raw;
  if ((await get<Known>(KNOWN_KEY))?.sig === sig) return;
  await set(KNOWN_KEY, { sig, at: 0, unread: true } satisfies Known);
}

let reading: Promise<void> | null = null;

// Download it, if another device has uploaded something new.
export function readStats(): Promise<void> {
  reading ??= read().finally(() => (reading = null));
  return reading;
}

async function read(): Promise<void> {
  const known = await get<Known>(KNOWN_KEY);
  if (!known?.unread) return;
  // It may have changed meanwhile, for instance by signing out.
  const settle = (next: Known | undefined) =>
    update<Known | undefined>(KNOWN_KEY, (now) => (now?.sig === known.sig ? next : now));
  try {
    const doc = await readDocument("stats");
    if (!doc) return await settle(undefined);
    if (!isObj(doc.payload)) throw new SyncError("invalid-data");
    for (const key of CACHES) await absorb(key, sanitizeCache(doc.payload[key]));
    await settle({ ...known, unread: false });
  } catch (err) {
    // Damaged: the next upload replaces it. Otherwise, try again later.
    if (err instanceof SyncError && err.code === "invalid-data") await settle(undefined);
  }
}

// Tells whether two copies hold the same, without comparing them.
async function signature(stats: Stats): Promise<string> {
  const text = Object.entries(stats)
    .flatMap(([cache, entries]) =>
      Object.entries(entries).map(([k, v]) => {
        const { total } = v as { total?: number };
        return `${cache}/${k}=${total ?? JSON.stringify(v)}`;
      }),
    )
    .sort()
    .join("\n");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash).subarray(0, 12), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// Upload it if it has changed and it's time to. "renew" uploads it whatever this device
// remembers. Returns what the user's data should say there is.
export async function uploadStats(
  stats: Stats,
  when: "auto" | "now" | "skip" | "renew",
): Promise<StatsRef | undefined> {
  const known = await get<Known>(KNOWN_KEY);
  const pointer = known && { sig: known.sig };
  if (when === "skip" || (known?.unread && when !== "renew")) return pointer;
  if (!known && Object.values(stats).every((e) => Object.keys(e).length === 0))
    return undefined;

  const sig = await signature(stats);
  if (known && when !== "renew") {
    if (sig === known.sig) return pointer;
    if (when === "auto" && Date.now() - known.at < INTERVAL_MS) return pointer;
  }
  try {
    await writeDocument("stats", stats, "any");
    await set(KNOWN_KEY, { sig, at: Date.now() } satisfies Known);
    return { sig };
  } catch {
    if (known) await set(KNOWN_KEY, { ...known, at: Date.now() }); // don't insist
    return pointer;
  }
}
