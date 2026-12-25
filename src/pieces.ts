import type { PieceSet } from "./settings";

// Apart from Board, so that a picture of a piece doesn't load the whole board library.

// Lichess piece sets, pinned to a commit so the files can't change under us.
// The service worker keeps the ones in use for offline play.
const PIECES =
  "https://cdn.jsdelivr.net/gh/lichess-org/lila@f3f61203e7843c2c7ede71f48a130f0caa808b3c/public/piece";

export const pieceUrl = (set: PieceSet, code: string) => `${PIECES}/${set}/${code}.svg`;
