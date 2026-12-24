import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Chessboard, type PieceRenderObject } from "react-chessboard";
import { Chess, type Square } from "chess.js";
import { useT } from "../i18n";
import { themeById, useSettings, type PieceSet } from "../settings";
import type { Orientation } from "../types";

export type BoardArrow = [from: string, to: string, color: string];

interface Props {
  fen: string;
  orientation: Orientation;
  // Omit for a read-only board. Return false to reject the move.
  onMove?: (from: string, to: string) => boolean;
  hintSquare?: string;
  arrows?: BoardArrow[];
}

// Lichess piece sets, pinned to a commit so the files can't change under us.
// The service worker keeps the ones in use for offline play.
const PIECES =
  "https://cdn.jsdelivr.net/gh/lichess-org/lila@f3f61203e7843c2c7ede71f48a130f0caa808b3c/public/piece";

export const pieceUrl = (set: PieceSet, code: string) => `${PIECES}/${set}/${code}.svg`;

function renderers(set: PieceSet): PieceRenderObject {
  const out: PieceRenderObject = {};
  for (const color of ["w", "b"])
    for (const type of ["P", "N", "B", "R", "Q", "K"]) {
      const code = color + type;
      out[code] = () => (
        <img
          src={pieceUrl(set, code)}
          alt={code}
          crossOrigin="anonymous"
          draggable={false}
          className="board-piece"
        />
      );
    }
  return out;
}

export function Board({ fen, orientation, onMove, hintSquare, arrows }: Props) {
  const t = useT();
  const { boardThemeId, pieceSet } = useSettings();
  const [selected, setSelected] = useState<Square | null>(null);
  const theme = themeById(boardThemeId);
  const pieces = useMemo(() => renderers(pieceSet), [pieceSet]);
  const chess = useMemo(() => new Chess(fen), [fen]);

  useEffect(() => setSelected(null), [fen]);

  const targets = useMemo(
    () =>
      selected ? chess.moves({ square: selected, verbose: true }).map((m) => m.to) : [],
    [chess, selected],
  );

  const movable = (square: string) =>
    chess.get(square as Square)?.color === chess.turn();

  function play(from: string, to: string): boolean {
    setSelected(null);
    return onMove?.(from, to) ?? false;
  }

  function clickSquare(square: string) {
    if (!onMove) return;
    if (selected && selected !== square && play(selected, square)) return;
    setSelected(movable(square) && square !== selected ? (square as Square) : null);
  }

  const squareStyles: Record<string, CSSProperties> = {};
  if (hintSquare)
    squareStyles[hintSquare] = {
      boxShadow: "inset 0 0 0 4px rgba(240, 180, 0, 0.9)",
    };
  if (selected) squareStyles[selected] = { background: "rgba(91, 157, 255, 0.5)" };
  for (const sq of targets)
    squareStyles[sq] = {
      background: chess.get(sq)
        ? "radial-gradient(circle, transparent 58%, rgba(60, 120, 230, 0.6) 60%)"
        : "radial-gradient(circle, rgba(60, 120, 230, 0.6) 20%, transparent 22%)",
    };

  return (
    <div
      className="board-wrap"
      role="group"
      aria-label={t("board.label", {
        side: t(chess.turn() === "w" ? "side.white" : "side.black"),
      })}
    >
      <Chessboard
        options={{
          position: fen,
          boardOrientation: orientation,
          pieces,
          allowDragging: !!onMove,
          allowDrawingArrows: false,
          canDragPiece: ({ square }) => !!square && movable(square),
          onPieceDrop: ({ sourceSquare, targetSquare }) =>
            targetSquare ? play(sourceSquare, targetSquare) : false,
          onSquareClick: ({ square }) => clickSquare(square),
          squareStyles,
          arrows: (arrows ?? []).map(([startSquare, endSquare, color]) => ({
            startSquare,
            endSquare,
            color,
          })),
          animationDurationInMs: 180,
          darkSquareStyle: { backgroundColor: theme.dark },
          lightSquareStyle: { backgroundColor: theme.light },
          darkSquareNotationStyle: { color: theme.light },
          lightSquareNotationStyle: { color: theme.dark },
          boardStyle: { borderRadius: 10, overflow: "hidden" },
        }}
      />
    </div>
  );
}
