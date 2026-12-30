// What a person may do with a page, a doc, a group or a task: view it, comment on it, edit it, own it with whoever made it,
// or manage it (whoever made it alone), or nothing. A thread's is ./follows.ts's threadMay. Every check of it asks here,
// whichever way it's asked: a click on the page, an agent of theirs, a request from someone else's agentbook, a figure
// saving what was set in it, an app's rows.
//
// An agent does the lesser of two things: what its person may (asked as them: core/acting.ts), and what it was given
// itself. It has that from its own entry on the thing or, for a doc, on one it's inside of; it views what's in a group it's
// in. Otherwise there's no such thing for it (design/agents-on-things.md).
//
// Someone is on it when its owner put them there, with a role (plugin/shared/roles.ts). Everyone in the group it's in views
// it, and nobody else sees it. A doc inside a doc:
// whoever is on one is on those inside it, and has the strongest role there is on the way up.

import { agentsOn } from "../../plugin/shared/agents-on.ts";
import type { AgentOn } from "../../plugin/shared/agents-on.ts";
import { groupRole } from "../../plugin/shared/groups.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { aRole, atLeast, roleFrom, roleOf, roleOn, ROLE_WORDS, stronger } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import type { Group, Note, Page, Task } from "../../plugin/shared/types.ts";
import type { Acting, User } from "../accounts.ts";
import { groupOwner, uidInGroup } from "../api/groups.ts";
import { leadChanges } from "../api/lead-asks.ts";
import type { LeadSays } from "../api/lead-asks.ts";
import { agentInGroup, agentOn, agentWorksOn, groupWith, heldAgent, offTask, personOf } from "./acting.ts";
import { roleByGoal } from "./reach.ts";
import type { Thing } from "./reach.ts";
import { accounts, firstAdmin, state } from "./state.ts";

type Who = Pick<User, "id" | "username" | "as"> | null | undefined;
// The group a page or a doc is in, for someone in that group, where everyone views what's in it.
const itsGroup = (kind: "page" | "note", x: { id: string; archived?: unknown }, uid: string): Group | null => {
  const g = x.archived ? null : groupWith(kind, x.id);
  return g && uidInGroup(g, uid) ? g : null;
};
// What an agent was given, at most what its person may: the whole of it is its owner's alone.
const lesser = (may: May | null, given: Role | null): May | null => (!may || !given ? null : atLeast(may, given) ? given : may);
// For someone asking by themselves, what they may; for an agent of theirs, no more than it was given, or than its thread
// has for a goal's sake (./reach.ts).
const capped = (u: { as?: Acting }, may: May | null, kind: Thing, id: string, given: (agent: string | null) => Role | null): May | null => {
  const agent = may ? heldAgent(u) : undefined;
  return agent === undefined ? may : lesser(may, most(given(agent), roleByGoal(u.as, kind, id)));
};
const most = (a: Role | null, b: Role | null): Role | null => (a && b ? stronger(a, b) : a || b);

/* ---------- pages, dashboards, apps and canvases ---------- */

// A page's owner: the person whose agent made it, or who made it by hand (the first admin's, for one from before).
export const pageOwner = (p: Pick<Page, "owner">) => p.owner || firstAdmin()?.id || null;
export const pageGroup = (p: Page, uid: string): Group | null => itsGroup("page", p, uid);
export function pageMay(u: Who, p: Page | null | undefined): May | null {
  if (!u || !p) return null;
  const owner = pageOwner(p);
  const may = owner === u.id ? "manage" : (pageRole(p, u.username) ?? (pageGroup(p, u.id) ? "view" : null));
  return capped(u, may, "page", p.id, (agent) => agentPageRole(agent, p));
}
// What an agent was given on one, whoever asks with it (null: nobody knows which).
export function agentPageRole(agent: string | null, p: Page | null | undefined): Role | null {
  if (!p) return null;
  return agentOn(p, agent) ?? (agentInGroup(groupWith("page", p.id), agent) ? "view" : null);
}
// The people who change it, by account id: its owner, and whoever is on it to edit. They see each other's threads on it;
// the others on it don't.
export const pageKeepers = (p: Page): string[] => [pageOwner(p), ...(p.contributors || []).filter((c) => atLeast(roleOf(c), "edit")).map((c) => accounts.byUsername(c.user)).filter((u) => u && !u.deleted).map((u) => u!.id)].filter((id): id is string => !!id);

