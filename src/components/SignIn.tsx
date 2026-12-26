import { useEffect, useState } from "react";
import { useT, type Key } from "../i18n";
import { Icon } from "./Icon";

// Apple's button only appears once the server has Apple's keys. Asked once per page load.
let asked: Promise<boolean> | null = null;
let apple = false;
const askApple = () =>
  (asked ??= fetch("/auth/providers")
    .then(async (res) => (apple = ((await res.json()) as { apple?: unknown }).apple === true))
    .catch(() => {
      asked = null; // offline: ask again next time
      return false;
    }));

export function useApple(): boolean {
  const [on, setOn] = useState(apple);
  useEffect(() => {
    let alive = true;
    void askApple().then((yes) => alive && setOn(yes));
    return () => {
      alive = false;
    };
  }, []);
  return on;
}

// Signing in leaves the app for Google or Apple and comes back: see worker/index.ts.
export function SignInButtons() {
  const t = useT();
  const withApple = useApple();
  return (
    <div className="sign-in-buttons">
      <a className="google-btn" href="/auth/google">
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#EA4335" d="M24 9.500c3.500 0 6.600 1.200 9 3.600l6.800-6.800C35.700 2.400 30.200 0 24 0 14.600 0 6.500 5.400 2.600 13.300l7.900 6.100C12.400 13.700 17.700 9.500 24 9.500z" />
          <path fill="#4285F4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.300 5.500-4.800 7.200l7.600 5.900c4.400-4.1 7.300-10.200 7.300-17.600z" />
          <path fill="#FBBC05" d="M10.500 28.600A14.500 14.500 0 0 1 9.700 24c0-1.6.3-3.200.8-4.600l-7.900-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.600 10.700z" />
          <path fill="#34A853" d="M24 48c6.500 0 11.900-2.1 15.900-5.8l-7.6-5.900c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.600-4.2-13.500-10l-7.900 6.1C6.500 42.6 14.6 48 24 48z" />
        </svg>
        <span>{t("account.google")}</span>
      </a>
      {withApple && (
        <a className="google-btn apple-btn" href="/auth/apple">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12.152 6.896c-.948 0-2.415-1.078-3.960-1.040-2.040.027-3.910 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.090 1.013 1.454 2.208 3.090 3.792 3.039 1.520-.065 2.090-.987 3.935-.987 1.831 0 2.350.987 3.960.948 1.637-.026 2.676-1.480 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.220-4.857-.026-3.040 2.480-4.494 2.597-4.559-1.429-2.090-3.623-2.324-4.390-2.376-2-.156-3.675 1.090-4.610 1.090zM15.530 3.830c.843-1.012 1.400-2.427 1.245-3.830-1.207.052-2.662.805-3.532 1.818-.780.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
          </svg>
          <span>{t("account.apple")}</span>
        </a>
      )}
    </div>
  );
}

export function PrivacyLink() {
  const t = useT();
  return (
    <a href="/privacy.html" target="_blank" rel="noopener">
      {t("account.privacy")}
    </a>
  );
}

// In place of a screen that needs an account: what it's for, and how to get in.
export function SignInWall({ title, text }: { title: Key; text: Key }) {
  const t = useT();
  return (
    <div className="page">
      <h2>{t(title)}</h2>
      <section className="study-card sign-in-card">
        <p>{t(text)}</p>
        <p className="wall-why">
          <Icon name="lock" size={18} /> {t("demo.wall")}
        </p>
        <SignInButtons />
        <p className="muted small">
          <PrivacyLink />
        </p>
      </section>
    </div>
  );
}
