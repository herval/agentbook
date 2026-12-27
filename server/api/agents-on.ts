// Putting agents on things, and taking them off (design/agents-on-things.md): a page, a doc, a group or a task an agent is
// on is there for it, as core/may.ts says. A person does it, with agents of their own: by @-ing one in a comment on the
// thing, or naming the thing to it in a message, as a Viewer unless they say (the one new there
// answers where it's asked, and its person raises it when it has more to do); by starting a thread there with it, putting
// one of its threads there, or having it run a routine that keeps the thing, as an Editor; or by picking it, and its role,
// under Share. What one makes, it's on from the start (the store's page.create and note.create). An agent naming another
// puts nobody on anything.

import { typedIn } from "../../plugin/shared/forms.ts";
import type { AgentOn, AgentSet } from "../../plugin/shared/agents-on.ts";
import { agentsOn } from "../../plugin/shared/agents-on.ts";
import { agentsIn, GROUP_MENTION, mentionsIn, notesIn } from "../../plugin/shared/mentions.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { aRole, atLeast, isRole, isRoleOn, roleFrom, roleOf, roleOn, ROLES_ON, weaker } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import type { By, Group, Note, Page, Task } from "../../plugin/shared/types.ts";
import { MAKERS } from "../../plugin/shared/bots.ts";
import type { User } from "../accounts.ts";
import { agentOn, agentWorksOn, asMuch, groupWith, offTask, ownPrompt } from "../core/acting.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { elsewhere } from "../core/elsewhere.ts";
import type { Viewer } from "../core/http.ts";
import { agentHere, isAway } from "../core/machines.ts";
import { groupMay, noRole, noteAgents, noteChain, noteMay, noteRole, pageMay, pageOwner, taskMay, taskRole } from "../core/may.ts";
import { seesAgent } from "../core/follows.ts";
import { agentRef, isOwner, namedAgentRef, ownerName, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { commit, log, relay, state, store } from "../core/state.ts";
import type { AgentRef } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { groupPost, groupOr404, inGroup, syncGroup, uidInGroup } from "./groups.ts";
import { agentsNamed } from "./mentions.ts";
import { commentThread, noteOr404, notesNamed } from "./notes.ts";
import { pageOr404, pagesSeenBy, threadPages } from "./pages.ts";
import { putIn } from "./task-ship.ts";
import { taskOr404 } from "./tasks.ts";
import type { AgentOnRow } from "../../plugin/shared/api.ts";

export type ThingKind = "page" | "note" | "group" | "task";
type Thing = Page | Note | Group | Task;
const ALL = () => ({ page: state.pages, note: state.notes, group: state.groups, task: state.tasks }) as const;
const thingOf = (kind: ThingKind, id: string): Thing | undefined => ALL()[kind][id];
const nameOf = (x: Thing): string => ("name" in x ? x.name : "title" in x ? x.title : x.text) || x.id;
const gone = (x: Thing): boolean => !!("removed" in x ? x.removed : (x as Page).archived);
// What someone may do with one.
const mayOf = (u: User | null | undefined, kind: ThingKind, x: Thing): May | null => (!u ? null : kind === "page" ? pageMay(u, x as Page) : kind === "note" ? noteMay(u, x as Note) : kind === "group" ? groupMay(u, x as Group) : taskMay(u, x as Task));
function setOn(kind: ThingKind, id: string, sets: (AgentSet & { who?: string })[]) {
  // One that came from another of your pages before this one knew its machine is listed by that (core/machines.ts), and
  // that entry is the one to change.
  const all = thingOf(kind, id)?.agents || [];
  const set = sets.flatMap((s) => {
    const away = all.filter((a) => isAway(a.agent) && agentHere(a.agent) === s.agent);
    return [...(!away.length || all.some((a) => a.agent === s.agent) ? [s] : []), ...away.map((a) => ({ ...s, agent: a.agent }))];
  });
  if (!set.length) return;
  if (kind === "page") commit({ t: "page.agents", pid: id, set });
  else if (kind === "note") commit({ t: "note.agents", nid: id, set });
  else if (kind === "task") commit({ t: "task.agents", tid: id, set });
  else commit({ t: "group.agents", gid: id, set });
}

/* ---------- from what happened before there was a list ---------- */

const agentOfThread = (id: string | null | undefined): string | null => {
  const p = id ? postRef(id) : null;
  return p ? relay.idOf(p.D, p.s.agent) : null;
};
const agentOfLaunch = (id: string | null | undefined): string | null => {
  const r = id ? relay.resolve(id) : null;
  const l = r && r.D.store.state.launches[r.local];
  return l ? relay.idOf(r.D, l.agent) : null;
};
const agentBy = (by: By | null | undefined): string | null => by?.agent || agentOfThread(by?.post);
// The routines that keep each page and doc, or that their person had read one, by the agents that run them or wrote their
// code.
function keptByRoutines(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of Object.values(state.routines)) {
    if (r.archived) continue;
    const agents = [r.agent, agentBy(r.by), ...state.routine_code.filter((c) => c.routine === r.id).flatMap((c) => [c.agent, agentBy(c.by)])].filter((x): x is string => !!x);
    const said = ownPrompt(r.id);
    for (const key of [r.page ? `page ${r.page}` : "", ...(r.links || []).filter((l) => l.kind === "note" || l.kind === "page").map((l) => `${l.kind} ${l.id}`), ...mentionsIn(said, state.pages).map((m) => `page ${m.page.id}`), ...notesIn(said, state.notes).map((m) => `note ${m.note.id}`)]) if (key) out.set(key, [...(out.get(key) || []), ...agents]);
  }
  return out;
}
// Who was on a page, a doc or a group by what they did there (a task's are worked out as they're asked for:
// core/acting.ts's agentWorksOn): whoever made or wrote it, whose routine keeps it, and whose thread a comment
// in it talks to, to change it; whoever only said something, to comment; in a group, whose threads are in it.
function history(kind: ThingKind, x: Thing, kept: Map<string, string[]>, on: Record<string, string>): AgentSet[] {
  const roles = new Map<string, Role>();
  const add = (agent: string | null | undefined, role: Role = "edit") => {
    if (agent && !isAway(agent) && agentRef(agent) && (role === "edit" || !roles.has(agent))) roles.set(agent, role);
  };
  // Listed beside its people, from when agents were (the sweeps of ./pages.ts and ./groups.ts take them off there).
  for (const c of (("members" in x ? x.members : "contributors" in x ? x.contributors : []) || []) as { agent?: string }[]) add(c.agent);
  if (kind === "group") for (const [post, m] of Object.entries(state.group_posts || {})) m.group === x.id && add(agentOfThread(post) || m.agent);
  else {
    const it = x as Page | Note;
    add(agentBy(it.by));
    for (const agent of kept.get(`${kind} ${x.id}`) || []) add(agent);
    if (kind === "note") {
      add((x as Note).made);
      for (const v of state.note_versions) if (v.note === x.id) add(agentBy(v.by));
      for (const s of (x as Note).suggestions) add(agentBy(s.by), "comment");
    } else {
      for (const v of state.page_versions) if (v.page === x.id) add(agentBy(v.by));
      for (const w of (x as Page).widgets) add(agentBy(w.by));
      for (const [post, pid] of Object.entries(on)) if (pid === x.id) add(agentOfThread(post));
    }
    for (const c of it.comments || []) {
      add(agentOfThread(commentThread(c)) || agentOfLaunch(c.launch));
      for (const m of c.msgs) add(agentBy(m.by), "comment");
    }
  }
  return [...roles].map(([agent, role]) => ({ agent, ...(kind === "group" ? {} : { role }), by: null, fill: true }));
}
// One thing's list filled in from that: nobody who was taken off comes back by it, and whoever is on it stays as they are.
export function fillAgents(kind: ThingKind, id: string, kept = keptByRoutines(), on = threadPages()): number {
  const x = thingOf(kind, id);
  if (!x) return 0;
  const set = history(kind, x, kept, on).filter((s) => !x.agents?.some((a) => a.agent === s.agent));
  setOn(kind, id, set);
  return set.length;
}
// Every one of them: the first start of a page that keeps the lists, and once more (`again`) when agents are first held to
// them, with what hubs that didn't keep them sent meanwhile.
const FILLED = "agents_filled";
export function fillAllAgents({ again = false } = {}) {
  if (store.tables.meta(FILLED) && !again) return;
  const kept = keptByRoutines();
  const on = threadPages();
  let n = 0;
  for (const [kind, all] of [["page", state.pages], ["note", state.notes], ["group", state.groups]] as const) for (const id of Object.keys(all)) if (fillAgents(kind, id, kept, on)) n++;
  store.tables.setMeta(FILLED, new Date().toISOString());
  if (n) log(`agents: put on ${n} pages, docs and groups by what they did there`);
}

