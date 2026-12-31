// What an agent does to its person's threads, as they would on the page: put one in a group (ab_group_add), and
// archive its own thread or one it started (ab_thread_archive). One that leads by a goal, those it leads too: below Admin,
// once its person lets it (./lead-asks.ts).

import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Group } from "../../plugin/shared/types.ts";
import { relay, state } from "../core/state.ts";
import { str } from "../core/http.ts";
import type { Asker, PostRef, Reply } from "../core/types.ts";
import { allPosts, ownerOf, postRef, threadNameOf } from "../core/refs.ts";
import { keptOut } from "../core/guards.ts";
import { titleOf } from "./cli.ts";
import { agentInGroup, agentSees, heldAgent } from "../core/acting.ts";
import { hasGoal, isLead, leadsThread, onAdmin, outOfReach, reachOf, runsThread, startedThread, underGoal } from "../core/reach.ts";
import { seesPost } from "../core/follows.ts";
import { groupMay } from "../core/may.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import { groupPost, seesGroup, whoOf } from "./groups.ts";
import { together } from "./guests.ts";
import { keptOutFrom } from "./thread-search.ts";
import { archiveThread } from "./archive.ts";
import { namesThread } from "../../plugin/shared/ids.ts";
import { startedBy } from "../../plugin/shared/subthreads.ts";
import { goalGiven } from "../../plugin/shared/goals.ts";
import { aboutThread, asksFirst, leadDid, leadMay } from "./lead-asks.ts";

const personOf = (o: User) => o.display_name || o.username || "The person";
const quoted = (s: string, n = 80) => `"${s.length > n ? s.slice(0, n - 1) + "…" : s}"`;

// The groups a person is in, theirs and others', that aren't archived; and them, as a line an agent picks from.
export const agentGroups = (o: User) => Object.values(state.groups).filter((g) => !g.archived && seesGroup(o, g));
export const groupList = (o: User) => {
  const all = agentGroups(o);
  const held = heldAgent(o) !== undefined;
  if (all.length) return ` ${held ? "You're in" : `${personOf(o)}'s groups:`} ${all.map((g) => `${quoted(g.name, 60)} (${g.id})`).join(", ")}.`;
  return held ? ` You're in no groups. ${personOf(o)} puts you in one under Share there.` : ` ${personOf(o)} has no groups: they make one on agentbook.`;
};
// One of them, by its id or its name (case aside): the group, or why not.
export function groupNamed(o: User, want: string): { g?: Group; error?: string; status?: number } {
  const all = agentGroups(o);
  const byId = all.find((g) => g.id === want);
  if (byId) return { g: byId };
  const named = all.filter((g) => g.name.toLowerCase() === want.toLowerCase());
  if (named.length > 1) return { error: `${named.length} groups are called ${quoted(want, 60)}: say which by its id.${groupList(o)}`, status: 400 };
  if (named.length) return { g: named[0] };
  return { error: `No group ${quoted(want, 60)}${heldAgent(o) === undefined ? "" : " that you're in"}.${groupList(o)}`, status: 404 };
}

// A thread of the person's an agent names, from its own thread: this one (nothing, or "this"), or another by its id
// (the page's, or its machine's) or its name, the one on the same machine and still open first. One the agent may
// not reach (a workspace kept out of agent search it isn't in) is as one that isn't there. `only`: of these alone.
export function namedThread(D: Device, o: User, me: Asker, want: string, only: (p: PostRef) => boolean = () => true): { p?: PostRef; error?: string; status?: number } {
  const here = postRef(me.post);
  if (!want || want === "this") return { p: here };
  const gone = { error: `No thread ${quoted(want, 60)} of ${personOf(o)}'s that you can reach. Name it by its id, from ab_search.`, status: 404 };
  const near = new Set(together(me.post));
  const kept = keptOutFrom(me.post);
  const theirs = (p: PostRef | null) => !!p && ownerOf(p.D)?.id === o.id && (near.has(p.id) || seesPost({ user: o }, p));
  const reach = (p: PostRef) => p.id === me.post || near.has(p.id) || !kept.has(p.id);
  const byId = postRef(want) || postRef(relay.idOf(D, want));
  if (byId) return theirs(byId) && reach(byId) && only(byId) ? { p: byId } : gone;
  let named = [...allPosts()].filter((p) => namesThread(want, p.s.label, p.agent?.name) && theirs(p) && reach(p) && only(p));
  for (const better of [(p: PostRef) => p.D === D, (p: PostRef) => p.s.state !== "done" && !p.s.archived]) if (named.filter(better).length) named = named.filter(better);
  if (named.length > 1) return { error: `${named.length} threads are called ${want}: name the one you mean by its id, from ab_search.`, status: 400 };
  return named.length ? { p: named[0] } : gone;
}

