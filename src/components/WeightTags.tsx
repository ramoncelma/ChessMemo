import { formatPct, hasReply, isRare, RARE_PCT } from "../coverage";
import { useT } from "../i18n";
import { formatScore } from "../chessUtil";
import { lichessAnalysisUrl } from "../lichess";
import type { Line, Orientation, Wdb } from "../types";
import type { Source } from "../weights";

export function WdbBar({ w, d, b }: { w: number; d: number; b: number }) {
  const t = useT();
  const total = w + d + b;
  if (total === 0) return null;
  const pct = (n: number) => Math.round((100 * n) / total);
  const [pw, pd] = [pct(w), pct(d)];
  const pb = Math.max(0, 100 - pw - pd);
  return (
    <span
      className="wdb"
      role="img"
      aria-label={t("wdb.label", { w: pw, d: pd, b: pb })}
      title={t("wdb.label", { w: pw, d: pd, b: pb })}
    >
      {[["w", pw], ["d", pd], ["b", pb]].map(([k, v]) => (
        <span key={k} className={`wdb-${k}`} style={{ flexGrow: Number(v) }}>
          {Number(v) >= 14 ? v : ""}
        </span>
      ))}
    </span>
  );
}

function Tag({
  source,
  weight,
  wdb,
  onClick,
  active,
}: {
  source: Source;
  weight?: number;
  wdb?: Wdb;
  onClick?: () => void;
  active?: boolean;
}) {
  const t = useT();
  const body = (
    <>
      <span className="tag-src">{t(`source.${source}.short`)}</span>
      <span>
        {weight === undefined
          ? "—"
          : weight === 0
            ? t("weights.unplayed")
            : formatPct(weight)}
      </span>
      {weight !== undefined && weight > 0 && (
        <span className="tag-extra">
          {isRare(weight)
            ? t("weights.rarer", { n: (100 / RARE_PCT).toLocaleString(t.lang) })
            : t("weights.oneIn", { n: Math.max(1, Math.round(100 / weight)) })}
        </span>
      )}
      {wdb && <WdbBar w={wdb.w} d={wdb.d} b={wdb.b} />}
    </>
  );
  return onClick ? (
    <button
      className={`tag ${active ? "active" : ""}`}
      aria-expanded={!!active}
      title={t("weights.showDetail")}
      onClick={onClick}
    >
      {body}
    </button>
  ) : (
    <span className="tag">{body}</span>
  );
}

// Encounter probability and results at the end of the line, per source.
export function WeightTags({
  line,
  onClick,
  active,
}: {
  line: Line;
  onClick?: (source: Source) => void;
  active?: Source | null;
}) {
  const t = useT();
  if (line.weight === undefined && line.weightLichess === undefined) return null;
  if (!hasReply(line)) return <span className="muted small">{t("weights.noReply")}</span>;
  const tag = (source: Source, weight?: number, wdb?: Wdb) => (
    <Tag
      source={source}
      weight={weight}
      wdb={wdb}
      active={active === source}
      onClick={onClick && (() => onClick(source))}
    />
  );
  return (
    <span className="tags">
      {tag("gm", line.weight, line.gmWdb)}
      {tag("lichess", line.weightLichess, line.lichessWdb)}
    </span>
  );
}

// Stockfish score, or a link to have Lichess analyse the position.
export function EvalTag({
  cp,
  mate,
  depth,
  notCached,
  sans,
  orientation,
}: {
  cp?: number;
  mate?: number;
  depth?: number;
  notCached?: boolean;
  sans: string;
  orientation: Orientation;
}) {
  const t = useT();
  if (cp !== undefined || mate !== undefined)
    return (
      <span className="tag" title={t("eval.tooltip", { depth: depth ?? "?" })}>
        <span className="tag-src">SF</span>
        <span>{formatScore({ cp, mate })}</span>
      </span>
    );
  if (!notCached) return null;
  return (
    <a
      className="tag"
      href={lichessAnalysisUrl(sans, orientation)}
      target="_blank"
      rel="noopener noreferrer"
      title={t("eval.missingHelp")}
    >
      <span className="tag-src">SF</span>
      <span>{t("eval.missing")}</span>
    </a>
  );
}
