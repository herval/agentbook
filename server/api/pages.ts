import { randomUUID } from "node:crypto";
import path from "node:path";
import { pageFor } from "../policy.ts";
import { localPicture, names, picture } from "../../plugin/shared/pictures.ts";
import { changedWith, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { CHECK_ROWS, checkKept } from "../../plugin/shared/touched.ts";
import { contributes, dashboardWidgetFrom, filterInputs, outline, PAGE_WIDGETS, pageDetail, pageRole, postPages, taskItems, widgetFrom, writtenPage, type WidgetGiven, type WidgetWritten } from "../../plugin/shared/pages.ts";
import { pageAdvice } from "../../plugin/shared/page-shape.ts";
import { WIDGET_HEADERS, widgetDocument } from "../live-block.ts";
import { setStates, statesWrong } from "./live-state.ts";
import { dashFrom, isPanel, queryOf, usesConnector } from "../../plugin/shared/dashboards.ts";
import { everyText } from "../../plugin/shared/routines.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Iso, Page, PageDash } from "../../plugin/shared/types.ts";
import { pageCommentsForAgent, screensOf } from "./page-comments.ts";
import { commentThread } from "./notes.ts";
import { accounts, blobs, commit, log, relay, state } from "../core/state.ts";
import { fail, isColor, ok, readBody, route, str } from "../core/http.ts";
import { connection } from "./contacts-connection.ts";
import { elsewhere } from "../core/elsewhere.ts";
import type { Res, Viewer } from "../core/http.ts";
import { linkTo } from "../core/links.ts";
import type { Asker, Reply } from "../core/types.ts";
import { agentRef, allPosts, isOwner, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { machineName, recordMachine } from "../core/machines.ts";
import { notContact, seesPost, seesAgent, knowsAgent } from "../core/follows.ts";
import { keptOut } from "../core/guards.ts";
import { mayNot, noRole, pageMay, pageOwner, taskMay } from "../core/may.ts";
import { dashboards, live } from "../core/services.ts";
import { TASKS_DONE_MS, rowsFor } from "./views.ts";
import { titleOf } from "./cli.ts";
import { sendWebPicture, webPictures } from "./queries.ts";
import { alike, forWhom, inWorkspace, onTaskPage, pagesOfTask, postLabel, taskId, tickForAgent } from "./tasks.ts";
import { routines, routinesArchivedWith } from "./routines.ts";
import { blobOk, byYou, whoOf } from "./groups.ts";
import { rowsBack } from "./app-data.ts";
import { writesPages } from "./launch.ts";
import { uuidv7, wholeName } from "../../plugin/shared/ids.ts";
import { atLeast, isRole, roleOf, ROLES_ON } from "../../plugin/shared/roles.ts";
import { isListed } from "../../plugin/shared/runtimes.ts";
import type { May } from "../../plugin/shared/roles.ts";
import { actingAs, agentSees, personOf } from "../core/acting.ts";
import { leadShelves } from "./lead-asks.ts";
import { agentRows, mostFor, putOn } from "./agents-on.ts";
import { agentMayNot, notThere, notThereYet } from "../core/may.ts";

// A page's widgets as they're written, by hand or by an agent (pageWrite): the ones to add or change, the ones to take
// off (`remove`, by id), their order, and the page's own title, emoji, about and summary.
interface PageWriteBody {
  widgets?: { id?: string; type?: string; [field: string]: unknown }[] | null;
  remove?: unknown;
  order?: unknown;
  title?: string;
  emoji?: string;
  about?: string | null;
  summary?: string;
}

/* ---------- pages (pages.ts): agents write them with ab_page_*, people by hand ---------- */

export { pageOwner };
export const pageOwnerName = (p: Page) => accounts.byId(pageOwner(p))?.username || "";
export const pageMine = (req: Viewer, p: Page) => !!req.user && pageOwner(p) === req.user.id;
// Whether a person keeps a page (its owner, or a contributor whose role is to edit): they change it, by hand or with any
// agent of theirs. An agent's person is its machine's.
export const pageKeptBy = (p: Page, o: Pick<User, "id" | "username" | "as"> | null | undefined) => atLeast(pageMay(o, p), "edit");
// What an agent hears when it would change a page its person may only comment on, only view, or isn't on.
export function notKept(p: Page, o: User) {
  const own = agentMayNot(o, { kind: "page", id: p.id, title: p.title }, (u) => pageMay(u, p), "edit");
  if (own) return own;
  const owner = pageOwnerName(p) ? `@${pageOwnerName(p)}` : "its owner";
  const who = o.display_name || o.username;
  const role = pageRole(p, o.username);
  if (role === "comment") return { error: `${who} is a Commenter there: they can comment on "${p.title}", not change it, and so can you: say what you'd change with ab_note_comment (page: "${p.id}"), for ${owner} to decide.`, status: 403 };
  if (role) return { error: `${who} is a Viewer there: they can see "${p.title}", not change it or comment on it, and so can you: tell ${who} what you'd change. ${owner === "its owner" ? "Its owner" : owner} says who does what, under Share there.`, status: 403 };
  return { error: `Only the people who keep "${p.title}" change it (${owner} and whoever can edit it), and your person isn't one of them: its owner adds people under Share there.`, status: 403 };
}
export const pageLink = (id: string) => linkTo("page", id);
// A page this request may see, without answering for it.
export const pageSeen = (req: Viewer, id: string) => !!pageMay(req.user, state.pages[id]);
// Pages from when agents were contributors (the one that made it, and the ones people added or started threads with
// on it): each comes off its list, as every agent of the people who keep a page changes it now. Once, at start.
export function agentsOffPages() {
  let n = 0;
  for (const p of Object.values(state.pages))
    for (const c of [...(p.contributors || [])] as { agent?: string; user?: string }[])
      if (c.agent && !c.user) {
        commit({ t: "page.contributor", pid: p.id, who: { agent: c.agent }, remove: true, by: null });
        n++;
      }
  if (n) log(`pages: ${n} agent${n === 1 ? "" : "s"} off the contributors of pages, which are people now`);
}
// The pages a person may see, by id: what a message or a prompt of theirs may name (mentions.ts).
export const pagesSeenBy = (user: User | null) => Object.fromEntries(Object.entries(state.pages).filter(([id]) => pageSeen({ user }, id)));
// Every machine's launches for pages, by the page's ids (`page`: one page's only).
function pageLaunches(page: string | null = null) {
  const out: { id: string; page: string; post: string; agent: string; at: Iso }[] = [];
  for (const D of relay.devices.values())
    for (const l of Object.values(D.store.state.launches)) if (l.page && l.post && (!page || l.page === page)) out.push({ id: relay.idOf(D, l.id), page: l.page, post: relay.idOf(D, l.post), agent: relay.idOf(D, l.agent), at: l.at });
  return out;
}
// The page each thread is on, by the page's ids: the one its person put it on, or it was started from, or made, or
// changed last (pages.ts), over every machine's launches.
// Made again only once a launch or a page changed (a new op, here or on a machine): a contact's records ask it for
// every thread they get. Its callers only read it.
let threadPagesMade: { key: string; out: Record<string, string> } | null = null;
export const threadPages = () => {
  // (A start on a machine is a change to every thread there: touched.ts.)
  const key = `${state.seq} ${state.touched.all} ${relay.idsVersion()} ${[...relay.devices.values()].map((D) => `${D.id}:${D.store.state.touched.all}`).join(" ")}`;
  const make = () => postPages({ launches: pageLaunches(), page_versions: state.page_versions, pages: state.pages, page_posts: state.page_posts });
  if (threadPagesMade?.key !== key) threadPagesMade = { key, out: make() };
  else if (CHECK_ROWS) checkKept("the page each thread is on", threadPagesMade.out, make());
  return threadPagesMade.out;
};
// Whether someone sees a page: its owner, its contributors, and the people in a group it's in.
export const pageSees = (req: Viewer, p: Page) => !!pageMay(req.user, p);
// A page this request may see ("view"), comment on ("comment"), change ("edit"), say who sees and changes it ("own"), or
// do its creator's part of ("manage"), as core/may.ts says: the page, or a 404 (not visible) or 403 (visible, not theirs
// to do) sent.
export function pageOr404(req: Viewer, res: Res, id: string, need: May = "view") {
  const p = state.pages[id];
  const may = pageMay(req.user, p);
  if (!p || !may) return void fail(res, 404, "No such page");
  if (atLeast(may, need)) return p;
  return void fail(res, 403, mayNot(pageRole(p, viewerName(req)), need));
}
// Which threads it names they may see (seesPost), and which agents (seesAgent): their own, and the ones shared with them.
export const asSeen = (req: Viewer, p: Page) => named(pageFor({ ...p, agents: undefined }, pageMine(req, p), pageOwnerName(p), viewerName(req), pageWho(req, p)));
// What of a page's others a request's person knows (policy.ts's pageFor): the threads and the agents it names that they
// may see, and whether they're in a group it's in.
export const pageWho = (req: Viewer, p: Page) => ({ postShown: (id: string) => seesPost(req, postRef(id)), agentShown: (id: string) => seesAgent(req, agentRef(id)), grouped: pageSeen(req, p.id) });
// A page as the web has it: its machine by name, as it names an agent's (core/machines.ts keeps its id on the account).
export const named = <T extends { machine?: string | null }>(p: T | null): T | null => p && { ...p, machine: machineName(recordMachine(p)) };
// A page an agent reaches: one it's on with its person, or in a group with.
export const pageReachable = (p: Page, o: User) => !!pageMay(o, p);

// What a write asks for, checked and merged over the page as it is: its widgets, whole, and the rest as given.
// It throws with what's wrong in all of its widgets at once, and says what was cut or left out of them (`notes`).
// `hand`: by somebody on the page. How a query's panel is called, how wide it is and how its answer shows are theirs to
// change; they may copy one (`copy`: the id of the one on the page that it's like) and take one off. What one asks never
// comes from a browser.
export function pageWrite(p: Page | null, b: PageWriteBody, { panel, hand = false }: { panel?: typeof widgetFrom; hand?: boolean } = {}) {
  const list = b.widgets == null ? [] : b.widgets;
  if (!Array.isArray(list)) throw new Error("widgets is a list of widgets: [{ id, type, title, data }].");
  const byId = new Map((p?.widgets || []).map((w) => [w.id, w]));
  const seen = new Set();
  const tasks = []; // what a tasks widget (or a checklist) puts on the page's tasks: { widget, items }
  const notes = [];
  const wrong = [];
  const widgets = list.flatMap((w) => {
    let out;
    try {
      const id = str(w?.id, 60).trim();
      const like = hand && w?.copy ? byId.get(str(w.copy, 60)) : undefined;
      if (hand && w?.copy && !like) throw new Error(`"${str(w.title, 120) || id}" is a copy of a panel that has been removed.`);
      const prev = byId.get(id) || like;
      // Hand edits, remote collaborators, routines and ab_page_write can only supply saved data.
      const asks = w?.query !== undefined || w?.markers !== undefined;
      if (!panel && (asks || (prev?.query && !hand))) throw new Error(`Widget "${w?.id}" uses a query. Change the query with ab_dashboard_write.`);
      out = (panel || (prev?.query ? dashboardWidgetFrom : widgetFrom))(w, prev, notes);
    } catch (e) {
      wrong.push(e.message);
      return [];
    }
    if (seen.has(out.id)) throw new Error(`Two widgets have the id "${out.id}".`);
    seen.add(out.id);
    if (out.type === "tasks" && taskItems(w).length) tasks.push({ widget: out.id, items: taskItems(w) });
    return [out];
  });
  if (wrong.length) throw new Error(`Nothing was saved:\n${wrong.join("\n")}`);
  const remove = Array.isArray(b.remove) ? b.remove.map((id) => str(id, 60)) : [];
  if (!panel && !hand && remove.some((id) => byId.get(id)?.query)) throw new Error("Remove query panels with ab_dashboard_write.");
  if (remove.some((id) => seen.has(id))) throw new Error("A widget cannot be changed and removed in the same write.");
  const ids = new Set([...(p?.widgets || []).map((w) => w.id), ...widgets.map((w) => w.id)]);
  for (const id of remove) ids.delete(id);
  if (ids.size > PAGE_WIDGETS) throw new Error(`A dashboard holds up to ${PAGE_WIDGETS} widgets.`);
  return {
    widgets,
    remove,
    order: Array.isArray(b.order) ? b.order.map((id) => str(id, 60)) : null,
    title: b.title ? str(b.title, 120).trim() : undefined,
    emoji: b.emoji ? str(b.emoji, 16).trim() : undefined,
    about: b.about != null ? str(b.about, 600) : undefined,
    summary: b.summary ? str(b.summary, 200) : undefined,
    tasks,
    notes,
  };
}

// --- you, from the web UI ---
route("GET", "/api/pages/:id", (req, res, { params }) => {
  if (!pageOr404(req, res, params.id)) return;
  const d = asSeen(req, pageDetail({ ...state, launches: pageLaunches(params.id) }, params.id));
  // Rows of its threads (the archived ones too, which the chrome has none of).
  const onPage = (id) => (id && params.id.includes("~") && !String(id).includes("~") ? `${params.id.split("~")[0]}~${id}` : id);
  const ids = new Set((d.posts || []).map((x) => onPage(x.post)));
  // One its person put on a page by hand, or took off, is where they put it, whatever it changed (its versions still
  // say it did).
  const said = d.comments?.map((c) => ({ ...c, thread: commentThread(c) }));
  for (const c of said || []) if (c.thread) ids.add(c.thread);
  ok(res, { ...d, agents: agentRows(req, "page", state.pages[params.id]), agents_most: mostFor(req.user, "page", state.pages[params.id]), ...(said ? { comments: said, screens: screensOf(state.pages[params.id]) } : {}), threads: rowsFor(req, (s) => s.page === params.id || (ids.has(s.id) && !state.page_posts?.[s.id])) });
});
route("GET", "/api/pages/:id/versions/:v", (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  const v = state.page_versions.find((x) => x.page === p.id && x.v === Number(params.v));
  if (!v) return fail(res, 404, "That version isn't kept any more.");
  ok(res, asSeen(req, { ...p, ...v, id: p.id, version: p.version }));
});
// A picture from elsewhere on the web in a page as it is or was (see /api/sessions/:id/picture).
route("GET", "/api/pages/:id/picture", async (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  const url = String(query.get("url") || "");
  if (!names([p.about, p.widgets], url) && !names(state.page_versions.filter((v) => v.page === p.id).map((v) => v.snapshot), url)) return fail(res, 404, "This page has no such picture.");
  const notSent = () => Promise.reject(Object.assign(new Error("That picture is on its agent's machine, which didn't send it with the page."), { status: 404 }));
  await sendWebPicture(res, `page-${p.id}`, url, query, localPicture(url) ? notSent : null);
});
// A widget of its own, as the document its frame shows: as it is, or as it was when it last changed at version v
// (in an older version of the page). Sandboxed, with no network (live-block.ts).
route("GET", "/api/pages/:id/frame/:wid", (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  const draft = query.get("draft");
  if (draft) {
    const d = drafts.get(draft);
    if (d?.page !== p.id) return fail(res, 404, "No such draft");
    res.writeHead(200, WIDGET_HEADERS);
    return void res.end(d.document);
  }
  const v = Number(query.get("v")) || null;
  const mine = (list) => (list || []).find((x) => x.id === params.wid && x.type === "html" && (!v || x.v === v));
  const w = mine(p.widgets) || (v ? state.page_versions.filter((x) => x.page === p.id).map((x) => mine(x.snapshot.widgets)).findLast(Boolean) : null);
  if (!w) return fail(res, 404, "No such widget, or it isn't kept as it was then.");
  res.writeHead(200, WIDGET_HEADERS);
  res.end(widgetDocument(w.query ? { title: w.title, data: { ...w.shape, data: null } } : w, v && !mine(p.widgets) ? null : p.states?.[w.id]?.v));
});
// One that's being written by hand, before it's saved: its document has an address too, so that whoever writes it sees
// it (`?draft=`, above). The last ones are kept, in memory.
const DRAFTS = 40;
const drafts = new Map<string, { page: string; document: string }>();
route("POST", "/api/pages/:id/frame", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  const b = await readBody<{ title?: string; data?: WidgetGiven["data"] }>(req);
  let w: WidgetWritten;
  try {
    w = widgetFrom({ id: "draft", type: "html", title: str(b.title, 120), data: b.data });
  } catch (e) {
    return fail(res, 400, e.message);
  }
  const draft = randomUUID();
  drafts.set(draft, { page: p.id, document: widgetDocument(w) });
  for (const old of [...drafts.keys()].slice(0, -DRAFTS)) drafts.delete(old);
  ok(res, { draft });
});
// A page's live routines, run while it's open (routines.ts liveRun), on one of its owner's machines: what each
// returned for the filters picked on it, and when. Its owner and contributors run them; someone else who sees it
// gets what was last kept for those filters. A widget of its own asks the routine that keeps it, with its own params.
route("POST", "/api/pages/:id/live", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  const b = await readBody<{ widget?: string; params?: unknown; filters?: unknown }>(req);
  const widget = b.widget ? str(b.widget, 60) : null;
  let asked = {};
  if (widget && b.params && typeof b.params === "object" && !Array.isArray(b.params)) {
    if (JSON.stringify(b.params).length > 4096) return fail(res, 400, "What it asks with is over 4 KB.");
    asked = b.params;
  }
  const inputs = { ...filterInputs(p, b.filters), params: asked };
  const fresh = pageKeptBy(p, req.user);
  const out = await Promise.all(liveOn(p, widget).map(async (r) => ({ id: r.id, name: r.name, every: r.schedule.everyMs, keeps: r.keeps, ...((await routines.liveRun(r.id, inputs, { fresh })) || { at: null, widgets: null }) })));
  ok(res, { routines: out });
});
const liveOn = (p: Page, widget: string | null = null) => Object.values(state.routines).filter((r) => r.page === p.id && !r.archived && r.schedule?.kind === "live" && r.on && r.live_v && (!widget || r.keeps.includes(widget)));
// What they last returned, by widget, for a copy to take home (./alone.ts): asked now where nothing is kept, for someone
// who may ask.
export async function liveOut(p: Page, u: User): Promise<Map<string, unknown>> {
  const inputs = { ...filterInputs(p, {}), params: {} };
  const got = await Promise.all(liveOn(p).map(async (r) => (await routines.liveRun(r.id, inputs, { fresh: false })) || (pageKeptBy(p, u) ? routines.liveRun(r.id, inputs) : null)));
  return new Map(got.flatMap((x) => (x?.widgets || []).map((w): [string, unknown] => [String(w.id), w.data])));
}
// A dashboard's panels for the range and variables you picked (dashboards.ts), as its owner's connectors answer
// them: anyone who sees it asks, and an answer is kept a minute or so for everyone. With `live` (the page's stream),
// the panels answered at once come back now, and each of the rest comes on the stream as a `panel` event as it's
// answered (`key`: the view it asked for, said back); without, it waits for all of them. `look`: one panel, with its
// shape and thresholds as they're being changed by hand, before they're saved. That answer isn't kept.
route("POST", "/api/pages/:id/panels", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (p.kind !== "dashboard") return fail(res, 400, "It isn't a dashboard.");
  const b = await readBody<{ vars?: unknown; range?: string; from?: string | number; to?: string | number; compare?: boolean; panels?: unknown; live?: unknown; key?: string; look?: Pick<WidgetGiven, "id" | "shape" | "thresholds"> }>(req);
  const vars = b.vars && typeof b.vars === "object" && !Array.isArray(b.vars) ? Object.fromEntries(Object.entries(b.vars).slice(0, 8).map(([k, v]) => [str(k, 40), Array.isArray(v) ? v.slice(0, 100).map((x) => str(x, 80)) : str(v, 80)])) : {};
  const asked = { range: b.range ? str(b.range, 10) : undefined, from: b.from ?? undefined, to: b.to ?? undefined, vars, compare: !!b.compare };
  const ids = Array.isArray(b.panels) ? b.panels.map((x) => str(x, 60)) : null;
  const liveId = typeof b.live === "string" ? b.live : null;
  const key = str(b.key, 400);
  if (b.look) {
    if (!pageOr404(req, res, params.id, "edit")) return;
    const w = p.widgets.find((x) => x.query && x.id === b.look.id);
    if (!w) return fail(res, 404, "The panel isn't on the dashboard any more.");
    try {
      const { shape, thresholds } = b.look;
      return ok(res, await dashboards.run({ ...p, widgets: [dashboardWidgetFrom({ id: w.id, type: w.type, shape, thresholds }, w, [])] }, asked, { pendingWrites: [] }));
    } catch (e) {
      return fail(res, 400, e.message);
    }
  }
  const onPanel = liveId && live.pageOf(req, liveId) ? (a) => live.tell(req, liveId, "panel", { page: p.id, key, panel: a }) : null;
  try {
    ok(res, await dashboards.run(p, asked, { ids, onPanel }));
  } catch (e) {
    fail(res, 400, e.message);
  }
});
// What you decide on a page without editing it: OK what one of a list's items asks your OK for (ask: "ok"), or say
// not now; pick one of its options (or take the pick back). Each is a version by you, said in words, and a decision
// the thread that asked is waiting on (the one that last wrote the widget), so the answer names it and what to tell
// it; the page sends that as your message, which wakes it if it ended. (A page's checklist is your tasks, ticked as
// tasks are.)
route("POST", "/api/pages/:id/act", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  if (p.archived) return fail(res, 400, `"${p.title}" is archived.`);
  const b = await readBody<{ act?: string; widget?: string; item?: { text?: string; i?: number } }>(req);
  const act = String(b.act || "");
  const w = p.widgets.find((x) => x.id === str(b.widget, 60));
  const fits = w && !w.query && ((w.type === "list" && ["ok", "no"].includes(act)) || (w.type === "options" && ["pick", "unpick"].includes(act)));
  if (!fits) return fail(res, 400, "There's nothing to do that to.");
  const items = (w.data?.items || []).map((it) => ({ ...it }));
  const key = w.type === "options" ? "name" : "text";
  const want = str(b.item?.text, 500);
  let i = Number(b.item?.i);
  if (!(items[i] && items[i][key] === want)) i = items.findIndex((it) => it[key] === want);
  if (i < 0) return fail(res, 409, "That changed since you looked. Look again.");
  const it = items[i];
  const who = viewerName(req);
  const q = (t) => `“${String(t).length > 90 ? `${String(t).slice(0, 89)}…` : t}”`;
  let summary;
  if (act === "ok" || act === "no") {
    if (it.ask !== "ok") return fail(res, 400, "It doesn't ask for an OK.");
    Object.assign(it, { ok: act === "ok", ok_by: who, ok_at: new Date().toISOString() });
    summary = act === "ok" ? `OK'd ${q(it.text)}` : `Said not now to ${q(it.text)}`;
  } else {
    items.forEach((x, j) => (j === i && act === "pick" ? (x.chosen = true) : delete x.chosen));
    summary = act === "pick" ? `Picked ${q(it.name)}` : `Took back the pick of ${q(it.name)}`;
  }
  const asker = act === "unpick" ? null : askerOf(p, w.id, req);
  const before = p.version;
  commit({ t: "page.write", pid: p.id, by: { user: who }, hand: true, widgets: [widgetFrom({ id: w.id, data: { items } }, w)], summary });
  const what = act === "ok" ? `I OK'd ${q(it.text)}` : act === "no" ? `I said not now to ${q(it.text)}` : `I picked ${q(it.name)} in ${q(w.title || "the options")}`;
  ok(res, { version: p.version, changed: p.version !== before, tell: asker ? { post: asker, text: `${what}, on the ${typeOfPage(p)} ${q(p.title)}: ${pageLink(p.id)}` } : null });
});
// The thread that last wrote a widget, the one that put a question or options on it: when it's one the person
// deciding owns (the page sends it their answer as their message).
function askerOf(p: Page, wid: string, req: Viewer) {
  const w = p.widgets.find((x) => x.id === wid);
  const post = w?.by?.post || state.page_versions.filter((v) => v.page === p.id && v.by?.post && v.changes?.some((c) => c.id === wid)).at(-1)?.by.post;
  const r = post && postRef(post);
  return r && isOwner(req, r.D) ? post : null;
}
// A page you start by hand. Most are made by agents, asked to in a post.
route("POST", "/api/pages", async (req, res) => {
  const b = await readBody<{ title?: string; emoji?: string; about?: string; color?: string }>(req);
  const title = str(b.title, 120).trim();
  if (!title) return fail(res, 400, "A page needs a title.");
  const pid = uuidv7();
  commit({ t: "page.create", pid, title, emoji: b.emoji ? str(b.emoji, 16) : undefined, about: str(b.about, 600), color: isColor(b.color) ? b.color : null, by: { user: viewerName(req) }, owner: req.user.id, contributors: [], widgets: [], hand: true });
  ok(res, { id: pid });
});
route("POST", "/api/pages/:id/write", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  const b = await readBody<PageWriteBody>(req);
  // An artifact has no widgets (design/artifacts.md): by hand, only its title, icon and words.
  if (p.kind === "artifact" && (b.widgets?.length || (Array.isArray(b.remove) && b.remove.length) || (Array.isArray(b.order) && b.order.length))) return fail(res, 400, "An artifact has no widgets: its files are what it shows.");
  const { tasks: _, notes: __, ...w } = pageWrite(p, b, { hand: true });
  const before = p.version;
  commit({ t: "page.write", pid: p.id, by: { user: viewerName(req) }, hand: true, ...w });
  if (p.dash && p.version !== before) dashboards.tidy(p);
  ok(res, { version: p.version, changed: p.version !== before });
});
route("POST", "/api/pages/:id/restore", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  const v = Number((await readBody<{ v?: number }>(req)).v);
  const version = state.page_versions.find((x) => x.page === p.id && x.v === v);
  if (!version) return fail(res, 404, "Version no longer available.");
  const conflict = dashboardConflict(p, version.snapshot, req.user.id);
  if (conflict) return fail(res, 400, conflict);
  const back = p.kind === "artifact" ? await rowsBack(p, v, req.user as User) : null;
  if (back && "error" in back) return fail(res, 503, back.error);
  const before = p.version;
  const hadQueries = !!p.dash;
  commit({ t: "page.restore", pid: p.id, v, by: { user: viewerName(req) }, ...back });
  if (p.dash) dashboards.tidy(p);
  else if (hadQueries) dashboards.forget(p.id);
  ok(res, { version: p.version, changed: p.version !== before });
});
route("POST", "/api/pages/:id/color", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "own");
  if (!p) return;
  commit({ t: "page.color", pid: p.id, color: (await readBody<{ color?: string | null }>(req)).color || null });
  ok(res);
});
// Put someone with an account here on it, say what they may do with it (`role`: view, comment, edit or own, and every agent
// of theirs with them; without it, what they may already, or edit for someone new), or take them off.
route("POST", "/api/pages/:id/contributors", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "own");
  if (!p) return;
  const b = await readBody<{ user?: string; remove?: boolean; role?: unknown }>(req);
  if (!b.user) return fail(res, 400, "Say who: a page's contributors are people. An agent goes on one under Agents.");
  if (b.role != null && !isRole(b.role)) return fail(res, 400, noRole(ROLES_ON.page));
  const u = accounts.byUsername(str(b.user, 80).trim().replace(/^@/, ""));
  if (!u) return fail(res, 404, "No one with that username here.");
  if (u.id === pageOwner(p)) return fail(res, 400, `@${u.username} made "${p.title}", so @${u.username} stays.`);
  const stranger = b.remove ? null : notContact(pageOwner(p), u);
  if (stranger) return fail(res, 409, stranger);
  const role = isRole(b.role) ? b.role : undefined;
  const asked = elsewhere.ask(`page:${p.id}`, p.title, u.id, !!b.remove, role);
  if (asked) return asked.error ? fail(res, asked.status || 400, asked.error) : ok(res, asked);
  commit({ t: "page.contributor", pid: p.id, who: { user: u.username }, ...(role ? { role } : {}), remove: !!b.remove, by: viewerName(req) });
  ok(res, { user: u.username, role: pageRole(state.pages[p.id], u.username) });
});
// Take yourself off one shared with you.
route("POST", "/api/pages/:id/leave", (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (pageMine(req, p)) return fail(res, 400, "You made this page. Archive the page instead.");
  if (contributes(p, viewerName(req))) commit({ t: "page.contributor", pid: p.id, who: { user: viewerName(req)! }, remove: true, by: viewerName(req) });
  ok(res);
});
route("POST", "/api/pages/:id/archive", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "own");
  if (!p) return;
  const archived = !!(await readBody<{ archived?: boolean }>(req)).archived;
  commit({ t: "page.archive", pid: p.id, archived });
  // Its routines go with it, and come back with it: how many did.
  ok(res, { routines: routinesArchivedWith("page", p.id, archived, { user: viewerName(req) }) });
});
// Put one of your threads on the page, moving it off the one it's on, or take it off (`remove`): by hand, ahead of
// the page it worked out (postPages), and its agent hears so with its next message (pageNewsFor).
route("POST", "/api/pages/:id/threads", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  const b = await readBody<{ post?: string; remove?: boolean }>(req);
  const t = b.post ? postRef(str(b.post, 300)) : null;
  if (!t || !isOwner(req, t.D)) return fail(res, 404, "No such thread of yours.");
  const on = threadPages()[t.id] || null;
  // Its machine hears where it is, so it asks for its news (pageNewsFor) with its next message.
  const tell = (pid) => relay.command(t.D, "post.page", { post: t.local, pid }, { by: viewerName(req), wait: 15e3 }).catch(() => null);
  if (b.remove) {
    if (on === p.id) {
      commit({ t: "page.post", post: t.id, pid: null, was: p.id, by: byYou(req) });
      await tell(null);
    }
    return ok(res);
  }
  if (p.archived) return fail(res, 400, `"${p.title}" is archived. Unarchive it to put threads on it.`);
  const shared = on === p.id ? null : keptOut(t.s, { page: p.id });
  if (shared) return fail(res, 403, `${shared} Pick another mode for ${whoOf(t.id)} first.`);
  putOn(req, "page", p.id, relay.idOf(t.D, t.s.agent), { needs: "edit" });
  if (on !== p.id) {
    commit({ t: "page.post", post: t.id, pid: p.id, was: on, by: byYou(req) });
    await tell(p.id);
  }
  ok(res);
});
// A thread its person put on a page by hand, or took off one, hears so with its next message, once.
export function pageNewsFor(post: string) {
  const m = state.page_posts?.[post];
  if (!m || m.told) return null;
  commit({ t: "page.told", post });
  const p = postRef(post);
  const pg = state.pages[m.page || m.was];
  if (!p || !pg) return null;
  const owner = ownerOf(p.D);
  const person = owner?.display_name || owner?.username || "The person";
  // As its agent sees it: one it isn't on has no name for it.
  const o = owner && actingAs(owner, { agent: relay.idOf(p.D, p.s.agent), post, launch: null });
  if (!pageMay(o, pg)) return m.page ? null : `${person} took this thread off the artifact it was on: it isn't one of that artifact's threads any more.`;
  const type = typeOfPage(pg);
  if (!m.page) return `${person} took this thread off the ${type} "${pg.title}" (${pg.id}): it isn't one of the ${type}'s threads any more.`;
  const edit = writesPages(p.agent?.kind) && pageKeptBy(pg, o);
  const comment = !edit && atLeast(pageMay(o, pg), "comment");
  return `${person} put this thread on the ${type} "${pg.title}" (${pg.id}, v${pg.version}): it's one of the ${type}'s threads now. ab_page_read reads it${edit ? `; ${changedWith(pg)} with that id changes it` : comment ? `; ab_note_comment with page: "${pg.id}" comments on it, and you can't change it` : "; you can't change it"}.`;
}
// Where a post that changes a page starts, on a machine: where its latest post there with a folder worked, or the
// machine's home folder (it decides).
export function pageRoot(id: string, D: Device) {
  const posts = state.page_versions.filter((v) => v.page === id && v.by?.post).map((v) => postRef(v.by.post)).filter((p) => p && (!D || p.D === D)).reverse();
  return posts.find((p) => p.s.root)?.s.root || null;
}

