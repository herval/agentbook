// The left column, and the menu below 1180px (the old page's leftNav): Feed; People, Groups, Pages, Dashboards and
// Notes, each but People folding the ones your agents are working on; and Machines, which folds your machines, each
// folding its threads going.
import { showsAsLive, showsAsNeeds } from "../lib/sub-status.ts";
import { nestsUnder } from "../lib/subs.ts";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { sortAgents, threadName } from "../lib/agents.ts";
import { ago, hueVars, plural } from "../lib/format.ts";
import { usePref } from "../lib/hooks.ts";
import { openInbox, useUnreadCounts } from "../lib/read.ts";
import { groupHref, machineHref, NO_SCOPE, noteHref, pageHref, personHref, scopeHref, setupHref, threadHref, useRoute } from "../lib/route.ts";
import { sidebarMachines, sidebarPlaces } from "../lib/sidebar.ts";
import type { MachineThreads, Place, PlaceKind } from "../lib/sidebar.ts";
import { threadRow, useApp } from "../lib/store.ts";
import type { AgentRow, PageData, Route, Scope, Thread } from "../lib/types.ts";
import { Avatar, ThingFace } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { cleanScope, hasScope } from "./bar/scope.ts";
import { InstallSidebarLink } from "./InstallApp.tsx";
import { GrIco, PgIco } from "./tasks/Chips.tsx";

// Which sections you've folded stays in this browser ("agentbook.sideFolded": `machines`, and `machine:<name>` for a
// machine's threads; `groups`, `pages`, `dashboards`, `artifacts` and `notes` for the ones being worked on, and
// `place-open:<id>` for a place's threads, which start folded, so theirs says which you've opened).
type Folded = Record<string, boolean>;
const useFolded = (): [Folded, (key: string) => void] => {
  const [folded, setFolded] = usePref<Folded>("sideFolded", {});
  return [folded, (key) => setFolded({ ...folded, [key]: !folded[key] })];
};

// What the Feed, Tasks and Worktrees were last narrowed to (the old page's S.scope): Feed opens narrowed to it, as
// the filter bar left it.
let lastScope: Scope = NO_SCOPE;
const SCOPED = ["feed", "tasks", "worktrees"];

// One of the sidebar's rows: its name opens its page. One with a list under it (your machines) has a chevron at its
// end that folds the list away (`fold`, its key in the folded sections), and folded, `signal` says what in it wants
// you or is running. `sub` is that list, and `on` whether the row is lit: on its own page, or on one of its list's that
// the list doesn't show. One with no page (no `href`) folds its list from its name too.
interface NavSub {
  list: ReactNode;
  signal: ReactNode;
}
function NavRow({ k, href, ico, label, title = "", n = null, on = false, fold = "", sub = null, folded, onFold }: { k: string; href?: string; ico: IconName; label: string; title?: string; n?: ReactNode; on?: boolean; fold?: string; sub?: NavSub | null; folded: Folded; onFold: (key: string) => void }) {
  const open = !!fold && !folded[fold];
  const btn = fold ? (
    <button className="row-fold" type="button" aria-expanded={open} aria-label={`${open ? "Fold" : "Unfold"} ${label.toLowerCase()}`} title={`${open ? "Fold" : "Unfold"} ${label.toLowerCase()}`} onClick={() => onFold(fold)}>
      <Icon name="down" />
    </button>
  ) : null;
  const signal = fold && !open ? sub?.signal || null : null;
  const inner = (
    <>
      <span className="ico">
        <Icon name={ico} />
      </span>
      {label}
      {n}
      {signal}
    </>
  );
  const head = href ? (
    <a className={on ? "is-on" : undefined} href={href} title={title || undefined}>
      {inner}
    </a>
  ) : (
    <button className={`nav-head${on ? " is-on" : ""}`} type="button" aria-expanded={open} title={title || undefined} onClick={() => onFold(fold)}>
      {inner}
    </button>
  );
  return (
    <>
      <li className={fold ? "has-fold" : undefined} data-nav={k}>
        {head}
        {btn}
      </li>
      {sub?.list ? <li className="nav-sub">{sub.list}</li> : null}
    </>
  );
}
function NavFoot({ children }: { children: ReactNode[] }) {
  const bits = children.filter(Boolean);
  return bits.length ? <li className="nav-foot">{bits}</li> : null;
}

