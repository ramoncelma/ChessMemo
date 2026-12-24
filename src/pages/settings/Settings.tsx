import { Segmented } from "../../components/ui";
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

export default function Settings({
  path,
  actions,
}: {
  path: string[];
  actions: StudyActions;
}) {
  const t = useT();
  const section = SECTIONS.find((s) => s === path[0]) ?? "appearance";
  return (
    <div className="page">
      <h2>{t("settings.title")}</h2>
      <div className="scroll-x">
        <Segmented
          label={t("settings.title")}
          value={section}
          options={SECTIONS.map((s) => ({ value: s, label: t(`settings.tab.${s}`) }))}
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
