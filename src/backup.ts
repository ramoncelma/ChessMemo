import { get, set, update } from "idb-keyval";
import { mergeTrees, parsePgn, treeToPgn } from "./pgnTree";
import { flushAllCaches } from "./persistentCache";
import type { RealGame } from "./games";
import { getSettings, replaceSettings } from "./settings";
import type { ReviewEntry } from "./storage";
import type { Line, Study } from "./types";
import {
  isObj,
  sanitizeCache,
  sanitizeGames,
  sanitizeLog,
  sanitizeStudies,
} from "./validate";
import { filtersSignature, migrateLichessV1, migrateMastersV2 } from "./weights";

// The user's whole dataset as one JSON object: the payload of file backups and
// of the cloud profile. Never put credentials here — the GitHub token, the
// Lichess token and the sync key live under separate, unexported keys.

const STUDIES = "chessmemo.studies";
const LOG = "chessmemo.reviewlog";
const GAMES = "chessmemo.lichessGames";
const MANUAL = "chessmemo.manualGames";
const MASTERS = "chessmemo.mastersCache.v3";
const LICHESS = "chessmemo.lichessCache.v2";
const EVALS = "chessmemo.evalCache.v2";
const CACHES = [MASTERS, LICHESS, EVALS];

export interface Backup {
  v: 1;
  exportedAt: number;
  data: Record<string, unknown>;
  settings?: unknown;
}

export class InvalidBackupError extends Error {
  constructor() {
    super("invalid-backup");
  }
}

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
  return { v: 1, exportedAt: Date.now(), data, settings: getSettings() };
}

// Validate an untrusted payload and bring old cache formats up to date.
export function readBackup(raw: unknown): Backup {
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.data)) throw new InvalidBackupError();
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

// Replace this device's data. Caches are merged: they are shared lookups, not
// user data, and re-fetching them is slow.
export async function importAll(raw: unknown): Promise<void> {
  const b = readBackup(raw);
  await flushAllCaches();
  for (const k of [STUDIES, LOG, GAMES, MANUAL]) await set(k, b.data[k]);
  for (const k of CACHES)
    await update<Record<string, unknown>>(k, (old) => ({
      ...(old ?? {}),
      ...(b.data[k] as object),
    }));
  if (b.settings) replaceSettings(b.settings);
}

// --- Merge ---------------------------------------------------------------------

const lineSig = (l: Line) => l.moves.map((m) => m.san).join(" ");

// Of two copies of a line keep the one practised last.
function moreRecent(a: Line, b: Line): Line {
  const at = a.sched.lastReview ?? 0;
  const bt = b.sched.lastReview ?? 0;
  return bt > at || (bt === at && b.attempts > a.attempts) ? b : a;
}

function mergeStudy(a: Study, b: Study): Study {
  const chapters = a.chapters.map((c) => ({ ...c }));
  // Where each of b's chapters ends up.
  const target = b.chapters.map((bc) => {
    let i = chapters.findIndex((c) => c.pgn === bc.pgn);
    if (i < 0) i = chapters.findIndex((c) => c.name === bc.name);
    if (i < 0) return chapters.push({ ...bc }) - 1;
    if (chapters[i].pgn !== bc.pgn) {
      try {
        const tree = mergeTrees(parsePgn(chapters[i].pgn), parsePgn(bc.pgn));
        chapters[i].pgn = treeToPgn(tree, chapters[i].name);
      } catch {
        // unreadable PGN on one side: keep ours, its lines are merged below
      }
    }
    return i;
  });
  const key = (idx: number, l: Line) => `${idx}|${lineSig(l)}`;
  const lines = new Map(a.lines.map((l) => [key(l.chapterIdx, l), l]));
  for (const l of b.lines) {
    const idx = target[l.chapterIdx] ?? 0;
    const k = key(idx, l);
    const mine = lines.get(k);
    const pick = mine ? moreRecent(mine, l) : l;
    lines.set(k, { ...pick, chapterIdx: idx, id: mine?.id ?? l.id });
  }
  return { ...b, ...a, chapters, lines: [...lines.values()] };
}

function union<T>(a: T[], b: T[], id: (x: T) => string): T[] {
  const m = new Map(b.map((x) => [id(x), x]));
  for (const x of a) m.set(id(x), x);
  return [...m.values()];
}

// Combine two devices' datasets: every repertoire, line and game from both, and
// for each line the most recently practised progress. Local settings win. A
// repertoire deleted on only one side comes back.
export function mergeBackups(localRaw: unknown, remoteRaw: unknown): Backup {
  const a = readBackup(localRaw);
  const b = readBackup(remoteRaw);
  const mine = a.data[STUDIES] as Study[];
  const theirs = b.data[STUDIES] as Study[];
  const byId = new Map(theirs.map((s) => [s.id, s]));
  return {
    v: 1,
    exportedAt: Date.now(),
    settings: a.settings ?? b.settings,
    data: {
      [STUDIES]: [
        ...mine.map((s) => {
          const other = byId.get(s.id);
          return other ? mergeStudy(s, other) : s;
        }),
        ...theirs.filter((s) => !mine.some((m) => m.id === s.id)),
      ],
      [LOG]: union(
        a.data[LOG] as ReviewEntry[],
        b.data[LOG] as ReviewEntry[],
        (e) => `${e.ts}${e.correct}`,
      ).sort((x, y) => x.ts - y.ts),
      [GAMES]: union(a.data[GAMES] as RealGame[], b.data[GAMES] as RealGame[], (g) => g.id),
      [MANUAL]: union(a.data[MANUAL] as RealGame[], b.data[MANUAL] as RealGame[], (g) => g.id),
      ...Object.fromEntries(
        CACHES.map((k) => [k, { ...(b.data[k] as object), ...(a.data[k] as object) }]),
      ),
    },
  };
}

export function hasUserData(b: Backup): boolean {
  return (b.data[STUDIES] as unknown[] | undefined)?.length ? true : false;
}

export const downloadJson = (filename: string, value: unknown): void =>
  downloadFile(filename, JSON.stringify(value), "application/json");

export function downloadFile(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
