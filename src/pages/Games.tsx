import { useState } from "react";
import { EmptyState, NumberField } from "../components/ui";
import { useT } from "../i18n";
import { go, up } from "../route";
import type { Study } from "../types";
import BlunderKiller from "./games/BlunderKiller";
import GuessTheMove from "./games/GuessTheMove";
import IsThisCorrect from "./games/IsThisCorrect";

const GAMES = { guess: GuessTheMove, correct: IsThisCorrect, blunder: BlunderKiller };
type GameId = keyof typeof GAMES;

export interface GameProps {
  study: Study;
  chapterIdx: number | null;
  startMove: number; // full move from which positions are asked
  onExit: () => void;
}

// Free practice. Nothing here touches the schedule.
export default function Games({
  studies,
  path,
  onImport,
}: {
  studies: Study[];
  path: string[];
  onImport: () => void;
}) {
  const t = useT();
  const [studyId, setStudyId] = useState(studies[0]?.id ?? "");
  const [chapterIdx, setChapterIdx] = useState<number | null>(null);
  const [startMove, setStartMove] = useState(4);
  const study = studies.find((s) => s.id === studyId) ?? studies[0];

  if (!study)
    return (
      <EmptyState
        title={t("games.title")}
        text={t("practice.nothingSub")}
        action={t("box.import")}
        onAction={onImport}
      />
    );

  if (path[0] && Object.hasOwn(GAMES, path[0])) {
    const Game = GAMES[path[0] as GameId];
    return (
      <Game
        study={study}
        chapterIdx={chapterIdx}
        startMove={startMove}
        onExit={() => up("games")}
      />
    );
  }

  return (
    <div className="page">
      <h2>{t("games.title")}</h2>
      <p className="muted">{t("games.subtitle")}</p>
      <section className="study-card">
        <select
          className="select"
          aria-label={t("common.repertoire")}
          value={study.id}
          onChange={(e) => {
            setStudyId(e.target.value);
            setChapterIdx(null);
          }}
        >
          {studies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {study.chapters.length > 1 && (
          <select
            className="select"
            aria-label={t("common.chapter")}
            value={chapterIdx ?? ""}
            onChange={(e) =>
              setChapterIdx(e.target.value === "" ? null : Number(e.target.value))
            }
          >
            <option value="">{t("games.allChapters")}</option>
            {study.chapters.map((c, i) => (
              <option key={i} value={i}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <div className="row">
          <span>{t("games.startMove")}</span>
          <NumberField
            label={t("games.startMove")}
            min={1}
            max={40}
            value={startMove}
            onCommit={(n) => setStartMove(Math.round(n ?? 1))}
          />
        </div>
      </section>
      {(Object.keys(GAMES) as GameId[]).map((id) => (
        <section key={id} className="study-card">
          <h3 className="list-title">{t(`games.${id}`)}</h3>
          <p className="muted small">{t(`games.${id}Help`)}</p>
          <button className="primary" onClick={() => go("games", id)}>
            {t("games.play")}
          </button>
        </section>
      ))}
    </div>
  );
}
