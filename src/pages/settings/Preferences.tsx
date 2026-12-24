import type { ReactNode } from "react";
import { Segmented, Toggle } from "../../components/ui";
import { useT } from "../../i18n";
import { updateSettings, useSettings } from "../../settings";
import type { StudyActions } from "../../useStudies";
import { Reminders } from "./Reminders";

function Row({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <div className="delay-row">
      <div>
        <div className="toggle-title">{title}</div>
        <div className="muted small">{help}</div>
      </div>
      {children}
    </div>
  );
}

export function Preferences({ actions }: { actions: StudyActions }) {
  const t = useT();
  const s = useSettings();
  const range = (
    label: string,
    key: "opponentDelayMs" | "forgiveCpTolerance" | "maxMemorizationDepth",
    min: number,
    max: number,
    step: number,
  ) => (
    <input
      type="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={s[key]}
      onChange={(e) => updateSettings({ [key]: Number(e.target.value) })}
    />
  );
  const pawns = (s.forgiveCpTolerance / 100).toLocaleString(t.lang, {
    minimumFractionDigits: 2,
  });

  return (
    <div className="stack">
      <Toggle
        title={
          s.vacationStartedAt
            ? t("pref.vacationSince", {
                date: new Date(s.vacationStartedAt).toLocaleDateString(t.lang),
              })
            : t("pref.vacation")
        }
        help={t("pref.vacationHelp")}
        checked={s.vacationStartedAt !== null}
        onChange={(on) => {
          if (s.vacationStartedAt !== null) actions.endVacation(s.vacationStartedAt);
          updateSettings({ vacationStartedAt: on ? Date.now() : null });
        }}
      />
      <Toggle
        title={t("settings.posReset")}
        help={t("settings.posResetDesc")}
        checked={s.positionMissResetsLine}
        onChange={(v) => updateSettings({ positionMissResetsLine: v })}
      />
      <Toggle
        title={t("pref.replay")}
        help={t("pref.replayHelp")}
        checked={s.replayFromStartOnMiss}
        onChange={(v) => updateSettings({ replayFromStartOnMiss: v })}
      />
      <Toggle
        title={t("pref.forgive")}
        help={t("pref.forgiveHelp")}
        checked={s.forgiveIfEngineEquivalent}
        onChange={(v) => updateSettings({ forgiveIfEngineEquivalent: v })}
      />
      <Row title={t("pref.tolerance", { pawns })} help={t("pref.toleranceHelp")}>
        {range(t("pref.tolerance", { pawns }), "forgiveCpTolerance", 5, 100, 5)}
      </Row>
      <Row
        title={t("pref.depth", {
          move: Math.ceil(s.maxMemorizationDepth / 2),
          plies: s.maxMemorizationDepth,
        })}
        help={t("pref.depthHelp")}
      >
        {range(t("pref.depthHelp"), "maxMemorizationDepth", 4, 60, 2)}
      </Row>
      <Row title={t("pref.delay", { ms: s.opponentDelayMs })} help={t("pref.delayHelp")}>
        {range(t("pref.delayHelp"), "opponentDelayMs", 0, 1500, 50)}
      </Row>
      <Toggle
        title={t("pref.arrows")}
        help={t("pref.arrowsHelp")}
        checked={s.engineArrows}
        onChange={(v) => updateSettings({ engineArrows: v })}
      />
      <Row title={t("pref.engineLines")} help={t("pref.engineLinesHelp")}>
        <Segmented
          compact
          label={t("pref.engineLines")}
          value={s.engineLines}
          options={([1, 2, 3] as const).map((n) => ({ value: n, label: n }))}
          onChange={(engineLines) => updateSettings({ engineLines })}
        />
      </Row>
      <Toggle
        title={t("pref.localEngine")}
        help={t("pref.localEngineHelp")}
        checked={s.localEngine}
        onChange={(v) => updateSettings({ localEngine: v })}
      />
      <Reminders />
    </div>
  );
}
