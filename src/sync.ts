import { del, get, set } from "idb-keyval";
import {
  asBase,
  exportAll,
  hasUserData,
  importAll,
  mergeBackups,
  NewerBackupError,
  readBackup,
  statsOf,
  type Backup,
} from "./backup";
import {
  ACCOUNT_KEY,
  endAllSessions,
  endSession,
  fetchAccount,
  fetchRevisions,
  readDocument,
  removeAccount,
  SyncError,
  writeDocument,
  type Account,
  type SyncErrorCode,
} from "./cloud";
import { packLog } from "./compact";
import { clearLocalChange, getLocalChange, noteLocalChange, onDirty } from "./dirty";
import { getSettings, replaceSettings, setLichessToken } from "./settings";
import { forgetStats, noteStats, readStats, uploadStats, type StatsRef } from "./syncStats";
import { fetchParts, joinStudies, partsNeeded, splitStudies, type Parts } from "./syncParts";
import { ChangedError, replaceData, storedRevision, type ReviewEntry } from "./storage";
import type { Study } from "./types";
import { isObj } from "./validate";

export { SyncError, type SyncErrorCode };

// The account's copy of the whole dataset, on the app's server. The app works on the
// data in the browser and keeps that copy up to date.
//
// Overwrites are guarded: the device remembers the revision it last saw, and the server
// refuses an upload based on another one instead of discarding what another device wrote.
//
// Looked-up scores and probabilities are most of the data and rarely change, so they
// are a document of their own (see `syncStats.ts`). So are the repertoires' moves and notes
// (see `syncParts.ts`), so that practising a line uploads little more than the progress.

const BASE_KEY = "chessmemo.syncBase"; // IndexedDB, never exported
const SENT_KEY = "chessmemo.syncSent"; // IndexedDB, never exported
const STUDIES = "chessmemo.studies";
const LOG = "chessmemo.reviewlog";
const GAMES = "chessmemo.lichessGames";
const MANUAL = "chessmemo.manualGames";
const PUSH_DELAY_MS = 5_000;
const START_PATIENCE_MS = 3_000; // for another tab to finish syncing

export interface Profile extends Account {
  lastSyncedAt: number;
  lastVersion?: string; // revision this device is based on
}

// --- Observable state ------------------------------------------------------------

export type SyncState =
  | { kind: "off" }
  | { kind: "ok" }
  | { kind: "pending" } // local edits waiting to be pushed
  | { kind: "syncing" }
  | { kind: "offline" }
  | { kind: "stale" } // another device pushed; reload to get it
  | { kind: "conflict" }
  // `recreated`: the other account is the same person's, who deleted the first one.
  | { kind: "error"; code: SyncErrorCode; detail: string; recreated?: boolean };

const listeners = new Set<() => void>();
let state: SyncState = { kind: getAccount() ? "ok" : "off" };

export const getSyncState = () => state;
export function subscribeSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setState(next: SyncState) {
  state = next;
  for (const fn of listeners) fn();
}

// This device's data belongs to `mine`, and the session is another account's.
function otherAccount(mine: Account, signedIn: Account) {
  const [a, b] = [mine, signedIn].map((x) => x.provider ?? "google");
  const sameEmail = mine.email === signedIn.email;
  // One with Google and another with Apple are both alive: say which one is meant.
  const detail = sameEmail && a !== b ? `${mine.email} (${a === "apple" ? "Apple" : "Google"})` : mine.email;
  setState({ kind: "error", code: "other-account", detail, recreated: sameEmail && a === b });
}

function fail(err: unknown): SyncError {
  const e =
    err instanceof SyncError
      ? err
      : new SyncError("invalid-data", err instanceof Error ? err.message : "");
  if (e.code === "offline") setState({ kind: "offline" });
  else if (e.code === "conflict") setState({ kind: "conflict" });
  else {
    const detail = e.code === "other-account" ? (getAccount()?.email ?? "") : e.detail;
    setState({ kind: "error", code: e.code, detail });
  }
  return e;
}

// --- Account ----------------------------------------------------------------------

export function getAccount(): Profile | null {
  try {
    const p = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as Profile;
    return p?.id && p.email ? p : null;
  } catch {
    return null;
  }
}

function saveAccount(p: Profile) {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(p));
}

async function forgetAccount(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  clearLocalChange();
  await forgetBase();
  await del(SENT_KEY);
  await forgetStats();
  // Last: other tabs reload when they see it go.
  localStorage.removeItem(ACCOUNT_KEY);
  setState({ kind: "off" });
}

