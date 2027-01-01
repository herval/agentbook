// Where you are: the address after the # names a screen (parseRoute), and every link on the page is one of these
// addresses, so a reload, a link someone sends or Back opens the same screen. Old addresses still open what they did.
import { parseContentHash, placeWithoutAcct } from "../../plugin/shared/links.ts";
import { pipelineLink, type PipelinePage } from "../../plugin/shared/pipelines.ts";
import { appMode, opensHere, rowsOpenOver } from "./app-mode.ts";
import { isTalkId } from "./format.ts";
import { arrive, stepsOut } from "./scroll.ts";
import { getApp, useApp, setApp } from "./store.ts";
import type { Route, Scope } from "./types.ts";

export const SCOPE_KEYS = ["agent", "workspace", "page", "group"] as const;
// An agent's profile tabs, each at an address of its own.
export const AGENT_TABS = ["threads", "about", "worktrees", "files", "skills", "mcp", "routines"];
export function scopeOf(qs: string): Scope {
  const q = new URLSearchParams(qs);
  return Object.fromEntries(SCOPE_KEYS.map((k) => [k, [...new Set((q.get(k) || "").split(",").filter(Boolean))]])) as Scope;
}
export const NO_SCOPE: Scope = { agent: [], workspace: [], page: [], group: [] };
// The Feed's, Tasks' or Worktrees' address, narrowed to `scope`, with a status (and on Feed, sort) when picked, and
// on the Feed the thread the Workbench, the chat or the board has open (`open`: a thread's id, or, not on the board,
// launch:<id> while it starts, or new).
const SCOPED = { feed: "#/", tasks: "#/tasks", worktrees: "#/worktrees" };
export function scopeHref(name: "feed" | "tasks" | "worktrees", scope: Scope = NO_SCOPE, status: string | null = null, sort: string | null = null, open: string | null = null): string {
  const q = SCOPE_KEYS.filter((k) => scope[k]?.length).map((k) => `${k}=${scope[k].map(encodeURIComponent).join(",")}`);
  if (status && status !== "all") q.push(`status=${encodeURIComponent(status)}`);
  if (name === "feed" && sort && sort !== "started") q.push(`sort=${encodeURIComponent(sort)}`);
  if (name === "feed" && open) q.push(`open=${encodeURIComponent(open)}`);
  return `${SCOPED[name]}${q.length ? `?${q.join("&")}` : ""}`;
}

// Parse the raw query once. Pipeline paths can contain encoded &, + and #.
function pipelineParams(q: URLSearchParams) {
  const view = q.get("view");
  return {
    machine: q.get("machine") || undefined,
    pipeline: {
      folder: q.get("folder") || undefined, pipeline: q.get("pipeline") || undefined, path: q.get("path") || undefined, run: q.get("run") || undefined, history: view === "runs",
      make: view === "new" ? q.get("from") || "" : undefined,
    },
  };
}

