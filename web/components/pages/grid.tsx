// A page's widgets on it (app.ts widgetCard, widgetGrid): each in its card, with who last changed it and the routine
// that keeps it; narrowed by the page's filters; a widget of its own in a sandboxed frame that hears the page; the
// live routines that run while it's open; and the start and the end of editing it by hand (DashEdit.tsx).
import { DashboardGrid, HtmlPanel } from "@open-relics/react";
import { useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { post } from "../../lib/api.ts";
import { agoText, clock, hue, hueVars } from "../../lib/format.ts";
import { useKept } from "../../lib/frame-store.ts";
import { answerFrame, heightOf, liveFrame, liveFrames, tellFrame, tellStates, themed } from "../../lib/live-frames.ts";
import { setFull } from "../../lib/full.ts";
import { theirsOn, useMayOpen } from "../../lib/open-theirs.ts";
import { setDraft } from "../../lib/hooks.ts";
import { pagePics } from "../../lib/markdown.ts";
import { getApp, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { PageLive, PageRow, Route } from "../../lib/types.ts";
import type { By, Text, Widget, WidgetData } from "../../../plugin/shared/types.ts";
import { AskToOpen } from "../AskToOpen.tsx";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { TalkBtn } from "./comments.tsx";
import { Icon } from "../Icon.tsx";
import { PageTasks } from "../tasks/Lists.tsx";
import { changesOf, filesOf, same, unfinished } from "./dash-files.ts";
import { barHref, byName, dateOf, filterOf, keeperOf, narrowTo, onPageMachine, periodLabel, periodStart, routineEvery, routineName, widgetFilters, WIDTH_COLS } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { beginEdit, changeEdit, dashEdit, editOf, endEdit, getPageUi, newWords, reloadPage, setPageUi, usePageDetail, usePageUi, wordsIn } from "./state.ts";
import { chartSeriesHas, SERIES, WFilter, WidgetBody } from "./widgets.tsx";
import type { ChartData, WidgetAct } from "./widgets.tsx";
import { threadName } from "../../lib/agents.ts";

export function ByAvatar({ p, by, size = "av--xs" }: { p: PageRec; by: By | null | undefined; size?: string }) {
  if (by?.user) return <PersonAvatar who={by.user} size={size} letter={by.user[0].toUpperCase()} />;
  if (by?.routine)
    return (
      <span className={`av ${size} av--rt`} title={`${routineName(p, by.routine)}, a routine`}>
        <Icon name="repeat" />
      </span>
    );
  return <Avatar agent={by?.agent ? onPageMachine(p, by.agent) : null} size={size} />;
}

/* ---------- a page's filters ---------- */

// What a widget shows with the page's filters on it: its data narrowed (a value's own data, its rows, series, x's
// or items that match, or for a time filter, the dates in the period), one tag saying what it's narrowed to, and
// what to say when nothing's left.
export function narrowed(p: PageRec, w: Widget, filters: Record<string, string>): { data: WidgetData; tags: ReactNode[]; empty?: string | null } {
  const d = (w.data || {}) as WidgetData & { per?: Record<string, Record<string, WidgetData>>; match?: Record<string, string> };
  const on = Object.entries(filters).filter(([id]) => id !== w.id);
  if (!on.length || w.type === "filter" || w.type === "html") return { data: d, tags: [] };
  let data = d as ChartData & WidgetData;
  const shows: string[] = [];
  const off: string[] = [];
  let none = false;
  const forValues: string[] = [];
  let inPeriod: string | null = null;
  for (const [id, value] of on) {
    const f = filterOf(p, id);
    const fd = (f?.data || {}) as WidgetData & { kind?: string; all?: string };
    const time = fd.kind === "time";
    const label = time ? periodLabel(value) : value;
    const per = d.per?.[id];
    // A chart of parts, flows or spans has no lines or labels to match on.
    const where = w.type === "chart" && !data.series ? undefined : d.match?.[id];
    // A value matches: the picked one, or for a time filter, a date in the period.
    const since = time ? periodStart(value) : null;
    const is = (x: unknown) => (time ? dateOf(x) >= since : String(x && typeof x === "object" ? ((x as { text?: Text }).text ?? "") : (x ?? "")).trim() === value);
    const series = (data.series || []) as { name?: string; color?: string; values?: (number | null)[] }[];
    if (per && Object.hasOwn(per, value)) data = { ...data, ...per[value] } as typeof data;
    else if (where && w.type === "table") {
      const i = (data.columns || []).indexOf(where);
      if (i >= 0) data = { ...data, rows: (data.rows || []).filter((r) => is(r[i])) };
    } else if (where && w.type === "chart" && where === "series" && !time) {
      const all = series.filter((x) => chartSeriesHas(x as never));
      data = { ...data, series: all.map((x, i) => ({ ...x, color: x.color || (all.length > 1 ? SERIES[i % SERIES.length] : undefined) })).filter((x) => x.name === value) as ChartData["series"] };
    } else if (where && w.type === "chart" && where === "x" && data.x) {
      const keep = (data.x || []).map((x, i) => (is(x) ? i : -1)).filter((i) => i >= 0);
      data = { ...data, x: keep.map((i) => data.x[i]), series: series.map((x) => ({ ...x, values: keep.map((i) => x.values?.[i] ?? null) })) as ChartData["series"] };
    } else if (where && (w.type === "list" || w.type === "options")) data = { ...data, items: (data.items || []).filter((it) => is((it as Record<string, unknown>)[where])) };
    else if (!per) {
      off.push(fd.all || (time ? "All time" : "All"));
      continue;
    }
    const left = (data.series || []) as { name?: string }[];
    none ||= (per && !Object.hasOwn(per, value) && !where) || (!!where && ((w.type === "table" && !data.rows?.length) || (w.type === "chart" && (!left.length || (!!data.x && !data.x.length) || !left.some((x) => chartSeriesHas(x as never)))) || ((w.type === "list" || w.type === "options") && !data.items?.length)));
    if (time) inPeriod = label;
    else forValues.push(value);
    shows.push(label);
  }
  // Nothing left: "Nothing for erp-sync in the last 24 hours."
  const empty = none ? `Nothing${forValues.length ? ` for ${forValues.join(", ")}` : ""}${inPeriod ? (inPeriod === "Today" ? " today" : ` in the ${inPeriod.replace(/^Last /, "last ")}`) : ""}.` : null;
  // One tag says what it shows: what it's narrowed to (and, on hover, what it isn't narrowed by), or that it's all.
  const tags = shows.length
    ? [
        <span key="on" className="wg-tag wg-tag--on" title={`Narrowed to ${shows.join(", ")}${off.length ? `; ${off.join(", ").toLowerCase()}` : ""}`}>
          {shows.join(" · ")}
        </span>,
      ]
    : off.length
      ? [
          <span key="off" className="wg-tag" title="Doesn't follow these filters">
            {off.join(" · ")}
          </span>,
        ]
      : [];
  return { data: data as WidgetData, tags, empty };
}
// Filters on that no filter widget shows (one an html widget set): what they are, and taking them off.
export function NarrowBar({ p, filters }: { p: PageRec; filters: Record<string, string> }) {
  const loose = Object.entries(filters).filter(([id]) => !filterOf(p, id));
  if (!loose.length) return null;
  return (
    <div className="nf-bar">
      <Icon name="funnel" />
      <span>Narrowed to</span>
      {loose.map(([id, v]) => (
        <button key={id} className="btn btn--sm btn--line" type="button" title="Show all again" onClick={() => narrowTo(p, id, null)}>
          <b>{v}</b>
          <Icon name="x" />
        </button>
      ))}
    </div>
  );
}

/* ---------- live widgets: a page's live routines run while it's open ---------- */

// A live routine (schedule "live") runs while its page is open: when you open it, every so often while it stays
// open and the tab shows, and when its filters change, with them as its inputs. What it returns shows on its
// widgets here, and isn't a version. live[page]: { key (the filters asked for), asked, busy, routines }.
const liveRoutines = (p: PageRec | undefined) => (p?.routines || []).filter((r) => r.every?.kind === "live" && r.on && r.live_v);
const liveKey = (p: PageRec, r: Route) => JSON.stringify(widgetFilters(p, r));
const setLive = (id: string, o: Partial<PageLive>) => setPageUi((s) => ({ live: { ...s.live, [id]: { ...s.live[id], ...o } } }));
async function loadLive(p: PageRec) {
  const filters = widgetFilters(p);
  const key = JSON.stringify(filters);
  setLive(p.id, { busy: true, asked: Date.now(), want: key });
  const res = await post<{ routines?: PageLive["routines"] }>(`/api/pages/${encodeURIComponent(p.id)}/live`, { filters }).catch(() => null);
  setLive(p.id, { busy: false });
  if (!res?.ok || getPageUi().live[p.id]?.want !== key) return;
  setLive(p.id, { key, routines: res.data.routines || [] });
}
// It asks when the page opens and when its filters change, wherever the tab is; again every so often only while
// the tab shows.
export function useLivePoll(id: string) {
  useEffect(() => {
    const tick = () => {
      const r = getApp().route;
      if (r.name !== "page" || r.tab !== "page" || r.id !== id) return;
      const p = (getApp().data?.pages || []).find((x) => x.id === id) as unknown as PageRec | undefined;
      const rs = liveRoutines(p);
      const L = getPageUi().live[p.id];
      // What's edited stands still, but for the first answer an artifact's page needs.
      if (!rs.length || (editOf(p) && (L || p.kind !== "artifact"))) return;
      const every = Math.min(...rs.map((x) => x.every.everyMs));
      if (!L || (!L.busy && (L.want !== liveKey(p, r) || (document.visibilityState === "visible" && Date.now() - L.asked >= every)))) loadLive(p);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [id]);
}
// What a live routine last returned for a widget, for the filters on the page now: { data, at, routine, failed }.
function liveOf(p: PageRec, w: Widget, L: PageLive | undefined = getPageUi().live[p.id], r: Route = getApp().route) {
  if (!L?.routines || L.key !== liveKey(p, r)) return null;
  for (const x of L.routines) {
    const got = (x.widgets || []).find((y) => y.id === w.id);
    if (got || (x.keeps || []).includes(w.id)) return { data: got?.data || null, at: x.at, routine: x, failed: !x.ok || !!x.failed, error: x.error };
  }
  return null;
}
// Its chip: live, and how fresh; updating, while the filters it was asked for changed; or failing.
function LiveChip({ p, w, got }: { p: PageRec; w: Widget; got: ReturnType<typeof liveOf> }) {
  const r = (p.routines || []).find((x) => x.every?.kind === "live" && x.on && x.live_v && x.keeps.includes(w.id));
  if (!r) return null;
  const every = Math.round(r.every.everyMs / 1000);
  if (!got)
    return (
      <span className="wg-live is-wait" title={`${r.name} runs while this page is open, every ${every} s`}>
        <i />
        Live · updating
      </span>
    );
  if (got.failed)
    return (
      <span className="wg-live is-bad" title={`${got.error || "It failed"}. It shows what it last got.`}>
        <i />
        Live · failed
      </span>
    );
  return (
    <span className="wg-live" title={`${r.name} got this ${agoText(got.at)}, and runs every ${every} s while this page is open`}>
      <i />
      Live
    </span>
  );
}

/* ---------- a widget of its own: an html widget, in a sandboxed frame ---------- */

// What each frame on the page now was last told of it.
const told = new WeakMap<HTMLIFrameElement, string>();
// A widget of its own, in its frame: it loads the widget's code from the page's own address, and only runs scripts.
// `latest`: the page as it is, where what you set in it is kept. `self`: its own data, when that isn't the page's to say
// (a panel's answer).
interface WFrameProps {
  p: PageRec;
  w: Widget;
  latest?: boolean;
  self?: unknown;
  height?: number;
  // What's typed in it so far, while it's edited: the server has that by this name.
  draft?: string;
}
export function WFrame(x: WFrameProps) {
  const on = theirsOn("page", x.p);
  if (!useMayOpen(on)) return <AskToOpen on={on!} who={x.p.owner} what="widget" />;
  return <HtmlPanel panel={x.w} data={{ height: 160, ...x.w.data, data: x.self }} host={{
    renderFrame: (frame) => frame.kind === "live" && <WFrameOpen {...x} self={frame.data} height={frame.height} />,
  }} />;
}
function WFrameOpen(x: WFrameProps) {
  const { p, w } = x;
  const key = `${p.id}/${w.id}`;
  const src = `/api/pages/${encodeURIComponent(p.id)}/frame/${encodeURIComponent(w.id)}${x.draft ? `?draft=${x.draft}` : w.v ? `?v=${w.v}` : ""}`;
  const kept = useKept(key);
  const [gone, setGone] = useState("");
  // Its document went away while it's on the page: its code opened something else in its place.
  if (gone === src) return <p className="muted">Widget stopped after a redirect.</p>;
  if (kept === undefined) return <div className="wg-frame" style={{ height: `${heightOf(key, 160)}px` }} />;
  return <WIframe key={src} {...x} src={src} name={kept} gone={() => setGone(src)} />;
}
// One while its page is edited. `was`: it as it's saved, if it is (a panel's code is in its shape). With other code or
// data than that, it's a draft, which gets an address first.
export function DraftFrame({ p, was, id, title, data, self }: { p: PageRec; was?: Widget; id: string; title: string; data: WidgetData; self?: unknown }) {
  const code = (d: WidgetData) => [d.html || "", d.css || "", d.js || "", d.data ?? null];
  const saved = was?.type === "html" && same(code((was.query ? was.shape : was.data) as WidgetData), code(data)) ? was : null;
  const said = saved ? "" : JSON.stringify({ title, data });
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (!said) return;
    let on = true;
    void post<{ draft: string }>(`/api/pages/${encodeURIComponent(p.id)}/frame`, JSON.parse(said)).then((r) => on && r.ok && setDraft(r.data.draft));
    return () => void (on = false);
  }, [p.id, said]);
  if (saved) return <WFrame p={p} w={saved} latest={false} self={self} />;
  const w = { id, type: "html", title, data } as Widget;
  return draft ? <WFrame p={p} w={w} latest={false} draft={draft} self={self} /> : <div className="wg-frame" style={{ height: `${data.height || 160}px` }} />;
}
// The frame itself, made once for an address, with the theme agentbook had and what it keeps in this browser as they were
// then: it hears of a change after.
const owns = new WeakMap<HTMLIFrameElement, () => unknown>();
function WIframe({ p, w, latest = true, self, height, src, name, gone }: WFrameProps & { src: string; name: string; gone: () => void }) {
  const key = `${p.id}/${w.id}`;
  const ref = useRef<HTMLIFrameElement>(null);
  const [made] = useState(() => ({ src: themed(src), name, height: heightOf(key, height || 160) }));
  const now = useRef(self);
  now.current = self;
  useEffect(() => {
    const f = ref.current!;
    owns.set(f, () => now.current);
    return liveFrame(f, {
      key,
      stores: latest,
      state: latest ? () => pageNow(p.id)?.states?.[w.id] : undefined,
      stateUrl: latest && p.can_edit && !p.archived ? `/api/pages/${encodeURIComponent(p.id)}/state/${encodeURIComponent(w.id)}` : null,
      hear: (m) => {
        if (m.type === "ready") return tellFrames(f);
        if (m.type === "query") return void frameQuery(f, m);
        if (m.type === "leaving") return gone();
        if (m.type === "ask") return askPage(p.id, String(m.text || "").trim().slice(0, 4000));
        const r = getApp().route;
        const at = pageNow(p.id);
        if (m.type === "filter" && at && r.name === "page" && r.id === p.id && !editOf(at) && /^[\w-]{1,40}$/.test(String(m.id))) narrowTo(at, String(m.id), m.value == null || m.value === "" ? null : String(m.value).slice(0, 80));
      },
    });
  }, [latest, p.can_edit, p.archived]);
  // Its own data changed: a panel answered again.
  useEffect(() => {
    if (self !== undefined) tellFrames(ref.current);
  }, [self]);
  return <iframe ref={ref} className="wg-frame" sandbox="allow-scripts" name={made.name} data-page={p.id} data-wid={w.id} src={made.src} title={w.title || "Widget"} style={{ height: `${made.height}px` }} />;
}
const pageNow = (pid: string) => (getApp().data?.pages || []).find((x) => x.id === pid) as unknown as PageRec | undefined;
// What a widget of its own knows of its page: the filters on it, and its widgets (their data, not their code),
// as you see them, live ones as they were last got. It's told when it starts and when any of that changes.
function frameState(pid: string) {
  const r = getApp().route;
  const p = (getApp().data?.pages || []).find((x) => x.id === pid) as unknown as PageRec | undefined;
  if (!p || r.name !== "page" || r.id !== p.id) return null;
  const ui = getPageUi();
  const ed = dashEdit(editOf(p));
  const at = r.tab === "at" && ui.at?.page === p.id && ui.at.snapshot ? ui.at.snapshot.widgets : null;
  const now = (w: Widget) => (!at && !ed && liveOf(p, w)?.data) || w.data;
  const widgets = (ed?.widgets || at || p.widgets).map((w) => ({ id: w.id, type: w.type, title: w.title || "", data: w.type === "html" ? { data: (now(w) as { data?: unknown })?.data ?? null } : now(w) }));
  const filters = ed ? Object.fromEntries(Object.entries(ed.params).filter((x): x is [string, string] => typeof x[1] === "string")) : widgetFilters(p, r);
  const by = ed ? { ...p, widgets: ed.widgets } : p;
  const ranges = Object.fromEntries(Object.entries(filters).filter(([id]) => (filterOf(by, id)?.data as { kind?: string })?.kind === "time").map(([id, v]) => [id, { from: new Date(periodStart(v)).toISOString(), to: new Date().toISOString() }]));
  const L = ui.live[p.id];
  return { key: `${p.version}|${at ? r.v : ""}|${ed ? `edit ${ed.n}` : ""}|${JSON.stringify(filters)}|${L?.key === liveKey(p, r) && L.routines ? JSON.stringify(L.routines.map((x) => x.at)) : ""}`, filters, ranges, widgets };
}
// Tell the frames on the page what's new, or one frame (that just started) all of it; and each, what was set in it
// elsewhere.
export function tellFrames(to: HTMLIFrameElement | null = null) {
  tellStates();
  for (const f of liveFrames()) {
    if ((to && f !== to) || !f.dataset.wid) continue;
    const st = frameState(f.dataset.page!);
    if (!st || (!to && told.get(f) === st.key)) continue;
    told.set(f, st.key);
    // Its own data: a panel's answer, or what a live routine last got.
    const self = owns.get(f)?.() ?? (st.widgets.find((w) => w.id === f.dataset.wid)?.data as { data?: unknown })?.data;
    tellFrame(f, { type: "page", filters: st.filters, ranges: st.ranges, widgets: st.widgets, self: self ?? null });
  }
}
// agentbook.query(params) in a widget of its own: the live routine that keeps it runs with those params (and the
// page's filters), and its answer is the widget's data as it returned it. Only on the page as it is.
async function frameQuery(f: HTMLIFrameElement, m: { id?: unknown; params?: unknown }) {
  const r = getApp().route;
  const reply = (x: { data?: unknown; error?: string; at?: string }) => answerFrame(f, m, x);
  if (r.name !== "page" || r.id !== f.dataset.page || r.tab !== "page") return reply({ error: "Nothing to ask here." });
  const p = pageNow(r.id);
  if (!p) return reply({ error: "Dashboard unavailable." });
  type Got = { routines?: { ok?: boolean; error?: string; at?: string; widgets?: { id: string; data?: { data?: unknown } }[] }[]; error?: string };
  const res: Got | null = await fetch(`/api/pages/${encodeURIComponent(r.id)}/live`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ widget: f.dataset.wid, params: m.params && typeof m.params === "object" ? m.params : {}, filters: widgetFilters(p, r) }) })
    .then((x) => x.json())
    .catch(() => null);
  const x = (res?.routines || [])[0];
  if (!x) return reply({ error: res?.error || "No live routine keeps this widget." });
  if (!x.ok && !x.widgets) return reply({ error: x.error || "It failed." });
  reply({ data: (x.widgets || []).find((y) => y.id === f.dataset.wid)?.data?.data ?? null, at: x.at });
}
// What a widget asks goes in the page's "Ask for a change" box, for you to send (or not).
export function askPage(pid: string, text: string) {
  const p = (getApp().data?.pages || []).find((x) => x.id === pid);
  if (!p?.can_edit || p.archived) return void toast("Only the people who can edit it ask its agents for changes.");
  if (!text) return;
  // The box is beside it, which full screen hides.
  setFull(false);
  setDraft(`page:${pid}`, text);
  // The page's composer's box (MsgBox), by its draft: it shows the text once it draws again.
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLElement>(`[data-draft="${CSS.escape(`page:${pid}`)}"]`);
    box?.focus();
    box?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

/* ---------- a widget on its page ---------- */

// Under a widget a routine keeps: which one, and when it last did; or that it's gone stale.
function KeptLine({ p, w }: { p: PageRec; w: Widget }) {
  const r = keeperOf(p, w.id);
  if (!r) return null;
  if (r.stale)
    return (
      <p className="wg-rt wg-rt--stale">
        <Icon name="alert" />
        <b>{r.name}</b>· stale since {clock(String(r.stale))}
      </p>
    );
  if (r.every?.kind === "live")
    return (
      <p className="wg-rt" title={`${r.name} runs while this page is open, every ${Math.round(r.every.everyMs / 1000)} s, with its filters`}>
        <Icon name="repeat" />
        <b>{r.name}</b>· live while it's open{r.on ? "" : " · off"}
      </p>
    );
  const at = w.by?.routine === r.id ? w.at : r.last_ok;
  return (
    <p className="wg-rt" title={`${r.name} keeps it, ${routineEvery(r)}`}>
      <Icon name="repeat" />
      <b>{r.name}</b>
      {at ? `· ${agoText(at)}` : r.on ? "" : "· off"}
    </p>
  );
}

// While it's edited: what a routine keeps is written over.
export function RewritesLine({ p, id }: { p: PageRec; id: string }) {
  const r = keeperOf(p, id);
  return r ? (
    <p className="wg-rt">
      <Icon name="repeat" />
      <b>{r.name}</b>rewrites this {routineEvery(r)}
    </p>
  ) : null;
}

// Deciding on a page: a version by you (see /api/pages/:id/act). An OK, a not now or a pick goes to the thread
// that asked, as your message.
const pageAct =
  (p: PageRec, wid: string): WidgetAct =>
  async (act: string, i: number, text: Text) => {
    const res = await post<{ tell?: { post: string; text: string } | null }>(`/api/pages/${encodeURIComponent(p.id)}/act`, { widget: wid, act, item: { i, text } });
    if (!res.ok) return false;
    const tell = res.data.tell;
    if (tell && (await post(`/api/sessions/${encodeURIComponent(tell.post)}/messages`, { text: tell.text })).ok) toast(`Told ${threadRow(tell.post) ? threadName(threadRow(tell.post)) : "the thread that asked"}.`);
    reloadPage();
    return true;
  };

// The widgets the thread open beside the page changed, in any of its versions.
function useLitWidgets(p: PageRec): Set<string> {
  const r = useApp((s) => s.route);
  const detail = usePageDetail(p);
  const id = r.name === "page" && r.tab === "page" && r.thread;
  if (!id || !detail) return new Set();
  return new Set((detail.history || []).filter((v) => v.by?.post && onPageMachine(p, v.by.post) === id).flatMap((v) => (v.changes || []).map((c) => c.id).filter(Boolean)));
}

// What draws a widget's card, and what it's told: the page, the widget, whether it's the page as it is (`latest`:
// not an older version, so what the latest version changed says so), whether it's in a stack, and the page's filters.
export interface CardProps {
  p: PageRec;
  w: Widget;
  latest?: boolean;
  stacked?: boolean;
  filters?: Record<string, string>;
}
export function WidgetCard({ p, w: given, latest = true, stacked = false, filters = {} }: CardProps) {
  useApp((s) => s.rows);
  const L = usePageUi((s) => s.live[p.id]);
  const r = useApp((s) => s.route);
  const lits = useLitWidgets(p);
  let w = given;
  // A routine's refresh says so under the widget, not as news on it. A thread's change names the thread, and
  // opens it beside the page; so does the change of the thread open there.
  const lit = latest && lits.has(w.id) ? threadRow(r.thread) : null;
  const by = lit || (w.by?.post ? threadRow(onPageMachine(p, w.by.post)) : null);
  const news = latest && p.version > 1 && w.v === p.version && !w.by?.routine;
  const fresh =
    by && (lit || news) ? (
      <a className="wg-new wg-thr" href={barHref(p, by.id)} style={hueVars(by.agent)} title={`${lit && !news ? `Changed by ${threadName(by)}` : `Changed in v${w.v} by ${threadName(by)}`}: open its thread beside the page`}>
        <Avatar agent={by.agent} size="av--xs" />
        {threadName(by)}
        {lit && !news ? "" : ` · v${w.v}`}
      </a>
    ) : news ? (
      <span className="wg-new" title={`Changed in v${w.v} by ${byName(p, w.by)}`}>
        <i />
        Updated {agoText(w.at)}
      </span>
    ) : null;
  const kept = latest && !p.archived && keeperOf(p, w.id) ? <KeptLine p={p} w={w} /> : null;
  const live = latest ? liveOf(p, w, L, r) : null;
  if (live?.data && w.type !== "html") w = { ...w, data: live.data };
  const lc = latest ? <LiveChip p={p} w={w} got={live} /> : null;
  const hasLc = !!lc && (p.routines || []).some((x) => x.every?.kind === "live" && x.on && x.live_v && x.keeps.includes(w.id));
  const view = narrowed(p, w, filters);
  const corner = hasLc ? lc : fresh;
  const talk = latest ? <TalkBtn p={p} at={w.id} /> : null;
  const head =
    w.type === "doc" && !w.title ? (
      fresh || talk || view.tags.length ? (
        <div className="wg-h wg-h--doc">
          {view.tags}
          {corner}
          {talk}
        </div>
      ) : null
    ) : (
      <header className="wg-h">
        <h3>{w.title || ""}</h3>
        {view.tags}
        {corner}
        {talk}
      </header>
    );
  const body =
    w.type === "html" ? (
      <WFrame p={p} w={w} latest={latest} />
    ) : w.type === "filter" ? (
      <WFilter w={w} filters={filters} onPick={(v) => narrowTo(p, w.id, v)} />
    ) : view.empty != null ? (
      <p className="muted">{view.empty}</p>
    ) : (
      <WidgetBody w={{ ...w, data: view.data }} pics={pagePics(p)} sortKey={`${p.id}/${w.id}`} act={latest && p.can_edit && !p.archived ? pageAct(p, w.id) : null} tasks={<PageTasks p={p as unknown as PageRow} />} />
    );
  const wrote =
    (w.type === "note" || w.type === "doc" || w.type === "html") && w.by && !kept ? (
      <p className="wg-by">
        <ByAvatar p={p} by={w.by} />
        {w.type === "html" ? "Made" : "Last written"} by {byName(p, w.by)}
      </p>
    ) : null;
  const stale = kept && keeperOf(p, w.id)?.stale;
  return (
    <section className={`card wg wg--${w.type}${stale ? " is-stale" : ""}${lit ? " is-lit" : ""}`} data-span={stacked ? undefined : WIDTH_COLS[w.width] || 6} data-wid={w.id} style={lit ? ({ "--lit": hue(lit.agent)[0] } as React.CSSProperties) : undefined}>
      {head}
      {body}
      {wrote}
      {kept}
    </section>
  );
}

export function WidgetGrid({ p, widgets, card: Card = WidgetCard, latest = true, filters = {} }: { p: PageRec; widgets: Widget[]; card?: ComponentType<CardProps> } & Omit<CardProps, "p" | "w" | "stacked">) {
  const L = usePageUi((s) => s.live[p.id]);
  useEffect(() => tellFrames());
  void L;
  return (
    <DashboardGrid panels={widgets} className="wg-grid" stackClassName="wg-col"
      renderPanel={(w, stacked) => <Card p={p} w={w} latest={latest} filters={filters} stacked={stacked} />} />
  );
}

/* ---------- editing a page by hand ---------- */

export function startEdit(p: PageRec) {
  // Not from widgets the chrome sent without what they show, or from an older version than the page is (lib/side.ts's
  // fullPage): saving would write them back as that.
  if (p.lean) return;
  const original = structuredClone(p.widgets);
  const were = wordsIn(p);
  beginEdit({ pid: p.id, ...were, were, files: filesOf(original, p.dash), widgets: original, original, n: 0, params: {} });
}
// Save: what changed, as one version (the widgets changed, the ones taken out, their order, and its title, emoji
// and what it's about), or nothing when nothing did.
export async function saveEdit(p: PageRec) {
  // What's typed last goes in as its field is left, and a panel that nobody put anything in goes as the press gets there.
  (document.activeElement as HTMLElement | null)?.blur?.();
  await new Promise((done) => setTimeout(done));
  const e = dashEdit(editOf(p));
  if (!e) return;
  const change = changesOf(e.widgets, e.original);
  const words = newWords(e);
  if (!change && !Object.keys(words).length) return endEdit(p.id);
  const wrong = change && unfinished(change);
  if (wrong) return toast(wrong);
  const r = await post<{ changed?: boolean; version: number }>(`/api/pages/${encodeURIComponent(p.id)}/write`, { ...change, ...words });
  if (!r.ok) return;
  endEdit(p.id);
  toast(r.data.changed ? `Saved as v${r.data.version}.` : "Nothing changed.");
}
