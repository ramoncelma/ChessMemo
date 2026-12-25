import { useState, useSyncExternalStore } from "react";
import { ConnectLichess, Field, NumberField, Segmented, toast } from "../../components/ui";
import { clearEngineCache } from "../../engineCache";
import { useT } from "../../i18n";
import { disconnectLichess } from "../../lichessAuth";
import {
  getLichessToken,
  LICHESS_FIRST_YEAR,
  LICHESS_RATINGS,
  LICHESS_SPEEDS,
  lichessRatingLabel,
  MASTERS_FIRST_YEAR,
  setLichessToken,
  updateSettings,
  useSettings,
} from "../../settings";
import { explorerAuthFailed, resetJobs, subscribeJobs } from "../../studyJobs";
import type { StudyActions } from "../../useStudies";
import { clearExplorerCache } from "../../weights";

const THIS_YEAR = new Date().getFullYear();

// Where probabilities and scores come from: the Lichess token, the filters for
// each database, and refreshing what's stored.
export function Data({ actions }: { actions: StudyActions }) {
  const t = useT();
  const s = useSettings();
  const [token, setToken] = useState(getLichessToken);
  const rejected = useSyncExternalStore(subscribeJobs, explorerAuthFailed);
  const connected = getLichessToken() !== "";

  const years = (
    from: "mastersSinceYear" | "lichessSinceYear",
    to: "mastersUntilYear" | "lichessUntilYear",
    min: number,
  ) => (
    <div className="row years">
      {([[from, "data.since"], [to, "data.until"]] as const).map(([key, label]) => (
        <span key={key}>
          <span className="muted small">{t(label)}</span>
          <NumberField
            nullable
            label={t(label)}
            placeholder={t("data.any")}
            min={min}
            max={THIS_YEAR}
            value={s[key]}
            onCommit={(v) => updateSettings({ [key]: v === null ? null : Math.round(v) })}
          />
        </span>
      ))}
    </div>
  );

  function saveToken(v: string) {
    setLichessToken(v);
    resetJobs("weights");
    actions.resetWeights();
  }

  return (
    <>
      <section>
        <h3 className="section-label">{t("lichess.account")}</h3>
        {connected && !rejected ? (
          <div className="row">
            <span role="status">✓ {t("lichess.connected")}</span>
            <button
              className="link danger small"
              onClick={() => {
                setToken("");
                resetJobs("weights");
                void disconnectLichess();
              }}
            >
              {t("lichess.disconnect")}
            </button>
          </div>
        ) : (
          <>
            {rejected && <p className="small warn-text">{t("jobs.tokenRejected")}</p>}
            <p className="muted small">{t("lichess.help")}</p>
            <ConnectLichess className="primary" />
            <details>
              <summary className="small">{t("lichess.manual")}</summary>
              <p className="muted small">
                {t("data.tokenHelp")}{" "}
                <a
                  href="https://lichess.org/account/oauth/token/create?description=ChessReMind"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("data.tokenCreate")}
                </a>
              </p>
              <input
                className="text-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={t("data.token")}
                placeholder="lip_…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                onBlur={() => token.trim() !== getLichessToken() && saveToken(token)}
              />
            </details>
          </>
        )}
      </section>

      <section>
        <h3 className="section-label">{t("source.gm")}</h3>
        {years("mastersSinceYear", "mastersUntilYear", MASTERS_FIRST_YEAR)}
      </section>

      <section>
        <h3 className="section-label">{t("source.lichess")}</h3>
        <div className="chip-group" role="group" aria-label={t("data.speeds")}>
          {LICHESS_SPEEDS.map((sp) => (
            <button
              key={sp}
              className={`cat-chip ${s.lichessSpeeds[sp] ? "on" : ""}`}
              aria-pressed={s.lichessSpeeds[sp]}
              onClick={() =>
                updateSettings({
                  lichessSpeeds: { ...s.lichessSpeeds, [sp]: !s.lichessSpeeds[sp] },
                })
              }
            >
              {t(`speed.${sp}`)}
            </button>
          ))}
        </div>
        <div className="chip-group" role="group" aria-label={t("data.ratings")}>
          {LICHESS_RATINGS.map((r) => (
            <button
              key={r}
              className={`cat-chip ${s.lichessRatings[r] ? "on" : ""}`}
              aria-pressed={s.lichessRatings[r]}
              onClick={() =>
                updateSettings({
                  lichessRatings: { ...s.lichessRatings, [r]: !s.lichessRatings[r] },
                })
              }
            >
              {lichessRatingLabel(r)}
            </button>
          ))}
        </div>
        {years("lichessSinceYear", "lichessUntilYear", LICHESS_FIRST_YEAR)}
      </section>
      <p className="muted small">{t("data.filtersHelp")}</p>

      <section>
        <h3 className="section-label">{t("data.rare")}</h3>
        <p className="muted small">{t("data.rareHelp")}</p>
        <div className="row wrap">
          <Segmented
            compact
            label={t("improve.source")}
            value={s.weightRankingSource}
            options={[
              { value: "gm", label: t("source.gm.short") },
              { value: "lichess", label: t("source.lichess.short") },
            ]}
            onChange={(weightRankingSource) => updateSettings({ weightRankingSource })}
          />
          <Field label={t("data.rareLimit")}>
            {(id) => (
              <select
                id={id}
                className="select"
                value={s.coverageThreshold}
                onChange={(e) => updateSettings({ coverageThreshold: Number(e.target.value) })}
              >
                {[...new Set([50, 100, 150, 200, 300, 400, 500, 1000, s.coverageThreshold])]
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {t("weights.oneIn", { n })}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        </div>
      </section>

      <section>
        <h3 className="section-label">{t("data.refresh")}</h3>
        <p className="muted small">{t("data.refreshHelp")}</p>
        <div className="row wrap">
          {(["gm", "lichess"] as const).map((source) => (
            <button
              key={source}
              onClick={async () => {
                if (!confirm(t("data.refreshConfirm"))) return;
                await clearExplorerCache(source);
                resetJobs("weights");
                actions.resetWeights();
                toast(t("data.refreshing"));
              }}
            >
              {t(`source.${source}.short`)}
            </button>
          ))}
          <button
            onClick={async () => {
              if (!confirm(t("data.refreshConfirm"))) return;
              await clearEngineCache();
              resetJobs("evals");
              actions.resetEvals();
              toast(t("data.refreshing"));
            }}
          >
            Stockfish
          </button>
        </div>
      </section>
    </>
  );
}
