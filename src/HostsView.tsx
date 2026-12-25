import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { countryName } from "./countries";
import { CountrySelect } from "./CountrySelect";
import { useI18n, type Dict, type Lang } from "./i18n";
import {
  IconArchive,
  IconCloud,
  IconColumns,
  IconCopy,
  IconEdit,
  IconFolder,
  IconGlobe,
  IconGrid,
  IconKey,
  IconList,
  IconPlay,
  IconPlus,
  IconSearch,
  IconServer,
  IconSortAsc,
  IconSortDesc,
  IconX,
} from "./icons";
import type { GroupKey, ServerSummary, SortKey } from "./types";
import { Flag, relTime } from "./ui";

type ViewMode = "grid" | "table";
type ColId = "name" | "host" | "provider" | "country" | "tags" | "expires_at" | "last_connected" | "actions";

interface ColPref {
  id: ColId;
  visible: boolean;
}

const COLS_KEY = "vapernal.tableCols";
const WIDTHS_KEY = "vapernal.tableWidths";
const DEFAULT_COLS: ColPref[] = [
  { id: "actions", visible: true },
  { id: "provider", visible: true },
  { id: "country", visible: true },
  { id: "host", visible: true },
  { id: "tags", visible: true },
  { id: "expires_at", visible: true },
  { id: "name", visible: false },
  { id: "last_connected", visible: false },
];

function loadWidths(): Partial<Record<ColId, number>> {
  try {
    const raw = JSON.parse(localStorage.getItem(WIDTHS_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}

function loadCols(): ColPref[] {
  try {
    const raw = JSON.parse(localStorage.getItem(COLS_KEY) || "");
    if (!Array.isArray(raw)) return DEFAULT_COLS;
    const valid = new Set(DEFAULT_COLS.map((c) => c.id));
    const seen = new Set<ColId>();
    const out: ColPref[] = [];
    for (const item of raw) {
      if (item && valid.has(item.id) && !seen.has(item.id)) {
        seen.add(item.id);
        out.push({ id: item.id, visible: item.visible !== false });
      }
    }
    for (const d of DEFAULT_COLS) {
      if (!seen.has(d.id)) out.push(d);
    }
    if (!out.some((c) => c.visible)) out[0].visible = true;
    return out;
  } catch {
    return DEFAULT_COLS;
  }
}

interface ViewPrefs {
  sort: SortKey;
  dir: "asc" | "desc";
  group: GroupKey;
  view: ViewMode;
}

const PREFS_KEY = "vapernal.view";

function loadPrefs(): ViewPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "");
    return {
      sort: p.sort ?? "expires_at",
      dir: p.dir ?? "asc",
      group: p.group ?? "none",
      view: p.view === "grid" ? "grid" : "table",
    };
  } catch {
    return { sort: "expires_at", dir: "asc", group: "none", view: "table" };
  }
}

function displayName(s: ServerSummary) {
  return s.name || s.host;
}

/** Сравнение: пустые значения всегда в конце, независимо от направления */
function cmpStr(a: string, b: string, dir: number, coll: Intl.Collator) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return coll.compare(a, b) * dir;
}

function cmpNum(a: number | null, b: number | null, dir: number) {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return (a - b) * dir;
}

function parseIpv4(host: string): number[] | null {
  const m = host.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const octs = m.slice(1).map(Number);
  return octs.every((n) => n >= 0 && n <= 255) ? octs : null;
}

/** Сравнение адресов: IPv4 — по числам октетов, остальное — естественно; IPv4 идут перед доменами при asc */
function cmpHost(a: string, b: string, dir: number, coll: Intl.Collator) {
  const ia = parseIpv4(a);
  const ib = parseIpv4(b);
  if (ia && ib) {
    for (let i = 0; i < 4; i++) {
      if (ia[i] !== ib[i]) return (ia[i] - ib[i]) * dir;
    }
    return 0;
  }
  if (ia && !ib) return -1 * dir;
  if (!ia && ib) return 1 * dir;
  return coll.compare(a, b) * dir;
}

