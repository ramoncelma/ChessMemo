import { useState } from "react";
import { Chess } from "chess.js";
import { addPgn } from "../addToRepertoire";
import { Board } from "../components/Board";
import { TargetPicker, useTarget } from "../components/TargetPicker";
import { toast } from "../components/ui";
import { useT } from "../i18n";
import { mergeTrees, treeToPgn, type PgnNode, type PgnTree } from "../pgnTree";
import type { Study } from "../types";
import type { StudyActions } from "../useStudies";

type Move = Omit<PgnNode, "children">;
const START = new Chess().fen();

function toTree(moves: Move[]): PgnTree {
  const tree: PgnTree = { startFen: START, children: [] };
  let at = tree.children;
  for (const m of moves) {
    const node: PgnNode = { ...m, comment: m.comment?.trim() || undefined, children: [] };
    at.push(node);
    at = node.children;
  }
  return tree;
}

// Build a repertoire by playing it. Take moves back to branch: every line saved
// so far is merged into one tree with variations.
export function ManualBuilder({
  studies,
  actions,
  onDone,
}: {
  studies: Study[];
  actions: StudyActions;
  onDone: () => void;
}) {
  const t = useT();
  const target = useTarget(studies);
  const [moves, setMoves] = useState<Move[]>([]);
  const [saved, setSaved] = useState<Move[][]>([]);
  const last = moves.at(-1);
  const fen = last?.fenAfter ?? START;

  function onMove(from: string, to: string): boolean {
    const chess = new Chess(fen);
    try {
      const m = chess.move({ from, to, promotion: "q" });
      setMoves([
        ...moves,
        {
          san: m.san,
          from: m.from,
          to: m.to,
          promotion: m.promotion,
          color: m.color,
          fenBefore: fen,
          fenAfter: chess.fen(),
        },
      ]);
      return true;
    } catch {
      return false;
    }
  }

  function save() {
    const lines = moves.length ? [...saved, moves] : saved;
    const tree = lines.map(toTree).reduce(mergeTrees);
    const chapter = t("import.chapterN", { n: (target.existing?.chapters.length ?? 0) + 1 });
    const added = addPgn(
      treeToPgn(tree, target.chapterName.trim() || chapter),
      target,
      actions,
      { study: t("import.untitled"), chapter: () => chapter },
    );
    if (added.lines + added.known === 0) return toast(t("import.errNoLines"));
    if (added.lines === 0 && target.chapter === "new") return toast(t("import.errKnown"));
    toast(t("import.added", { n: added.lines }));
    onDone();
  }

  return (
    <>
      <p className="muted small">{t("manual.intro")}</p>
      <Board fen={fen} orientation={target.side} onMove={onMove} />
      <p className="line-context">
        {moves.map((m) => m.san).join(" ") || t("manual.empty")}
      </p>
      <textarea
        className="pgn-input"
        rows={2}
        aria-label={t("manual.comment")}
        placeholder={t("manual.comment")}
        disabled={!last}
        value={last?.comment ?? ""}
        onChange={(e) =>
          setMoves([...moves.slice(0, -1), { ...last!, comment: e.target.value }])
        }
      />
      <div className="row wrap">
        <button disabled={!last} onClick={() => setMoves(moves.slice(0, -1))}>
          {t("manual.back")}
        </button>
        <button
          disabled={!last}
          title={t("manual.saveLineHelp")}
          onClick={() => {
            setSaved([...saved, moves]);
            setMoves([]);
          }}
        >
          {t("manual.saveLine", { n: saved.length })}
        </button>
      </div>
      <TargetPicker studies={studies} target={target} />
      <button
        className="primary big"
        disabled={saved.length === 0 && moves.length === 0}
        onClick={save}
      >
        {t("manual.save")}
      </button>
    </>
  );
}
