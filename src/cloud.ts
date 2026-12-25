// The requests to the app's own server (worker/index.ts). The session is a cookie the
// page can't read.

export type SyncErrorCode =
  | "offline"
  | "auth" // the session has ended
  | "conflict"
  | "other-account" // this device holds someone else's data
  | "too-large"
  | "invalid-data"
  | "newer" // written by a later version of the app
  | "http";

export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    readonly detail = "",
  ) {
    super(`${code} ${detail}`.trim());
  }
}

export type DocumentKind = "data" | "stats";
export interface Account {
  id: string;
  email: string;
}
export type Revisions = Record<DocumentKind, string | null>;

export const ACCOUNT_KEY = "chessmemo.account"; // whose data is on this device

function owner(): string {
  try {
    return (JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as Account | null)?.id ?? "";
  } catch {
    return "";
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Account", owner()); // the server refuses it for another account's session
  let res: Response;
  try {
    res = await fetch(path, {
      cache: "no-store",
      signal: AbortSignal.timeout(init.method ? 60_000 : 15_000),
      ...init,
      headers,
    });
  } catch {
    throw new SyncError("offline");
  }
  if (res.status === 401) throw new SyncError("auth");
  if (res.status === 409) throw new SyncError("other-account");
  if (res.status === 412) throw new SyncError("conflict");
  if (res.status === 413) throw new SyncError("too-large");
  if (!res.ok && res.status !== 404) throw new SyncError("http", String(res.status));
  return res;
}

const ok = (res: Response): Response => {
  if (!res.ok) throw new SyncError("http", String(res.status));
  return res;
};

async function read<T>(res: Response): Promise<T> {
  try {
    return (await ok(res).json()) as T;
  } catch (err) {
    throw err instanceof SyncError ? err : new SyncError("http", String(res.status));
  }
}

export const fetchAccount = async (): Promise<Account> => read(await request("/api/me"));

export const fetchRevisions = async (): Promise<Revisions> =>
  read(await request("/api/sync"));

async function pipe(data: Blob, through: GenericTransformStream): Promise<Blob> {
  return new Response(data.stream().pipeThrough(through)).blob();
}

// Null if there's none yet.
export async function readDocument(
  kind: DocumentKind,
): Promise<{ payload: unknown; revision: string } | null> {
  const res = await request(`/api/${kind}`);
  if (res.status === 404) return null;
  const revision = ok(res).headers.get("X-Revision");
  try {
    const text = await (await pipe(await res.blob(), new DecompressionStream("gzip"))).text();
    if (!revision) throw new Error();
    return { payload: JSON.parse(text), revision };
  } catch {
    throw new SyncError("invalid-data");
  }
}

// `expected` is the revision this is based on, "none" if there must be none yet, or
// "any". Returns the new revision, which is `revision` if given.
export async function writeDocument(
  kind: DocumentKind,
  value: unknown,
  expected: string,
  revision?: string,
): Promise<string> {
  const zipped = await pipe(new Blob([JSON.stringify(value)]), new CompressionStream("gzip"));
  const body = await zipped.arrayBuffer();
  const res = await request(`/api/${kind}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Expected-Revision": expected,
      ...(revision && { "X-Revision": revision }),
    },
    body,
  });
  return (await read<{ revision: string }>(res)).revision;
}

export const endSession = async (): Promise<void> => {
  ok(await request("/api/logout", { method: "POST" }));
};

export const endAllSessions = async (): Promise<void> => {
  ok(await request("/api/logout-all", { method: "POST" }));
};

export const removeAccount = async (): Promise<void> => {
  ok(await request("/api/account", { method: "DELETE" }));
};
