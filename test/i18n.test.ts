import { expect, it } from "vitest";
import { loadT, translate, type Dict } from "../src/i18n";
import ca from "../src/i18n/ca";
import de from "../src/i18n/de";
import en from "../src/i18n/en";
import es from "../src/i18n/es";
import fr from "../src/i18n/fr";
import pt from "../src/i18n/pt";

const placeholders = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort();

it.each(Object.entries({ es, ca, pt, fr, de } as Record<string, Dict>))(
  "%s has every string, with the same placeholders and plurals",
  (_, dict) => {
    expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en as Dict)) {
      expect([k, placeholders(dict[k])]).toEqual([k, placeholders(v)]);
      expect([k, dict[k].includes("|")]).toEqual([k, v.includes("|")]);
    }
  },
);

it("picks plurals by language", async () => {
  expect(translate("es", es, "import.added", { n: 1 })).toBe("1 línea añadida");
  expect(translate("es", es, "import.added", { n: 3 })).toBe("3 líneas añadidas");
  expect((await loadT("fr"))("common.yes")).toBe("Oui");
});
