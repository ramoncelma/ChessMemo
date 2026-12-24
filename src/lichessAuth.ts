import { getLichessToken, setLichessToken } from "./settings";

// "Connect to Lichess": OAuth with PKCE, which needs no server and no secret.
// The user approves on lichess.org and comes back with a one-time code, which is
// exchanged for a token that stays on this device. No permissions are requested.
// https://lichess.org/api#tag/oauth

const HOST = "https://lichess.org";
const PENDING_KEY = "chessmemo.lichessLogin";
const PENDING_MS = 30 * 60_000; // time to sign in or create an account there

interface Pending {
  state: string;
  verifier: string;
  from: string; // the screen to return to
  at: number;
}

export type LoginResult = "ok" | "denied" | "failed";

const appUrl = () => new URL(import.meta.env.BASE_URL, location.origin).href;
const clientId = () => appUrl().replace(/^https?:\/\//, "");

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

// Leaves the app for Lichess's approval page.
export async function connectLichess(): Promise<void> {
  const pending: Pending = {
    state: random(),
    verifier: random(),
    from: location.hash,
    at: Date.now(),
  };
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier));
  // Not sessionStorage: an installed app may come back in another window.
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  location.assign(
    `${HOST}/oauth?${new URLSearchParams({
      response_type: "code",
      client_id: clientId(),
      redirect_uri: appUrl(),
      code_challenge_method: "S256",
      code_challenge: base64url(new Uint8Array(hash)),
      state: pending.state,
    })}`,
  );
}

// Each attempt can be used only once.
function takePending(): Pending | null {
  try {
    const p = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null") as Pending | null;
    localStorage.removeItem(PENDING_KEY);
    return p && Date.now() - p.at < PENDING_MS ? p : null;
  } catch {
    return null;
  }
}

async function exchange(code: string, verifier: string): Promise<LoginResult> {
  try {
    const res = await fetch(`${HOST}/api/token`, {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: appUrl(),
        client_id: clientId(),
      }),
    });
    const token = res.ok && ((await res.json()) as { access_token?: unknown }).access_token;
    if (typeof token !== "string" || !/^\S+$/.test(token)) return "failed";
    setLichessToken(token);
    return "ok";
  } catch {
    return "failed";
  }
}

// Call at start-up, before the first screen is drawn. Null if the user isn't
// coming back from Lichess. Cleans the address at once, so the code isn't left in
// the history and a reload doesn't try it again.
export function finishLichessLogin(): Promise<LoginResult> | null {
  const query = new URLSearchParams(location.search);
  const code = query.get("code");
  const error = query.get("error");
  if (!code && !error) return null;
  const pending = takePending();
  const back = pending?.from.startsWith("#") ? pending.from : location.hash;
  history.replaceState(null, "", location.pathname + back);
  // A state we didn't create means that someone else started this sign-in.
  if (!pending || pending.state !== query.get("state")) return Promise.resolve("failed");
  if (!code) return Promise.resolve(error === "access_denied" ? "denied" : "failed");
  return exchange(code, pending.verifier);
}

export async function disconnectLichess(): Promise<void> {
  const token = getLichessToken();
  setLichessToken("");
  // Only revoke tokens from "Connect" (lio_). One that was pasted (lip_) may be
  // in use on the user's other devices.
  if (!token.startsWith("lio_")) return;
  try {
    await fetch(`${HOST}/api/token`, {
      method: "DELETE",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // offline: it's gone from here, and it gives no permissions
  }
}
