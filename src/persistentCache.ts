import { get, set, update } from "idb-keyval";

// String-keyed cache mirrored to IndexedDB. Only entries written since the
// last flush are sent, and they are merged into what's stored — so a tab that
// never loaded the cache, or a second open tab, can't wipe it.

type Stored<V> = Record<string, V>;

const all: PersistentCache<never>[] = [];

export class PersistentCache<V> {
  private map = new Map<string, V>();
  private dirty = new Map<string, V>();
  private loading: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly key: string,
    // Runs once, before the first load, to bring data over from older keys.
    private readonly migrate?: () => Promise<Stored<V> | null>,
  ) {
    all.push(this as unknown as PersistentCache<never>);
  }

  load(): Promise<void> {
    this.loading ??= (async () => {
      let stored = await get<Stored<V>>(this.key);
      if (!stored && this.migrate) {
        const migrated = await this.migrate();
        if (migrated) {
          stored = migrated;
          await set(this.key, migrated);
        }
      }
      for (const [k, v] of Object.entries(stored ?? {}))
        if (!this.map.has(k)) this.map.set(k, v);
    })();
    return this.loading;
  }

  peek(k: string): V | undefined {
    return this.map.get(k);
  }

  put(k: string, v: V): void {
    this.map.set(k, v);
    this.dirty.set(k, v);
    this.timer ??= setTimeout(() => void this.flush(), 1500);
  }

  remember(entries: Stored<V>): void {
    for (const [k, v] of Object.entries(entries)) this.map.set(k, v);
  }

  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.dirty.size === 0) return;
    const batch = Object.fromEntries(this.dirty) as Stored<V>;
    this.dirty.clear();
    await update<Stored<V>>(this.key, (old) => ({ ...(old ?? {}), ...batch }));
  }

  async clear(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.map.clear();
    this.dirty.clear();
    this.loading = Promise.resolve();
    await set(this.key, {});
  }
}

export async function flushAllCaches(): Promise<void> {
  await Promise.all(all.map((c) => c.flush()));
}

// Add what another device looked up, while the app is running. The latest one wins, and
// theirs if there's no telling, so that both devices end up with the same.
export async function absorb(key: string, theirs: Record<string, unknown>): Promise<void> {
  await flushAllCaches();
  const age = (v: unknown) => (v as { fetchedAt?: number } | undefined)?.fetchedAt ?? 0;
  let added: Stored<unknown> = {};
  await update<Stored<unknown>>(key, (ours = {}) => {
    added = Object.fromEntries(
      Object.entries(theirs).filter(([k, v]) => !(k in ours) || age(v) >= age(ours[k])),
    );
    return { ...ours, ...added };
  });
  (all.find((c) => c.key === key) as PersistentCache<unknown> | undefined)?.remember(added);
}

if (typeof document !== "undefined") {
  // `visibilitychange` is the last event mobile browsers reliably fire.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushAllCaches();
  });
}
