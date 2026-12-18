// What a contact sees of yours, and why: every thread, artifact, group, task and agent, under what lets them see it, so you
// can take it back there.
//
// The list is the one their agentbook is fed from (../publish.ts's recordsFor, as ./people-things.ts sends it), with the
// threads of yours in other people's groups and tasks (./people-spaces.ts sends those), never one worked out again here:
// what's on it is what goes to them. Why each is on it comes from the same shares the rules ask
// (../core/follows.ts's sharesOf).

import type { User } from "../accounts.ts";
import type { Note, Page } from "../../plugin/shared/types.ts";
import type { Sees, SeenThread, SeesCounts, Share } from "../../plugin/shared/api.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import { levelOf } from "../../plugin/shared/visibility.ts";
import { accounts, log, state } from "../core/state.ts";
import { fail, ok, route } from "../core/http.ts";
import { contactOf, contactsOf, sharesOf, threadRole, threadsElsewhere } from "../core/follows.ts";
import { noteChain, noteRole, taskRole } from "../core/may.ts";
import { groupRole } from "../../plugin/shared/groups.ts";
import { agentOfPost, postRef, threadNameOf } from "../core/refs.ts";
import { agentPublic, postPublic } from "../policy.ts";
import { recordsFor } from "../publish.ts";
import { connection } from "./contacts-connection.ts";
import { groupOwner, uidInGroup } from "./groups.ts";
import { pageOwner } from "./pages.ts";
import { yourThread } from "./people-spaces.ts";
import { named } from "./people-things.ts";
import { talkOf } from "./talks.ts";
import { onTask } from "./tasks.ts";

type On = Sees["on"][number];
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

// `work`: how many changed files of each thread they read too, which reads its diffs.
export function seesOf(viewer: User, me: User, { work = true } = {}): Sees {
  const recs = recordsFor(viewer, me, connection.status().handle || me.username, named, { work });
  const contact = contactOf(viewer.id, me.id);
  const on = new Map<string, On>();
  const threads: SeenThread[] = [];
  const shown: Sees["public"] = [];

  // What they're on, with threads in it or not. An archived one shows nothing of itself, but the threads in it still do.
  const add = (kind: On["kind"], id: string, theirs?: Share): On => {
    const key = `${kind}:${id}:${theirs?.whose || ""}`;
    const had = on.get(key);
    if (had) return had;
    const made = theirs ? { kind, id, name: theirs.name, whose: theirs.whose, on: false, threads: [] } : describe(kind, id, me, viewer);
    on.set(key, made);
    return made;
  };
  for (const g of Object.values(state.groups)) if (!g.archived && groupOwner(g) === me.id && uidInGroup(g, viewer.id)) add("group", g.id);
  for (const p of Object.values(state.pages)) if (!p.archived && pageOwner(p) === me.id && pageRole(p, viewer.username)) add("page", p.id);
  for (const t of Object.values(state.tasks)) if (!t.removed && !t.scope && t.owner === me.id && onTask(t, viewer.id)) add("task", t.id);
  // A doc, and the docs inside it, which whoever is on it is on too.
  for (const n of Object.values(state.notes) as Note[]) {
    if (n.archived || n.owner !== me.id || !noteRole(viewer.id, n)) continue;
    const top = noteChain(n).filter((x) => x.owner === me.id && (x.people || []).some((p) => p.user === viewer.id)).at(-1);
    if (!top) continue;
    const it = add("note", top.id);
    if (top.id !== n.id) (it.docs ||= []).push({ id: n.id, title: n.title || "", emoji: n.emoji || null });
  }

  const files = new Map<string, Set<string>>();
  for (const r of recs) {
    if (r.type !== "work") continue;
    const id = String(r.body.thread);
    const had = files.get(id) || new Set<string>();
    for (const f of (r.body.files || []) as { path: string }[]) had.add(f.path);
    files.set(id, had);
  }
  for (const r of recs) {
    if (r.space) continue;
    if (r.type === "thread") {
      const p = isTalkId(r.id) ? null : postRef(r.id);
      const t: SeenThread = { id: r.id, title: text(r.body.title) || "", agent: agentOfPost(p)?.id || null, label: p ? threadNameOf(p) : null, updated: text(r.body.updated), files: files.get(r.id)?.size || 0 };
      const open = contact && (p ? postPublic(p.s, p.agent) : levelOf(talkOf(r.id)?.visibility) === "public");
      const ways = sharesOf(viewer.id, r.id);
      for (const w of ways) w.kind === "thread" ? threads.push({ ...t, role: threadRole(viewer.id, r.id) }) : add(w.kind, w.id).threads.push(t);
      if (open) shown.push({ kind: "thread", id: r.id, title: t.title, updated: t.updated, talk: !p, as: agentPublic(p?.agent) ? "public" : "private" });
      // Sent, and nothing above says why: the rules have a way this doesn't know. It's listed all the same.
      if (!open && !ways.length) {
        log(`sees: nothing says why @${viewer.username} gets thread ${r.id}`);
        threads.push(t);
      }
    } else if (r.type === "agent") shown.push({ kind: "agent", id: r.id, title: text(r.body.name) || "", updated: null });
    else if (r.type === "page" && levelOf(state.pages[r.id]?.visibility) === "public") shown.push({ kind: "page", id: r.id, title: text(r.body.title) || "", emoji: text(r.body.emoji), page_kind: state.pages[r.id]?.kind || null, updated: text(r.body.updated) });
    else if (r.type === "group" && levelOf(state.groups[r.id]?.visibility) === "public") shown.push({ kind: "group", id: r.id, title: text(r.body.name) || "", emoji: text(r.body.emoji), updated: text(r.body.updated) });
    else if (r.type === "task" && levelOf(state.tasks[r.id]?.visibility) === "public") shown.push({ kind: "task", id: r.id, title: text(r.body.title) || "", updated: text(r.body.updated) });
  }

  // Threads of yours in a group or a task of someone else's, on another agentbook: theirs to see there, its conversation
  // only. Those go there on their own (people-spaces.ts's feedPuts), so they aren't among the records above.
  const away = new Set<string>();
  for (const x of threadsElsewhere(me.id)) {
    const r = x.users.includes(viewer.username) && x.share.kind !== "thread" ? yourThread(me, x.thread) : null;
    if (!r) continue;
    const p = postRef(x.thread);
    away.add(x.thread);
    add(x.share.kind as On["kind"], x.share.id, x.share).threads.push({ id: x.thread, title: text(r.body.title) || "", agent: p ? agentOfPost(p)?.id || null : null, label: p ? threadNameOf(p) : null, updated: text(r.body.updated), files: 0 });
  }

  const newest = (a: { updated?: string | null }, b: { updated?: string | null }) => String(b.updated || "").localeCompare(String(a.updated || ""));
  for (const x of on.values()) x.threads.sort(newest);
  const list = [...on.values()].sort((a, b) => b.threads.length - a.threads.length || a.name.localeCompare(b.name));
  const distinct = (kind: string) => new Set([...list.filter((x) => x.kind === kind && !x.archived && !x.whose).map((x) => x.id), ...shown.filter((x) => x.kind === kind).map((x) => x.id)]).size;
  const docs = list.reduce((n, x) => n + (x.docs?.length || 0), 0);
  const all: SeesCounts = { threads: new Set([...recs.filter((r) => r.type === "thread" && !r.space).map((r) => r.id), ...away]).size, artifacts: distinct("page") + distinct("note") + docs, groups: distinct("group"), tasks: distinct("task"), agents: distinct("agent") };
  return { counts: Object.fromEntries(Object.entries(all).filter(([, n]) => n)), on: list, threads: threads.sort(newest), public: shown.sort(newest) };
}

