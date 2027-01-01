// The left column, and the menu below 1180px (the old page's leftNav): Feed; People, Groups and Artifacts, the last two
// folding the ones your agents are working on; Machines, which folds your machines, each folding
// its threads going; and Agents, which folds your agents, each folding its open threads.
import { showsAsLive, showsAsNeeds } from "../lib/sub-status.ts";
import { nestsUnder } from "../lib/subs.ts";
import { AddAgentButton } from "./agents/AddAgentDialog.tsx";
import { Fragment } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { agentName, connecting, hiddenAgent, offlineWhy, presence, sortAgents, threadName } from "../lib/agents.ts";
import { hideAgent } from "./agents/hide.ts";
import { ago, hueVars, plural } from "../lib/format.ts";
import { usePref } from "../lib/hooks.ts";
import { openInbox, useUnreadCounts } from "../lib/read.ts";
import { typeOfPage } from "../lib/artifacts.ts";
import { sharedAsks } from "../lib/shared.ts";
import { NewCount } from "./people/SharedAsk.tsx";
import { agentHref, groupHref, machineHref, NO_SCOPE, noteHref, pageHref, personHref, scopeHref, setupHref, threadHref, useRoute } from "../lib/route.ts";
import { runOf, sidebarAgents, sidebarMachines, sidebarPlaces } from "../lib/sidebar.ts";
import type { MachineThreads, Place, PlaceKind } from "../lib/sidebar.ts";
import { threadRow, useApp } from "../lib/store.ts";
import type { AgentRow, PageData, Route, Scope, Thread } from "../lib/types.ts";
import { Avatar, ThingFace, YouAvatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import type { IconName } from "./Icon.tsx";
import { openHref, runKey, useOpenFlows } from "../views/flows/open.ts";
import { useRoutineUi } from "./routines/routines.ts";
import { flowRunsHref } from "../lib/route.ts";
import { cleanScope, hasScope } from "./bar/scope.ts";
import { InstallSidebarLink } from "./InstallApp.tsx";
import { GrIco, PgIco } from "./tasks/Chips.tsx";

// Which sections you've folded stays in this browser ("agentbook.sideFolded": `machines` and `agents`, with
// `machine:<name>` for a machine's threads and `agent:<id>` for an agent's; `groups`, `pages`, `dashboards`, `artifacts`
// and `notes` for the ones being worked on, and `place-open:<id>` for a place's threads, which start folded, so theirs
// says which you've opened).
type Folded = Record<string, boolean>;
// A phone's menu keeps its own, and starts with every list folded, so the whole menu fits on the screen.
const PHONE_FOLDED: Folded = { flows: true, groups: true, artifacts: true, machines: true, agents: true };
const useFolded = (phone: boolean): [Folded, (key: string) => void] => {
  const [folded, setFolded] = usePref<Folded>(phone ? "phoneFolded" : "sideFolded", phone ? PHONE_FOLDED : {});
  return [folded, (key) => setFolded({ ...folded, [key]: !folded[key] })];
};
// The sidebar's agents as switches, to pick which to show. It stays as you go from page to page.
const useAgentsEdit = create<{ on: boolean }>(() => ({ on: false }));

// What the Feed, Tasks and Worktrees were last narrowed to (the old page's S.scope): Feed opens narrowed to it, as
// the filter bar left it.
let lastScope: Scope = NO_SCOPE;
const SCOPED = ["feed", "tasks", "worktrees"];

// One of the sidebar's rows: its name opens its page. One with a list under it (your machines, your agents) has a
// chevron at its end that folds the list away (`fold`, its key in the folded sections), and folded, `signal` says what
// in it wants you or is running. `sub` is that list, and `on` whether the row is lit: on its own page, or on one of its
// list's that the list doesn't show. One with no page (no `href`) folds its list from its name too.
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
// People, Groups and Artifacts, rows in the sidebar under Feed, each lit on its page and the pages it lists.
// People is lit on its feed and on someone else's profile; your own is yours, Machines your Machines tab and Agents your
// Agents tab.
// `place`: what it folds out, the ones of it your agents are working on (usePlacesNav).
const NAV_TABS: { key: string; href: string; ico: IconName; label: string; place?: PlaceRowKey; on: (r: Route, me: string) => boolean }[] = [
  { key: "people", href: "#/people", ico: "agents", label: "People", on: (r, me) => r.name === "people" || (r.name === "person" && r.id !== me) },
  { key: "groups", href: "#/groups", ico: "group", label: "Groups", place: "group", on: (r) => ["groups", "group"].includes(r.name) },
  // Docs, pages, dashboards and apps, in one list.
  { key: "artifacts", href: "#/artifacts", ico: "page", label: "Artifacts", place: "artifact", on: (r) => ["artifacts", "page", "note"].includes(r.name) },
];

// The sidebar: Feed; Machines, which folds your machines, each folding its threads going; and Agents, which folds your
// agents, each folding its open threads, idle ones too (up to 5, with a link to the rest). Routines, Pipelines and Workspaces are
// tabs on your profile; Tasks and WIP, cards on top of the feed's right column; People, Groups and Artifacts, rows between
// Feed and Machines (NAV_TABS), the last two folding the ones your agents are working on (usePlacesNav). Machines has a "!" while this page's machine isn't syncing your others (the relay doesn't answer
// it, or a link stopped trying).
// `phone`: the phone menu also has Tasks, Routines and Pipelines.
export function LeftNav({ phone = false }: { phone?: boolean }) {
  const route = useRoute();
  const me = useApp((s) => s.me?.username || "");
  const data = useApp((s) => s.data);
  const [folded, fold] = useFolded(phone);
  const [feedFilter] = usePref("feedFilter", "all");
  const [feedSort] = usePref("feedSort", "started");
  const [feedScopePref] = usePref<Scope>("feedScope", NO_SCOPE);
  const counts = useUnreadCounts();
  if (SCOPED.includes(route.name) && route.scope) lastScope = route.scope;
  const feedHrefScope = hasScope(lastScope) ? lastScope : cleanScope(feedScopePref);
  const machines = useMachinesNav(folded, fold);
  const agents = useAgentsNav(folded, fold);
  const places = usePlacesNav(folded, fold);
  const r = route.name;
  const flows = useFlowsNav(folded);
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
      {phone && <NavRow k="tasks" href={scopeHref("tasks")} ico="tasks" label="Tasks" n={<NewCount n={sharedAsks(data, "tasks").length} />} on={["tasks", "task"].includes(r)} folded={folded} onFold={fold} />}
      {NAV_TABS.map((t) => {
        const sub = t.place ? places[t.place] : undefined;
        // What contacts shared that you haven't answered: how many.
        const fresh = t.key === "artifacts" || t.key === "groups" ? sharedAsks(data, t.key).length : 0;
        return <NavRow key={t.key} k={t.key} href={t.href} ico={t.ico} label={t.label} n={<NewCount n={fresh} />} on={t.on(route, me) && !sub?.holds} fold={sub ? t.key : ""} sub={sub} folded={folded} onFold={fold} />;
      })}
      <NavRow k="machines" href={personHref(me, "machines")} ico="laptop" label="Machines" title={trouble ? `Not syncing: ${trouble}` : "Your machines, each with its threads that are running or need you"} n={trouble ? <span className="nav-unread-pill nav-unread-pill--sun">!</span> : null} on={r === "machine" || (r === "person" && route.tab === "machines" && route.id === me)} fold="machines" sub={machines} folded={folded} onFold={fold} />
      <NavRow k="agents" href={personHref(me, "agents")} ico="bot" label="Agents" title="Your agents, each with its open threads" on={(r === "person" && route.tab === "agents" && route.id === me) || (["agent", "skill", "routine"].includes(r) && !agents.holds)} fold="agents" sub={agents} folded={folded} onFold={fold} />
      {me && <NavRow k="flows" href="#/flows" ico="branch" label="Flows" on={["flows", "routine", "myroutine", "pipeline"].includes(r) || (r === "person" && route.id === me && ["routines", "pipelines"].includes(route.tab))} n={flows.badge} fold={flows.badge ? "flows" : ""} folded={folded} onFold={fold} sub={flows} />}
      <InstallSidebarLink />
    </ul>
  );
}

