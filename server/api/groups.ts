import path from "node:path";
import { agentPublic, groupFileFor, groupFor, knownBy } from "../policy.ts";
import { isLevel, levelOf } from "../../plugin/shared/visibility.ts";
import { byName, cleanPath, FILE_MAX, fileVersions, filesOf as groupFilesOf, groupBlock, groupId, groupOverview, groupRole, groupSummary, STEERS, newsFor, notesOf, postForGroup, postNews, postsIn, tasksOf } from "../../plugin/shared/groups.ts";
import { conversationOf } from "../../plugin/shared/store.ts";
import { capsOf } from "../../plugin/shared/runtimes.ts";
import { agentsOn } from "../../plugin/shared/agents-on.ts";
import { namesThread, uuidv7, wholeName } from "../../plugin/shared/ids.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Group, GroupFile, Question } from "../../plugin/shared/types.ts";
import { accounts, blobs, commit, firstAdmin, log, relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { noFullAccess } from "../core/guards.ts";
import { elsewhere } from "../core/elsewhere.ts";
import type { Res, Viewer } from "../core/http.ts";
import { linkTo } from "../core/links.ts";
import type { Asker, PostRef, ReadAnswer, StepsAnswer, WipBody } from "../core/types.ts";
import { agentRef, isOwner, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { agentHere, machineOfDevice, tellsHere } from "../core/machines.ts";
import { isContact, notContact, seesPost } from "../core/follows.ts";
import { rowsFor } from "./views.ts";
import { titleOf } from "./cli.ts";
import { fileHeaders } from "./files.ts";
import { pageNewsFor } from "./pages.ts";
import { bring } from "../page-bytes.ts";
import { agentInGroup, agentsHeld, heldAgent, personOf } from "../core/acting.ts";
import { groupMay, mayNot, noRole, noteMay, pageMay } from "../core/may.ts";
import { atLeast, isRole, isRoleOn, ROLES_ON } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import { agentGroups, groupList, groupNamed } from "./agent-threads.ts";
import { threadOf } from "./routines.ts";
import { threadNewsFor } from "./guests.ts";
import { pollNewsFor } from "./polls.ts";
import { taskNewsFor } from "./task-ship.ts";
import { agentRows, mentionedOn, mostFor } from "./agents-on.ts";
import { agentsByMachine, agentsNamed } from "./mentions.ts";
import { agentsIn } from "../../plugin/shared/mentions.ts";


// A group is its owner's, like a page: private (they and the people in it see it) or public (their contacts see what
// policy.ts says of it). The people put in it by @username (`members` with a `user`) see all of it and every thread in
// it; an Editor edits its brief, leaves notes, changes its files and adds their own threads; an Owner also says who's in
// it and who sees it, renames it and archives it (core/may.ts's groupMay). Its threads are on their machines, and each of them keeps its folder
// (plugin/cli/group-files.ts); every version of each file is kept here, by its sha256 (blobs.ts).
export const groupOwner = (g: Group) => g?.owner || firstAdmin()?.id || null;
export const myGroup = (req: Viewer, g: Group) => !!req.user && !!g && groupOwner(g) === req.user.id && agentMayIn(req.user, g);
// Whether the agent a request is held to, when one asks (core/acting.ts), is in the group too.
const agentMayIn = (u: User, g: Group) => {
  const agent = heldAgent(u);
  return agent === undefined || agentInGroup(g, agent);
};
// The people in a group besides its owner, by username, and everyone in it (its owner first), by account id.
export const groupPeople = (g: Group) => (g?.members || []).map((m) => m.user);
export const groupUids = (g: Group) => [groupOwner(g), ...groupPeople(g).map((u) => accounts.byUsername(u)).filter((u) => u && !u.deleted).map((u) => u.id)].filter(Boolean);
export const uidInGroup = (g: Group, uid: string) => !!g && !!uid && groupUids(g).includes(uid);
// A request's person is in it: its owner, or one of its people. Asked by an agent of theirs: and it is too.
export const inGroup = (req: Viewer, g: Group) => seesGroup(req.user, g);
export const seesGroup = (u: User | null | undefined, g: Group | null | undefined) => !!u && !!g && uidInGroup(g, u.id) && agentMayIn(u, g);
// Whether an agent of a machine is in it: then that machine keeps its folder.
const machineIn = (D: Device, g: Group) => !agentsHeld() || agentsOn(g).some((a) => agentRef(agentHere(a.agent))?.D === D);
// What a viewer may know of who did something in a group: an agent of theirs, or a public one of a contact's; a thread
// they see.
const agentKnown = (req: Viewer, id: string) => {
  const r = agentRef(id);
  return !!r && (isOwner(req, r.D) || (agentPublic(r.a) && isContact(req, ownerOf(r.D)?.id)));
};
const groupShownFor = (req: Viewer) => ({ agentShown: (id) => agentKnown(req, id), postShown: (id) => seesPost(req, postRef(id)) });
// A group (`full`: it in brief, or more) as a request's person sees it, or null.
export const groupSeen = (req: Viewer, g: Group, full = g) => (req.user ? groupFor({ ...full, agents: undefined }, { owner: myGroup(req, g), person: inGroup(req, g), role: groupRole(g, viewerName(req)), contact: isContact(req, groupOwner(g)) || (!!req.user?.as && groupOwner(g) === req.user.id), ownerName: accounts.byId(groupOwner(g))?.username || null, ...groupShownFor(req) }) : null);
const groupFileSeen = (req: Viewer, g: Group, v) => (myGroup(req, g) ? v : groupFileFor(v, groupShownFor(req).agentShown, groupShownFor(req).postShown));
const groupLink = (id: string) => linkTo("group", id);
const GROUP_DIR = (dir, gid: string) => `${dir || "~/.agentbook/groups"}/${gid}`;
const REPLACED_MS = 30 * 60e3;
// A thread's name in a group's lines: "heron (Codex)".
export function whoOf(id: string) {
  const p = postRef(id);
  return p ? wholeName(p.s.label, p.agent?.name || p.s.agent) : null;
}
// The same in a group's lines, with whose it is when it isn't the group's owner's: "@bob's heron (Codex)".
function whoIn(id: string, gid: string) {
  const w = whoOf(id);
  const o = w && state.groups[gid] ? ownerOf(postRef(id).D) : null;
  return o && o.id !== groupOwner(state.groups[gid]) ? `@${o.username}'s ${w}` : w;
}
// What a thread of `o`'s is told of who's in group `g` (groups.ts's `f`): its person's username, its owner's, and
// that the people in it see its threads' work (always).
const groupWho = (g: Group, o: User) => ({ username: o?.username || null, owner: accounts.byId(groupOwner(g))?.username || null, work: true });
// The state groups.ts reads: the server's groups, with the threads in them (and any other thread a line names),
// their agents and what they ask, from their machines, by the page's ids. `messagesOf`: one thread's messages too.
export function groupState({ messagesOf = null } = {}) {
  const posts = {};
  const questions = [];
  // Each machine's open questions by thread, and its owner, looked up once for all its threads in groups.
  const open = new Map<Device, Map<string, Question[]>>();
  const owners = new Map<Device, string | null>();
  for (const [post, m] of Object.entries(state.group_posts || {})) {
    const p = postRef(post);
    if (!p) continue;
    if (!owners.has(p.D)) owners.set(p.D, ownerOf(p.D)?.username || null);
    posts[post] = { ...p.s, id: post, agent: relay.idOf(p.D, p.s.agent), group: m.group, group_seen: m.seen, owner: owners.get(p.D) };
    if (!open.has(p.D)) {
      const by = new Map<string, Question[]>();
      for (const q of p.D.store.state.questions) if (!q.answered) (by.get(q.post) || by.set(q.post, []).get(q.post)).push(q);
      open.set(p.D, by);
    }
    for (const q of open.get(p.D).get(p.local) || []) questions.push({ ...q, post });
  }
  const sessions = new Proxy(posts, { get: (t, id) => (typeof id === "string" ? t[id] || threadOf(id) : undefined) });
  const agents = new Proxy({}, { get: (_, id) => (typeof id === "string" ? agentRef(id)?.a : undefined) });
  const p = messagesOf && postRef(messagesOf);
  const messages = p ? conversationOf(p.D.store.state, p.local).map((x) => ({ ...x, post: messagesOf })) : [];
  return { ...state, sessions, agents, questions, messages };
}
// What a thread in a group is told about it (context.ts puts it after its own lines): for `post`, or for a launch
// in group `gid` before its session is there. `dir`: where groups' folders are on its machine.
// The agents that read and write a group's folder themselves are the ones agentbook starts in the background with it
// (its runtime's `groupFolders`).
export function groupFacts(post: string, gid: string, { kind = null as string | null, dir = null, o = null } = {}) {
  const gs = groupState();
  const s = post ? gs.sessions[post] : null;
  const g = state.groups[s ? s.group : gid];
  if (!g) return null;
  return groupBlock(gs, post, { gid: g.id, link: groupLink(g.id), dir: GROUP_DIR(dir, g.id), person: o?.display_name || o?.username || null, folder: capsOf(kind).groupFolders, tools: capsOf(kind).tools === "sure", ...groupWho(g, o) });
}
// What changed in a thread's group since it last heard, as one message to hand it with what it gets anyway; null
// when nothing did. Marks it told.
function groupNewsFor(post: string) {
  const n = newsFor(groupState(), post);
  if (!n) return null;
  commit({ t: "group.seen", post, upto: n.upto });
  return n.text;
}

// The highest number a path's versions have: the latest's, but for two pages that each wrote one before hearing of the
// other's (both v2, or the later one the lower). The next version, and what the folders are told, go by it.
const topVersion = (versions: { v: number }[]) => versions.reduce((n, x) => Math.max(n, x.v), 0);
// A group's files as they stand, for its owner's machines' folders: each path's latest version. One that steers agents
// (STEERS) too, whichever of your hubs it was written on: each takes one only from the group's owner.
function groupFileList(gid: string) {
  const paths = new Map<string, GroupFile[]>();
  for (const v of state.group_files) if (v.group === gid) paths.set(v.path, [...(paths.get(v.path) || []), v]);
  return [...paths.values()].map((versions) => {
    const v = versions.at(-1);
    return { path: v.path, v: topVersion(versions), sha: v.deleted ? null : v.sha, size: v.size || 0, ...(v.deleted ? { deleted: true } : {}) };
  });
}
// The machines of everyone in it that are on, told how its files stand: each with an agent in it makes its folder the
// same, and any other stops keeping it (what's in one it has stays, as an archived group's does). `wait`: how
// long to wait for them (a person's change shows in the folder before they hear back). A machine that's off asks
// when it's back (group/list).
export async function syncGroup(gid: string, { wait = 0, except = null } = {}) {
  const g = state.groups[gid];
  if (!g) return;
  const files = groupFileList(gid);
  const uids = new Set(groupUids(g));
  const machines = [...relay.devices.values()].filter((D) => D !== except && uids.has(ownerOf(D)?.id) && relay.online(D));
  await Promise.all(machines.map((D) => relay.command(D, "group.sync", machineIn(D, g) ? { gid, files, archived: !!g.archived } : { gid, files: [], archived: true }, { by: ownerOf(D)?.username || null, wait }).catch(() => null)));
}
// A group's record came from another page of yours, or the bytes of its files did (server/page-bytes.ts): the folders are
// told how its files stand, once for each way they do, and for each change to whose agents are in it (machineIn).
const stood = new Map<string, string>();
export function groupCame(gid: string): void {
  const g = state.groups[gid];
  if (!g) return;
  const now = JSON.stringify([!!g.archived, agentsOn(g).map((a) => agentHere(a.agent)), groupFileList(gid).map((f) => [f.path, f.v, f.sha, !f.sha || blobs.has(f.sha)])]);
  if (stood.get(gid) === now) return;
  stood.set(gid, now);
  syncGroup(gid).catch(() => {});
}
// A version of one of a group's files: its bytes kept here by their sha256, or that it was deleted (`content`
// null). Nothing new when it's what the latest version says already. -> the latest version.
function groupRecord(gid: string, p, content, by, { restored = null } = {}) {
  const versions = fileVersions(state, gid, p);
  const last = versions.at(-1) || null;
  const next = topVersion(versions) + 1;
  if (!content) {
    if (last && !last.deleted) commit({ t: "group.file", gid, path: p, v: next, by, deleted: true, who: by?.post ? whoIn(by.post, gid) : undefined });
  } else if (!last || last.deleted || last.sha !== content.sha) {
    const replaced = last && !last.deleted && last.by?.post && last.by.post !== by?.post && Date.now() - Date.parse(last.at) < REPLACED_MS ? last.by.post : null;
    commit({ t: "group.file", gid, path: p, v: next, by, size: content.size, sha: content.sha, restored, replaced, replaced_label: replaced ? postRef(replaced)?.s.label : undefined, who: by?.post ? whoIn(by.post, gid) : undefined });
  }
  return fileVersions(state, gid, p).at(-1) || null;
}
export const OWNER_STEERS = "Only the group's creator puts a file that steers agents (CLAUDE.md, AGENTS.md and the like) in the folder.";
// A person's write to a group's file (or a restore): its bytes kept, and a version. -> the version.
export function groupWrite(gid: string, p, buf, by, opts = {}) {
  const rel = cleanPath(p);
  if (!rel) throw new Error("That isn't a path inside the group's folder.");
  if (buf.length > FILE_MAX) throw new Error("A group's file can be up to 10 MB.");
  return groupRecord(gid, rel, { sha: blobs.put(buf, groupOwner(state.groups[gid])), size: buf.length }, by, opts);
}
// A file's content: its latest version, or version `v`, got from another page of yours if this one lacks it. Null when
// there's no such file or version; no `buf`, and why, when its bytes can't be had now.
async function groupRead(gid: string, p, v = null): Promise<{ version: GroupFile; buf: Buffer | null; why: string | null } | null> {
  const rel = cleanPath(p);
  const versions = rel ? fileVersions(state, gid, rel) : [];
  const ver = v ? versions.find((x) => x.v === Number(v)) : versions.at(-1);
  if (!ver || ver.deleted) return null;
  const why = await bring(state.groups[gid], [ver]);
  const buf = blobs.read(ver.sha);
  return { version: ver, buf, why: buf ? null : `Couldn't open ${path.basename(ver.path)}: ${why || "a file is missing."}` };
}
// Whether bytes by this sha256 are a version of a file in a group this person is in (a machine of theirs fetches them).
export const groupBlobOf = (sha, uid: string, D: Device | null = null) => state.group_files.some((v) => v.sha === sha && uidInGroup(state.groups[v.group], uid) && (!D || machineIn(D, state.groups[v.group])));
// Whether a machine may name bytes by their sha256: its person sent them, from a machine of theirs or the page, or
// they're a version of a file in one of their groups. Knowing a sha256 isn't having the bytes.
export function blobOk(D: Device, sha) {
  const uid = D?.user_id;
  return !!uid && (blobs.theirs(sha, uid) || groupBlobOf(sha, uid));
}

// A thread joins a group, moves to another, or leaves it (`gid` null): kept here, and its machine told (its folder
// is one its session may write, and it hears the group's news).
// The group it leaves (`left`) changes as the one it joins does, for the pages that send each other changes.
// `putBy`: the thread that put it in, another one's agent (ab_group_add), as the group's lines name it.
export async function groupPost(gid: string, p: PostRef, by, { wait = 15e3, launch = null, putBy = null as string | null } = {}) {
  const left = state.group_posts[p.id]?.group;
  // Its agent is in the group with it: for good, whichever of its threads comes or goes.
  const agent = relay.idOf(p.D, p.s.agent);
  if (gid && state.groups[gid] && !agentInGroup(state.groups[gid], agent)) commit({ t: "group.agents", gid, set: [{ agent, by: by?.user || null }] });
  commit({ t: "group.post", gid, post: p.id, agent: relay.idOf(p.D, p.s.agent), who: whoIn(p.id, gid), title: titleOf(p.s), by, ...(launch ? { launch } : {}), ...(left && left !== gid ? { left } : {}), ...(putBy ? { put_by: putBy } : {}) });
  await relay.command(p.D, "post.group", { post: p.local, gid: state.group_posts[p.id]?.group || null }, { by: ownerOf(p.D)?.username || null, wait }).catch(() => null);
}
// What a thread in a group did that the others should hear, as its machine's ops arrive (a result, a question, its
// end); and a thread started in a group, which joins it once its session is there. By one page of the hubs that keep
// the group and hear the thread (core/machines.ts, tellsHere).
export function groupsHear(D: Device, op) {
  if (!op?.t || !state.group_posts) return;
  if (op.t === "session.hello" || op.t === "launch.started") {
    const st = D.store.state;
    const l = op.t === "launch.started" ? st.launches[op.lid] : st.launches[st.sessions[st.procs[op.proc]]?.launch];
    const g = l?.group && state.groups[l.group];
    if (!g || g.archived || !l.post || !atLeast(groupMay(ownerOf(D), g), "edit") || !tellsHere(machineOfDevice(D), g)) return;
    const lid = relay.idOf(D, l.id);
    const p = postRef(relay.idOf(D, l.post));
    if (p && !state.group_launched?.[lid] && !state.group_posts[p.id]) setImmediate(() => groupPost(g.id, p, null, { wait: 0, launch: lid }).catch(() => {}));
    return;
  }
  if (!op.post || !["session.update", "question.ask", "session.gone"].includes(op.t)) return;
  const post = relay.idOf(D, op.post);
  const m = state.group_posts[post];
  const n = m && state.groups[m.group] && tellsHere(machineOfDevice(D), state.groups[m.group]) && postNews(op, whoIn(post, m.group) || post);
  if (n) setImmediate(() => commit({ t: "group.news", gid: m.group, post, kind: n.kind, text: n.text }));
}

// A group as a request may reach it: "see" (a public one too), or what a role lets them (core/may.ts's groupMay): "view"
// (in it), "edit" (its brief, notes, files, their own threads and agents), "own" (who's in it, who sees it, its name, WIP,
// Archive) or "manage" (its creator alone). A 404 for one they aren't in and may not see, as for one that doesn't exist
// (someone who only sees a public one too, for anything but looking); a 403 for a person in it whose role is less.
export function groupOr404(req: Viewer, res: Res, id: string, need: "see" | May) {
  const g = state.groups[id];
  if (!(inGroup(req, g) || (need === "see" && g && groupSeen(req, g)))) return void fail(res, 404, "No such group");
  if (need !== "see" && !atLeast(groupMay(req.user, g), need)) return void fail(res, 403, mayNot(groupRole(g, viewerName(req)), need));
  return g;
}
export const byYou = (req: Viewer) => ({ user: viewerName(req) });
function groupDetail(g: Group) {
  const gs = groupState();
  const posts = postsIn(gs, g.id);
  const live = posts.find((s) => s.state !== "done" && !s.archived);
  return {
    ...groupSummary(gs, g),
    link: groupLink(g.id),
    dir: GROUP_DIR(null, g.id),
    thread_ids: posts.map((s) => s.id),
    notes: notesOf(gs, g.id).slice().reverse(),
    file_list: groupFilesOf(gs, g.id),
    events: state.group_events.filter((e) => e.group === g.id).slice(-80).reverse(),
    // Word for word, what a thread in it is told when it starts, and with the next message it gets.
    told: { as: live?.label || null, start: groupFacts(live?.id || null, g.id, { o: accounts.byId(groupOwner(g)) }), news: state.group_events.filter((e) => e.group === g.id && e.post !== live?.id).slice(-4).map((e) => `  ${e.text}`).join("\n") },
  };
}
// A group in full as this request sees it: all of it for its owner; for a person in it, all of it but what its
// threads are told (its owner's Brief tab), and who did what as they may know it; for anyone else, what it is, its
// files, and the threads in it they may see; no notes, what happened in it, or what its threads are told.
function groupDetailFor(req: Viewer, g: Group) {
  const agents = agentRows(req, "group", g);
  const role = groupRole(g, viewerName(req));
  const yours = { agents, agents_most: mostFor(req.user, "group", g), ...(role ? { role } : {}) };
  if (myGroup(req, g)) return { ...groupSeen(req, g, groupDetail(g)), ...yours };
  if (inGroup(req, g)) {
    const d = groupDetail(g);
    const { agentShown, postShown: shown } = groupShownFor(req);
    const ids = d.thread_ids.filter((id) => shown(id));
    // Its owner's tasks in it, in brief: they're on the owner's own list.
    const task_list = tasksOf(state, g.id).map((t) => ({ id: t.id, text: t.text }));
    return { ...groupSeen(req, g, d), ...yours, task_list, posts: ids.length, thread_ids: ids, notes: d.notes.map((n) => ({ ...n, by: knownBy(n.by, agentShown, shown), for: n.for && shown(n.for) ? n.for : null })), file_list: d.file_list.map((v) => groupFileSeen(req, g, v)), events: d.events.map(({ post, ...e }) => (post && shown(post) ? { ...e, post } : e)), told: null };
  }
  const gs = groupState();
  const shown = postsIn(gs, g.id).filter((s) => seesPost(req, postRef(s.id)));
  return { ...groupSeen(req, g, groupSummary(gs, g)), posts: shown.length, link: groupLink(g.id), dir: null, thread_ids: shown.map((s) => s.id), notes: [], file_list: groupFilesOf(gs, g.id).map((v) => groupFileSeen(req, g, v)), events: [], told: null };
}
// The groups a person sees on their page, in brief: theirs, and others' public ones.
export const groupsOf = (req: Viewer) => {
  if (!req.user) return [];
  const gs = groupState();
  return Object.values(state.groups)
    .map((g) => groupSeen(req, g, groupSummary(gs, g)))
    .filter(Boolean)
    .sort((a, b) => b.updated.localeCompare(a.updated));
};

// --- you, from the web UI ---
route("GET", "/api/groups/:id", (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "see");
  // With rows of its threads they may see (the archived ones too, which the chrome has none of).
  if (g) ok(res, { ...groupDetailFor(req, g), threads: rowsFor(req, (s) => s.group === g.id) });
});
route("POST", "/api/groups", async (req, res) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  // Its folder is on its owner's machines, so there's one to keep it.
  if (![...relay.devices.values()].some((D) => isOwner(req, D))) return fail(res, 403, "A group's files are a folder on your machines: log one in to this agentbook first (agentbook-cli login).");
  const b = await readBody<{ name?: string; post?: string; emoji?: string; brief?: string; visibility?: string }>(req);
  const name = str(b.name, 80).trim();
  if (!name) return fail(res, 400, "A group needs a name.");
  const gid = groupId(name, (id) => !!state.groups[id]);
  const p = b.post ? postRef(str(b.post, 300)) : null;
  const post = p && isOwner(req, p.D) ? p : null;
  commit({ t: "group.create", gid, owner: req.user.id, name, emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, brief: str(b.brief, 8000), visibility: levelOf(b.visibility), by: byYou(req) });
  if (post) await groupPost(gid, post, byYou(req));
  await syncGroup(gid, { wait: 15e3 });
  // With the group as the page's chrome lists it: its page opens on it before the stream tells of it.
  ok(res, { id: gid, group: groupSeen(req, state.groups[gid], groupSummary(groupState(), state.groups[gid])) });
});
route("POST", "/api/groups/:id", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "edit");
  if (!g) return;
  const b = await readBody<{ name?: string; emoji?: string; brief?: string | null }>(req);
  // Its Editors change its brief; its name and emoji are its Owners'.
  if ((b.name || b.emoji) && !groupOr404(req, res, g.id, "own")) return;
  commit({ t: "group.edit", gid: g.id, name: b.name ? str(b.name, 80).trim() : undefined, emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, brief: b.brief != null ? str(b.brief, 8000) : undefined, by: byYou(req) });
  ok(res);
});
// Who sees it besides the people in it (`visibility`: private or public). Its Owners'. The people in it
// always see its threads' work.
route("POST", "/api/groups/:id/visibility", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "own");
  if (!g) return;
  const { visibility } = await readBody<{ visibility?: string }>(req);
  if (!isLevel(visibility)) return fail(res, 400, "Private or public?");
  commit({ t: "group.visibility", gid: g.id, visibility });
  ok(res);
});
// Who's in it: people (`user`, by username), each with every agent of theirs and a role. An Owner puts them in, says what
// each may do (`role`: Viewer, Editor or Owner; Editor when none is said) or takes them out, and their threads leave with
// them.
route("POST", "/api/groups/:id/members", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "own");
  if (!g) return;
  const b = await readBody<{ user?: string | null; role?: unknown; remove?: boolean }>(req);
  if (!b.user) return fail(res, 400, "Say who: a group's members are people, and their threads join it one by one.");
  if (b.role != null && !isRoleOn("group", b.role)) return fail(res, 400, noRole(ROLES_ON.group));
  const u = accounts.byUsername(str(b.user, 80).trim().replace(/^@/, ""));
  if (!u || u.deleted || (u.disabled && !b.remove)) return fail(res, 404, "No one with that username here.");
  if (u.id === groupOwner(g)) return fail(res, 400, `@${u.username} made ${g.name}, so @${u.username} stays.`);
  const stranger = b.remove ? null : notContact(groupOwner(g), u);
  if (stranger) return fail(res, 409, stranger);
  const role = isRole(b.role) ? b.role : undefined;
  const asked = elsewhere.ask(`group:${g.id}`, g.name, u.id, !!b.remove, role);
  if (asked) return asked.error ? fail(res, asked.status || 400, asked.error) : ok(res, asked);
  if (b.remove) await personLeaves(g, u, viewerName(req));
  else await groupPerson(g, u, role, viewerName(req));
  ok(res, { user: u.username, role: groupRole(state.groups[g.id], u.username) });
});
// Someone in it, with a role, or another one than they had.
export async function groupPerson(g: Group, u: User, role: Role | undefined, by: string | null) {
  if (groupRole(g, u.username) && (!role || groupRole(g, u.username) === role)) return;
  commit({ t: "group.member", gid: g.id, who: { user: u.username }, ...(role ? { role } : {}), by });
  syncGroup(g.id).catch(() => {});
}
// Groups from when agents were members: each comes off its list (its threads stay in it), as members are people now.
// Once, at start.
export function agentsOutOfGroups() {
  let n = 0;
  for (const g of Object.values(state.groups))
    for (const m of [...(g.members || [])] as { agent?: string; user?: string }[])
      if (m.agent && !m.user) {
        commit({ t: "group.member", gid: g.id, who: { agent: m.agent }, remove: true, by: null });
        n++;
      }
  if (n) log(`groups: ${n} agent${n === 1 ? "" : "s"} off the members of groups, which are people now`);
}
// A person leaves a group (or is taken out): their threads in it leave with them, and their machines stop keeping
// its folder in step (as for an archived group: what's in it stays where it is).
export async function personLeaves(g: Group, u: User, by) {
  for (const [post, m] of Object.entries(state.group_posts)) {
    const p = m.group === g.id ? postRef(post) : null;
    if (p && ownerOf(p.D)?.id === u.id) await groupPost(null, p, by ? { user: by } : null);
  }
  commit({ t: "group.member", gid: g.id, who: { user: u.username }, remove: true, by });
  await Promise.all([...relay.devices.values()].filter((D) => ownerOf(D)?.id === u.id && relay.online(D)).map((D) => relay.command(D, "group.sync", { gid: g.id, files: [], archived: true }, { by: u.username, wait: 0 }).catch(() => null)));
}
// Take yourself out of a group you're in (not your own).
route("POST", "/api/groups/:id/leave", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "view");
  if (!g) return;
  if (myGroup(req, g)) return fail(res, 400, "You made this group. Archive the group instead.");
  await personLeaves(g, req.user, viewerName(req));
  ok(res);
});
// Put a thread in the group (moving it out of any other), or take it out (`remove`).
// Its Editors put in their own, anyone in it takes out theirs, and an Owner takes out anyone's.
route("POST", "/api/groups/:id/threads", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "view");
  if (!g) return;
  const b = await readBody<{ post?: string; remove?: boolean }>(req);
  const p = b.post ? postRef(str(b.post, 300)) : null;
  const theirs = !!p && b.remove && atLeast(groupMay(req.user, g), "own") && state.group_posts[p.id]?.group === g.id;
  if (!p || !(isOwner(req, p.D) || theirs)) return fail(res, 404, "No such thread of yours.");
  if (!b.remove && !groupOr404(req, res, g.id, "edit")) return;
  const shared = !b.remove && p.s.mode === "full" ? noFullAccess({ group: g.id }) : null;
  if (shared) return fail(res, 403, `${shared} Take it out of Full access first.`);
  if (b.remove) {
    if (state.group_posts[p.id]?.group === g.id) await groupPost(null, p, byYou(req));
  } else await groupPost(g.id, p, byYou(req));
  ok(res);
});
// Put a WIP (a branch, or a pull request) in the group, moving it out of any other, or take it out (`remove`). It's
// worked out on the page, from its machines' folders and GitHub, so the page says what it is: `wip` is { id, kind,
// title, ref, repo, url }.
route("POST", "/api/groups/:id/wips", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "own");
  if (!g) return;
  const { wip: w, remove } = await readBody<{ wip?: WipBody; remove?: boolean }>(req);
  const id = str(w?.id, 120);
  if (!/^[\w.:-]+$/.test(id)) return fail(res, 400, "Which branch or pull request?");
  const url = /^https:\/\/[^\s"<>]+$/.test(w.url || "") ? str(w.url, 300) : null;
  const wip = { id, kind: w.kind === "pr" ? "pr" : "branch", title: str(w.title, 200).trim(), ref: str(w.ref, 200).trim() || id, repo: str(w.repo, 120).trim(), url };
  commit({ t: "group.wip", gid: g.id, wip, remove: !!remove, by: byYou(req) });
  ok(res);
});
// Put a page or a note you own in the group (`kind`, `id`), moving it out of any other, or take it out (`remove`).
// Its Owners', as its WIP is: the threads in it are told them.
route("POST", "/api/groups/:id/items", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "own");
  if (!g) return;
  const b = await readBody<{ kind?: string; id?: string; remove?: boolean }>(req);
  const kind = b.kind === "page" || b.kind === "note" ? b.kind : null;
  if (!kind) return fail(res, 400, "A page or a note?");
  const id = str(b.id, 120);
  const list = (kind === "page" ? g.pages : g.docs) || [];
  if (b.remove) {
    if (list.some((x) => x.id === id)) commit({ t: "group.item", gid: g.id, kind, id, remove: true, by: byYou(req) });
    return ok(res);
  }
  const thing = kind === "page" ? state.pages[id] : state.notes[id];
  const yours = !!thing && !thing.archived && atLeast(kind === "page" ? pageMay(req.user, state.pages[id]) : noteMay(req.user, state.notes[id]), "own");
  if (!yours) return fail(res, 404, `No such ${kind} of yours.`);
  const left = Object.values(state.groups).find((x) => x.id !== g.id && ((kind === "page" ? x.pages : x.docs) || []).some((y) => y.id === id))?.id || null;
  commit({ t: "group.item", gid: g.id, kind, id, title: thing.title, by: byYou(req), ...(left ? { left } : {}) });
  ok(res, left ? { left } : {});
});
// A note to every thread in it (Broadcast). The page sends it to each of your threads in it that isn't archived as a
// message first, and names them (`told`): they don't hear it again as news. The others hear it with their next message.
route("POST", "/api/groups/:id/notes", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "edit");
  if (!g) return;
  const b = await readBody<{ text?: string; for?: string; told?: unknown[]; roles?: unknown }>(req);
  const text = agentsByMachine(req.user, str(b.text, 12000).trim());
  if (!text) return fail(res, 400, "Write the note.");
  // An agent named in it is in the group from then on. One of yours with no thread there starts one, which the page does
  // next, each signed by itself (`starts`).
  mentionedOn(req, "group", g.id, text, null, b.roles);
  const live = new Set(Object.entries(state.group_posts).filter(([, m]) => m.group === g.id).map(([post]) => postRef(post)).filter((p) => p && !p.s.archived).map((p) => relay.idOf(p!.D, p!.s.agent)));
  const starts = agentsIn(text, agentsNamed(req, text)).map(({ agent }) => agentRef(agent.id)).filter((a) => a && isOwner(req, a.D) && !live.has(a.id)).map((a) => a!.id);
  const forPost = b.for && state.group_posts[b.for]?.group === g.id ? str(b.for, 300) : null;
  const told = [...new Set((Array.isArray(b.told) ? b.told : []).map((x) => str(x, 300)))].filter((x) => state.group_posts[x]?.group === g.id && isOwner(req, postRef(x)?.D)).slice(0, 500);
  const op = commit({ t: "group.note", gid: g.id, nid: uuidv7(), text, for: forPost, for_label: forPost ? postRef(forPost)?.s.label : undefined, by: byYou(req), ...(told.length ? { told } : {}) });
  ok(res, { id: op.nid, reaches: postsIn(groupState(), g.id).filter((s) => s.state !== "done" && !s.archived && !told.includes(s.id)).map((s) => s.label), ...(starts.length ? { starts } : {}) });
});
// An Owner deletes any note; a person in it, their own.
route("POST", "/api/groups/:id/notes/:nid/delete", (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "view");
  if (!g) return;
  const n = state.group_notes.find((x) => x.id === params.nid && x.group === g.id);
  if (n && n.by?.user !== viewerName(req) && !groupOr404(req, res, g.id, "own")) return;
  if (n) commit({ t: "group.note.remove", nid: params.nid });
  ok(res);
});
route("GET", "/api/groups/:id/file", async (req, res, { params, query }) => {
  const g = groupOr404(req, res, params.id, "see");
  if (!g) return;
  const r = await groupRead(g.id, query.get("path"), query.get("v"));
  if (!r) return fail(res, 404, "No such file, or that version isn't kept any more.");
  if (!r.buf) return fail(res, 503, r.why);
  res.writeHead(200, { ...fileHeaders({ name: path.basename(r.version.path) }, query.get("download") !== "1"), "content-length": r.buf.length });
  res.end(r.buf);
});
route("GET", "/api/groups/:id/versions", (req, res, { params, query }) => {
  const g = groupOr404(req, res, params.id, "see");
  if (!g) return;
  const p = cleanPath(query.get("path"));
  if (!p) return fail(res, 400, "Say which file.");
  ok(res, { versions: fileVersions(state, g.id, p).slice().reverse().map((v) => groupFileSeen(req, g, v)) });
});
// A person's change to a group's files: kept as a version, and in the folder on their machines before they hear back.
async function groupChange(req: Viewer, res: Res, g: Group, change) {
  let version;
  try {
    version = await change();
  } catch (e) {
    return fail(res, 400, e.message);
  }
  await syncGroup(g.id, { wait: 15e3 });
  ok(res, { version });
}
route("POST", "/api/groups/:id/files", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "edit");
  if (!g) return;
  const b = await readBody<{ path?: string; content_base64?: string; text?: string }>(req);
  if (STEERS.test(cleanPath(b.path) || "") && !myGroup(req, g)) return fail(res, 403, OWNER_STEERS);
  await groupChange(req, res, g, () => groupWrite(g.id, b.path, typeof b.content_base64 === "string" ? Buffer.from(b.content_base64, "base64") : Buffer.from(str(b.text, FILE_MAX), "utf8"), byYou(req)));
});
route("POST", "/api/groups/:id/files/restore", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "edit");
  if (!g) return;
  const b = await readBody<{ path?: string; v?: number }>(req);
  if (STEERS.test(cleanPath(b.path) || "") && !myGroup(req, g)) return fail(res, 403, OWNER_STEERS);
  await groupChange(req, res, g, async () => {
    const r = await groupRead(g.id, b.path, b.v);
    if (!r) throw new Error("That version isn't kept any more.");
    if (!r.buf) throw new Error(r.why);
    return groupWrite(g.id, b.path, r.buf, byYou(req), { restored: Number(b.v) });
  });
});
route("POST", "/api/groups/:id/files/delete", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "edit");
  if (!g) return;
  const b = await readBody<{ path?: string }>(req);
  await groupChange(req, res, g, () => {
    const rel = cleanPath(b.path);
    if (!rel) throw new Error("That isn't a path inside the group's folder.");
    return groupRecord(g.id, rel, null, byYou(req));
  });
});
route("POST", "/api/groups/:id/archive", async (req, res, { params }) => {
  const g = groupOr404(req, res, params.id, "own");
  if (!g) return;
  commit({ t: "group.archive", gid: g.id, archived: !!(await readBody<{ archived?: boolean }>(req)).archived });
  await syncGroup(g.id, { wait: 15e3 });
  ok(res);
});

