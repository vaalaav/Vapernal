import { useState, type FormEvent } from "react";
import { api, errMsg } from "./api";
import { useI18n } from "./i18n";
import { useTheme } from "./theme";
import { IconEye, IconEyeOff, Logo } from "./icons";

export function LockScreen({ mode, onDone }: { mode: "new" | "locked"; onDone: () => void }) {
  const { lang, setLang, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const isNew = mode === "new";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    if (isNew) {
      if (pw.length < 6) return setErr(t.pwMin6);
      if (pw !== pw2) return setErr(t.pwMismatch);
    } else if (!pw) {
      return;
    }
    setBusy(true);
    try {
      if (isNew) await api.vaultCreate(pw);
      else await api.vaultUnlock(pw);
      setPw("");
      setPw2("");
      onDone();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lock">
      <div className="lock-lang">
        <div className="seg seg-sm">
          <button type="button" className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>
            {t.themeDark}
          </button>
          <button type="button" className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")}>
            {t.themeLight}
          </button>
        </div>
        <div className="seg seg-sm">
          <button type="button" className={lang === "ru" ? "active" : ""} onClick={() => setLang("ru")}>
            RU
          </button>
          <button type="button" className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>
            EN
          </button>
        </div>
      </div>
      <form className="lock-card" onSubmit={submit}>
        <div className="lock-logo">
          <Logo size={64} />
        </div>
        <h1>Vapernal</h1>
        <p className="lock-sub">{isNew ? t.lockNewSub : t.lockSub}</p>

        <div className="input-wrap">
          <input
            className="input input-lg"
            type={show ? "text" : "password"}
            placeholder={t.masterPw}
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoFocus
          />
          <button type="button" className="input-eye" onClick={() => setShow(!show)} tabIndex={-1}>
            {show ? <IconEyeOff /> : <IconEye />}
          </button>
        </div>
        {isNew && (
          <input
            className="input input-lg"
            type={show ? "text" : "password"}
            placeholder={t.repeatMasterPw}
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
        )}

        {err && <div className="form-error">{err}</div>}

        <button className="btn btn-primary btn-lg" disabled={busy} type="submit">
          {busy ? t.checking : isNew ? t.createVault : t.unlock}
        </button>

        {isNew && <p className="lock-hint">{t.lockHint}</p>}
      </form>
    </div>
  );
}