function formatExpiry(
  iso: string | null,
  t: Dict
): { text: string; tone: "normal" | "warn" | "danger" } | null {
  if (!iso) return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { text: iso, tone: "normal" };
  const text = `${m[3]}.${m[2]}.${m[1]}`;
  const exp = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((exp.getTime() - today.getTime()) / 86400000);
  if (days < 0) return { text: `${text} (${t.expExpired})`, tone: "danger" };
  if (days < 3) return { text: `${text} (${days === 0 ? t.expToday : t.expDays(days)})`, tone: "warn" };
  return { text, tone: "normal" };
}

function sortServers(list: ServerSummary[], key: SortKey, dirS: "asc" | "desc", lang: Lang, coll: Intl.Collator) {
  const dir = dirS === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let r = 0;
    switch (key) {
      case "name":
        r = coll.compare(displayName(a), displayName(b)) * dir;
        break;
      case "host":
        r = cmpHost(a.host, b.host, dir, coll) || (a.port - b.port) * dir;
        break;
      case "provider":
        r = cmpStr(a.provider, b.provider, dir, coll);
        break;
      case "country":
        r = cmpStr(countryName(a.country, lang), countryName(b.country, lang), dir, coll);
        break;
      case "expires_at":
        r = cmpStr(a.expires_at ?? "", b.expires_at ?? "", dir, coll);
        break;
      case "last_connected":
        // «Сначала недавние» при desc
        r = cmpNum(a.last_connected, b.last_connected, dir);
        break;
      case "created_at":
        r = cmpNum(a.created_at, b.created_at, dir);
        break;
    }
    return r || coll.compare(displayName(a), displayName(b));
  });
}