/* ---------- docs ---------- */

// A doc, then the ones it's inside of, up.
export const noteChain = (n: Note) => {
  const out: Note[] = [];
  for (let p: Note | null = n, i = 0; p && i < 100; p = p.parent ? state.notes[p.parent] : null, i++) out.push(p);
  return out;
};
// Who's on it besides its owner, by account id: their role, since when, and the doc they have it from when that's one
// it's inside of (`from`; only its owner's count). The nearest of two that are as strong.
export function noteRoles(n: Note): Map<string, { role: Role; at: string; from?: string }> {
  const out = new Map<string, { role: Role; at: string; from?: string }>();
  for (const x of noteChain(n)) {
    if (x.owner !== n.owner) continue;
    for (const p of x.people || []) {
      const was = out.get(p.user);
      const role = roleOf(p);
      if (p.user !== n.owner && (!was || stronger(was.role, role) !== was.role)) out.set(p.user, { role, at: p.at, ...(x.id !== n.id ? { from: x.id } : {}) });
    }
  }
  return out;
}
// The role someone (an account id) has in it as one of its people, or null.
export function noteRole(uid: string | null | undefined, n: Note | null | undefined): Role | null {
  let out: Role | null = null;
  if (uid && n) for (const x of noteChain(n)) for (const p of x.owner === n.owner ? x.people || [] : []) if (p.user === uid) out = out ? stronger(out, roleOf(p)) : roleOf(p);
  return out;
}
// The group someone in it views a doc through: the doc's, or that of one it's inside of.
export function noteGroup(n: Note, uid: string): Group | null {
  if (!n.archived) for (const x of noteChain(n)) {
    const g = x.owner === n.owner ? itsGroup("note", x, uid) : null;
    if (g) return g;
  }
  return null;
}
export function noteMay(u: Pick<User, "id" | "as"> | null | undefined, n: Note | null | undefined): May | null {
  if (!u || !n) return null;
  const may = n.owner === u.id ? "manage" : (noteRole(u.id, n) ?? (noteGroup(n, u.id) ? "view" : null));
  return capped(u, may, "note", n.id, (agent) => agentNoteRole(agent, n));
}
// What an agent was given on one, as a page's (agentPageRole): on it, or on one it's inside of, whichever lets it do more.
export function agentNoteRole(agent: string | null, n: Note | null | undefined): Role | null {
  if (!n) return null;
  let out: Role | null = null;
  for (const x of noteChain(n)) if (x.owner === n.owner) out = most(out, agentOn(x, agent) ?? (agentInGroup(groupWith("note", x.id), agent) ? "view" : null));
  return out;
}
// The agents on one, its own and those on the ones it's inside of (`from`), each with the most it was given on the way up.
export function noteAgents(n: Note): (AgentOn & { from?: string })[] {
  const out = new Map<string, AgentOn & { from?: string }>();
  for (const x of noteChain(n)) {
    if (x.owner !== n.owner) continue;
    for (const a of agentsOn(x)) {
      const was = out.get(a.agent);
      if (!was || stronger(roleOf(was), roleOf(a)) !== roleOf(was)) out.set(a.agent, { ...a, ...(x.id !== n.id ? { from: x.id } : {}) });
    }
  }
  return [...out.values()];
}
// The people who change it, as a page's.
export const noteKeepers = (n: Note): string[] => [n.owner, ...[...noteRoles(n)].filter(([id, x]) => atLeast(x.role, "edit") && !accounts.byId(id)?.deleted).map(([id]) => id)].filter((id): id is string => !!id);

/* ---------- groups ---------- */

// Someone in one sees all of it; to its brief, files and their own threads in it, they edit.
export function groupMay(u: Who, g: Group | null | undefined): May | null {
  if (!u || !g) return null;
  const may = groupOwner(g) === u.id ? "manage" : groupRole(g, u.username);
  return capped(u, may, "group", g.id, (agent) => agentOn(g, agent));
}

/* ---------- tasks ---------- */

