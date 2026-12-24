// Small, dependency-free chess helpers shared by every module. Keep SAN / FEN
// normalisation here — nowhere else — so cache keys and comparisons agree.

export type Side = "w" | "b";

export interface Score {
  // Both are from WHITE's point of view, exactly as Lichess Cloud Eval returns
  // them: positive = white is better, whoever is to move.
  cp?: number;
  mate?: number;
}

// Every supported browser has randomUUID on https and localhost.
export const uuid = (): string => crypto.randomUUID();

// Drop check / annotation marks so notations from different sources match.
export function normSan(san: string): string {
  return san.replace(/[+#!?]/g, "");
}

// Identity of a position regardless of the move order that reached it:
// placement, side and castling rights. En-passant and the move counters are
// dropped, which is also the form the Lichess explorer is queried with.
export function positionKey(fen: string): string {
  const p = fen.split(" ");
  return p.length < 3 ? fen : `${p[0]} ${p[1]} ${p[2]} -`;
}

export function sideToMove(fen: string): Side {
  return fen.split(" ")[1] === "b" ? "b" : "w";
}

// Collapse cp / mate into one comparable number (still white's POV). Faster
// mates score further from zero.
export function scoreToCp(s: Score): number | null {
  if (s.mate !== undefined)
    return (s.mate >= 0 ? 1 : -1) * (100_000 - Math.abs(s.mate));
  return s.cp ?? null;
}

// How many centipawns `side` gives up by reaching `played` instead of `best`.
// Positive = the played move is worse for that side.
export function lossFor(side: Side, best: Score, played: Score): number | null {
  const a = scoreToCp(best);
  const b = scoreToCp(played);
  if (a === null || b === null) return null;
  return side === "w" ? a - b : b - a;
}

export function formatScore(s: Score): string {
  if (s.mate !== undefined)
    return s.mate >= 0 ? `#${s.mate}` : `#−${Math.abs(s.mate)}`;
  if (s.cp === undefined) return "—";
  const v = (Math.abs(s.cp) / 100).toFixed(2);
  return s.cp > 0 ? `+${v}` : s.cp < 0 ? `−${v}` : v;
}

// "1. e4 e5 2. Nf3" from a flat SAN list.
export function numberedMoves(sans: string[], from = 0): string {
  let out = "";
  for (let i = from; i < sans.length; i++) {
    if (i % 2 === 0) out += `${i / 2 + 1}. `;
    else if (i === from) out += `${(i - 1) / 2 + 1}… `;
    out += `${sans[i]} `;
  }
  return out.trim();
}

export function shuffled<T>(arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const GAME_HOSTS = ["lichess.org", "www.chess.com", "chess.com"];

// Game links come from remote APIs and imported backups, so never put them in
// an href unchecked: a `javascript:` URL there would run in our origin.
export function safeGameUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url);
    return u.protocol === "https:" && GAME_HOSTS.includes(u.hostname)
      ? u.href
      : "";
  } catch {
    return "";
  }
}