// --- agents, through their machine (ab_page_list, ab_page_read, ab_page_write) ---
// An agent reads the pages it may see, and does on each what it may there (core/may.ts): `role`, when its person is on
// someone else's, or when it may do less than change one of theirs.
function roleSaid(p: Page, o: User): { role?: May } {
  const may = pageMay(o, p);
  if (pageOwner(p) !== o.id) return pageRole(p, o.username) && may ? { role: may } : {};
  return may && !atLeast(may, "edit") ? { role: may } : {};
}
export const pageForAgent = (p: Page, o: User) => ({ id: p.id, ...(p.kind ? { kind: p.kind } : {}), type: typeOfPage(p), title: p.title, emoji: p.emoji, about: p.about, version: p.version, updated: p.updated, url: pageLink(p.id), can_edit: pageKeptBy(p, o), can_comment: atLeast(pageMay(o, p), "comment"), ...roleSaid(p, o), archived: !!p.archived, kept_by: [pageOwnerName(p), ...p.contributors.filter((c) => atLeast(roleOf(c), "edit")).map((c) => c.user)].filter(Boolean).map((u) => `@${u}`) });
// What readers set in a widget of its, if anything (live-state.ts).
const stateOf = (p: Page, wid: string) => (p.states?.[wid] ? { state: p.states[wid].v, state_set: p.states[wid].at } : {});
function pageReadForAgent(D: Device, o: User, me: Asker, id: string) {
  const p = state.pages[id];
  if (!p || !pageReachable(p, o)) return notThere(o, "page", id, "ab_page_list");
  const versions = state.page_versions.filter((v) => v.page === p.id).slice(-10).reverse().map((v) => ({ v: v.v, at: v.at, by: versionBy(v.by, me.post, o), summary: v.summary }));
  // Which routine keeps each widget it does: a write to one is overwritten on that routine's next run.
  const keptBy = {};
  for (const r of Object.values(state.routines)) if (r.page === p.id && !r.archived) for (const wid of r.keeps) keptBy[wid] = `${r.name} (routine "${r.id}", ${everyText(r.schedule)}${r.live_v && r.on ? "" : ", not running"})`;
  // A tasks widget shows the person's tasks on the page: they're its items.
  const said = pageCommentsForAgent(p, o, me);
  const comments = said.length ? { comments: said } : {};
  const items = p.widgets.some((w) => w.type === "tasks") ? pageTaskRows(o.id, p.id, me.agent) : null;
  const base = { ...pageForAgent(p, o), versions, ...comments };
  const widgets = p.widgets.map(({ id: wid, type, title, width, stack, data, query, shape, thresholds, markers }) => ({
    id: wid, type, title, width, ...(stack ? { stack } : {}),
    ...(keptBy[wid] ? { kept_by: keptBy[wid] } : {}),
    ...(query ? { query, shape, ...(thresholds ? { thresholds } : {}), ...(markers ? { markers } : {}) }
      : { data: type === "tasks" ? { items } : data }),
    ...stateOf(p, wid),
  }));
  return p.kind === "dashboard" ? { ...base, dash: p.dash, panels: widgets } : { ...base, widgets };
}
// A dashboard as an agent reads it: its panels, and what each answered for the range it opens on (kept a minute or
// so for everyone, so reading it again soon asks nothing).
export async function dashboardReadForAgent(D: Device, o: User, me: Asker, id: string) {
  const r = pageReadForAgent(D, o, me, id);
  const p = state.pages[id];
  if ("error" in r || !("panels" in r) || p?.kind !== "dashboard" || !p.widgets.some(isPanel)) return r;
  const ran = await dashboards.run(p, {});
  const said = new Map(ran.panels.map((a) => [a.id, a]));
  return { ...r, view: ran.view, panels: r.panels.map((x) => (said.has(x.id) ? { ...x, answer: answerForAgent(said.get(x.id)) } : x)) };
}
// What a panel answered, as an agent reads it: what it drew, and how it went.
function answerForAgent(a) {
  return { ...(a.data ? { data: a.data.x ? { ...a.data, x: a.data.x.length > 12 ? [...a.data.x.slice(0, 3), `…${a.data.x.length - 6} more…`, ...a.data.x.slice(-3)] : a.data.x, times: undefined } : a.data } : {}), ...(a.error ? { error: a.error } : {}), ...(a.stale ? { stale: `the last good answer, from ${a.at}` } : {}), ...(a.notes?.length ? { notes: a.notes } : {}), ms: a.ms, source: a.source?.id, ...(a.link ? { link: a.link } : {}) };
}
// What a panel drew in its test run, in a line: "3 series of 96 points: core-api, ledger, erp-sync (812 ms)".
function testLine(w, a) {
  if (a.error && !a.stale) return `${w.id}: failed: ${a.error}`;
  const d = a.data || {};
  const drew = w.type === "html" ? `${d.rows?.length || 0} rows${d.rows?.[0] ? `, the first ${JSON.stringify(d.rows[0])}` : ""}: look at it on the dashboard` : w.type === "metric" ? `${d.value}${d.unit ? ` ${d.unit}` : ""}${d.change ? ` (${d.change})` : ""}${d.status ? `, ${d.status}` : ""}` : w.type === "chart" ? `${d.series?.length || 0} series of ${d.x?.length || 0} points${d.series?.length ? `: ${d.series.map((x) => x.name).slice(0, 6).join(", ")}` : ""}${d.series?.length && d.series.every((x) => x.values.every((v) => v == null)) ? " (all empty)" : ""}` : w.type === "table" ? `${d.rows?.length || 0} rows${d.rows?.[0] ? `, the first ${JSON.stringify(d.rows[0])}` : ""} (columns ${JSON.stringify(d.columns || [])})` : `${d.items?.length || 0} items${d.items?.[0] ? `, the first "${d.items[0].text}"` : ""}`;
  return `${w.id}: ${drew} (${a.ms ?? "?"} ms${a.cached ? ", kept from a moment ago" : ""})${a.notes?.length ? `. ${a.notes.join(" ")}` : ""}`;
}
// The owner's credentials run the queries, so only the owner connects the first source, and a widget a routine keeps
// can't ask one too.
function dashboardConflict(p: Page | null, after: { widgets: WidgetWritten[]; dash?: PageDash }, uid: string) {
  if (!p || !usesConnector(after)) return null;
  if (!usesConnector(p) && pageOwner(p) !== uid) return "Only the owner can connect the first data source.";
  const queries = new Set(after.widgets.filter(isPanel).map((w) => w.id));
  if (!queries.size) return null;
  const r = Object.values(state.routines).find((r) => r.page === p.id && !r.archived && r.keeps.some((id) => queries.has(id)));
  return r ? `Routine "${r.name}" keeps ${r.keeps.filter((id) => queries.has(id)).join(", ")}. Remove the routine before adding a query to the same widget.` : null;
}

