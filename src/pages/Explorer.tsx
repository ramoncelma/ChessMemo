import { useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import { normSan, numberedMoves, positionKey, formatScore, type Side } from "../chessUtil";
import { Board } from "../components/Board";
import { Icon } from "../components/Icon";
import { ExplorerRow } from "../components/PositionInfo";
import { Segmented } from "../components/ui";
import { EvalTag, WdbBar } from "../components/WeightTags";
import { formatPct } from "../coverage";
import { lookupEval, type CachedEval } from "../engineCache";
import { useT } from "../i18n";
import { lichessAnalysisUrl } from "../lichess";
import { useSettings } from "../settings";
import type { Orientation, Study } from "../types";
import { usePosition } from "../usePosition";
import {
  ensureCacheLoaded,
  opponentOf,
  peekExplorer,
  type ExplorerData,
  type MoveWdb,
  type Source,
} from "../weights";

const START_FEN = new Chess().fen();
const MAX_ROWS = 10;

interface Step {
  san: string;
  fen: string; // after the move
}

function replay(sans: string[]): Step[] {
  const chess = new Chess();
  const out: Step[] = [];
  for (const san of sans) {
    try {
      out.push({ san: chess.move(san).san, fen: chess.fen() });
    } catch {
      break;
    }
  }
  return out;
}

export default function Explorer({
  studies,
  start,
}: {
  studies: Study[];
  start: { studyId: string; sans: string[] } | null;
}) {
  const t = useT();
  const [studyId, setStudyId] = useState(start?.studyId ?? studies[0]?.id ?? "");
  const [path, setPath] = useState(() => replay(start?.sans ?? []));
  const [flipped, setFlipped] = useState(false);

  const study = studies.find((s) => s.id === studyId);
  const own: Orientation = study?.orientation ?? "white";
  const orientation: Orientation = flipped ? (own === "white" ? "black" : "white") : own;
  const fen = path.at(-1)?.fen ?? START_FEN;
  const sans = path.map((p) => p.san);

  function play(move: string | { from: string; to: string }): boolean {
    const chess = new Chess(fen);
    try {
      const m = chess.move(typeof move === "string" ? move : { ...move, promotion: "q" });
      setPath([...path, { san: m.san, fen: chess.fen() }]);
      return true;
    } catch {
      return false;
    }
  }

  // Lines of the repertoire through this position, whatever the move order.
  const through = useMemo(() => {
    const key = positionKey(fen);
    return (study?.lines ?? []).flatMap((line) => {
      const at =
        path.length === 0
          ? 0
          : line.moves.findIndex((m) => positionKey(m.fenAfter) === key) + 1;
      const rest = line.moves.slice(at).map((m) => m.san);
      return (path.length === 0 || at > 0) && rest.length > 0 ? [{ line, rest }] : [];
    });
  }, [study, fen, path.length]);

  const variations = useMemo(() => {
    const m = new Map<string, number>();
    for (const { rest } of through)
      m.set(normSan(rest[0]), (m.get(normSan(rest[0])) ?? 0) + 1);
    return m;
  }, [through]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "ArrowLeft") setPath((p) => p.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="page wide-page">
      <div className="row wrap">
        <select
          className="select grow"
          aria-label={t("common.repertoire")}
          value={studyId}
          onChange={(e) => setStudyId(e.target.value)}
        >
          <option value="">{t("explorer.noRepertoire")}</option>
          {studies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({t(`side.${s.orientation}`)})
            </option>
          ))}
        </select>
      </div>
      <div className="explorer-layout">
        <div className="explorer-board">
          <Board
            fen={fen}
            orientation={orientation}
            onMove={(from, to) => play({ from, to })}
          />
          <div className="read-controls">
            <button
              className="nav-btn"
              disabled={!path.length}
              aria-label={t("read.first")}
              title={t("read.first")}
              onClick={() => setPath([])}
            >
              <Icon name="first" />
            </button>
            <button
              className="nav-btn"
              disabled={!path.length}
              aria-label={t("read.prev")}
              title={t("read.prev")}
              onClick={() => setPath(path.slice(0, -1))}
            >
              <Icon name="back" />
            </button>
            <button
              className="nav-btn"
              aria-label={t("explorer.flip")}
              title={t("explorer.flip")}
              onClick={() => setFlipped((f) => !f)}
            >
              <Icon name="flip" />
            </button>
            <a
              className="nav-btn"
              href={lichessAnalysisUrl(sans, orientation)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Lichess <Icon name="external" size={16} />
            </a>
          </div>
          <p className="line-context">{numberedMoves(sans) || t("common.startingPosition")}</p>
        </div>

        <div className="explorer-panel">
          <Moves
            fen={fen}
            sans={sans}
            orientation={orientation}
            variations={variations}
            onPlay={play}
          />
          {study && (
            <Continuations
              study={study}
              through={through}
              onPick={(rest) => setPath(replay([...sans, ...rest]))}
            />
          )}
          {study && (
            <Improve key={study.id} study={study} onJump={(to) => setPath(replay(to))} />
          )}
        </div>
      </div>
    </div>
  );
}

