import { useEffect, useState } from "react";
import { downloadBackup, importAll } from "../../backup";
import { disconnect, fetchAccount, type Account } from "../../cloud";
import { inDemo } from "../../demo";
import { noteLocalChange } from "../../dirty";
import { syncErrorText, useSyncState } from "../../components/Banners";
import { PrivacyLink, SignInButtons, useApple } from "../../components/SignIn";
import { SpeedChips } from "../../components/TargetPicker";
import { Field, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { SPEEDS, updateSettings, useSettings, type Speed } from "../../settings";
import { dataReplaced } from "../../storage";
import {
  deleteAccount,
  forgetBase,
  getAccount,
  pullFromCloud,
  pushToCloud,
  signOut,
} from "../../sync";

export function Accounts() {
  const t = useT();
  useSyncState(); // re-render when the account or its state changes
  const account = getAccount();
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>, done?: string, reload = false) {
    setBusy(true);
    try {
      await action();
      if (done) toast(done);
      if (reload) window.location.reload();
    } catch (err) {
      if (dataReplaced()) window.location.reload();
      toast(syncErrorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section>
        <h3 className="section-label">{t("account.title")}</h3>
        {account ? (
          <SignedIn busy={busy} run={run} />
        ) : (
          <div className="stack">
            <p className="muted small">
              {t("account.help")} <PrivacyLink />
            </p>
            <SignInButtons />
          </div>
        )}
      </section>

      {!inDemo() && <OwnData />}
    </>
  );
}

function OwnData() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <section className="stack">
        <h3 className="section-label">{t("accounts.games")}</h3>
        <Field label={t("settings.lichessUser")}>
          {(id) => (
            <input
              id={id}
              className="text-input"
              autoCapitalize="none"
              autoComplete="off"
              value={s.lichessUser}
              onChange={(e) => updateSettings({ lichessUser: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("settings.chesscomUser")}>
          {(id) => (
            <input
              id={id}
              className="text-input"
              autoCapitalize="none"
              autoComplete="off"
              value={s.chesscomUser}
              onChange={(e) => updateSettings({ chesscomUser: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("settings.importSince")}>
          {(id) => (
            <input
              id={id}
              className="text-input"
              type="date"
              value={s.importSince}
              onChange={(e) => updateSettings({ importSince: e.target.value })}
            />
          )}
        </Field>
        <SpeedChips
          value={SPEEDS.filter((sp) => s.speeds[sp])}
          onChange={(on) =>
            updateSettings({
              speeds: Object.fromEntries(
                SPEEDS.map((sp) => [sp, on.includes(sp)]),
              ) as Record<Speed, boolean>,
            })
          }
        />
      </section>

      <section>
        <h3 className="section-label">{t("data.backup")}</h3>
        <p className="muted small">{t("data.backupHelp")}</p>
        <div className="row wrap">
          <button onClick={() => void downloadBackup()}>{t("data.export")}</button>
          <label className="file-btn">
            {t("data.import")}
            <input
              type="file"
              accept="application/json,.json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file || !confirm(t("data.importConfirm"))) return;
                try {
                  await importAll(JSON.parse(await file.text()));
                  await forgetBase(); // what the backup lacks wasn't deleted
                  noteLocalChange();
                  window.location.reload();
                } catch {
                  if (dataReplaced()) {
                    noteLocalChange();
                    window.location.reload();
                  }
                  toast(t("syncErr.invalid-data"));
                }
              }}
            />
          </label>
        </div>
      </section>
    </>
  );
}

type Run = (action: () => Promise<void>, done?: string, reload?: boolean) => Promise<void>;

function SignedIn({ busy, run }: { busy: boolean; run: Run }) {
  const t = useT();
  const state = useSyncState();
  const p = getAccount()!;
  return (
    <div className="stack">
      <div className="study-card">
        <strong>{p.email}</strong>
        <span className="muted small">
          {t(`syncState.${state.kind}`)}
          {p.lastSyncedAt > 0 &&
            ` · ${t("cloud.last", {
              when: new Date(p.lastSyncedAt).toLocaleString(t.lang, {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}`}
        </span>
        {state.kind === "error" && state.code === "auth" && <SignInButtons />}
        <div className="row wrap">
          <button disabled={busy} onClick={() => void run(() => pushToCloud(), t("cloud.pushed"))}>
            {t("cloud.push")}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              confirm(t("conflict.cloudConfirm")) && void run(pullFromCloud, undefined, true)
            }
          >
            {t("cloud.pull")}
          </button>
          <button
            className="link small"
            disabled={busy}
            onClick={() =>
              confirm(t("account.signOutConfirm")) && void run(() => signOut(), undefined, true)
            }
          >
            {t("account.signOut")}
          </button>
          <button
            className="link small"
            disabled={busy}
            onClick={() =>
              confirm(t("account.signOutAllConfirm")) &&
              void run(() => signOut(true), undefined, true)
            }
          >
            {t("account.signOutAll")}
          </button>
        </div>
      </div>

      <Connected busy={busy} run={run} />

      <details>
        <summary>{t("account.delete")}</summary>
        <div className="stack">
          <p className="muted small">
            {t("account.deleteHelp")} <PrivacyLink />
          </p>
          <button
            className="danger"
            disabled={busy}
            onClick={() =>
              confirm(t("account.deleteConfirm")) &&
              void run(deleteAccount, t("account.deleted"), true)
            }
          >
            {t("account.delete")}
          </button>
        </div>
      </details>
    </div>
  );
}

// Google and Apple as two ways into the same account, whatever the address of each.
function Connected({ busy, run }: { busy: boolean; run: Run }) {
  const t = useT();
  const apple = useApple();
  const [account, setAccount] = useState<Account | null>(null); // null: couldn't ask
  const load = () => fetchAccount().then(setAccount, () => setAccount(null));
  useEffect(() => void load(), []);
  if (!account || (!apple && !account.both)) return null;
  return (
    <div className="stack">
      <h4>{t("connected.title")}</h4>
      <p className="muted small">{t("connected.help")}</p>
      <ul className="list">
        {(["google", "apple"] as const).map((p) => {
          const name = p === "google" ? "Google" : "Apple";
          const on = account.both || account.provider === p;
          return (
            <li key={p} className="chapter-row">
              <span>
                {name} {on && <span className="muted small">· {t("connected.on")}</span>}
              </span>
              {!on ? (
                <a className="btn" href={`/auth/${p}?link`}>
                  {t("connected.add", { name })}
                </a>
              ) : (
                account.both && (
                  <button
                    className="link small"
                    disabled={busy}
                    onClick={() =>
                      confirm(t("connected.removeConfirm", { name })) &&
                      void run(async () => {
                        await disconnect(p);
                        await load();
                      })
                    }
                  >
                    {t("connected.remove")}
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
