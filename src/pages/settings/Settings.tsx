import { useState } from "react";
import { Segmented } from "../../components/ui";
import { useT } from "../../i18n";
import type { StudyActions } from "../../useStudies";
import { About } from "./About";
import { Accounts } from "./Accounts";
import { Appearance } from "./Appearance";
import { Data } from "./Data";
import { Method } from "./Method";
import { Preferences } from "./Preferences";

const SECTIONS = ["appearance", "practice", "method", "data", "sync", "about"] as const;
type Section = (typeof SECTIONS)[number];

export default function Settings({ actions }: { actions: StudyActions }) {
  const t = useT();
  const [section, setSection] = useState<Section>("appearance");
  return (
    <div className="page">
      <h2>{t("settings.title")}</h2>
      <div className="scroll-x">
        <Segmented
          label={t("settings.title")}
          value={section}
          options={SECTIONS.map((s) => ({ value: s, label: t(`settings.tab.${s}`) }))}
          onChange={setSection}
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
