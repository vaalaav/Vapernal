import { useEffect, useMemo, useState } from "react";
import { countryName } from "./countries";
import { CountrySelect } from "./CountrySelect";
import {
  IconCloud,
  IconCopy,
  IconEdit,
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
      sort: p.sort ?? "name",
      dir: p.dir ?? "asc",
      group: p.group ?? "none",
      view: p.view === "table" ? "table" : "grid",
    };
  } catch {
    return { sort: "name", dir: "asc", group: "none", view: "grid" };
  }
}

const SORT_LABELS: Record<SortKey, string> = {
  name: "По имени",
  host: "По адресу (IP)",
  provider: "По провайдеру",
  country: "По стране",
  expires_at: "По дате окончания",
  last_connected: "По последнему подключению",
  created_at: "По дате добавления",
};

const GROUP_LABELS: Record<GroupKey, string> = {
  none: "Без группировки",
  provider: "Группы: провайдер",
  country: "Группы: страна",
};

const coll = new Intl.Collator("ru", { sensitivity: "base", numeric: true });

function displayName(s: ServerSummary) {
  return s.name || s.host;
}

/** Сравнение: пустые значения всегда в конце, независимо от направления */
function cmpStr(a: string, b: string, dir: number) {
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
function cmpHost(a: string, b: string, dir: number) {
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

function formatExpiry(iso: string | null): { text: string; tone: "normal" | "warn" | "danger" } | null {
  if (!iso) return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return { text: iso, tone: "normal" };
  const text = `${m[3]}.${m[2]}.${m[1]}`;
  const exp = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((exp.getTime() - today.getTime()) / 86400000);
  if (days < 0) return { text: `${text} (истёк)`, tone: "danger" };
  if (days < 3) return { text: `${text} (${days === 0 ? "сегодня" : `${days} дн`})`, tone: "warn" };
  return { text, tone: "normal" };
}

function sortServers(list: ServerSummary[], key: SortKey, dirS: "asc" | "desc") {
  const dir = dirS === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let r = 0;
    switch (key) {
      case "name":
        r = coll.compare(displayName(a), displayName(b)) * dir;
        break;
      case "host":
        r = cmpHost(a.host, b.host, dir) || (a.port - b.port) * dir;
        break;
      case "provider":
        r = cmpStr(a.provider, b.provider, dir);
        break;
      case "country":
        r = cmpStr(countryName(a.country), countryName(b.country), dir);
        break;
      case "expires_at":
        r = cmpStr(a.expires_at ?? "", b.expires_at ?? "", dir);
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
  onConnect,
  onEdit,
  onNew,
  onDuplicate,
}: {
  servers: ServerSummary[];
  onConnect: (id: string) => void;
  onEdit: (id: string) => void;
  onNew: () => void;
  onDuplicate: (id: string) => void;
}) {
  const [prefs, setPrefs] = useState<ViewPrefs>(loadPrefs);
  const [q, setQ] = useState("");
  const [fProvider, setFProvider] = useState("");
  const [fCountry, setFCountry] = useState("");

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  const providers = useMemo(
    () => [...new Set(servers.map((s) => s.provider).filter(Boolean))].sort(coll.compare),
    [servers]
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
        countryName(x.country).toLowerCase().includes(s) ||
        x.tags.some((t) => t.toLowerCase().includes(s)) ||
        x.notes.toLowerCase().includes(s)
      );
    });
    return sortServers(list, prefs.sort, prefs.dir);
  }, [servers, q, fProvider, fCountry, prefs.sort, prefs.dir]);

  const groups = useMemo(() => {
    if (prefs.group === "none") return [{ key: "", label: "", items: filtered }];
    const map = new Map<string, ServerSummary[]>();
    for (const s of filtered) {
      const k = prefs.group === "provider" ? s.provider : s.country;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(s);
    }
    const label = (k: string) => (prefs.group === "provider" ? k : countryName(k));
    const keys = [...map.keys()].sort((a, b) => {
      if (!a) return 1;
      if (!b) return -1;
      const r = coll.compare(label(a), label(b));
      // при сортировке по тому же полю учитываем направление
      return prefs.sort === prefs.group && prefs.dir === "desc" ? -r : r;
    });
    return keys.map((k) => ({
      key: k,
      label: k ? label(k) : prefs.group === "provider" ? "Провайдер не указан" : "Страна не указана",
      items: map.get(k)!,
    }));
  }, [filtered, prefs]);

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
        <div className="search">
          <IconSearch size={15} />
          <input
            placeholder="Поиск по имени, адресу, провайдеру, стране, тегам…"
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
          <IconPlus size={16} /> Новый сервер
        </button>
      </div>

      <div className="hosts-filters">
        <select
          className="input select"
          value={prefs.sort}
          onChange={(e) => setPrefs({ ...prefs, sort: e.target.value as SortKey })}
        >
          {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABELS[k]}
            </option>
          ))}
        </select>
        <button
          className="icon-btn bordered"
          title={prefs.dir === "asc" ? "По возрастанию" : "По убыванию"}
          onClick={() => setPrefs({ ...prefs, dir: prefs.dir === "asc" ? "desc" : "asc" })}
        >
          {prefs.dir === "asc" ? <IconSortAsc /> : <IconSortDesc />}
        </button>
        <select
          className="input select"
          value={prefs.group}
          onChange={(e) => setPrefs({ ...prefs, group: e.target.value as GroupKey })}
        >
          {(Object.keys(GROUP_LABELS) as GroupKey[]).map((k) => (
            <option key={k} value={k}>
              {GROUP_LABELS[k]}
            </option>
          ))}
        </select>

        <div className="sep" />

        <select className="input select" value={fProvider} onChange={(e) => setFProvider(e.target.value)}>
          <option value="">Все провайдеры</option>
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
            placeholder="Все страны"
            allowEmptyLabel="Все страны"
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
            Сбросить
          </button>
        )}
        <div className="grow" />
        <span className="dim small">
          {filtered.length === servers.length
            ? `${servers.length} серв.`
            : `${filtered.length} из ${servers.length}`}
        </span>
        <div className="view-toggle" role="group" aria-label="Вид списка">
          <button
            type="button"
            className={prefs.view === "grid" ? "active" : ""}
            title="Плитками"
            onClick={() => setPrefs({ ...prefs, view: "grid" })}
          >
            <IconGrid size={15} />
          </button>
          <button
            type="button"
            className={prefs.view === "table" ? "active" : ""}
            title="Таблицей (строками)"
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
            <h3>Пока нет серверов</h3>
            <p>Добавьте первый сервер, чтобы подключаться к нему в один клик.</p>
            <button className="btn btn-primary" onClick={onNew}>
              <IconPlus size={16} /> Добавить сервер
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty">
            <h3>Ничего не найдено</h3>
            <p>Попробуйте изменить поиск или фильтры.</p>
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
                      onEdit={() => onEdit(s.id)}
                      onDuplicate={() => onDuplicate(s.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="htable-wrap">
                  <table className="htable">
                    <thead>
                      <tr>
                        <th className="sortable" onClick={() => toggleSort("name")}>
                          Имя {sortArrow("name")}
                        </th>
                        <th className="sortable" onClick={() => toggleSort("host")}>
                          Адрес {sortArrow("host")}
                        </th>
                        <th className="sortable" onClick={() => toggleSort("provider")}>
                          Провайдер {sortArrow("provider")}
                        </th>
                        <th className="sortable" onClick={() => toggleSort("country")}>
                          Страна {sortArrow("country")}
                        </th>
                        <th>Теги</th>
                        <th className="sortable" onClick={() => toggleSort("expires_at")}>
                          Окончание {sortArrow("expires_at")}
                        </th>
                        <th className="sortable" onClick={() => toggleSort("last_connected")}>
                          Подключение {sortArrow("last_connected")}
                        </th>
                        <th className="col-actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {g.items.map((s) => (
                        <HostRow
                          key={s.id}
                          s={s}
                          onConnect={() => onConnect(s.id)}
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
  onEdit,
  onDuplicate,
}: {
  s: ServerSummary;
  onConnect: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const exp = formatExpiry(s.expires_at);
  return (
    <div className="card" onDoubleClick={onConnect} title="Двойной щелчок — подключиться">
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
          {s.provider && (
            <span className="chip">
              <IconCloud size={11} /> {s.provider}
            </span>
          )}
          {s.country && <span className="chip">{countryName(s.country)}</span>}
          {exp && <span className={`chip chip-exp-${exp.tone}`}>До: {exp.text}</span>}
          {s.tags.map((t) => (
            <span key={t} className="chip chip-tag">
              #{t}
            </span>
          ))}
        </div>
        <div className="card-time">Подключение: {relTime(s.last_connected)}</div>
      </div>
      <div className="card-actions">
        <button className="icon-btn connect" title="Подключиться" onClick={onConnect}>
          <IconPlay size={15} />
        </button>
        <button className="icon-btn" title="Редактировать" onClick={onEdit}>
          <IconEdit size={15} />
        </button>
        <button className="icon-btn" title="Дублировать" onClick={onDuplicate}>
          <IconCopy size={15} />
        </button>
      </div>
    </div>
  );
}

function HostRow({
  s,
  onConnect,
  onEdit,
  onDuplicate,
}: {
  s: ServerSummary;
  onConnect: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const exp = formatExpiry(s.expires_at);
  return (
    <tr className="hrow" onDoubleClick={onConnect} title="Двойной щелчок — подключиться">
      <td className="hcell-name">
        <div className="hcell-name-in">
          <span className="hrow-ico">
            {s.country ? <Flag code={s.country} size={14} /> : <IconServer size={15} />}
          </span>
          <span className="hrow-title">{displayName(s)}</span>
          {s.auth_type === "key" && <IconKey size={12} className="dim" />}
        </div>
      </td>
      <td className="mono dim">
        {s.username}@{s.host}
        {s.port !== 22 ? `:${s.port}` : ""}
      </td>
      <td>
        {s.provider ? (
          <span className="chip">
            <IconCloud size={11} /> {s.provider}
          </span>
        ) : (
          <span className="dim">—</span>
        )}
      </td>
      <td>
        {s.country ? (
          <span className="hcell-country">
            <Flag code={s.country} size={12} /> {countryName(s.country)}
          </span>
        ) : (
          <span className="dim">—</span>
        )}
      </td>
      <td>
        <div className="hcell-tags">
          {s.tags.map((t) => (
            <span key={t} className="chip chip-tag">
              #{t}
            </span>
          ))}
        </div>
      </td>
      <td className="nowrap">
        {exp ? (
          <span className={`exp-text exp-${exp.tone}`}>{exp.text}</span>
        ) : (
          <span className="dim">—</span>
        )}
      </td>
      <td className="dim small nowrap">{relTime(s.last_connected)}</td>
      <td className="col-actions">
        <div className="hrow-actions">
          <button className="icon-btn sm connect" title="Подключиться" onClick={onConnect}>
            <IconPlay size={13} />
          </button>
          <button className="icon-btn sm" title="Редактировать" onClick={onEdit}>
            <IconEdit size={13} />
          </button>
          <button className="icon-btn sm" title="Дублировать" onClick={onDuplicate}>
            <IconCopy size={13} />
          </button>
        </div>
      </td>
    </tr>
  );
}