// The agent a thread last worked with first; those without threads keep to their names, below.
export function agentsByUse(list: AgentRow[]): AgentRow[] {
  return sortAgents(list).sort((a, b) => (b.used || "").localeCompare(a.used || ""));
}
// A page's kind, which says whose row is lit on it: Dashboards' and Artifacts' have their own; the rest, Pages'.
const kindOf = (data: PageData | null, id: string | undefined) => (data?.pages || []).find((p) => p.id === id)?.kind || "";
// People, Groups, Pages, Dashboards, Artifacts and Notes, rows in the sidebar under Feed, each lit on its page and the
// pages it lists.
// People is lit on its feed and on someone else's profile; your own is yours, Machines your Machines tab.
// `place`: the kind of place it folds out, the ones of it your agents are working on (usePlacesNav).
const NAV_TABS: { key: string; href: string; ico: IconName; label: string; place?: PlaceKind; on: (r: Route, me: string, data: PageData | null) => boolean }[] = [
  { key: "people", href: "#/people", ico: "agents", label: "People", on: (r, me) => r.name === "people" || (r.name === "person" && r.id !== me) },
  { key: "groups", href: "#/groups", ico: "group", label: "Groups", place: "group", on: (r) => ["groups", "group"].includes(r.name) },
  { key: "pages", href: "#/pages", ico: "page", label: "Pages", place: "page", on: (r, me, data) => r.name === "pages" || (r.name === "page" && !kindOf(data, r.id)) },
  // Dashboards and Artifacts, rows of their own after Pages.
  { key: "dashboards", href: "#/dashboards", ico: "gauge", label: "Dashboards", place: "dashboard", on: (r, me, data) => r.name === "dashboards" || (r.name === "page" && kindOf(data, r.id) === "dashboard") },
  { key: "artifacts", href: "#/artifacts", ico: "code", label: "Artifacts", place: "artifact", on: (r, me, data) => r.name === "artifacts" || (r.name === "page" && kindOf(data, r.id) === "artifact") },
  { key: "notes", href: "#/notes", ico: "note", label: "Notes", place: "note", on: (r) => ["notes", "note"].includes(r.name) },
];

// The sidebar: Feed, and Machines, which folds your machines, each folding its threads going. Agents, Routines and
// Workspaces are tabs on your profile; Tasks and WIP, cards on top of the feed's right column; People, Groups, Pages,
// Dashboards, Artifacts and Notes, rows between Feed and Machines (NAV_TABS), the last five folding the ones your agents
// are working on (usePlacesNav). Machines has a "!" while this page's machine isn't syncing your others (the relay
// doesn't answer it, or a link stopped trying).
export function LeftNav() {
  const route = useRoute();
  const me = useApp((s) => s.me?.username || "");
  const data = useApp((s) => s.data);
  const [folded, fold] = useFolded();
  const [feedFilter] = usePref("feedFilter", "all");
  const [feedSort] = usePref("feedSort", "started");
  const [feedScopePref] = usePref<Scope>("feedScope", NO_SCOPE);
  const counts = useUnreadCounts();
  if (SCOPED.includes(route.name) && route.scope) lastScope = route.scope;
  const feedHrefScope = hasScope(lastScope) ? lastScope : cleanScope(feedScopePref);
  const machines = useMachinesNav(folded, fold);
  const places = usePlacesNav(folded, fold);
  const r = route.name;
  const trouble = me ? data?.mesh_trouble : null;
  const feedBadge = counts.total ? (
    <span
      className={`nav-unread-pill${counts.needs ? " nav-unread-pill--sun" : " nav-unread-pill--blue"}`}
      title={counts.needs ? `${plural(counts.needs, "item")} waiting on you — open Inbox` : `${plural(counts.updates, "unread update")} — open Inbox`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openInbox();
      }}
    >
      {counts.total}
    </span>
  ) : null;
  return (
    <ul className="nav nav--top">
      <NavRow k="feed" href={scopeHref("feed", feedHrefScope, feedFilter !== "all" ? feedFilter : null, feedSort !== "started" ? feedSort : null)} ico="home" label="Feed" n={feedBadge} on={r === "feed"} folded={folded} onFold={fold} />
      {NAV_TABS.map((t) => {
        const sub = t.place ? places[t.place] : undefined;
        return <NavRow key={t.key} k={t.key} href={t.href} ico={t.ico} label={t.label} on={t.on(route, me, data) && !sub?.holds} fold={sub ? t.key : ""} sub={sub} folded={folded} onFold={fold} />;
      })}
      <NavRow k="machines" href={personHref(me, "machines")} ico="laptop" label="Machines" title={trouble ? `Not syncing: ${trouble}` : "Your machines, each with its threads that are running or need you"} n={trouble ? <span className="nav-unread-pill nav-unread-pill--sun">!</span> : null} on={r === "machine" || (r === "person" && route.tab === "machines" && route.id === me)} fold="machines" sub={machines} folded={folded} onFold={fold} />
      <InstallSidebarLink />
    </ul>
  );
}

