import { useEffect, useState } from "react";
import { chapterChoice, ChapterLines, listPath } from "../components/ChapterLines";
import { EmptyState, LevelBadge, StudyCard, TotalLines } from "../components/ui";
import { WeightTags } from "../components/WeightTags";
import { PlanLine } from "../components/PlanLine";
import { useT } from "../i18n";
import { moreItems, planOn, todayItems } from "../plan";
import { go } from "../route";
import { isDue } from "../srs";
import type { Study } from "../types";
import {
  buildPositions,
  itemsFrom,
  lineItems,
  useJobs,
  type LineItem,
  type PositionItem,
  type StudyActions,
} from "../useStudies";
import {
  ensureCacheLoaded,
  traceLineWeight,
  type Source,
  type WeightTraceStep,
} from "../weights";

interface Props {
  studies: Study[];
  path: string[];
  actions: StudyActions;
  onStartLines: (items: LineItem[]) => void;
  onStartPositions: (positions: PositionItem[]) => void;
  onImport: () => void;
}

export function Practice(props: Props) {
  const { studies, path, onStartLines, onImport } = props;
  const t = useT();
  const open = studies.find((s) => s.id === path[0]);

  if (studies.length === 0)
    return (
      <EmptyState
        title={t("practice.nothing")}
        text={t("practice.nothingSub")}
        action={t("box.import")}
        onAction={onImport}
      />
    );

  if (open) return <ChapterPractice {...props} study={open} />;

  const due = todayItems(studies);
  const more = due.length === 0 ? moreItems(studies.flatMap((s) => lineItems(s))) : [];
  return (
    <div className="page wide-page">
      <h2>{t("practice.title")}</h2>
      <button
        className="primary big"
        disabled={due.length + more.length === 0}
        onClick={() => onStartLines(due.length > 0 ? due : more)}
      >
        {more.length > 0
          ? t("plan.more", { n: more.length })
          : due.length === 0
            ? t("practice.allCaught")
            : t(planOn() ? "plan.today" : "practice.reviewAllDue", { n: due.length })}
      </button>
      <PlanLine studies={studies} />
      <TotalLines studies={studies} />
      <div className="study-grid">
        {studies.map((s) => (
          <StudyCard key={s.id} study={s}>
            <Modes {...props} study={s} items={lineItems(s)} />
            <button className="link" onClick={() => go("practice", ...listPath(s))}>
              {t("practice.chooseLines")} →
            </button>
          </StudyCard>
        ))}
      </div>
    </div>
  );
}

function Modes({
  studies,
  study,
  items,
  onStartLines,
  onStartPositions,
}: Props & { study: Study; items: LineItem[] }) {
  const t = useT();
  const here = new Set(items.map((it) => it.line.id));
  const due = todayItems(studies).filter((it) => here.has(it.line.id));
  const more = due.length === 0 ? moreItems(items) : [];
  return (
    <div className="practice-modes">
      {due.length > 0 ? (
        <button className="primary" onClick={() => onStartLines(due)}>
          {t("practice.linesDue", { n: due.length })}
        </button>
      ) : more.length > 0 ? (
        <button className="primary" onClick={() => onStartLines(more)}>
          {t("plan.more", { n: more.length })}
        </button>
      ) : (
        <button
          className="again"
          disabled={items.length === 0}
          onClick={() => onStartLines(items)}
        >
          {t("practice.againLines")}
        </button>
      )}
      <button
        disabled={items.length === 0}
        onClick={() => onStartPositions(buildPositions(study, items))}
      >
        {t("practice.positions")}
      </button>
    </div>
  );
}

function ChapterPractice(props: Props & { study: Study }) {
  const { study, path, actions, onStartLines } = props;
  const t = useT();
  const choice = chapterChoice("practice", study, path[1]);
  const [trace, setTrace] = useState<{ id: string; source: Source } | null>(null);

  return (
    <ChapterLines
      study={study}
      choice={choice}
      actions={actions}
      toolbar={(idx) => <Modes {...props} items={lineItems(study, idx)} />}
      renderLine={(l, text, shown) => {
        const due = isDue(l.sched);
        const source = trace?.id === l.id ? trace.source : null;
        return (
          <li key={l.id} className={`line-row ${l.paused ? "paused" : ""}`}>
            <span className="line-open">{text}</span>
            <div className="line-status">
              <WeightTags
                line={l}
                active={source}
                onClick={(s) => setTrace(source === s ? null : { id: l.id, source: s })}
              />
              <LevelBadge level={l.sched.level} />
              {l.paused ? (
                <span className="muted small">{t("lines.paused")}</span>
              ) : (
                <button
                  className={due ? "primary small" : "again small"}
                  onClick={() => onStartLines(itemsFrom(study, l, shown))}
                >
                  {due ? t("read.practice") : t("read.practiceAgain")}
                </button>
              )}
            </div>
            {source && <WeightTrace study={study} lineId={l.id} source={source} />}
          </li>
        );
      }}
    />
  );
}

// Where a line's probability comes from, one opponent move per row.
function WeightTrace({
  study,
  lineId,
  source,
}: {
  study: Study;
  lineId: string;
  source: Source;
}) {
  const t = useT();
  useJobs();
  const [steps, setSteps] = useState<WeightTraceStep[] | null>(null);
  useEffect(() => {
    let alive = true;
    void ensureCacheLoaded(source).then(
      () => alive && setSteps(traceLineWeight(study, lineId, source)),
    );
    return () => {
      alive = false;
    };
  }, [study, lineId, source]);

  if (!steps) return null;
  const last = steps.at(-1);
  const pct = (x?: number) => (x === undefined ? "—" : `${(x * 100).toFixed(2)}%`);
  return (
    <div className="weight-trace">
      <strong className="small">{t(`source.${source}`)}</strong>
      <table>
        <thead>
          <tr>
            <th>{t("trace.move")}</th>
            <th>{t("trace.played")}</th>
            <th>{t("trace.of")}</th>
            <th>{t("trace.chance")}</th>
            <th>{t("trace.total")}</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.ply} className={s.status === "ok" || s.status === "rare" ? "" : "trace-broken"}>
              <td>
                {Math.floor(s.ply / 2) + 1}
                {s.ply % 2 ? "…" : "."} {s.san}
              </td>
              <td>{s.count?.toLocaleString(t.lang) ?? "—"}</td>
              <td>{s.total?.toLocaleString(t.lang) ?? "—"}</td>
              <td>{pct(s.conditional)}</td>
              <td>{pct(s.cumulative)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!last && <p className="muted small">{t("trace.none")}</p>}
      {last && last.status !== "ok" && (
        <p className="muted small">{t(`trace.${last.status}`)}</p>
      )}
    </div>
  );
}
