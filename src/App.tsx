import { lazy, Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Icon, type IconName } from "./components/Icon";
import { SyncBanner, UpdateBanner } from "./components/Banners";
import { Toasts } from "./components/ui";
import { I18nContext, loadT, useT, type Key, type TFn } from "./i18n";
import { Dashboard } from "./pages/Dashboard";
import { Practice } from "./pages/Practice";
import { useSettings } from "./settings";
import { getProfile, startAutoSync, syncOnStart } from "./sync";
import { useStudies, type LineItem, type PositionItem } from "./useStudies";
import { TABS, useTab, type Tab } from "./useTab";

const ReadList = lazy(() => import("./pages/ReadList"));
const ReadView = lazy(() => import("./pages/ReadView"));
const Repertoire = lazy(() => import("./pages/Repertoire"));
const LineDrill = lazy(() => import("./pages/LineDrill"));
const PositionDrill = lazy(() => import("./pages/PositionDrill"));
const RealGames = lazy(() => import("./pages/RealGames"));
const Explorer = lazy(() => import("./pages/Explorer"));
const Games = lazy(() => import("./pages/Games"));
const Settings = lazy(() => import("./pages/settings/Settings"));

type Drill =
  | { kind: "line"; items: LineItem[] }
  | { kind: "position"; positions: PositionItem[] };

// Once per page load, outside React so StrictMode can't run it twice.
const startup = syncOnStart().finally(startAutoSync);

// Loads what every screen depends on — the language and the cloud copy — before
// the app reads its data.
export default function App() {
  const { lang, theme } = useSettings();
  const [t, setT] = useState<TFn | null>(null);
  const [synced, setSynced] = useState(() => !getProfile());

  useEffect(() => {
    let alive = true;
    void loadT(lang).then((next) => alive && setT(() => next));
    document.documentElement.lang = lang;
    return () => {
      alive = false;
    };
  }, [lang]);

  useEffect(() => {
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const mode = theme === "auto" ? (dark.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = mode;
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", mode === "dark" ? "#0f141a" : "#f3f5f8");
    };
    apply();
    dark.addEventListener("change", apply);
    return () => dark.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    void startup.then(() => setSynced(true));
  }, []);

  if (!t) return null;
  return (
    <I18nContext.Provider value={t}>
      {synced ? (
        <Shell />
      ) : (
        <div className="page center muted" role="status">
          {t("sync.starting", { name: getProfile()?.name ?? "" })}
        </div>
      )}
      <Toasts />
    </I18nContext.Provider>
  );
}

const NAV: Record<(typeof TABS)[number], { icon: IconName; label: Key }> = {
  dashboard: { icon: "dashboard", label: "nav.dashboard" },
  practice: { icon: "practice", label: "nav.practice" },
  read: { icon: "read", label: "nav.read" },
  explorer: { icon: "explorer", label: "nav.explorer" },
  realgames: { icon: "realgames", label: "nav.realGames" },
  games: { icon: "games", label: "nav.games" },
  repertoire: { icon: "repertoire", label: "nav.repertoire" },
  settings: { icon: "settings", label: "nav.settings" },
};
// On phones only these fit in the bar; the rest sit behind "More".
const MAIN: readonly Tab[] = ["dashboard", "practice", "read", "explorer"];

