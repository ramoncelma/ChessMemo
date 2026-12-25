// The few requests ChessReMind makes to GitHub's gists.

const API = "https://api.github.com/gists";

export type SyncErrorCode =
  | "offline"
  | "auth"
  | "not-found"
  | "exists"
  | "conflict"
  | "passphrase"
  | "bad-passphrase"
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

export interface GistDto {
  id: string;
  description: string | null;
  updated_at: string;
  files: Record<string, { content: string; truncated?: boolean; raw_url?: string }>;
  history?: { version: string }[];
}

export async function api(
  token: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      method,
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(method === "GET" ? 15_000 : 60_000),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new SyncError("offline");
  }
  if (res.status === 401) throw new SyncError("auth");
  if (res.status === 404) throw new SyncError("not-found");
  if (!res.ok) throw new SyncError("http", String(res.status));
  return res;
}

// Ids of the user's gists with this description.
export async function findGists(token: string, description: string): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= 10; page++) {
    const list = (await (
      await api(token, `?per_page=100&page=${page}`)
    ).json()) as GistDto[];
    ids.push(...list.filter((g) => g.description === description).map((g) => g.id));
    if (list.length < 100) break;
  }
  return ids;
}

export async function createGist(
  token: string,
  description: string,
  file: string,
  content: string,
): Promise<GistDto> {
  const body = { description, public: false, files: { [file]: { content } } };
  return (await (await api(token, "", "POST", body)).json()) as GistDto;
}

export async function updateGist(
  token: string,
  id: string,
  file: string,
  content: string,
): Promise<GistDto> {
  const body = { files: { [file]: { content } } };
  return (await (await api(token, `/${id}`, "PATCH", body)).json()) as GistDto;
}

export async function deleteGist(token: string, id: string): Promise<void> {
  await api(token, `/${id}`, "DELETE").catch((err) => {
    if (!(err instanceof SyncError) || err.code !== "not-found") throw err;
  });
}

// A file's content, already parsed, and the gist's revision.
export async function readGist(
  token: string,
  gistId: string,
  name: string,
): Promise<{ payload: unknown; version?: string }> {
  const gist = (await (await api(token, `/${gistId}`)).json()) as GistDto;
  const file = gist.files[name];
  if (!file) throw new SyncError("invalid-data");
  let content = file.content;
  if (file.truncated && file.raw_url) {
    // The API cuts files at ~1 MB; the rest comes from the raw URL.
    if (!file.raw_url.startsWith("https://gist.githubusercontent.com/"))
      throw new SyncError("invalid-data");
    const raw = await fetch(file.raw_url, { credentials: "omit" }).catch(() => {
      throw new SyncError("offline");
    });
    if (!raw.ok) throw new SyncError("http", String(raw.status));
    content = await raw.text();
  }
  try {
    return { payload: JSON.parse(content), version: gist.history?.[0]?.version };
  } catch {
    throw new SyncError("invalid-data");
  }
}
