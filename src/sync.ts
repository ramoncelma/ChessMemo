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
import { packLog, packStudies } from "./compact";
import {
  decryptJson,
  deriveSyncKey,
  encryptJson,
  isEnvelope,
  type Envelope,
  type SyncKey,
} from "./crypto";
import { clearLocalChange, getLocalChange, noteLocalChange, onDirty } from "./dirty";
import {
  api,
  createGist,
  deleteGist,
  findGists,
  readGist,
  SyncError,
  updateGist,
  type SyncErrorCode,
} from "./gist";
import { forgetStats, noteStats, readStats, uploadStats, type StatsRef } from "./syncStats";
import { ChangedError, storedRevision, type ReviewEntry } from "./storage";
import type { Study } from "./types";

export { SyncError, type SyncErrorCode };

// Cloud profile: the whole dataset in one secret GitHub gist owned by the user.
//
// "Secret" means unlisted, not private — anyone with the URL can read it — so
// credentials never go in, and the user can turn on encryption.
//
// Overwrites are guarded: the profile remembers the gist revision it last saw,
// and a push that finds a different one stops with a conflict instead of
// discarding what another device wrote.
//
// Looked-up scores and probabilities are most of the data and rarely change, so they
// go in a gist of their own (see `syncStats.ts`), which this one points to.

const PROFILE_KEY = "chessmemo.profile";
const SYNC_KEY = "chessmemo.syncKey"; // IndexedDB, holds a CryptoKey
const BASE_KEY = "chessmemo.syncBase"; // IndexedDB, never exported
const STUDIES = "chessmemo.studies";
const LOG = "chessmemo.reviewlog";
const GIST_FILE = "chessmemo.json";
const GIST_DESC_PREFIX = "ChessMemo profile: ";
const PUSH_DELAY_MS = 5_000;
const START_PATIENCE_MS = 3_000; // for another tab to finish syncing

export interface Profile {
  name: string;
  token: string;
  gistId: string;
  lastSyncedAt: number;
  lastVersion?: string; // gist revision this device is based on
  encrypted?: boolean; // the cloud copy is an encryption envelope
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
  | { kind: "locked" } // encrypted and this device has no passphrase
  | { kind: "error"; code: SyncErrorCode; detail: string };

const listeners = new Set<() => void>();
let state: SyncState = { kind: getProfile() ? "ok" : "off" };

export const getSyncState = () => state;
export function subscribeSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setState(next: SyncState) {
  state = next;
  for (const fn of listeners) fn();
}

function fail(err: unknown): SyncError {
  const e =
    err instanceof SyncError
      ? err
      : new SyncError("invalid-data", err instanceof Error ? err.message : "");
  if (e.code === "offline") setState({ kind: "offline" });
  else if (e.code === "conflict") setState({ kind: "conflict" });
  else if (e.code === "passphrase") setState({ kind: "locked" });
  else setState({ kind: "error", code: e.code, detail: e.detail });
  return e;
}

// --- Profile ----------------------------------------------------------------------

export function getProfile(): Profile | null {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null") as Profile;
    return p?.token && p.gistId ? p : null;
  } catch {
    return null;
  }
}

