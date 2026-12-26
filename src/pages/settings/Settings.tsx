import { Segmented } from "../../components/ui";
import { inDemo } from "../../demo";
import { useT } from "../../i18n";
import { swap } from "../../route";
import type { StudyActions } from "../../useStudies";
import { About } from "./About";
import { Accounts } from "./Accounts";
import { Appearance } from "./Appearance";
import { Data } from "./Data";
import { Method } from "./Method";
import { Preferences } from "./Preferences";

const SECTIONS = ["appearance", "practice", "method", "data", "sync", "about"] as const;
// Without an account there's nothing for the others to change.
const DEMO_SECTIONS: readonly (typeof SECTIONS)[number][] = ["appearance", "sync", "about"];

export default function Settings({
  path,
  actions,
}: {
  path: string[];
  actions: StudyActions;
}) {
  const t = useT();
  const sections = inDemo() ? DEMO_SECTIONS : SECTIONS;
  const asked = SECTIONS.find((s) => s === path[0]) ?? "appearance";
  const section = sections.includes(asked) ? asked : "sync";
  return (
    <div className="page">
      <h2>{t("settings.title")}</h2>
      <div className="scroll-x">
        <Segmented
          label={t("settings.title")}
          value={section}
          options={sections.map((s) => ({ value: s, label: t(`settings.tab.${s}`) }))}
          onChange={(s) => swap("settings", s)}
        />
      </div>
      {section === "appearance" && <Appearance />}
      {section === "practice" && <Preferences actions={actions} />}
      {section === "method" && <Method />}
      {section === "data" && <Data actions={actions} />}
      {section === "sync" && <Accounts />}
      {section === "about" && <About />}
    </div>
  );
}
