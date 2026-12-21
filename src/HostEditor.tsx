import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, errMsg } from "./api";
import { CountrySelect } from "./CountrySelect";
import { IconEye, IconEyeOff, IconKey, IconTrash, IconX, IconShield } from "./icons";
import { emptyServer, type Server } from "./types";
import { Confirm, toast } from "./ui";

/** Разбор строк вида "user@host:port" или "ssh user@host -p 2222" */
function parseAddress(raw: string): { host: string; user?: string; port?: number } | null {
  let s = raw.trim();
  if (!s) return null;
  let port: number | undefined;
  const pm = s.match(/\s-p\s*(\d{1,5})/);
  if (pm) {
    port = Number(pm[1]);
    s = s.replace(pm[0], " ");
  }
  s = s.replace(/^ssh\s+/i, "").trim().split(/\s+/)[0];
  let user: string | undefined;
  const at = s.lastIndexOf("@");
  if (at > 0) {
    user = s.slice(0, at);
    s = s.slice(at + 1);
  }
  // host:port (но не IPv6 без скобок)
  const br = s.match(/^\[(.+)\](?::(\d{1,5}))?$/);
  if (br) {
    s = br[1];
    if (br[2]) port = Number(br[2]);
  } else if ((s.match(/:/g) || []).length === 1) {
    const [h, p] = s.split(":");
    if (/^\d{1,5}$/.test(p)) {
      s = h;
      port = Number(p);
    }
  }
  return { host: s, user, port };
}

