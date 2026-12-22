// Beside a dashboard with a layout of its own (its frame runs web/dash/main.ts): a strip over it that says how its
// numbers stand, and Sources, the list of what it draws: each dataset's name, what it's asked, when it answered and its
// rows, to read or to keep as a CSV. While Sources is open, what each dataset feeds is outlined in the dashboard, and a
// click there opens the one behind it. Its filters go in agentbook's address (?env=staging), so a link keeps them.
import { useEffect, useState } from "react";
import { agoText, listText, plural } from "../../lib/format.ts";
import { getApp, useApp } from "../../lib/store.ts";
import type { DatasetSource } from "../../../plugin/shared/dash-page.ts";
import type { ParamValue, Params } from "../../../plugin/shared/filter-rules.ts";
import { Icon } from "../Icon.tsx";
import type { PageRec } from "./pages.ts";

const enc = encodeURIComponent;
// A dataset as its frame tells of it (its `tell`), or a value worked out from others (`calc`).
interface Told {
  id: string;
  title: string;
  description?: string;
  link?: string;
  source?: DatasetSource;
  saved?: { path: string; at?: string };
  fixed?: boolean;
  status: "idle" | "ok" | "loading" | "connect" | "declined" | "error" | "missing";
  message?: string;
  refreshing?: boolean;
  stale?: boolean;
  truncated?: boolean;
  meta?: { label: string; value: string; type?: string }[];
  at?: string | null;
  rows: number | null;
  about?: { name?: string; link?: string | null; notes?: string[] };
  loader?: string;
  calc?: string;
  inputs?: string[];
  value?: string;
}
type Cell = string | number | boolean | null;
interface Rows {
  columns: string[];
  rows: Record<string, Cell>[];
  total: number;
}
export interface DashTold {
  sources: Told[];
  params: Params;
  begins: Params;
  open: boolean;
  at: string | null;
  rows: Record<string, Rows>;
}
const NONE: DashTold = { sources: [], params: {}, begins: {}, open: false, at: null, rows: {} };

/* ---------- its filters, in the address ---------- */

// A filter's value in the address: text as it is, anything else (a number, a list, nothing) as JSON, and text that
// would read as one in quotes.
const inAddress = (v: ParamValue): string => {
  if (typeof v !== "string") return JSON.stringify(v);
  if (!v) return '""';
  try {
    JSON.parse(v);
    return JSON.stringify(v);
  } catch {
    return v;
  }
};
// The address's filters, as its frame opens with them (?f=).
export const filtersIn = (p: PageRec): string => {
  const r = getApp().route;
  const f = r.name === "page" && r.id === p.id ? r.filters : null;
  return f && Object.keys(f).length ? `&f=${enc(JSON.stringify(f))}` : "";
};
function keepFilters(p: PageRec, params: Params, begins: Params) {
  const [path, qs = ""] = location.hash.split("?");
  if (!path.startsWith(`#/pages/${enc(p.id)}`)) return;
  const q = new URLSearchParams(qs);
  for (const [k, v] of Object.entries(params)) {
    if (k === "w" || k === "in" || k === "full") continue;
    if (JSON.stringify(v) === JSON.stringify(begins[k] ?? null)) q.delete(k);
    else q.set(k, inAddress(v));
  }
  const next = `${path}${q.size ? `?${q}` : ""}`;
  if (next !== location.hash) history.replaceState(history.state, "", `${location.pathname}${location.search}${next}`);
}

/* ---------- what its frame says ---------- */