// Remove the user's data from this device, so that nobody else who uses it gets it.
export async function clearDevice(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  await replaceData([STUDIES, LOG, GAMES, MANUAL].map((k) => [k, []]));
  const { lang, theme } = getSettings();
  replaceSettings({ lang, theme });
  setLichessToken("");
  await forgetAccount();
}

// Rejects, changing nothing, if there are changes that can't be uploaded. With
// `everywhere`, the other devices keep their data but stop syncing.
export async function signOut(everywhere = false): Promise<void> {
  if (getAccount() && getLocalChange() > 0) await pushToCloud();
  try {
    await (everywhere ? endAllSessions() : endSession());
  } catch (err) {
    // Without a session there's nothing to end here, but the others can't be ended either.
    if (everywhere || !(err instanceof SyncError && err.code === "auth")) throw fail(err);
  }
  await clearDevice();
}

// The data on this device stays: it's the only copy left.
export async function deleteAccount(): Promise<void> {
  try {
    await removeAccount();
  } catch (err) {
    throw fail(err);
  }
  await forgetAccount();
}

// --- Reading the account's copy -----------------------------------------------------

interface Remote {
  backup: Backup;
  stats: unknown; // what the scores and probabilities hold
  version: string;
}

async function readRemote(): Promise<Remote> {
  let here: Parts | undefined;
  for (let i = 1; ; i++) {
    const doc = await readDocument("data");
    if (!doc) throw new SyncError("invalid-data");
    let payload = doc.payload;
    if (isObj(payload) && payload.v === 4 && isObj(payload.data)) {
      const studies = payload.data[STUDIES];
      here ??= await partsHere();
      const parts = await fetchParts(partsNeeded(studies), here);
      if (!parts) {
        // Another device has just replaced the copy, and its old parts went with it.
        if (i < 5) continue;
        throw new SyncError("invalid-data");
      }
      try {
        payload = {
          ...payload,
          v: 3,
          data: { ...payload.data, [STUDIES]: joinStudies(studies, parts) },
        };
      } catch {
        throw new SyncError("invalid-data");
      }
    }
    try {
      return {
        backup: readBackup(payload),
        stats: (payload as { stats?: unknown }).stats,
        version: doc.revision,
      };
    } catch (err) {
      throw new SyncError(err instanceof NewerBackupError ? "newer" : "invalid-data");
    }
  }
}

// What this device already has doesn't need downloading.
async function partsHere(): Promise<Parts> {
  try {
    return (await splitStudies((await get<Study[]>(STUDIES)) ?? [])).parts;
  } catch {
    return new Map();
  }
}

// What is uploaded: the backup in its compact form. Versions of the app that don't
// know it must refuse it rather than drop what they can't read, hence `v: 4`
// (3 had the repertoires whole; 2, also the review log in full, with less in it).
async function seal(
  b: Backup,
  stats: StatsRef | undefined,
): Promise<{ value: unknown; parts: Parts }> {
  const data: Record<string, unknown> = { ...b.data };
  const { studies, parts } = await splitStudies((data[STUDIES] ?? []) as Study[]);
  data[STUDIES] = studies;
  data[LOG] = packLog((data[LOG] ?? []) as ReviewEntry[]);
  for (const key of Object.keys(statsOf(b))) delete data[key];
  return { value: { ...b, v: 4, data, stats }, parts };
}

// --- Operations -------------------------------------------------------------------------

// The copy this device and the cloud last had in common, and its revision.
// Comparing with it tells what each side deleted or changed since.
interface Base {
  version: string;
  backup: Backup;
}

export const forgetBase = () => del(BASE_KEY);

async function rememberBase(version: string | undefined, backup: Backup): Promise<void> {
  if (!version) return forgetBase();
  await set(BASE_KEY, { version, backup: asBase(backup) } satisfies Base);
}

// `stamp` is when this device had last changed as `synced` was read from it.
async function recordSync(
  version: string | undefined,
  synced: Backup,
  stamp?: number,
): Promise<void> {
  await rememberBase(version, synced);
  // Before saving the account: other tabs hear of that, and look at what's pending.
  if (getLocalChange() === stamp) clearLocalChange();
  const p = getAccount();
  if (p) saveAccount({ ...p, lastVersion: version, lastSyncedAt: Date.now() });
}

// The last upload whose answer hasn't arrived. The server may have saved it all the same,
// for instance if the phone was locked just then.
interface Sent extends Base {
  stamp: number;
}

