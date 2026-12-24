import { useEffect, useState } from "react";
import { fitWaits, MIN_REVIEWS, type WaitFit } from "../../adapt";
import { NumberField, Segmented, Toggle } from "../../components/ui";
import { levelName, useT } from "../../i18n";
import {
  DEFAULT_SRS_LEVELS,
  updateSettings,
  useSettings,
  type SrsLevelConfig,
} from "../../settings";
import { loadReviewLog } from "../../storage";

const UNITS = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
};
type Unit = keyof typeof UNITS;

function split(ms: number): { value: number; unit: Unit } {
  for (const unit of ["month", "week", "day", "hour"] as const)
    if (ms % UNITS[unit] === 0) return { value: ms / UNITS[unit], unit };
  return { value: Math.round(ms / UNITS.minute), unit: "minute" };
}

// FSRS waits adjusted to the user, and what that is based on.
function Adapt() {
  const t = useT();
  const { adaptWaits } = useSettings();
  const [fit, setFit] = useState<WaitFit | null>(null);
  useEffect(() => {
    void loadReviewLog().then((log) => setFit(fitWaits(log)));
  }, []);
  const change = fit ? Math.round((fit.factor - 1) * 100) : 0;
  const percent = (x: number) => Math.round(x * 100);
  return (
    <section>
      <Toggle
        title={t("method.adapt")}
        help={t("method.adaptHelp")}
        checked={adaptWaits}
        onChange={(v) => updateSettings({ adaptWaits: v })}
      />
      {adaptWaits && fit && (
        <p className="muted small">
          {fit.used < MIN_REVIEWS
            ? t("method.adaptNeed", { min: MIN_REVIEWS, n: fit.used })
            : `${t("method.adaptSeen", {
                n: fit.used,
                pct: percent(fit.recalled),
                exp: percent(fit.expected),
              })} ${t(
                change > 0
                  ? "method.adaptLonger"
                  : change < 0
                    ? "method.adaptShorter"
                    : "method.adaptSame",
                { x: Math.abs(change) },
              )}`}
        </p>
      )}
    </section>
  );
}

export function Method() {
  const t = useT();
  const { memorizationMethod: method, srsLevels: levels } = useSettings();
  const save = (srsLevels: SrsLevelConfig[]) => updateSettings({ srsLevels });
  const patch = (i: number, p: Partial<SrsLevelConfig>) =>
    save(levels.map((l, j) => (i === j ? { ...l, ...p } : l)));

  return (
    <>
      <Segmented
        label={t("settings.tab.method")}
        value={method}
        options={[
          { value: "sr", label: t("method.sr") },
          { value: "fsrs", label: "Anki (FSRS)" },
        ]}
        onChange={(memorizationMethod) => updateSettings({ memorizationMethod })}
      />
      <p className="muted small">{t(method === "sr" ? "method.srHelp" : "method.fsrsHelp")}</p>
      <p className="muted small">{t("method.switch")}</p>
      {method === "fsrs" && <Adapt />}

      <section>
        <h3 className="section-label">{t("method.levels")}</h3>
        {method === "fsrs" && <p className="muted small">{t("method.levelsInFsrs")}</p>}
        <ol className="level-editor">
          {levels.slice(1).map((l, k) => {
            const i = k + 1;
            const { value, unit } = split(l.intervalMs);
            return (
              <li key={i}>
                <span className={`level-dot lvl-${Math.min(i, 8)}`} />
                <input
                  className="text-input"
                  aria-label={t("method.levelName", { n: i })}
                  placeholder={levelName(t, i)}
                  value={l.name}
                  maxLength={40}
                  onChange={(e) => patch(i, { name: e.target.value })}
                />
                <NumberField
                  label={t("method.interval", { n: i })}
                  value={value}
                  min={1}
                  max={1000}
                  onCommit={(v) => v && patch(i, { intervalMs: Math.round(v * UNITS[unit]) })}
                />
                <select
                  className="select"
                  aria-label={t("method.unit", { n: i })}
                  value={unit}
                  onChange={(e) =>
                    patch(i, { intervalMs: value * UNITS[e.target.value as Unit] })
                  }
                >
                  {(Object.keys(UNITS) as Unit[]).map((u) => (
                    <option key={u} value={u}>
                      {t(`unit.${u}`)}
                    </option>
                  ))}
                </select>
                <button
                  className="link danger icon-only"
                  aria-label={t("method.remove", { n: i })}
                  disabled={levels.length <= 2}
                  onClick={() => save(levels.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ol>
        <div className="row wrap">
          <button
            disabled={levels.length >= 20}
            onClick={() =>
              save([
                ...levels,
                { name: "", intervalMs: Math.max(UNITS.day, levels.at(-1)!.intervalMs * 2) },
              ])
            }
          >
            {t("method.add")}
          </button>
          <button
            className="link small"
            onClick={() => confirm(t("method.resetConfirm")) && save(DEFAULT_SRS_LEVELS)}
          >
            {t("method.reset")}
          </button>
        </div>
      </section>
    </>
  );
}
