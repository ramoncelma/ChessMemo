import { del, get, set, update } from "idb-keyval";
import { CACHES } from "./backup";
import { decryptJson, encryptJson, gunzipJson, gzipJson, isEnvelope, type SyncKey } from "./crypto";
import { createGist, deleteGist, findGists, readGist, SyncError, updateGist } from "./gist";
import { absorb } from "./persistentCache";
import { isObj, sanitizeCache } from "./validate";

// The cloud copy of what has been looked up: scores and probabilities. It's most of the
// data and rarely changes, so it has its own gist, uploaded now and then. (GitHub answers
// every upload with the contents of all the gist's files, so a second file in the profile's
// gist would still be downloaded each time.) The profile's gist says which one it is and
// what it holds, so other devices only download it when it has changed.
//
// Losing it only means looking things up again: it never stops the user's data from
// being uploaded.

type Stats = Record<string, Record<string, unknown>>;

export interface StatsRef {
  gist: string;
  sig: string;
}
interface Known extends StatsRef {
  at: number; // last upload from this device
  salt?: string; // of the key it's encrypted with
  unread?: boolean; // another device uploaded it and it isn't here yet
}

const KNOWN_KEY = "chessmemo.syncStats"; // IndexedDB, never exported
const FILE = "chessmemo-stats.json";
const DESC_PREFIX = "ChessMemo statistics: ";
const INTERVAL_MS = 15 * 60_000;

export const forgetStats = () => del(KNOWN_KEY);

// Take note of what the profile's gist, just read, points to.
export async function noteStats(raw: unknown): Promise<void> {
  if (!isObj(raw) || typeof raw.sig !== "string") return;
  const { gist, sig } = raw;
  if (typeof gist !== "string" || !/^\w+$/.test(gist)) return;
  const known = await get<Known>(KNOWN_KEY);
  if (known?.gist === gist && known.sig === sig) return;
  await set(KNOWN_KEY, { gist, sig, at: 0, unread: true } satisfies Known);
}

let reading: Promise<void> | null = null;

// Download it, if another device has uploaded something new.
export function readStats(token: string): Promise<void> {
  reading ??= read(token).finally(() => (reading = null));
  return reading;
}

async function read(token: string): Promise<void> {
  const known = await get<Known>(KNOWN_KEY);
  if (!known?.unread) return;
  // It may have changed meanwhile, for instance by signing out.
  const settle = (next: Known | undefined) =>
    update<Known | undefined>(KNOWN_KEY, (now) =>
      now?.gist === known.gist && now.sig === known.sig ? next : now,
    );
  try {
    const { payload } = await readGist(token, known.gist, FILE);
    let stats: unknown;
    let salt: string | undefined;
    if (isEnvelope(payload)) {
      const key = await get<SyncKey>("chessmemo.syncKey");
      if (key?.salt !== payload.salt) return;
      stats = await decryptJson(payload, key);
      salt = key.salt;
    } else {
      stats = await gunzipJson((payload as { gzip: string }).gzip);
    }
    if (!isObj(stats)) throw new SyncError("invalid-data");
    for (const key of CACHES) await absorb(key, sanitizeCache(stats[key]));
    await settle({ ...known, salt, unread: false });
  } catch (err) {
    // Gone or damaged: the next upload makes a new one. Otherwise, try again later.
    const later = err instanceof SyncError && !["not-found", "invalid-data"].includes(err.code);
    if (!later) await settle(undefined);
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

// Upload it if it has changed and it's time to. "renew" replaces the gist, and so its
// history; that also happens when encryption changes. Returns what to point to.
export async function uploadStats(
  token: string,
  name: string,
  stats: Stats,
  key: SyncKey | undefined,
  when: "auto" | "now" | "skip" | "renew",
): Promise<StatsRef | undefined> {
  const known = await get<Known>(KNOWN_KEY);
  const pointer = known && { gist: known.gist, sig: known.sig };
  if (when === "skip" || (known?.unread && when !== "renew")) return pointer;

  const renew = when === "renew" || !known || known.salt !== key?.salt;
  const empty = Object.values(stats).every((e) => Object.keys(e).length === 0);
  const sig = await signature(stats);
  if (known && !renew) {
    if (sig === known.sig) return pointer;
    if (when === "auto" && Date.now() - known.at < INTERVAL_MS) return pointer;
  }

  if (renew) {
    if (!known && empty && when !== "renew") return undefined;
    // An error here must be seen: a readable copy could be left behind.
    for (const id of await findGists(token, DESC_PREFIX + name)) await deleteGist(token, id);
    await forgetStats();
    if (empty) return undefined;
  }

  const content = JSON.stringify(
    key ? await encryptJson(stats, key) : { v: 1, gzip: await gzipJson(stats) },
  );
  const next = { sig, at: Date.now(), salt: key?.salt };
  try {
    const gist = renew
      ? (await createGist(token, DESC_PREFIX + name, FILE, content)).id
      : (await updateGist(token, known!.gist, FILE, content), known!.gist);
    await set(KNOWN_KEY, { gist, ...next } satisfies Known);
    return { gist, sig };
  } catch (err) {
    if (renew) return undefined;
    if (err instanceof SyncError && err.code === "not-found") {
      await forgetStats(); // the next upload makes a new one
      return undefined;
    }
    await set(KNOWN_KEY, { ...known!, at: next.at }); // don't insist
    return pointer;
  }
}
