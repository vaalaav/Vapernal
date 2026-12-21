import { useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, errMsg } from "./api";
import { IconDownload, IconShield, IconUpload, Logo } from "./icons";
import { Modal, toast } from "./ui";

export function SettingsView({ onImported, serverCount }: { onImported: () => void; serverCount: number }) {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importPath, setImportPath] = useState<string | null>(null);

  const changePw = async () => {
    if (newPw.length < 6) return toast("Новый пароль должен быть не короче 6 символов", "error");
    if (newPw !== newPw2) return toast("Новые пароли не совпадают", "error");
    setBusy(true);
    try {
      await api.vaultChangePassword(oldPw, newPw);
      setOldPw("");
      setNewPw("");
      setNewPw2("");
      toast("Мастер-пароль изменён", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const startImport = async () => {
    const path = await openDialog({
      multiple: false,
      title: "Выберите файл резервной копии",
      filters: [{ name: "Vapernal Backup", extensions: ["vpbak"] }, { name: "Все файлы", extensions: ["*"] }],
    });
    if (path && !Array.isArray(path)) setImportPath(path as string);
  };

  return (
    <div className="settings">
      <h1 className="page-title">Настройки</h1>

      <div className="panel">
        <div className="panel-head">
          <IconDownload size={18} />
          <div>
            <h3>Резервная копия</h3>
            <p>
              Сохраните все серверы в зашифрованный файл <code>.vpbak</code> и загрузите его в Vapernal на другом
              компьютере.
            </p>
          </div>
        </div>
        <div className="panel-actions">
          <button className="btn btn-primary" onClick={() => setExportOpen(true)} disabled={serverCount === 0}>
            <IconDownload size={15} /> Экспорт в файл
          </button>
          <button className="btn btn-secondary" onClick={startImport}>
            <IconUpload size={15} /> Импорт из файла
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <IconShield size={18} />
          <div>
            <h3>Мастер-пароль</h3>
            <p>Хранилище зашифровано AES-256-GCM, ключ выводится из мастер-пароля через Argon2id.</p>
          </div>
        </div>
        <form
          className="pw-form"
          onSubmit={(e) => {
            e.preventDefault();
            changePw();
          }}
        >
          <input className="input" type="password" placeholder="Текущий пароль" value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
          <input className="input" type="password" placeholder="Новый пароль" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          <input className="input" type="password" placeholder="Повторите новый" value={newPw2} onChange={(e) => setNewPw2(e.target.value)} />
          <button className="btn btn-secondary" disabled={busy || !oldPw || !newPw}>
            {busy ? "Сохранение…" : "Изменить"}
          </button>
        </form>
      </div>

      <div className="panel about">
        <Logo size={36} />
        <div>
          <h3>Vapernal 0.1.3</h3>
          <p>SSH-клиент. Выделение левой кнопкой мыши копирует в буфер, правый клик вставляет, <code>Ctrl+→</code> принимает подсказку команды из истории.</p>
        </div>
      </div>

      {exportOpen && <ExportModal onClose={() => setExportOpen(false)} />}
      {importPath && (
        <ImportModal
          path={importPath}
          onClose={() => setImportPath(null)}
          onDone={() => {
            setImportPath(null);
            onImported();
          }}
        />
      )}
    </div>
  );
}

function ExportModal({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [secrets, setSecrets] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setErr("");
    if (pw.length < 6) return setErr("Пароль файла должен быть не короче 6 символов");
    if (pw !== pw2) return setErr("Пароли не совпадают");
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const path = await saveDialog({
      title: "Сохранить резервную копию",
      defaultPath: `vapernal-backup-${stamp}.vpbak`,
      filters: [{ name: "Vapernal Backup", extensions: ["vpbak"] }],
    });
    if (!path) return;
    setBusy(true);
    try {
      const n = await api.backupExport(path, pw, secrets);
      toast(`Экспортировано серверов: ${n}`, "success");
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Экспорт серверов"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" onClick={run} disabled={busy}>
            {busy ? "Шифрование…" : "Выбрать файл и сохранить"}
          </button>
        </>
      }
    >
      <p className="muted-text">Файл будет зашифрован. Этот пароль понадобится при импорте на другом компьютере.</p>
      <input className="input" type="password" placeholder="Пароль для файла" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
      <input className="input" type="password" placeholder="Повторите пароль" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      <label className="check">
        <input type="checkbox" checked={secrets} onChange={(e) => setSecrets(e.target.checked)} />
        <span>Включить пароли и SSH-ключи</span>
      </label>
      {err && <div className="form-error">{err}</div>}
    </Modal>
  );
}

function ImportModal({ path, onClose, onDone }: { path: string; onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const fileName = path.split(/[\\/]/).pop();

  const run = async () => {
    setErr("");
    setBusy(true);
    try {
      const r = await api.backupImport(path, pw, mode);
      toast(
        mode === "replace"
          ? `Загружено серверов: ${r.total}`
          : `Добавлено: ${r.added}, обновлено: ${r.updated}, пропущено: ${r.skipped}`,
        "success",
        5000
      );
      onDone();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Импорт серверов"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Отмена
          </button>
          <button className={`btn ${mode === "replace" ? "btn-danger" : "btn-primary"}`} onClick={run} disabled={busy || !pw}>
            {busy ? "Расшифровка…" : "Импортировать"}
          </button>
        </>
      }
    >
      <p className="muted-text">
        Файл: <code>{fileName}</code>
      </p>
      <input
        className="input"
        type="password"
        placeholder="Пароль файла"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && pw && run()}
        autoFocus
      />
      <label className="radio">
        <input type="radio" checked={mode === "merge"} onChange={() => setMode("merge")} />
        <span>
          <b>Объединить</b> — добавить новые серверы, обновить совпадающие
        </span>
      </label>
      <label className="radio">
        <input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} />
        <span>
          <b>Заменить</b> — удалить текущие серверы и загрузить из файла
        </span>
      </label>
      {err && <div className="form-error">{err}</div>}
    </Modal>
  );
}
