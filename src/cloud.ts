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
  provider?: "google" | "apple"; // missing in what was stored before Apple was added
  both?: boolean; // Google and Apple are both connected
}
export type Revisions = Record<DocumentKind, string | null>;

const MISSING = 424; // the account lacks parts that the data needs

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
  if (!res.ok && ![404, MISSING].includes(res.status)) throw new SyncError("http", String(res.status));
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

const zip = async (text: string): Promise<ArrayBuffer> =>
  (await pipe(new Blob([text]), new CompressionStream("gzip"))).arrayBuffer();
const unzip = async (res: Response): Promise<string> =>
  (await pipe(await res.blob(), new DecompressionStream("gzip"))).text();

// Null if there's none yet.
export async function readDocument(
  kind: DocumentKind,
): Promise<{ payload: unknown; revision: string } | null> {
  const res = await request(`/api/${kind}`);
  if (res.status === 404) return null;
  const revision = ok(res).headers.get("X-Revision");
  try {
    if (!revision) throw new Error();
    return { payload: JSON.parse(await unzip(res)), revision };
  } catch {
    throw new SyncError("invalid-data");
  }
}

// See `syncParts.ts`. Null if the account doesn't have it.
export async function readPart(name: string): Promise<string | null> {
  const res = await request(`/api/parts/${name}`);
  if (res.status === 404) return null;
  try {
    return await unzip(ok(res));
  } catch (err) {
    throw err instanceof SyncError ? err : new SyncError("invalid-data");
  }
}

// `expected` is the revision this is based on, "none" if there must be none yet, or
// "any". Returns the new revision, which is `revision` if given. `parts` is every part the
// value needs: the server says which ones it lacks, and only those are uploaded.
export async function writeDocument(
  kind: DocumentKind,
  value: unknown,
  expected: string,
  { revision, parts }: { revision?: string; parts?: Map<string, string> } = {},
): Promise<string> {
  const body = await zip(JSON.stringify(value));
  const type = { "Content-Type": "application/octet-stream" };
  const send = () =>
    request(`/api/${kind}`, {
      method: "PUT",
      headers: {
        ...type,
        "X-Expected-Revision": expected,
        ...(revision && { "X-Revision": revision }),
        ...(parts && { "X-Parts": [...parts.keys()].join(",") }),
      },
      body,
    });
  let res = await send();
  if (res.status === MISSING && parts) {
    const { missing } = (await res.json()) as { missing: string[] };
    for (const name of missing) {
      const text = parts.get(name);
      if (text === undefined) throw new SyncError("http", String(MISSING));
      ok(await request(`/api/parts/${name}`, { method: "PUT", headers: type, body: await zip(text) }));
    }
    res = await send();
  }
  return (await read<{ revision: string }>(res)).revision;
}

export const endSession = async (): Promise<void> => {
  ok(await request("/api/logout", { method: "POST" }));
};

export const endAllSessions = async (): Promise<void> => {
  ok(await request("/api/logout-all", { method: "POST" }));
};

export const disconnect = async (provider: "google" | "apple"): Promise<void> => {
  ok(await request(`/api/connected/${provider}`, { method: "DELETE" }));
};

export const removeAccount = async (): Promise<void> => {
  ok(await request("/api/account", { method: "DELETE" }));
};
