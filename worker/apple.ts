// Apple has no fixed client secret: it's a short-lived token that we sign with our key.

export interface AppleEnv {
  APPLE_CLIENT_ID?: string; // the "Services ID"
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_PRIVATE_KEY?: string; // the contents of the .p8 file
}

export const hasApple = (env: AppleEnv): boolean =>
  !!(env.APPLE_CLIENT_ID && env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY);

export const base64url = (b: Uint8Array): string =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const encode = (value: unknown) =>
  base64url(new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)));

export async function appleSecret(env: AppleEnv): Promise<string> {
  // Pasted in a dashboard, its line breaks may have become spaces, "\n" or nothing.
  const pem = (env.APPLE_PRIVATE_KEY ?? "").replace(/-----[^-]+-----|\\n|\s/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const now = Math.floor(Date.now() / 1000);
  const head = encode({ alg: "ES256", kid: env.APPLE_KEY_ID });
  const claims = encode({
    iss: env.APPLE_TEAM_ID,
    sub: env.APPLE_CLIENT_ID,
    aud: "https://appleid.apple.com",
    iat: now,
    exp: now + 300,
  });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(`${head}.${claims}`),
  );
  return `${head}.${claims}.${base64url(new Uint8Array(signature))}`;
}
