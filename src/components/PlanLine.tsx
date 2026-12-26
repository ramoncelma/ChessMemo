import { useT } from "../i18n";
import { doneToday, planOn, todayItems } from "../plan";
import { go } from "../route";
import { useSettings } from "../settings";
import type { Study } from "../types";

const MANY = 60;

// How today's packet is going, or the offer to have one when a lot is due.
export function PlanLine({ studies }: { studies: Study[] }) {
  const t = useT();
  useSettings();
  const left = todayItems(studies).length;
  if (!planOn() && left < MANY) return null;
  const done = doneToday(studies);
  return (
    <p className="plan-line small">
      {planOn() && <span>{t("plan.progress", { done, total: done + left })} </span>}
      <button className="link small inline" onClick={() => go("settings", "practice")}>
        {planOn() ? t("plan.change") : `${t("plan.offer")} →`}
      </button>
    </p>
  );
}
