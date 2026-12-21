import { getCurrentWindow } from "@tauri-apps/api/window";
import pkg from "../package.json";
import { useI18n } from "./i18n";
import { IconFolder, IconMinus, IconSquare, IconTerminal, IconX, Logo } from "./icons";

export interface TabInfo {
  id: string;
  title: string;
  kind?: "ssh" | "sftp";
  status: "connecting" | "connected" | "closed" | "error";
}

export function TitleBar({
  tabs = [],
  activeId,
  onSelect,
  onCloseTab,
  showHome,
}: {
  tabs?: TabInfo[];
  activeId?: string;
  onSelect?: (id: string) => void;
  onCloseTab?: (id: string) => void;
  showHome?: boolean;
}) {
  const win = getCurrentWindow();
  const { t } = useI18n();
  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="tb-brand" data-tauri-drag-region>
        <Logo size={18} />
        <span data-tauri-drag-region>Vapernal</span>
        <span className="tb-ver" data-tauri-drag-region>
          v{pkg.version}
        </span>
      </div>
      <div className="tb-tabs" data-tauri-drag-region>
        {showHome && (
          <button
            className={`tb-tab tb-home ${activeId === "home" ? "active" : ""}`}
            onClick={() => onSelect?.("home")}
          >
            {t.tabServers}
          </button>
        )}
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`tb-tab ${activeId === tab.id ? "active" : ""}`}
            onClick={() => onSelect?.(tab.id)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onCloseTab?.(tab.id);
              }
            }}
            title={tab.title}
          >
            <span className={`dot dot-${tab.status}`} />
            {tab.kind === "sftp" ? <IconFolder size={14} /> : <IconTerminal size={14} />}
            <span className="tb-tab-title">{tab.title}</span>
            <button
              className="tb-tab-close"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab?.(tab.id);
              }}
              title={t.close}
            >
              <IconX size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="tb-controls">
        <button onClick={() => win.minimize()} title={t.winMin}>
          <IconMinus size={14} />
        </button>
        <button onClick={() => win.toggleMaximize()} title={t.winMax}>
          <IconSquare size={12} />
        </button>
        <button className="tb-close" onClick={() => win.close()} title={t.winClose}>
          <IconX size={14} />
        </button>
      </div>
    </div>
  );
}
