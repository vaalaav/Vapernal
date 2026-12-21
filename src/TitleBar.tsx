import { getCurrentWindow } from "@tauri-apps/api/window";
import { IconMinus, IconSquare, IconTerminal, IconX, Logo } from "./icons";

export interface TabInfo {
  id: string;
  title: string;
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
  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="tb-brand" data-tauri-drag-region>
        <Logo size={18} />
        <span data-tauri-drag-region>Vapernal</span>
      </div>
      <div className="tb-tabs" data-tauri-drag-region>
        {showHome && (
          <button
            className={`tb-tab tb-home ${activeId === "home" ? "active" : ""}`}
            onClick={() => onSelect?.("home")}
          >
            Серверы
          </button>
        )}
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`tb-tab ${activeId === t.id ? "active" : ""}`}
            onClick={() => onSelect?.(t.id)}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onCloseTab?.(t.id);
              }
            }}
            title={t.title}
          >
            <span className={`dot dot-${t.status}`} />
            <IconTerminal size={14} />
            <span className="tb-tab-title">{t.title}</span>
            <button
              className="tb-tab-close"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab?.(t.id);
              }}
              title="Закрыть"
            >
              <IconX size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="tb-controls">
        <button onClick={() => win.minimize()} title="Свернуть">
          <IconMinus size={14} />
        </button>
        <button onClick={() => win.toggleMaximize()} title="Развернуть">
          <IconSquare size={12} />
        </button>
        <button className="tb-close" onClick={() => win.close()} title="Закрыть">
          <IconX size={14} />
        </button>
      </div>
    </div>
  );
}