// If the account's copy is that upload, take note of it as if the answer had arrived.
// Otherwise it would look like another device's.
async function recogniseOwn(remote: string | null): Promise<boolean> {
  const sent = await get<Sent>(SENT_KEY);
  if (!remote || sent?.version !== remote) return false;
  await recordSync(sent.version, sent.backup, sent.stamp);
  await del(SENT_KEY);
  return true;
}

// Combine the cloud copy into this device's data and leave the result to be
// uploaded. The app's memory is out of date until the page reloads.
async function mergeRemote(): Promise<void> {
  const { backup: theirs, stats, version } = await readRemote();
  const seen = getAccount()?.lastVersion;
  const base = await get<Base>(BASE_KEY);
  // A base from any other revision would mistake new things for deleted ones.
  const usable = seen && base?.version === seen ? base.backup : undefined;
  for (let i = 1; ; i++) {
    const basis = { revision: await storedRevision() };
    try {
      await importAll(mergeBackups(await exportAll(), theirs, usable), basis);
      break;
    } catch (err) {
      // Something was saved while combining: combine again with it.
      if (!(err instanceof ChangedError) || i === 5) throw err;
    }
  }
  noteLocalChange();
  await noteStats(stats);
  await recordSync(version, theirs);
}

// With `basis`, only if nothing has been saved here since that revision.
async function takeRemote(basis?: { revision: string | undefined }): Promise<void> {
  const { backup: theirs, stats, version } = await readRemote();
  try {
    await importAll(theirs, basis);
  } catch (err) {
    throw err instanceof ChangedError ? new SyncError("conflict") : err;
  }
  await noteStats(stats);
  clearLocalChange();
  await recordSync(version, theirs);
}

// Two tabs syncing at once would take each other for another device. Rejects without
// running `fn` if it has to wait longer than `patience`. It can't be nested.
async function exclusive(fn: () => Promise<void>, patience?: number): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks) return fn();
  const signal = patience ? AbortSignal.timeout(patience) : undefined;
  await navigator.locks.request("chessmemo.sync", { signal }, fn);
}

let pushing: Promise<void> | null = null;

// Scores and probabilities: "auto" uploads them now and then, "now" if they've changed,
// "skip" leaves them for later, when there may not be time to upload much.
type StatsWhen = "auto" | "now" | "skip" | "renew";

async function push(force: boolean, when: StatsWhen): Promise<void> {
  if (!getAccount()) return;
  setState({ kind: "syncing" });
  if (await get(SENT_KEY)) await recogniseOwn((await fetchRevisions()).data);
  const p = getAccount();
  if (!p) return;
  const expected = (force ? (await fetchRevisions()).data : p.lastVersion) ?? "none";
  if (when !== "skip") await readStats();
  const stamp = getLocalChange();
  const backup = await exportAll();
  const stats = await uploadStats(statsOf(backup), when);
  const version = crypto.randomUUID();
  await set(SENT_KEY, { version, stamp, backup: asBase(backup) } satisfies Sent);
  const { value, parts } = await seal(backup, stats);
  await writeDocument("data", value, expected, { revision: version, parts });
  await recordSync(version, backup, stamp);
  await del(SENT_KEY);
  if (getLocalChange() === 0) setState({ kind: "ok" });
  else schedulePush(); // edited while uploading
}

// Upload this device's data. Rejects with "conflict" when another device has
// pushed since, unless `force`.
export function pushToCloud(force = false, when: StatsWhen = "now"): Promise<void> {
  const run = (pushing ?? Promise.resolve())
    .catch(() => {})
    .then(() => exclusive(() => push(force, when)))
    .catch((err) => {
      throw fail(err);
    });
  pushing = run;
  return run;
}

// Replace this device's data with the cloud copy. The page must be reloaded, and
// until then it isn't "up to date": anything done in between would be lost.
export async function pullFromCloud(): Promise<void> {
  setState({ kind: "syncing" });
  try {
    await exclusive(() => takeRemote());
  } catch (err) {
    throw fail(err);
  }
}

// Combine both copies on this device. The page must be reloaded, which uploads the
// result: waiting for the upload here would let the app save its old data over it.
export async function mergeWithCloud(): Promise<void> {
  setState({ kind: "syncing" });
  try {
    await exclusive(() => mergeRemote());
  } catch (err) {
    throw fail(err);
  }
}

// --- Automatic sync --------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | null = null;

function schedulePush() {
  if (!getAccount() || state.kind === "conflict") return;
  // Nothing gets uploaded until the user signs in again.
  if (state.kind === "error" && ["auth", "other-account"].includes(state.code)) return;
  setState({ kind: "pending" });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    pushToCloud(false, "auto").catch(() => {}); // shown through SyncState
  }, PUSH_DELAY_MS);
}

