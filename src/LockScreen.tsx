import { useState, type FormEvent } from "react";
import { api, errMsg } from "./api";
import { IconEye, IconEyeOff, Logo } from "./icons";

export function LockScreen({ mode, onDone }: { mode: "new" | "locked"; onDone: () => void }) {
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
      if (pw.length < 6) return setErr("Мастер-пароль должен быть не короче 6 символов");
      if (pw !== pw2) return setErr("Пароли не совпадают");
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
      <form className="lock-card" onSubmit={submit}>
        <div className="lock-logo">
          <Logo size={64} />
        </div>
        <h1>Vapernal</h1>
        <p className="lock-sub">
          {isNew
            ? "Придумайте мастер-пароль. Он шифрует все сохранённые серверы, пароли и ключи."
            : "Введите мастер-пароль, чтобы разблокировать хранилище"}
        </p>

        <div className="input-wrap">
          <input
            className="input input-lg"
            type={show ? "text" : "password"}
            placeholder="Мастер-пароль"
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
            placeholder="Повторите мастер-пароль"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
        )}

        {err && <div className="form-error">{err}</div>}

        <button className="btn btn-primary btn-lg" disabled={busy} type="submit">
          {busy ? "Проверка…" : isNew ? "Создать хранилище" : "Разблокировать"}
        </button>

        {isNew && (
          <p className="lock-hint">
            ⚠ Восстановить забытый мастер-пароль невозможно. Сохраните его в надёжном месте.
          </p>
        )}
      </form>
    </div>
  );
}
