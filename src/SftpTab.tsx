import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, errMsg } from "./api";
import { useI18n } from "./i18n";
import {
  IconArrowUp,
  IconColumns,
  IconCopy,
  IconDownload,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconFile,
  IconFolder,
  IconFolderPlus,
  IconHome,
  IconLock,
  IconRefresh,
  IconTrash,
  IconUpload,
  IconX,
} from "./icons";
import type { SftpEntry, TransferProgress } from "./types";
import type { TabInfo } from "./TitleBar";
import { Confirm, Modal, toast } from "./ui";

type Status = TabInfo["status"];
type SortCol = "name" | "size" | "modified";
type PaneSide = "local" | "remote";

const DUAL_KEY = "vapernal.sftp.dual";

function loadDual(): boolean {
  try {
    return localStorage.getItem(DUAL_KEY) !== "0";
  } catch {
    return true;
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parentRemote(path: string): string {
  const p = path.replace(/\/+$/, "");
  if (!p || p === "/") return "/";
  const i = p.lastIndexOf("/");
  if (i <= 0) return "/";
  return p.slice(0, i);
}

function joinRemote(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir.replace(/\/+$/, "")}/${name}`;
}

function joinLocal(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

interface CtxMenuState {
  side: PaneSide;
  x: number;
  y: number;
  entry: SftpEntry | null;
}

export function SftpTab({
  serverId,
  title,
  active,
  onStatus,
  onClose,
}: {
  serverId: string;
  title: string;
  active: boolean;
  onStatus: (s: Status) => void;
  onClose: () => void;
}) {
  const { lang, t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const activeRef = useRef(active);
  activeRef.current = active;
  const sessionRef = useRef<string | null>(null);
  const homeRemoteRef = useRef<string>("/");
  const homeLocalRef = useRef<string>("C:\\");
  const remoteCwdRef = useRef<string>("/");
  const localCwdRef = useRef<string>("C:\\");
  const remotePaneRef = useRef<HTMLDivElement>(null);
  const localPaneRef = useRef<HTMLDivElement>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  const dragRef = useRef<{
    side: PaneSide;
    entry: SftpEntry;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [dragGhost, setDragGhost] = useState<{ name: string; x: number; y: number } | null>(null);

  const [dual, setDual] = useState<boolean>(loadDual);
  const [status, setStatusState] = useState<Status>("connecting");
  const [error, setError] = useState("");
  const [needPw, setNeedPw] = useState(false);
  const [pw, setPw] = useState("");

  // Remote state
  const [rCwd, setRCwd] = useState("/");
  const [rPathInput, setRPathInput] = useState("/");
  const [rEntries, setREntries] = useState<SftpEntry[]>([]);
  const [rLoading, setRLoading] = useState(false);
  const [rHidden, setRHidden] = useState(true);
  const [rSortCol, setRSortCol] = useState<SortCol>("name");
  const [rSortDir, setRSortDir] = useState<"asc" | "desc">("asc");

  // Local state
  const [drives, setDrives] = useState<string[]>([]);
  const [lCwd, setLCwd] = useState("C:\\");
  const [lPathInput, setLPathInput] = useState("C:\\");
  const [lEntries, setLEntries] = useState<SftpEntry[]>([]);
  const [lLoading, setLLoading] = useState(false);
  const [lHidden, setLHidden] = useState(false);
  const [lSortCol, setLSortCol] = useState<SortCol>("name");
  const [lSortDir, setLSortDir] = useState<"asc" | "desc">("asc");

  // Drag-and-drop highlight
  const [dropRemote, setDropRemote] = useState(false);
  const [dropLocal, setDropLocal] = useState(false);
  const [extHoverRemote, setExtHoverRemote] = useState(false);

  // Dialogs & context menu
  const [ctx, setCtx] = useState<CtxMenuState | null>(null);
  const [mkdirSide, setMkdirSide] = useState<PaneSide | null>(null);
  const [mkdirName, setMkdirName] = useState("");
  const [renameTarget, setRenameTarget] = useState<{ side: PaneSide; entry: SftpEntry } | null>(null);
  const [renameName, setRenameName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{ side: PaneSide; entry: SftpEntry } | null>(null);
  const [transfer, setTransfer] = useState<{ label: string; transferred: number; total: number } | null>(null);

  remoteCwdRef.current = rCwd;
  localCwdRef.current = lCwd;

  const toggleDual = () => {
    setDual((v) => {
      const next = !v;
      try {
        localStorage.setItem(DUAL_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const setStatus = (s: Status) => {
    setStatusState(s);
    onStatusRef.current(s);
  };

  const loadRemote = useCallback(async (path: string) => {
    const sid = sessionRef.current;
    if (!sid) return;
    setRLoading(true);
    try {
      const [canon, items] = await api.sftpList(sid, path);
      if (sessionRef.current !== sid) return;
      setRCwd(canon);
      setRPathInput(canon);
      setREntries(items);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setRLoading(false);
    }
  }, []);

  const loadLocal = useCallback(async (path: string) => {
    setLLoading(true);
    try {
      const [canon, items] = await api.localList(path);
      setLCwd(canon);
      setLPathInput(canon);
      setLEntries(items);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setLLoading(false);
    }
  }, []);

  const uploadLocalPaths = useCallback(
    async (paths: string[]) => {
      const sid = sessionRef.current;
      if (!sid || paths.length === 0) return;
      const targetDir = remoteCwdRef.current;
      let anyOk = false;
      for (const lp of paths) {
        const fileName = lp.split(/[\\/]/).pop() || "file";
        const remotePath = joinRemote(targetDir, fileName);
        const ch = new Channel<TransferProgress>();
        ch.onmessage = (p) => {
          setTransfer({
            label: tRef.current.sftpUploading(fileName),
            transferred: p.transferred,
            total: p.total,
          });
        };
        setTransfer({ label: tRef.current.sftpUploading(fileName), transferred: 0, total: 0 });
        try {
          await api.sftpUpload(sid, lp, remotePath, ch);
          toast(tRef.current.sftpUploaded(fileName), "success");
          anyOk = true;
        } catch (e) {
          toast(errMsg(e), "error");
        } finally {
          setTransfer(null);
        }
      }
      if (anyOk) await loadRemote(targetDir);
    },
    [loadRemote]
  );

  const downloadToLocalDir = useCallback(
    async (entry: SftpEntry, localDir: string) => {
      const sid = sessionRef.current;
      if (!sid) return;
      const localPath = joinLocal(localDir, entry.name);
      const ch = new Channel<TransferProgress>();
      ch.onmessage = (p) => {
        setTransfer({
          label: tRef.current.sftpDownloading(entry.name),
          transferred: p.transferred,
          total: p.total,
        });
      };
      setTransfer({ label: tRef.current.sftpDownloading(entry.name), transferred: 0, total: entry.size });
      try {
        await api.sftpDownload(sid, entry.path, localPath, ch);
        toast(tRef.current.sftpDownloaded(entry.name), "success");
        await loadLocal(localDir);
      } catch (e) {
        toast(errMsg(e), "error");
      } finally {
        setTransfer(null);
      }
    },
    [loadLocal]
  );

  const downloadSaveAs = useCallback(async (entry: SftpEntry) => {
    const sid = sessionRef.current;
    if (!sid) return;
    const localPath = await saveDialog({
      title: tRef.current.sftpSaveAs,
      defaultPath: entry.name,
    });
    if (!localPath) return;
    const ch = new Channel<TransferProgress>();
    ch.onmessage = (p) => {
      setTransfer({
        label: tRef.current.sftpDownloading(entry.name),
        transferred: p.transferred,
        total: p.total,
      });
    };
    setTransfer({ label: tRef.current.sftpDownloading(entry.name), transferred: 0, total: entry.size });
    try {
      await api.sftpDownload(sid, entry.path, localPath, ch);
      toast(tRef.current.sftpDownloaded(entry.name), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setTransfer(null);
    }
  }, []);

  const connect = useCallback(
    async (password: string | null = null) => {
      const sid = crypto.randomUUID();
      sessionRef.current = sid;
      setStatus("connecting");
      setError("");
      setNeedPw(false);
      try {
        const initPath = await api.sftpConnect(sid, serverId, password);
        if (sessionRef.current !== sid) {
          api.sftpDisconnect(sid).catch(() => {});
          return;
        }
        homeRemoteRef.current = initPath;
        setStatus("connected");
        await loadRemote(initPath);
      } catch (e) {
        if (sessionRef.current !== sid) return;
        sessionRef.current = null;
        const m = errMsg(e);
        if (m === "NEED_PASSWORD") {
          setNeedPw(true);
          setError("");
        } else if (m.startsWith("AUTH_FAILED")) {
          setNeedPw(true);
          setError(tRef.current.authFailed);
        } else {
          setError(m);
        }
        setStatus("error");
      }
    },
    [serverId, loadRemote]
  );

  // Initial mount: connect SFTP + load local home & drives
  useEffect(() => {
    connect();
    api
      .localDrives()
      .then(setDrives)
      .catch(() => {});
    api
      .localHome()
      .then((h) => {
        homeLocalRef.current = h;
        return loadLocal(h);
      })
      .catch(() => {});
    return () => {
      const sid = sessionRef.current;
      sessionRef.current = null;
      if (sid) api.sftpDisconnect(sid).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native Windows Explorer drag-and-drop via Tauri webview event
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const isOverRemote = (pos?: { x: number; y: number }) => {
      const el = remotePaneRef.current;
      if (!el || !pos) return true;
      const dpr = window.devicePixelRatio || 1;
      const x = pos.x / dpr;
      const y = pos.y / dpr;
      const rect = el.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };

    getCurrentWebview()
      .onDragDropEvent((ev) => {
        if (!activeRef.current || !sessionRef.current) {
          setExtHoverRemote(false);
          return;
        }
        const p = ev.payload;
        if (p.type === "enter" || p.type === "over") {
          setExtHoverRemote(isOverRemote(p.position));
        } else if (p.type === "leave") {
          setExtHoverRemote(false);
        } else if (p.type === "drop") {
          const over = isOverRemote(p.position);
          setExtHoverRemote(false);
          if (over && p.paths && p.paths.length > 0) {
            uploadLocalPaths(p.paths);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, [uploadLocalPaths]);

  // Close context menu on global click / Esc
  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCtx(null);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
    };
  }, [ctx]);

  const sortList = useCallback(
    (entries: SftpEntry[], showHidden: boolean, col: SortCol, dirS: "asc" | "desc") => {
      const list = showHidden ? entries : entries.filter((e) => !e.name.startsWith("."));
      const dir = dirS === "asc" ? 1 : -1;
      return [...list].sort((a, b) => {
        if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
        let r = 0;
        if (col === "name") r = a.name.localeCompare(b.name, lang, { numeric: true, sensitivity: "base" }) * dir;
        else if (col === "size") r = (a.size - b.size) * dir;
        else if (col === "modified") r = ((a.modified ?? 0) - (b.modified ?? 0)) * dir;
        return r || a.name.localeCompare(b.name, lang);
      });
    },
    [lang]
  );

  const visibleRemote = useMemo(
    () => sortList(rEntries, rHidden, rSortCol, rSortDir),
    [rEntries, rHidden, rSortCol, rSortDir, sortList]
  );
  const visibleLocal = useMemo(
    () => sortList(lEntries, lHidden, lSortCol, lSortDir),
    [lEntries, lHidden, lSortCol, lSortDir, sortList]
  );

  const doMkdir = async () => {
    const name = mkdirName.trim();
    if (!mkdirSide || !name) return;
    try {
      if (mkdirSide === "remote") {
        const sid = sessionRef.current;
        if (!sid) return;
        await api.sftpMkdir(sid, joinRemote(rCwd, name));
        toast(t.sftpCreated, "success");
        await loadRemote(rCwd);
      } else {
        await api.localMkdir(joinLocal(lCwd, name));
        toast(t.sftpCreated, "success");
        await loadLocal(lCwd);
      }
      setMkdirSide(null);
      setMkdirName("");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const doRename = async () => {
    const name = renameName.trim();
    if (!renameTarget || !name) return;
    try {
      if (renameTarget.side === "remote") {
        const sid = sessionRef.current;
        if (!sid) return;
        await api.sftpRename(sid, renameTarget.entry.path, joinRemote(rCwd, name));
        toast(t.sftpRenamed, "success");
        await loadRemote(rCwd);
      } else {
        await api.localRename(renameTarget.entry.path, joinLocal(lCwd, name));
        toast(t.sftpRenamed, "success");
        await loadLocal(lCwd);
      }
      setRenameTarget(null);
      setRenameName("");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    const { side, entry } = deleteTarget;
    setDeleteTarget(null);
    try {
      if (side === "remote") {
        const sid = sessionRef.current;
        if (!sid) return;
        await api.sftpDelete(sid, entry.path, entry.is_dir);
        toast(t.sftpDeleted, "success");
        await loadRemote(rCwd);
      } else {
        await api.localDelete(entry.path, entry.is_dir);
        toast(t.sftpDeleted, "success");
        await loadLocal(lCwd);
      }
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const doUploadDialog = async () => {
    if (!sessionRef.current) return;
    const selected = await openDialog({
      title: t.sftpPickFiles,
      multiple: true,
      directory: false,
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    await uploadLocalPaths(paths);
  };

  const openCtxMenu = (e: React.MouseEvent, side: PaneSide, entry: SftpEntry | null) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 220);
    const y = Math.min(e.clientY, window.innerHeight - 260);
    setCtx({ side, x, y, entry });
  };

  const copyPath = (p: string) => {
    writeText(p)
      .then(() => toast(t.sftpPathCopied, "success"))
      .catch(() => {});
  };

  const fmtDate = (ts: number | null) => {
    if (!ts) return "—";
    return new Date(ts * 1000).toLocaleString(lang === "en" ? "en-US" : "ru-RU", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Pointer-based pane-to-pane drag-and-drop (bypasses WebView2 HTML5 DnD conflicts with Tauri)
  const beginRowDrag = (e: React.PointerEvent, side: PaneSide, entry: SftpEntry) => {
    if (e.button !== 0 || entry.is_dir || !dual) return;
    if ((e.target as HTMLElement).closest("button")) return;
    dragRef.current = { side, entry, startX: e.clientX, startY: e.clientY, active: false };
  };

  useEffect(() => {
    const insideEl = (el: HTMLElement | null, x: number, y: number) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.active) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
        d.active = true;
      }
      setDragGhost({ name: d.entry.name, x: e.clientX, y: e.clientY });
      if (d.side === "local") {
        setDropRemote(insideEl(remotePaneRef.current, e.clientX, e.clientY));
        setDropLocal(false);
      } else {
        setDropLocal(insideEl(localPaneRef.current, e.clientX, e.clientY));
        setDropRemote(false);
      }
    };

    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = null;
      setDragGhost(null);
      setDropRemote(false);
      setDropLocal(false);
      if (!d.active) return;

      if (d.side === "local" && insideEl(remotePaneRef.current, e.clientX, e.clientY)) {
        uploadLocalPaths([d.entry.path]);
      } else if (d.side === "remote" && insideEl(localPaneRef.current, e.clientX, e.clientY)) {
        downloadToLocalDir(d.entry, localCwdRef.current);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [uploadLocalPaths, downloadToLocalDir]);

  const pct =
    transfer && transfer.total > 0 ? Math.min(100, Math.round((transfer.transferred / transfer.total) * 100)) : 0;

  const renderSortArrow = (cur: SortCol, target: SortCol, dir: "asc" | "desc") =>
    cur === target ? <span className="th-arrow">{dir === "asc" ? "▲" : "▼"}</span> : null;

  return (
    <div className="sftp-wrap" style={{ display: active ? "flex" : "none" }}>
      <div className={`sftp-split ${dual ? "dual" : "single"}`}>
        {/* ---------------- LOCAL PANE ---------------- */}
        {dual && (
          <div
            ref={localPaneRef}
            className={`sftp-pane ${dropLocal ? "is-drop" : ""}`}
          >
            <div className="sftp-pane-head">
              <span className="sftp-pane-badge">{t.sftpLocal}</span>
              {drives.length > 1 && (
                <select
                  className="input select drive-select"
                  value={drives.find((d) => lCwd.toUpperCase().startsWith(d.toUpperCase())) ?? drives[0]}
                  onChange={(e) => loadLocal(e.target.value)}
                >
                  {drives.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="sftp-toolbar">
              <button
                className="icon-btn bordered"
                title={t.sftpUp}
                onClick={async () => loadLocal(await api.localParent(lCwd))}
              >
                <IconArrowUp size={15} />
              </button>
              <button
                className="icon-btn bordered"
                title={t.sftpHome}
                onClick={() => loadLocal(homeLocalRef.current)}
              >
                <IconHome size={15} />
              </button>
              <form
                className="sftp-path"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (lPathInput.trim()) loadLocal(lPathInput.trim());
                }}
              >
                <input
                  className="input mono"
                  value={lPathInput}
                  onChange={(e) => setLPathInput(e.target.value)}
                />
              </form>
              <button
                className="icon-btn bordered"
                title={t.sftpRefresh}
                disabled={lLoading}
                onClick={() => loadLocal(lCwd)}
              >
                <IconRefresh size={15} />
              </button>
              <button
                className={`icon-btn bordered ${lHidden ? "active-ico" : ""}`}
                title={t.sftpHidden}
                onClick={() => setLHidden((v) => !v)}
              >
                {lHidden ? <IconEye size={15} /> : <IconEyeOff size={15} />}
              </button>
              <button
                className="icon-btn bordered"
                title={t.sftpNewFolder}
                onClick={() => {
                  setMkdirName("");
                  setMkdirSide("local");
                }}
              >
                <IconFolderPlus size={15} />
              </button>
            </div>
            <div className="sftp-body" onContextMenu={(e) => openCtxMenu(e, "local", null)}>
              {lLoading && <div className="term-progress" />}
              {visibleLocal.length === 0 && !lLoading ? (
                <div className="empty">
                  <div className="empty-icon">
                    <IconFolder size={34} />
                  </div>
                  <h3>{t.sftpEmpty}</h3>
                </div>
              ) : (
                <table className="htable sftp-table">
                  <thead>
                    <tr>
                      <th
                        className="sortable"
                        onClick={() =>
                          lSortCol === "name"
                            ? setLSortDir((d) => (d === "asc" ? "desc" : "asc"))
                            : (setLSortCol("name"), setLSortDir("asc"))
                        }
                      >
                        {t.sftpColName} {renderSortArrow(lSortCol, "name", lSortDir)}
                      </th>
                      <th
                        className="sortable col-size"
                        onClick={() =>
                          lSortCol === "size"
                            ? setLSortDir((d) => (d === "asc" ? "desc" : "asc"))
                            : (setLSortCol("size"), setLSortDir("asc"))
                        }
                      >
                        {t.sftpColSize} {renderSortArrow(lSortCol, "size", lSortDir)}
                      </th>
                      <th
                        className="sortable col-date"
                        onClick={() =>
                          lSortCol === "modified"
                            ? setLSortDir((d) => (d === "asc" ? "desc" : "asc"))
                            : (setLSortCol("modified"), setLSortDir("asc"))
                        }
                      >
                        {t.sftpColModified} {renderSortArrow(lSortCol, "modified", lSortDir)}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLocal.map((entry) => (
                      <tr
                        key={entry.path}
                        className="hrow"
                        onPointerDown={(e) => beginRowDrag(e, "local", entry)}
                        onDoubleClick={() =>
                          entry.is_dir ? loadLocal(entry.path) : uploadLocalPaths([entry.path])
                        }
                        onContextMenu={(e) => openCtxMenu(e, "local", entry)}
                      >
                        <td className="hcell-name">
                          <div className="hcell-name-in">
                            <span className={`hrow-ico ${entry.is_dir ? "dir-ico" : "file-ico"}`}>
                              {entry.is_dir ? <IconFolder size={15} /> : <IconFile size={15} />}
                            </span>
                            <span className="hrow-title">{entry.name}</span>
                          </div>
                        </td>
                        <td className="dim small mono nowrap">
                          {entry.is_dir ? "—" : formatBytes(entry.size)}
                        </td>
                        <td className="dim small nowrap">{fmtDate(entry.modified)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {dropLocal && <div className="sftp-drop-hint">{t.sftpDropToDownload}</div>}
            </div>
          </div>
        )}

        {/* ---------------- REMOTE PANE ---------------- */}
        <div
          ref={remotePaneRef}
          className={`sftp-pane ${dropRemote || extHoverRemote ? "is-drop" : ""}`}
        >
          <div className="sftp-pane-head">
            <span className="sftp-pane-badge remote">{t.sftpRemote}: {title}</span>
            <div className="grow" />
            <button
              className={`btn btn-sm ${dual ? "btn-secondary" : "btn-ghost"}`}
              onClick={toggleDual}
              title={t.sftpDualPane}
            >
              <IconColumns size={14} /> {t.sftpDualPane}
            </button>
          </div>
          <div className="sftp-toolbar">
            <button
              className="icon-btn bordered"
              title={t.sftpUp}
              disabled={status !== "connected" || rCwd === "/"}
              onClick={() => loadRemote(parentRemote(rCwd))}
            >
              <IconArrowUp size={15} />
            </button>
            <button
              className="icon-btn bordered"
              title={t.sftpHome}
              disabled={status !== "connected"}
              onClick={() => loadRemote(homeRemoteRef.current)}
            >
              <IconHome size={15} />
            </button>
            <form
              className="sftp-path"
              onSubmit={(e) => {
                e.preventDefault();
                if (rPathInput.trim()) loadRemote(rPathInput.trim());
              }}
            >
              <input
                className="input mono"
                value={rPathInput}
                onChange={(e) => setRPathInput(e.target.value)}
                disabled={status !== "connected"}
              />
            </form>
            <button
              className="icon-btn bordered"
              title={t.sftpRefresh}
              disabled={status !== "connected" || rLoading}
              onClick={() => loadRemote(rCwd)}
            >
              <IconRefresh size={15} />
            </button>
            <button
              className={`icon-btn bordered ${rHidden ? "active-ico" : ""}`}
              title={t.sftpHidden}
              disabled={status !== "connected"}
              onClick={() => setRHidden((v) => !v)}
            >
              {rHidden ? <IconEye size={15} /> : <IconEyeOff size={15} />}
            </button>
            <button
              className="icon-btn bordered"
              title={t.sftpNewFolder}
              disabled={status !== "connected"}
              onClick={() => {
                setMkdirName("");
                setMkdirSide("remote");
              }}
            >
              <IconFolderPlus size={15} />
            </button>
            <button
              className="btn btn-primary btn-sm-h"
              disabled={status !== "connected" || !!transfer}
              onClick={doUploadDialog}
            >
              <IconUpload size={15} /> {t.sftpUpload}
            </button>
          </div>

          <div className="sftp-body" onContextMenu={(e) => openCtxMenu(e, "remote", null)}>
            {rLoading && <div className="term-progress" />}
            {visibleRemote.length === 0 && status === "connected" && !rLoading ? (
              <div className="empty">
                <div className="empty-icon">
                  <IconFolder size={34} />
                </div>
                <h3>{t.sftpEmpty}</h3>
              </div>
            ) : (
              <table className="htable sftp-table">
                <thead>
                  <tr>
                    <th
                      className="sortable"
                      onClick={() =>
                        rSortCol === "name"
                          ? setRSortDir((d) => (d === "asc" ? "desc" : "asc"))
                          : (setRSortCol("name"), setRSortDir("asc"))
                      }
                    >
                      {t.sftpColName} {renderSortArrow(rSortCol, "name", rSortDir)}
                    </th>
                    <th
                      className="sortable col-size"
                      onClick={() =>
                        rSortCol === "size"
                          ? setRSortDir((d) => (d === "asc" ? "desc" : "asc"))
                          : (setRSortCol("size"), setRSortDir("asc"))
                      }
                    >
                      {t.sftpColSize} {renderSortArrow(rSortCol, "size", rSortDir)}
                    </th>
                    <th
                      className="sortable col-date"
                      onClick={() =>
                        rSortCol === "modified"
                          ? setRSortDir((d) => (d === "asc" ? "desc" : "asc"))
                          : (setRSortCol("modified"), setRSortDir("asc"))
                      }
                    >
                      {t.sftpColModified} {renderSortArrow(rSortCol, "modified", rSortDir)}
                    </th>
                    {!dual && <th className="col-perms">{t.sftpColPerms}</th>}
                    <th className="col-actions-sm" />
                  </tr>
                </thead>
                <tbody>
                  {visibleRemote.map((entry) => (
                    <tr
                      key={entry.path}
                      className="hrow"
                      onPointerDown={(e) => beginRowDrag(e, "remote", entry)}
                      onDoubleClick={() =>
                        entry.is_dir
                          ? loadRemote(entry.path)
                          : dual
                            ? downloadToLocalDir(entry, lCwd)
                            : downloadSaveAs(entry)
                      }
                      onContextMenu={(e) => openCtxMenu(e, "remote", entry)}
                    >
                      <td className="hcell-name">
                        <div className="hcell-name-in">
                          <span className={`hrow-ico ${entry.is_dir ? "dir-ico" : "file-ico"}`}>
                            {entry.is_dir ? <IconFolder size={15} /> : <IconFile size={15} />}
                          </span>
                          <span className="hrow-title">{entry.name}</span>
                          {entry.is_symlink && <span className="chip">link</span>}
                        </div>
                      </td>
                      <td className="dim small mono nowrap">
                        {entry.is_dir ? "—" : formatBytes(entry.size)}
                      </td>
                      <td className="dim small nowrap">{fmtDate(entry.modified)}</td>
                      {!dual && <td className="dim small mono nowrap">{entry.permissions}</td>}
                      <td className="col-actions-sm">
                        <div className="hrow-actions">
                          {!entry.is_dir && (
                            <button
                              className="icon-btn sm connect"
                              title={t.sftpDownload}
                              onClick={() => downloadSaveAs(entry)}
                              disabled={!!transfer}
                            >
                              <IconDownload size={13} />
                            </button>
                          )}
                          <button
                            className="icon-btn sm"
                            title={t.sftpRename}
                            onClick={() => {
                              setRenameTarget({ side: "remote", entry });
                              setRenameName(entry.name);
                            }}
                          >
                            <IconEdit size={13} />
                          </button>
                          <button
                            className="icon-btn sm"
                            title={t.delete}
                            onClick={() => setDeleteTarget({ side: "remote", entry })}
                          >
                            <IconTrash size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {(dropRemote || extHoverRemote) && (
              <div className="sftp-drop-hint">{t.sftpDropToUpload}</div>
            )}
          </div>
        </div>
      </div>

      {transfer && (
        <div className="sftp-transfer">
          <div className="sftp-transfer-top">
            <span className="sftp-transfer-label">{transfer.label}</span>
            <span className="dim small mono">
              {formatBytes(transfer.transferred)}
              {transfer.total > 0 ? ` / ${formatBytes(transfer.total)} (${pct}%)` : ""}
            </span>
          </div>
          <div className="sftp-bar">
            <div className="sftp-bar-fill" style={{ width: `${transfer.total > 0 ? pct : 35}%` }} />
          </div>
        </div>
      )}

      {dragGhost && (
        <div className="drag-ghost" style={{ left: dragGhost.x + 14, top: dragGhost.y + 12 }}>
          <IconFile size={14} />
          <span>{dragGhost.name}</span>
        </div>
      )}

      {/* ---------------- CONTEXT MENU ---------------- */}
      {ctx && (
        <div
          className="ctx-menu"
          style={{ left: ctx.x, top: ctx.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {ctx.entry && ctx.entry.is_dir && (
            <button
              onClick={() => {
                const e = ctx.entry!;
                setCtx(null);
                ctx.side === "remote" ? loadRemote(e.path) : loadLocal(e.path);
              }}
            >
              <IconFolder size={14} /> {t.sftpOpen}
            </button>
          )}
          {ctx.entry && !ctx.entry.is_dir && ctx.side === "remote" && (
            <>
              {dual && (
                <button
                  onClick={() => {
                    const e = ctx.entry!;
                    setCtx(null);
                    downloadToLocalDir(e, lCwd);
                  }}
                >
                  <IconDownload size={14} /> {t.sftpDownloadHere}
                </button>
              )}
              <button
                onClick={() => {
                  const e = ctx.entry!;
                  setCtx(null);
                  downloadSaveAs(e);
                }}
              >
                <IconDownload size={14} /> {t.sftpDownload}…
              </button>
            </>
          )}
          {ctx.entry && !ctx.entry.is_dir && ctx.side === "local" && (
            <button
              onClick={() => {
                const e = ctx.entry!;
                setCtx(null);
                uploadLocalPaths([e.path]);
              }}
            >
              <IconUpload size={14} /> {t.sftpUploadHere}
            </button>
          )}
          {ctx.entry && (
            <>
              <button
                onClick={() => {
                  const { side, entry } = ctx;
                  setCtx(null);
                  setRenameTarget({ side, entry: entry! });
                  setRenameName(entry!.name);
                }}
              >
                <IconEdit size={14} /> {t.sftpRename}
              </button>
              <button
                onClick={() => {
                  const p = ctx.entry!.path;
                  setCtx(null);
                  copyPath(p);
                }}
              >
                <IconCopy size={14} /> {t.sftpCopyPath}
              </button>
              <button
                className="danger"
                onClick={() => {
                  const { side, entry } = ctx;
                  setCtx(null);
                  setDeleteTarget({ side, entry: entry! });
                }}
              >
                <IconTrash size={14} /> {t.delete}
              </button>
              <div className="ctx-sep" />
            </>
          )}
          <button
            onClick={() => {
              const side = ctx.side;
              setCtx(null);
              setMkdirName("");
              setMkdirSide(side);
            }}
          >
            <IconFolderPlus size={14} /> {t.sftpNewFolder}
          </button>
          {ctx.side === "remote" && (
            <button
              onClick={() => {
                setCtx(null);
                doUploadDialog();
              }}
            >
              <IconUpload size={14} /> {t.sftpUpload}…
            </button>
          )}
          <button
            onClick={() => {
              const side = ctx.side;
              setCtx(null);
              side === "remote" ? loadRemote(rCwd) : loadLocal(lCwd);
            }}
          >
            <IconRefresh size={14} /> {t.sftpRefresh}
          </button>
        </div>
      )}

      {(status === "error" || status === "closed") && (
        <div className="term-overlay">
          <div className="term-card">
            {needPw ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const p = pw;
                  setPw("");
                  connect(p);
                }}
              >
                <div className="term-card-title">
                  <IconLock size={16} /> {t.pwFor(title)}
                </div>
                {error && <div className="form-error">{error}</div>}
                <input
                  className="input mono"
                  type="password"
                  autoFocus
                  placeholder={t.authPw}
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                />
                <div className="term-card-actions">
                  <button type="button" className="btn btn-ghost" onClick={onClose}>
                    {t.close}
                  </button>
                  <button type="submit" className="btn btn-primary">
                    {t.connectBtn}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="term-card-title">
                  {status === "error" ? t.connFailedTitle : t.connClosedTitle}
                </div>
                {error && <div className="term-card-err">{error}</div>}
                <div className="term-card-actions">
                  <button className="btn btn-ghost" onClick={onClose}>
                    <IconX size={14} /> {t.closeTab}
                  </button>
                  <button className="btn btn-primary" onClick={() => connect()} autoFocus>
                    <IconRefresh size={14} /> {t.reconnect}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {mkdirSide && (
        <Modal
          title={t.sftpNewFolder}
          onClose={() => setMkdirSide(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setMkdirSide(null)}>
                {t.cancel}
              </button>
              <button className="btn btn-primary" disabled={!mkdirName.trim()} onClick={doMkdir}>
                {t.sftpCreate}
              </button>
            </>
          }
        >
          <input
            className="input"
            placeholder={t.sftpFolderName}
            value={mkdirName}
            onChange={(e) => setMkdirName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && mkdirName.trim() && doMkdir()}
            autoFocus
          />
        </Modal>
      )}

      {renameTarget && (
        <Modal
          title={t.sftpRename}
          onClose={() => setRenameTarget(null)}
          footer={
            <>
              <button className="btn btn-ghost" onClick={() => setRenameTarget(null)}>
                {t.cancel}
              </button>
              <button className="btn btn-primary" disabled={!renameName.trim()} onClick={doRename}>
                {t.save}
              </button>
            </>
          }
        >
          <input
            className="input"
            placeholder={t.sftpNewName}
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && renameName.trim() && doRename()}
            autoFocus
          />
        </Modal>
      )}

      {deleteTarget && (
        <Confirm
          title={t.sftpConfirmDelTitle}
          text={
            deleteTarget.entry.is_dir
              ? t.sftpConfirmDelDir(deleteTarget.entry.name)
              : t.sftpConfirmDelFile(deleteTarget.entry.name)
          }
          confirmText={t.delete}
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={doDelete}
        />
      )}
    </div>
  );
}