function flush() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  pushToCloud(false, "skip").catch(() => {});
}

// If the base was lost, fetch it again.
async function ensureBase(version: string): Promise<void> {
  try {
    if ((await get<Base>(BASE_KEY))?.version === version) return;
    const remote = await readRemote();
    await rememberBase(remote.version, remote.backup);
  } catch {
    // offline: until there's one, combining keeps everything
  }
}

export type SignInResult = "ok" | "cancelled" | "error" | "unavailable";

// What the server says on coming back from a sign-in. It's removed from the address.
export function takeSignInResult(): SignInResult | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get("signin");
  if (value === null) return null;
  url.searchParams.delete("signin");
  window.history.replaceState(window.history.state, "", url);
  const known: readonly SignInResult[] = ["ok", "cancelled", "error", "unavailable"];
  return known.find((r) => r === value) ?? null;
}

// Once at start-up, before the app reads its data. `signedIn` when the user has just
// come back from signing in.
export async function syncOnStart(signedIn = false): Promise<void> {
  if (signedIn) {
    setState({ kind: "syncing" });
    try {
      const account = await fetchAccount();
      const known = getAccount();
      if (known && known.id !== account.id) {
        // Never mix two people's data.
        otherAccount(known, account);
        return;
      }
      saveAccount({ lastSyncedAt: 0, ...known, ...account });
    } catch (err) {
      fail(err);
      return;
    }
  }
  const p = getAccount();
  if (!p) return;
  setState({ kind: "syncing" });
  try {
    await exclusive(() => start(p), START_PATIENCE_MS);
  } catch {
    // Another tab is at it, and will leave the result here.
    if (getLocalChange() > 0) schedulePush();
    else setState({ kind: "ok" });
  }
  void readStats(); // the app doesn't wait for them
}

async function start(p: Profile): Promise<void> {
  try {
    // The cookie may belong to another account by now.
    const account = await fetchAccount();
    if (account.id !== p.id) {
      otherAccount(p, account);
      return;
    }
    const basis = { revision: await storedRevision() };
    const remote = (await fetchRevisions()).data;
    if (await recogniseOwn(remote)) p = getAccount() ?? p;
    const dirty = getLocalChange() > 0;
    if (!remote) {
      // The first device of this account.
      saveAccount({ ...p, lastVersion: undefined });
      return await push(false, "renew");
    }
    if (p.lastVersion === remote) {
      if (dirty) return await push(false, "skip");
      setState({ kind: "ok" });
      void ensureBase(remote);
      return;
    }
    if (dirty && p.lastVersion) throw new SyncError("conflict");
    if (dirty || (!p.lastVersion && hasUserData(await exportAll()))) {
      // New on this device, with data of its own: combining is always safe.
      await mergeRemote();
      await push(false, "skip");
      return;
    }
    await takeRemote(basis);
    setState({ kind: "ok" });
  } catch (err) {
    fail(err);
  }
}

// Has another device pushed since? Checked when the app comes back to the front.
async function checkRemote() {
  const p = getAccount();
  if (!p?.lastVersion || !["ok", "offline"].includes(state.kind)) return;
  try {
    const remote = (await fetchRevisions()).data;
    await recogniseOwn(remote);
    if (remote && remote !== getAccount()?.lastVersion && !timer) {
      setState(getLocalChange() > 0 ? { kind: "conflict" } : { kind: "stale" });
    } else if (state.kind === "offline") {
      if (getLocalChange() > 0) schedulePush();
      else setState({ kind: "ok" });
    }
  } catch (err) {
    if (err instanceof SyncError && ["auth", "other-account"].includes(err.code)) fail(err);
    // otherwise still offline
  }
}

let started = false;
export function startAutoSync(): void {
  if (started) return;
  started = true;
  onDirty(schedulePush);
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      flush();
    } else if (Date.now() - hiddenAt > 60_000) {
      void checkRemote();
    }
  });
  window.addEventListener("online", () => void checkRemote());
  // Another tab synced, solved a conflict, signed in or signed out.
  const owner = getAccount()?.id;
  window.addEventListener("storage", (e) => {
    if (e.key !== ACCOUNT_KEY) return;
    // The data under this tab has changed hands.
    if (getAccount()?.id !== owner) window.location.reload();
    else if (owner && !timer && state.kind !== "syncing")
      setState({ kind: getLocalChange() > 0 ? "pending" : "ok" });
  });
}
