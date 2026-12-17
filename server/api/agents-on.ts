// Putting agents on things, and taking them off (design/agents-on-things.md): a page, a doc or a group an agent is on
// is there for it, as core/may.ts says. A person does it, with agents of their own: by @-ing one in a comment on the
// thing or in a group's Broadcast, starting a thread there with it or putting one of its threads there, naming the thing
// to it in a message, having it run a routine that keeps the thing, or picking it under Agents. What one makes, it's on
// from the start (the store's page.create and note.create). An agent naming another puts nobody on anything.

import { agentPublic } from "../policy.ts";
import type { AgentOn, AgentSet } from "../../plugin/shared/agents-on.ts";
import { agentsOn } from "../../plugin/shared/agents-on.ts";
import { agentsIn, GROUP_MENTION, mentionsIn, notesIn } from "../../plugin/shared/mentions.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { atLeast, isRole, roleOf } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { By, Group, Note, Page } from "../../plugin/shared/types.ts";
import { MAKERS } from "../../plugin/shared/bots.ts";
import type { User } from "../accounts.ts";
import { agentOn, asMuch, groupWith, ownPrompt } from "../core/acting.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { elsewhere } from "../core/elsewhere.ts";
import type { Viewer } from "../core/http.ts";
import { agentHere, isAway } from "../core/machines.ts";
import { noteAgents, noteChain, noteMay, noteRole, NO_ROLE, pageMay, pageOwner } from "../core/may.ts";
import { isContact } from "../core/follows.ts";
import { agentRef, isOwner, namedAgentRef, ownerName, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { commit, log, relay, state, store } from "../core/state.ts";
import type { AgentRef } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { groupOwner, groupPost, groupOr404, inGroup, syncGroup, uidInGroup } from "./groups.ts";
import { agentsNamed } from "./mentions.ts";
import { commentThread, noteOr404, notesNamed } from "./notes.ts";
import { pageOr404, pagesSeenBy, threadPages } from "./pages.ts";
import type { AgentOnRow } from "../../plugin/shared/api.ts";

export type ThingKind = "page" | "note" | "group";
type Thing = Page | Note | Group;
const thingOf = (kind: ThingKind, id: string): Thing | undefined => (kind === "page" ? state.pages : kind === "note" ? state.notes : state.groups)[id];
const nameOf = (x: Thing): string => ("name" in x ? x.name : x.title) || x.id;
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
// Who was on a thing by what they did there: whoever made or wrote it, whose routine keeps it, and whose thread a comment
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

// Whether someone is on a thing themselves: its owner, one of its people, or in its group, or the one it's in. One who
// only sees it being public puts nobody on it; their agents see it as they do.
function isOn(u: User, kind: ThingKind, x: Thing): boolean {
  if (kind === "group") return uidInGroup(x as Group, u.id);
  const inGroup = (id: string) => uidInGroup(groupWith(kind, id)!, u.id);
  if (kind === "page") return pageOwner(x as Page) === u.id || !!pageRole(x as Page, u.username) || inGroup(x.id);
  const n = x as Note;
  return n.owner === u.id || !!noteRole(u.id, n) || noteChain(n).some((up) => up.owner === n.owner && inGroup(up.id));
}
// The most an agent of someone's may do on a page or a doc, which is as much as they may there: null when they aren't on
// it, so put nobody on it.
export function mostFor(u: User | null | undefined, kind: "page" | "note", x: Page | Note): Role | null {
  if (!u || !isOn(u, kind, x)) return null;
  const may = kind === "page" ? pageMay(u, x as Page) : noteMay(u, x as Note);
  return may === "manage" ? "edit" : may;
}
// What a bot's maker gets, said once, as it's put on something.
const GETS: Record<ThingKind, string> = { page: "this page, and what changes on it", note: "this doc, and what changes in it", group: "everything in this group" };
function botGets(a: AgentRef, kind: ThingKind): string {
  if (a.a.kind !== "bot") return "";
  const maker = a.D.info[`agent:${a.local}`]?.bot?.maker;
  return ` ${(maker && MAKERS[maker].company) || `${a.a.name}'s maker`} gets ${GETS[kind]}.`;
}
const sayAdded = (req: Viewer, a: AgentRef, kind: ThingKind, x: Thing) => void (req.added ||= []).push(`${a.a.name} added to ${nameOf(x)}.${botGets(a, kind)}`);
// One of a person's agents (`agent`, by this page's id) put on a thing, to edit: as much as its person may, at most. One
// they gave another role keeps it, unless what they do needs more (`needs`: to answer in a comment, or to change the
// thing). The answer to the request says who it put on what (`added`: core/http.ts). -> whether it's new there.
export function putOn(req: Viewer, kind: ThingKind, id: string | null | undefined, agent: string | null | undefined, { needs = "view" }: { needs?: Role } = {}): boolean {
  const x = id ? thingOf(kind, id) : undefined;
  const a = agent ? agentRef(agent) : null;
  if (!x || !a || !req.user || !isOwner(req, a.D) || x.archived || !isOn(req.user, kind, x)) return false;
  const was = agentsOn(x).find((e) => agentHere(e.agent) === a.id);
  const role = asMuch(a.id, was?.by ? needs : "edit");
  if (was && (kind === "group" || atLeast(roleOf(was), role))) return false;
  // On a doc it's inside of already, with as much.
  if (!was && kind === "note" && noteAgents(x as Note).some((e) => e.agent === a.id && atLeast(roleOf(e), role))) return false;
  setOn(kind, x.id, [{ agent: a.id, ...(kind === "group" ? { who: agentWord(a.id) } : { role }), by: viewerName(req) }]);
  if (kind === "group") syncGroup(x.id).catch(() => {});
  if (!was) sayAdded(req, a, kind, x);
  return !was;
}
const agentWord = (id: string): string => {
  const a = agentRef(id);
  return a ? `${a.a.name} (${a.D.name})` : "an agent";
};
// The agents a person @'s in what they say on a thing, or sends it to (`to`: an agent, or a thread, whose agent answers
// there).
export function mentionedOn(req: Viewer, kind: ThingKind, id: string, text: string, to: { agent?: string | null; thread?: string | null } | null = null) {
  const needs = "comment";
  for (const { agent } of agentsIn(text, agentsNamed(req, text))) putOn(req, kind, id, agent.id, { needs });
  if (to?.agent) putOn(req, kind, id, namedAgentRef(to.agent, req.user?.id)?.id, { needs });
  if (to?.thread) putOn(req, kind, id, agentOfThread(to.thread), { needs });
}
// The pages, docs and groups a person names to an agent in a message or a prompt: it's on each from then on.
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
  // An option of a question's is its agent's words.
  const typed = kind === "post.answer" && !st.questions.find((q) => q.id === args.qid)?.options.some((o) => o.label === args.value) ? args.value : "";
  namedTo(req, String(args.own ?? (args.routine ? "" : args.text ?? args.prompt ?? typed)), agent);
  for (const [key, on] of [["page", "page"], ["for_note", "note"], ["group", "group"]] as const) if (typeof args[key] === "string") putOn(req, on, args[key], agent);
}
// A routine its person set, or OK'd, keeps a page or docs: the agent that runs it is on them. One they set to keep them
// may change them (`needs`); one of an agent's that they OK'd gives no more than they'd given it there.
export function routineOn(req: Viewer, r: { id: string; page?: string | null; links?: { kind: string; id: string }[] } | null | undefined, agent: string | null | undefined, { needs = "view" }: { needs?: Role } = {}) {
  if (!r || !agent) return;
  if (r.page) putOn(req, "page", r.page, agent, { needs });
  for (const l of r.links || []) if (l.kind === "note" || l.kind === "page") putOn(req, l.kind, l.id, agent, { needs });
  namedTo(req, ownPrompt(r.id), agent);
}

