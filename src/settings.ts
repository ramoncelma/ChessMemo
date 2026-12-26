import { useSyncExternalStore } from "react";
import { setVacationStart } from "./clock";
import { markDirty } from "./dirty";
import { LANG_IDS, detectLang, type Lang } from "./i18n/langs";

export interface BoardTheme {
  id: string;
  name: string;
  light: string;
  dark: string;
}

export const BOARD_THEMES: BoardTheme[] = [
  { id: "green", name: "Tournament", light: "#eeeed2", dark: "#769656" },
  { id: "wood", name: "Wood", light: "#f0d9b5", dark: "#b58863" },
  { id: "ocean", name: "Ocean", light: "#dee3e6", dark: "#4b7399" },
  { id: "slate", name: "Slate", light: "#e7ecf1", dark: "#647d92" },
  { id: "berry", name: "Berry", light: "#efe6f4", dark: "#9b6bb3" },
  { id: "coral", name: "Coral", light: "#f6e6df", dark: "#c97b63" },
];

export const PIECE_SETS = [
  "cburnett",
  "merida",
  "alpha",
  "pirouetti",
  "fresca",
  "gioco",
  "tatiana",
  "staunty",
] as const;

export type PieceSet = (typeof PIECE_SETS)[number];

export type Theme = "auto" | "light" | "dark";

export type Speed =
  | "bullet"
  | "blitz"
  | "rapid"
  | "classical"
  | "correspondence";

export const SPEEDS: Speed[] = [
  "bullet",
  "blitz",
  "rapid",
  "classical",
  "correspondence",
];

// Lichess explorer time-control buckets that the /lichess endpoint accepts.
// Bullet is excluded by default — opening choices at < 3 min are mostly
// time-pressure noise rather than considered preparation.
export const LICHESS_SPEEDS: Speed[] = ["bullet", "blitz", "rapid", "classical"];

// Lichess explorer rating groups. Each value is the lower bound; the group runs
// up to the next value in the list (so "2200" is 2200–2499) and 2500 is open.
export const LICHESS_RATINGS = [
  0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500,
] as const;
export type LichessRating = (typeof LICHESS_RATINGS)[number];

export function lichessRatingLabel(r: LichessRating): string {
  const next = LICHESS_RATINGS[LICHESS_RATINGS.indexOf(r) + 1];
  return next === undefined ? `${r}+` : `${r}–${next - 1}`;
}

// First years for which each explorer has games.
export const MASTERS_FIRST_YEAR = 1952;
export const LICHESS_FIRST_YEAR = 2010;

// Which weight source drives line ordering, the "Exclude rarer" filter, and
// the percentage column in line lists. The other source is still shown next
// to it as a secondary number — this just picks which one is "primary".
export type WeightRankingSource = "gm" | "lichess";

export type ChapterView = "boards" | "likely"; // a board each, or ranked by probability
// In lists and in practice: by their moves (practice: by date), or the most likely first,
// according to `weightRankingSource`.
export type LineOrder = "moves" | "likely";

// New lines of the daily packet: the most likely of all, or a chapter at a time.
export type DailyOrder = "likely" | "chapter";

// Which scheduler runs grading. "sr" is the custom fixed-interval system
// (with user-editable level intervals below). "fsrs" delegates to the
// standard ts-fsrs algorithm — same Again/Hard/Good/Easy interface but
// FSRS-driven intervals.
export type MemorizationMethod = "sr" | "fsrs";

