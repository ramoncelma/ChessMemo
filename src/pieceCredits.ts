import type { PieceSet } from "./settings";

// Who drew each set, as Lichess's COPYING.md says for the commit that `pieces.ts` uses.
// Several licences require saying so. `null`: "free for personal non commercial use".
const GPL = ["GPL v2+", "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html"] as const;
const AGPL = ["AGPL v3+", "https://www.gnu.org/licenses/agpl-3.0.html"] as const;
const CC = ["CC BY-NC-SA 4.0", "https://creativecommons.org/licenses/by-nc-sa/4.0/"] as const;

export const PIECE_CREDITS: Record<
  PieceSet,
  { author: string; licence: readonly [name: string, url: string] | null }
> = {
  cburnett: { author: "Colin M.L. Burnett", licence: GPL },
  merida: { author: "Armando Hernandez Marroquin", licence: GPL },
  alpha: { author: "Eric Bentzen", licence: null },
  pirouetti: { author: "pirouetti", licence: AGPL },
  fresca: { author: "sadsnake1", licence: CC },
  gioco: { author: "sadsnake1", licence: CC },
  tatiana: { author: "sadsnake1", licence: CC },
  staunty: { author: "sadsnake1", licence: CC },
};
