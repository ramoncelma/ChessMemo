import { useMemo, useState } from "react";
import { useT } from "../i18n";
import { fetchStudy, StudyError, type LichessStudy, type StudyChapter } from "../lichessStudy";
import { planUpdate, studiesBehind, type ChapterChange } from "../studyUpdate";
import type { Study } from "../types";
import type { StudyActions } from "../useStudies";
import { toast } from "./ui";

// Brings what has changed in the Lichess study a repertoire was made from. Nothing
// changes until the user has seen what and accepts.
export function StudyUpdate({ study, actions }: { study: Study; actions: StudyActions }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<LichessStudy[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Changes are taken unless unticked; chapters that weren't here, only if ticked.
  const [toggled, setToggled] = useState<StudyChapter[]>([]);
  const plan = useMemo(() => found && planUpdate(study, found), [study, found]);
  const ids = studiesBehind(study);
  if (ids.length === 0) return null;

  async function check() {
    setBusy(true);
    setError(null);
    setToggled([]);
    const all: LichessStudy[] = [];
    for (const id of ids)
      try {
        all.push(await fetchStudy(id));
      } catch (e) {
        setError(t(`import.study.${e instanceof StudyError ? e.code : "offline"}`));
      }
    setFound(all.length ? all : null);
    setBusy(false);
  }

  const news = plan ? plan.changes.length + plan.fresh.length : 0;
  const chosen = plan
    ? [
        ...new Set(plan.changes.map((c) => c.source).filter((c) => !toggled.includes(c))),
        ...plan.fresh.map((f) => f.source).filter((c) => toggled.includes(c)),
      ]
    : [];
  const describe = (c: ChapterChange) =>
    [
      c.added && t("fromStudy.added", { n: c.added }),
      c.changed && t("fromStudy.changed", { n: c.changed }),
      c.removed && t("fromStudy.removed", { n: c.removed }),
      c.notes && t("fromStudy.notes"),
    ]
      .filter(Boolean)
      .join(" · ");
  const row = (key: string, source: StudyChapter, name: string, text: string) => (
    <label key={key}>
      <input
        type="checkbox"
        checked={chosen.includes(source)}
        onChange={() =>
          setToggled((old) =>
            old.includes(source) ? old.filter((c) => c !== source) : [...old, source],
          )
        }
      />
      <span className="grow">{name}</span>
      <span className="muted small">{text}</span>
    </label>
  );

  return (
    <div className="study-update">
      {!plan && (
        <button className="link small" disabled={busy} onClick={() => void check()}>
          {t(busy ? "load.loading" : "fromStudy.check")}
        </button>
      )}
      {error && (
        <p className="result wrong" role="alert">
          {error}
        </p>
      )}
      {plan && (
        <div className="pick-chapters" role="group" aria-label={t("fromStudy.check")}>
          <p className="muted small" role="status">
            {t(news > 0 ? "fromStudy.intro" : "fromStudy.none")}
          </p>
          {plan.changes.map((c) =>
            row(`c${c.idx}`, c.source, study.chapters[c.idx].name, describe(c)),
          )}
          {plan.fresh.map((f, i) =>
            row(
              `f${i}`,
              f.source,
              f.source.name,
              [
                t("fromStudy.fresh"),
                t("fromStudy.added", { n: f.lines }),
                f.source.side && f.source.side !== study.orientation && t(`common.${f.source.side}`),
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          )}
          {plan.left.length > 0 && (
            <p className="muted small">{t("fromStudy.left", { names: plan.left.join(", ") })}</p>
          )}
          <div className="row wrap">
            {news > 0 && (
              <button
                className="primary"
                disabled={chosen.length === 0}
                onClick={() => {
                  actions.updateFromLichess(study.id, chosen);
                  setFound(null);
                  toast(t("fromStudy.done"));
                }}
              >
                {t("fromStudy.apply")}
              </button>
            )}
            <button onClick={() => setFound(null)}>
              {t(news > 0 ? "common.cancel" : "common.dismiss")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
