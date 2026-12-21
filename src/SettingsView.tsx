import { useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import pkg from "../package.json";
import { api, errMsg } from "./api";
import { useI18n } from "./i18n";
import { useTheme } from "./theme";
import { IconDownload, IconEye, IconGlobe, IconShield, IconUpload, Logo } from "./icons";
import { Modal, toast } from "./ui";

export function SettingsView({ onImported, serverCount }: { onImported: () => void; serverCount: number }) {
  const { lang, setLang, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importPath, setImportPath] = useState<string | null>(null);

  const changePw = async () => {
    if (newPw.length < 6) return toast(t.newPwMin6, "error");
    if (newPw !== newPw2) return toast(t.newPwMismatch, "error");
    setBusy(true);
    try {
      await api.vaultChangePassword(oldPw, newPw);
      setOldPw("");
      setNewPw("");
      setNewPw2("");
      toast(t.mpChanged, "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const startImport = async () => {
    const path = await openDialog({
      multiple: false,
      title: t.chooseBackup,
      filters: [{ name: "Vapernal Backup", extensions: ["vpbak"] }, { name: t.allFiles, extensions: ["*"] }],
    });
    if (path && !Array.isArray(path)) setImportPath(path as string);
  };

  return (
    <div className="settings">
      <h1 className="page-title">{t.settingsTitle}</h1>

      <div className="panel">
        <div className="panel-head">
          <IconEye size={18} />
          <div>
            <h3>{t.themeTitle}</h3>
            <p>{t.themeDesc}</p>
          </div>
        </div>
        <div className="panel-actions">
          <div className="seg seg-lang">
            <button type="button" className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>
              {t.themeDark}
            </button>
            <button type="button" className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")}>
              {t.themeLight}
            </button>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <IconGlobe size={18} />
          <div>
            <h3>{t.langTitle}</h3>
            <p>{t.langDesc}</p>
          </div>
        </div>
        <div className="panel-actions">
          <div className="seg seg-lang">
            <button type="button" className={lang === "ru" ? "active" : ""} onClick={() => setLang("ru")}>
              Русский
            </button>
            <button type="button" className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>
              English
            </button>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <IconDownload size={18} />
          <div>
            <h3>{t.backupTitle}</h3>
            <p>
              {t.backupDesc1}
              <code>.vpbak</code>
              {t.backupDesc2}
            </p>
          </div>
        </div>
        <div className="panel-actions">
          <button className="btn btn-primary" onClick={() => setExportOpen(true)} disabled={serverCount === 0}>
            <IconDownload size={15} /> {t.exportBtn}
          </button>
          <button className="btn btn-secondary" onClick={startImport}>
            <IconUpload size={15} /> {t.importBtn}
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <IconShield size={18} />
          <div>
            <h3>{t.mpTitle}</h3>
            <p>{t.mpDesc}</p>
          </div>
        </div>
        <form
          className="pw-form"
          onSubmit={(e) => {
            e.preventDefault();
            changePw();
          }}
        >
          <input className="input" type="password" placeholder={t.curPw} value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
          <input className="input" type="password" placeholder={t.newPw} value={newPw} onChange={(e) => setNewPw(e.target.value)} />
          <input className="input" type="password" placeholder={t.repNewPw} value={newPw2} onChange={(e) => setNewPw2(e.target.value)} />
          <button className="btn btn-secondary" disabled={busy || !oldPw || !newPw}>
            {busy ? t.saving : t.changeBtn}
          </button>
        </form>
      </div>

      <div className="panel about">
        <Logo size={36} />
        <div>
          <h3>Vapernal {pkg.version}</h3>
          <p>
            {t.aboutDesc1}
            <code>Ctrl+→</code>
            {t.aboutDesc2}
          </p>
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
  const { t } = useI18n();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [secrets, setSecrets] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setErr("");
    if (pw.length < 6) return setErr(t.filePwMin6);
    if (pw !== pw2) return setErr(t.pwMismatch);
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const path = await saveDialog({
      title: t.saveBackup,
      defaultPath: `vapernal-backup-${stamp}.vpbak`,
      filters: [{ name: "Vapernal Backup", extensions: ["vpbak"] }],
    });
    if (!path) return;
    setBusy(true);
    try {
      const n = await api.backupExport(path, pw, secrets);
      toast(t.exportedCount(n), "success");
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t.exportTitle}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            {t.cancel}
          </button>
          <button className="btn btn-primary" onClick={run} disabled={busy}>
            {busy ? t.encrypting : t.chooseAndSave}
          </button>
        </>
      }
    >
      <p className="muted-text">{t.exportDesc}</p>
      <input className="input" type="password" placeholder={t.filePw} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
      <input className="input" type="password" placeholder={t.repPw} value={pw2} onChange={(e) => setPw2(e.target.value)} />
      <label className="check">
        <input type="checkbox" checked={secrets} onChange={(e) => setSecrets(e.target.checked)} />
        <span>{t.includeSecrets}</span>
      </label>
      {err && <div className="form-error">{err}</div>}
    </Modal>
  );
}

function ImportModal({ path, onClose, onDone }: { path: string; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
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
        mode === "replace" ? t.importedReplace(r.total) : t.importedMerge(r.added, r.updated, r.skipped),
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
      title={t.importTitle}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            {t.cancel}
          </button>
          <button className={`btn ${mode === "replace" ? "btn-danger" : "btn-primary"}`} onClick={run} disabled={busy || !pw}>
            {busy ? t.decrypting : t.doImport}
          </button>
        </>
      }
    >
      <p className="muted-text">
        {t.fileLabel} <code>{fileName}</code>
      </p>
      <input
        className="input"
        type="password"
        placeholder={t.filePwInput}
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && pw && run()}
        autoFocus
      />
      <label className="radio">
        <input type="radio" checked={mode === "merge"} onChange={() => setMode("merge")} />
        <span>
          <b>{t.modeMergeTitle}</b>
          {t.modeMergeDesc}
        </span>
      </label>
      <label className="radio">
        <input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} />
        <span>
          <b>{t.modeReplaceTitle}</b>
          {t.modeReplaceDesc}
        </span>
      </label>
      {err && <div className="form-error">{err}</div>}
    </Modal>
  );
}