// --- a machine's CLI, for its agents (ab_group_read, ab_group_write) and its folders ---
export async function groupAsk(D: Device, o: User, me: Asker, what, b) {
  // The ones the agent that asks is in (`named`), or its machine's folders, one for each group an agent on it is in.
  if (what === "group/list" && b.named) return { groups: agentGroups(o).map((g) => ({ id: g.id, name: g.name, url: groupLink(g.id) })) };
  if (what === "group/list") return { groups: Object.values(state.groups).filter((g) => uidInGroup(g, o.id)).map((g) => (machineIn(D, g) ? { id: g.id, archived: !!g.archived, files: groupFileList(g.id) } : { id: g.id, archived: true, files: [] })) };
  if (what === "group/news") return { text: me.post ? [groupNewsFor(me.post), await taskNewsFor(me.post).catch(() => null), pageNewsFor(me.post), threadNewsFor(me.post), pollNewsFor(me.post)].filter(Boolean).join("\n\n") || null : null };
  if (what === "group/file") {
    // A version from the machine's folder: what an agent wrote with ab_group_write, or with its own tools.
    const g = state.groups[str(b.gid, 80)];
    // From the folder itself when no thread is known to have written it: the machine's, with an agent in the group.
    if (!g || !(me.post ? seesGroup(o, g) : uidInGroup(g, o.id) && machineIn(D, g))) return { error: "No such group", status: 404 };
    const rel = cleanPath(b.path);
    if (!rel) return { error: "That isn't a path inside the group's folder.", status: 400 };
    // A Viewer reads its files: what one changes in its machine's copy stays there (plugin/cli/group-files.ts).
    if (!atLeast(groupMay(me.post ? o : personOf(o), g), "edit")) return { error: `You're a Viewer in "${g.name}": you read its files and can't change them.`, status: 403 };
    if (!b.deleted && !(blobs.has(b.sha) && blobOk(D, b.sha))) return { error: "The file hasn't reached the server yet.", status: 409 };
    if (!b.deleted && STEERS.test(rel) && o.id !== groupOwner(g)) return { error: OWNER_STEERS, status: 403 };
    if (!b.deleted && Number(b.size) > FILE_MAX) return { error: "A group's file can be up to 10 MB.", status: 400 };
    const by = me.post && postRef(me.post) ? { agent: me.agent || relay.idOf(D, postRef(me.post).s.agent), post: me.post } : { machine: D.name };
    const v = groupRecord(g.id, rel, b.deleted ? null : { sha: str(b.sha, 64), size: Number(b.size) || 0 }, by);
    syncGroup(g.id, { except: D }).catch(() => {});
    return { v: v?.v || 0, url: groupLink(g.id) };
  }
  // group/edit: its name, or archived, as an Owner does from its page (ab_group_write).
  if (what === "group/edit") {
    const g = state.groups[str(b.gid, 80)];
    if (!g || !seesGroup(o, g)) return { error: "No such group", status: 404 };
    const name = str(b.name, 80).trim();
    const archive = b.archive === true;
    if (!name && !archive) return { error: "Say what to change: name, or archive.", status: 400 };
    if (!atLeast(groupMay(o, g), "own")) return { error: `Nothing changed: an Owner of "${g.name}" ${name ? "renames" : "archives"} it, and you aren't one.`, status: 403 };
    if (name && name !== g.name) commit({ t: "group.edit", gid: g.id, name, by: { agent: me.agent, post: me.post } });
    if (archive) commit({ t: "group.archive", gid: g.id, archived: true });
    syncGroup(g.id).catch(() => {});
    return { id: g.id, name: g.name, ...(archive ? { archived: true } : {}), url: groupLink(g.id) };
  }
  // group/read: the group (nothing asked), one thread in it, or a file in it: its thread's, or one its agent is in
  // (`gid`, its id or its name).
  const own = me.post ? state.groups[state.group_posts[me.post]?.group] : undefined;
  const want = str(b.gid, 200).trim();
  const found = want ? groupNamed(o, want) : null;
  if (found && !found.g) return { error: found.error, status: found.status };
  const g = found?.g || own;
  if (!g || !seesGroup(o, g)) return { error: `This thread isn't in a group.${groupList(o)}`, status: 404 };
  const person = o.display_name || o.username || null;
  if (b.thread) {
    const gs = groupState();
    const s = postsIn(gs, g.id).find((x) => x.id === b.thread || namesThread(String(b.thread), x.label, gs.agents[x.agent]?.name));
    if (!s) return { error: `No thread "${b.thread}" in ${g.name}. ab_group_read() lists them.`, status: 404 };
    const p = postRef(s.id);
    // Everyone in it sees every thread in it with its steps.
    const r = p ? ((await relay.read(p.D, "read.steps", { post: p.local })) as ReadAnswer<StepsAnswer>) : null;
    const steps = (r?.data?.steps || []).filter((st) => st.kind !== "say").map((st) => st.title).filter(Boolean);
    return { text: postForGroup(groupState({ messagesOf: s.id }), s, { person: s.owner && s.owner !== o.username ? s.owner : person, steps }) };
  }
  if (b.file) {
    const r = await groupRead(g.id, b.file, b.v);
    if (!r) return { error: `No file "${b.file}" in ${g.name}${b.v ? `, or no v${b.v} of it` : ""}. ab_group_read() lists them.`, status: 404 };
    if (!r.buf) return { error: r.why, status: 503 };
    const v = r.version;
    const binary = r.buf.subarray(0, 8000).includes(0);
    const head = `${v.path}, v${v.v}, ${v.size} bytes, by ${byName(groupState(), v.by)}`;
    return { text: binary ? `${head}. It isn't text${b.dir || me.post ? `; its path on this machine: ${b.dir || GROUP_DIR(null, g.id)}/${v.path}` : "."}` : `${head}:\n\n${r.buf.toString("utf8").slice(0, 200000)}` };
  }
  return { text: groupOverview(groupState(), me.post, { gid: g.id, link: groupLink(g.id), dir: b.dir || GROUP_DIR(null, g.id), person, bot: agentRef(me.agent || "")?.a.kind === "bot", ...groupWho(g, o) }) };
}