export function HostEditor({
  serverId,
  providers,
  onClose,
  onSaved,
  onDeleted,
}: {
  serverId: string | null;
  providers: string[];
  onClose: () => void;
  onSaved: (connect: boolean, id: string) => void;
  onDeleted: () => void;
}) {
  const [s, setS] = useState<Server>(emptyServer());
  const [loading, setLoading] = useState(!!serverId);
  const [showPw, setShowPw] = useState(false);
  const [tagsText, setTagsText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const isEdit = !!serverId;

  useEffect(() => {
    if (!serverId) return;
    api
      .serverGet(serverId)
      .then((srv) => {
        setS({ ...srv, password: srv.password ?? "", private_key: srv.private_key ?? "", passphrase: srv.passphrase ?? "" });
        setTagsText(srv.tags.join(", "));
      })
      .catch((e) => toast(errMsg(e), "error"))
      .finally(() => setLoading(false));
  }, [serverId]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmDel) onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose, confirmDel]);

  const set = <K extends keyof Server>(k: K, v: Server[K]) => setS((p) => ({ ...p, [k]: v }));

  const onHostBlur = () => {
    const parsed = parseAddress(s.host);
    if (!parsed) return;
    setS((p) => ({
      ...p,
      host: parsed.host,
      username: parsed.user ?? p.username,
      port: parsed.port ?? p.port,
    }));
  };

  const loadKey = async () => {
    try {
      const path = await openDialog({ multiple: false, directory: false, title: "Выберите приватный ключ" });
      if (!path || Array.isArray(path)) return;
      const text = await api.readTextFile(path as string);
      set("private_key", text);
      toast("Ключ загружен", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const save = async (connect: boolean) => {
    setErr("");
    const parsed = parseAddress(s.host);
    const host = parsed?.host ?? "";
    if (!host) return setErr("Укажите адрес сервера");
    if (!s.username.trim()) return setErr("Укажите имя пользователя");
    if (!s.port || s.port < 1 || s.port > 65535) return setErr("Некорректный порт");
    if (s.auth_type === "key" && !s.private_key?.trim()) return setErr("Вставьте или загрузите приватный ключ");
    setBusy(true);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const saved = await api.serverSave({
        ...s,
        host,
        name: s.name.trim(),
        username: s.username.trim(),
        provider: s.provider.trim(),
        expires_at: s.expires_at?.trim() ? s.expires_at.trim() : null,
        tags,
      });
      toast(isEdit ? "Сервер сохранён" : "Сервер добавлен", "success");
      onSaved(connect, saved.id);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!serverId) return;
    try {
      await api.serverDelete(serverId);
      toast("Сервер удалён", "success");
      onDeleted();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const forgetHostKey = async () => {
    if (!serverId) return;
    try {
      await api.knownHostForget(serverId);
      toast("Отпечаток ключа сервера сброшен", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div className="drawer-backdrop" onMouseDown={onClose}>
      <div
        className="drawer"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(false);
        }}
      >
        <div className="drawer-head">
          <h2>{isEdit ? "Редактировать сервер" : "Новый сервер"}</h2>
          <button className="icon-btn" onClick={onClose} title="Закрыть (Esc)">
            <IconX />
          </button>
        </div>

        {loading ? (
          <div className="drawer-body center dim">Загрузка…</div>
        ) : (
          <form
            className="drawer-body"
            onSubmit={(e) => {
              e.preventDefault();
              save(false);
            }}
          >
            <section className="fsec">
              <div className="fsec-title">Основное</div>
              <label className="field">
                <span>Название</span>
                <input
                  className="input"
                  placeholder={s.host || "Например: Прод-сервер"}
                  value={s.name}
                  onChange={(e) => set("name", e.target.value)}
                  autoFocus
                />
              </label>
              <div className="row">
                <label className="field grow">
                  <span>Адрес</span>
                  <input
                    className="input mono"
                    placeholder="IP или домен (можно user@host:port)"
                    value={s.host}
                    onChange={(e) => set("host", e.target.value)}
                    onBlur={onHostBlur}
                  />
                </label>
                <label className="field w-port">
                  <span>Порт</span>
                  <input
                    className="input mono"
                    type="number"
                    min={1}
                    max={65535}
                    value={s.port}
                    onChange={(e) => set("port", Number(e.target.value))}
                  />
                </label>
              </div>
            </section>

            <section className="fsec">
              <div className="fsec-title">Размещение</div>
              <div className="row">
                <label className="field grow">
                  <span>Хостинг-провайдер</span>
                  <input
                    className="input"
                    list="vp-providers"
                    placeholder="Ваш провайдер"
                    value={s.provider}
                    onChange={(e) => set("provider", e.target.value)}
                  />
                  <datalist id="vp-providers">
                    {providers.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </label>
                <div className="field grow">
                  <span>Страна</span>
                  <CountrySelect value={s.country} onChange={(c) => set("country", c)} />
                </div>
              </div>
              <div className="row">
                <label className="field grow">
                  <span>Теги</span>
                  <input
                    className="input"
                    placeholder="через запятую: web, prod, vpn"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                  />
                </label>
                <label className="field w-date">
                  <span>Дата окончания</span>
                  <input
                    className="input"
                    type="date"
                    value={s.expires_at ?? ""}
                    onChange={(e) => set("expires_at", e.target.value || null)}
                  />
                </label>
              </div>
            </section>

            <section className="fsec">
              <div className="fsec-title">Аутентификация</div>
              <label className="field">
                <span>Пользователь</span>
                <input
                  className="input mono"
                  value={s.username}
                  onChange={(e) => set("username", e.target.value)}
                />
              </label>

              <div className="seg">
                <button
                  type="button"
                  className={s.auth_type === "password" ? "active" : ""}
                  onClick={() => set("auth_type", "password")}
                >
                  Пароль
                </button>
                <button
                  type="button"
                  className={s.auth_type === "key" ? "active" : ""}
                  onClick={() => set("auth_type", "key")}
                >
                  SSH-ключ
                </button>
              </div>

              {s.auth_type === "password" ? (
                <label className="field">
                  <span>Пароль</span>
                  <div className="input-wrap">
                    <input
                      className="input mono"
                      type={showPw ? "text" : "password"}
                      placeholder="Оставьте пустым, чтобы вводить при подключении"
                      value={s.password ?? ""}
                      onChange={(e) => set("password", e.target.value)}
                    />
                    <button type="button" className="input-eye" onClick={() => setShowPw(!showPw)} tabIndex={-1}>
                      {showPw ? <IconEyeOff /> : <IconEye />}
                    </button>
                  </div>
                </label>
              ) : (
                <>
                  <div className="field">
                    <span className="field-row">
                      Приватный ключ
                      <button type="button" className="link-btn" onClick={loadKey}>
                        <IconKey size={13} /> Загрузить из файла
                      </button>
                    </span>
                    <textarea
                      className="input mono textarea"
                      rows={5}
                      spellCheck={false}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      value={s.private_key ?? ""}
                      onChange={(e) => set("private_key", e.target.value)}
                    />
                  </div>
                  <label className="field">
                    <span>Пароль ключа (если есть)</span>
                    <input
                      className="input mono"
                      type="password"
                      value={s.passphrase ?? ""}
                      onChange={(e) => set("passphrase", e.target.value)}
                    />
                  </label>
                </>
              )}
            </section>

            <section className="fsec">
              <div className="fsec-title">Заметки</div>
              <textarea
                className="input textarea"
                rows={3}
                placeholder="Любая полезная информация о сервере"
                value={s.notes}
                onChange={(e) => set("notes", e.target.value)}
              />
            </section>

            {err && <div className="form-error">{err}</div>}

            {isEdit && (
              <div className="danger-zone">
                <button type="button" className="btn btn-ghost btn-sm" onClick={forgetHostKey}>
                  <IconShield size={14} /> Сбросить ключ сервера
                </button>
                <button type="button" className="btn btn-danger-ghost btn-sm" onClick={() => setConfirmDel(true)}>
                  <IconTrash size={14} /> Удалить
                </button>
              </div>
            )}
            <button type="submit" hidden />
          </form>
        )}

        <div className="drawer-foot">
          <button className="btn btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <div className="grow" />
          <button className="btn btn-secondary" disabled={busy || loading} onClick={() => save(true)}>
            Сохранить и подключиться
          </button>
          <button className="btn btn-primary" disabled={busy || loading} onClick={() => save(false)}>
            Сохранить
          </button>
        </div>
      </div>

      {confirmDel && (
        <Confirm
          title="Удалить сервер?"
          text={
            <>
              Сервер <b>{s.name || s.host}</b> будет удалён без возможности восстановления.
            </>
          }
          confirmText="Удалить"
          danger
          onCancel={() => setConfirmDel(false)}
          onConfirm={doDelete}
        />
      )}
    </div>
  );
}