export function parseRoute(hash: string = location.hash): Route {
  const ref = parseContentHash(hash);
  if (ref) return { name: "open", kind: ref.kind, acct: ref.acct, id: ref.id, w: ref.w || null, msg: ref.msg || null, changes: ref.changes || null };
  // The relay sends a share link on with what's after its #, so one with no account comes here as #page/<id>.
  const own = placeWithoutAcct(hash);
  if (own) return parseRoute(own);
  let h = hash.slice(1) || "/";
  try {
    h = decodeURIComponent(h);
  } catch {}
  let m;
  // Threads used to live at #/posts/, and before that #/sessions/, so old links still open them.
  // ?changes=<turn>: open on what that turn changed (a "Changed 3 files" line links there). ?ask=<question>: on
  // that question, in its conversation (Needs you's Answer links there). ?messages=all: at its whole conversation
  // (the feed's View all links there).
  // ?page=1: on its own page in every mode (threadPageHref). ?tab=<subthread>: with that one's tab open, or its own by
  // its own id.
  // A subthread that isn't a thread of its own (a subagent, a command it left running), under its parent.
  if ((m = h.match(/^\/threads\/([^/?]+)\/sub\/([^?]+)/))) return { name: "sub", id: m[1], sub: m[2] };
  if ((m = h.match(/^\/(?:threads|posts|sessions)\/([^?]+)(?:\?(.*))?$/))) {
    const q = new URLSearchParams(m[2] || "");
    return { name: "session", id: m[1], changes: q.get("changes"), at: q.get("at"), ask: q.get("ask"), msg: q.get("msg"), file: q.get("file"), convo: q.get("messages") === "all", own: q.get("page") === "1", tab: q.get("tab") };
  }
  // The Feed, Tasks and Worktrees say what the filter bar narrows them to: ?agent=<ids>&workspace=<ids>&page=<ids>, and
  // &status=<status> (and on the Feed, &sort=<sort>, and &open=<thread> for the one open in the Workbench,
  // the chat or over the board).
  const qs = hash.match(/\?(.*)$/)?.[1] || "";
  if ((m = hash.match(/^#\/flows(?:\/([^/?]+))?(?:\/([^/?]+))?\/?(?:\?.*)?$/))) {
    const q = new URLSearchParams(qs);
    const id = m[1] ? decodeURIComponent(m[1]) : "";
    if (id.startsWith("job:") && m[2]) return { name: "routine", id: id.slice(4), job: decodeURIComponent(m[2]), open: q.get("run") };
    if (id && !id.startsWith("pipeline:") && id !== "new") return { name: "myroutine", id, open: q.get("run"), tab: q.get("view") };
    const at = pipelineParams(q);
    if (id.startsWith("pipeline:")) at.pipeline.pipeline = id.slice(9);
    return { name: "flows", id, ...at, workspace: q.get("workspace"), tab: q.get("view"), status: q.get("status"), arg: q.get("flow"), type: q.get("type"), filters: Object.fromEntries(q) };
  }
  const scoped = (name: string) => {
    const q = new URLSearchParams(qs);
    return { name, scope: scopeOf(qs), status: q.get("status"), ...(name === "feed" ? { sort: q.get("sort"), open: q.get("open") } : {}) };
  };
  // WIPs are tasks now: an old link to them, or to one, goes to Tasks.
  if (/^\/wip(?:\/w-[^/?]*)?\/?(?:\?.*)?$/.test(h)) return scoped("tasks");
  if (/^\/worktrees\/?(?:\?.*)?$/.test(h)) return scoped("worktrees");
  // A pull request's or a branch's page is its worktree's, where an old #/wip/<its id> goes.
  if ((m = h.match(/^\/(wip|worktrees)\/([^/?]+)/))) return { name: "worktree", id: m[2], old: m[1] === "wip" };
  // People: what the people you follow share. #/agents, your agents, is your profile's Agents tab now (Agents.tsx).
  if (/^\/people\/?$/.test(h)) return { name: "people" };
  if (/^\/agents\/?$/.test(h)) return { name: "agents" };
  if (/^\/agents\/new\/?$/.test(h)) return { name: "connect", code: "" };
  if ((m = h.match(/^\/agents\/([^/]+)\/skills\/(.+)$/))) return { name: "skill", id: m[1], skill: m[2] };
  if ((m = h.match(/^\/agents\/([^/]+)\/routines\/(.+)$/))) return { name: "routine", id: m[1], job: m[2] };
  // An agent's profile on one of its tabs (#/agents/<id>/worktrees), its threads at #/agents/<id>; its Worktrees
  // narrowed to one workspace with ?workspace=<id>.
  // An agent's threads, a workspace's and a group's say which one is open there, as the Feed does: ?open=<thread>.
  const opened = new URLSearchParams(qs).get("open");
  if ((m = h.match(/^\/agents\/([^/?]+)(?:\/([^/?]+))?/))) return { name: "agent", id: m[1], tab: AGENT_TABS.includes(m[2]) ? m[2] : "threads", workspace: new URLSearchParams(qs).get("workspace") || null, open: opened };
  // Every thread of yours as a picture, from Settings › Stats (views/people/ThreadMap.tsx).
  if ((m = h.match(/^\/people\/([^/?]+)\/settings\/stats\/map\/?$/))) return { name: "threadmap", id: m[1], tab: "settings", sub: "stats" };
  // One thing of someone's elsewhere, as their agentbook sent it (#/people/<them>/things/<its id>).
  if ((m = h.match(/^\/people\/([^/?]+)\/things\/([^?]+)/))) return { name: "person", id: m[1], tab: "threads", thing: decodeURIComponent(m[2]) };
  if ((m = h.match(/^\/people\/([^/?]+)(?:\/(about|agents|pages|sees|contacts|routines|pipelines|workspaces|machines|settings))?(?:\/(agents|cloud-agents|phones|passkeys|connected-apps|connectors|vault|stats|pipelines))?/))) {
    const q = new URLSearchParams(qs);
    const open = q.get("open");
    const sub = m[2] === "settings" ? m[3] || null : null;
    if (m[2] === "pipelines" || sub === "pipelines") {
      const at = pipelineParams(q);
      // One of them, a new one and an old run have a page of their own.
      const { pipeline, path, run, make } = at.pipeline;
      return { name: pipeline || path || run || make != null ? "pipeline" : "person", id: m[1], tab: "pipelines", old: sub === "pipelines", workspace: q.get("workspace"), ...at };
    }
    const machine = q.get("machine");
    if (sub === "agents" || sub === "cloud-agents") {
      return { name: "person", id: m[1], tab: "agents", open: open || (sub === "cloud-agents" ? "cloud" : "add"), machine, old: true };
    }
    return { name: "person", id: m[1], tab: m[2] || "threads", sub, open, ...(m[2] === "agents" || m[2] === "machines" || m[2] === "workspaces" ? { machine } : {}) };
  }
  if ((m = h.match(/^\/machines\/([^/?]+)/))) return { name: "machine", id: m[1] };
  if ((m = h.match(/^\/connect(?:\?code=(.+))?$/))) return { name: "connect", code: m[1] || "" };
  // Claude or ChatGPT signing in (server/connected-apps.ts sends the browser here).
  if ((m = h.match(/^\/connect\/([\w-]+)\/?$/))) return { name: "connectapp", id: m[1] };
  if ((m = h.match(/^\/workspaces\/new\/?(?:\?(.*))?$/))) {
    const q = new URLSearchParams(qs);
    return { name: "addws", machine: q.get("machine"), ...(q.has("cloud") ? { cloud: q.get("cloud") } : {}) };
  }
  // Existing bookmarks and machine notices still carry the workspace address.
  if ((m = h.match(/^\/workspaces\/([^/?]+)\/pipelines\/?(?:\?.*)?$/))) {
    return { name: "workspace", id: m[1], tab: "pipelines", ...pipelineParams(new URLSearchParams(qs)) };
  }
  // Its Worktrees tab was its WIP tab (#/workspaces/<id>/wip).
  if ((m = h.match(/^\/workspaces\/([^/?]+)(?:\/(wip|worktrees|about))?\/?(?:\?.*)?$/))) return { name: "workspace", id: m[1], tab: m[2] === "about" ? "about" : m[2] ? "worktrees" : "threads", old: m[2] === "wip", open: opened };
  if (/^\/groups\/?$/.test(h)) return { name: "groups" };
  // A group's tab; on Files, the file or folder that's open (`arg`), and a version of it (?v=).
  // A group's threads were in a bar beside it, as a page's are: a link to one opens the thread, to the bar the group.
  if ((m = h.match(/^\/groups\/([^/]+)\/threads(?:\/([^/?]+))?\/?$/))) return m[2] && !m[2].startsWith("launch:") ? { name: "session", id: m[2] } : { name: "group", id: m[1], tab: "group", arg: "", v: null };
  if ((m = h.match(/^\/groups\/([^/?]+)(?:\/(files|members|brief|about))?(?:\/([^?]*))?(?:\?(?:v=(\d+)|open=.*))?\/?$/))) return { name: "group", id: m[1], tab: m[2] || "group", arg: (m[3] || "").replace(/\/$/, ""), v: m[4] || null, open: opened };
  // Artifacts, at a type and narrowed: #/artifacts?type=doc&show=archived. Notes, Pages and Dashboards were lists of
  // their own: their addresses open it at their type. A page's type was "app" (?type=app).
  if (/^\/artifacts\/?(?:\?.*)?$/.test(h)) {
    const q = new URLSearchParams(qs);
    return { name: "artifacts", type: q.get("type") === "app" ? "page" : q.get("type") || "", show: q.get("show") || "all" };
  }
  if ((m = h.match(/^\/(notes|pages|dashboards)\/?$/))) return { name: "artifacts", type: { notes: "doc", pages: "dashboard", dashboards: "dashboard" }[m[1]], show: "all" };
  // ?full=1, on a doc or a page: in full screen (lib/full.ts).
  const full = new URLSearchParams(qs).get("full") === "1";
  if ((m = h.match(/^\/notes\/([^/?]+)\/?(?:\?.*)?$/))) return { name: "note", id: m[1], full };
  // A page with one of its threads open in its threads bar (#/pages/:id/threads/:thread), or one just started there,
  // by its launch, until it has a thread (launch:<id>). #/pages/:id/threads is the page with the bar's list.
  // ?w=<widget>: at one of its widgets, which it scrolls to and flashes (a chip naming it links there). Any other
  // ?<filter>=<value> narrows the page by its filters (#/pages/reliability?service=erp-sync), its threads bar open or not.
  // ?in=<name>: an artifact, at its own #name (its frame and the address keep it in step, pages/artifact.tsx).
  const w = new URLSearchParams(qs).get("w") || null;
  const inPart = (new URLSearchParams(qs).get("in") || "").slice(0, 200) || null;
  const filters = Object.fromEntries([...new URLSearchParams(qs)].filter(([k, v]) => k !== "w" && k !== "in" && k !== "full" && /^(?:filter\.)?[\w-]{1,40}$/.test(k) && v));
  if ((m = h.match(/^\/pages\/([^/?]+)\/(?:threads|posts)(?:\/([^/?]+))?\/?(?:\?.*)?$/))) return { name: "page", id: m[1], tab: "page", thread: m[2] || null, bar: true, w, full, filters };
  if ((m = h.match(/^\/pages\/([^/?]+)(?:\/(versions|contributors|routines|source|at)(?:\/(\d+))?)?\/?(?:\?.*)?$/))) return { name: "page", id: m[1], tab: m[2] || "page", v: m[3] || null, w, in: inPart, full, filters };
  // A post on the feed (ab_feed_post, or a source's key): #/posts/<id> is a thread's old address, so it's under the feed.
  if ((m = h.match(/^\/feed\/posts\/([^/?]+)\/?$/))) return { name: "fpost", id: decodeURIComponent(m[1]) };
  if (/^\/tasks\/?(?:\?.*)?$/.test(h)) return scoped("tasks");
  if ((m = h.match(/^\/tasks\/([^/?]+)\/?$/))) return { name: "task", id: m[1] };
  if (/^\/routines\/?$/.test(h)) return { name: "routines" };
  // New routine, opened from a thread, a page or a doc: ?thread=<id>, ?page=<id> or ?note=<id>.
  if ((m = h.match(/^\/routines\/new\/?(?:\?(.*))?$/))) {
    const q = new URLSearchParams(m[1] || "");
    return { name: "routines", form: { thread: q.get("thread") || "", page: q.get("page") || "", note: q.get("note") || "" } };
  }
  if ((m = h.match(/^\/routines\/([^/?]+)/))) return { name: "myroutine", id: m[1] };
  if (/^\/connectors\/?$/.test(h)) return { name: "connectors" };
  if ((m = h.match(/^\/images\/([^/?]+)/))) return { name: "image", id: decodeURIComponent(m[1]) };
  return scoped("feed");
}

// Addresses of things.
const enc = encodeURIComponent;
export const threadHref = (id: string, q = "") => `#/threads/${enc(id)}${q ? `?${q}` : ""}`;
// A thread on its own page, in the modes that would open it beside the list or over the board too.
export const threadPageHref = (id: string, tab = "") => threadHref(id, `page=1${tab ? `&tab=${enc(tab)}` : ""}`);
// A thread with its own tab open, not its latest (lib/subs.ts latestTab): from one of its subthreads, which may be that.
export const threadOwnHref = (id: string) => threadHref(id, `tab=${enc(id)}`);
// Whether a thread's address asks for something in it, which its page scrolls to instead of its end: a question, a message,
// a turn's changes, or its conversation from the start.
export const aimed = (r: Route) => !!(r.ask || r.msg || r.convo || r.changes);
// The tab open on a thread's page, in the entry's state: Back and a reload open it again, not the latest by then.
const TAB = "abTab";
export const tabKept = (): string | null => (history.state as Record<string, string> | null)?.[TAB] ?? null;
export const keepTab = (id: string) => history.replaceState({ ...(history.state || {}), [TAB]: id }, "");
export const agentHref = (id: string | null, tab = "threads") => `#/agents/${enc(id ?? "~private")}${tab === "threads" ? "" : `/${tab}`}`;
export const personHref = (username: string, tab = "") => `#/people/${enc(username)}${tab ? `/${tab}` : ""}`;
// Your passkeys in Settings, with one of them open.
export const passkeysHref = (username: string, key = "") => personHref(username, `settings/passkeys${key ? `?open=${enc(key)}` : ""}`);
export const statsHref = () => personHref(getApp().me.username, "settings/stats");
export const threadMapHref = () => `${statsHref()}/map`;
export const pipelinesHref = (page: PipelinePage = {}) => pipelineLink(getApp().me.username, page);
export const theirThingHref = (username: string, id: string) => `#/people/${enc(username)}/things/${enc(id)}`;
export function setupHref(username: string, open = "", machine?: string) {
  const q = new URLSearchParams();
  if (open) q.set("open", open);
  if (machine) q.set("machine", machine);
  return personHref(username, open === "machine" ? "machines" : "agents") + (q.size ? `?${q}` : "");
}
export const pageHref = (p: { id: string } | string, tab = "") => `#/pages/${enc(typeof p === "string" ? p : p.id)}${tab ? `/${tab}` : ""}`;
export const taskHref = (t: { id: string } | string) => `#/tasks/${enc(typeof t === "string" ? t : t.id)}`;
export const noteHref = (n: { id: string } | string) => `#/notes/${enc(typeof n === "string" ? n : n.id)}`;
export const groupHref = (g: { id: string } | string, tab = "") => `#/groups/${enc(typeof g === "string" ? g : g.id)}${tab && tab !== "group" ? `/${tab}` : ""}`;
export const workspaceHref = (id: string, tab = "") => `#/workspaces/${enc(id)}${tab && tab !== "threads" ? `/${tab}` : ""}`;
export const worktreeHref = (id: string) => `#/worktrees/${enc(id)}`;
export const machineHref = (name: string) => {
  const me = getApp().me?.username;
  return me ? `${personHref(me, "machines")}?machine=${enc(name)}` : `#/machines/${enc(name)}`;
};
export const connectorsHref = () => {
  const me = getApp().me?.username;
  return me ? personHref(me, "settings/connectors") : "#/connectors";
};
export const routineHref = (id: string) => `#/flows/${enc(id)}`;
export const flowRunsHref = (flow = "", status = "") => `#/flows?view=runs${flow ? `&flow=${enc(flow)}` : ""}${status ? `&status=${enc(status)}` : ""}`;
export const flowResultHref = (id: string, run: string) => `${routineHref(id)}?run=${enc(run)}`;
export const jobHref = (agent: string, job: string, run?: string) => `#/flows/job:${enc(agent)}/${enc(job)}${run ? `?run=${enc(run)}` : ""}`;

// Go somewhere: the address changes, and the page follows it (main.tsx listens for hashchange).
export function go(href: string) {
  if (location.hash === href || (href === "#/" && !location.hash)) return;
  location.hash = href;
}
// Back to the screen before this one, or to `href` when the page opened here (a link, a notification).
export function goBack(href = "#/") {
  if (stepsOut()) history.go(-stepsOut());
  else go(href);
}
// The pages that show threads in the app's mode: the Feed, and a group's, a workspace's and an agent's threads.
export const showsThreads = (r: Route | null | undefined): boolean => !!r && (r.name === "feed" || (r.name === "group" && (r.tab || "group") === "group") || ((r.name === "workspace" || r.name === "agent") && (r.tab || "threads") === "threads"));
// The thread open on such a page: its id, launch:<id> while it starts, new, or "".
export const openOn = (r: Route | null | undefined): string => (showsThreads(r) && r.open) || "";
// The task open over the board there (&open=task:<id>), or "".
export const taskOn = (r: Route | null | undefined): string => (openOn(r).startsWith("task:") ? openOn(r).slice(5) : "");
// Such a page's address with a thread open on it, or none; from any other screen, the Feed's.
export function openHref(r: Route | null | undefined, open = ""): string {
  if (!showsThreads(r)) return scopeHref("feed", NO_SCOPE, null, null, open || null);
  if (r.name === "feed") return scopeHref("feed", r.scope || NO_SCOPE, r.status ?? null, r.sort ?? null, open || null);
  const at = r.name === "group" ? groupHref(r.id) : r.name === "workspace" ? workspaceHref(r.id) : agentHref(r.id);
  return open ? `${at}?open=${enc(open)}` : at;
}
// The Workbench opens a thread by itself when you haven't: which one, in the entry's state.
export const BY_ITSELF = "abOpened";
export const openedByItself = (id: string) => !!id && (history.state as Record<string, unknown> | null)?.[BY_ITSELF] === id;

// The address the app's mode has for this one, or null when it's the same. In the Workbench, the Chat and the Board a
// thread's address, from ⌘K, the bell or any link, is the page you're on with &open=<thread>, or the Feed's: not one
// that asks for its page (?page=1), a turn's changes, a file, a step or a message of it, which only its page goes to,
// nor one with several agents outside the Chat, which has no other there. On a thread's page its own links stay there. In the other modes &open=<thread>
// is its page, but in Compact on a phone, where a row opens it over the list.
function inMode(route: Route, was: Route | null): string | null {
  // A task opens over the board alone: elsewhere that address is the task's page.
  const task = taskOn(route);
  if (task) return appMode() === "board" ? null : taskHref(task);
  if (opensHere(appMode())) {
    const stays = route.own || route.changes || route.file || route.at || route.msg || (isTalkId(route.id) && appMode() !== "chat") || (was?.name === "session" && was.id === route.id);
    return route.name === "session" && route.id && !stays ? openHref(was, route.id) : null;
  }
  const open = openOn(route);
  if (!open) return null;
  if (open === "new" || open.startsWith("launch:") || openedByItself(open)) return openHref(route);
  return rowsOpenOver() && !isTalkId(open) ? null : threadHref(open);
}
function arriveAt(was: Route | null) {
  let route = parseRoute();
  const href = inMode(route, was);
  if (href) {
    history.replaceState(history.state, "", href);
    route = parseRoute();
  }
  return route;
}
// The page opened on this address.
export const openedAt = () => setApp({ route: arriveAt(null) });

// The address changed (a link, Back, go()): the route follows it, and the window goes where its screen was or to its
// top (scroll.ts).
export function followHash() {
  const was = getApp().route;
  const route = arriveAt(was);
  arrive(!!was && viewKey(was) === viewKey(route));
  setApp({ route });
}
// The address changes without a new screen or a step Back can undo: the route follows it. The entry keeps its state,
// where scroll.ts keeps its place (`mark`: and this).
export function replaceHash(href: string, mark: Record<string, unknown> = {}) {
  history.replaceState({ ...(history.state || {}), ...mark }, "", href);
  followHash();
}
// A step Back can undo, as go() is, but with the route there at once: for what changes the address and something kept in
// this browser together (the chat's chips), which would otherwise draw once with the old address.
export function pushHash(href: string) {
  if (location.hash === href || (href === "#/" && !location.hash)) return;
  history.pushState(null, "", href);
  followHash();
}
// Compact on a phone: the thread a link in a row goes to, when it opens over the list; "" for any other link. One with
// several agents has only its page.
export function overOf(href: string): string {
  const r = rowsOpenOver() && showsThreads(getApp().route) ? parseRoute(href) : null;
  return r?.name === "session" && href === threadHref(r.id) && !isTalkId(r.id) ? r.id : "";
}
// It opens there as a step of its own, and shutting it takes that step back, so Back doesn't open it again. One that a
// reload or a link opened has no step before it to go back to: its address changes.
const OVER = "abOver";
export function stepIn(href: string) {
  pushHash(href);
  history.replaceState({ ...(history.state || {}), [OVER]: true }, "");
}
export function stepOut(href: string) {
  if ((history.state as Record<string, unknown> | null)?.[OVER]) history.back();
  else replaceHash(href);
}
export const openOver = (id: string) => stepIn(openHref(getApp().route, id));
export const shutOver = () => stepOut(openHref(getApp().route));
// A screen is drawn anew when it shows another thing (another thread, agent, page), and kept as its tab or filters
// change.
export const viewKey = (r: { name: string; id?: string; kind?: string; acct?: string; pipeline?: { pipeline?: string; path?: string; run?: string; make?: string } }) =>
  r.name === "open" ? `open:${r.kind ?? ""}:${r.acct ?? ""}:${r.id ?? ""}` : r.name === "pipeline" ? `pipeline:${r.pipeline?.pipeline || r.pipeline?.path || r.pipeline?.run || `new:${r.pipeline?.make}`}` : `${r.name}:${r.id ?? ""}`;
export const useRoute = () => useApp((s) => s.route);