function useFlowsNav(folded: Folded) {
  const route = useRoute();
  const runs = useOpenFlows();
  const here = (x: (typeof runs)[number]) => x.post ? route.name === "session" && route.id === x.post :
    x.source === "provider" ? route.name === "routine" && route.id === x.agent && route.job === x.item : route.name === "myroutine" && route.id === x.flow && route.open === x.id;
  const shown = runs.filter((x, i) => (!folded.flows && i < 5) || here(x));
  const badge = runs.length ? <span className={`nav-unread-pill nav-unread-pill--${runs[0].needs ? "sun" : "blue"}`}>{runs.length}</span> : null;
  const list = !!shown.length && (
    <ul className="wip-nav flow-nav" aria-label="Ongoing flows">
      {shown.map((x) => {
        const label = x.needs ? "Needs you" : "Running";
        const name = x.name + (runs.some((other) => other !== x && other.name === x.name) ? ` · ${x.source === "routine" && x.item || "#" + x.id.slice(-5)}` : "");
        return <li key={runKey(x)}>
          <a href={openHref(x)} className={here(x) ? "is-on" : undefined} aria-label={`${name}, ${label}`}>
            {x.kind === "decide" ? <span className="av av--xs flow-code"><Icon name="branch" /></span> : x.kind === "approval" ? <YouAvatar size="av--xs" /> : x.agent ? <Avatar agent={x.agent} size="av--xs" on={x.needs ? "needs" : true} /> : <span className="av av--xs flow-code"><Icon name="code" /></span>}
            <span className="t">{name}</span>
            {x.needs && <Icon name="hand" />}
          </a>
        </li>;
      })}
      {!folded.flows && runs.length > 5 && <li><a className="flow-all" href={flowRunsHref("", "ongoing")}>Show all {runs.length}</a></li>}
    </ul>
  );
  return { list, badge, signal: null };
}