const csvCell = (v: Cell) => (v == null ? "" : /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
function saveCsv(title: string, r: Rows) {
  const text = [r.columns, ...r.rows.map((x) => r.columns.map((c) => x[c] ?? null))].map((l) => l.map(csvCell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", text], { type: "text/csv" }));
  a.download = `${title.replace(/[^\w.\- ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "rows"}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
// What a dashboard's frame said, and how its page speaks to it. `hear(m)`: a message of its.
export function useDash(ref: { current: HTMLIFrameElement | null }, p: PageRec) {
  const [d, set] = useState<DashTold>(NONE);
  const say = (m: object) => ref.current?.contentWindow?.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
  const filters = useApp((s) => (s.route.name === "page" && s.route.id === p.id ? s.route.filters : null));
  // Another link to it, at other filters, while it's open.
  useEffect(() => {
    if (d.sources.length) say({ type: "params", filters: filters || {} });
  }, [filters]);
  const ask = (id: string, all = false) => say({ type: "rows", id, all });
  const go = (id: string | null) => {
    set((x) => ({ ...x, at: id }));
    say({ type: "mark", id: id || "" });
    if (id) ask(id);
  };
  const hear = (m: { type?: string } & Record<string, unknown>) => {
    if (m.type === "dash") {
      const told = m as unknown as { sources: Told[]; params: Params; begins: Params };
      if (!Array.isArray(told.sources)) return;
      keepFilters(p, told.params || {}, told.begins || {});
      return set((x) => {
        // The rows on show, again, once the one they're of answered anew.
        const now = told.sources.find((s) => s.id === x.at);
        const was = x.sources.find((s) => s.id === x.at);
        if (now && JSON.stringify(now) !== JSON.stringify(was)) queueMicrotask(() => ask(now.id));
        return { ...x, sources: told.sources, params: told.params || {}, begins: told.begins || {} };
      });
    }
    if (m.type === "source") {
      const id = String((m.ids as string[] | undefined)?.[0] || "");
      if (id) {
        set((x) => ({ ...x, open: true, at: id }));
        ask(id);
      }
    }
    if (m.type === "rows") {
      const r = m as unknown as Rows & { id: string; all?: boolean };
      if (!Array.isArray(r.rows) || !Array.isArray(r.columns)) return;
      if (r.all) return saveCsv(d.sources.find((s) => s.id === r.id)?.title || r.id, r);
      set((x) => ({ ...x, rows: { ...x.rows, [r.id]: { columns: r.columns, rows: r.rows, total: r.total } } }));
    }
  };
  const open = (on: boolean) => {
    set((x) => ({ ...x, open: on, ...(on ? {} : { at: null }) }));
    say({ type: "marks", on });
  };
  return { d, hear, open, go, ask, say };
}
type Dash = ReturnType<typeof useDash>;

/* ---------- the strip over it, and Sources ---------- */

const KIND = { query: "Query", widget: "Dashboard widget", file: "File", store: "Saved rows", call: "Saved from claude.ai" };
const nameOf = (s: Told) => (s.calc ? "Worked out here" : s.source?.kind === "widget" ? s.about?.name || s.source.widget : s.source?.kind === "query" ? s.about?.name || s.source.source : s.source?.kind === "file" ? s.source.name || s.source.path : s.source?.kind === "call" ? `${s.source.connector}, on claude.ai` : s.source ? KIND[s.source.kind] : "");
const bad = (s: Told) => s.status === "error" || s.status === "missing" || s.status === "connect" || s.status === "declined";
const refreshable = (s: Told) => s.source?.kind === "query" || s.source?.kind === "widget";
const newest = (xs: Told[]) => xs.filter((s) => refreshable(s) && s.at).map((s) => s.at!).sort()[0];

export function DashStrip({ p, dash }: { p: PageRec; dash: Dash }) {
  const { d, open, say } = dash;
  const asked = d.sources.filter((s) => !s.calc && s.status !== "idle");
  const going = asked.filter((s) => s.status === "loading" || s.refreshing);
  const off = asked.filter(bad);
  const canRefresh = asked.some(refreshable);
  const old = asked.filter((s) => s.source?.kind === "call" && s.status === "ok");
  const at = newest(asked);
  const moved = Object.keys(d.params).some((k) => JSON.stringify(d.params[k]) !== JSON.stringify(d.begins[k] ?? null));
  const said = !d.sources.length ? "Loading sources…" : going.length ? `Asking ${listText([...new Set(going.map(nameOf))])}…` : off.length ? `${off[0].title}${off.length > 1 ? ` and ${off.length - 1} more` : ""} failed to load` : at ? `Updated ${agoText(at)}` : old.length ? `Saved from claude.ai${old[0].at ? `, ${agoText(old[0].at)}` : ""}` : "";
  return (
    <div className="ds-strip">
      <span className={`ds-said${off.length && !going.length ? " task-err" : ""}`}>{said}</span>
      {moved ? (
        <button className="btn btn--line btn--sm" type="button" onClick={() => say({ type: "params", filters: {} })}>
          Clear filters
        </button>
      ) : null}
      {canRefresh ? (
        <button className="btn btn--line btn--sm" type="button" aria-label="Refresh" title="Refresh" onClick={() => say({ type: "again" })}>
          <Icon name="sync" />
        </button>
      ) : null}
      <button className="btn btn--line btn--sm ds-open" type="button" aria-expanded={d.open} title="What it draws, and where each number comes from" onClick={() => open(!d.open)}>
        <Icon name="plug" />
        Sources
        {d.sources.length ? <span className="n">{d.sources.length}</span> : null}
      </button>
    </div>
  );
}

const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));
function Asked({ s }: { s: Told }) {
  if (s.calc)
    return (
      <>
        <p className="muted">From {listText(s.inputs || []) || "the page's filters"}.</p>
        <pre className="ds-code">{s.calc}</pre>
      </>
    );
  const x = s.source;
  if (!x) return null;
  if (x.kind === "widget") return <a href={`#/pages/${enc(x.page)}?w=${enc(x.widget)}`}>@{x.page}/{x.widget}</a>;
  const text = x.kind === "query" ? [x.text, ...Object.entries(x.queries || {}).map(([k, q]) => `${k}: ${q}`), x.formula].filter(Boolean).join("\n") : x.kind === "call" ? `${x.tool}\n${asText(x.args)}` : x.path;
  return <pre className="ds-code">{text}</pre>;
}
function One({ s, dash }: { s: Told; dash: Dash }) {
  const on = dash.d.at === s.id;
  const r = dash.d.rows[s.id];
  const when = s.calc ? "" : s.fixed ? "stays as it is" : s.at ? (s.source?.kind === "call" ? `saved ${agoText(s.at)}` : agoText(s.at)) : "";
  const link = s.about?.link || s.link;
  return (
    <li className={`ds-one${on ? " is-on" : ""}${bad(s) ? " is-bad" : ""}`} data-dataset={s.id}>
      <button type="button" aria-expanded={on} onClick={() => dash.go(on ? null : s.id)}>
        <b>{s.title}</b>
        <small>{[nameOf(s), when, s.value ?? (s.rows != null && s.status === "ok" ? plural(s.rows, "row") : "")].filter(Boolean).join(" · ")}</small>
      </button>
      {on ? (
        <div className="ds-more">
          {s.message ? <p className={bad(s) || s.stale ? "task-err" : "muted"}>{s.message}</p> : null}
          {s.description ? <p>{s.description}</p> : null}
          <Asked s={s} />
          {s.loader ? <p className="muted">{s.loader}</p> : null}
          {(s.meta || []).filter((m) => m.type !== "certified").map((m) => (
            <details key={m.label}>
              <summary>{m.label}</summary>
              <pre className="ds-code">{m.value}</pre>
            </details>
          ))}
          {(s.about?.notes || []).map((n) => (
            <p key={n} className="muted">
              {n}
            </p>
          ))}
          {r?.rows.length ? (
            <div className="ds-rows">
              <table>
                <thead>
                  <tr>
                    {r.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.rows.slice(0, 50).map((x, i) => (
                    <tr key={i}>
                      {r.columns.map((c) => (
                        <td key={c}>{x[c] == null ? "" : String(x[c])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="ds-acts">
            {r?.rows.length ? <span className="muted">{r.total > 50 ? `The first 50 of ${plural(r.total, "row")}${s.truncated ? ", which aren't all of them" : ""}` : s.truncated ? "These aren't all of its rows" : plural(r.total, "row")}</span> : null}
            {r?.rows.length ? (
              <button className="btn btn--line btn--sm" type="button" onClick={() => dash.ask(s.id, true)}>
                <Icon name="download" />
                CSV
              </button>
            ) : null}
            {link ? (
              <a className="btn btn--line btn--sm" href={link} target="_blank" rel="noopener noreferrer">
                <Icon name="external" />
                Open
              </a>
            ) : null}
          </p>
        </div>
      ) : null}
    </li>
  );
}
export function DashSources({ dash }: { dash: Dash }) {
  const { d, open } = dash;
  useEffect(() => {
    if (d.at) document.querySelector(`.ds-panel [data-dataset="${CSS.escape(d.at)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [d.at]);
  const groups: [string, Told[]][] = [
    ["", d.sources.filter((s) => !s.calc)],
    ["Worked out from them", d.sources.filter((s) => s.calc)],
  ];
  return (
    <aside className="card ds-panel" aria-label="Sources">
      <h3>
        Sources
        <button className="icon-btn" type="button" aria-label="Close Sources" onClick={() => open(false)}>
          <Icon name="x" />
        </button>
      </h3>
      <p className="muted ds-tip">Click something outlined in the dashboard to see what it's drawn from.</p>
      {groups.map(([name, list]) =>
        list.length ? (
          <section key={name}>
            {name ? <h4>{name}</h4> : null}
            <ul>
              {list.map((s) => (
                <One key={s.id} s={s} dash={dash} />
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </aside>
  );
}