export function HostsView({
  servers,
  navLeft,
  navRight,
  onConnect,
  onSftp,
  onBackup,
  onEdit,
  onNew,
  onDuplicate,
}: {
  servers: ServerSummary[];
  navLeft?: ReactNode;
  navRight?: ReactNode;
  onConnect: (id: string) => void;
  onSftp: (id: string) => void;
  onBackup: (s: ServerSummary) => void;
  onEdit: (id: string) => void;
  onNew: () => void;
  onDuplicate: (id: string) => void;
}) {
  const { lang, t } = useI18n();
  const coll = useMemo(() => new Intl.Collator(lang, { sensitivity: "base", numeric: true }), [lang]);
  const sortLabels: Record<SortKey, string> = {
    name: t.sortName,
    host: t.sortHost,
    provider: t.sortProvider,
    country: t.sortCountry,
    expires_at: t.sortExpires,
    last_connected: t.sortLast,
    created_at: t.sortCreated,
  };
  const groupLabels: Record<GroupKey, string> = {
    none: t.groupNone,
    provider: t.groupProvider,
    country: t.groupCountry,
  };

  const [prefs, setPrefs] = useState<ViewPrefs>(loadPrefs);
  const [cols, setCols] = useState<ColPref[]>(loadCols);
  const [widths, setWidths] = useState<Partial<Record<ColId, number>>>(loadWidths);
  const [colsOpen, setColsOpen] = useState(false);
  const colsRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [fProvider, setFProvider] = useState("");
  const [fCountry, setFCountry] = useState("");

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  useEffect(() => {
    localStorage.setItem(COLS_KEY, JSON.stringify(cols));
  }, [cols]);

  useEffect(() => {
    localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths));
  }, [widths]);

  const startResize = (e: React.PointerEvent, cid: ColId) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).parentElement;
    if (!th) return;
    const startX = e.clientX;
    const startW = th.getBoundingClientRect().width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(60, Math.min(800, Math.round(startW + (ev.clientX - startX))));
      setWidths((prev) => ({ ...prev, [cid]: next }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("is-resizing");
    };
    document.body.classList.add("is-resizing");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  useEffect(() => {
    if (!colsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (colsRef.current && !colsRef.current.contains(e.target as Node)) setColsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setColsOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [colsOpen]);

  const colLabels: Record<ColId, string> = {
    name: t.thName,
    host: t.thAddress,
    provider: t.thProvider,
    country: t.thCountry,
    tags: t.thTags,
    expires_at: t.thExpires,
    last_connected: t.thConnected,
    actions: t.thActions,
  };

  const visibleCols = useMemo(() => cols.filter((c) => c.visible).map((c) => c.id), [cols]);

  const toggleCol = (id: ColId) => {
    setCols((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target?.visible && prev.filter((c) => c.visible).length <= 1) return prev;
      return prev.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c));
    });
  };

  const moveCol = (idx: number, delta: -1 | 1) => {
    setCols((prev) => {
      const j = idx + delta;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  };

  const providers = useMemo(
    () => [...new Set(servers.map((s) => s.provider).filter(Boolean))].sort(coll.compare),
    [servers, coll]
  );
  const countries = useMemo(() => [...new Set(servers.map((s) => s.country).filter(Boolean))], [servers]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = servers.filter((x) => {
      if (fProvider && x.provider !== fProvider) return false;
      if (fCountry && x.country !== fCountry) return false;
      if (!s) return true;
      return (
        x.name.toLowerCase().includes(s) ||
        x.host.toLowerCase().includes(s) ||
        x.username.toLowerCase().includes(s) ||
        x.provider.toLowerCase().includes(s) ||
        countryName(x.country, lang).toLowerCase().includes(s) ||
        x.tags.some((tg) => tg.toLowerCase().includes(s)) ||
        x.notes.toLowerCase().includes(s)
      );
    });
    return sortServers(list, prefs.sort, prefs.dir, lang, coll);
  }, [servers, q, fProvider, fCountry, prefs.sort, prefs.dir, lang, coll]);

  const groups = useMemo(() => {
    if (prefs.group === "none") return [{ key: "", label: "", items: filtered }];
    const map = new Map<string, ServerSummary[]>();
    for (const s of filtered) {
      const k = prefs.group === "provider" ? s.provider : s.country;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(s);
    }
    const label = (k: string) => (prefs.group === "provider" ? k : countryName(k, lang));
    const keys = [...map.keys()].sort((a, b) => {
      if (!a) return 1;
      if (!b) return -1;
      const r = coll.compare(label(a), label(b));
      // при сортировке по тому же полю учитываем направление
      return prefs.sort === prefs.group && prefs.dir === "desc" ? -r : r;
    });
    return keys.map((k) => ({
      key: k,
      label: k ? label(k) : prefs.group === "provider" ? t.providerNone : t.countryNone,
      items: map.get(k)!,
    }));
  }, [filtered, prefs, lang, coll, t.providerNone, t.countryNone]);

  const hasFilters = !!(q || fProvider || fCountry);

  const toggleSort = (key: SortKey) => {
    setPrefs((p) =>
      p.sort === key ? { ...p, dir: p.dir === "asc" ? "desc" : "asc" } : { ...p, sort: key, dir: "asc" }
    );
  };

  const sortArrow = (key: SortKey) =>
    prefs.sort === key ? <span className="th-arrow">{prefs.dir === "asc" ? "▲" : "▼"}</span> : null;

  return (
    <div className="hosts">
      <div className="hosts-toolbar">
        {navLeft}
        <div className="search">
          <IconSearch size={15} />
          <input
            placeholder={t.searchPh}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button className="icon-btn sm" onClick={() => setQ("")}>
              <IconX size={13} />
            </button>
          )}
        </div>
        <button className="btn btn-primary" onClick={onNew}>
          <IconPlus size={16} /> {t.newServer}
        </button>
        {navRight}
      </div>

      <div className="hosts-filters">
        <select
          className="input select"
          value={prefs.sort}
          onChange={(e) => setPrefs({ ...prefs, sort: e.target.value as SortKey })}
        >
          {(Object.keys(sortLabels) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {sortLabels[k]}
            </option>
          ))}
        </select>
        <button
          className="icon-btn bordered"
          title={prefs.dir === "asc" ? t.sortAsc : t.sortDesc}
          onClick={() => setPrefs({ ...prefs, dir: prefs.dir === "asc" ? "desc" : "asc" })}
        >
          {prefs.dir === "asc" ? <IconSortAsc /> : <IconSortDesc />}
        </button>
        <select
          className="input select"
          value={prefs.group}
          onChange={(e) => setPrefs({ ...prefs, group: e.target.value as GroupKey })}
        >
          {(Object.keys(groupLabels) as GroupKey[]).map((k) => (
            <option key={k} value={k}>
              {groupLabels[k]}
            </option>
          ))}
        </select>

        <div className="sep" />

        <select className="input select" value={fProvider} onChange={(e) => setFProvider(e.target.value)}>
          <option value="">{t.allProviders}</option>
          {providers.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <div className="w-country">
          <CountrySelect
            value={fCountry}
            onChange={setFCountry}
            placeholder={t.allCountries}
            allowEmptyLabel={t.allCountries}
            restrictTo={countries}
            compact
          />
        </div>
        {hasFilters && (
          <button
            className="link-btn"
            onClick={() => {
              setQ("");
              setFProvider("");
              setFCountry("");
            }}
          >
            {t.reset}
          </button>
        )}
        <div className="grow" />
        <span className="dim small">
          {filtered.length === servers.length
            ? t.countAll(servers.length)
            : t.countFiltered(filtered.length, servers.length)}
        </span>
        {prefs.view === "table" && (
          <div className="cols-wrap" ref={colsRef}>
            <button
              type="button"
              className={`icon-btn bordered ${colsOpen ? "active-ico" : ""}`}
              title={t.colsBtn}
              onClick={() => setColsOpen((v) => !v)}
            >
              <IconColumns size={15} />
            </button>
            {colsOpen && (
              <div className="cols-pop">
                <div className="cols-pop-head">
                  <span>{t.colsBtn}</span>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setCols(DEFAULT_COLS);
                      setWidths({});
                    }}
                  >
                    {t.colsReset}
                  </button>
                </div>
                <div className="cols-list">
                  {cols.map((c, i) => (
                    <div key={c.id} className="cols-item">
                      <label className="cols-check">
                        <input
                          type="checkbox"
                          checked={c.visible}
                          onChange={() => toggleCol(c.id)}
                        />
                        <span>{colLabels[c.id]}</span>
                      </label>
                      <div className="cols-arrows">
                        <button
                          type="button"
                          className="col-mv"
                          title={t.colUp}
                          disabled={i === 0}
                          onClick={() => moveCol(i, -1)}
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          className="col-mv"
                          title={t.colDown}
                          disabled={i === cols.length - 1}
                          onClick={() => moveCol(i, 1)}
                        >
                          ▼
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <div className="view-toggle" role="group">
          <button
            type="button"
            className={prefs.view === "grid" ? "active" : ""}
            title={t.viewGrid}
            onClick={() => setPrefs({ ...prefs, view: "grid" })}
          >
            <IconGrid size={15} />
          </button>
          <button
            type="button"
            className={prefs.view === "table" ? "active" : ""}
            title={t.viewTable}
            onClick={() => setPrefs({ ...prefs, view: "table" })}
          >
            <IconList size={15} />
          </button>
        </div>
      </div>

      <div className="hosts-scroll">
        {servers.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">
              <IconServer size={40} />
            </div>
            <h3>{t.noServersTitle}</h3>
            <p>{t.noServersText}</p>
            <button className="btn btn-primary" onClick={onNew}>
              <IconPlus size={16} /> {t.addServer}
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty">
            <h3>{t.notFoundTitle}</h3>
            <p>{t.notFoundText}</p>
          </div>
        ) : (
          groups.map((g) => (
            <div key={g.key || "_all"} className="group">
              {prefs.group !== "none" && (
                <div className="group-head">
                  {prefs.group === "country" ? (
                    g.key ? <Flag code={g.key} size={14} /> : <IconGlobe size={15} />
                  ) : (
                    <IconCloud size={15} />
                  )}
                  <span>{g.label}</span>
                  <span className="group-count">{g.items.length}</span>
                </div>
              )}
              {prefs.view === "grid" ? (
                <div className="grid">
                  {g.items.map((s) => (
                    <HostCard
                      key={s.id}
                      s={s}
                      onConnect={() => onConnect(s.id)}
                      onSftp={() => onSftp(s.id)}
                      onBackup={() => onBackup(s)}
                      onEdit={() => onEdit(s.id)}
                      onDuplicate={() => onDuplicate(s.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="htable-wrap">
                  <table className={`htable ${Object.keys(widths).length ? "has-widths" : ""}`}>
                    <thead>
                      <tr>
                        {visibleCols.map((cid) => {
                          const sortable = cid !== "tags" && cid !== "actions";
                          const w = widths[cid];
                          return (
                            <th
                              key={cid}
                              className={`${sortable ? "sortable" : ""} ${cid === "actions" ? "col-actions" : ""}`}
                              style={w ? { width: w, minWidth: w, maxWidth: w } : undefined}
                              onClick={sortable ? () => toggleSort(cid as SortKey) : undefined}
                            >
                              {cid === "actions" ? "" : colLabels[cid]}
                              {sortable ? sortArrow(cid as SortKey) : null}
                              <span
                                className="col-resizer"
                                onPointerDown={(e) => startResize(e, cid)}
                                onClick={(e) => e.stopPropagation()}
                              />
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {g.items.map((s) => (
                        <HostRow
                          key={s.id}
                          s={s}
                          cols={visibleCols}
                          widths={widths}
                          onConnect={() => onConnect(s.id)}
                          onSftp={() => onSftp(s.id)}
                          onBackup={() => onBackup(s)}
                          onEdit={() => onEdit(s.id)}
                          onDuplicate={() => onDuplicate(s.id)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function HostCard({
  s,
  onConnect,
  onSftp,
  onBackup,
  onEdit,
  onDuplicate,
}: {
  s: ServerSummary;
  onConnect: () => void;
  onSftp: () => void;
  onBackup: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const { lang, t } = useI18n();
  const exp = formatExpiry(s.expires_at, t);
  return (
    <div className="card" onDoubleClick={onConnect} title={t.dblClickHint}>
      <div className="card-icon">
        {s.country ? <Flag code={s.country} size={22} /> : <IconServer size={22} />}
      </div>
      <div className="card-main">
        <div className="card-title">
          {displayName(s)}
          {s.auth_type === "key" && <IconKey size={12} className="dim" />}
        </div>
        <div className="card-sub mono">
          {s.username}@{s.host}
          {s.port !== 22 ? `:${s.port}` : ""}
        </div>
        <div className="card-meta">
          {s.provider && <span className="chip chip-provider">{s.provider}</span>}
          {s.country && <span className="chip">{countryName(s.country, lang)}</span>}
          {exp && (
            <span className={`chip chip-exp-${exp.tone}`}>
              {t.cardUntil} {exp.text}
            </span>
          )}
          {s.tags.map((tg) => (
            <span key={tg} className="chip chip-tag">
              #{tg}
            </span>
          ))}
        </div>
        <div className="card-time">
          {t.cardConnected} {relTime(s.last_connected, t, lang)}
        </div>
      </div>
      <div className="card-actions">
        <button className="act-btn act-connect" title={t.actConnect} onClick={onConnect}>
          <IconPlay size={14} fill="currentColor" stroke="none" />
        </button>
        <button className="act-btn act-sftp" title={t.actSftp} onClick={onSftp}>
          <IconFolder size={14} fill="currentColor" stroke="none" />
        </button>
        <button className="act-btn act-edit" title={t.actEdit} onClick={onEdit}>
          <IconEdit size={13} strokeWidth={2.2} />
        </button>
        <button className="act-btn act-backup" title={t.actBackup} onClick={onBackup}>
          <IconArchive size={13} strokeWidth={2.1} />
        </button>
        <button className="act-btn act-dup" title={t.actDuplicate} onClick={onDuplicate}>
          <IconCopy size={13} strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}

function HostRow({
  s,
  cols,
  widths,
  onConnect,
  onSftp,
  onBackup,
  onEdit,
  onDuplicate,
}: {
  s: ServerSummary;
  cols: ColId[];
  widths: Partial<Record<ColId, number>>;
  onConnect: () => void;
  onSftp: () => void;
  onBackup: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const { lang, t } = useI18n();
  const exp = formatExpiry(s.expires_at, t);
  const cellStyle = (cid: ColId) => {
    const w = widths[cid];
    return w ? { width: w, minWidth: w, maxWidth: w } : undefined;
  };
  const renderCell = (cid: ColId) => {
    switch (cid) {
      case "name":
        return (
          <td key={cid} className="hcell-name" style={cellStyle(cid)}>
            <div className="hcell-name-in">
              <span className="hrow-ico">
                {s.country ? <Flag code={s.country} size={14} /> : <IconServer size={15} />}
              </span>
              <span className="hrow-title">{displayName(s)}</span>
              {s.auth_type === "key" && <IconKey size={12} className="dim" />}
            </div>
          </td>
        );
      case "host":
        return (
          <td key={cid} className="mono dim" style={cellStyle(cid)}>
            {s.username}@{s.host}
            {s.port !== 22 ? `:${s.port}` : ""}
          </td>
        );
      case "provider":
        return (
          <td key={cid} style={cellStyle(cid)}>
            {s.provider ? (
              <span className="chip chip-provider">{s.provider}</span>
            ) : (
              <span className="dim">—</span>
            )}
          </td>
        );
      case "country":
        return (
          <td key={cid} style={cellStyle(cid)}>
            {s.country ? (
              <span className="hcell-country">
                <Flag code={s.country} size={12} /> {countryName(s.country, lang)}
              </span>
            ) : (
              <span className="dim">—</span>
            )}
          </td>
        );
      case "tags":
        return (
          <td key={cid} style={cellStyle(cid)}>
            <div className="hcell-tags">
              {s.tags.map((tg) => (
                <span key={tg} className="chip chip-tag">
                  #{tg}
                </span>
              ))}
            </div>
          </td>
        );
      case "expires_at":
        return (
          <td key={cid} className="nowrap" style={cellStyle(cid)}>
            {exp ? <span className={`exp-text exp-${exp.tone}`}>{exp.text}</span> : <span className="dim">—</span>}
          </td>
        );
      case "last_connected":
        return (
          <td key={cid} className="dim small nowrap" style={cellStyle(cid)}>
            {relTime(s.last_connected, t, lang)}
          </td>
        );
      case "actions":
        return (
          <td key={cid} className="col-actions" style={cellStyle(cid)}>
            <div className="hrow-actions">
              <button className="act-btn act-sm act-connect" title={t.actConnect} onClick={onConnect}>
                <IconPlay size={12} fill="currentColor" stroke="none" />
              </button>
              <button className="act-btn act-sm act-sftp" title={t.actSftp} onClick={onSftp}>
                <IconFolder size={12} fill="currentColor" stroke="none" />
              </button>
              <button className="act-btn act-sm act-edit" title={t.actEdit} onClick={onEdit}>
                <IconEdit size={12} strokeWidth={2.2} />
              </button>
              <button className="act-btn act-sm act-backup" title={t.actBackup} onClick={onBackup}>
                <IconArchive size={12} strokeWidth={2.1} />
              </button>
              <button className="act-btn act-sm act-dup" title={t.actDuplicate} onClick={onDuplicate}>
                <IconCopy size={12} strokeWidth={2} />
              </button>
            </div>
          </td>
        );
    }
  };
  return (
    <tr className="hrow" onDoubleClick={onConnect} title={t.dblClickHint}>
      {cols.map(renderCell)}
    </tr>
  );
}