/* ---------- on the page: the Agents list of a People or Share panel ---------- */

export function agentRows(req: Viewer, kind: ThingKind, x: Thing): AgentOnRow[] {
  const all: (AgentOn & { from?: string })[] = kind === "note" ? noteAgents(x as Note) : agentsOn(x);
  return all.flatMap((e) => {
    const a = agentRef(agentHere(e.agent));
    if (!a) return [];
    const mine = isOwner(req, a.D);
    const known = mine || (agentPublic(a.a) && isContact(req, ownerOf(a.D)?.id));
    // No more than its person may there, whatever it was given.
    const most = kind === "group" ? null : mostFor(ownerOf(a.D), kind, x as Page | Note);
    const role = most && !atLeast(most, roleOf(e)) ? most : roleOf(e);
    return [{ id: a.id, name: known ? a.a.name : null, kind: known ? a.a.kind || null : null, machine: mine ? a.D.name : null, mine, owner: mine ? null : ownerName(a.D), ...(kind === "group" ? {} : { role }), at: e.at, by: e.by || null, ...(e.from ? { from: e.from } : {}) }];
  });
}
// Off a thing, from now on: with its threads, when it's a group.
async function takeOff(req: Viewer, kind: ThingKind, x: Thing, agent: string) {
  const threads = kind === "group" ? Object.entries(state.group_posts).filter(([post, m]) => m.group === x.id && agentOfThread(post) === agent).map(([post]) => post) : [];
  setOn(kind, x.id, [{ agent, remove: true, by: viewerName(req), ...(kind === "group" ? { who: agentWord(agent) } : {}) }]);
  for (const post of threads) await groupPost(null, postRef(post)!, { user: viewerName(req)! });
  if (kind === "group") syncGroup(x.id).catch(() => {});
}
// Put one of yours on it, say what it may do (`role`: not in a group), or take one off (`remove`): yours, or, its owner,
// anyone's.
for (const [path, kind] of [["pages", "page"], ["notes", "note"], ["groups", "group"]] as const)
  route("POST", `/api/${path}/:id/agents`, async (req, res, { params }) => {
    const x: Thing | undefined = (kind === "page" ? pageOr404(req, res, params.id) : kind === "note" ? noteOr404(req, res, params.id) : groupOr404(req, res, params.id, "in")) || undefined;
    if (!x) return;
    const b = await readBody<{ agent?: string; role?: unknown; remove?: boolean }>(req);
    const owns = kind === "group" ? groupOwner(x as Group) === req.user!.id : atLeast(kind === "page" ? pageMay(req.user, x as Page) : noteMay(req.user, x as Note), "manage");
    const a = namedAgentRef(str(b.agent, 200), req.user!.id);
    const on = a ? agentOn(x, a.id) : null;
    if (!a || !(isOwner(req, a.D) || (owns && on))) return fail(res, 404, "No such agent of yours.");
    if (kind !== "group" && b.role != null && !isRole(b.role)) return fail(res, 400, NO_ROLE);
    if (!b.remove && !isOn(req.user!, kind, x)) return fail(res, 403, `Only people on this ${kind === "note" ? "doc" : kind} add agents.`);
    const up = kind === "note" && !on ? noteAgents(x as Note).find((e) => e.agent === a.id) : null;
    if (b.remove) {
      if (up?.from) return fail(res, 400, `${a.a.name} is on "${state.notes[up.from]?.title || up.from}". Take ${a.a.name} off there.`);
      if (on) await takeOff(req, kind, x, a.id);
    } else {
      const role = asMuch(a.id, isRole(b.role) ? b.role : (on ?? "edit"));
      if (up?.from && !atLeast(role, roleOf(up))) return fail(res, 400, `${a.a.name} can ${roleOf(up)} "${state.notes[up.from]?.title || up.from}", with every doc inside. Change that there.`);
      // Another's agent: its owner says only how much it may do there.
      setOn(kind, x.id, [{ agent: a.id, ...(kind === "group" ? { who: agentWord(a.id) } : { role }), by: viewerName(req) }]);
      if (kind === "group") syncGroup(x.id).catch(() => {});
      if (!on && a.a.kind === "bot") sayAdded(req, a, kind, x);
    }
    ok(res, { agents: agentRows(req, kind, thingOf(kind, x.id)!) });
  });