// Only connector panels need a trial run. Assign saved widgets, their states and tasks after
// validation and successful trials, so a failed query or dry run has no side effects on the page.
export async function dashboardWriteForAgent(D: Device, o: User, me: Asker, b) {
  const by = { agent: me.agent, post: me.post };
  const id = b.dashboard ? str(b.dashboard, 60) : null;
  // One it can't see is as one that isn't there, title or not: an id is for changing one, and agentbook gives a new one its own.
  const p = id && state.pages[id] && pageReachable(state.pages[id], o) ? state.pages[id] : null;
  if (id && !p) return notThereYet(o, "dashboard", id, "dashboard");
  if (p?.kind === "artifact") return { error: `"${p.title}" is an artifact. Use ab_artifact_write.`, status: 400 };
  if (p && !pageKeptBy(p, o)) return notKept(p, o);
  if (p?.archived) return { error: `"${p.title}" is archived.`, status: 400 };
  const title = str(b.title, 120).trim();
  if (!p && !title) return { error: "A new dashboard needs a title.", status: 400 };
  const list = b.panels == null ? [] : b.panels;
  if (!Array.isArray(list)) return { error: "panels must be a list of widgets with data or a query.", status: 400 };
  const byId = new Map((p?.widgets || []).map((w) => [w.id, w]));
  const wrong = [];
  let dash: PageDash;
  try {
    dash = dashFrom({ vars: b.vars, range: b.range, datasets: b.datasets }, p?.dash);
  } catch (e) {
    return { error: `Nothing was saved:\n${e.message}`, status: 400 };
  }
  // A panel that names a dataset is written with its query; a dataset that changed is written in each that has it.
  const named = (w) => {
    const was = byId.get(str(w?.id, 60).trim());
    if (w?.query === null) return w;
    const query = w?.query ?? (was?.query?.dataset ? was.query : null);
    const markers = w?.markers === undefined && was?.markers?.dataset ? was.markers : w?.markers;
    return { ...w, ...(query ? { query: queryOf(query, dash.datasets) } : {}), ...(markers ? { markers: queryOf(markers, dash.datasets) } : {}) };
  };
  const sent = new Set([...list.map((w) => str(w?.id, 60).trim()), ...(Array.isArray(b.remove) ? b.remove : []).map((x) => str(x, 60))]);
  const follow = b.datasets == null ? [] : (p?.widgets || []).filter((w) => !sent.has(w.id) && (w.query?.dataset || w.markers?.dataset)).filter((w) => {
    const gone = [w.query?.dataset, w.markers?.dataset].find((d) => d && !dash.datasets?.[d]);
    if (gone) wrong.push(`The panel "${w.id}" asks the dataset "${gone}", which this takes off: give it a query of its own, or remove it too.`);
    return !gone && JSON.stringify([named(w).query, named(w).markers]) !== JSON.stringify([w.query, w.markers]);
  });
  if (wrong.length) return { error: `Nothing was saved:\n${wrong.join("\n")}`, status: 400 };
  const widgets = [...list, ...follow.map((w) => ({ id: w.id, query: w.query, markers: w.markers }))];
  let change: ReturnType<typeof pageWrite>;
  try {
    change = pageWrite(p, { ...b, widgets }, { panel: (w, prev, notes) => dashboardWidgetFrom(named(w), prev, notes) });
  } catch (e) {
    return { error: e.message, status: 400 };
  }
  const { widgets: panels, notes, tasks, ...meta } = change;
  // The dashboard as the write would leave it, its new and changed panels run on it.
  const pid = p?.id || uuidv7();
  const draft = { id: pid, owner: p ? p.owner : o.id, dash, widgets: p ? writtenPage(p, change).widgets : panels };
  const tried = panels.filter(isPanel);
  // Editing saved widgets on an existing page keeps the legacy record.
  const settings = !p || p.dash || tried.length || Object.keys(dash.datasets || {}).length || b.range != null || dash.vars.length ? { dash } : {};
  const conflict = dashboardConflict(p, draft, o.id);
  if (conflict) return { error: conflict, status: 400 };
  const off = statesWrong(b.states, { page: { ...p, widgets: draft.widgets } as Page });
  if (off) return { error: off, status: 400 };
  const before = p?.version;
  const pendingWrites: (() => void)[] = [];
  const ran = tried.length ? await dashboards.run(draft, {}, { ids: tried.map((w) => w.id), pendingWrites }) : { panels: [], view: null };
  const lines = tried.map((w) => testLine(w, ran.panels.find((a) => a.id === w.id) || { error: "It didn't run." }));
  const failed = ran.panels.filter((a) => a.error && !a.stale);
  const tests = { view: ran.view, lines };
  // The first visible panel starts sharing numbers, even when a dataset already existed. Check the audience
  // after the trial because inviting someone doesn't change the dashboard version.
  if (p && !p.widgets.some(isPanel) && draft.widgets.some(isPanel)) {
    const outside = connection.people.spacePeople({ space: `page:${p.id}` }).map((x) => accounts.byId(x.user_id)?.username).filter(Boolean);
    if (outside.length) notes.push(`${outside.map((u) => `@${u}`).join(", ")} on another agentbook ${outside.length === 1 ? "is" : "are"} on this dashboard or invited, and will see the latest numbers for the default range and filters.`);
  }
  if (b.test) return { test: true, tests, notes };
  if (failed.length && !b.keep_failing) return { error: `Nothing was saved: ${failed.length === 1 ? "a panel" : `${failed.length} panels`} failed its test run, ${ran.view ? `for ${ran.view.range || "its range"} with ${JSON.stringify(ran.view.vars)}` : ""}:\n${lines.join("\n")}\nFix the query (ab_source discover and query help), or send keep_failing: true to save it as it is.`, status: 400 };
  // Another write or a permission change may have landed while the connector was running.
  if (p && (!pageKeptBy(p, o) || p.archived)) return notKept(p, o);
  if (state.pages[pid]?.version !== before) return { error: "Dashboard changed during the test. Read the latest version and retry.", status: 409 };
  const changed = dashboardConflict(p, draft, o.id);
  if (changed) return { error: changed, status: 409 };
  if (!p) {
    commit({ t: "page.create", pid, kind: "dashboard", dash, title, emoji: meta.emoji || "📊", about: meta.about || "", by, owner: o.id, contributors: [], widgets: panels, summary: meta.summary || "Made the dashboard" });
  } else {
    commit({ t: "page.write", pid, by, widgets: panels, ...settings, ...meta });
  }
  const saved = state.pages[pid];
  for (const save of pendingWrites) save();
  dashboards.tidy(saved);
  setStates(b.states, { page: saved }, o.username);
  return { id: pid, version: saved.version, ...(p ? { changed: saved.version !== before } : { created: true }), url: pageLink(pid), notes, tests, ...pageTasksFrom(o, me, pid, tasks) };
}
// Who made a page's version, as an agent of `o` reads it: "heron (Claude), in "Build the dashboard"", "alice,
// by hand" (its own person), "@alice, by hand", or "you, in this thread".
export function versionBy(by, post: string, o = null) {
  if (by?.user) return `${by.user === o?.username ? o.display_name || o.username : `@${by.user}`}, by hand`;
  if (by?.post && by.post === post) return "you, in this thread";
  // Another thread, and its agent, only as its reader may see them.
  const theirs = (D) => !!o && ownerOf(D)?.id === o.id;
  const p = by?.post && postRef(by.post) && (!o || agentSees(o, by.post)) ? postRef(by.post) : null;
  const a = by?.agent && agentRef(by.agent);
  const agent = a ? (theirs(a.D) || knowsAgent({ user: o }, a.id) ? a.a.name : "an agent") : by?.agent || "an agent";
  return p && (theirs(p.D) || seesPost({ user: o }, p)) ? `${wholeName(p.s.label, agent)}, in "${titleOf(p.s).slice(0, 80)}"` : agent;
}
// The page a post is for: the one its person put it on by hand, or it was written from (by any of its launches, so
// writing on it again keeps it), or the one it made when it was asked for one. With what its agent needs to know it without reading it first:
// what's on it, its last change, and the other open posts on it. (`post`, `launch`, `agent`: the page's ids.)
export function postPage(post: string, launch, agent, o = null) {
  const launches = [];
  const l = launch && relay.resolve(launch);
  if (l) launches.push(l.D.store.state.launches[l.local]);
  const pr = post && postRef(post);
  if (pr) for (const x of Object.values(pr.D.store.state.launches)) if (x.post === pr.local) launches.push(x);
  // The page its person put it on by hand comes first; taken off one, it's on none (postPages).
  const byHand = post && state.page_posts?.[post];
  const asked = byHand ? byHand.page : launches.find((x) => x?.page)?.page;
  if (!asked) return null;
  const id = asked === "new" ? state.page_versions.find((v) => v.v === 1 && post && v.by?.post === post)?.page : asked;
  const p = id && state.pages[id];
  if (!p) return asked === "new" ? { new: true } : null;
  // A page its person may see, with the threads on it they may see: a start can name any page it likes.
  if (!pageSeen({ user: o }, p.id)) return null;
  const seen = (x) => !o || (seesPost({ user: o }, x) && agentSees(o, x.id, x));
  const launched = new Set();
  for (const D of relay.devices.values()) for (const x of Object.values(D.store.state.launches)) if (x.page === p.id && x.post) launched.add(relay.idOf(D, x.post));
  const wrote = new Set(state.page_versions.filter((v) => v.page === p.id && v.by?.post && Date.now() - Date.parse(v.at) < 864e5).map((v) => v.by.post));
  // The other open threads on it: started from it, changed it in the last day, or put on it by hand (and not one
  // taken off it, or put on another).
  const put = state.page_posts || {};
  const others = [...allPosts()].filter((x) => x.id !== post && x.s.state !== "done" && !x.s.archived && (put[x.id] ? put[x.id].page === p.id : launched.has(x.id) || wrote.has(x.id)) && seen(x));
  return {
    id: p.id,
    // What it is ("dashboard", "page", "canvas"…), whether it's files, and the tool that changes it.
    type: typeOfPage(p),
    files: p.kind === "artifact",
    change: changedWith(p),
    title: p.title,
    about: p.about,
    version: p.version,
    url: pageLink(p.id),
    made: asked === "new",
    put: !!byHand,
    // Someone else's page its person is on: who sees it and who changes it are its owner's to say.
    owner: o && pageOwner(p) !== o.id ? pageOwnerName(p) || null : null,
    archived: !!p.archived,
    canEdit: !!agent && pageKeptBy(p, o),
    canComment: !!agent && atLeast(pageMay(o, p), "comment"),
    last: p.last ? { at: p.last.at, by: versionBy(p.last.by, post, o), summary: p.last.summary } : null,
    widgets: p.widgets.map((w) => ({ id: w.id, title: w.title, what: outline(w) })),
    others: others.map((x) => ({ label: x.s.label, agent: x.agent?.name, title: titleOf(x.s), working: x.s.busy || x.s.state === "working" })),
  };
}
// Make a page (no `page`, and a title), or change one its person keeps.
export function pageWriteForAgent(D: Device, o: User, me: Asker, b): Reply & { id?: string } {
  const by = { agent: me.agent, post: me.post };
  const at = b.page ? state.pages[str(b.page, 60)] : null;
  // One it can't see is as one that isn't there, title or not: an id is for changing one, and agentbook gives a new one its own.
  const p = at && pageReachable(at, o) ? at : null;
  if (b.page && !p) return notThereYet(o, "page", str(b.page, 60), "page");
  // Archived, with its routines, as an Owner does from the page: on its own, nothing written.
  if (b.archive === true) {
    if (!p) return { error: "Say which artifact to archive: page, its id.", status: 400 };
    const led = atLeast(pageMay(o, p), "own") || leadShelves(o, "page", p.id, p.title, pageMay(personOf(o), p));
    if (led !== true) return led || { error: `Not archived: an Owner of "${p.title}" archives it, and you aren't one.`, status: 403 };
    commit({ t: "page.archive", pid: p.id, archived: true });
    routinesArchivedWith("page", p.id, true, by);
    return { id: p.id, archived: true, url: pageLink(p.id) };
  }
  if (!p) {
    const title = str(b.title, 120).trim();
    if (!title) return { error: "A new dashboard needs a title.", status: 400 };
    let w;
    try {
      w = pageWrite(null, b);
    } catch (e) {
      return { error: e.message, status: 400 };
    }
    const { tasks, notes, ...made } = w;
    w = made;
    const off = statesWrong(b.states, { page: { widgets: w.widgets } as Page });
    if (off) return { error: off, status: 400 };
    const pid = uuidv7();
    commit({ t: "page.create", pid, title, emoji: w.emoji, about: w.about || "", color: isColor(b.color) ? b.color : null, by, owner: o.id, contributors: [], widgets: w.widgets, summary: w.summary });
    setStates(b.states, { page: state.pages[pid] }, o.username);
    const advice = pageAdvice({ after: state.pages[pid]?.widgets || w.widgets, written: w.widgets, made: true }).lines;
    return { id: pid, version: 1, created: true, url: pageLink(pid), notes, advice, ...pageTasksFrom(o, me, pid, tasks) };
  }
  if (!pageKeptBy(p, o)) return notKept(p, o);
  if (p.archived) return { error: `"${p.title}" is archived.`, status: 400 };
  if (p.kind === "artifact") return { error: `"${p.title}" is an artifact: its files are what it shows, and ab_artifact_write changes them.`, status: 400 };
  let w;
  try {
    w = pageWrite(p, b);
  } catch (e) {
    return { error: e.message, status: 400 };
  }
  const { tasks, notes, ...change } = w;
  const before = p.version;
  const had = p.widgets.slice();
  const off = statesWrong(b.states, { page: { ...p, widgets: writtenPage(p, change).widgets } as Page });
  if (off) return { error: off, status: 400 };
  commit({ t: "page.write", pid: p.id, by, ...change });
  setStates(b.states, { page: p }, o.username);
  const changed = p.version !== before;
  // What the page's shape says back (page-shape.ts): repeats, and more widgets than read well.
  const advice = changed ? pageAdvice({ before: had, after: state.pages[p.id].widgets, written: change.widgets }).lines : [];
  return { id: p.id, version: p.version, changed, url: pageLink(p.id), notes, advice, ...pageTasksFrom(o, me, p.id, tasks) };
}
// What a write's tasks widgets did to the person's tasks on the page: { tasks: [what happened to each item] }, or
// nothing when it wrote none.
export function pageTasksFrom(o: User, me: Asker, pid: string, tasks) {
  const items = (tasks || []).flatMap((x) => x.items);
  return items.length ? { tasks: pageTasksForAgent(o, me, pid, items) } : {};
}
// A page's checklist is the person's tasks on it. What an agent writes in a tasks widget: each item one of their
// tasks. One with an id, or that looks like a task already on the page, is that task: its note changes, it's ticked
// or unticked as `done` says (as with ab_tasks, from the agent's thread, though it unticks only what an agent
// ticked), and its text changes too when it gave the id. An open task on no page that looks the same (a to-do it
// left before) joins the page, where it's one the agent may change: being on its page would let it. The rest are added on
// top of their list, in the order given, from its thread and linked to it, in the workspace it works in, and for its agent
// when `for` is "me". Answers what happened to each.
function pageTasksForAgent(o: User, me: Asker, page: string, items) {
  const owner = o.id;
  const mine = Object.values(state.tasks).filter((t) => t.owner === owner && !t.removed && (onTaskPage(t, page) || atLeast(taskMay(o, t), "edit")));
  const onPage = mine.filter((t) => onTaskPage(t, page));
  const taken = new Set();
  const free = (t) => t && !taken.has(t.id);
  const like = (it, list) => list.find((t) => free(t) && t.text === it.text) || list.find((t) => free(t) && alike(it.text, t.text));
  const agentFor = (f) => (!f || /^(you|them|the person|person)$/i.test(f) ? null : /^(me|myself|agent)$/i.test(f) ? me.agent || null : agentNamed(f, owner));
  const found = items.map((it) => {
    const t = it.id ? mine.find((x) => x.id === it.id) : like(it, onPage) || like(it, mine.filter((x) => !x.done && !pagesOfTask(x).length));
    if (t) taken.add(t.id);
    return t || null;
  });
  const fresh = items.filter((it, i) => !found[i] && !it.id);
  const ranks = mine.map((t) => t.rank);
  let rank = (ranks.length ? Math.min(...ranks) : 0) - fresh.length;
  const ws = Object.values(state.workspaces).find((w) => w.owner === owner && inWorkspace(w, me));
  const at = new Date().toISOString();
  return items.map((it, i) => {
    const t = found[i];
    if (!t && it.id) return { id: it.id, missing: true };
    if (!t) {
      const op = commit({ t: "task.add", tid: taskId(), owner, text: it.text, note: it.note || undefined, page, workspace: ws?.id || null, agent: agentFor(it.for), rank: rank++, from: me.post, posts: [{ post: me.post, at, by: "agent" }] });
      if (it.done) commit({ t: "task.done", tid: op.tid, done: true, by: me.post });
      return { id: op.tid, text: it.text, added: true, ...(it.done ? { done: true } : {}) };
    }
    // Found on another page (or none), it joins this one too.
    const joined = !onTaskPage(t, page);
    if (joined) commit({ t: "task.page", tid: t.id, page, by: "agent" });
    const edit = { ...(it.note && it.note !== (t.note || "") && (!joined || !t.note) ? { note: it.note } : {}), ...(it.id && it.text && it.text !== t.text && !joined ? { text: it.text } : {}) };
    if (Object.keys(edit).length) commit({ t: "task.edit", tid: t.id, ...edit });
    // It unticks only what an agent ticked: what the person or a connector ticked stays ticked.
    const tick = it.done !== null && it.done !== t.done && (it.done || t.done_by === "agent") ? tickForAgent(o, t.id, it.done, me.post) : null;
    return { id: t.id, text: t.text, done: t.done, ...(joined ? { joined: true } : Object.keys(edit).length ? { changed: true } : {}), ...(tick?.ok ? { [it.done ? "ticked" : "unticked"]: true } : {}), ...(tick?.closes ? { closes: tick.closes } : {}) };
  });
}
// The person's tasks on a page, for an agent: the open ones in their order, then the ones done in the last two
// weeks. `for`: "me" when they're for the agent reading them, "you" when they're the person's, or nobody's yet.
export function pageTaskRows(owner, page, agent) {
  const list = Object.values(state.tasks).filter((t) => t.owner === owner && !t.removed && onTaskPage(t, page) && (!t.done || Date.now() - Date.parse(t.done_at) < TASKS_DONE_MS));
  const open = list.filter((t) => !t.done).sort((a, b) => a.rank - b.rank);
  const done = list.filter((t) => t.done).sort((a, b) => b.done_at.localeCompare(a.done_at));
  return [...open, ...done].map((t) => ({ id: t.id, text: t.text, ...(t.note ? { note: t.note } : {}), for: t.agent ? (t.agent === agent ? "me" : agentRef(t.agent)?.a.name || t.agent) : t.for && t.for !== owner ? forWhom(t) : "you", ...(t.day ? { day: t.day } : {}), done: t.done, ...(t.done ? { done_by: t.done_by === "agent" ? postLabel(t.done_post) || "an agent" : t.done_by || "you" } : {}) }));
}
// An agent of a person's (`owner`), by its page id or its name, among their machines' agents: its page id, or null.
function agentNamed(f, owner) {
  const want = String(f).toLowerCase();
  for (const D of relay.devices.values()) if (ownerOf(D)?.id === owner) for (const a of Object.values(D.store.state.agents)) if (isListed(a) && !relay.shadowed(D, a.id) && (relay.idOf(D, a.id) === f || a.name?.toLowerCase() === want)) return relay.idOf(D, a.id);
  return null;
}
// The pictures on its machine an agent names in a page it writes, by their whole path: its machine sends them up
// with the write (a page has no folder of its own, or machine, to read one from later), and they're kept with the
// page, like one from the web, as they were then.
export function pagePicturesSent(pid: string, list, D: Device) {
  const p = state.pages[pid];
  if (!p || !Array.isArray(list)) return;
  for (const x of list.slice(0, 20)) {
    const url = typeof x?.url === "string" ? x.url : "";
    if (!localPicture(url) || typeof x.sha !== "string" || !blobOk(D, x.sha) || !names([p.about, p.widgets], url)) continue;
    webPictures.get(`page-${pid}`, url, { load: () => picture(blobs.read(x.sha) || Buffer.alloc(0), path.basename(url)), fresh: true }).catch(() => {});
  }
}