// What someone on it may do there: their role's, and no less than an Editor's while it's for them.
export const taskRole = (uid: string | null | undefined, t: Pick<Task, "people" | "for"> | null | undefined): Role | null => {
  const x = uid ? (t?.people || []).find((p) => p.user === uid) : null;
  return x ? (t!.for === uid ? stronger(roleOf(x), "edit") : roleOf(x)) : null;
};
// Someone on it, what their role says; whoever is in its group views it. A to-do its
// thread keeps is its owner's alone.
export const taskGroup = (t: Task, uid: string): Group | null => (!t.scope && t.group && uidInGroup(state.groups[t.group], uid) ? state.groups[t.group] : null);
export function taskMay(u: Who, t: Task | null | undefined): May | null {
  if (!u || !t) return null;
  const may = t.owner === u.id ? "manage" : (taskRole(u.id, t) ?? (taskGroup(t, u.id) ? "view" : null));
  return capped(u, may, "task", t.id, (agent) => agentTaskRole(agent, t));
}
// What an agent was given on one: itself; else it changes the ones it works on (given to it, made by it, with a thread of
// its own on them), unless it was taken off; and does in a group's tasks, and a page's, what it does in the group or on
// the page.
export function agentTaskRole(agent: string | null, t: Task | null | undefined): Role | null {
  if (!t) return null;
  const own = agentOn(t, agent) ?? (agentWorksOn(t, agent) && !offTask(t, agent) ? "edit" : null);
  if (own) return own;
  let out: Role | null = null;
  if (offTask(t, agent)) return out;
  for (const x of [t.group ? state.groups[t.group] : null, ...(t.pages || []).map((e) => state.pages[e.page])]) {
    const role = agentOn(x, agent);
    if (role) out = most(out, roleOn("task", role));
  }
  return out;
}

/* ---------- saying no ---------- */

// A role someone sends that isn't one there.
export const noRole = (roles: Role[]): string => `Which role: ${roles.map((r) => ROLE_WORDS[r]).join(", ").replace(/, ([^,]*)$/, " or $1")}?`;

// Why someone who sees a thing may not do what they asked, to them: `on`, their role when they're on it.
export function mayNot(on: Role | null, need: May): string {
  if (need === "manage") return "Only the creator can do that.";
  if (need === "own") return on ? `You're ${aRole(on)} here. An Owner can do that.` : "Only an Owner can do that.";
  const verb = need === "comment" ? "comment" : "make changes";
  return on ? `You're ${aRole(on)} here, so you can't ${verb}.` : `Only people added here can ${verb}.`;
}

// What an agent hears of a thing that isn't there for it: the same whether it's there for someone else or not, so it
// says how its person would put it on one that is. `what`: page, doc, artifact…; `lists`: the tool that lists them.
export const notThere = (o: { display_name?: string | null; username?: string | null } & { as?: Acting }, what: string, id: string, lists: string) => ({
  error: `No ${what} "${id}" that you can see. ${lists} lists them.${heldAgent(o) === undefined ? "" : ` You see the ones you're on: if ${o.display_name || o.username || "your person"} has this one, they add you by @-mentioning you in a comment there, or by naming it to you with @.`}`,
  status: 404,
});
// What a write names that isn't there: to whoever could make it there (`field`: what it's named in).
export const notThereYet = (o: Parameters<typeof notThere>[0], what: string, id: string, field: string) => ({
  error: `${notThere(o, what, id, "ab_page_list").error} To make a new one, leave ${field} out and give a title.`,
  status: 404,
});
// What one hears when its person may do what it can't there: it was given less, or only sees it by its group.
// Null when it's its person who may not. A lead's asks its person first (../api/lead-asks.ts), on the artifact or the doc.
export function agentMayNot(o: User, on: { kind: "page" | "note"; id: string; title: string }, may: (u: User) => May | null, need: "comment" | "edit"): LeadSays | null {
  if (heldAgent(o) === undefined || !atLeast(may(personOf(o)), need)) return null;
  const led = leadChanges(o, on.kind, on.id, on.title);
  if (led) return led;
  const name = on.title;
  const who = o.display_name || o.username;
  const yours = may(o);
  return { error: `You're ${aRole(yours ? roleFrom(yours) : "view")} on "${name}", so you can't ${need === "edit" ? "change" : "comment on"} it: ${who} can make you ${aRole(need === "edit" ? "edit" : "comment")} under Share there.${yours === "comment" ? " Until then, say what you'd change with ab_note_comment, or ab_note_suggest on a doc." : ""}`, status: 403 };
}