// ab_group_add: put a thread of the person's (this one, unless it names another) in a group they're in (this
// thread's, unless it names one), as they would on the page: the same threads, the same groups. One in another group
// stays there unless the agent says `move`, so it never takes one out of a group the person put it in by accident.
export async function groupAddFor(D: Device, o: User, me: Asker, b: Record<string, unknown>): Promise<Reply> {
  if (!me.post || !postRef(me.post)) return { error: "ab_group_add works from a thread.", status: 400 };
  const want = str(b.gid, 200).trim();
  const own = state.groups[state.group_posts[me.post]?.group];
  if (!want && !(own && !own.archived && seesGroup(o, own))) return { error: `Say which group: this thread isn't in one.${groupList(o)}`, status: 400 };
  const found = want ? groupNamed(o, want) : { g: own };
  if (!found.g) return { error: found.error, status: found.status };
  const g = found.g;
  if (!atLeast(groupMay(o, g), "edit")) return { error: `You're a Viewer in ${quoted(g.name)}, so you can't put threads in it: ${personOf(o)} can make you an Editor, under Share there.`, status: 403 };
  const t = namedThread(D, o, me, str(b.thread, 300).trim());
  if (!t.p) return { error: t.error, status: t.status };
  const p = t.p;
  const self = p.id === me.post;
  const name = self ? "This thread" : `${threadNameOf(p)} ${quoted(titleOf(p.s), 60)}`;
  const was = state.group_posts[p.id]?.group;
  if (was === g.id) return { text: `${name} is in ${quoted(g.name)} already.` };
  // The group a thread on Admin is in is what it runs, and one with a goal leads there, so only its person moves it; and
  // one held to something puts no thread from outside that in it.
  if (goalGiven(p.s) && !onAdmin(p)) return { error: `${self ? "This thread" : threadNameOf(p)} has a goal, and leads the threads in the group it's in: only ${personOf(o)} puts it in one, or moves it.`, status: 403 };
  if (onAdmin(p)) return { error: `${self ? "This thread" : threadNameOf(p)} is on Admin, which runs the threads in the group it's in: only ${personOf(o)} puts it in one, or moves it.`, status: 403 };
  const here = postRef(me.post);
  if ((onAdmin(here) || hasGoal(here)) && reachOf(here) && !runsThread(here, p) && !underGoal(here, p)) return { error: outOfReach(here, threadNameOf(p), personOf(o)), status: 403 };
  // One the agent isn't in goes without its name.
  const old = state.groups[was] || null;
  const oldName = seesGroup(o, old) ? quoted(old.name) : null;
  if (old && b.move !== true) return { error: `${name} is in ${oldName ? `the group ${oldName}` : "a group you aren't in"}. Say move: true to move it to ${quoted(g.name)}.`, status: 409 };
  // It puts nobody's agent in: only its person does.
  if (heldAgent(o) !== undefined && !agentInGroup(g, relay.idOf(p.D, p.s.agent))) return { error: `${p.agent?.name || "Its agent"} isn't in ${quoted(g.name)}, so its threads can't be: ${personOf(o)} adds it, under Share there.`, status: 403 };
  const shared = keptOut(p.s, { group: g.id });
  if (shared) return { error: `${shared} ${self ? "This thread" : threadNameOf(p)} ${p.s.admin ? "is on Admin" : "runs in Full access"}: ${personOf(o)} takes it out of that first.`, status: 403 };
  await groupPost(g.id, p, null, { putBy: self ? null : whoOf(me.post) });
  const moved = old ? `, out of ${oldName || "a group you aren't in"}` : "";
  return { text: `${self ? "This thread is" : `${threadNameOf(p)} is`} in the group ${quoted(g.name)} now${moved}: ${self ? "you'll hear" : "it hears"} what the others in it do, and its brief.` };
}

