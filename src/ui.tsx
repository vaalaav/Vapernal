import { useEffect, useState, type ReactNode } from "react";
import { useI18n, type Dict, type Lang } from "./i18n";
import { IconX } from "./icons";

/* ---------------- Toasts ---------------- */

type ToastKind = "info" | "success" | "error";
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

let toastSeq = 1;
const listeners = new Set<(t: ToastItem[]) => void>();
let toasts: ToastItem[] = [];

function emit() {
  listeners.forEach((l) => l([...toasts]));
}

export function toast(text: string, kind: ToastKind = "info", ms = 3800) {
  const id = toastSeq++;
  toasts = [...toasts, { id, text, kind }];
  emit();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }, ms);
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    listeners.add(setItems);
    return () => {
      listeners.delete(setItems);
    };
  }, []);
  return (
    <div className="toaster">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Modal ---------------- */

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 440,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" style={{ width }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} title={t.close}>
            <IconX />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------- Confirm ---------------- */

export function Confirm({
  title,
  text,
  confirmText,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  text: ReactNode;
  confirmText?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onCancel}>
            {t.cancel}
          </button>
          <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} onClick={onConfirm} autoFocus>
            {confirmText ?? t.confirm}
          </button>
        </>
      }
    >
      <div className="muted-text">{text}</div>
    </Modal>
  );
}

/* ---------------- Flag ---------------- */

export function Flag({ code, size = 18 }: { code: string; size?: number }) {
  if (!code) return null;
  return (
    <span
      className={`fi fi-${code.toLowerCase()} flag`}
      style={{ width: Math.round(size * 1.333), height: size }}
    />
  );
}

/* ---------------- Time ---------------- */

export function relTime(ts: number | null, t: Dict, lang: Lang): string {
  if (!ts) return t.never;
  const diff = Date.now() / 1000 - ts;
  if (diff < 60) return t.justNow;
  if (diff < 3600) return t.minAgo(Math.floor(diff / 60));
  if (diff < 86400) return t.hourAgo(Math.floor(diff / 3600));
  if (diff < 86400 * 30) return t.dayAgo(Math.floor(diff / 86400));
  return new Date(ts * 1000).toLocaleDateString(lang === "en" ? "en-US" : "ru-RU");
}
