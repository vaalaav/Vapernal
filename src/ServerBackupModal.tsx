import { useEffect, useMemo, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, errMsg } from "./api";
import { useI18n } from "./i18n";
import { IconDownload, IconLock, IconUpload } from "./icons";
import type { BackupEvent, ServerInspectInfo, ServerSummary } from "./types";
import { Modal, toast } from "./ui";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ServerBackupModal({
  server,
  onClose,
}: {
  server: ServerSummary;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const titleName = server.name || server.host;

  const [tab, setTab] = useState<"create" | "restore">("create");
  const [inspect, setInspect] = useState<ServerInspectInfo | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [needPw, setNeedPw] = useState(false);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");

  // Create options (smart Recommended preset by default)
  const [incData, setIncData] = useState(true);
  const [incConfigs, setIncConfigs] = useState(true);
  const [incPackages, setIncPackages] = useState(true);
  const [incDocker, setIncDocker] = useState(true);
  const [incDbs, setIncDbs] = useState(true);
  const [incFullRoot, setIncFullRoot] = useState(false);
  const [customPaths, setCustomPaths] = useState("");
  const [encryptArch, setEncryptArch] = useState(false);
  const [archPw, setArchPw] = useState("");
  const [archPw2, setArchPw2] = useState("");

  // Restore options
  const [restoreFile, setRestoreFile] = useState<string | null>(null);
  const [restoreIsEnc, setRestoreIsEnc] = useState(false);
  const [restoreArchPw, setRestoreArchPw] = useState("");
  const [restoreDbs, setRestoreDbs] = useState(true);
  const [installPkgs, setInstallPkgs] = useState(false);

  // Progress state
  const [busy, setBusy] = useState(false);
  const [event, setEvent] = useState<BackupEvent | null>(null);
  const [warnMsg, setWarnMsg] = useState("");

  const runInspect = async (password: string | null = null) => {
    setInspecting(true);
    setErr("");
    setNeedPw(false);
    try {
      const info = await api.serverBackupInspect(server.id, password);
      setInspect(info);
      if (password) setPw(password);
    } catch (e) {
      const m = errMsg(e);
      if (m === "NEED_PASSWORD" || m.startsWith("AUTH_FAILED")) {
        setNeedPw(true);
        if (m.startsWith("AUTH_FAILED")) setErr(t.authFailed);
      } else {
        setErr(m);
      }
    } finally {
      setInspecting(false);
    }
  };

  useEffect(() => {
    runInspect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server.id]);

  const applyPreset = (p: "rec" | "cfg" | "full") => {
    if (p === "rec") {
      setIncFullRoot(false);
      setIncData(true);
      setIncConfigs(true);
      setIncPackages(true);
      setIncDocker(true);
      setIncDbs(true);
    } else if (p === "cfg") {
      setIncFullRoot(false);
      setIncData(false);
      setIncConfigs(true);
      setIncPackages(true);
      setIncDocker(false);
      setIncDbs(true);
    } else {
      setIncFullRoot(true);
      setIncData(true);
      setIncConfigs(true);
      setIncPackages(true);
      setIncDocker(true);
      setIncDbs(true);
    }
  };

  const activePreset: "rec" | "cfg" | "full" | "custom" = incFullRoot
    ? "full"
    : incData && incConfigs && incPackages && incDocker && incDbs
      ? "rec"
      : !incData && incConfigs && incPackages && !incDocker && incDbs
        ? "cfg"
        : "custom";

  // Живой пересчёт оценки размера при переключении любых галочек
  const estimatedBytes = useMemo(() => {
    if (!inspect) return 0;
    if (incFullRoot) return inspect.full_root_bytes;
    let sum = 0;
    if (incData) sum += inspect.data_bytes;
    if (incConfigs) sum += inspect.configs_bytes;
    if (incDocker) sum += inspect.docker_bytes;
    return sum;
  }, [inspect, incFullRoot, incData, incConfigs, incDocker]);

  const doCreate = async () => {
    setErr("");
    if (encryptArch) {
      if (archPw.length < 6) return setErr(t.sbArchPwErr);
      if (archPw !== archPw2) return setErr(t.pwMismatch);
    }
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const safeHost = (server.name || server.host).replace(/[^a-zA-Z0-9._-]+/g, "_");
    const ext = encryptArch ? "vpe" : "tar.gz";
    const localPath = await saveDialog({
      title: t.sbSaveTitle,
      defaultPath: `vapernal-${safeHost}-${stamp}.${ext}`,
      filters: encryptArch
        ? [{ name: "Encrypted Server Backup", extensions: ["vpe"] }]
        : [{ name: "Server Backup", extensions: ["tar.gz", "gz"] }],
    });
    if (!localPath) return;

    setBusy(true);
    setErr("");
    setWarnMsg("");
    setEvent({ phase: "connect", message: t.sbWorking, transferred: 0, total: 0 });
    const ch = new Channel<BackupEvent>();
    ch.onmessage = (ev) => {
      if (ev.phase === "warn") setWarnMsg(ev.message);
      setEvent(ev);
    };

    try {
      await api.serverBackupCreate(
        server.id,
        {
          include_data: incData,
          include_configs: incConfigs,
          include_packages: incPackages,
          include_docker: incDocker,
          include_databases: incDbs,
          include_full_root: incFullRoot,
          custom_paths: customPaths
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
        localPath,
        encryptArch ? archPw : null,
        pw || null,
        ch
      );
      toast(t.sbDoneCreate, "success");
    } catch (e) {
      const m = errMsg(e);
      if (m === "NEED_PASSWORD" || m.startsWith("AUTH_FAILED")) setNeedPw(true);
      setErr(m.startsWith("AUTH_FAILED") ? t.authFailed : m);
    } finally {
      setBusy(false);
    }
  };

  const pickArchive = async () => {
    const path = await openDialog({
      multiple: false,
      title: t.sbPickArchive,
      filters: [
        { name: "Server Backup", extensions: ["vpe", "gz", "tgz"] },
        { name: t.allFiles, extensions: ["*"] },
      ],
    });
    if (path && !Array.isArray(path)) {
      const p = path as string;
      setRestoreFile(p);
      setRestoreArchPw("");
      setErr("");
      try {
        setRestoreIsEnc(await api.serverBackupIsEncrypted(p));
      } catch {
        setRestoreIsEnc(false);
      }
    }
  };

  const doRestore = async () => {
    if (!restoreFile) return;
    if (restoreIsEnc && !restoreArchPw) return setErr(t.sbArchPwErr);
    setBusy(true);
    setErr("");
    setWarnMsg("");
    setEvent({ phase: "connect", message: t.sbWorking, transferred: 0, total: 0 });
    const ch = new Channel<BackupEvent>();
    ch.onmessage = (ev) => {
      if (ev.phase === "warn") setWarnMsg(ev.message);
      setEvent(ev);
    };

    try {
      await api.serverBackupRestore(
        server.id,
        restoreFile,
        restoreIsEnc ? restoreArchPw : null,
        restoreDbs,
        installPkgs,
        pw || null,
        ch
      );
      toast(t.sbDoneRestore, "success");
    } catch (e) {
      const m = errMsg(e);
      if (m === "NEED_PASSWORD" || m.startsWith("AUTH_FAILED")) setNeedPw(true);
      setErr(m.startsWith("AUTH_FAILED") ? t.authFailed : m);
    } finally {
      setBusy(false);
    }
  };

  const pct =
    event && event.total > 0 ? Math.min(100, Math.round((event.transferred / event.total) * 100)) : 0;

  return (
    <Modal
      title={t.sbTitle(titleName)}
      width={560}
      onClose={busy ? () => {} : onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>
            {t.close}
          </button>
          {tab === "create" ? (
            <button
              className="btn btn-primary"
              disabled={
                busy ||
                needPw ||
                (!incFullRoot && !incData && !incConfigs && !incPackages && !incDocker && !incDbs && !customPaths.trim())
              }
              onClick={doCreate}
            >
              <IconDownload size={15} /> {busy ? t.sbWorking : t.sbCreateBtn}
            </button>
          ) : (
            <button
              className="btn btn-danger"
              disabled={busy || needPw || !restoreFile}
              onClick={doRestore}
            >
              <IconUpload size={15} /> {busy ? t.sbWorking : t.sbRestoreBtn}
            </button>
          )}
        </>
      }
    >
      <div className="seg">
        <button type="button" className={tab === "create" ? "active" : ""} disabled={busy} onClick={() => setTab("create")}>
          {t.sbTabCreate}
        </button>
        <button type="button" className={tab === "restore" ? "active" : ""} disabled={busy} onClick={() => setTab("restore")}>
          {t.sbTabRestore}
        </button>
      </div>

      {needPw && (
        <form
          className="sb-pw"
          onSubmit={(e) => {
            e.preventDefault();
            runInspect(pw);
          }}
        >
          <span className="sb-pw-lbl">
            <IconLock size={14} /> {t.pwFor(titleName)}
          </span>
          <div className="row">
            <input
              className="input mono grow"
              type="password"
              autoFocus
              placeholder={t.authPw}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={!pw || inspecting}>
              {t.connectBtn}
            </button>
          </div>
        </form>
      )}

      {inspecting && <div className="dim small">{t.sbInspecting}</div>}

      {inspect && (
        <div className="sb-info">
          <div className="sb-badges">
            <span className="chip">{inspect.os_pretty}</span>
            {inspect.arch && <span className="chip">{inspect.arch}</span>}
            {inspect.has_docker && <span className="chip chip-tag">Docker</span>}
            {inspect.has_mysql && <span className="chip chip-tag">MySQL/MariaDB</span>}
            {inspect.has_postgres && <span className="chip chip-tag">PostgreSQL</span>}
            <span className="chip chip-provider">
              {t.sbEstSize} ~{formatBytes(estimatedBytes)}
            </span>
          </div>
          {!inspect.is_root && <div className="sb-warn">{t.sbNonRootWarn}</div>}
        </div>
      )}

      {tab === "create" ? (
        <div className="sb-opts">
          <div className="seg seg-sm">
            <button type="button" className={activePreset === "rec" ? "active" : ""} disabled={busy} onClick={() => applyPreset("rec")}>
              {t.sbPresetRec}
            </button>
            <button type="button" className={activePreset === "cfg" ? "active" : ""} disabled={busy} onClick={() => applyPreset("cfg")}>
              {t.sbPresetCfg}
            </button>
            <button type="button" className={activePreset === "full" ? "active" : ""} disabled={busy} onClick={() => applyPreset("full")}>
              {t.sbPresetFull}
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={incData} onChange={(e) => setIncData(e.target.checked)} disabled={busy || incFullRoot} />
            <span className="grow">{t.sbOptData}</span>
            {inspect && !incFullRoot && <span className="dim small mono">~{formatBytes(inspect.data_bytes)}</span>}
          </label>
          <label className="check">
            <input type="checkbox" checked={incConfigs} onChange={(e) => setIncConfigs(e.target.checked)} disabled={busy || incFullRoot} />
            <span className="grow">{t.sbOptConfigs}</span>
            {inspect && !incFullRoot && <span className="dim small mono">~{formatBytes(inspect.configs_bytes)}</span>}
          </label>
          <label className="check">
            <input type="checkbox" checked={incPackages} onChange={(e) => setIncPackages(e.target.checked)} disabled={busy} />
            <span>{t.sbOptPackages}</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={incDocker} onChange={(e) => setIncDocker(e.target.checked)} disabled={busy} />
            <span className="grow">{t.sbOptDocker}</span>
            {inspect && !incFullRoot && inspect.docker_bytes > 0 && (
              <span className="dim small mono">~{formatBytes(inspect.docker_bytes)}</span>
            )}
          </label>
          <label className="check">
            <input type="checkbox" checked={incDbs} onChange={(e) => setIncDbs(e.target.checked)} disabled={busy} />
            <span>{t.sbOptDbs}</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={incFullRoot} onChange={(e) => setIncFullRoot(e.target.checked)} disabled={busy} />
            <span className="grow">{t.sbOptFullRoot}</span>
            {inspect && <span className="dim small mono">~{formatBytes(inspect.full_root_bytes)}</span>}
          </label>
          {incFullRoot && <div className="sb-warn">{t.sbFullRootWarn}</div>}
          <label className="field">
            <span>{t.sbCustomPaths}</span>
            <input
              className="input mono"
              placeholder={t.sbCustomPh}
              value={customPaths}
              onChange={(e) => setCustomPaths(e.target.value)}
              disabled={busy || incFullRoot}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={encryptArch}
              onChange={(e) => setEncryptArch(e.target.checked)}
              disabled={busy}
            />
            <span>{t.sbEncrypt}</span>
          </label>
          {encryptArch && (
            <div className="row">
              <input
                className="input grow"
                type="password"
                placeholder={t.sbArchPwPh}
                value={archPw}
                onChange={(e) => setArchPw(e.target.value)}
                disabled={busy}
              />
              <input
                className="input grow"
                type="password"
                placeholder={t.sbArchPwRepPh}
                value={archPw2}
                onChange={(e) => setArchPw2(e.target.value)}
                disabled={busy}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="sb-opts">
          <div className="sb-warn">{t.sbRestoreWarn}</div>
          <div className="row" style={{ alignItems: "center" }}>
            <button type="button" className="btn btn-secondary" onClick={pickArchive} disabled={busy}>
              <IconUpload size={14} /> {t.sbPickArchive}
            </button>
            <span className="dim small mono grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {restoreFile ? restoreFile.split(/[\\/]/).pop() : t.sbNoArchive}
            </span>
          </div>
          {restoreIsEnc && (
            <label className="field">
              <span>{t.sbArchEncryptedTag}</span>
              <input
                className="input"
                type="password"
                placeholder={t.sbArchPwPh}
                value={restoreArchPw}
                onChange={(e) => setRestoreArchPw(e.target.value)}
                disabled={busy}
              />
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={installPkgs}
              onChange={(e) => setInstallPkgs(e.target.checked)}
              disabled={busy}
            />
            <span>{t.sbInstallPkgs}</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={restoreDbs}
              onChange={(e) => setRestoreDbs(e.target.checked)}
              disabled={busy}
            />
            <span>{t.sbRestoreDbs}</span>
          </label>
        </div>
      )}

      {warnMsg && <div className="sb-warn">{warnMsg}</div>}

      {event && (
        <div className="sb-progress">
          <div className="sftp-transfer-top">
            <span className="sftp-transfer-label">{event.message}</span>
            {event.total > 0 && (
              <span className="dim small mono">
                {formatBytes(event.transferred)} / {formatBytes(event.total)} ({pct}%)
              </span>
            )}
          </div>
          <div className="sftp-bar">
            <div
              className="sftp-bar-fill"
              style={{ width: `${event.phase === "done" ? 100 : event.total > 0 ? pct : 35}%` }}
            />
          </div>
        </div>
      )}

      {err && <div className="form-error">{err}</div>}
    </Modal>
  );
}
