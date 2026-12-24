import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportAll } from "../src/backup";
import { connectLichess, disconnectLichess, finishLichessLogin } from "../src/lichessAuth";
import { getLichessToken, setLichessToken } from "../src/settings";
import { json } from "./helpers";

const page = { origin: "https://me.github.io", pathname: "/", search: "", hash: "", assign: vi.fn() };
const address = vi.fn((_s: unknown, _t: string, url: string) => {
  page.search = "";
  page.hash = url.slice(url.indexOf("#"));
});
vi.stubGlobal("location", page);
vi.stubGlobal("history", { replaceState: address });

beforeEach(() => {
  page.search = "";
  page.hash = "#read/abc/0";
  page.assign.mockReset();
  address.mockClear();
});

async function leave() {
  await connectLichess();
  return new URL(page.assign.mock.calls.at(-1)![0] as string);
}
const comeBack = (query: Record<string, string>) => {
  page.search = `?${new URLSearchParams(query)}`;
  page.hash = "";
  return finishLichessLogin();
};
const lichess = (reply = () => json({ token_type: "Bearer", access_token: "lio_SECRET", expires_in: 3e7 })) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());

describe("connecting to Lichess", () => {
  it("asks for no permissions, and returns to the same screen with a token", async () => {
    const url = await leave();
    const q = url.searchParams;
    expect(url.origin + url.pathname).toBe("https://lichess.org/oauth");
    expect(q.get("scope")).toBeNull();
    expect(q.get("redirect_uri")).toBe("https://me.github.io/");
    const f = lichess();
    expect(await comeBack({ code: "liu_code", state: q.get("state")! })).toBe("ok");
    expect(getLichessToken()).toBe("lio_SECRET");
    expect(address).toHaveBeenCalledWith(null, "", "/#read/abc/0");

    const [to, init] = f.mock.calls[0];
    const body = init!.body as URLSearchParams;
    expect(to).toBe("https://lichess.org/api/token");
    expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(q.get("code_challenge"));
    for (const k of ["client_id", "redirect_uri"]) expect(body.get(k)).toBe(q.get(k));
    // The secret half never goes in an address.
    expect(url.href).not.toContain(body.get("code_verifier")!);
    expect(JSON.stringify(await exportAll())).not.toContain("SECRET");
  });

  it("does nothing on a normal visit", async () => {
    expect(finishLichessLogin()).toBeNull();
    page.search = "?utm_source=x";
    expect(finishLichessLogin()).toBeNull();
    expect(address).not.toHaveBeenCalled();
  });

  it("refuses a sign-in this device didn't start, or one used twice or too late", async () => {
    const f = lichess();
    expect(await comeBack({ code: "evil", state: "x" })).toBe("failed");
    const first = await leave();
    expect(await comeBack({ code: "evil", state: "x" })).toBe("failed");
    expect(await comeBack({ code: "late", state: first.searchParams.get("state")! })).toBe("failed");
    const old = await leave();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 31 * 60_000);
    expect(await comeBack({ code: "old", state: old.searchParams.get("state")! })).toBe("failed");
    expect(f).not.toHaveBeenCalled();
    expect(getLichessToken()).toBe("");
    expect(page.search).toBe(""); // the address is cleaned all the same
  });

  it("keeps the previous token if the user cancels or Lichess fails", async () => {
    setLichessToken("lip_old");
    const state = async () => (await leave()).searchParams.get("state")!;
    expect(await comeBack({ error: "access_denied", state: await state() })).toBe("denied");
    expect(await comeBack({ error: "server_error", state: await state() })).toBe("failed");
    lichess(() => json({ error: "invalid_grant" }, 400));
    expect(await comeBack({ code: "c", state: await state() })).toBe("failed");
    lichess(() => json({ access_token: 5 }));
    expect(await comeBack({ code: "c", state: await state() })).toBe("failed");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    expect(await comeBack({ code: "c", state: await state() })).toBe("failed");
    expect(getLichessToken()).toBe("lip_old");
  });

  it("disconnecting revokes its own token, but not one that was pasted", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 204 }));
    setLichessToken("lip_pasted");
    await disconnectLichess();
    expect(f).not.toHaveBeenCalled();
    setLichessToken("lio_SECRET");
    await disconnectLichess();
    expect(f).toHaveBeenCalledWith("https://lichess.org/api/token", expect.objectContaining({ method: "DELETE" }));
    setLichessToken("lio_SECRET");
    f.mockRejectedValue(new TypeError("offline"));
    await disconnectLichess();
    expect(getLichessToken()).toBe("");
  });
});
