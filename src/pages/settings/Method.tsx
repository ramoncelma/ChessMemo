import { NumberField, Segmented } from "../../components/ui";
import { levelName, useT } from "../../i18n";
import {
  DEFAULT_SRS_LEVELS,
  updateSettings,
  useSettings,
  type SrsLevelConfig,
} from "../../settings";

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
