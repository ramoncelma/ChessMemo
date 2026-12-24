import { LevelDot } from "../../components/ui";
import { levelInterval, levelName, useT } from "../../i18n";
import { useSettings } from "../../settings";

const TOPICS = [
  "intro",
  "repertoires",
  "practice",
  "method",
  "read",
  "explorer",
  "games",
  "realGames",
  "weights",
  "eval",
  "sync",
  "privacy",
] as const;

export function About() {
  const t = useT();
  const { srsLevels } = useSettings();
  return (
    <div className="wiki">
      <nav aria-label={t("about.contents")} className="wiki-toc">
        {TOPICS.map((k) => (
          <button
            key={k}
            className="link small"
            onClick={() =>
              document.getElementById(`about-${k}`)?.scrollIntoView({ behavior: "smooth" })
            }
          >
            {t(`about.${k}.h`)}
          </button>
        ))}
      </nav>
      {TOPICS.map((k) => (
        <section key={k} id={`about-${k}`}>
          <h3>{t(`about.${k}.h`)}</h3>
          {t(`about.${k}.body`)
            .split("\n")
            .map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          {k === "method" && (
            <ul className="level-legend">
              {srsLevels.slice(1).map((_, i) => (
                <li key={i}>
                  <LevelDot level={i + 1} /> L{i + 1} · {levelName(t, i + 1)} ·{" "}
                  {levelInterval(t, i + 1)}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
