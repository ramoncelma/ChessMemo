import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Icon, type IconName } from "./components/Icon";
import { KeptDataBanner, SyncBanner, UpdateBanner } from "./components/Banners";
import { listPath } from "./components/ChapterLines";
import { SignInWall } from "./components/SignIn";
import { TourCard } from "./components/TourCard";
import { Logo, toast, Toasts } from "./components/ui";
import { inDemo, setDemo } from "./demo";
import { demoStudies } from "./demoStudies";
import { I18nContext, loadT, useT, type Key, type TFn } from "./i18n";
import { finishLichessLogin, type LoginResult } from "./lichessAuth";
import { Dashboard } from "./pages/Dashboard";
import { Practice } from "./pages/Practice";
import { updateReminder } from "./reminder";
import { go, leave, TABS, useRoute, type Tab } from "./route";
import { useSettings } from "./settings";
import { hasStoredStudies, loadReviewLog } from "./storage";
import { openDemo } from "./studyStore";
import { getAccount, startAutoSync, syncOnStart, takeSignInResult } from "./sync";
import { STEPS, useTour } from "./tour";
import { useStudies, type LineItem, type PositionItem } from "./useStudies";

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
const login = finishLichessLogin();
let loginResult: LoginResult | null = null;
let signInResult = takeSignInResult();
const signedIn = signInResult === "ok";
const startup = Promise.all([
  syncOnStart(signedIn)
    .finally(startAutoSync)
    .then(loadReviewLog) // the scheduler learns from it
    .catch(() => {}),
  login?.then((r) => {
    loginResult = r;
  }),
]);

// Loads what every screen depends on — the language, the cloud copy and a new
// Lichess connection — before the app reads its data.
export default function App() {
  const { lang, theme } = useSettings();
  const [t, setT] = useState<TFn | null>(null);
  const [synced, setSynced] = useState(() => !getAccount() && !signedIn && !login);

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
        ?.setAttribute("content", mode === "dark" ? "#15161d" : "#e6edff");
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
          {login ? t("lichess.connecting") : t("syncState.syncing")}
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
  const t = useT();
  const route = useRoute();
  const { tab, path } = route;
  useState(() => setDemo(!getAccount())); // before anything reads the user's data
  const { studies, actions } = useStudies();
  const settings = useSettings();
  const [drill, setDrill] = useState<Drill | null>(null);
  const main = useRef<HTMLElement>(null);
  const scrolls = useRef(new Map<string, number>());

  // Repertoires from when no account was needed; null until known.
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    if (inDemo()) openDemo(demoStudies(t));
  }, [t]);
  useEffect(() => {
    if (inDemo()) void hasStoredStudies().then(setKept);
  }, []);
  const tour = useTour(inDemo() ? kept === false : studies?.length === 0);

  // Leaving the drill screen by any route (including "back") ends the session.
  useEffect(() => {
    if (tab !== "drill") setDrill(null);
  }, [tab]);

  // New screens start at the top; going back returns to where the user was.
  useLayoutEffect(() => {
    const top = route.back ? (scrolls.current.get(window.location.hash) ?? 0) : 0;
    main.current?.scrollTo(0, top);
  }, [route]);

  useEffect(() => {
    if (loginResult) toast(t(`lichess.${loginResult}`));
    loginResult = null;
    if (signInResult && signInResult !== "ok") toast(t(`account.signin.${signInResult}`));
    signInResult = null;
  }, [t]);

  const vacation = settings.vacationStartedAt !== null;
  useEffect(() => {
    if (!studies || inDemo()) return;
    const run = () => void updateReminder(t, studies, vacation);
    run();
    // More lines may have come due while the app was open.
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, [t, studies, vacation]);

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
    const study = studies.find((s) => s.id === id);
    const line = study?.lines.find((l) => l.id === lineId);
    if (line) go("read", id, line.chapterIdx, line.id);
    else if (study) go("read", ...listPath(study));
  };
  const openExplorer = (studyId: string, sans: string[]) =>
    go("explorer", studyId, ...sans);

  const readingStudy = studies.find((s) => s.id === path[0]);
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
          onDone={leave}
        />
      ) : (
        <PositionDrill
          positions={drill.positions}
          studies={studies}
          updateLine={actions.updateLine}
          onDone={leave}
        />
      );
    switch (shown) {
      case "practice":
        return (
          <Practice
            studies={studies}
            path={path}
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
            path={path.slice(1)}
            actions={actions}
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
            key={path.join("/")}
            studies={studies}
            start={path.length ? { studyId: path[0], sans: path.slice(1) } : null}
          />
        );
      case "realgames":
        if (inDemo()) return <SignInWall title="nav.realGames" text="demo.wall.realGames" />;
        return (
          <RealGames
            studies={studies}
            path={path}
            onSettings={() => go("settings", "sync")}
          />
        );
      case "games":
        return <Games studies={studies} path={path} onImport={toImport} />;
      case "repertoire":
        if (inDemo()) return <SignInWall title="nav.repertoire" text="demo.wall.repertoire" />;
        return (
          <Repertoire
            studies={studies}
            path={path}
            actions={actions}
            onDone={() => go("practice")}
          />
        );
      case "settings":
        return <Settings path={path} actions={actions} />;
      default:
        return (
          <Dashboard
            studies={studies}
            onOpen={go}
            onStartLines={startLines}
            vacation={vacation}
          />
        );
    }
  };

  return (
    <div className="app">
      <main
        ref={main}
        inert={tour.step !== null}
        onScroll={(e) =>
          scrolls.current.set(window.location.hash, e.currentTarget.scrollTop)
        }
      >
        <UpdateBanner />
        <SyncBanner onOpenSettings={() => go("settings", "sync")} />
        {kept && <KeptDataBanner />}
        <ErrorBoundary key={shown + String(inDrill)}>
          <Suspense fallback={<div className="page center muted">…</div>}>
            {screen()}
          </Suspense>
        </ErrorBoundary>
      </main>
      {!inDrill && (
        <Nav
          tab={shown}
          onOpen={go}
          onHelp={tour.start}
          toured={tour.step === null ? null : (STEPS[tour.step].points ?? STEPS[tour.step].tab)}
        />
      )}
      {tour.step !== null && <TourCard tour={tour} step={tour.step} />}
    </div>
  );
}

function Nav({
  tab,
  onOpen,
  onHelp,
  toured,
}: {
  tab: Tab;
  onOpen: (t: Tab) => void;
  onHelp: () => void;
  toured: Tab | "help" | null; // what the guide is explaining
}) {
  const t = useT();
  const [more, setMore] = useState(false);
  const item = (id: (typeof TABS)[number]) => (
    <button
      key={id}
      className={`${tab === id ? "active" : ""} ${MAIN.includes(id) ? "" : "secondary"} ${toured === id ? "toured" : ""}`}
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

  const open = toured ? toured === "help" || !MAIN.includes(toured) : more;
  return (
    <>
      {more && <div className="nav-backdrop" onClick={() => setMore(false)} />}
      <nav className={`tabbar ${open ? "open" : ""}`} aria-label={t("nav.label")} inert={toured !== null}>
        <div className="nav-brand" aria-hidden="true">
          <Logo />
          ChessReMind
        </div>
        {TABS.map(item)}
        <button
          className={`secondary ${toured === "help" ? "toured" : ""}`}
          onClick={() => {
            setMore(false);
            onHelp();
          }}
        >
          <Icon name="help" />
          <span>{t("nav.help")}</span>
        </button>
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