function saveProfile(p: Profile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

export async function signOut(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  localStorage.removeItem(PROFILE_KEY);
  clearLocalChange();
  await del(SYNC_KEY);
  await forgetBase();
  await forgetStats();
  setState({ kind: "off" });
}

// --- Reading the profile ------------------------------------------------------------

const findGist = async (token: string, name: string): Promise<string | undefined> =>
  (await findGists(token, GIST_DESC_PREFIX + name))[0];

async function latestVersion(p: Profile): Promise<string | undefined> {
  const list = (await (
    await api(p.token, `/${p.gistId}/commits?per_page=1`)
  ).json()) as { version: string }[];
  return list[0]?.version;
}

interface Remote {
  payload: unknown; // parsed file: a backup or an envelope
  version?: string;
}

// Read the linked gist. If it's gone (recreated from another device) look the
// profile up again by name.
async function readLinked(): Promise<Remote> {
  const p = getProfile();
  if (!p) throw new SyncError("not-found");
  try {
    return await readGist(p.token, p.gistId, GIST_FILE);
  } catch (err) {
    if (!(err instanceof SyncError) || err.code !== "not-found") throw err;
    const gistId = await findGist(p.token, p.name);
    if (!gistId || gistId === p.gistId) throw err;
    saveProfile({ ...p, gistId, lastVersion: undefined });
    return readGist(p.token, gistId, GIST_FILE);
  }
}

// --- Encryption -----------------------------------------------------------------------

const syncKey = () => get<SyncKey>(SYNC_KEY);

interface Opened {
  backup: Backup;
  stats: unknown; // where the scores and probabilities are
}

async function open(payload: unknown): Promise<Opened> {
  let raw = payload;
  const p = getProfile();
  const encrypted = isEnvelope(payload);
  if (p && !!p.encrypted !== encrypted) saveProfile({ ...p, encrypted });
  if (encrypted) {
    const k = await syncKey();
    if (!k || k.salt !== payload.salt) throw new SyncError("passphrase");
    try {
      raw = await decryptJson(payload, k);
    } catch {
      throw new SyncError("bad-passphrase");
    }
  }
  try {
    return { backup: readBackup(raw), stats: (raw as { stats?: unknown }).stats };
  } catch (err) {
    throw new SyncError(err instanceof NewerBackupError ? "newer" : "invalid-data");
  }
}

// The key to upload with, if the profile is encrypted.
async function sealKey(): Promise<SyncKey | undefined> {
  if (!getProfile()?.encrypted) return undefined;
  const k = await syncKey();
  // Never put a readable copy where there was an encrypted one.
  if (!k) throw new SyncError("passphrase");
  return k;
}

// What goes in the gist: the backup in its compact form. Versions of the app that
// don't know it must refuse it rather than drop what they can't read, hence `v: 3`
// (2 had the review log in full, with less in it).
async function seal(b: Backup, stats: StatsRef | undefined, k?: SyncKey): Promise<string> {
  const data: Record<string, unknown> = { ...b.data };
  data[STUDIES] = await packStudies((data[STUDIES] ?? []) as Study[]);
  data[LOG] = packLog((data[LOG] ?? []) as ReviewEntry[]);
  for (const key of Object.keys(statsOf(b))) delete data[key];
  const compact = { ...b, v: 3, data, stats };
  return JSON.stringify(k ? await encryptJson(compact, k) : compact);
}

// Unlock an already encrypted profile on this device.
export async function unlock(passphrase: string): Promise<void> {
  const { payload } = await readLinked();
  if (!isEnvelope(payload)) return;
  const e: Envelope = payload;
  const k = await deriveSyncKey(passphrase, e.salt, e.iterations);
  try {
    await decryptJson(e, k);
  } catch {
    throw new SyncError("bad-passphrase");
  }
  await set(SYNC_KEY, k);
}

// Turn encryption on (or change the passphrase). The gist is replaced by a new
// one because the old one keeps every readable revision in its history.
export async function enableEncryption(passphrase: string): Promise<void> {
  await reconcileOrThrow();
  await set(SYNC_KEY, await deriveSyncKey(passphrase));
  saveProfile({ ...getProfile()!, encrypted: true });
  await recreateGist();
}

export async function disableEncryption(): Promise<void> {
  await reconcileOrThrow();
  saveProfile({ ...getProfile()!, encrypted: false });
  await pushToCloud();
  await del(SYNC_KEY);
}

async function reconcileOrThrow() {
  const p = getProfile();
  if (p?.lastVersion && (await latestVersion(p)) !== p.lastVersion)
    throw fail(new SyncError("conflict"));
}

// --- Operations -------------------------------------------------------------------------

// The copy this device and the cloud last had in common, and its gist revision.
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

async function recordSync(version: string | undefined, synced: Backup): Promise<void> {
  await rememberBase(version, synced);
  const p = getProfile();
  if (p) saveProfile({ ...p, lastVersion: version, lastSyncedAt: Date.now() });
}

// Combine the cloud copy into this device's data and leave the result to be
// uploaded. The app's memory is out of date until the page reloads.
async function mergeRemote(): Promise<void> {
  const remote = await readLinked();
  const { backup: theirs, stats } = await open(remote.payload);
  const seen = getProfile()?.lastVersion;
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
  await recordSync(remote.version, theirs);
}

// With `basis`, only if nothing has been saved here since that revision.
async function takeRemote(basis?: { revision: string | undefined }): Promise<void> {
  const remote = await readLinked();
  const { backup: theirs, stats } = await open(remote.payload);
  try {
    await importAll(theirs, basis);
  } catch (err) {
    throw err instanceof ChangedError ? new SyncError("conflict") : err;
  }
  await noteStats(stats);
  await recordSync(remote.version, theirs);
  clearLocalChange();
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
type StatsWhen = "auto" | "now" | "skip";

async function push(force: boolean, when: StatsWhen): Promise<void> {
  const p = getProfile();
  if (!p) return;
  setState({ kind: "syncing" });
  if (!force) {
    try {
      const remote = await latestVersion(p);
      if (p.lastVersion && remote !== p.lastVersion) throw new SyncError("conflict");
    } catch (err) {
      if (!(err instanceof SyncError) || err.code !== "not-found") throw err;
      // Gist gone. If the profile lives in another one, that copy may be newer.
      const gistId = await findGist(p.token, p.name);
      if (!gistId) throw err;
      saveProfile({ ...p, gistId, lastVersion: undefined });
      throw new SyncError("conflict");
    }
  }
  if (when !== "skip") await readStats(p.token);
  const stamp = getLocalChange();
  const backup = await exportAll();
  const key = await sealKey();
  const stats = await uploadStats(p.token, p.name, statsOf(backup), key, when);
  const content = await seal(backup, stats, key);
  const gist = await updateGist(p.token, getProfile()!.gistId, GIST_FILE, content);
  await recordSync(gist.history?.[0]?.version, backup);
  if (getLocalChange() === stamp) {
    clearLocalChange();
    setState({ kind: "ok" });
  } else {
    schedulePush(); // edited while uploading
  }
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

export async function createProfile(name: string, token: string): Promise<void> {
  if (await findGist(token, name)) throw new SyncError("exists");
  await exclusive(() => createCopy(name, token));
}

async function createCopy(name: string, token: string): Promise<void> {
  const encrypted = !!getProfile()?.encrypted;
  const backup = await exportAll();
  const key = await sealKey();
  const stats = await uploadStats(token, name, statsOf(backup), key, "renew");
  const content = await seal(backup, stats, key);
  const gist = await createGist(token, GIST_DESC_PREFIX + name, GIST_FILE, content);
  const lastVersion = gist.history?.[0]?.version;
  await rememberBase(lastVersion, backup);
  saveProfile({
    name,
    token,
    gistId: gist.id,
    lastSyncedAt: Date.now(),
    lastVersion,
    encrypted,
  });
  clearLocalChange();
  setState({ kind: "ok" });
}

// Link this device to an existing profile. Data already on the device is merged
// in, never discarded. `passphrase` is only needed for encrypted profiles.
export async function linkProfile(
  name: string,
  token: string,
  passphrase: string,
): Promise<void> {
  const gistId = await findGist(token, name);
  if (!gistId) throw new SyncError("not-found");
  saveProfile({ name, token, gistId, lastSyncedAt: 0 });
  try {
    if (passphrase) await unlock(passphrase);
    if (hasUserData(await exportAll())) await mergeWithCloud();
    else await pullFromCloud();
  } catch (err) {
    await signOut();
    throw err;
  }
}

// Start over with new gists and delete the old ones with their history.
export async function recreateGist(): Promise<void> {
  const old = getProfile();
  if (!old) throw new SyncError("not-found");
  try {
    await exclusive(() => createCopy(old.name, old.token));
    await deleteGist(old.token, old.gistId);
  } catch (err) {
    throw fail(err);
  }
}

// --- Automatic sync --------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | null = null;

function schedulePush() {
  if (!getProfile() || state.kind === "conflict" || state.kind === "locked") return;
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

// Devices synced by earlier versions have no base yet: fetch it once.
async function ensureBase(version: string): Promise<void> {
  try {
    if ((await get<Base>(BASE_KEY))?.version === version) return;
    const remote = await readLinked();
    await rememberBase(remote.version, (await open(remote.payload)).backup);
  } catch {
    // offline or locked: until there's one, combining keeps everything
  }
}

// Once at start-up, before the app reads its data.
export async function syncOnStart(): Promise<void> {
  const p = getProfile();
  if (!p) return;
  setState({ kind: "syncing" });
  try {
    await exclusive(() => start(p), START_PATIENCE_MS);
  } catch {
    // Another tab is at it, and will leave the result here.
    if (getLocalChange() > 0) schedulePush();
    else setState({ kind: "ok" });
  }
  void readStats(p.token); // the app doesn't wait for them
}

async function start(p: Profile): Promise<void> {
  try {
    const basis = { revision: await storedRevision() };
    const dirty = getLocalChange() > 0;
    const remote = await latestVersion(p).catch((err) => {
      if (err instanceof SyncError && err.code === "not-found") return "moved";
      throw err;
    });
    if (p.lastVersion && remote === p.lastVersion) {
      if (dirty) return await push(false, "skip");
      setState({ kind: "ok" });
      void ensureBase(remote);
      return;
    }
    if (dirty && p.lastVersion) throw new SyncError("conflict");
    if (dirty) {
      // Profile from before revisions were tracked: combining is always safe.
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
  const p = getProfile();
  if (!p?.lastVersion || !["ok", "offline"].includes(state.kind)) return;
  try {
    const remote = await latestVersion(p);
    if (remote && remote !== getProfile()?.lastVersion && !timer) {
      setState(getLocalChange() > 0 ? { kind: "conflict" } : { kind: "stale" });
    } else if (state.kind === "offline") {
      if (getLocalChange() > 0) schedulePush();
      else setState({ kind: "ok" });
    }
  } catch {
    // still offline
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
  // Another tab synced, solved a conflict or signed out.
  window.addEventListener("storage", (e) => {
    if (e.key !== PROFILE_KEY) return;
    if (!getProfile()) {
      if (timer) clearTimeout(timer);
      timer = null;
      setState({ kind: "off" });
    } else if (!timer && state.kind !== "syncing")
      setState({ kind: getLocalChange() > 0 ? "pending" : "ok" });
  });
}
