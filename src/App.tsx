import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg } from "./api";
import { HostEditor } from "./HostEditor";
import { HostsView } from "./HostsView";
import { useI18n } from "./i18n";
import { IconHome, IconLock, IconSettings } from "./icons";
import { LockScreen } from "./LockScreen";
import { ServerBackupModal } from "./ServerBackupModal";
import { SettingsView } from "./SettingsView";
import { SftpTab } from "./SftpTab";
import { TerminalTab } from "./TerminalTab";
import { TitleBar, type TabInfo } from "./TitleBar";
import type { ServerSummary, VaultStatus } from "./types";
import { Confirm, Toaster, toast } from "./ui";

interface SessionTab extends TabInfo {
  serverId: string;
  kind: "ssh" | "sftp";
}

export default function App() {
  const [vault, setVault] = useState<VaultStatus | "loading">("loading");

  const refreshStatus = useCallback(() => {
    api
      .vaultStatus()
      .then(setVault)
      .catch((e) => toast(errMsg(e), "error"));
  }, []);

  useEffect(refreshStatus, [refreshStatus]);

  return (
    <div className="app">
      {vault === "unlocked" ? (
        <Main onLocked={refreshStatus} />
      ) : (
        <>
          <TitleBar />
          {vault !== "loading" && <LockScreen mode={vault} onDone={refreshStatus} />}
        </>
      )}
      <Toaster />
    </div>
  );
}

