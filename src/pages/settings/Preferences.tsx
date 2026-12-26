import { useEffect, useState, type ReactNode } from "react";
import { Segmented, Toggle } from "../../components/ui";
import { useT } from "../../i18n";
import { daysToSeeAll } from "../../plan";
import { updateSettings, useSettings } from "../../settings";
import { getStudies } from "../../studyStore";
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

const SIZES = [0, 5, 10, 20, 30, 50, 100];

// How many lines a day, and how long the first round takes at that pace.
function Packet() {
  const t = useT();
  const { dailyLines, dailyOrder, weightRankingSource } = useSettings();
  const studies = getStudies();
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    setDays(null);
    if (dailyLines === 0 || !studies) return;
    // It takes a moment with thousands of lines: let the choice show first.
    const timer = setTimeout(() => setDays(daysToSeeAll(studies)), 50);
    return () => clearTimeout(timer);
  }, [dailyLines, weightRankingSource, studies]);
  const sizes = SIZES.includes(dailyLines) ? SIZES : [...SIZES, dailyLines].sort((a, b) => a - b);
  const time =
    days !== null &&
    (days < 60
      ? t("plan.days", { n: days })
      : t("plan.months", { n: Math.round(days / 30.4) }));
  return (
    <Row title={t("plan.title")} help={t("plan.help")}>
      <select
        className="select"
        aria-label={t("plan.title")}
        value={dailyLines}
        onChange={(e) => updateSettings({ dailyLines: Number(e.target.value) })}
      >
        {sizes.map((n) => (
          <option key={n} value={n}>
            {n === 0 ? t("plan.off") : t("plan.perDay", { n })}
          </option>
        ))}
      </select>
      {dailyLines > 0 && (
        <>
          <Segmented
            compact
            label={t("plan.order")}
            value={dailyOrder}
            options={(["likely", "chapter"] as const).map((v) => ({
              value: v,
              label: t(`plan.order.${v}`),
            }))}
            onChange={(v) => updateSettings({ dailyOrder: v })}
          />
          <p className="muted small">{t(`plan.order.${dailyOrder}Help`)}</p>
        </>
      )}
      {time && days! > 0 && (
        <p className="muted small" role="status">
          {t("plan.estimate", { time })}
        </p>
      )}
    </Row>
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
      <Packet />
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
