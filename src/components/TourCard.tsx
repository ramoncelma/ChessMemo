import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { inDemo } from "../demo";
import { useT } from "../i18n";
import { STEPS, type Tour } from "../tour";
import { SignInButtons } from "./SignIn";

// Beside the menu's button on a wide screen; over the bar at the bottom on a phone.
function place(card: HTMLElement | null): CSSProperties {
  const button = document.querySelector(".tabbar .toured")?.getBoundingClientRect();
  const bar = document.querySelector(".tabbar")?.getBoundingClientRect();
  if (!button || !bar) return {};
  if (window.matchMedia("(min-width: 860px)").matches)
    return {
      left: bar.right + 12,
      top: Math.max(12, Math.min(button.top, window.innerHeight - (card?.offsetHeight ?? 0) - 12)),
    };
  return { bottom: window.innerHeight - bar.top + 12 };
}

export function TourCard({ tour, step }: { tour: Tour; step: number }) {
  const t = useT();
  const { title, text } = STEPS[step];
  const last = step === STEPS.length - 1;
  const [style, setStyle] = useState<CSSProperties>({});
  const next = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const move = () => setStyle(place(card.current));
    move();
    next.current?.focus({ preventScroll: true });
    window.addEventListener("resize", move);
    return () => window.removeEventListener("resize", move);
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && tour.close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <section
      ref={card}
      className="tour-card"
      style={style}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      aria-describedby="tour-text"
    >
      <h2 id="tour-title">{t(title)}</h2>
      <p id="tour-text">{t(text)}</p>
      {last && inDemo() && (
        <>
          <p>{t("tour.endDemo")}</p>
          <SignInButtons />
        </>
      )}
      <div className="tour-dots" aria-hidden="true">
        {STEPS.map((_, i) => (
          <i key={i} className={i === step ? "on" : ""} />
        ))}
      </div>
      <div className="row">
        {last ? (
          <span />
        ) : (
          <button className="link small" onClick={tour.close}>
            {t("tour.skip")}
          </button>
        )}
        <span className="tour-steps">
          {step > 0 && (
            <button className="small" onClick={() => tour.show(step - 1)}>
              {t("common.back")}
            </button>
          )}
          <button
            ref={next}
            className="primary small"
            onClick={() => (last ? tour.close() : tour.show(step + 1))}
          >
            {t(last ? "tour.finish" : step === 0 ? "tour.start" : "common.next")}
          </button>
        </span>
      </div>
    </section>
  );
}
