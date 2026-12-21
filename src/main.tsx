import React from "react";
import ReactDOM from "react-dom/client";
import "flag-icons/css/flag-icons.min.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import { I18nProvider } from "./i18n";
import { ThemeProvider } from "./theme";

// Отключаем стандартное контекстное меню браузера (кроме полей ввода)
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea")) return;
  e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </React.StrictMode>
);
