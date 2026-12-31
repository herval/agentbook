import { prefsOf } from "./prefs.ts";
import { endBrowsing } from "./browser-yes.ts";
import type { Device } from "../relay.ts";
import { accounts, commit, log, relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Answer, PostRef } from "../core/types.ts";
import { allPosts, isOwner, machinesOf, markAll, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { needsKeys, toSign } from "../core/commands.ts";
import { connectors, pushLive } from "../core/services.ts";
import { providerOf } from "../integrations/connectors/machines.ts";
import { postSeen } from "./feed-posts.ts";
import { viewForReq } from "./views.ts";
import { NOT_HEADS } from "./prs.ts";
import { titleOf } from "./cli.ts";
import { cloudLink } from "./machines.ts";
import { vaultStamp } from "./vault.ts";
import { foldersOn, mainsKept } from "./workspaces.ts";
import { flagsSoon } from "./task-ship.ts";
import { guestPost, guestPutAway } from "./guests.ts";
import { goalOpen, goalRuns, unanswered } from "../../plugin/shared/goals.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";

// What came in while this server was down is archived once it's up, for whoever has Auto-archive on.
setTimeout(() => Object.keys(state.prefs || {}).forEach((uid) => prefsOf(uid).auto_archive && archiveSoon(null, uid)), 5e3).unref();
// Threads that archived themselves (ab_thread_archive), by the page's id: each goes to sleep once the turn it did
// that in ends (archiveHear), not from under its own tool call.
const selfArchived = new Set<string>();
type Clean = { machine: string; root: string; branch: string };
// Archive a thread (`by`: who, by username): whether it went to sleep (`slept`), and its worktree going too
// (archiveClean: `cleans` or `clean`). `self`: the thread archives itself, mid-turn, so it sleeps when that turn ends.
// Its subthreads go with it (subthreadsOf), each as it does, first, so its worktree, which a side thread shares, is
// cleaned up once they're asleep too: how many went (`subs`), and the worktrees of theirs only the page can clean up
// (`subs_clean`). Each is archived as of the same moment (`when`), which is how Unarchive tells the ones that went with
// it (unarchiveThread) from one archived on its own before.
export async function archiveThread(p: PostRef, by: string | null, { self = false, when = new Date().toISOString(), subs = true } = {}): Promise<{ slept?: boolean; cleans?: string; clean?: Clean; subs?: number; subs_clean?: Clean[] }> {
  const kids = subs ? subthreadsOf(p).filter((q) => !q.s.archived) : [];
  const went = await Promise.all(kids.map((q) => archiveThread(q, by, { when, subs: false }).catch((e) => (log(`archive: ${q.s.label} (${q.id}) with ${p.id}: ${e.message}`), null))));
  const more = { ...(kids.length ? { subs: kids.length } : {}), ...(went.some((a) => a?.clean) ? { subs_clean: went.map((a) => a?.clean).filter(Boolean) } : {}) };
  // A goal is held first: one that's on would wake it again, out of the feed. And it waits for nothing anymore (ab_when),
  // which the flag says here, and its machine has to hear: a lead waits for it as long as it does (plugin/cli/goals.ts).
  if (goalRuns(p.s.goal)) await relay.command(p.D, "post.goal", { post: p.local, do: "pause" }, { by, wait: 15e3 });
  await Promise.all(Object.keys(p.s.when || {}).map((id) => relay.command(p.D, "post.when_stop", { post: p.local, id }, { by, wait: 15e3 })));
  // Archiving a thread closes what it still asks you, first, so an archived thread doesn't need you: its machine
  // closes each, and its agent hears it went unanswered (an ab_ask, a driver's turn and Claude's questions go on).
  const open = p.D.store.state.questions.filter((q) => q.post === p.local && unanswered(q));
  await Promise.all(open.map((q) => relay.command(p.D, "post.answer", { post: p.local, qid: q.id, archived: true }, { by, wait: 15e3 })));
  // And unpins it, for everyone who had: it's out of the feed, and doesn't come back on top when it's brought back.
  // Before the flag, so the live update the flag sends has it unpinned.
  accounts.unpinAll(p.id);
  endBrowsing(p.id);
  markAll(p, "post", { t: "session.flag", archived: true, when });
  flagsSoon(ownerOf(p.D)?.id);
  let slept = false;
  if (self) {
    if (p.s.state !== "done" && !p.s.cloud) selfArchived.add(p.id);
    return { slept, ...more };
  }
  if (p.s.state !== "done" && !p.s.cloud) slept = !!((await relay.command(p.D, "post.sleep", { post: p.local, reason: "Archived" }, { by, wait: 15e3 })) as Answer)?.slept;
  return { slept, ...archiveClean(p, slept, by), ...more };
}
// Bring a thread back into the feed, and the subthreads that were archived with it (archiveThread's `when`): not one
// archived on its own before it. -> how many of those came back.
export function unarchiveThread(p: PostRef): number {
  const at = p.s.archived && p.s.archived_at;
  const kids = at ? subthreadsOf(p).filter((q) => q.s.archived && q.s.archived_at === at) : [];
  for (const q of [p, ...kids]) markAll(q, "post", { t: "session.flag", archived: false });
  flagsSoon(ownerOf(p.D)?.id);
  return kids.length;
}
// A subthread its person starts in an archived thread `p` brings back the thread it's listed under (the topmost), as
// writing there does: with that archived, the subthread had a card of its own (server/feed.ts's nestOf). The others
// under it stay archived. Not one they stopped following, which stays archived until they follow it again.
export function backFor(p: PostRef): void {
  const top = topOf(p) || p;
  if (!top.s.archived || top.s.off) return;
  markAll(top, "post", { t: "session.flag", archived: false });
  flagsSoon(ownerOf(top.D)?.id);
}
// The thread right over a thread, by the page's id (its topmost is topOf's): the
// one it went on from (a side thread) or that started it, or that its person said it went on from; else the one it's
// a guest in, not a thread of a person's own (talks.ts), whose guests are its agents.
function parentOf(q: PostRef, hosts: Map<string, string>): string | null {
  const from = q.s.started_from;
  return from ? q.D.map.get(from) || from : hosts.get(q.id) || null; // as a view names it (relay's ID_KEYS)
}
// The thread each guest is in, by the guest's thread.
function guestHosts() {
  const hosts = new Map<string, string>();
  for (const g of Object.values(state.thread_guests || {})) {
    const post = !g.removed && !isTalkId(g.host) && guestPost(g);
    if (post) hosts.set(post, g.host);
  }
  return hosts;
}
// A thread's subthreads that are threads of their own: its side threads, the threads it started, its guests, and what
// those started, which are its own too (views.ts's topsOf). So a subthread has none. Only its owner's (a guest is one of
// their agents), and not one they stopped following, which goes on out of agentbook's hands (archiveOff).
export function subthreadsOf(p: PostRef): PostRef[] {
  const uid = ownerOf(p.D)?.id;
  if (!uid) return [];
  const hosts = guestHosts();
  if (topOf(p, hosts)) return [];
  const under = new Map<string, PostRef[]>();
  const theirs = machinesOf(uid);
  for (const q of allPosts((s, D) => !s.off && theirs.has(D))) {
    const up = parentOf(q, hosts);
    if (up) (under.get(up) || under.set(up, []).get(up)).push(q);
  }
  const out: PostRef[] = [];
  const seen = new Set([p.id]);
  for (const queue = [p.id]; queue.length; )
    for (const q of under.get(queue.shift()) || [])
      if (!seen.has(q.id)) {
        seen.add(q.id);
        out.push(q);
        queue.push(q.id);
      }
  return out;
}
// The thread a thread is a subthread of: the topmost. Null for one under no other, or under each other.
function topOf(p: PostRef, hosts = guestHosts()): PostRef | null {
  const seen = new Set([p.id]);
  const next = (x: PostRef) => {
    const id = parentOf(x, hosts);
    return id ? postRef(id) : null;
  };
  let top: PostRef | null = null;
  for (let up = next(p); up; up = next(up)) {
    if (seen.has(up.id)) return null;
    seen.add(up.id);
    top = up;
  }
  return top;
}
// A thread its person stopped following is archived with what it had, but its session isn't
// put to sleep nor its worktree cleaned up: it goes on where it is, out of agentbook's hands. Whatever it still asked
// its machine closed as it went off (session.off).
export function archiveOff(p: PostRef) {
  if (p.s.archived) return;
  accounts.unpinAll(p.id);
  endBrowsing(p.id);
  markAll(p, "post", { t: "session.flag", archived: true });
  flagsSoon(ownerOf(p.D)?.id);
}
// One its own session took off agentbook (ab_keep_off) is archived as its machine says so, once that op is in.
export function offHear(D: Device, op) {
  if (op?.t !== "session.off" || !op.off) return;
  setImmediate(() => {
    const p = postRef(relay.idOf(D, op.post));
    if (p) archiveOff(p);
  });
}
// Archiving deletes the thread's worktree and its branch once nothing's left on it: what its card's Delete worktree
// does, by the same rule (wipCleanable in app.js), its machine checking it all again (cleanUp in wip.ts). Not for main,
// a cloud thread, the project's own folder, a branch with a commit that isn't on main or a change not committed, nor
// while this thread or another on that branch is still up (one asleep counts, unless it's archived), since its folder
// would go from under it. Sent from here (`cleans`: its branch), or, to a machine that takes Clean up only signed, by
// the page, which signs it (`clean`: { machine, root, branch }). Nothing when it isn't for deleting: its card keeps the
// button.
function archiveClean(p: PostRef, slept: boolean, by: string | null) {
  const s = p.s;
  const b = s.branch;
  if (s.cloud || !s.root || !b || NOT_HEADS.has(b) || !(slept || s.state === "done" || s.asleep)) return {};
  const f = (relay.infoOf(p.D).folders?.folders || []).find((x) => x.root === s.root);
  const w = (f?.wip || []).find((x) => x.branch === b);
  if (!w || w.here || w.ahead || w.dirty) return {};
  const others = Object.values(p.D.store.state.sessions).filter((x) => x.id !== p.local && !x.cloud && x.root === s.root && x.branch === b);
  if (!others.every((x) => x.state === "done" || (x.asleep && x.archived))) return {};
  const args = { root: s.root, branch: b };
  if (needsKeys(p.D)) return {};
  if (toSign(p.D, "wip.clean", args, by, 0)) return { clean: { machine: p.D.name, ...args } };
  relay
    .command(p.D, "wip.clean", args, { by, wait: 60e3 })
    .then((r: Answer) => r?.error && log(`archive: ${s.label} keeps ${b}: ${r.error}`))
    .catch(() => {});
  return { cleans: b };
}

/* ---------- your settings: Auto-archive ---------- */

// What a machine's poll carries of its person's thread settings.
// And, on a machine in a cloud sandbox, that git signs in to GitHub as them (gitGithub).
// `cloud`: it's linked to a sandbox, so it says whether it's busy (cloud.ts, "sleeping").
// `hold`: on a machine that holds itself awake (Fly.io's, plugin/cli/hold.ts), its connector's idle minutes.
// `vault`: what changes with its person's Vault (api/vault.ts), so agentbook-cli drops the keys it held.
// `main`: the checkouts there whose main branch it keeps up to date (api/workspaces.ts).
export function machinePrefs(D: Device) {
  const { private_terminals, agent_thread_titles } = prefsOf(ownerOf(D)?.id);
  return { private_terminals, agent_thread_titles, git_github: !!gitGithub(D), cloud: !!cloudLink(D), vault: vaultStamp(D), main: mainsKept(D), workspaces: foldersOn(D), ...idleHold(D) };
}
function idleHold(D: Device) {
  const link = cloudLink(D);
  if (!link || !providerOf(link.kind)?.holds) return {};
  return { hold: Number(connectors.byId(ownerOf(D)?.id, link.connector, link.kind)?.settings?.idle) || 15 };
}
// git on a cloud machine signs in to GitHub as its owner: the machine
// has no sign-in of its own, so its git asks agentbook-cli, which asks here, for the token of its owner's GitHub
// connector, the one this server keeps and renews. Only a machine its owner linked to a sandbox gets it, only their
// own token, only while they leave it on (machine.cloud's `github`) and have a GitHub connector. -> the token, or null.
export function gitGithub(D: Device) {
  const link = cloudLink(D); // its own sandbox, or the shared machine's it has a seat on: each person signs in as themselves
  if (!link || link.github === false) return null;
  return connectors.keyFor(ownerOf(D)?.id, "github");
}

// Auto-archive: a thread of yours on a branch or with a pull request is archived once its work is in, and the bell says
// so with a link to it. In: every pull request it links merged or closed, one at least merged since it started; or,
// with none open, everything on its branch on main (its worktree's WIP says so: commits, none ahead, nothing
// uncommitted), or the branch cleaned up that way (`landed`). Not while it works (it's archived when its turn ends),
// nor while it asks you something. Each thread once: one you bring back stays, and the ones whose work was in when you
// turned it on stay as they are (archiveStartsNow).
// Why a thread's work is in ("#12 merged", "cart landed on main"), or null. A pull request merged before it started
// (one it only looked at) isn't its work.
function workIn(p: PostRef) {
  const s = p.s;
  const prs = Object.values(s.prs || {}).filter((x) => x.url && !x.off);
  if (prs.some((x) => x.gh?.state !== "merged" && x.gh?.state !== "closed")) return null;
  const merged = prs.filter((x) => x.gh?.state === "merged" && !(Date.parse(x.gh.closed) < Date.parse(s.started)));
  if (merged.length) return `${merged.map((x) => `#${x.number || x.gh?.number}`).join(", ")} merged`;
  const b = s.branch;
  if (!b || NOT_HEADS.has(b)) return null;
  if (s.landed === b) return `${b} landed`;
  const f = s.root && (relay.infoOf(p.D).folders?.folders || []).find((x) => x.root === s.root);
  const w = (f?.wip || []).find((x) => x.branch === b);
  return w && w.worked && !w.ahead && !w.dirty ? `${b} landed on ${w.base || "main"}` : null;
}
// Whether a thread is between turns, asking you nothing, with no goal that goes on (which sleeps between turns), and so
// are its subthreads, which go with it (as its card goes as the busiest of them does, server/feed.ts's nestOf).
const resting = (p: PostRef) => !p.s.busy && p.s.state !== "working" && !goalOpen(p.s.goal) && !p.D.store.state.questions.some((q) => q.post === p.local && unanswered(q));
const archivable = (p: PostRef) => !p.s.archived && resting(p) && subthreadsOf(p).every((q) => q.s.archived || resting(q));
// Turned on: the threads whose work is in already are left as they are.
export function archiveStartsNow(uid: string) {
  const posts = [];
  for (const p of allPosts()) if (ownerOf(p.D)?.id === uid && !state.auto_archived?.[p.id] && workIn(p)) posts.push({ post: p.id });
  if (posts.length) commit({ t: "auto.archived", user: uid, posts, skipped: true });
}
// Look again soon: at a post (`post`, the page's id), or every thread of a person's (`uid`).
// What's to be looked at again (archiveSoon), until archiveNow looks.
let archiveDue: { posts: Set<string>; users: Set<string>; timer: ReturnType<typeof setTimeout> | null } | null = null;
export function archiveSoon(post: string | null, uid: string | null = null) {
  const due = (archiveDue ||= { posts: new Set(), users: new Set(), timer: null });
  if (post) due.posts.add(post);
  if (uid) due.users.add(uid);
  due.timer ||= setTimeout(archiveNow, Number(process.env.AGENTBOOK_ARCHIVE_MS || 1500));
  due.timer.unref?.();
}
const archiving = new Set(); // posts being archived now
function archiveNow() {
  const { posts, users } = archiveDue;
  archiveDue = null;
  const due = new Map();
  // A subthread's turn ending, or what it asked answered, may be what its parent waited for.
  for (const id of posts) {
    const p = postRef(id);
    if (p) for (const x of [p, topOf(p)]) if (x) due.set(x.id, x);
  }
  if (users.size) {
    const theirs = new Set([...users].flatMap((uid) => [...machinesOf(uid)]));
    for (const p of allPosts((s, D) => !s.archived && theirs.has(D))) due.set(p.id, p);
  }
  const done = new Map(); // uid -> [{ post, why, title }]
  for (const p of due.values()) {
    const o = ownerOf(p.D);
    if (!o || !prefsOf(o.id).auto_archive || state.auto_archived?.[p.id] || archiving.has(p.id) || p.s.archived) continue;
    // Whether its work is in first: archivable looks through every thread for its subthreads.
    const why = workIn(p);
    if (!why || !archivable(p)) continue;
    (done.get(o.id) || done.set(o.id, []).get(o.id)).push({ p, why });
  }
  for (const [uid, list] of done) {
    commit({ t: "auto.archived", user: uid, posts: list.map(({ p, why }) => ({ post: p.id, why, title: titleOf(p.s) })) });
    // One whose parent is archived now too goes with it.
    const now = new Set(list.map(({ p }) => p.id));
    for (const { p, why } of list) {
      if (now.has(topOf(p)?.id)) continue;
      archiving.add(p.id);
      log(`auto-archive: ${p.s.label} (${p.id}), ${why}`);
      archiveThread(p, ownerOf(p.D)?.username || null)
        .catch((e) => log(`auto-archive: ${p.id}: ${e.message}`))
        .finally(() => archiving.delete(p.id));
    }
  }
}
// What can bring a thread's work in, or let it be archived: a pull request read or linked, its branch cleaned up or
// moved, its turn ending, a question answered; its machine's WIPs changing (every thread of its person's).
export function archiveHear(D: Device, op, info) {
  if (op?.t === "session.status" && op.turn === "end" && op.post) sleepSelfArchived(D, op.post);
  const uid = ownerOf(D)?.id;
  if (!uid || !prefsOf(uid).auto_archive) return;
  if (info?.includes("folders")) archiveSoon(null, uid);
  if (!["session.pr", "session.landed", "session.where", "session.status", "session.gone", "session.hello", "question.answer"].includes(op?.t)) return;
  const local = op.post || (op.t === "question.answer" ? D.store.state.questions.find((q) => q.id === op.qid)?.post : null);
  if (local) archiveSoon(relay.idOf(D, local));
}
// An archived thread doesn't stay up, waiting on you in its own prompt. One that didn't go to sleep when it was
// archived (Claude Code couldn't stop it, or its machine was off past the command's hour) goes when its machine
// next connects, if the machine last said its background session was running. So does a pipeline's run, which would start
// its next step. One that archived itself waits for its turn to end (sleepSelfArchived). A goal still on is held too.
export function sleepArchived(D: Device) {
  for (const s of Object.values(D.store.state.sessions)) {
    if (s.archived && !s.off && goalRuns(s.goal)) relay.command(D, "post.goal", { post: s.id, do: "pause" }, { by: ownerOf(D)?.username || null, wait: 15e3 }).catch(() => {});
    const rt = relay.infoOf(D)[`post:${s.id}`]?.rt;
    const up = s.pipeline ? ["running", "waiting"].includes(s.pipeline.status) : rt?.kind === "background" && !["stopped", "failed", "done"].includes(rt.state);
    if (!s.archived || s.off || s.state === "done" || s.asleep || s.cloud || !up || selfArchived.has(relay.idOf(D, s.id))) continue;
    relay.command(D, "post.sleep", { post: s.id, reason: "Archived" }, { by: ownerOf(D)?.username || null, wait: 15e3 }).catch(() => {});
  }
}
// A thread that archived itself, its turn over: asleep now, as one you archive goes at once. Not if you wrote in it
// since (that brought it back).
function sleepSelfArchived(D: Device, local: string) {
  if (!selfArchived.delete(relay.idOf(D, local))) return;
  const s = D.store.state.sessions[local];
  if (!s?.archived || s.off || s.state === "done" || s.asleep || s.cloud) return;
  relay.command(D, "post.sleep", { post: local, reason: "Archived" }, { by: ownerOf(D)?.username || null, wait: 15e3 }).catch(() => {});
}
// Archive a start that failed out of the feed, or take back one that waits for its machine.
route("POST", "/api/launches/:id/archive", (req, res, { params }) => {
  for (const D of relay.devices.values()) {
    if (!isOwner(req, D)) continue;
    const c = relay.waiting(D).find((x) => x.kind === "post.start" && x.args.lid === params.id);
    if (c && !relay.cancel(D, c.cid)) return fail(res, 409, "The start is already on the way to the machine.");
    if (c) return guestPutAway(relay.idOf(D, params.id), viewerName(req)), ok(res, { cancelled: true });
  }
  const r = relay.resolve(params.id);
  const l = r && r.D.store.state.launches[r.local];
  if (!l) {
    // One its machine refused before it was a start there.
    for (const D of relay.devices.values()) if (isOwner(req, D) && relay.archiveStart(D, params.id)) return ok(res, {});
    return fail(res, 404, "No such start.");
  }
  if (!isOwner(req, r.D)) return fail(res, 403, "Only an agent's owner can do that.");
  if (!l.error) return fail(res, 409, "It hasn't failed: once it starts, it's a thread you can archive.");
  r.D.store.commit({ t: "launch.archive", lid: l.id });
  guestPutAway(relay.idOf(r.D, l.id), viewerName(req));
  ok(res, {});
});
// And so is archiving a page's update off your feed: its card goes under Archived until the page changes again
// (a routine's quiet refresh doesn't count, as it doesn't move the card). The page isn't archived: it stays in Pages
// and the sidebar, followed, and its agents keep it up to date.
// A task's card the same way: off your feed until the task changes again. The task stays on your Tasks as it is.
route("POST", "/api/feed/archive", async (req, res) => {
  const b = await readBody<{ page?: string; task?: string; fpost?: string; archived?: boolean }>(req);
  if (!req.user) return fail(res, 403, "A person archives what's on their feed, not a machine.");
  if (b.fpost) {
    const p = state.feed_posts?.[str(b.fpost, 80)];
    if (!p || !postSeen(req.user.id, p)) return fail(res, 404, "No such post");
    commit({ t: "feed.archive", user: req.user.id, fpost: p.id, on: b.archived !== false, moved: p.moved });
    pushLive();
    return ok(res);
  }
  if (b.task) {
    const t = viewForReq(req).tasks.find((x) => x.id === str(b.task, 200));
    if (!t) return fail(res, 404, "No such task");
    commit({ t: "feed.archive", user: req.user.id, task: t.id, on: b.archived !== false, moved: t.moved || t.at || "" });
    return ok(res);
  }
  const id = str(b.page, 200);
  const p = viewForReq(req).pages.find((x) => x.id === id);
  if (!p) return fail(res, 404, "No such page");
  commit({ t: "feed.archive", user: req.user.id, page: id, on: b.archived !== false, moved: p.moved || p.updated || "" });
  ok(res);
});