// Once agents are held to the lists: each machine on keeps the folders of the groups an agent on it is in, and no others.
export const foldersByAgent = () => void setImmediate(() => Object.values(state.groups).forEach((g) => !g.archived && syncGroup(g.id).catch(() => {})));

/* ---------- on, by what their person does ---------- */

// Whether someone is on a thing themselves: its owner, one of its people, or in its group, or the one it's in.
function isOn(u: User, kind: ThingKind, x: Thing): boolean {
  if (kind === "group") return uidInGroup(x as Group, u.id);
  if (kind === "task") {
    const t = x as Task;
    return t.owner === u.id || !!taskRole(u.id, t) || (!!t.group && uidInGroup(state.groups[t.group], u.id));
  }
  const inGroup = (id: string) => uidInGroup(groupWith(kind, id)!, u.id);
  if (kind === "page") return pageOwner(x as Page) === u.id || !!pageRole(x as Page, u.username) || inGroup(x.id);
  const n = x as Note;
  return n.owner === u.id || !!noteRole(u.id, n) || noteChain(n).some((up) => up.owner === n.owner && inGroup(up.id));
}
// The most an agent of someone's may do on a thing, which is as much as they may there: null when they aren't on it, so put
// nobody on it.
export function mostFor(u: User | null | undefined, kind: ThingKind, x: Thing): Role | null {
  const may = u && isOn(u, kind, x) ? mayOf(u, kind, x) : null;
  return may ? roleOn(kind, roleFrom(may)) : null;
}
// What a bot's maker gets, said once, as it's put on something.
const GETS: Record<ThingKind, string> = { page: "this page, and what changes on it", note: "this doc, and what changes in it", group: "everything in this group", task: "this task, and the threads on it" };
function botGets(a: AgentRef, kind: ThingKind): string {
  if (a.a.kind !== "bot") return "";
  const maker = a.D.info[`agent:${a.local}`]?.bot?.maker;
  return ` ${(maker && MAKERS[maker].company) || `${a.a.name}'s maker`} gets ${GETS[kind]}.`;
}
const sayAdded = (req: Viewer, a: AgentRef, kind: ThingKind, x: Thing) => void (req.added ||= []).push(`${a.a.name} added to ${nameOf(x)}.${botGets(a, kind)}`);
// One of a person's agents (`agent`, by this page's id) put on a thing: as much as its person may, at most. One new there
// is what they picked, or a Viewer (`first`); one that's on it stays as it is, unless what they do needs more of it
// (`needs`: a thread started on a page, to change it). The answer to the request says who it put on what (`added`:
// core/http.ts). -> whether it's new there.
export function putOn(req: Viewer, kind: ThingKind, id: string | null | undefined, agent: string | null | undefined, { needs = "view", first = needs }: { needs?: Role; first?: Role } = {}): boolean {
  const x = id ? thingOf(kind, id) : undefined;
  const a = agent ? agentRef(agent) : null;
  if (!x || !a || !req.user || !isOwner(req, a.D) || gone(x) || !isOn(req.user, kind, x)) return false;
  const was = agentsOn(x).find((e) => agentHere(e.agent) === a.id);
  const role = roleOn(kind, asMuch(a.id, was ? needs : first));
  if (was && atLeast(roleOf(was), role)) return false;
  // On a doc it's inside of already, with as much; on a task, by the work it does there.
  if (!was && kind === "note" && noteAgents(x as Note).some((e) => e.agent === a.id && atLeast(roleOf(e), role))) return false;
  if (!was && kind === "task" && agentWorksOn(x as Task, a.id) && !offTask(x as Task, a.id)) return false;
  setOn(kind, x.id, [{ agent: a.id, role, ...(kind === "group" ? { who: agentWord(a.id) } : {}), by: viewerName(req) }]);
  if (kind === "group") syncGroup(x.id).catch(() => {});
  if (!was) sayAdded(req, a, kind, x);
  return !was;
}
const agentWord = (id: string): string => {
  const a = agentRef(id);
  return a ? `${a.a.name} (${a.D.name})` : "an agent";
};
// The roles a person picked for the agents that what they're sending puts on a thing, by agent.
function picked(req: Viewer, kind: ThingKind, roles: unknown): Map<string, Role> {
  const out = new Map<string, Role>();
  for (const [ref, role] of Object.entries(roles && typeof roles === "object" ? roles : {}).slice(0, 50)) {
    const a = isRoleOn(kind, role) ? namedAgentRef(ref, req.user?.id) : null;
    if (a) out.set(a.id, role as Role);
  }
  return out;
}
// The agents a person @'s in what they say on a thing, or sends it to (`to`: an agent, or a thread, whose agent answers
// there): each new one as a Viewer, or what they picked for it (`roles`).
export function mentionedOn(req: Viewer, kind: ThingKind, id: string, text: string, to: { agent?: string | null; thread?: string | null } | null = null, roles: unknown = null) {
  const says = picked(req, kind, roles);
  const put = (agent: string | null | undefined) => agent && putOn(req, kind, id, agent, { first: says.get(agent) });
  for (const { agent } of agentsIn(text, agentsNamed(req, text))) put(agentRef(agent.id)?.id);
  if (to?.agent) put(namedAgentRef(to.agent, req.user?.id)?.id);
  if (to?.thread) put(agentOfThread(to.thread));
}
// The pages, docs and groups a person names to an agent in a message or a prompt: it's on each from then on, to see.
export function namedTo(req: Viewer, text: string | null | undefined, agent: string | null | undefined) {
  if (!text || !agent || !text.includes("@")) return;
  for (const { page } of mentionsIn(text, pagesSeenBy(req.user || null))) putOn(req, "page", page.id, agent);
  for (const id of Object.keys(notesNamed(req.user || null, text))) putOn(req, "note", id, agent);
  elsewhere.named(req, text, agent);
  for (const m of text.matchAll(GROUP_MENTION)) if (state.groups[m[2]] && inGroup(req, state.groups[m[2]])) putOn(req, "group", m[2], agent);
}
// What a person sends an agent of theirs, a message, a start, an answer in their own words or a reply to a bot's post
// (core/commands.ts's steer): on what that names, of what they wrote (`own`, when that isn't all of it), and on the page,
// doc or group it's started for.
export function toldIn(req: Viewer, D: Device, kind: string, args: Record<string, unknown>) {
  const st = D.store.state;
  const local = kind === "post.start" || kind === "bot.tell" ? args.agent : ["post.deliver", "post.side", "post.answer"].includes(kind) ? st.sessions[String(args.post)]?.agent : null;
  if (!local || !isOwner(req, D)) return;
  const agent = relay.idOf(D, String(local));
  // An option of a question's is its agent's words, and so are a form's labels and what came filled in.
  const q = kind === "post.answer" ? st.questions.find((x) => x.id === args.qid) : null;
  const typed = q?.fields ? typedIn(q.fields, args.answers).join("\n") : kind === "post.answer" && !q?.options.some((o) => o.label === args.value) ? args.value : "";
  namedTo(req, String(args.own ?? (args.routine ? "" : args.text ?? args.prompt ?? typed)), agent);
  for (const [key, on] of [["page", "page"], ["for_note", "note"]] as const) if (typeof args[key] === "string") putOn(req, on, args[key], agent);
  // Started in a group: it works there.
  if (typeof args.group === "string") putOn(req, "group", args.group, agent, { first: "edit" });
}
// A routine its person set, or OK'd, keeps a page or docs: the agent that runs it is on them. One they set to keep them
// may change them (`needs`); one of an agent's that they OK'd gives no more than they'd given it there.
export function routineOn(req: Viewer, r: { id: string; page?: string | null; links?: { kind: string; id: string }[] } | null | undefined, agent: string | null | undefined, { needs = "view" }: { needs?: Role } = {}) {
  if (!r || !agent) return;
  if (r.page) putOn(req, "page", r.page, agent, { needs });
  for (const l of r.links || []) if (l.kind === "note" || l.kind === "page") putOn(req, l.kind, l.id, agent, { needs });
  namedTo(req, ownPrompt(r.id), agent);
}

