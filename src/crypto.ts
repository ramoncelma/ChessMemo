// Optional end-to-end encryption of the cloud copy. AES-256-GCM with a key
// derived from a passphrase (PBKDF2-SHA-256). GitHub only ever stores the
// envelope; the passphrase is never stored or sent anywhere.

const ITERATIONS = 600_000;

export interface Envelope {
  v: 1;
  enc: "A256GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string; // base64(AES-GCM(gzip(json)))
}

export interface SyncKey {
  key: CryptoKey; // non-extractable
  salt: string;
  iterations: number;
}

const toB64 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000)
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array<ArrayBuffer>, through: GenericTransformStream) {
  const stream = new Blob([data]).stream().pipeThrough(through);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function isEnvelope(v: unknown): v is Envelope {
  const e = v as Partial<Envelope> | null;
  return (
    typeof e === "object" &&
    e?.enc === "A256GCM" &&
    typeof e.salt === "string" &&
    typeof e.iv === "string" &&
    typeof e.data === "string" &&
    typeof e.iterations === "number" &&
    e.iterations >= 100_000 &&
    e.iterations <= 10_000_000
  );
}

export async function deriveSyncKey(
  passphrase: string,
  salt = toB64(crypto.getRandomValues(new Uint8Array(16))),
  iterations = ITERATIONS,
): Promise<SyncKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: fromB64(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, salt, iterations };
}

export async function gzipJson(value: unknown): Promise<string> {
  const plain = new TextEncoder().encode(JSON.stringify(value));
  return toB64(await pipe(plain, new CompressionStream("gzip")));
}

export async function gunzipJson(text: string): Promise<unknown> {
  const raw = await pipe(fromB64(text), new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(raw));
}

export async function encryptJson(value: unknown, k: SyncKey): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = await pipe(
    new TextEncoder().encode(JSON.stringify(value)),
    new CompressionStream("gzip"),
  );
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.key, plain);
  return {
    v: 1,
    enc: "A256GCM",
    kdf: "PBKDF2-SHA256",
    iterations: k.iterations,
    salt: k.salt,
    iv: toB64(iv),
    data: toB64(new Uint8Array(sealed)),
  };
}

// Throws if the key is wrong or the data was tampered with.
export async function decryptJson(e: Envelope, k: SyncKey): Promise<unknown> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(e.iv) },
    k.key,
    fromB64(e.data),
  );
  const raw = await pipe(new Uint8Array(plain), new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(raw));
}
