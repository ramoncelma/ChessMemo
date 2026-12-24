import { useEffect, useRef, useState } from "react";
import { formatScore } from "../chessUtil";
import { arrowsFromEval, type EvalOutcome } from "../engine";
import { useT } from "../i18n";
import { bestMoves } from "../localEngine";
import { useSettings } from "../settings";
import type { BoardArrow } from "./Board";

type State = EvalOutcome | { status: "idle" } | { status: "loading" };

// Engine lines on demand for one position, plus the arrows to draw for them.
export function useEngine(fen: string) {
  const { engineLines, engineArrows } = useSettings();
  const [state, setState] = useState<{ fen: string; value: State }>({
    fen,
    value: { status: "idle" },
  });
  const value: State = state.fen === fen ? state.value : { status: "idle" };

  const running = useRef<AbortController | null>(null);

  // Drop the previous position's answer as soon as the board moves on.
  useEffect(() => {
    setState({ fen, value: { status: "idle" } });
    return () => running.current?.abort();
  }, [fen]);

  async function analyse() {
    running.current?.abort();
    const { signal } = (running.current = new AbortController());
    const show = (value: State) => {
      if (!signal.aborted) setState({ fen, value });
    };
    show({ status: "loading" });
    show(
      await bestMoves(fen, engineLines, {
        signal,
        depth: 24,
        ms: 5000,
        onUpdate: (result) => show({ status: "ok", result }),
      }),
    );
  }

  const arrows: BoardArrow[] =
    engineArrows && value.status === "ok" ? arrowsFromEval(value.result, fen) : [];
  return { value, analyse, arrows };
}

export function EnginePanel({ value, analyse }: { value: State; analyse: () => void }) {
  const t = useT();
  return (
    <div className="engine-panel">
      <div className="engine-head">
        <span className="muted small">
          {t("engine.title")}
          {value.status === "ok" && value.result.depth !== undefined && (
            <> · {t("engine.depth", { d: value.result.depth })}</>
          )}
          {value.status === "ok" && value.result.local && <> · {t("engine.local")}</>}
        </span>
        <button
          className="link small"
          disabled={value.status === "loading"}
          onClick={analyse}
        >
          {t("engine.analyse")}
        </button>
      </div>
      {value.status === "loading" && (
        <span className="muted small">{t("load.loading")}</span>
      )}
      {value.status === "miss" && (
        <span className="muted small">{t("engine.miss")}</span>
      )}
      {value.status === "error" && (
        <span className="muted small">{t("load.error")}</span>
      )}
      {value.status === "ok" &&
        value.result.lines.map((l, i) => (
          <div className="engine-line" key={i}>
            <span className={`engine-score line-${i}`}>{formatScore(l)}</span>
            <span className="engine-pv">{l.pv.slice(0, 8).join(" ")}</span>
          </div>
        ))}
    </div>
  );
}
