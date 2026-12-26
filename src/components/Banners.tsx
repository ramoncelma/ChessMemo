import { useState, useSyncExternalStore } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { useT, type Key } from "../i18n";
import { downloadBackup } from "../backup";
import { dataReplaced } from "../storage";
import {
  clearDevice,
  getSyncState,
  mergeWithCloud,
  pullFromCloud,
  pushToCloud,
  subscribeSync,
  SyncError,
  type SyncErrorCode,
} from "../sync";
import { SignInButtons } from "./SignIn";
import { toast } from "./ui";

export const useSyncState = () => useSyncExternalStore(subscribeSync, getSyncState);

export function syncErrorText(
  t: ReturnType<typeof useT>,
  err: unknown,
): string {
  const [code, detail]: [SyncErrorCode, string] =
    err instanceof SyncError ? [err.code, err.detail] : ["invalid-data", ""];
  return t(`syncErr.${code}` as Key, { detail });
}

export function UpdateBanner() {
  const t = useT();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (reg) setInterval(() => void reg.update(), 60 * 60_000);
    },
  });
  if (!needRefresh) return null;
  return (
    <div className="banner info" role="status">
      <span>{t("update.available")}</span>
      <div className="row">
        <button className="link small" onClick={() => setNeedRefresh(false)}>
          {t("common.later")}
        </button>
        <button className="primary small" onClick={() => void updateServiceWorker(true)}>
          {t("update.apply")}
        </button>
      </div>
    </div>
  );
}

// For whoever used the app without an account when that was possible: nothing is lost.
export function KeptDataBanner() {
  const t = useT();
  return (
    <div className="banner warn" role="status">
      <span>{t("demo.kept")}</span>
      <div className="row wrap">
        <SignInButtons />
        <button className="link small" onClick={() => void downloadBackup()}>
          {t("data.export")}
        </button>
      </div>
    </div>
  );
}

// Only the sync states that need a decision or attention from the user.
export function SyncBanner({ onOpenSettings }: { onOpenSettings: () => void }) {
  const t = useT();
  const s = useSyncState();
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState<string | null>(null);

  async function run(action: () => Promise<void>, reload: boolean) {
    setBusy(true);
    try {
      await action();
      if (reload) window.location.reload();
    } catch (err) {
      if (dataReplaced()) window.location.reload();
      toast(syncErrorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  switch (s.kind) {
    case "conflict":
      return (
        <div className="banner warn" role="alert">
          <span>
            <strong>{t("conflict.title")}</strong> {t("conflict.text")}
          </span>
          <div className="row wrap">
            <button
              className="primary small"
              disabled={busy}
              onClick={() => run(mergeWithCloud, true)}
            >
              {t("conflict.merge")}
            </button>
            <button
              className="small"
              disabled={busy}
              onClick={() => confirm(t("conflict.cloudConfirm")) && run(pullFromCloud, true)}
            >
              {t("conflict.cloud")}
            </button>
            <button
              className="small"
              disabled={busy}
              onClick={() =>
                confirm(t("conflict.localConfirm")) && run(() => pushToCloud(true), false)
              }
            >
              {t("conflict.local")}
            </button>
          </div>
        </div>
      );
    case "stale":
      return (
        <div className="banner info" role="status">
          <span>{t("sync.stale")}</span>
          <button
            className="primary small"
            disabled={busy}
            onClick={() => run(pullFromCloud, true)}
          >
            {t("sync.load")}
          </button>
        </div>
      );
    case "error": {
      if (s.code === "other-account") {
        const name = s.detail;
        return (
          <div className="banner warn" role="alert">
            <span>{t(s.recreated ? "account.recreated" : "account.otherAccount", { name })}</span>
            <button
              className="small"
              disabled={busy}
              onClick={() =>
                confirm(
                  t(s.recreated ? "account.recreatedConfirm" : "account.removeConfirm", { name }),
                ) &&
                void run(async () => {
                  await clearDevice();
                  window.location.replace("?signin=ok#settings/sync");
                }, false)
              }
            >
              {t("account.removeData")}
            </button>
          </div>
        );
      }
      const text = syncErrorText(t, new SyncError(s.code, s.detail));
      if (hidden === text) return null;
      return (
        <div className="banner error" role="alert">
          <span>{text}</span>
          <div className="row">
            <button className="link small" onClick={() => setHidden(text)}>
              {t("common.dismiss")}
            </button>
            {s.code === "auth" ? (
              <SignInButtons />
            ) : (
              <button className="small" onClick={onOpenSettings}>
                {t("nav.settings")}
              </button>
            )}
          </div>
        </div>
      );
    }
    default:
      return null;
  }
}
