import { normSan } from "../chessUtil";
import { formatPct } from "../coverage";
import { useT } from "../i18n";
import type { Orientation } from "../types";
import { usePosition, type Loadable } from "../usePosition";
import { peekExplorer, type ExplorerData, type Source } from "../weights";
import { EvalTag, WdbBar } from "./WeightTags";

// Live data for the position on the board while reading: how often the last
// move is played, results from here, and the engine score.
export function PositionInfo({
  fen,
  sans,
  orientation,
  lastMove,
}: {
  fen: string;
  sans: string;
  orientation: Orientation;
  lastMove?: { san: string; fenBefore: string };
}) {
  const t = useT();
  const pos = usePosition(fen);

  const share = (source: Source): string | null => {
    const parent = lastMove && peekExplorer(source, lastMove.fenBefore);
    if (!parent || !parent.total) return null;
    return formatPct((100 * (parent.counts[normSan(lastMove.san)] ?? 0)) / parent.total);
  };

  return (
    <div className="position-info">
      {(["gm", "lichess"] as const).map((source) => (
        <ExplorerRow
          key={source}
          source={source}
          data={pos[source]}
          share={share(source)}
          san={lastMove?.san}
        />
      ))}
      <div className="position-row">
        <span className="tag-src">SF</span>
        {pos.score.status === "ready" ? (
          <EvalTag {...pos.score.data} sans={sans} orientation={orientation} />
        ) : (
          <span className="muted small">{t(`load.${pos.score.status}`)}</span>
        )}
      </div>
    </div>
  );
}

export function ExplorerRow({
  source,
  data,
  share,
  san,
}: {
  source: Source;
  data: Loadable<ExplorerData>;
  share?: string | null;
  san?: string;
}) {
  const t = useT();
  return (
    <div className="position-row">
      <span className="tag-src">{t(`source.${source}.short`)}</span>
      {data.status !== "ready" ? (
        <span className="muted small">{t(`load.${data.status}`)}</span>
      ) : data.data.total === 0 ? (
        <span className="muted small">{t("explorer.noGames")}</span>
      ) : (
        <>
          <span className="position-games">
            {t("explorer.games", { n: data.data.total })}
            {share && san && (
              <span className="muted"> · {t("read.moveShare", { san, pct: share })}</span>
            )}
          </span>
          <WdbBar w={data.data.white} d={data.data.draws} b={data.data.black} />
        </>
      )}
    </div>
  );
}
