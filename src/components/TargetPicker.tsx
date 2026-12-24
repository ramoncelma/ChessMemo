import { useState } from "react";
import { useT } from "../i18n";
import { SPEEDS, type Speed } from "../settings";
import type { Orientation, Study } from "../types";
import { Field, Segmented } from "./ui";

// Where new lines go: a new repertoire (name, side, game types), a new chapter
// of an existing one, or into an existing chapter. Shared by Import and Create.
export function useTarget(studies: Study[]) {
  const [studyId, setStudyId] = useState("new");
  const [chapter, setChapter] = useState<"new" | number>("new");
  const [name, setName] = useState("");
  const [chapterName, setChapterName] = useState("");
  const [orientation, setOrientation] = useState<Orientation>("white");
  const [categories, setCategories] = useState<Speed[]>([...SPEEDS]);
  const existing = studies.find((s) => s.id === studyId);
  return {
    existing,
    chapter: existing ? chapter : ("new" as const),
    name,
    chapterName,
    side: existing?.orientation ?? orientation,
    categories,
    set: {
      studyId(id: string) {
        setStudyId(id);
        setChapter("new");
      },
      chapter: setChapter,
      name: setName,
      chapterName: setChapterName,
      orientation: setOrientation,
      categories: setCategories,
    },
  };
}

export function SpeedChips({
  value,
  onChange,
}: {
  value: Speed[];
  onChange: (v: Speed[]) => void;
}) {
  const t = useT();
  return (
    <div className="cat-row" role="group" aria-label={t("settings.gameTypes")}>
      {SPEEDS.map((sp) => {
        const on = value.includes(sp);
        return (
          <button
            key={sp}
            type="button"
            className={`cat-chip ${on ? "on" : ""}`}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== sp) : [...value, sp])}
          >
            {t(`speed.${sp}`)}
          </button>
        );
      })}
    </div>
  );
}

export function TargetPicker({
  studies,
  target,
  manyChapters = false,
}: {
  studies: Study[];
  target: ReturnType<typeof useTarget>;
  manyChapters?: boolean; // each one brings its own name
}) {
  const t = useT();
  const { existing, chapter, set } = target;
  return (
    <>
      {studies.length > 0 && (
        <Field label={t("import.addTo")}>
          {(id) => (
            <select
              id={id}
              className="select"
              value={existing?.id ?? "new"}
              onChange={(e) => set.studyId(e.target.value)}
            >
              <option value="new">{t("import.newOpening")}</option>
              {studies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {existing && (
        <Field label={t("common.chapter")}>
          {(id) => (
            <select
              id={id}
              className="select"
              value={chapter}
              onChange={(e) =>
                set.chapter(e.target.value === "new" ? "new" : Number(e.target.value))
              }
            >
              <option value="new">{t("import.newChapter")}</option>
              {existing.chapters.map((c, i) => (
                <option key={i} value={i}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {!existing && (
        <>
          <Field label={t("import.openingName")}>
            {(id) => (
              <input
                id={id}
                className="text-input"
                placeholder={t("import.namePlaceholder")}
                value={target.name}
                onChange={(e) => set.name(e.target.value)}
              />
            )}
          </Field>
          <Segmented
            label={t("import.yourSide")}
            value={target.side}
            options={[
              { value: "white", label: t("common.white") },
              { value: "black", label: t("common.black") },
            ]}
            onChange={set.orientation}
          />
          <SpeedChips value={target.categories} onChange={set.categories} />
        </>
      )}
      {chapter === "new" && !manyChapters && (
        <Field label={t("import.chapterName")}>
          {(id) => (
            <input
              id={id}
              className="text-input"
              placeholder={t("import.chapterPlaceholder")}
              value={target.chapterName}
              onChange={(e) => set.chapterName(e.target.value)}
            />
          )}
        </Field>
      )}
      {existing && (
        <p className="muted small">
          {t("import.mergeNote", {
            name: existing.name,
            side: t(`side.${existing.orientation}`),
          })}
        </p>
      )}
    </>
  );
}
