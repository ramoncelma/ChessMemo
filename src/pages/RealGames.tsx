import { useEffect, useMemo, useState } from "react";
import { BackButton, Field, Segmented, toast } from "../components/ui";
import { safeGameUrl } from "../chessUtil";
import {
  analyzeAll,
  fetchChessComGames,
  fetchLichessGames,
  loadGames,
  loadManualGames,
  parseManualPgn,
  saveGames,
  updateManualGames,
  type RealGame,
} from "../games";
import { useT, type Key } from "../i18n";
import { go, up } from "../route";
import { SPEEDS, useSettings } from "../settings";
import type { Study } from "../types";
import { MistakesMode } from "./MistakesMode";

export default function RealGames({
  studies,
  path,
  onSettings,
}: {
  studies: Study[];
  path: string[];
  onSettings: () => void;
}) {
  const t = useT();
  const settings = useSettings();
  const [games, setGames] = useState<RealGame[]>([]);
  const [manual, setManual] = useState<RealGame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [scope, setScope] = useState("");
  const [view] = path;

  useEffect(() => {
    void Promise.all([loadGames(), loadManualGames()]).then(([g, m]) => {
      setGames(g);
      setManual(m);
      setLoaded(true);
    });
  }, []);

  const lichess = settings.lichessUser.trim();
  const chesscom = settings.chesscomUser.trim();
  // Without a start date, the last twelve months.
  const since = settings.importSince
    ? new Date(settings.importSince).getTime()
    : Date.now() - 365 * 86_400_000;

  async function fetchNow() {
    setErrors([]);
    setLoading(true);
    const speeds = SPEEDS.filter((s) => settings.speeds[s]);
    const jobs = [
      lichess && { name: "Lichess", run: () => fetchLichessGames(lichess, since, speeds) },
      chesscom && {
        name: "Chess.com",
        run: () => fetchChessComGames(chesscom, since, speeds),
      },
    ].filter((j) => !!j);
    const results = await Promise.allSettled(jobs.map((j) => j.run()));
    const failed = jobs.filter((_, i) => results[i].status === "rejected");
    setErrors(failed.map((j) => j.name));
    // Keep what we already had from a site that failed this time.
    const isFrom = (g: RealGame, name: string) =>
      name === "Lichess" ? !g.id.includes("chess.com") : g.id.includes("chess.com");
    const next = [
      ...results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
      ...games.filter((g) => failed.some((j) => isFrom(g, j.name))),
    ].sort((a, b) => b.createdAt - a.createdAt);
    setGames(next);
    await saveGames(next);
    setLoading(false);
  }

  const changeManual = async (change: (games: RealGame[]) => RealGame[]) =>
    setManual(await updateManualGames(change));

  const reports = useMemo(
    () => analyzeAll(studies, [...games, ...manual]),
    [studies, games, manual],
  );
  const relevant = reports.filter(
    (r) =>
      (!scope || r.study.id === scope) && r.followed.length + r.deviations.length > 0,
  );
  const deviations = relevant.flatMap((r) =>
    r.deviations.map((d) => ({
      studyName: r.study.name,
      orientation: r.study.orientation,
      ...d,
    })),
  );

  // Saving before the stored games are here would replace them.
  if (!loaded) return null;
  if (view === "add")
    return (
      <AddGame
        onBack={() => up("realgames")}
        onAdd={async (g) => {
          await changeManual((all) => [...all, g]);
          toast(t("rg.saved"));
          up("realgames");
        }}
      />
    );
  if (view === "manual")
    return (
      <div className="page">
        <BackButton onClick={() => up("realgames")} />
        <h2>{t("rg.manual")}</h2>
        {manual.length === 0 && <p className="muted">{t("rg.noManual")}</p>}
        <ul className="list">
          {manual.map((g) => (
            <li key={g.id} className="line-row">
              <input
                className="text-input grow"
                aria-label={t("rg.gameName")}
                defaultValue={g.opponent}
                onBlur={(e) => {
                  const opponent = e.target.value.trim();
                  if (opponent && opponent !== g.opponent)
                    void changeManual((all) =>
                      all.map((m) => (m.id === g.id ? { ...m, opponent } : m)),
                    );
                }}
              />
              <span className="muted small">{t(`common.${g.color}`)}</span>
              <button
                className="link danger small"
                onClick={() =>
                  confirm(t("import.deleteConfirm", { name: g.opponent })) &&
                  void changeManual((all) => all.filter((m) => m.id !== g.id))
                }
              >
                {t("common.delete")}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  if (view === "fix")
    return <MistakesMode deviations={deviations} onBack={() => up("realgames")} />;

  const total = games.length + manual.length;
  const configured = !!(lichess || chesscom);
  const link = (g: RealGame) => {
    const href = safeGameUrl(g.url);
    return href ? (
      <a className="analyze-link" href={href} target="_blank" rel="noopener noreferrer">
        {t("rg.view")}
      </a>
    ) : null;
  };
  const meta = (g: RealGame) =>
    [
      t("rg.vs", { opp: g.opponent }),
      (SPEEDS as string[]).includes(g.speed) ? t(`speed.${g.speed}` as Key) : "",
      g.createdAt ? new Date(g.createdAt).toLocaleDateString(t.lang) : "",
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <div className="page">
      <h2>{t("rg.title")}</h2>
      <p className="muted">{t("rg.subtitle")}</p>

      {configured ? (
        <div className="practice-modes">
          <button disabled={loading} onClick={() => void fetchNow()}>
            {loading ? t("rg.fetching") : t("rg.fetch")}
          </button>
          <button
            className="primary"
            disabled={deviations.length === 0}
            onClick={() => go("realgames", "fix")}
          >
            {t("rg.fix", { n: deviations.length })}
          </button>
        </div>
      ) : (
        <div className="study-card">
          <p>{t("rg.needConfig")}</p>
          <button className="primary" onClick={onSettings}>
            {t("nav.settings")}
          </button>
        </div>
      )}

      <div className="row wrap">
        <button className="link small" onClick={() => go("realgames", "add")}>
          {t("rg.add")}
        </button>
        <button className="link small" onClick={() => go("realgames", "manual")}>
          {t("rg.seeManual", { n: manual.length })}
        </button>
        {!configured && deviations.length > 0 && (
          <button className="primary small" onClick={() => go("realgames", "fix")}>
            {t("rg.fix", { n: deviations.length })}
          </button>
        )}
      </div>

      {errors.length > 0 && (
        <p className="result wrong" role="alert">
          {t("rg.error", { site: errors.join(", ") })}
        </p>
      )}
      {total > 0 && <p className="muted small">{t("rg.loaded", { n: total })}</p>}

      {studies.length > 1 && total > 0 && (
        <select
          className="select"
          aria-label={t("common.repertoire")}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="">{t("common.allRepertoires")}</option>
          {studies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      {total > 0 && relevant.length === 0 && <p className="muted">{t("rg.noGames")}</p>}

      {relevant.map((r) => {
        const n = r.followed.length + r.deviations.length;
        return (
          <section key={r.study.id} className="study-card">
            <h3 className="list-title">{r.study.name}</h3>
            <p className="muted small">
              {t("rg.adherence", { pct: Math.round((100 * r.followed.length) / n), n })}
            </p>
            {r.deviations.length > 0 && (
              <details open>
                <summary>{t("rg.deviationsN", { n: r.deviations.length })}</summary>
                <ul className="list">
                  {r.deviations.map((d) => (
                    <li key={d.game.id} className="line-row">
                      <span className="grow">
                        {t("rg.deviatedAt", {
                          n: d.fullmove,
                          played: d.played,
                          expected: d.expected.join(" / "),
                        })}
                        <span className="muted small block">{meta(d.game)}</span>
                      </span>
                      {link(d.game)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {r.followed.length > 0 && (
              <details>
                <summary>{t("rg.followedN", { n: r.followed.length })}</summary>
                <ul className="list">
                  {r.followed.map((g) => (
                    <li key={g.id} className="line-row">
                      <span className="grow">{meta(g)}</span>
                      {link(g)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

function AddGame({
  onBack,
  onAdd,
}: {
  onBack: () => void;
  onAdd: (g: RealGame) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [color, setColor] = useState<"white" | "black">("white");
  const [pgn, setPgn] = useState("");
  const [bad, setBad] = useState(false);

  return (
    <form
      className="page"
      onSubmit={(e) => {
        e.preventDefault();
        const game = parseManualPgn(pgn, color, name.trim() || t("rg.unnamed"));
        setBad(!game);
        if (game) void onAdd(game);
      }}
    >
      <BackButton onClick={onBack} />
      <h2>{t("rg.add")}</h2>
      <Field label={t("rg.gameName")}>
        {(id) => (
          <input
            id={id}
            className="text-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Segmented
        label={t("import.yourSide")}
        value={color}
        options={[
          { value: "white", label: t("common.white") },
          { value: "black", label: t("common.black") },
        ]}
        onChange={setColor}
      />
      <Field label="PGN">
        {(id) => (
          <textarea
            id={id}
            className="pgn-input"
            rows={9}
            placeholder="1. e4 e5 2. Nf3 …"
            value={pgn}
            onChange={(e) => setPgn(e.target.value)}
          />
        )}
      </Field>
      {bad && (
        <p className="result wrong" role="alert">
          {t("import.errInvalid")}
        </p>
      )}
      <button className="primary" type="submit" disabled={!pgn.trim()}>
        {t("common.save")}
      </button>
    </form>
  );
}