interface Row {
  san: string;
  lines: number; // repertoire lines that play it
  gm?: MoveWdb;
  lichess?: MoveWdb;
  games: number;
}

function Moves({
  fen,
  sans,
  orientation,
  variations,
  onPlay,
}: {
  fen: string;
  sans: string[];
  orientation: Orientation;
  variations: Map<string, number>;
  onPlay: (san: string) => boolean;
}) {
  const t = useT();
  const pos = usePosition(fen);
  const gm = pos.gm.status === "ready" ? pos.gm.data : undefined;
  const lichess = pos.lichess.status === "ready" ? pos.lichess.data : undefined;

  // Our own moves always show; the rest by popularity, ten rows at most.
  const rows = useMemo<Row[]>(() => {
    const wdb = (d: ExplorerData | undefined, san: string): MoveWdb | undefined =>
      d?.movesWdb?.[san];
    const all = new Set([
      ...variations.keys(),
      ...Object.keys(gm?.counts ?? {}),
      ...Object.keys(lichess?.counts ?? {}),
    ]);
    const share = (d: ExplorerData | undefined, san: string) =>
      d?.total ? (d.counts[san] ?? 0) / d.total : 0;
    const sorted = [...all]
      .map((san) => ({
        san,
        lines: variations.get(san) ?? 0,
        gm: wdb(gm, san),
        lichess: wdb(lichess, san),
        // Shares, not raw counts: Lichess has a hundred times more games.
        games: share(gm, san) + share(lichess, san),
      }))
      .sort((a, b) => b.games - a.games);
    const ours = sorted.filter((r) => r.lines > 0);
    const others = sorted.filter((r) => r.lines === 0);
    return [...ours, ...others.slice(0, Math.max(0, MAX_ROWS - ours.length))];
  }, [gm, lichess, variations]);

  const scores = useMoveScores(fen, rows);
  const cell = (w: MoveWdb | undefined, d: ExplorerData | undefined) => {
    const n = w ? w.white + w.draws + w.black : 0;
    if (!w || !n || !d) return <td className="muted">—</td>;
    return (
      <td>
        <span className="move-share">
          <strong>{formatPct((100 * n) / d.total)}</strong>{" "}
          <span className="muted">{n.toLocaleString(t.lang)}</span>
        </span>
        <WdbBar w={w.white} d={w.draws} b={w.black} />
      </td>
    );
  };

  return (
    <section>
      <div className="position-info">
        <ExplorerRow source="gm" data={pos.gm} />
        <ExplorerRow source="lichess" data={pos.lichess} />
        <div className="position-row">
          <span className="tag-src">SF</span>
          {pos.score.status === "ready" ? (
            <EvalTag {...pos.score.data} sans={sans.join(" ")} orientation={orientation} />
          ) : (
            <span className="muted small">{t(`load.${pos.score.status}`)}</span>
          )}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="muted small">{t("explorer.noMoves")}</p>
      ) : (
        <div className="table-scroll">
          <table className="explorer-table">
            <thead>
              <tr>
                <th title={t("explorer.inRepertoire")}>✓</th>
                <th>{t("trace.move")}</th>
                <th title={t("explorer.linesHelp")}>{t("explorer.lines")}</th>
                <th title={t("explorer.scoreHelp")}>SF</th>
                <th>{t("source.gm.short")}</th>
                <th>{t("source.lichess.short")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.san} className={r.lines ? "in-rep" : ""}>
                  <td className="rep-cell">{r.lines ? "✓" : ""}</td>
                  <td>
                    <button className="link move-btn" onClick={() => onPlay(r.san)}>
                      {r.san}
                    </button>
                  </td>
                  <td className="score-cell">{r.lines || ""}</td>
                  <td className="score-cell">{scoreText(scores.get(r.san))}</td>
                  {cell(r.gm, gm)}
                  {cell(r.lichess, lichess)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function scoreText(e: CachedEval | null | undefined): string {
  if (e === undefined) return "…";
  return e && !e.notCached ? formatScore(e) : "—";
}

// Stockfish score after each listed move, filled in as answers arrive.
function useMoveScores(fen: string, rows: Row[]) {
  const [state, setState] = useState({
    fen,
    scores: new Map<string, CachedEval | null>(),
  });
  const list = rows.map((r) => r.san).join(" ");
  useEffect(() => {
    const abort = new AbortController();
    setState((s) => (s.fen === fen ? s : { fen, scores: new Map() }));
    void (async () => {
      for (const san of list.split(" ").filter(Boolean)) {
        if (abort.signal.aborted) return;
        const chess = new Chess(fen);
        try {
          chess.move(san);
        } catch {
          continue;
        }
        const e = await lookupEval(chess.fen(), {
          priority: "interactive",
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        setState((s) => ({ fen, scores: new Map(s.scores).set(san, e) }));
      }
    })();
    return () => abort.abort();
  }, [fen, list]);
  return state.fen === fen ? state.scores : new Map<string, CachedEval | null>();
}

function Continuations({
  study,
  through,
  onPick,
}: {
  study: Study;
  through: { line: Study["lines"][number]; rest: string[] }[];
  onPick: (rest: string[]) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  const shown = all ? through : through.slice(0, 8);
  return (
    <section>
      <h3 className="section-label">{t("explorer.continuations")}</h3>
      {through.length === 0 && <p className="muted small">{t("explorer.outOfBook")}</p>}
      <ul className="pick-list">
        {shown.map(({ line, rest }) => (
          <li key={line.id}>
            <button onClick={() => onPick(rest)}>
              <span className="mono">{rest.join(" ")}</span>
              <span className="muted small">{study.chapters[line.chapterIdx]?.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {through.length > shown.length && (
        <button className="link small" onClick={() => setAll(true)}>
          {t("common.showAll", { n: through.length })}
        </button>
      )}
    </section>
  );
}

interface Gap {
  path: string[];
  san: string;
  share: number; // of the games in that position
  reach: number; // of all games: how often you'd actually meet it
}

const MIN_SHARE = 5; // %

// Popular opponent moves the repertoire has no answer to, most likely first.
function findGaps(study: Study, source: Source): Gap[] {
  const opponent: Side = opponentOf(study);
  const seen = new Map<string, { path: string[]; reach: number; data: ExplorerData }>();
  const answered = new Map<string, Set<string>>();
  for (const line of study.lines) {
    let reach = 1;
    for (const [i, m] of line.moves.entries()) {
      if (m.color !== opponent) continue;
      const key = positionKey(m.fenBefore);
      answered.set(key, (answered.get(key) ?? new Set()).add(normSan(m.san)));
      const data = peekExplorer(source, m.fenBefore);
      if (!data?.total) break;
      if (reach > (seen.get(key)?.reach ?? 0))
        seen.set(key, { path: line.moves.slice(0, i).map((x) => x.san), reach, data });
      reach *= (data.counts[normSan(m.san)] ?? 0) / data.total;
    }
  }
  const gaps: Gap[] = [];
  for (const [key, { path, reach, data }] of seen)
    for (const [san, n] of Object.entries(data.counts)) {
      const share = (100 * n) / data.total;
      if (share >= MIN_SHARE && !answered.get(key)!.has(san))
        gaps.push({ path, san, share, reach: reach * share });
    }
  return gaps.sort((a, b) => b.reach - a.reach).slice(0, 25);
}

function Improve({ study, onJump }: { study: Study; onJump: (sans: string[]) => void }) {
  const t = useT();
  const { weightRankingSource } = useSettings();
  const [source, setSource] = useState<Source>(weightRankingSource);
  const [gaps, setGaps] = useState<Gap[] | null>(null);

  return (
    <section>
      <h3 className="section-label">{t("improve.title")}</h3>
      <p className="muted small">{t("improve.help", { pct: MIN_SHARE })}</p>
      <div className="row wrap">
        <Segmented
          compact
          label={t("improve.source")}
          value={source}
          options={[
            { value: "gm", label: t("source.gm.short") },
            { value: "lichess", label: t("source.lichess.short") },
          ]}
          onChange={(s) => {
            setSource(s);
            setGaps(null);
          }}
        />
        <button
          className="primary"
          onClick={() => void ensureCacheLoaded(source).then(() => setGaps(findGaps(study, source)))}
        >
          {t("improve.action")}
        </button>
      </div>
      {gaps?.length === 0 && <p className="muted small">{t("improve.none")}</p>}
      {gaps && gaps.length > 0 && (
        <ul className="pick-list">
          {gaps.map((g, i) => (
            <li key={i}>
              <button onClick={() => onJump([...g.path, g.san])}>
                <span>
                  <span className="mono">{numberedMoves(g.path)} </span>
                  <strong className="mono">{g.san}</strong>
                </span>
                <span className="muted small">
                  {t("improve.row", { share: formatPct(g.share), reach: formatPct(g.reach) })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
