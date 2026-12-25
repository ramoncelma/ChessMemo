import { useState } from "react";
import { downloadJson, exportAll, importAll } from "../../backup";
import { noteLocalChange } from "../../dirty";
import { syncErrorText, useSyncState } from "../../components/Banners";
import { SpeedChips } from "../../components/TargetPicker";
import { Field, toast } from "../../components/ui";
import { useT } from "../../i18n";
import { SPEEDS, updateSettings, useSettings, type Speed } from "../../settings";
import { dataReplaced } from "../../storage";
import {
  createProfile,
  disableEncryption,
  enableEncryption,
  forgetBase,
  getProfile,
  linkProfile,
  pullFromCloud,
  pushToCloud,
  recreateGist,
  signOut,
} from "../../sync";

export function Accounts() {
  const t = useT();
  const s = useSettings();
  useSyncState(); // re-render when the profile or its state changes
  const profile = getProfile();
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
        <h3 className="section-label">{t("cloud.title")}</h3>
        {profile ? (
          <Linked busy={busy} run={run} />
        ) : (
          <SignIn busy={busy} run={run} />
        )}
      </section>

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
          <button
            onClick={async () =>
              downloadJson(
                `chessremind-${new Date().toISOString().slice(0, 10)}.json`,
                await exportAll(),
              )
            }
          >
            {t("data.export")}
          </button>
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

function SignIn({ busy, run }: { busy: boolean; run: Run }) {
  const t = useT();
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [pass, setPass] = useState("");
  const ready = !busy && name.trim() !== "" && token.trim() !== "";
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => linkProfile(name.trim(), token.trim(), pass), undefined, true);
      }}
    >
      <p className="muted small">
        {t("cloud.help")}{" "}
        <a
          href="https://github.com/settings/tokens/new?scopes=gist&description=ChessReMind"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("cloud.createToken")}
        </a>
      </p>
      <Field label={t("cloud.name")}>
        {(id) => (
          <input
            id={id}
            className="text-input"
            autoComplete="username"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("cloud.token")}>
        {(id) => (
          <input
            id={id}
            className="text-input"
            type="password"
            autoComplete="off"
            placeholder="ghp_…"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("cloud.passOptional")}>
        {(id) => (
          <input
            id={id}
            className="text-input"
            type="password"
            autoComplete="off"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
          />
        )}
      </Field>
      <div className="row wrap">
        <button className="primary" type="submit" disabled={!ready}>
          {t("cloud.link")}
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={() =>
            void run(async () => {
              await createProfile(name.trim(), token.trim());
              if (pass) await enableEncryption(pass);
            }, t("cloud.created"))
          }
        >
          {t("cloud.create")}
        </button>
      </div>
    </form>
  );
}

const MIN_PASS = 10;

function Linked({ busy, run }: { busy: boolean; run: Run }) {
  const t = useT();
  const state = useSyncState();
  const p = getProfile()!;
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  return (
    <div className="stack">
      <div className="study-card">
        <strong>{p.name}</strong>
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
        <span className="muted small">
          {t(p.encrypted ? "cloud.isEncrypted" : "cloud.isPlain")}
        </span>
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
            onClick={() => confirm(t("cloud.signOutConfirm")) && void run(signOut)}
          >
            {t("cloud.signOut")}
          </button>
        </div>
      </div>

      <details>
        <summary>{t("cloud.encryption")}</summary>
        <div className="stack">
          <p className="muted small">{t("cloud.encryptionHelp")}</p>
          {p.encrypted ? (
            <button
              disabled={busy}
              onClick={() =>
                confirm(t("cloud.decryptConfirm")) &&
                void run(disableEncryption, t("cloud.pushed"))
              }
            >
              {t("cloud.decrypt")}
            </button>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!confirm(t("cloud.encryptConfirm"))) return;
                void run(() => enableEncryption(pass), t("cloud.encrypted")).then(() => {
                  setPass("");
                  setAgain("");
                });
              }}
            >
              <Field label={t("cloud.newPass", { n: MIN_PASS })}>
                {(id) => (
                  <input
                    id={id}
                    className="text-input"
                    type="password"
                    autoComplete="new-password"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("cloud.repeatPass")}>
                {(id) => (
                  <input
                    id={id}
                    className="text-input"
                    type="password"
                    autoComplete="new-password"
                    value={again}
                    onChange={(e) => setAgain(e.target.value)}
                  />
                )}
              </Field>
              <button
                className="primary"
                disabled={busy || pass.length < MIN_PASS || pass !== again}
              >
                {t("cloud.encrypt")}
              </button>
            </form>
          )}
        </div>
      </details>

      <details>
        <summary>{t("cloud.reset")}</summary>
        <div className="stack">
          <p className="muted small">{t("cloud.resetHelp")}</p>
          <button
            className="danger"
            disabled={busy}
            onClick={() =>
              confirm(t("cloud.resetConfirm")) && void run(recreateGist, t("cloud.pushed"))
            }
          >
            {t("cloud.reset")}
          </button>
        </div>
      </details>
    </div>
  );
}
