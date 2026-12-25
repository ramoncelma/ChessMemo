import { Board } from "../../components/Board";
import { pieceUrl } from "../../pieces";
import { Field, Segmented } from "../../components/ui";
import { LANGS, useT, type Lang } from "../../i18n";
import { PIECE_CREDITS } from "../../pieceCredits";
import { BOARD_THEMES, PIECE_SETS, updateSettings, useSettings } from "../../settings";

const PREVIEW = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

export function Appearance() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <Field label={t("settings.language")}>
        {(id) => (
          <select
            id={id}
            className="select"
            value={s.lang}
            onChange={(e) => updateSettings({ lang: e.target.value as Lang })}
          >
            {LANGS.map((l) => (
              <option key={l.id} value={l.id} lang={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <section>
        <h3 className="section-label">{t("settings.theme")}</h3>
        <Segmented
          label={t("settings.theme")}
          value={s.theme}
          options={[
            { value: "auto", label: t("settings.auto") },
            { value: "light", label: t("settings.light") },
            { value: "dark", label: t("settings.dark") },
          ]}
          onChange={(theme) => updateSettings({ theme })}
        />
      </section>
      <section>
        <h3 className="section-label">{t("settings.chapterView")}</h3>
        <Segmented
          label={t("settings.chapterView")}
          value={s.chapterView}
          options={[
            { value: "boards", label: t("settings.viewBoards") },
            { value: "likely", label: t("settings.viewLikely") },
          ]}
          onChange={(chapterView) => updateSettings({ chapterView })}
        />
      </section>
      <div className="preview">
        <Board fen={PREVIEW} orientation="white" />
      </div>
      <section>
        <h3 className="section-label">{t("settings.board")}</h3>
        <div className="swatch-grid">
          {BOARD_THEMES.map((b) => (
            <button
              key={b.id}
              className={`swatch ${s.boardThemeId === b.id ? "active" : ""}`}
              aria-pressed={s.boardThemeId === b.id}
              onClick={() => updateSettings({ boardThemeId: b.id })}
            >
              <span className="swatch-tiles">
                {[b.light, b.dark, b.dark, b.light].map((c, i) => (
                  <span key={i} style={{ background: c }} />
                ))}
              </span>
              {t(`board.${b.id as "green"}`)}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="section-label">{t("settings.pieces")}</h3>
        <div className="piece-grid">
          {PIECE_SETS.map((set) => (
            <button
              key={set}
              className={`piece-option ${s.pieceSet === set ? "active" : ""}`}
              aria-pressed={s.pieceSet === set}
              onClick={() => updateSettings({ pieceSet: set })}
            >
              <img src={pieceUrl(set, "wN")} alt="" crossOrigin="anonymous" />
              <span>{set}</span>
            </button>
          ))}
        </div>
        <details>
          <summary>{t("settings.pieceCredits")}</summary>
          <ul className="muted small">
            {PIECE_SETS.map((set) => {
              const { author, licence } = PIECE_CREDITS[set];
              return (
                <li key={set}>
                  {set}: {author} ·{" "}
                  {licence ? (
                    <a href={licence[1]} target="_blank" rel="noopener noreferrer">
                      {licence[0]}
                    </a>
                  ) : (
                    t("settings.nonCommercial")
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      </section>
    </>
  );
}
