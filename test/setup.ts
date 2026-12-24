import "fake-indexeddb/auto";
import { clear } from "idb-keyval";
import { afterEach, beforeEach, vi } from "vitest";
import { replaceSettings } from "../src/settings";

// The tests run in Node, so provide the bits of the browser the core uses.
class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, String(v));
  removeItem = (k: string) => void this.m.delete(k);
  clear = () => this.m.clear();
}
vi.stubGlobal("localStorage", new MemoryStorage());

beforeEach(async () => {
  localStorage.clear();
  await clear();
  replaceSettings({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
