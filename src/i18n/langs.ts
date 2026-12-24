export type Lang = "en" | "es" | "ca" | "pt" | "fr" | "de";

export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "ca", label: "Català" },
  { id: "pt", label: "Português" },
  { id: "fr", label: "Français" },
  { id: "de", label: "Deutsch" },
];

export const LANG_IDS: readonly Lang[] = LANGS.map((l) => l.id);

// First-run default: the browser's preferred language when we support it.
export function detectLang(): Lang {
  const prefs = typeof navigator !== "undefined" ? navigator.languages ?? [] : [];
  for (const p of prefs) {
    const id = p.slice(0, 2).toLowerCase() as Lang;
    if (LANG_IDS.includes(id)) return id;
  }
  return "en";
}
