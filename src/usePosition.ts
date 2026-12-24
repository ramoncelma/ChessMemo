import { useEffect, useState } from "react";
import { lookupEval, type CachedEval } from "./engineCache";
import { getLichessToken, useSettings } from "./settings";
import {
  ExplorerAuthError,
  fetchExplorer,
  type ExplorerData,
  type Source,
} from "./weights";

export type Loadable<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "auth" } // Lichess token missing or rejected
  | { status: "error" }; // offline / rate limited

export interface PositionData {
  gm: Loadable<ExplorerData>;
  lichess: Loadable<ExplorerData>;
  score: Loadable<CachedEval>;
}

const LOADING: PositionData = {
  gm: { status: "loading" },
  lichess: { status: "loading" },
  score: { status: "loading" },
};

// Everything known about the position on the board. Waits a moment before
// asking and drops requests for positions the user has already left.
export function usePosition(fen: string): PositionData {
  const [state, setState] = useState<{ fen: string; data: PositionData }>({
    fen: "",
    data: LOADING,
  });
  const s = useSettings();

  useEffect(() => {
    const abort = new AbortController();
    const opts = { priority: "interactive" as const, signal: abort.signal };
    const put = (patch: Partial<PositionData>) => {
      if (abort.signal.aborted) return;
      setState((prev) => ({
        fen,
        data: { ...(prev.fen === fen ? prev.data : LOADING), ...patch },
      }));
    };
    const explorer = (source: Source) =>
      fetchExplorer(source, fen, opts).then(
        (d) => put({ [source]: d ? { status: "ready", data: d } : { status: "error" } }),
        (err) =>
          put({
            [source]: { status: err instanceof ExplorerAuthError ? "auth" : "error" },
          }),
      );
    setState({ fen, data: LOADING });
    const timer = setTimeout(() => {
      void explorer("gm");
      void explorer("lichess");
      void lookupEval(fen, opts).then((e) =>
        put({ score: e ? { status: "ready", data: e } : { status: "error" } }),
      );
    }, 180);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [
    fen,
    s.mastersSinceYear,
    s.mastersUntilYear,
    s.lichessSpeeds,
    s.lichessRatings,
    s.lichessSinceYear,
    s.lichessUntilYear,
  ]);

  return state.fen === fen ? state.data : LOADING;
}

export const hasToken = () => getLichessToken() !== "";