function Main({ onLocked }: { onLocked: () => void }) {
  const { t } = useI18n();
  const [servers, setServers] = useState<ServerSummary[]>([]);
  const [page, setPage] = useState<"hosts" | "settings">("hosts");
  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [active, setActive] = useState<string>("home");
  const [editor, setEditor] = useState<{ id: string | null } | null>(null);
  const [backupSrv, setBackupSrv] = useState<ServerSummary | null>(null);
  const [confirmLock, setConfirmLock] = useState(false);

  const reload = useCallback(() => {
    api
      .serversList()
      .then(setServers)
      .catch((e) => toast(errMsg(e), "error"));
  }, []);

  useEffect(reload, [reload]);

  const providers = useMemo(
    () => [...new Set(servers.map((s) => s.provider).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru")),
    [servers]
  );

  const connect = (serverId: string) => {
    const srv = servers.find((s) => s.id === serverId);
    const id = crypto.randomUUID();
    setTabs((t) => [...t, { id, serverId, kind: "ssh", title: srv ? srv.name || srv.host : "SSH", status: "connecting" }]);
    setActive(id);
    // обновим «последнее подключение» через пару секунд
    setTimeout(reload, 2500);
  };

  const openSftp = (serverId: string) => {
    const srv = servers.find((s) => s.id === serverId);
    const id = crypto.randomUUID();
    setTabs((t) => [
      ...t,
      { id, serverId, kind: "sftp", title: `${srv ? srv.name || srv.host : "SFTP"}`, status: "connecting" },
    ]);
    setActive(id);
    setTimeout(reload, 2500);
  };

  const closeTab = (id: string) => {
    setTabs((t) => {
      const idx = t.findIndex((x) => x.id === id);
      const next = t.filter((x) => x.id !== id);
      if (active === id) {
        const neighbor = next[idx] ?? next[idx - 1];
        setActive(neighbor ? neighbor.id : "home");
      }
      return next;
    });
  };

  const setTabStatus = useCallback((id: string, status: TabInfo["status"]) => {
    setTabs((t) => t.map((x) => (x.id === id && x.status !== status ? { ...x, status } : x)));
  }, []);

  const duplicate = async (id: string) => {
    try {
      await api.serverDuplicate(id);
      toast(t.serverDuplicated, "success");
      reload();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const doLock = async () => {
    setConfirmLock(false);
    setTabs([]);
    try {
      await api.vaultLock();
    } finally {
      onLocked();
    }
  };

  // Горячие клавиши: Ctrl+Tab / Ctrl+Shift+Tab — переключение вкладок, Ctrl+W — закрыть
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        const ids = ["home", ...tabs.map((t) => t.id)];
        const i = ids.indexOf(active);
        const n = (i + (e.shiftKey ? -1 : 1) + ids.length) % ids.length;
        setActive(ids[n]);
      } else if (e.ctrlKey && e.shiftKey && e.code === "KeyW" && active !== "home") {
        e.preventDefault();
        closeTab(active);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const navLeft = (
    <>
      <button
        type="button"
        className={`nav-ico ${page === "hosts" ? "active" : ""}`}
        onClick={() => setPage("hosts")}
        title={t.navServers}
      >
        <IconHome size={17} />
      </button>
      <button
        type="button"
        className={`nav-ico ${page === "settings" ? "active" : ""}`}
        onClick={() => setPage("settings")}
        title={t.navSettings}
      >
        <IconSettings size={17} />
      </button>
      <div className="tb-sep" />
    </>
  );

  const navRight = (
    <>
      <div className="tb-sep" />
      <button
        type="button"
        className="nav-ico lock-ico"
        onClick={() => (tabs.length ? setConfirmLock(true) : doLock())}
        title={t.lockTitle}
      >
        <IconLock size={17} />
      </button>
    </>
  );

  return (
    <>
      <TitleBar tabs={tabs} activeId={active} onSelect={setActive} onCloseTab={closeTab} showHome />
      <div className="body">
        <div className="home" style={{ display: active === "home" ? "flex" : "none" }}>
          <main className="content">
            {page === "hosts" ? (
              <HostsView
                servers={servers}
                navLeft={navLeft}
                navRight={navRight}
                onConnect={connect}
                onSftp={openSftp}
                onBackup={setBackupSrv}
                onEdit={(id) => setEditor({ id })}
                onNew={() => setEditor({ id: null })}
                onDuplicate={duplicate}
              />
            ) : (
              <>
                <div className="hosts-toolbar settings-topbar">
                  {navLeft}
                  <div className="topbar-title grow">{t.settingsTitle}</div>
                  {navRight}
                </div>
                <SettingsView onImported={reload} serverCount={servers.length} />
              </>
            )}
          </main>
        </div>

        {tabs.map((tab) =>
          tab.kind === "sftp" ? (
            <SftpTab
              key={tab.id}
              serverId={tab.serverId}
              title={tab.title}
              active={active === tab.id}
              onStatus={(s) => setTabStatus(tab.id, s)}
              onClose={() => closeTab(tab.id)}
            />
          ) : (
            <TerminalTab
              key={tab.id}
              serverId={tab.serverId}
              title={tab.title}
              active={active === tab.id}
              onStatus={(s) => setTabStatus(tab.id, s)}
              onClose={() => closeTab(tab.id)}
            />
          )
        )}
      </div>

      {editor && (
        <HostEditor
          serverId={editor.id}
          providers={providers}
          onClose={() => setEditor(null)}
          onSaved={(andConnect, id) => {
            setEditor(null);
            api.serversList().then((list) => {
              setServers(list);
              if (andConnect) {
                const srv = list.find((s) => s.id === id);
                const tabId = crypto.randomUUID();
                setTabs((t) => [
                  ...t,
                  { id: tabId, serverId: id, kind: "ssh", title: srv ? srv.name || srv.host : "SSH", status: "connecting" },
                ]);
                setActive(tabId);
              }
            });
          }}
          onDeleted={() => {
            setEditor(null);
            reload();
          }}
        />
      )}

      {backupSrv && (
        <ServerBackupModal server={backupSrv} onClose={() => setBackupSrv(null)} />
      )}

      {confirmLock && (
        <Confirm
          title={t.confirmLockTitle}
          text={t.confirmLockText(tabs.length)}
          confirmText={t.navLock}
          onCancel={() => setConfirmLock(false)}
          onConfirm={doLock}
        />
      )}
    </>
  );
}
