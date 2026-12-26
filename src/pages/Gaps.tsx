import { useEffect, useMemo, useState } from "react";
import { formatScore, lossFor, numberedMoves, type Score } from "../chessUtil";
import { BackButton, JobsLine, Segmented } from "../components/ui";
import { formatPct } from "../coverage";
import { lookupPair } from "../engineCache";
import { useT } from "../i18n";
import { gapsOf, wayBack, type Gap } from "../reach";
import { go, leave } from "../route";
import { updateSettings, useSettings } from "../settings";
import type { Study } from "../types";
import { useJobs } from "../useStudies";
import { ensureCacheLoaded, opponentOf } from "../weights";

const FIRST = 10;
const MISTAKE = 150; // centipawns the opponent loses

// What a repertoire doesn't answer. Many are missing on purpose: the author left out a clear
// mistake, or it goes back to a line by another order. Each row says so when it's known.
export default function Gaps({ study }: { study: Study }) {
  const t = useT();
  useJobs();
  const { weightRankingSource: source } = useSettings();
  const [loaded, setLoaded] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let on = true;
    void ensureCacheLoaded(source).then(() => on && setLoaded(source));
    return () => {
      on = false;
    };
  }, [source]);

  const gaps = useMemo(
    () => (loaded === source ? gapsOf(study, source) : null),
    [study, source, loaded],
  );
  const shown = useMemo(
    () =>
      (gaps ?? [])
        .slice(0, all ? undefined : FIRST)
        .map((gap) => ({ gap, back: wayBack(study, gap) })),
    [gaps, all, study],
  );
  const scores = useScores(study, shown.map((s) => s.gap));

  return (
    <div className="page">
      <BackButton onClick={leave} />
      <h2>{t("improve.title")}</h2>
      <p className="muted">{study.name}</p>
      <p className="muted small">{t("improve.help")}</p>
      <Segmented
        compact
        label={t("improve.source")}
        value={source}
        options={[
          { value: "gm", label: t("source.gm.short") },
          { value: "lichess", label: t("source.lichess.short") },
        ]}
        onChange={(weightRankingSource) => updateSettings({ weightRankingSource })}
      />
      <JobsLine study={study} />
      {gaps?.length === 0 && <p className="muted small">{t("improve.none")}</p>}
      <ul className="pick-list gap-list">
        {shown.map(({ gap, back }) => {
          const score = scores.get(gap.fen);
          return (
            <li key={gap.fen}>
              <button onClick={() => go("explorer", study.id, ...gap.path, gap.san)}>
                <span>
                  <span className="mono">{numberedMoves(gap.path)} </span>
                  <strong className="mono">
                    {gap.path.length % 2 === 0 && `${gap.path.length / 2 + 1}. `}
                    {gap.san}
                  </strong>
                </span>
                <span className="muted small">
                  {t("improve.row", { share: formatPct(gap.share), reach: formatPct(gap.games) })}
                  {score && ` · SF ${formatScore(score.now)}`}
                </span>
                {back ? (
                  <span className="small">{t("improve.back", { move: back })}</span>
                ) : (
                  score && score.loss >= MISTAKE && (
                    <span className="small">{t("improve.mistake")}</span>
                  )
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {gaps && gaps.length > shown.length && (
        <button className="link small" onClick={() => setAll(true)}>
          {t("common.showAll", { n: gaps.length })}
        </button>
      )}
    </div>
  );
}

// Stockfish's score after each reply and what the opponent loses with it, as they arrive.
function useScores(study: Study, gaps: Gap[]) {
  const [scores, setScores] = useState(new Map<string, { now: Score; loss: number }>());
  const list = gaps.map((g) => g.fen).join("|");
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      for (const { fen, before } of gaps) {
        if (stop.signal.aborted) return;
        if (scores.has(fen)) continue;
        const pair = await lookupPair(before, fen, { signal: stop.signal });
        const loss = pair && lossFor(opponentOf(study), ...pair);
        if (pair && loss !== null && !stop.signal.aborted)
          setScores((s) => new Map(s).set(fen, { now: pair[1], loss: loss! }));
      }
    })();
    return () => stop.abort();
  }, [list]);
  return scores;
}
