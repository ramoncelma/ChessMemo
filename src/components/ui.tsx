import { useEffect, useId, useState, type ReactNode } from "react";
import { coverage, formatPct } from "../coverage";
import { levelInterval, levelName, useT, type Key } from "../i18n";
import { retention } from "../stats";
import { coverageReady, explorerAuthFailed, getJobStatus } from "../studyJobs";
import type { Line, Study } from "../types";
import { useJobs } from "../useStudies";
import { connectLichess } from "../lichessAuth";
import { useReach } from "../reach";
import type { Source } from "../weights";
import { getLichessToken } from "../settings";
import { Icon } from "./Icon";

export function Logo() {
  const base = import.meta.env.BASE_URL;
  return (
    <>
      <img className="logo logo-light" src={`${base}logo-light.png`} alt="" />
      <img className="logo logo-dark" src={`${base}logo-dark.png`} alt="" />
    </>
  );
}

export function BackButton({ onClick, label }: { onClick: () => void; label?: string }) {
  const t = useT();
  return (
    <button className="link back-btn" onClick={onClick}>
      <Icon name="back" size={18} />
      {label ?? t("common.back")}
    </button>
  );
}

export function EmptyState({
  title,
  text,
  action,
  onAction,
}: {
  title: string;
  text: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="page center">
      <h2>{title}</h2>
      <p className="muted">{text}</p>
      {action && (
        <button className="primary big" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  compact,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  compact?: boolean;
  label?: string;
}) {
  return (
    <div className={`seg ${compact ? "compact" : ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          className={o.value === value ? "active" : ""}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  title,
  help,
  checked,
  onChange,
}: {
  title: string;
  help?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span>
        <span className="toggle-title">{title}</span>
        {help && <span className="muted small">{help}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

// Number box that only reports a value once the user has finished typing
// (blur or Enter), clamped to its range. Empty = null where allowed.
export function NumberField({
  value,
  min,
  max,
  step = 1,
  nullable,
  placeholder,
  label,
  onCommit,
}: {
  value: number | null;
  min: number;
  max: number;
  step?: number;
  nullable?: boolean;
  placeholder?: string;
  label: string;
  onCommit: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  useEffect(() => setDraft(value === null ? "" : String(value)), [value]);

  function commit() {
    const n = Number(draft.replace(",", "."));
    let next: number | null = value;
    if (draft.trim() === "") next = nullable ? null : value;
    else if (Number.isFinite(n)) next = Math.min(max, Math.max(min, n));
    setDraft(next === null ? "" : String(next));
    if (next !== value) onCommit(next);
  }

  return (
    <input
      className="text-input number-input"
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      aria-label={label}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

export function LevelDot({ level }: { level: number }) {
  return <span className={`level-dot lvl-${Math.min(level, 8)}`} />;
}

export function LevelBadge({ level }: { level: number }) {
  const t = useT();
  const every = levelInterval(t, level);
  return (
    <span className="lvl-badge" title={levelName(t, level) + (every && ` · ${every}`)}>
      <LevelDot level={level} />
      {level === 0 ? t("level.new") : `L${level}`}
    </span>
  );
}

// How many lines are at each level, by colour.
export function LevelStrip({ lines }: { lines: Line[] }) {
  const t = useT();
  const r = retention(lines);
  return (
    <span className="level-bar" aria-hidden="true">
      {r.levels.map((n, i) =>
        n > 0 ? (
          <span
            key={i}
            className={`level-seg lvl-${Math.min(i, 8)}`}
            style={{ width: `${(n / r.total) * 100}%` }}
            title={`${levelName(t, i)}: ${n}`}
          />
        ) : null,
      )}
    </span>
  );
}

export function LevelBar({ lines }: { lines: Line[] }) {
  const t = useT();
  const r = retention(lines);
  if (r.total === 0) return null;
  return (
    <div className="levels">
      <LevelStrip lines={lines} />
      <span className="muted small">{t("practice.retainedPct", { n: r.retainedPct })}</span>
    </div>
  );
}

// "Coverage: GM 9.6% (1 in 10) · Lichess 4.4% (1 in 23)"
function Shares({ label, help, of }: { label: Key; help: Key; of: (s: Source) => number | null }) {
  const t = useT();
  const parts = (["gm", "lichess"] as const).flatMap((src) => {
    const pct = of(src);
    return pct ? [{ src, pct }] : [];
  });
  if (parts.length === 0) return null;
  return (
    <p className="muted small" title={t(help)}>
      {t(label)}{" "}
      {parts.map(({ src, pct }, i) => (
        <span key={src}>
          {i > 0 && " · "}
          {t(`source.${src}.short`)} <strong>{formatPct(pct)}</strong> (
          {t("weights.oneIn", { n: Math.max(1, Math.round(100 / pct)) })})
        </span>
      ))}
    </p>
  );
}

export function CoverageLine({ study, chapterIdx }: { study: Study; chapterIdx?: number }) {
  useJobs();
  if (!coverageReady(study)) return null;
  const lines =
    chapterIdx === undefined
      ? study.lines
      : study.lines.filter((l) => l.chapterIdx === chapterIdx);
  return (
    <Shares
      label="coverage.label"
      help="coverage.help"
      of={(src) => coverage(lines, study.orientation, src)}
    />
  );
}

export function ReachLine({ study, chapterIdx }: { study: Study; chapterIdx: number }) {
  const all = useReach(study);
  return (
    <Shares label="reach.label" help="chapters.likelyHelp" of={(s) => all[chapterIdx]?.[s] ?? null} />
  );
}

export function ConnectLichess({ className }: { className: string }) {
  const t = useT();
  return (
    <button
      className={className}
      onClick={() => {
        if (navigator.onLine) void connectLichess();
        else toast(t("lichess.offline"));
      }}
    >
      {t("lichess.connect")}
    </button>
  );
}

// Progress of the background jobs for a study, or why weights are missing.
export function JobsLine({ study }: { study: Study }) {
  const t = useT();
  useJobs();
  const weights = getJobStatus("weights", study.id);
  const evals = getJobStatus("evals", study.id);
  const row = (key: Key, s: { done: number; total: number }) => (
    <div className="job">
      <span className="muted small">{t(key, { done: s.done, total: s.total || "…" })}</span>
      <progress max={s.total || 1} value={s.done} />
    </div>
  );
  if (weights) return row("jobs.weights", weights);
  if (explorerAuthFailed())
    return (
      <p className="small warn-text">
        {t("jobs.tokenRejected")} <ConnectLichess className="link small inline" />
      </p>
    );
  if (!getLichessToken() && study.lines.every((l) => l.weight === undefined))
    return (
      <p className="muted small">
        {t("jobs.noToken")} <ConnectLichess className="link small inline" />
      </p>
    );
  return evals ? row("jobs.evals", evals) : null;
}

// A line's moves: the part it shares with its neighbours is dimmed.
export function LineText({ line, shared }: { line: Line; shared: number }) {
  const sans = line.moves.map((m) => m.san);
  const cut = Math.min(shared, sans.length);
  return (
    <>
      {cut > 0 && <span className="line-shared">{sans.slice(0, cut).join(" ")} </span>}
      <span className="line-unique">{sans.slice(cut).join(" ")}</span>
    </>
  );
}

// Card that heads each repertoire in Practice and Read.
export function StudyCard({ study, children }: { study: Study; children: ReactNode }) {
  const t = useT();
  return (
    <section className="study-card">
      <div className="study-head">
        <span className={`side-chip ${study.orientation}`}>
          <Icon name="pawn" size={30} />
        </span>
        <div className="grow">
          <h3 className="list-title">{study.name}</h3>
          <p className="muted small">
            {t("practice.linesCount", {
              n: study.lines.length,
              side: t(`side.${study.orientation}`),
            })}
          </p>
        </div>
      </div>
      <LevelBar lines={study.lines} />
      <CoverageLine study={study} />
      <JobsLine study={study} />
      {children}
    </section>
  );
}

// --- Toasts -------------------------------------------------------------------------

type Toast = { id: number; text: string };
let toasts: Toast[] = [];
let push: ((t: Toast[]) => void) | null = null;
let nextId = 0;

export function toast(text: string): void {
  const item = { id: ++nextId, text };
  toasts = [...toasts, item].slice(-3);
  push?.(toasts);
  setTimeout(() => {
    toasts = toasts.filter((x) => x !== item);
    push?.(toasts);
  }, 4500);
}

export function Toasts() {
  const [items, setItems] = useState(toasts);
  useEffect(() => {
    push = setItems;
    setItems(toasts); // any shown since this was drawn
    return () => {
      push = null;
    };
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((x) => (
        <div key={x.id} className="toast">
          {x.text}
        </div>
      ))}
    </div>
  );
}
