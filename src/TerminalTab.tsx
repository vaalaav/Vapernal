import { useCallback, useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { api, b64ToBytes, errMsg } from "./api";
import { useI18n } from "./i18n";
import { useTheme } from "./theme";
import { IconLock, IconRefresh, IconX } from "./icons";
import type { SshEvent } from "./types";
import type { TabInfo } from "./TitleBar";

type Status = TabInfo["status"];

const DARK_THEME = {
  background: "#0e1015",
  foreground: "#dfe3ec",
  cursor: "#8b7bff",
  cursorAccent: "#0e1015",
  selectionBackground: "#3a3f6b",
  black: "#1b1f2a",
  red: "#ff5d6c",
  green: "#3ddc97",
  yellow: "#ffc857",
  blue: "#5b9dff",
  magenta: "#b38cff",
  cyan: "#38c6ff",
  white: "#d7dbe6",
  brightBlack: "#5d6578",
  brightRed: "#ff7a87",
  brightGreen: "#6be6b0",
  brightYellow: "#ffd98a",
  brightBlue: "#82b4ff",
  brightMagenta: "#cbb0ff",
  brightCyan: "#7ad8ff",
  brightWhite: "#ffffff",
};

const LIGHT_THEME = {
  background: "#f8f9fc",
  foreground: "#1d2433",
  cursor: "#6c5ce7",
  cursorAccent: "#ffffff",
  selectionBackground: "#cfe0ff",
  black: "#1d2433",
  red: "#d63031",
  green: "#0b875b",
  yellow: "#b7791f",
  blue: "#2563eb",
  magenta: "#7c3aed",
  cyan: "#0284c7",
  white: "#e2e8f0",
  brightBlack: "#64748b",
  brightRed: "#ef4444",
  brightGreen: "#10b981",
  brightYellow: "#d97706",
  brightBlue: "#3b82f6",
  brightMagenta: "#8b5cf6",
  brightCyan: "#06b6d4",
  brightWhite: "#111827",
};

function computeSuggestions(history: string[], buf: string): string[] {
  const q = buf.trimStart();
  if (!q) return [];
  const ql = q.toLowerCase();
  const prefix: string[] = [];
  const contains: string[] = [];
  for (const cmd of history) {
    const cl = cmd.toLowerCase();
    if (cl === ql) continue;
    if (cl.startsWith(ql)) prefix.push(cmd);
    else if (q.length >= 2 && cl.includes(ql)) contains.push(cmd);
    if (prefix.length >= 5) break;
  }
  return [...prefix, ...contains].slice(0, 5);
}

export function TerminalTab({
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
  const { t } = useI18n();
  const { theme } = useTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const tRef = useRef(t);
  tRef.current = t;
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef<string | null>(null);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  const historyRef = useRef<string[]>([]);
  const lineBufRef = useRef<string>("");
  const suggestionsRef = useRef<string[]>([]);

  const [status, setStatusState] = useState<Status>("connecting");
  const [error, setError] = useState("");
  const [needPw, setNeedPw] = useState(false);
  const [pw, setPw] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [typedPrefix, setTypedPrefix] = useState("");

  const syncSuggestions = useCallback((buf: string) => {
    const term = termRef.current;
    if (!term || term.buffer.active.type === "alternate") {
      suggestionsRef.current = [];
      setSuggestions([]);
      setTypedPrefix("");
      return;
    }
    const next = computeSuggestions(historyRef.current, buf);
    suggestionsRef.current = next;
    setSuggestions(next);
    setTypedPrefix(buf.trimStart());
  }, []);

  const acceptSuggestion = useCallback(
    (cmd: string) => {
      const sid = sessionRef.current;
      const term = termRef.current;
      if (!sid || !term) return;
      const buf = lineBufRef.current;
      const trimBuf = buf.trimStart();
      if (trimBuf && cmd.toLowerCase().startsWith(trimBuf.toLowerCase())) {
        const rest = cmd.slice(trimBuf.length);
        if (rest) api.sshWrite(sid, rest).catch(() => {});
      } else {
        const del = "\x7f".repeat(buf.length);
        api.sshWrite(sid, del + cmd).catch(() => {});
      }
      lineBufRef.current = cmd;
      syncSuggestions("");
      term.focus();
    },
    [syncSuggestions]
  );

  const removeSuggestion = useCallback(
    (cmd: string) => {
      historyRef.current = historyRef.current.filter((c) => c !== cmd);
      api
        .historyRemove(cmd)
        .then((updated) => {
          historyRef.current = updated;
          syncSuggestions(lineBufRef.current);
        })
        .catch(() => {});
      syncSuggestions(lineBufRef.current);
      termRef.current?.focus();
    },
    [syncSuggestions]
  );

  const saveCommand = useCallback((raw: string) => {
    const cmd = raw.trim();
    if (cmd.length < 2 || cmd.length > 500) return;
    historyRef.current = [cmd, ...historyRef.current.filter((c) => c !== cmd)].slice(0, 500);
    api
      .historyAdd(cmd)
      .then((updated) => {
        historyRef.current = updated;
      })
      .catch(() => {});
  }, []);

  const setStatus = (s: Status) => {
    setStatusState(s);
    onStatusRef.current(s);
  };

  const connect = async (password: string | null = null) => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    const sid = crypto.randomUUID();
    sessionRef.current = sid;
    lineBufRef.current = "";
    syncSuggestions("");
    setStatus("connecting");
    setError("");
    setNeedPw(false);
    term.write(`\x1b[90m${tRef.current.connectingTo(title)}\x1b[0m\r\n`);

    const ch = new Channel<SshEvent>();
    ch.onmessage = (ev) => {
      if (sessionRef.current !== sid) return;
      if (ev.event === "data") {
        term.write(b64ToBytes(ev.data));
      } else if (ev.event === "closed") {
        sessionRef.current = null;
        lineBufRef.current = "";
        syncSuggestions("");
        setStatus("closed");
        setError(ev.reason ?? "");
        term.write(`\r\n\x1b[90m${tRef.current.connClosedMsg(ev.reason)}\x1b[0m\r\n`);
      }
    };

    try {
      try {
        fit.fit();
      } catch {}
      await api.sshConnect(sid, serverId, term.cols, term.rows, ch, password);
      if (sessionRef.current !== sid) {
        api.sshDisconnect(sid).catch(() => {});
        return;
      }
      setStatus("connected");
      term.focus();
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
        term.write(`\x1b[31m${tRef.current.authFailedTerm}\x1b[0m\r\n`);
      } else {
        setError(m);
        term.write(`\x1b[31m✖ ${m}\x1b[0m\r\n`);
      }
      setStatus("error");
    }
  };

  useEffect(() => {
    api
      .historyList()
      .then((list) => {
        historyRef.current = list;
      })
      .catch(() => {});

    const term = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "Courier New", monospace',
      fontSize: 14,
      lineHeight: 1.15,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback: 10000,
      allowProposedApi: true,
      theme: themeRef.current === "light" ? LIGHT_THEME : DARK_THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current!);
    termRef.current = term;
    fitRef.current = fit;

    const copySel = () => {
      const sel = term.getSelection();
      if (sel) writeText(sel).catch(() => {});
    };

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      // Ctrl+→ — принять первую подсказку из истории
      if (e.ctrlKey && e.code === "ArrowRight" && suggestionsRef.current.length > 0) {
        e.preventDefault();
        acceptSuggestion(suggestionsRef.current[0]);
        return false;
      }
      // Esc — скрыть подсказки (но передать Esc в терминал)
      if (e.key === "Escape" && suggestionsRef.current.length > 0) {
        syncSuggestions("");
      }
      // Ctrl+C при выделении — копировать, иначе отправить ^C
      if (e.ctrlKey && e.code === "KeyC" && (e.shiftKey || term.hasSelection())) {
        copySel();
        if (e.shiftKey) term.clearSelection();
        e.preventDefault();
        return false;
      }
      // Ctrl+V / Ctrl+Shift+V / Shift+Insert — нативная вставка (обрабатывается xterm)
      if ((e.ctrlKey && e.code === "KeyV") || (e.shiftKey && e.code === "Insert")) {
        return false;
      }
      return true;
    });

    // 2. Выделение левой кнопкой мыши — автоматическое копирование в буфер
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (term.hasSelection()) {
        copySel();
      }
    };

    // 3. Правая кнопка мыши — всегда вставка из буфера
    const onCtx = async (e: MouseEvent) => {
      e.preventDefault();
      try {
        const t = await readText();
        if (t && sessionRef.current) term.paste(t);
      } catch {}
    };

    const hostEl = hostRef.current!;
    hostEl.addEventListener("mouseup", onMouseUp);
    hostEl.addEventListener("contextmenu", onCtx);

    const dData = term.onData((d) => {
      const sid = sessionRef.current;
      if (!sid) return;
      api.sshWrite(sid, d).catch(() => {});

      // 1. Отслеживаем вводимую команду (только в основном буфере, не в vim/htop/mc)
      if (term.buffer.active.type === "alternate") {
        lineBufRef.current = "";
        if (suggestionsRef.current.length) syncSuggestions("");
        return;
      }

      if (d.startsWith("\x1b")) {
        // Стрелки, Tab, Home/End и т.п. — сбрасываем буфер подсказок
        lineBufRef.current = "";
        syncSuggestions("");
        return;
      }

      let buf = lineBufRef.current;
      let changed = false;
      for (const ch of d) {
        const code = ch.charCodeAt(0);
        if (ch === "\r" || ch === "\n") {
          if (buf.trim()) saveCommand(buf);
          buf = "";
          changed = true;
        } else if (ch === "\x7f" || ch === "\b") {
          buf = buf.slice(0, -1);
          changed = true;
        } else if (ch === "\x03" || ch === "\x15" || ch === "\x04" || ch === "\t") {
          // Ctrl+C, Ctrl+U, Ctrl+D, Tab
          buf = "";
          changed = true;
        } else if (ch === "\x17") {
          // Ctrl+W — удалить последнее слово
          buf = buf.replace(/\S+\s*$/, "");
          changed = true;
        } else if (code >= 32) {
          buf += ch;
          changed = true;
        }
      }
      if (changed) {
        lineBufRef.current = buf.slice(-500);
        syncSuggestions(lineBufRef.current);
      }
    });

    const dResize = term.onResize(({ cols, rows }) => {
      const sid = sessionRef.current;
      if (sid) api.sshResize(sid, cols, rows).catch(() => {});
    });

    const ro = new ResizeObserver(() => {
      if (hostRef.current && hostRef.current.offsetWidth > 0) {
        try {
          fit.fit();
        } catch {}
      }
    });
    ro.observe(hostEl);

    connect();

    return () => {
      const sid = sessionRef.current;
      sessionRef.current = null;
      if (sid) api.sshDisconnect(sid).catch(() => {});
      ro.disconnect();
      hostEl.removeEventListener("mouseup", onMouseUp);
      hostEl.removeEventListener("contextmenu", onCtx);
      dData.dispose();
      dResize.dispose();
      term.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = theme === "light" ? LIGHT_THEME : DARK_THEME;
    }
  }, [theme]);

  useEffect(() => {
    if (active) {
      // Обновим историю при переключении вкладки (команды, введённые в других вкладках)
      api
        .historyList()
        .then((list) => {
          historyRef.current = list;
        })
        .catch(() => {});
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch {}
        termRef.current?.focus();
      });
    }
  }, [active]);

  const showOverlay = status === "error" || status === "closed";

  return (
    <div className="term-wrap" style={{ display: active ? "flex" : "none" }}>
      <div className="term-host" ref={hostRef} />
      {status === "connecting" && <div className="term-progress" />}
      {status === "connected" && suggestions.length > 0 && (
        <div className="term-suggest">
          {suggestions.map((cmd, i) => {
            const matchesPrefix =
              typedPrefix.length > 0 && cmd.toLowerCase().startsWith(typedPrefix.toLowerCase());
            return (
              <div key={cmd} className={`sugg-pill ${i === 0 ? "primary" : ""}`}>
                <button
                  type="button"
                  className="sugg-text mono"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    acceptSuggestion(cmd);
                  }}
                  title={cmd}
                >
                  {matchesPrefix ? (
                    <>
                      <span className="sugg-match">{cmd.slice(0, typedPrefix.length)}</span>
                      <span>{cmd.slice(typedPrefix.length)}</span>
                    </>
                  ) : (
                    <span>{cmd}</span>
                  )}
                  {i === 0 && <span className="sugg-key">Ctrl+→</span>}
                </button>
                <button
                  type="button"
                  className="sugg-del"
                  title={t.delFromHistory}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeSuggestion(cmd);
                  }}
                >
                  <IconX size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {showOverlay && (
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
    </div>
  );
}