export interface SrsLevelConfig {
  name: string;
  // 0 for level 0 (brand-new). Otherwise the gap before this level becomes
  // due next.
  intervalMs: number;
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;

// An empty name means "use the built-in, translated one".
export const DEFAULT_SRS_LEVELS: SrsLevelConfig[] = [
  0,
  8 * HOUR,
  2 * DAY,
  5 * DAY,
  14 * DAY,
  30 * DAY,
  60 * DAY,
  90 * DAY,
  180 * DAY,
].map((intervalMs) => ({ name: "", intervalMs }));

// Names earlier versions stored by default; they were never shown.
const OLD_DEFAULT_NAMES = [
  "New", "8 hours", "2 days", "5 days", "2 weeks", "1 month", "2 months",
  "3 months", "6 months",
];

export interface Settings {
  boardThemeId: string;
  pieceSet: PieceSet;
  theme: Theme;
  positionMissResetsLine: boolean;
  lang: Lang;
  lichessUser: string;
  chesscomUser: string;
  importSince: string; // YYYY-MM-DD
  speeds: Record<Speed, boolean>;
  opponentDelayMs: number;
  engineLines: 1 | 2 | 3;
  engineArrows: boolean;
  localEngine: boolean; // analyse here what Lichess hasn't analysed
  replayFromStartOnMiss: boolean;
  vacationStartedAt: number | null;
  dailyLines: number; // size of the daily packet, 0 = none; see `plan.ts`
  dailyOrder: DailyOrder;
  chapterView: ChapterView;
  lineOrder: LineOrder;
  forgiveIfEngineEquivalent: boolean;
  forgiveCpTolerance: number; // centipawns; 20 = 0.2 pawns
  coverageThreshold: number; // "1 in N" — lines rarer than this are eligible
                              // for the "Exclude rarer" action.
  maxMemorizationDepth: number; // plies; misses on plies >= this don't
                                 // count as SRS misses (still shown in UI)
  // GM (Lichess Masters Explorer) query params. null = "no bound, all years".
  mastersSinceYear: number | null;
  mastersUntilYear: number | null;
  // Lichess (Lichess Explorer /lichess endpoint) query params.
  lichessSpeeds: Record<Speed, boolean>;
  lichessRatings: Record<number, boolean>;
  lichessSinceYear: number | null;
  lichessUntilYear: number | null;
  // Which source drives ranking — see WeightRankingSource above.
  weightRankingSource: WeightRankingSource;
  memorizationMethod: MemorizationMethod;
  adaptWaits: boolean; // FSRS waits adjusted to the user, see `adapt.ts`
  srsLevels: SrsLevelConfig[];
}

const DEFAULTS: Settings = {
  boardThemeId: "green",
  pieceSet: "cburnett",
  theme: "auto",
  positionMissResetsLine: false,
  lang: "en",
  lichessUser: "",
  chesscomUser: "",
  importSince: "",
  speeds: {
    bullet: false,
    blitz: true,
    rapid: true,
    classical: true,
    correspondence: false,
  },
  opponentDelayMs: 350,
  engineLines: 1,
  engineArrows: true,
  localEngine: true,
  replayFromStartOnMiss: false,
  vacationStartedAt: null,
  dailyLines: 0,
  dailyOrder: "likely",
  chapterView: "boards",
  lineOrder: "moves",
  forgiveIfEngineEquivalent: false,
  forgiveCpTolerance: 20,
  coverageThreshold: 200,
  maxMemorizationDepth: 30,
  mastersSinceYear: null,
  mastersUntilYear: null,
  lichessSpeeds: {
    bullet: false,
    blitz: true,
    rapid: true,
    classical: true,
    correspondence: false,
  },
  lichessRatings: Object.fromEntries(
    LICHESS_RATINGS.map((r) => [r, true]),
  ) as Record<number, boolean>,
  lichessSinceYear: null,
  lichessUntilYear: null,
  weightRankingSource: "gm",
  memorizationMethod: "sr",
  adaptWaits: true,
  srsLevels: DEFAULT_SRS_LEVELS,
};

const KEY = "chessmemo.settings";
const LICHESS_TOKEN_KEY = "chessmemo.lichessToken";

// --- Lichess token -----------------------------------------------------------
// Device-local on purpose: it must never enter the settings object, a backup or
// the account's copy (it stays on each device: owner decision).

export function getLichessToken(): string {
  try {
    return (localStorage.getItem(LICHESS_TOKEN_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

export function setLichessToken(token: string): void {
  if (token.trim()) localStorage.setItem(LICHESS_TOKEN_KEY, token.trim());
  else localStorage.removeItem(LICHESS_TOKEN_KEY);
}

// --- Validation --------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObj = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T,>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const num = (v: unknown, d: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : d;
const text = (v: unknown, d: string, max = 80) =>
  typeof v === "string" ? v.slice(0, max) : d;
const year = (v: unknown, min: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= 2200
    ? v
    : null;
const flags = <K extends string | number>(
  v: unknown,
  keys: readonly K[],
  d: Record<K, boolean>,
) =>
  Object.fromEntries(
    keys.map((k) => [k, bool(isObj(v) ? v[String(k)] : undefined, d[k])]),
  ) as Record<K, boolean>;

function levels(v: unknown): SrsLevelConfig[] {
  if (!Array.isArray(v) || v.length < 2 || v.length > 30)
    return DEFAULT_SRS_LEVELS;
  const name = (l: unknown) => text(isObj(l) ? l.name : undefined, "", 40);
  return v.map((l, i) => ({
    name: name(l) === OLD_DEFAULT_NAMES[i] ? "" : name(l),
    intervalMs:
      i === 0
        ? 0
        : num(isObj(l) ? l.intervalMs : undefined, 86_400_000, 60_000, 3.2e11),
  }));
}

// Settings arrive from localStorage, backup files and the cloud, so rebuild the
// object field by field: unknown keys are dropped (that is also what keeps
// stray secrets out) and anything malformed falls back to its default.
export function sanitizeSettings(raw: unknown): Settings {
  const r: Raw = isObj(raw) ? raw : {};
  const d = DEFAULTS;
  return {
    boardThemeId: oneOf(
      r.boardThemeId,
      BOARD_THEMES.map((b) => b.id),
      d.boardThemeId,
    ),
    pieceSet: oneOf(r.pieceSet, PIECE_SETS, d.pieceSet),
    theme: oneOf<Theme>(r.theme, ["auto", "light", "dark"], d.theme),
    positionMissResetsLine: bool(r.positionMissResetsLine, false),
    lang: oneOf<Lang>(r.lang, LANG_IDS, detectLang()),
    lichessUser: text(r.lichessUser, ""),
    chesscomUser: text(r.chesscomUser, ""),
    importSince:
      typeof r.importSince === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(r.importSince)
        ? r.importSince
        : "",
    speeds: flags(r.speeds, SPEEDS, d.speeds),
    opponentDelayMs: num(r.opponentDelayMs, d.opponentDelayMs, 0, 5000),
    engineLines: oneOf<1 | 2 | 3>(r.engineLines, [1, 2, 3], d.engineLines),
    engineArrows: bool(r.engineArrows, d.engineArrows),
    localEngine: bool(r.localEngine, d.localEngine),
    replayFromStartOnMiss: bool(r.replayFromStartOnMiss, false),
    vacationStartedAt:
      typeof r.vacationStartedAt === "number" ? r.vacationStartedAt : null,
    dailyLines: Math.round(num(r.dailyLines, d.dailyLines, 0, 500)),
    dailyOrder: oneOf<DailyOrder>(r.dailyOrder, ["likely", "chapter"], d.dailyOrder),
    // Earlier versions stored "list" (a dropdown) or "grid"; both now get the boards.
    chapterView: oneOf<ChapterView>(r.chapterView, ["boards", "likely"], d.chapterView),
    lineOrder: oneOf<LineOrder>(r.lineOrder, ["moves", "likely"], d.lineOrder),
    forgiveIfEngineEquivalent: bool(r.forgiveIfEngineEquivalent, false),
    forgiveCpTolerance: num(r.forgiveCpTolerance, d.forgiveCpTolerance, 1, 500),
    coverageThreshold: num(r.coverageThreshold, d.coverageThreshold, 2, 100_000),
    maxMemorizationDepth: num(
      r.maxMemorizationDepth,
      d.maxMemorizationDepth,
      1,
      200,
    ),
    mastersSinceYear: year(r.mastersSinceYear, MASTERS_FIRST_YEAR),
    mastersUntilYear: year(r.mastersUntilYear, MASTERS_FIRST_YEAR),
    lichessSpeeds: flags(r.lichessSpeeds, SPEEDS, d.lichessSpeeds),
    lichessRatings: flags(
      r.lichessRatings,
      LICHESS_RATINGS as readonly number[],
      d.lichessRatings,
    ),
    lichessSinceYear: year(r.lichessSinceYear, LICHESS_FIRST_YEAR),
    lichessUntilYear: year(r.lichessUntilYear, LICHESS_FIRST_YEAR),
    weightRankingSource: oneOf<WeightRankingSource>(
      r.weightRankingSource,
      ["gm", "lichess"],
      "gm",
    ),
    memorizationMethod: oneOf<MemorizationMethod>(
      r.memorizationMethod,
      ["sr", "fsrs"],
      "sr",
    ),
    adaptWaits: bool(r.adaptWaits, d.adaptWaits),
    srsLevels: levels(r.srsLevels),
  };
}

// --- Store -------------------------------------------------------------------
// One in-memory copy, written through to localStorage synchronously, so that
// non-React modules (scheduler, explorer client) always see the latest values.

function load(): Settings {
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    // malformed — start from defaults
  }
  // Very old builds kept the Lichess token inside the settings object.
  if (isObj(raw) && typeof raw.lichessToken === "string" && raw.lichessToken) {
    if (!getLichessToken()) setLichessToken(raw.lichessToken);
    delete raw.lichessToken;
    localStorage.setItem(KEY, JSON.stringify(raw));
  }
  return sanitizeSettings(raw);
}

let current = load();
if (typeof window !== "undefined")
  // Another tab changed them.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY && e.newValue) show(load());
  });
const listeners = new Set<() => void>();
setVacationStart(current.vacationStartedAt);

export function getSettings(): Settings {
  return current;
}

function commit(next: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(next));
  show(next);
}

function show(next: Settings): void {
  current = next;
  setVacationStart(next.vacationStartedAt);
  for (const fn of listeners) fn();
}

export function updateSettings(patch: Partial<Settings>): void {
  // On what is stored, in case another tab has just changed something else.
  commit({ ...load(), ...patch });
  markDirty();
}

// Used by restore / sync: replaces everything without marking it as a new edit.
export function replaceSettings(raw: unknown): void {
  commit(sanitizeSettings(raw));
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings);
}

export function themeById(id: string): BoardTheme {
  return BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];
}