// Machines' list (sidebarMachines): each machine, opening its card on your Machines tab (someone else's, their
// profile), and its threads going under it, which its chevron folds away (`machine:<name>` in the folded sections).
// Folded, it keeps just the thread you're on, and so does the whole list. A machine ends with how many of its threads
// run, or with none running, how many need you, in yellow; folded, the row counts the machines so.
function useFlowPosts() {
  const runs = useApp((s) => s.data?.flow_runs);
  const ext = useRoutineUi((s) => s.ext);
  const posts = new Set((runs || []).filter((x) => x.post && !x.offline).map((x) => x.post));
  for (const jobs of Object.values(ext || {})) for (const job of jobs) {
    if (job.running && job.post && job.target === "isolated" && job.kind === "agentTurn") posts.add(job.post);
  }
  return posts;
}

function useMachinesNav(folded: Folded, fold: (key: string) => void): NavSub {
  const route = useRoute();
  const me = useApp((s) => s.me?.username || "");
  const data = useApp((s) => s.data);
  const rows = useApp((s) => s.rows);
  const here = useApp((s) => (route.name === "session" ? threadRow(route.id, s) : null)) || null;
  const flows = useFlowPosts();
  const all = sidebarMachines(rows, { agents: data?.agents, machines: data?.machines, machine: data?.machine }, {
    live: (s) => !flows.has(s.id) && showsAsLive(s), needs: (s) => !flows.has(s.id) && showsAsNeeds(s), here: flows.has(here?.id) ? null : here,
  });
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
              <Icon name={m.machine?.cloud || m.machine?.runs_on ? "cloud" : "laptop"} />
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

// An agent's name on one line, where it runs after it in grey; its row says all of it ("Coinpurse @ tower via
// laptop") on hover.
const AgentNavName = ({ a }: { a: AgentRow }) => (
  <span className="ag-name">
    <b>{a.name}</b>
    {a.host || a.machine ? <small>{a.host || a.machine}</small> : null}
  </span>
);

// Agents' list: yours, the one a thread last worked with first, each with its open threads under it (AgentThreads),
// folded open or away from its own chevron (`agent:<id>` in the folded sections). Only agents with non-archived
// threads (or the agent whose profile or thread you're on) show here; agents you've hidden stay off it unless you're
// picking which to show, where all of yours appear as switches. Folded, it keeps just the agent whose profile or
// thread you're on, and the row counts the agents you'd see a solid green dot on.
function useAgentsNav(folded: Folded, fold: (key: string) => void): NavSub & { holds: boolean } {
  const route = useRoute();
  const flows = useFlowPosts();
  const all = (useApp((s) => s.data?.agents) || []) as AgentRow[];
  const launches = useApp((s) => s.data?.launches) || [];
  const rows = useApp((s) => s.rows);
  const here = useApp((s) => (route.name === "session" ? threadRow(route.id, s) : null)) || null;
  const edit = useAgentsEdit((e) => e.on);
  const syncing = new Set(all.filter((a) => a.syncing).map((a) => a.id));
  const hidden = all.filter(hiddenAgent).length;
  const shutAll = !!folded.agents;
  const mine = all.some((a) => a.mine !== false);
  const editing = !shutAll && edit && mine;
  // Each opens its profile, as a workspace and a page open theirs; the filter bar is what narrows the Feed.
  const on = (a: AgentRow) => ["agent", "skill", "routine"].includes(route.name) && route.id === a.id;
  const has = (a: AgentRow) => on(a) || (!!here && here.agent === a.id);
  const link = (a: AgentRow) =>
    a.offline ? (
      <a className={[connecting(a) ? "" : "is-off", on(a) ? "is-on" : ""].join(" ").trim() || undefined} href={agentHref(a.id)} title={`${agentName(a.id)}. ${offlineWhy(a)}`}>
        <Avatar agent={a.id} size="av--sm" on="offline" />
        <AgentNavName a={a} />
        {connecting(a) ? <span className="n">connecting</span> : null}
      </a>
    ) : (
      <a className={on(a) ? "is-on" : undefined} href={agentHref(a.id)} title={`${agentName(a.id)}${a.link ? ", connected to OpenClaw" : ""}`}>
        <Avatar agent={a.id} size="av--sm" on={presence(a)} />
        <AgentNavName a={a} />
        {a.working ? (
          <span className="side-n" title={`${plural(a.working, "thread")} running`}>
            {a.working}
          </span>
        ) : syncing.has(a.id) ? (
          <span className="n">syncing</span>
        ) : null}
      </a>
    );
  const row = (a: AgentRow) => {
    if (editing && a.mine !== false)
      return (
        <li key={a.id}>
          <label className={`nav-pick${a.hidden ? " is-off" : ""}`} title={agentName(a.id)}>
            <Avatar agent={a.id} size="av--sm" />
            <AgentNavName a={a} />
            <input type="checkbox" role="switch" key={String(!!a.hidden)} defaultChecked={!a.hidden} aria-label={`Activate ${agentName(a.id)}`} title="Active agents can start new threads. Deactivated agents keep their existing threads." onChange={(e) => hideAgent(a.id, !e.target.checked, true)} />
            <span className="track" aria-hidden="true" />
          </label>
        </li>
      );
    const key = `agent:${a.id}`;
    const open = agentOpenThreads(a, rows).filter((s) => !flows.has(s.id) && !flows.has(s.started_from));
    const shut = shutAll || !!folded[key];
    return (
      <Fragment key={a.id}>
        <li className={open.length ? "has-fold" : undefined}>
          {link(a)}
          {open.length ? (
            <button className="row-fold" type="button" aria-expanded={!shut} aria-label={`${shut ? "Show" : "Fold"} ${a.name}'s threads`} title={`${shut ? "Show" : "Fold"} its threads`} onClick={() => fold(key)}>
              <Icon name="down" />
            </button>
          ) : null}
        </li>
        <NavThreads label={`${a.name}'s threads`} open={open} shut={shut} here={here} keep={here?.agent === a.id} all={{ href: agentHref(a.id), title: `All of ${a.name}'s threads, on its profile` }} />
      </Fragment>
    );
  };
  const shown = sidebarAgents(agentsByUse(all), rows, { launches, editing, shutAll, has });
  const pick = mine ? (
    <button className="nav-more" type="button" aria-pressed={editing} key="pick" onClick={() => useAgentsEdit.setState({ on: !edit })}>
      {editing ? "Done" : hidden ? plural(hidden, "hidden agent") : "Choose which to show"}
    </button>
  ) : null;
  const foot = shutAll ? null : (
    <NavFoot>
      {[
        pick,
        <AddAgentButton className="nav-more" title="Claude Code, Codex, Hermes, OpenClaw, or another machine's" key="add">
          Add agents
        </AddAgentButton>,
      ]}
    </NavFoot>
  );
  const live = all.filter((a) => !hiddenAgent(a) && presence(a) === "active").length;
  return {
    list:
      shown.length || foot ? (
        <ul className={`nav nav--agents${editing ? " nav--pick" : ""}`} aria-label="Your agents">
          {shown.map(row)}
          {foot}
        </ul>
      ) : null,
    signal: live ? (
      <span className="side-n" title={`${plural(live, "agent")} with threads running`}>
        {live}
      </span>
    ) : null,
    holds: shown.some(has),
  };
}

// Under Groups and Artifacts, the ones your agents are working on (sidebarPlaces), for their row to fold (its key in NAV_TABS): each opens its page, ends with how many of its threads run (or, with none
// running, how many wait on you, in yellow), and has a chevron that folds its threads open under it (`place-open:<id>`,
// they start folded). Folded, a row keeps just the place you're on, and counts its places with threads running. A
// row with none has no list, and no chevron.
type PlaceRowKey = "group" | "artifact";
const PLACE_ROW: Record<PlaceRowKey, string> = { group: "groups", artifact: "artifacts" };
function usePlacesNav(folded: Folded, fold: (key: string) => void): Partial<Record<PlaceRowKey, NavSub & { holds: boolean }>> {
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
      return n ? { name: n.title || "Untitled", href: noteHref(n), face: <ThingFace kind="note" of={n} className="gr-ico nt-ico" />, what: "doc" } : null;
    }
    const pg = data?.pages?.find((x) => x.id === p.id);
    return pg ? { name: pg.title || "Untitled", href: pageHref(pg), face: <PgIco p={pg} />, what: typeOfPage(pg) } : null;
  };
  const isOn = (p: Place<Thread>) => route.id === p.id && (p.kind === "group" ? route.name === "group" : p.kind === "note" ? route.name === "note" : route.name === "page");
  const out: Partial<Record<PlaceRowKey, NavSub & { holds: boolean }>> = {};
  for (const kind of Object.keys(PLACE_ROW) as PlaceRowKey[]) {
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
              <Fragment key={`${p.kind}:${p.id}`}>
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
                <NavThreads label={`Threads on ${x.name}`} open={p.threads} shut={shut} here={null} keep={false} all={{ href: x.href, title: `${x.name}, with all of its threads` }} />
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

// An agent's open threads, for its list in the sidebar: not ended, archived or hidden; the ones that need you first,
// then the live ones (a subthread needing you or working makes its parent so), then the latest to move.
const agentFirst = (s: Thread) => (showsAsNeeds(s) ? 0 : showsAsLive(s) ? 1 : 2);
// A subthread goes under its parent's row (its page has it), when that's listed too.
const agentOpenThreads = (a: AgentRow, rows: Record<string, Thread>) =>
  Object.values(rows)
    .filter((s) => s.agent === a.id && !s.archived && !s.hidden && s.effective !== "done" && !s.finished)
    .filter((s, _, all) => !nestsUnder(s, (id) => all.some((p) => p.id === id)))
    // The run says what came of a pipeline's step, and one you hid has its steps hidden with it.
    .filter((s) => !runOf(s, rows) || (!runOf(s, rows).hidden && agentFirst(s) < 2))
    .sort((x, y) => agentFirst(x) - agentFirst(y) || String(y.updated || y.started).localeCompare(String(x.updated || x.started)));
// Under an agent or a place in the sidebar, its threads, 5 at most, each opening its thread, and Show all with how
// many (`all`: its profile, or the place's page) when there are more. With `keep`, the thread you're on shows too, and
// is lit; folded (`shut`), only that one. Each dot in its agent's colour.
// (Rows of their own, not ThreadRow's: a dot, the name and a word, small enough for the sidebar.)
const AGENT_THREADS = 5;
function NavThreads({ label, open, shut, here, keep, all: more }: { label: string; open: Thread[]; shut: boolean; here: Thread | null; keep: boolean; all: { href: string; title: string } }) {
  const rows = shut ? [] : open.slice(0, AGENT_THREADS);
  if (keep && here && !rows.some((s) => s.id === here.id)) rows.push(here);
  const dot = (s: Thread) => (showsAsNeeds(s) ? "needs" : s.unread ? "unread" : showsAsLive(s) ? "live" : s.finished ? "done" : s.effective === "done" || s.archived ? "stale" : "open");
  const note = (s: Thread) => (showsAsNeeds(s) ? "needs you" : showsAsLive(s) ? "live" : s.finished ? "done" : ago(s.updated || s.started));
  const all = !shut && open.length > rows.length;
  if (!rows.length && !all) return null;
  return (
    <li className="ag-threads">
      <ul className="wip-nav" aria-label={label}>
        {rows.map((s) => (
          <li key={s.id}>
            <a className={[here?.id === s.id ? "is-on" : "", s.unread ? "is-unread" : ""].filter(Boolean).join(" ") || undefined} href={threadHref(s.id)} title={s.title ? `${threadName(s)}: ${s.title}` : threadName(s)} style={hueVars(s.agent)}>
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
