import { useState } from "react";
import { addPgn } from "../addToRepertoire";
import { SpeedChips, TargetPicker, useTarget } from "../components/TargetPicker";
import { Segmented, toast } from "../components/ui";
import { useT } from "../i18n";
import { PgnError } from "../pgnTree";
import { go, swap } from "../route";
import { SAMPLE_PGN } from "../sample";
import type { Study } from "../types";
import type { StudyActions } from "../useStudies";
import { ManualBuilder } from "./ManualBuilder";

interface Props {
  studies: Study[];
  path: string[];
  actions: StudyActions;
  onDone: () => void;
}

const MODES = ["import", "create", "manage"] as const;

export default function Repertoire({ studies, path, actions, onDone }: Props) {
  const t = useT();
  const mode = MODES.find((m) => m === path[0]) ?? "import";
  return (
    <div className="page">
      <h2>{t("repertoire.title")}</h2>
      <div className="scroll-x">
        <Segmented
          value={mode}
          options={MODES.map((m) => ({ value: m, label: t(`repertoire.${m}Tab`) }))}
          onChange={(m) => swap("repertoire", m)}
        />
      </div>
      {mode === "import" && <Import {...{ studies, actions, onDone }} />}
      {mode === "create" && <ManualBuilder {...{ studies, actions, onDone }} />}
      {mode === "manage" && <Manage {...{ studies, actions }} />}
    </div>
  );
}

function Import({ studies, actions, onDone }: Omit<Props, "path">) {
  const t = useT();
  const target = useTarget(studies);
  const [pgn, setPgn] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit() {
    setError(null);
    try {
      const added = addPgn(pgn, target, actions, {
        study: t("import.untitled"),
        chapter: (n) => t("import.chapterN", { n }),
      });
      if (added.lines === 0) return setError(t("import.errNoLines"));
      toast(t("import.added", { n: added.lines }));
      onDone();
    } catch (e) {
      setError(
        e instanceof PgnError && e.code === "illegal"
          ? t("import.errMove", { move: e.detail })
          : e instanceof PgnError
            ? t("import.errStart")
            : t("import.errInvalid"),
      );
    }
  }

  return (
    <>
      <p className="muted small">{t("import.intro")}</p>
      <textarea
        className="pgn-input"
        aria-label="PGN"
        placeholder="1. e4 e5 2. Nf3 …"
        rows={8}
        value={pgn}
        onChange={(e) => setPgn(e.target.value)}
      />
      <div className="row wrap">
        <label className="file-btn">
          {t("import.file")}
          <input
            type="file"
            accept=".pgn,.txt,text/plain,application/x-chess-pgn"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) setPgn(await file.text());
            }}
          />
        </label>
        <button className="link small" onClick={() => setPgn(SAMPLE_PGN)}>
          {t("import.useSample")}
        </button>
      </div>
      <TargetPicker studies={studies} target={target} />
      {error && (
        <p className="result wrong" role="alert">
          {error}
        </p>
      )}
      <button className="primary big" disabled={!pgn.trim()} onClick={submit}>
        {target.existing ? t("import.addToOpening") : t("import.create")}
      </button>
    </>
  );
}

function Manage({ studies, actions }: Omit<Props, "path" | "onDone">) {
  const t = useT();
  if (studies.length === 0) return <p className="muted">{t("practice.nothingSub")}</p>;
  const rename = (key: "import.renamePrompt" | "import.renameChapterPrompt", old: string, fn: (s: string) => void) => {
    const next = prompt(t(key), old)?.trim();
    if (next) fn(next);
  };
  return (
    <ul className="list">
      {studies.map((s) => (
        <li key={s.id} className="study-card">
          <div className="row">
            <h3 className="list-title">{s.name}</h3>
            <span>
              <button
                className="link small"
                onClick={() =>
                  rename("import.renamePrompt", s.name, (n) => actions.renameStudy(s.id, n))
                }
              >
                {t("common.rename")}
              </button>
              <button
                className="link danger small"
                onClick={() =>
                  confirm(t("import.deleteConfirm", { name: s.name })) &&
                  actions.removeStudy(s.id)
                }
              >
                {t("common.delete")}
              </button>
            </span>
          </div>
          <SpeedChips
            value={s.categories}
            onChange={(c) => actions.setCategories(s.id, c)}
          />
          <ul className="chapter-list">
            {s.chapters.map((ch, i) => (
              <li key={i} className="chapter-row">
                <span>{ch.name}</span>
                <span className="nowrap">
                  <button
                    className="link small"
                    onClick={() => go("read", s.id, i, "all")}
                  >
                    {t("common.edit")}
                  </button>
                  <button
                    className="link small"
                    onClick={() =>
                      rename("import.renameChapterPrompt", ch.name, (n) =>
                        actions.renameChapter(s.id, i, n),
                      )
                    }
                  >
                    {t("common.rename")}
                  </button>
                  {s.chapters.length > 1 && (
                    <button
                      className="link danger small"
                      onClick={() =>
                        confirm(t("import.deleteConfirm", { name: ch.name })) &&
                        actions.removeChapter(s.id, i)
                      }
                    >
                      {t("common.delete")}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
