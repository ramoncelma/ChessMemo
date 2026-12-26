import { useEffect, useMemo, useState } from "react";
import { HeroArt } from "../components/HeroArt";
import { Icon, type IconName } from "../components/Icon";
import { LevelBadge, LevelDot, LevelStrip, LineText, Logo } from "../components/ui";
import { PlanLine } from "../components/PlanLine";
import { levelInterval, levelName, useT, type Key } from "../i18n";
import { moreItems, planDays, planOn, todayItems } from "../plan";
import { accuracy, currentStreak, forecast, linesDueOnDay, retention } from "../stats";
import { loadReviewLog, type ReviewEntry } from "../storage";
import type { Study } from "../types";
import { lineItems, type LineItem } from "../useStudies";
import type { Tab } from "../route";
import { GoogleButton, PrivacyLink } from "../components/SignIn";
import { getAccount } from "../sync";

interface Props {
  studies: Study[];
  vacation: boolean;
  onOpen: (tab: Tab) => void;
  onStartLines: (items: LineItem[]) => void;
}

export function Dashboard({ studies, vacation, onOpen, onStartLines }: Props) {
  const t = useT();
  const [log, setLog] = useState<ReviewEntry[]>([]);
  const [scope, setScope] = useState("all");
  const [selDay, setSelDay] = useState<number | null>(null);

  useEffect(() => {
    void loadReviewLog().then(setLog);
  }, []);

  const inScope = scope === "all" ? studies : studies.filter((s) => s.id === scope);
  const lines = inScope.flatMap((s) => s.lines);
  const here = new Set(inScope.map((s) => s.id));
  const today = todayItems(studies).filter((it) => here.has(it.studyId));
  const more = today.length === 0 ? moreItems(inScope.flatMap((s) => lineItems(s))) : [];
  const due = today.length;
  // With a packet a day, the calendar is that of the packets.
  const plan = useMemo(() => (planOn() ? planDays(studies, 14) : null), [studies]);
  const planned = (day: number) => (plan?.[day] ?? []).filter((it) => here.has(it.studyId));
  const calendar = forecast(inScope).map((d, i) => (plan ? { ...d, count: planned(i).length } : d));
  const acc = accuracy(lines);
  const r = retention(lines);
  const weekday = new Intl.DateTimeFormat(t.lang, { weekday: "short" });
  const picked: LineItem[] =
    selDay === null ? [] : plan ? planned(selDay) : linesDueOnDay(inScope, selDay);

  const card = (tab: Tab, icon: IconName, title: Key, sub: Key) => (
    <button className={`box-card tint-${tab}`} onClick={() => onOpen(tab)}>
      <span className="chip">
        <Icon name={icon} size={24} />
      </span>
      <span className="box-title">{t(title)}</span>
      <span className="box-sub">{t(sub)}</span>
    </button>
  );

  const stat = (value: string, label: Key, icon: IconName) => (
    <div className={`tint-${icon}`}>
      <dt>{t(label)}</dt>
      <dd>
        <span className="chip">
          <Icon name={icon} size={20} />
        </span>
        {value}
      </dd>
    </div>
  );

  const signIn = !getAccount() && (
    <section className="study-card sign-in-card">
      <p className="muted small">
        {t("account.help")} <PrivacyLink />
      </p>
      <GoogleButton />
    </section>
  );

  return (
    <div className={`page ${studies.length > 0 ? "wide-page" : ""}`}>
      <header className="dash-header">
        <Logo />
        <div>
          <h1 className="brand">ChessReMind</h1>
          <p className="muted small">{t("dash.subtitle")}</p>
        </div>
      </header>

      {vacation && <p className="banner info">{t("dash.vacation")}</p>}

      {studies.length === 0 ? (
        <>
          <section className="study-card welcome">
            <h2>{t("welcome.title")}</h2>
            <ol>
              <li>{t("welcome.step1")}</li>
              <li>{t("welcome.step2")}</li>
              <li>{t("welcome.step3")}</li>
            </ol>
            <button className="primary big" onClick={() => onOpen("repertoire")}>
              {t("welcome.action")}
            </button>
          </section>
          {signIn}
        </>
      ) : (
        <div className="dash-grid">
          <section className="hero">
            <HeroArt />
            <p className="hero-count">
              <strong>{due}</strong> <span>{t("dash.linesToReview", { n: due })}</span>
            </p>
            {studies.length > 1 && (
              <select
                className="select"
                aria-label={t("common.repertoire")}
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="all">{t("common.allRepertoires")}</option>
                {studies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <button
              className="primary big"
              disabled={due + more.length === 0}
              onClick={() => onStartLines(due > 0 ? today : more)}
            >
              {more.length > 0
                ? t("plan.more", { n: more.length })
                : due === 0
                  ? t("practice.allCaught")
                  : t(planOn() ? "plan.today" : "practice.reviewAllDue", { n: due })}
            </button>
            <PlanLine studies={studies} />
          </section>

          <dl className="stats">
            {stat(`${currentStreak(log)}`, "dash.dayStreak", "streak")}
            {stat(acc === null ? "—" : `${acc}%`, "dash.accuracy", "target")}
            {stat(`${r.retainedPct}%`, "dash.retained", "bookmark")}
          </dl>

          <section className="dash-calendar">
            <h3 className="section-label">{t("dash.calendar")}</h3>
            <div className="forecast">
              {calendar.map((d, i) => (
                <button
                  key={i}
                  className={`fc-cell ${d.today ? "today" : ""} ${d.count === 0 ? "empty" : ""} ${selDay === i ? "selected" : ""}`}
                  aria-pressed={selDay === i}
                  onClick={() => setSelDay(selDay === i ? null : i)}
                >
                  <span className="fc-day">
                    {d.today ? t("dash.today") : weekday.format(d.date)}
                  </span>
                  <span className="fc-date">{d.date.getDate()}</span>
                  <span className="fc-count">{d.count}</span>
                </button>
              ))}
            </div>
            {selDay !== null &&
              (picked.length === 0 ? (
                <p className="muted small">{t("dash.nothingThatDay")}</p>
              ) : (
                <div className="day-lines">
                  <button
                    className="primary small"
                    onClick={() =>
                      onStartLines(
                        picked.map((p) => ({ studyId: p.studyId, line: p.line })),
                      )
                    }
                  >
                    {t("practice.linesDue", { n: picked.length })}
                  </button>
                  <ul className="list">
                    {picked.map((p) => (
                      <li key={p.line.id} className="line-row">
                        <span className="line-open">
                          <LineText line={p.line} shared={0} />
                        </span>
                        <LevelBadge level={p.line.sched.level} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </section>

          <section className="dash-levels">
            <h3 className="section-label">{t("dash.levels")}</h3>
            <div className="level-list">
              <LevelStrip lines={lines} />
              {r.levels.map((n, i) => (
                <div key={i} className="level-item">
                  <LevelDot level={i} />
                  <span className="level-name">
                    {levelName(t, i)}
                    {i > 0 && <span className="muted small"> · {levelInterval(t, i)}</span>}
                  </span>
                  <span className="level-count">{n}</span>
                </div>
              ))}
            </div>
          </section>

          {signIn}
        </div>
      )}

      <div className="box-grid">
        {card("read", "read", "box.read", "box.readSub")}
        {card("explorer", "explorer", "nav.explorer", "box.explorerSub")}
        {card("games", "games", "nav.games", "box.gamesSub")}
        {card("repertoire", "repertoire", "box.import", "box.importSub")}
      </div>
    </div>
  );
}