// One of the things they're on, as it stands.
function describe(kind: Exclude<Share["kind"], "thread">, id: string, me: User, viewer: User): On {
  const base = { kind, id, threads: [] as SeenThread[] };
  if (kind === "group") {
    const g = state.groups[id];
    return { ...base, name: g?.name || "A group", emoji: g?.emoji || null, role: groupRole(g, viewer.username), on: !!g && groupOwner(g) === me.id, archived: !!g?.archived };
  }
  if (kind === "page") {
    const p: Page | undefined = state.pages[id];
    return { ...base, name: p?.title || "A page", emoji: p?.emoji || null, page_kind: p?.kind || null, role: p ? pageRole(p, viewer.username) : null, on: !!p && pageOwner(p) === me.id && !!pageRole(p, viewer.username), archived: !!p?.archived };
  }
  if (kind === "task") return { ...base, name: state.tasks[id]?.text || "A task", role: taskRole(viewer.id, state.tasks[id]), on: state.tasks[id]?.owner === me.id };
  if (kind === "note") {
    const n: Note | undefined = state.notes[id];
    return { ...base, name: n?.title || "A doc", emoji: n?.emoji || null, role: noteRole(viewer.id, n), on: n?.owner === me.id && (n.people || []).some((p) => p.user === viewer.id), archived: !!n?.archived };
  }
  return { ...base, name: accounts.deviceById(id)?.name || "A machine", on: false };
}

route("GET", "/api/people/:username/sees", (req, res, { params }) => {
  if (!req.user) return fail(res, 403, "A person has contacts, not a machine.");
  const u = accounts.byUsername(params.username);
  if (!u || u.deleted || u.id === req.user.id) return fail(res, 404, "No one by that name here.");
  ok(res, seesOf(u, req.user));
});
// How much each of your contacts sees, by username, for the Contacts box.
route("GET", "/api/contacts/sees", (req, res) => {
  if (!req.user) return fail(res, 403, "A person has contacts, not a machine.");
  const of = contactsOf(req.user.id).map((id) => accounts.byId(id)).filter(Boolean) as User[];
  ok(res, { people: Object.fromEntries(of.map((u) => [u.username, seesOf(u, req.user, { work: false }).counts])) });
});