// ab_thread_archive: archive this thread, or one it started (startedBy; any it runs, on Admin, or leads), as its
// person's Archive does: out of their feed, what it asks them closed, its session put to sleep. Archiving itself, it
// sleeps once this turn ends.
export async function threadArchiveFor(D: Device, o: User, me: Asker, b: Record<string, unknown>): Promise<Reply> {
  const here = me.post ? postRef(me.post) : null;
  if (!here || here.D !== D) return { error: "ab_thread_archive works from a thread.", status: 400 };
  const st = D.store.state;
  const want = str(b.thread, 300).trim();
  const all = onAdmin(here) || isLead(here);
  const has = (p: PostRef) => runsThread(here, p) || leadsThread(here, p);
  let local = !want || want === "this" ? here.local : st.sessions[want] ? want : postRef(want)?.D === D ? postRef(want).local : null;
  if (all && want) {
    let t = namedThread(D, o, me, want, (p) => p.id === here.id || has(p));
    if (!t.p && t.status !== 400) t = namedThread(D, o, me, want);
    if (!t.p) return { error: t.error, status: t.status };
    if (t.p.id !== here.id && !has(t.p)) return { error: outOfReach(here, threadNameOf(t.p), personOf(o)), status: 403 };
    if (t.p.D !== D) return { error: `${threadNameOf(t.p)} is on ${t.p.D.name}: a thread on Admin runs only those on its own machine, ${D.name}.`, status: 403 };
    local = t.p.local;
  }
  if (!local) {
    const named = Object.values(st.sessions).filter((s) => namesThread(want, s.label, st.agents[s.agent]?.name) && startedBy(st, s.id, here.local));
    const open = named.filter((s) => !s.archived);
    local = (open.length === 1 ? open[0] : named.length === 1 ? named[0] : null)?.id || null;
    if (!local && named.length > 1) return { error: `${named.length} threads you started are called ${want}: name the one you mean by its id.`, status: 400 };
  }
  const p = local ? postRef(relay.idOf(D, local)) : null;
  const self = !!p && p.local === here.local;
  if (!p || !(all || startedBy(st, p.local, here.local))) return { error: `${p && agentSees(o, p.id, p) ? threadNameOf(p) : quoted(want, 60)} isn't this thread or one it started: an agent archives only those. ${personOf(o)} archives the others on agentbook.`, status: 403 };
  const name = self ? "This thread" : `${threadNameOf(p)} ${quoted(titleOf(p.s), 60)}`;
  if (p.s.off) return { error: `${personOf(o)} stopped following ${self ? "this thread" : threadNameOf(p)}: it's archived already, and stays so until they follow it again.`, status: 409 };
  if (p.s.archived) return { text: `${name} is archived already.` };
  const no = !self && asksFirst(here) && !startedThread(here, p) ? leadMay(here, "archive", p.id, { title: `Archive ${threadNameOf(p)}?`, detail: aboutThread(here, titleOf(p.s)) }) : null;
  if (no) return no;
  const a = await archiveThread(p, all ? o.username : null, { self });
  leadDid(here, "archive", p.id);
  const subs = a.subs ? ` Its ${a.subs === 1 ? "subthread went" : `${a.subs} subthreads went`} with it.` : "";
  if (self) return { text: `This thread is archived: it's out of ${personOf(o)}'s feed, and anything they write in it brings it back.${subs} Finish this turn as usual: a background session goes to sleep once it ends.` };
  return { text: `${name} is archived${a.slept ? ", and its session is asleep" : ""}.${subs} ${personOf(o)} brings it back by writing in it.` };
}
