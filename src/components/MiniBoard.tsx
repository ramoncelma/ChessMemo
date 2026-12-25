import { pieceUrl } from "../pieces";
import { themeById, useSettings } from "../settings";
import type { Orientation } from "../types";

const FILES = "abcdefgh";

// A small picture of a position, much lighter than Board: there can be dozens on a screen.
// Decorative: the text next to it says what it is.
export function MiniBoard({
  fen,
  orientation,
  marked = [],
}: {
  fen: string;
  orientation: Orientation;
  marked?: string[]; // squares of the last move
}) {
  const { boardThemeId, pieceSet } = useSettings();
  const theme = themeById(boardThemeId);
  const squares = fen
    .split(" ")[0]
    .split("/")
    .flatMap((row, r) =>
      [...row.replace(/\d/g, (n) => " ".repeat(Number(n)))].map((piece, f) => ({
        piece,
        name: `${FILES[f]}${8 - r}`,
        dark: (r + f) % 2 === 1,
      })),
    );
  if (orientation === "black") squares.reverse();
  return (
    <span className="mini-board" aria-hidden="true">
      {squares.map(({ piece, name, dark }) => (
        <span
          key={name}
          className={marked.includes(name) ? "marked" : undefined}
          style={{ backgroundColor: dark ? theme.dark : theme.light }}
        >
          {piece !== " " && (
            <img
              src={pieceUrl(
                pieceSet,
                (piece < "a" ? "w" : "b") + piece.toUpperCase(),
              )}
              alt=""
              crossOrigin="anonymous"
              draggable={false}
            />
          )}
        </span>
      ))}
    </span>
  );
}