function Shell() {
  const [tab, go] = useTab();
  const { studies, actions } = useStudies();
  const settings = useSettings();
  const [reading, setReading] = useState<{ id: string; lineId?: string } | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [explorerStart, setExplorerStart] = useState<{
    studyId: string;
    sans: string[];
  } | null>(null);

  // Leaving the drill screen by any route (including "back") ends the session.
  useEffect(() => {
    if (tab !== "drill") setDrill(null);
    document.querySelector("main")?.scrollTo(0, 0);
  }, [tab]);

  if (!studies) return null;

  const startLines = (items: LineItem[]) => {
    if (items.length === 0) return;
    setDrill({ kind: "line", items });
    go("drill");
  };
  const startPositions = (positions: PositionItem[]) => {
    if (positions.length === 0) return;
    setDrill({ kind: "position", positions });
    go("drill");
  };
  const openRead = (id: string, lineId?: string) => {
    setReading({ id, lineId });
    go("read");
  };
  const openExplorer = (studyId: string, sans: string[]) => {
    setExplorerStart({ studyId, sans });
    go("explorer");
  };
  const open = (next: Tab) => {
    if (next === "read") setReading(null);
    if (next === "explorer") setExplorerStart(null);
    go(next);
  };

  const readingStudy = studies.find((s) => s.id === reading?.id);
  const toImport = () => go("repertoire");
  const inDrill = tab === "drill" && drill !== null;
  const shown: Tab = tab === "drill" && !drill ? "dashboard" : tab;

  const screen = () => {
    if (inDrill)
      return drill.kind === "line" ? (
        <LineDrill
          items={drill.items}
          studies={studies}
          updateLine={actions.updateLine}
          onOpenRead={openRead}
          onDone={() => go("dashboard")}
        />
      ) : (
        <PositionDrill
          positions={drill.positions}
          studies={studies}
          updateLine={actions.updateLine}
          onDone={() => go("dashboard")}
        />
      );
    switch (shown) {
      case "practice":
        return (
          <Practice
            studies={studies}
            actions={actions}
            onStartLines={startLines}
            onStartPositions={startPositions}
            onImport={toImport}
          />
        );
      case "read":
        return readingStudy ? (
          <ReadView
            key={readingStudy.id}
            study={readingStudy}
            initialLineId={reading?.lineId}
            actions={actions}
            onBack={() => setReading(null)}
            onPractice={startLines}
            onExplore={openExplorer}
          />
        ) : (
          <ReadList
            studies={studies}
            onRead={(id) => openRead(id)}
            onImport={toImport}
            onExplore={openExplorer}
          />
        );
      case "explorer":
        return (
          <Explorer
            key={explorerStart ? explorerStart.studyId + explorerStart.sans.join() : ""}
            studies={studies}
            start={explorerStart}
          />
        );
      case "realgames":
        return <RealGames studies={studies} onSettings={() => go("settings")} />;
      case "games":
        return <Games studies={studies} onImport={toImport} />;
      case "repertoire":
        return (
          <Repertoire studies={studies} actions={actions} onDone={() => go("practice")} />
        );
      case "settings":
        return <Settings actions={actions} />;
      default:
        return (
          <Dashboard
            studies={studies}
            onOpen={open}
            onStartLines={startLines}
            vacation={settings.vacationStartedAt !== null}
          />
        );
    }
  };

  return (
    <div className="app">
      <main>
        <UpdateBanner />
        <SyncBanner onOpenSettings={() => go("settings")} />
        <ErrorBoundary key={shown + String(inDrill)}>
          <Suspense fallback={<div className="page center muted">…</div>}>
            {screen()}
          </Suspense>
        </ErrorBoundary>
      </main>
      {!inDrill && <Nav tab={shown} onOpen={open} />}
    </div>
  );
}

function Nav({ tab, onOpen }: { tab: Tab; onOpen: (t: Tab) => void }) {
  const t = useT();
  const [more, setMore] = useState(false);
  const item = (id: (typeof TABS)[number]) => (
    <button
      key={id}
      className={`${tab === id ? "active" : ""} ${MAIN.includes(id) ? "" : "secondary"}`}
      aria-current={tab === id ? "page" : undefined}
      onClick={() => {
        setMore(false);
        onOpen(id);
      }}
    >
      <Icon name={NAV[id].icon} />
      <span>{t(NAV[id].label)}</span>
    </button>
  );
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMore(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [more]);

  return (
    <>
      {more && <div className="nav-backdrop" onClick={() => setMore(false)} />}
      <nav className={`tabbar ${more ? "open" : ""}`} aria-label={t("nav.label")}>
        {TABS.map(item)}
        <button
          className={`more-btn ${more || !MAIN.includes(tab) ? "active" : ""}`}
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
        >
          <Icon name="more" />
          <span>{t("nav.more")}</span>
        </button>
      </nav>
    </>
  );
}
