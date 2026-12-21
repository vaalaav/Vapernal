import { useEffect, useMemo, useRef, useState } from "react";
import { getCountries, countryName } from "./countries";
import { useI18n } from "./i18n";
import { IconChevronDown, IconGlobe, IconSearch } from "./icons";
import { Flag } from "./ui";

export function CountrySelect({
  value,
  onChange,
  placeholder,
  allowEmptyLabel,
  restrictTo,
  compact,
}: {
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
  allowEmptyLabel?: string;
  restrictTo?: string[];
  compact?: boolean;
}) {
  const { lang, t } = useI18n();
  const emptyLbl = allowEmptyLabel ?? t.notSpecified;
  const ph = placeholder ?? t.notSpecified;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const list = useMemo(() => {
    const all = getCountries(lang);
    const src = restrictTo ? all.filter((c) => restrictTo.includes(c.code)) : all;
    const s = q.trim().toLowerCase();
    const filtered = s
      ? src.filter((c) => c.name.toLowerCase().includes(s) || c.code.toLowerCase() === s)
      : src;
    return [{ code: "", name: emptyLbl }, ...filtered];
  }, [q, restrictTo, emptyLbl, lang]);

  useEffect(() => setHi(0), [q, open]);

  const pick = (code: string) => {
    onChange(code);
    setOpen(false);
    setQ("");
  };

  useEffect(() => {
    const el = listRef.current?.children[hi] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [hi]);

  return (
    <div className={`csel ${compact ? "csel-compact" : ""}`} ref={ref}>
      <button type="button" className="input csel-btn" onClick={() => setOpen(!open)}>
        {value ? <Flag code={value} size={14} /> : <IconGlobe size={15} className="dim" />}
        <span className={value ? "" : "dim"}>{value ? countryName(value, lang) : ph}</span>
        <IconChevronDown size={14} className="csel-chev" />
      </button>
      {open && (
        <div className="csel-pop">
          <div className="csel-search">
            <IconSearch size={14} />
            <input
              autoFocus
              placeholder={t.searchCountry}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHi((h) => Math.min(h + 1, list.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHi((h) => Math.max(h - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (list[hi]) pick(list[hi].code);
                } else if (e.key === "Escape") {
                  e.stopPropagation();
                  setOpen(false);
                }
              }}
            />
          </div>
          <div className="csel-list" ref={listRef}>
            {list.map((c, i) => (
              <div
                key={c.code || "_none"}
                className={`csel-item ${i === hi ? "hi" : ""} ${c.code === value ? "sel" : ""}`}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(c.code);
                }}
              >
                {c.code ? <Flag code={c.code} size={13} /> : <IconGlobe size={14} className="dim" />}
                <span>{c.name}</span>
                {c.code && <span className="csel-code">{c.code}</span>}
              </div>
            ))}
            {list.length === 1 && <div className="csel-empty">{t.noCountries}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
