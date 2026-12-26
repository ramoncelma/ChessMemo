import { get, update } from "idb-keyval";
import { mergeFields, mergeLists, mergeStudies } from "./merge";
import { flushAllCaches } from "./persistentCache";
import type { RealGame } from "./games";
import { getSettings, replaceSettings } from "./settings";
import { replaceData, type ReviewEntry } from "./storage";
import type { Study } from "./types";
import {
  isObj,
  sanitizeCache,
  sanitizeGames,
  sanitizeLog,
  sanitizeStudies,
} from "./validate";
import { filtersSignature, migrateLichessV1, migrateMastersV2 } from "./weights";

// The user's whole dataset as one JSON object: the payload of file backups and
// of the account's copy. Never put credentials here: the Lichess token lives under
// a separate, unexported key.

const STUDIES = "chessmemo.studies";
const LOG = "chessmemo.reviewlog";
const GAMES = "chessmemo.lichessGames";
const MANUAL = "chessmemo.manualGames";
const MASTERS = "chessmemo.mastersCache.v3";
const LICHESS = "chessmemo.lichessCache.v2";
const EVALS = "chessmemo.evalCache.v2";
export const CACHES = [MASTERS, LICHESS, EVALS];

export interface Backup {
  v: 1;
  exportedAt: number;
  data: Record<string, unknown>;
  settings?: Record<string, unknown>;
}

export class InvalidBackupError extends Error {
  constructor() {
    super("invalid-backup");
  }
}

// Written by a later version of the app than this one.
export class NewerBackupError extends InvalidBackupError {}

// The looked-up data, which the cloud keeps apart.
export const statsOf = (b: Backup): Record<string, Record<string, unknown>> =>
  Object.fromEntries(CACHES.map((k) => [k, (b.data[k] ?? {}) as Record<string, unknown>]));

export async function exportAll(): Promise<Backup> {
  await flushAllCaches();
  const data: Record<string, unknown> = {};
  for (const k of [STUDIES, LOG, GAMES, MANUAL, EVALS]) data[k] = await get(k);
  // Explorer data for filters no longer in use would only bloat the payload.
  for (const [key, source] of [[MASTERS, "gm"], [LICHESS, "lichess"]] as const) {
    const prefix = `${filtersSignature(source)}::`;
    data[key] = Object.fromEntries(
      Object.entries((await get<Record<string, unknown>>(key)) ?? {}).filter(
        ([k]) => k.startsWith(prefix),
      ),
    );
  }
  return { v: 1, exportedAt: Date.now(), data, settings: { ...getSettings() } };
}

// Validate an untrusted payload and bring old cache formats up to date.
export function readBackup(raw: unknown): Backup {
  if (isObj(raw) && typeof raw.v === "number" && raw.v > 3) throw new NewerBackupError();
  // 2 and 3 are the cloud's compact forms: `validate.ts` reads them all.
  if (!isObj(raw) || ![1, 2, 3].includes(raw.v as number) || !isObj(raw.data))
    throw new InvalidBackupError();
  const d = raw.data;
  const settings = isObj(raw.settings) ? { ...raw.settings } : undefined;
  if (settings) delete settings.lichessToken;
  const old = <T,>(key: string, fn: (e: never) => T) =>
    isObj(d[key]) ? fn(sanitizeCache(d[key]) as never) : {};
  const gmYears = `y=${settings?.mastersSinceYear ?? ""}-${settings?.mastersUntilYear ?? ""}`;
  return {
    v: 1,
    exportedAt: typeof raw.exportedAt === "number" ? raw.exportedAt : 0,
    settings,
    data: {
      [STUDIES]: sanitizeStudies(d[STUDIES]),
      [LOG]: sanitizeLog(d[LOG]),
      [GAMES]: sanitizeGames(d[GAMES]),
      [MANUAL]: sanitizeGames(d[MANUAL]),
      [MASTERS]: {
        ...old("chessmemo.mastersCache.v2", (e) => migrateMastersV2(e, gmYears)),
        ...sanitizeCache(d[MASTERS]),
      },
      [LICHESS]: {
        ...old("chessmemo.lichessCache.v1", (e) => migrateLichessV1(e)),
        ...sanitizeCache(d[LICHESS]),
      },
      [EVALS]: sanitizeCache(d[EVALS]),
    },
  };
}

// Replace this device's data. A running app must reload afterwards, even if a later
// step fails: see `replaceData`. Caches are merged: they are shared lookups, not
// user data, and re-fetching them is slow.
export async function importAll(
  raw: unknown,
  basis?: { revision: string | undefined },
): Promise<void> {
  const b = readBackup(raw);
  await flushAllCaches();
  await replaceData(
    [STUDIES, LOG, GAMES, MANUAL].map((k) => [k, b.data[k]]),
    basis,
  );
  for (const k of CACHES)
    await update<Record<string, unknown>>(k, (old) => ({
      ...(old ?? {}),
      ...(b.data[k] as object),
    }));
  if (b.settings) replaceSettings(b.settings);
}

// --- Merge ---------------------------------------------------------------------

function union<T>(a: T[], b: T[], id: (x: T) => string): T[] {
  const m = new Map(b.map((x) => [id(x), x]));
  for (const x of a) m.set(id(x), x);
  return [...m.values()];
}

// Combine two devices' datasets. With `base`, the copy both started from, what one
// side deleted or changed is applied to the other (see `merge.ts`); without it,
// everything from both is kept and local settings win.
export function mergeBackups(localRaw: unknown, remoteRaw: unknown, baseRaw?: unknown): Backup {
  const a = readBackup(localRaw);
  const b = readBackup(remoteRaw);
  const base = baseRaw ? readBackup(baseRaw) : undefined;
  const studies = (x?: Backup) => x?.data[STUDIES] as Study[];
  const games = (x: Backup | undefined, key: string) => x?.data[key] as RealGame[];
  return {
    v: 1,
    exportedAt: Date.now(),
    settings:
      a.settings && b.settings
        ? mergeFields(a.settings, b.settings, base?.settings)
        : (a.settings ?? b.settings),
    data: {
      [STUDIES]: mergeStudies(studies(a), studies(b), studies(base)),
      [LOG]: union(
        a.data[LOG] as ReviewEntry[],
        b.data[LOG] as ReviewEntry[],
        (e) => `${e.ts}${e.correct}`,
      ).sort((x, y) => x.ts - y.ts),
      [GAMES]: union(games(a, GAMES), games(b, GAMES), (g) => g.id),
      [MANUAL]: mergeLists(games(a, MANUAL), games(b, MANUAL), games(base, MANUAL)),
      ...Object.fromEntries(
        CACHES.map((k) => [k, { ...(b.data[k] as object), ...(a.data[k] as object) }]),
      ),
    },
  };
}

// The part of a dataset worth remembering as a base: what the user can delete or
// change, not the looked-up data.
export const asBase = (b: Backup): Backup => ({
  v: 1,
  exportedAt: b.exportedAt,
  data: { [STUDIES]: b.data[STUDIES], [MANUAL]: b.data[MANUAL] },
  settings: b.settings,
});

export function hasUserData(b: Backup): boolean {
  return (b.data[STUDIES] as unknown[] | undefined)?.length ? true : false;
}

export const downloadJson = (filename: string, value: unknown): void =>
  downloadFile(filename, JSON.stringify(value), "application/json");

export const downloadBackup = async (): Promise<void> =>
  downloadJson(`chessremind-${new Date().toISOString().slice(0, 10)}.json`, await exportAll());

export function downloadFile(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
