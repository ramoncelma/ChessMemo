import { useEffect, useState } from "react";
import { downloadFile } from "../../backup";
import { Toggle } from "../../components/ui";
import { useT } from "../../i18n";
import {
  calendarFile,
  googleCalendarUrl,
  reminderStatus,
  setReminder,
  type ReminderStatus,
} from "../../reminder";

export function Reminders() {
  const t = useT();
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [time, setTime] = useState("19:00");
  useEffect(() => {
    void reminderStatus().then(setStatus);
  }, []);

  const event = {
    title: t("reminder.event"),
    url: window.location.origin + window.location.pathname,
    time: time || "19:00",
  };
  const problem = status === "install" || status === "denied" || status === "unsupported";

  return (
    <section className="stack">
      <h3 className="section-label">{t("reminder.title")}</h3>
      {status !== null && status !== "unsupported" && (
        <Toggle
          title={t("reminder.notify")}
          help={t("reminder.notifyHelp")}
          checked={status === "on"}
          onChange={(on) => void setReminder(on).then(setStatus)}
        />
      )}
      {problem && (
        <p className="muted small" role="status">
          {t(`reminder.${status}`)}
        </p>
      )}
      <div className="delay-row">
        <div>
          <div className="toggle-title">{t("reminder.calendar")}</div>
          <div className="muted small">{t("reminder.calendarHelp")}</div>
        </div>
        <div className="row wrap">
          <input
            className="text-input time-input"
            type="time"
            aria-label={t("reminder.time")}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
          <a
            className="btn small"
            href={googleCalendarUrl(event)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Google Calendar
          </a>
          <button
            className="small"
            onClick={() => downloadFile("chessremind.ics", calendarFile(event), "text/calendar")}
          >
            {t("reminder.otherCalendar")}
          </button>
        </div>
      </div>
    </section>
  );
}
