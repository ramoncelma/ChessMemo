import { useT } from "../i18n";

// Signing in leaves the app for Google and comes back: see worker/index.ts.
export function GoogleButton() {
  const t = useT();
  return (
    <a className="google-btn" href="/auth/google">
      <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.500c3.500 0 6.600 1.200 9 3.600l6.800-6.800C35.700 2.400 30.200 0 24 0 14.600 0 6.500 5.400 2.600 13.300l7.900 6.100C12.400 13.700 17.700 9.500 24 9.500z" />
        <path fill="#4285F4" d="M47 24.500c0-1.600-.2-3.100-.4-4.500H24v9h12.900c-.6 3-2.300 5.500-4.800 7.200l7.600 5.900c4.400-4.1 7.300-10.200 7.300-17.600z" />
        <path fill="#FBBC05" d="M10.500 28.600A14.500 14.500 0 0 1 9.700 24c0-1.6.3-3.200.8-4.600l-7.900-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.600 10.700z" />
        <path fill="#34A853" d="M24 48c6.500 0 11.900-2.1 15.900-5.8l-7.6-5.900c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.600-4.2-13.500-10l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
      </svg>
      <span>{t("account.google")}</span>
    </a>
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
