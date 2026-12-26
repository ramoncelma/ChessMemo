import type { TFn } from "./i18n";
import { buildLines } from "./pgn";
import { SPEEDS } from "./settings";
import type { Orientation, Study } from "./types";

// The example repertoires: well-known theory, with notes of our own. To change them, edit the
// moves here and the notes in `i18n/`; `test/demo.test.ts` checks that they can be played.
function demo(id: string, name: string, side: Orientation, chapters: [string, string][]): Study {
  return {
    id, // fixed, so that addresses still work after reloading
    name,
    orientation: side,
    chapters: chapters.map(([chapter, pgn]) => ({ name: chapter, pgn })),
    categories: [...SPEEDS],
    createdAt: 0,
    lines: chapters.flatMap(([, pgn], c) =>
      buildLines(pgn, side, c).map((line, i) => ({ ...line, id: `${id}-${c}-${i}` })),
    ),
  };
}

export const demoStudies = (t: TFn): Study[] => [
  demo("demo-italian", t("demo.italian"), "white", [
    [
      "Giuoco Piano",
      `1. e4 e5 2. Nf3 Nc6 3. Bc4 {${t("demo.note.bc4")}} Bc5 4. c3 {${t("demo.note.c3")}} Nf6
      (4... d6 5. d4 exd4 6. cxd4 Bb6 7. Nc3) 5. d3 d6 6. O-O O-O 7. Re1 *`,
    ],
    [
      t("demo.twoKnights"),
      `1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 (3... Nd4 {${t("demo.note.nd4")}} 4. Nxd4 exd4 5. O-O)
      4. d3 Be7 (4... d5 5. exd5 Nxd5 6. O-O) 5. O-O O-O 6. Re1 d6 7. c3 *`,
    ],
  ]),
  demo("demo-caro", t("demo.caro"), "black", [
    [
      t("demo.caro"),
      `1. e4 c6 {${t("demo.note.c6")}} 2. d4 (2. Nc3 d5 3. Nf3 Bg4 4. h3 Bxf3 5. Qxf3 e6) 2... d5
      3. Nc3 (3. e5 Bf5 {${t("demo.note.bf5")}} 4. Nf3 e6 5. Be2 c5) (3. exd5 cxd5 4. Bd3 Nc6 5. c3 Nf6)
      3... dxe4 4. Nxe4 Bf5 5. Ng3 Bg6 6. h4 h6 7. Nf3 Nd7 *`,
    ],
  ]),
];
