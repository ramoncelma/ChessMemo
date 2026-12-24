import { createContext, useContext } from "react";
import { getSettings } from "../settings";
import en from "./en";
import type { Lang } from "./langs";

export { LANGS, LANG_IDS, type Lang } from "./langs";

export type Dict = Record<string, string>;
export type Key = keyof typeof en;
export type Params = Record<string, string | number>;

export interface TFn {
  (key: Key, params?: Params): string;
  lang: Lang;
}

const loaders: Record<Exclude<Lang, "en">, () => Promise<{ default: Dict }>> = {
  es: () => import("./es"),
  ca: () => import("./ca"),
  pt: () => import("./pt"),
  fr: () => import("./fr"),
  de: () => import("./de"),
};

// Placeholders are {name}. "one form|other form" picks by the plural rules of
// the language for the parameter `n`.
export function translate(
  lang: Lang,
  dict: Dict,
  key: string,
  params?: Params,
): string {
  let s = dict[key] ?? (en as Dict)[key] ?? key;
  if (typeof params?.n === "number" && s.includes("|")) {
    const [one, other] = s.split("|");
    s = new Intl.PluralRules(lang).select(params.n) === "one" ? one : other;
  }
  return params
    ? s.replace(/\{(\w+)\}/g, (all, k: string) =>
        k in params
          ? typeof params[k] === "number"
            ? params[k].toLocaleString(lang)
            : params[k]
          : all,
      )
    : s;
}

export function makeT(lang: Lang, dict: Dict): TFn {
  return Object.assign(
    (key: Key, params?: Params) => translate(lang, dict, key, params),
    { lang },
  );
}

// English ships in the main bundle; the others load on demand.
export async function loadT(lang: Lang): Promise<TFn> {
  if (lang === "en") return makeT("en", en);
  try {
    return makeT(lang, (await loaders[lang]()).default);
  } catch {
    return makeT("en", en); // offline and never downloaded
  }
}

export const I18nContext = createContext<TFn>(makeT("en", en));
export const useT = () => useContext(I18nContext);

// --- Formatting -------------------------------------------------------------------

const UNITS: [Intl.NumberFormatOptions["unit"], number][] = [
  ["month", 30 * 86_400_000],
  ["week", 7 * 86_400_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

function unit(lang: Lang, n: number, name: string, style: "long" | "narrow") {
  return new Intl.NumberFormat(lang, {
    style: "unit",
    unit: name,
    unitDisplay: style,
    maximumFractionDigits: 1,
  }).format(n);
}

// Exact duration in its largest whole unit: "2 weeks", "36 hours".
export function formatInterval(lang: Lang, ms: number): string {
  for (const [name, size] of UNITS)
    if (ms >= size && ms % size === 0) return unit(lang, ms / size, name!, "long");
  return unit(lang, ms / 86_400_000, "day", "long");
}

// Rough, short time until a moment: "5d", "3h".
export function formatUntil(lang: Lang, ms: number): string {
  for (const [name, size] of UNITS)
    if (name !== "week" && ms >= size)
      return unit(lang, Math.round(ms / size), name!, "narrow");
  return unit(lang, 1, "minute", "narrow");
}

export function levelName(t: TFn, level: number): string {
  const custom = getSettings().srsLevels[level]?.name;
  if (custom) return custom;
  if (level === 0) return t("level.new");
  return level <= 8 ? t(`lvl.${level}.name` as Key) : t("lvl.other", { n: level });
}

export function levelInterval(t: TFn, level: number): string {
  const l = getSettings().srsLevels[level];
  return level === 0 || !l ? "" : formatInterval(t.lang, l.intervalMs);
}
