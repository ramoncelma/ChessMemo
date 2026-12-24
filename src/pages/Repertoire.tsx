import { useState } from "react";
import { addPgn } from "../addToRepertoire";
import { StudyUpdate } from "../components/StudyUpdate";
import { SpeedChips, TargetPicker, useTarget } from "../components/TargetPicker";
import { Segmented, toast } from "../components/ui";
import { useT } from "../i18n";
import {
  fetchStudy,
  isLink,
  mainSide,
  StudyError,
  studyIdFrom,
  type LichessStudy,
} from "../lichessStudy";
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
  const [study, setStudy] = useState<LichessStudy | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [opening, setOpening] = useState(false);
  const link = !study && isLink(pgn);

  async function openStudy() {
    setError(null);
    const id = studyIdFrom(pgn);
    if (!id) return setError(t("import.errLink"));
    setOpening(true);
    try {
      const found = await fetchStudy(id);
      const side = mainSide(found.chapters);
      setStudy(found);
      // A repertoire is for one side; the other side's chapters can still be ticked.
      setPicked(
        found.chapters.flatMap((c, i) => (!c.problem && (c.side ?? side) === side ? [i] : [])),
      );
      target.set.name(found.name);
      target.set.orientation(side);
    } catch (e) {
      setError(t(`import.study.${e instanceof StudyError ? e.code : "offline"}`));
    } finally {
      setOpening(false);
    }
  }

  function closeStudy() {
    setStudy(null);
    setPgn("");
    setError(null);
    target.set.name("");
  }

  function submit() {
    setError(null);
    const text = study
      ? study.chapters.filter((_, i) => picked.includes(i)).map((c) => c.pgn).join("\n\n")
      : pgn;
    try {
      const added = addPgn(text, target, actions, {
        study: t("import.untitled"),
        chapter: (n) => t("import.chapterN", { n }),
      });
      if (added.lines + added.known === 0) return setError(t("import.errNoLines"));
      // Into an existing chapter it may still have brought notes.
      if (added.lines === 0 && target.chapter === "new") return setError(t("import.errKnown"));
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
      {study ? (
        <StudyChapters
          study={study}
          picked={picked}
          onPick={setPicked}
          onClose={closeStudy}
        />
      ) : (
        <>
          <p className="muted small">{t("import.intro")}</p>
          <textarea
            className="pgn-input"
            aria-label="PGN"
            placeholder={"1. e4 e5 2. Nf3 …\nhttps://lichess.org/study/…"}
            rows={8}
            readOnly={opening}
            value={pgn}
            onChange={(e) => {
              setPgn(e.target.value);
              setError(null);
            }}
          />
          <div className="row wrap">
            <label className="file-btn">
              {t("import.file")}
              {/* No `accept`: iOS doesn't know the PGN type and greys those files out. */}
              <input
                type="file"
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
        </>
      )}
      {!link && (
        <TargetPicker studies={studies} target={target} manyChapters={picked.length > 1} />
      )}
      {error && (
        <p className="result wrong" role="alert">
          {error}
        </p>
      )}
      {link ? (
        <button className="primary big" disabled={opening} onClick={() => void openStudy()}>
          {t(opening ? "load.loading" : "import.openStudy")}
        </button>
      ) : (
        <button
          className="primary big"
          disabled={study ? picked.length === 0 : !pgn.trim()}
          onClick={submit}
        >
          {target.existing ? t("import.addToOpening") : t("import.create")}
        </button>
      )}
    </>
  );
}

// Which chapters of a Lichess study to add. Those that can't be used say why.
function StudyChapters({
  study,
  picked,
  onPick,
  onClose,
}: {
  study: LichessStudy;
  picked: number[];
  onPick: (p: number[]) => void;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <div className="study-card pick-chapters" role="group" aria-label={t("import.pickChapters")}>
      <div className="row">
        <strong>{study.name || t("import.untitled")}</strong>
        <button className="link small" onClick={onClose}>
          {t("import.other")}
        </button>
      </div>
      <p className="muted small">{t("import.pickChapters")}</p>
      {study.chapters.map((c, i) => (
        <label key={i} className={c.problem ? "muted" : ""}>
          <input
            type="checkbox"
            disabled={!!c.problem}
            checked={picked.includes(i)}
            onChange={(e) =>
              onPick(e.target.checked ? [...picked, i] : picked.filter((p) => p !== i))
            }
          />
          <span className="grow">{c.name}</span>
          <span className="muted small">
            {c.problem ? t(`import.skip.${c.problem}`) : c.side && t(`common.${c.side}`)}
          </span>
        </label>
      ))}
    </div>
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
          <StudyUpdate study={s} actions={actions} />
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