/* ---------- on the page: the agents in a Share panel ---------- */

// The agents on a task by what they do there, and not put on it or taken off: each an Editor of it (core/may.ts).
function working(t: Task): AgentOn[] {
  const ids = new Set([t.agent, agentOfThread(t.from), ...(t.sent || []).map((e) => e.agent), ...[...putIn(t)].map(agentOfThread)].map((id) => (id ? agentRef(id)?.id : null)));
  return [...ids].filter((id): id is string => !!id && !agentOn(t, id) && !offTask(t, id)).map((agent) => ({ agent, at: t.at, by: null }));
}
export function agentRows(req: Viewer, kind: ThingKind, x: Thing): AgentOnRow[] {
  const all: (AgentOn & { from?: string })[] = kind === "note" ? noteAgents(x as Note) : kind === "task" ? [...agentsOn(x), ...working(x as Task)] : agentsOn(x);
  return all.flatMap((e) => {
    const a = agentRef(agentHere(e.agent));
    if (!a) return [];
    const mine = isOwner(req, a.D);
    const known = seesAgent(req, a);
    // No more than its person may there, whatever it was given.
    const most = mostFor(ownerOf(a.D), kind, x);
    const given = roleOn(kind, asMuch(a.id, roleOf(e)));
    const role = most ? weaker(given, most) : given;
    return [{ id: a.id, name: known ? a.a.name : null, kind: known ? a.a.kind || null : null, machine: mine ? a.D.name : null, mine, owner: mine ? null : ownerName(a.D), role, at: e.at, by: e.by || null, ...(e.from ? { from: e.from } : {}) }];
  });
}
// Off a thing, from now on: with its threads, when it's a group or a task.
async function takeOff(req: Viewer, kind: ThingKind, x: Thing, agent: string) {
  if (kind === "task") {
    const t = x as Task;
    const by = viewerName(req);
    // One that's there by its work alone is put on it first, so the list says it's off.
    setOn(kind, t.id, [...(agentOn(t, agent) ? [] : [{ agent, by }]), { agent, remove: true, by }]);
    for (const { post } of [...t.posts]) if (agentOfThread(post) === agent) commit({ t: "task.link", tid: t.id, post, linked: false, user: req.user!.id });
    if (t.agent === agent) commit({ t: "task.edit", tid: t.id, agent: null });
    return;
  }
  const threads = kind === "group" ? Object.entries(state.group_posts).filter(([post, m]) => m.group === x.id && agentOfThread(post) === agent).map(([post]) => post) : [];
  setOn(kind, x.id, [{ agent, remove: true, by: viewerName(req), ...(kind === "group" ? { who: agentWord(agent) } : {}) }]);
  for (const post of threads) await groupPost(null, postRef(post)!, { user: viewerName(req)! });
  if (kind === "group") syncGroup(x.id).catch(() => {});
}
// Put one of yours on it, say what it may do (`role`), or take one off (`remove`): yours, or, for one of its Owners,
// anyone's.
for (const [path, kind] of [["pages", "page"], ["notes", "note"], ["groups", "group"], ["tasks", "task"]] as const)
  route("POST", `/api/${path}/:id/agents`, async (req, res, { params }) => {
    const x: Thing | undefined = (kind === "page" ? pageOr404(req, res, params.id) : kind === "note" ? noteOr404(req, res, params.id) : kind === "task" ? taskOr404(req, res, params.id) : groupOr404(req, res, params.id, "view")) || undefined;
    if (!x) return;
    const b = await readBody<{ agent?: string; role?: unknown; remove?: boolean }>(req);
    const owns = atLeast(mayOf(req.user, kind, x), "own");
    const a = namedAgentRef(str(b.agent, 200), req.user!.id);
    const on = a ? agentOn(x, a.id) || (kind === "task" && agentWorksOn(x as Task, a.id) && !offTask(x as Task, a.id) ? "edit" : null) : null;
    if (!a || !(isOwner(req, a.D) || (owns && on))) return fail(res, 404, "No such agent of yours.");
    if (b.role != null && !isRoleOn(kind, b.role)) return fail(res, 400, noRole(ROLES_ON[kind]));
    if (!b.remove && !isOn(req.user!, kind, x)) return fail(res, 403, `Only people on this ${kind === "note" ? "doc" : kind} add agents.`);
    const up = kind === "note" && !on ? noteAgents(x as Note).find((e) => e.agent === a.id) : null;
    if (b.remove) {
      if (up?.from) return fail(res, 400, `${a.a.name} is on "${state.notes[up.from]?.title || up.from}". Take ${a.a.name} off there.`);
      if (on) await takeOff(req, kind, x, a.id);
    } else {
      const role = roleOn(kind, asMuch(a.id, isRole(b.role) ? b.role : (on ?? "edit")));
      if (up?.from && !atLeast(role, roleOf(up))) return fail(res, 400, `${a.a.name} is ${aRole(roleOf(up))} on "${state.notes[up.from]?.title || up.from}" and every doc inside. Change the role there.`);
      // Another's agent: an Owner says only how much it may do there.
      setOn(kind, x.id, [{ agent: a.id, role, ...(kind === "group" ? { who: agentWord(a.id) } : {}), by: viewerName(req) }]);
      if (kind === "group") syncGroup(x.id).catch(() => {});
      if (!on && a.a.kind === "bot") sayAdded(req, a, kind, x);
    }
    ok(res, { agents: agentRows(req, kind, thingOf(kind, x.id)!) });
  });
