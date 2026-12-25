import { Component, type ReactNode } from "react";
import { downloadJson, exportAll } from "../backup";
import { useT } from "../i18n";

// Last resort when rendering fails: explain, and let the user take their data
// out, instead of leaving a blank page.
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    return this.state.error ? <Crash error={this.state.error} /> : this.props.children;
  }
}

function Crash({ error }: { error: Error }) {
  const t = useT();
  return (
    <div className="page center crash">
      <h2>{t("crash.title")}</h2>
      <p className="muted">{t("crash.text")}</p>
      <pre className="crash-detail">{error.message}</pre>
      <button className="primary" onClick={() => window.location.reload()}>
        {t("crash.reload")}
      </button>
      <button
        onClick={async () => downloadJson("chessremind-rescue.json", await exportAll())}
      >
        {t("data.export")}
      </button>
    </div>
  );
}
