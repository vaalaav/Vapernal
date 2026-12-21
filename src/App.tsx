import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg } from "./api";
import { HostEditor } from "./HostEditor";
import { HostsView } from "./HostsView";
import { IconLock, IconServer, IconSettings } from "./icons";
import { LockScreen } from "./LockScreen";
import { SettingsView } from "./SettingsView";
import { TerminalTab } from "./TerminalTab";
import { TitleBar, type TabInfo } from "./TitleBar";
import type { ServerSummary, VaultStatus } from "./types";
import { Confirm, Toaster, toast } from "./ui";

interface SessionTab extends TabInfo {
  serverId: string;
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
  const [servers, setServers] = useState<ServerSummary[]>([]);
  const [page, setPage] = useState<"hosts" | "settings">("hosts");
  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [active, setActive] = useState<string>("home");
  const [editor, setEditor] = useState<{ id: string | null } | null>(null);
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
    setTabs((t) => [...t, { id, serverId, title: srv ? srv.name || srv.host : "SSH", status: "connecting" }]);
    setActive(id);
    // обновим «последнее подключение» через пару секунд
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
      toast("Создана копия сервера", "success");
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

  return (
    <>
      <TitleBar tabs={tabs} activeId={active} onSelect={setActive} onCloseTab={closeTab} showHome />
      <div className="body">
        <div className="home" style={{ display: active === "home" ? "flex" : "none" }}>
          <nav className="sidebar">
            <button className={`nav ${page === "hosts" ? "active" : ""}`} onClick={() => setPage("hosts")}>
              <IconServer size={18} />
              <span>Серверы</span>
              <span className="nav-count">{servers.length}</span>
            </button>
            <button className={`nav ${page === "settings" ? "active" : ""}`} onClick={() => setPage("settings")}>
              <IconSettings size={18} />
              <span>Настройки</span>
            </button>
            <div className="grow" />
            <button
              className="nav"
              onClick={() => (tabs.length ? setConfirmLock(true) : doLock())}
              title="Заблокировать хранилище"
            >
              <IconLock size={18} />
              <span>Заблокировать</span>
            </button>
          </nav>
          <main className="content">
            {page === "hosts" ? (
              <HostsView
                servers={servers}
                onConnect={connect}
                onEdit={(id) => setEditor({ id })}
                onNew={() => setEditor({ id: null })}
                onDuplicate={duplicate}
              />
            ) : (
              <SettingsView onImported={reload} serverCount={servers.length} />
            )}
          </main>
        </div>

        {tabs.map((t) => (
          <TerminalTab
            key={t.id}
            serverId={t.serverId}
            title={t.title}
            active={active === t.id}
            onStatus={(s) => setTabStatus(t.id, s)}
            onClose={() => closeTab(t.id)}
          />
        ))}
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
                  { id: tabId, serverId: id, title: srv ? srv.name || srv.host : "SSH", status: "connecting" },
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

      {confirmLock && (
        <Confirm
          title="Заблокировать хранилище?"
          text={`Все открытые SSH-сессии (${tabs.length}) будут закрыты.`}
          confirmText="Заблокировать"
          onCancel={() => setConfirmLock(false)}
          onConfirm={doLock}
        />
      )}
    </>
  );
}