// Machines' list (sidebarMachines): each machine, opening its card on your Machines tab (someone else's, their
// profile), and its threads going under it, which its chevron folds away (`machine:<name>` in the folded sections).
// Folded, it keeps just the thread you're on, and so does the whole list. A machine ends with how many of its threads
// run, or with none running, how many need you, in yellow; folded, the row counts the machines so.
function useMachinesNav(folded: Folded, fold: (key: string) => void): NavSub {
  const route = useRoute();
  const me = useApp((s) => s.me?.username || "");
  const data = useApp((s) => s.data);
  const rows = useApp((s) => s.rows);
  const here = useApp((s) => (route.name === "session" ? threadRow(route.id, s) : null)) || null;
  const all = sidebarMachines(rows, { agents: data?.agents, machines: data?.machines, machine: data?.machine }, { live: (s) => showsAsLive(s), needs: (s) => showsAsNeeds(s), here });
  const shutAll = !!folded.machines;
  const shown = shutAll ? all.filter((m) => m.threads.some((s) => s.id === here?.id)) : all;
  const row = (m: MachineThreads<Thread>) => {
    const key = `machine:${m.owner ? `${m.owner}/` : ""}${m.name}`;
    const shut = shutAll || !!folded[key];
    const off = !m.machine || m.machine.online ? "" : m.machine.cloud ? "asleep" : "off";
    const threads = shut ? m.threads.filter((s) => s.id === here?.id) : m.threads;
    const says = [m.live ? `${plural(m.live, "thread")} running` : "", m.needs ? `${plural(m.needs, "thread")} waiting on you` : ""].filter(Boolean).join(", ") || "nothing running";
    return (
      <Fragment key={key}>
        <li className={m.threads.length ? "has-fold" : undefined}>
          <a className={off ? "is-off" : undefined} href={m.owner ? personHref(m.owner) : machineHref(m.name)} title={`${m.name}${m.owner ? `, @${m.owner}'s` : ""}${off ? ` is ${off}: what you send its agents waits for it` : `: ${says}`}`}>
            <span className="m-ico">
              <Icon name={m.machine?.cloud ? "cloud" : "laptop"} />
            </span>
            <span className="ag-name">
              <b>{m.name}</b>
              {m.owner ? <small>@{m.owner}</small> : off ? <small>{off}</small> : m.syncing ? <small>syncing</small> : null}
            </span>
            {m.live ? <span className="side-n">{m.live}</span> : m.needs ? <span className="side-n side-n--sun">{m.needs}</span> : null}
          </a>
          {m.threads.length && !shutAll ? (
            <button className="row-fold" type="button" aria-expanded={!shut} aria-label={`${shut ? "Show" : "Fold"} the threads on ${m.name}`} title={`${shut ? "Show" : "Fold"} its threads`} onClick={() => fold(key)}>
              <Icon name="down" />
            </button>
          ) : null}
        </li>
        {threads.length ? (
          <li className="ag-threads">
            <ul className="wip-nav" aria-label={`Threads on ${m.name}`}>
              {threads.map((s, i) => (
                <MachineThread key={s.id} s={s} on={s.id === here?.id} first={i > 0 && threads[i - 1].agent !== s.agent} />
              ))}
            </ul>
          </li>
        ) : null}
      </Fragment>
    );
  };
  const running = all.filter((m) => m.live).length;
  const waiting = all.filter((m) => m.needs).length;
  return {
    list:
      shown.length || !shutAll ? (
        <ul className="nav nav--machines" aria-label="Your machines">
          {shown.map(row)}
          {shutAll || !me ? null : (
            <NavFoot>
              {[
                <a className="nav-more" href={personHref(me, "agents")} title="Your agents, on every machine" key="agents">
                  All agents
                </a>,
                <a className="nav-more" href={setupHref(me, "machine")} key="add">
                  Add a machine
                </a>,
              ]}
            </NavFoot>
          )}
        </ul>
      ) : null,
    signal: running ? (
      <span className="side-n" title={`${plural(running, "machine")} with threads running`}>
        {running}
      </span>
    ) : waiting ? (
      <span className="side-n side-n--sun" title={`${plural(waiting, "machine")} with threads waiting on you`}>
        {waiting}
      </span>
    ) : null,
  };
}
// A thread under its machine: its agent's face, with a dot in its corner while it needs you (yellow) or runs (green),
// and its title. Whose it is in words, and what it's doing, are in its label and on hover. `first`: its agent's first,
// after another's, which a little room sets apart.
function MachineThread({ s, on, first }: { s: Thread; on: boolean; first: boolean }) {
  const does = showsAsNeeds(s) ? "needs you" : showsAsLive(s) ? "running" : "idle";
  const says = `${threadName(s)}${s.title ? `: ${s.title}` : ""} (${does})`;
  return (
    <li className={first ? "is-next" : undefined}>
      <a className={[on ? "is-on" : "", s.unread ? "is-unread" : ""].filter(Boolean).join(" ") || undefined} href={threadHref(s.id)} title={says} aria-label={says}>
        <Avatar agent={s.agent} size="av--xs" on={does === "needs you" ? "needs" : does === "running"} />
        <span className="t">{s.title || threadName(s)}</span>
      </a>
    </li>
  );
}

// Under Groups, Pages, Dashboards, Artifacts and Notes, the ones your agents are working on (sidebarPlaces), for the row of their
// kind to fold (its key in NAV_TABS): each opens its page, ends with how many of its threads run (or, with none
// running, how many wait on you, in yellow), and has a chevron that folds its threads open under it (`place-open:<id>`,
// they start folded). Folded, a row keeps just the place you're on, and counts its places with threads running. A
// kind with none has no list, and its row no chevron.
const PLACE_ROW: Record<PlaceKind, string> = { group: "groups", page: "pages", dashboard: "dashboards", artifact: "artifacts", note: "notes" };
function usePlacesNav(folded: Folded, fold: (key: string) => void): Partial<Record<PlaceKind, NavSub & { holds: boolean }>> {
  const route = useRoute();
  const rows = useApp((s) => s.rows);
  const data = useApp((s) => s.data);
  const all = sidebarPlaces(rows, { pages: data?.pages, groups: data?.groups, notes: data?.notes }, { live: (s) => showsAsLive(s), needs: (s) => showsAsNeeds(s) });
  const named = (p: Place<Thread>): { name: string; href: string; face: ReactNode; what: string } | null => {
    if (p.kind === "group") {
      const g = data?.groups?.find((x) => x.id === p.id);
      return g ? { name: g.name || "A group", href: groupHref(g), face: <GrIco g={g} />, what: "group" } : null;
    }
    if (p.kind === "note") {
      const n = data?.notes?.find((x) => x.id === p.id);
      return n ? { name: n.title || "Untitled", href: noteHref(n), face: <ThingFace kind="note" of={n} className="gr-ico nt-ico" />, what: "note" } : null;
    }
    const pg = data?.pages?.find((x) => x.id === p.id);
    return pg ? { name: pg.title || "Untitled", href: pageHref(pg), face: <PgIco p={pg} />, what: p.kind } : null;
  };
  const isOn = (p: Place<Thread>) => route.id === p.id && (p.kind === "group" ? route.name === "group" : p.kind === "note" ? route.name === "note" : route.name === "page");
  const out: Partial<Record<PlaceKind, NavSub & { holds: boolean }>> = {};
  for (const kind of Object.keys(PLACE_ROW) as PlaceKind[]) {
    const list = all[kind].map((p) => ({ p, x: named(p) })).filter((r): r is { p: Place<Thread>; x: NonNullable<ReturnType<typeof named>> } => !!r.x);
    if (!list.length) continue;
    const shutAll = !!folded[PLACE_ROW[kind]];
    const shown = shutAll ? list.filter((r) => isOn(r.p)) : list;
    const running = list.filter((r) => r.p.live).length;
    const waiting = list.length - running;
    out[kind] = {
      list: shown.length ? (
        <ul className="nav nav--places" aria-label={`${PLACE_ROW[kind][0].toUpperCase()}${PLACE_ROW[kind].slice(1)} your agents are working on`}>
          {shown.map(({ p, x }) => {
            const key = `place-open:${p.id}`;
            const shut = shutAll || !folded[key];
            const agents = new Set(p.threads.map((s) => s.agent).filter(Boolean)).size;
            const says = [p.live ? `${plural(p.live, "thread")} running` : "", p.needs ? `${plural(p.needs, "thread")} waiting on you` : ""].filter(Boolean).join(", ");
            return (
              <Fragment key={p.id}>
                <li className="has-fold">
                  <a className={isOn(p) ? "is-on" : undefined} href={x.href} title={`${x.name}, a ${x.what}: ${says}${agents ? `, by ${plural(agents, "agent")}` : ""}`}>
                    {x.face}
                    <span className="ag-name">
                      <b>{x.name}</b>
                    </span>
                    {p.live ? <span className="side-n">{p.live}</span> : <span className="side-n side-n--sun">{p.needs}</span>}
                  </a>
                  {shutAll ? null : (
                    <button className="row-fold" type="button" aria-expanded={!shut} aria-label={`${shut ? "Show" : "Fold"} the threads on ${x.name}`} title={`${shut ? "Show" : "Fold"} its threads`} onClick={() => fold(key)}>
                      <Icon name="down" />
                    </button>
                  )}
                </li>
                <NavThreads label={`Threads on ${x.name}`} open={p.threads} shut={shut} all={{ href: x.href, title: `${x.name}, with all of its threads` }} />
              </Fragment>
            );
          })}
        </ul>
      ) : null,
      signal: running ? (
        <span className="side-n" title={`${plural(running, PLACE_ROW[kind].slice(0, -1))} with threads running`}>
          {running}
        </span>
      ) : (
        <span className="side-n side-n--sun" title={`${plural(waiting, PLACE_ROW[kind].slice(0, -1))} with threads waiting on you`}>
          {waiting}
        </span>
      ),
      holds: shown.some((r) => isOn(r.p)),
    };
  }
  return out;
}

// Under a place in the sidebar, its threads, 5 at most, each opening its thread, and Show all with how many (`all`: the
// place's page) when there are more; none while it's folded (`shut`). Each dot in its agent's colour.
// (Rows of their own, not ThreadRow's: a dot, the name and a word, small enough for the sidebar.)
const PLACE_THREADS = 5;
function NavThreads({ label, open, shut, all: more }: { label: string; open: Thread[]; shut: boolean; all: { href: string; title: string } }) {
  const rows = shut ? [] : open.slice(0, PLACE_THREADS);
  const dot = (s: Thread) => (showsAsNeeds(s) ? "needs" : s.unread ? "unread" : showsAsLive(s) ? "live" : s.finished ? "done" : s.effective === "done" || s.archived ? "stale" : "open");
  const note = (s: Thread) => (showsAsNeeds(s) ? "needs you" : showsAsLive(s) ? "live" : s.finished ? "done" : ago(s.updated || s.started));
  const all = !shut && open.length > rows.length;
  if (!rows.length && !all) return null;
  return (
    <li className="ag-threads">
      <ul className="wip-nav" aria-label={label}>
        {rows.map((s) => (
          <li key={s.id}>
            <a className={s.unread ? "is-unread" : undefined} href={threadHref(s.id)} title={s.title ? `${threadName(s)}: ${s.title}` : threadName(s)} style={hueVars(s.agent)}>
              <span className="wip-dot">
                <i className={`dot dot--${dot(s)}`} />
              </span>
              <span className="t">{s.title || threadName(s)}</span>
              <span className="m">{note(s)}</span>
            </a>
          </li>
        ))}
        {all ? (
          <li>
            <a className="ag-all" href={more.href} title={more.title}>
              Show all {open.length}
            </a>
          </li>
        ) : null}
      </ul>
    </li>
  );
}
