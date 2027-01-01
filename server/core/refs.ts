import { foldedInto } from "../../plugin/shared/store.ts";
import { machineName, wholeName } from "../../plugin/shared/ids.ts";
import { stepTurn as inStep } from "../../plugin/shared/pipelines.ts";
import { goingOn, onlyRuns, quietRun, routinePosts, runsPost } from "../../plugin/shared/routine-feed.ts";
import { isListed } from "../../plugin/shared/runtimes.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Agent, Iso, RoutineRef, Session, ThreadGuest } from "../../plugin/shared/types.ts";
import { accounts, relay, state } from "./state.ts";
import type { Viewer } from "./http.ts";
import type { AgentRef, PostRef } from "./types.ts";


// A post by the page's id: its machine, its id there, the post and its agent. Null when no machine has it. A copy
// folded into a post (session.fold) is that post.
export function postRef(id: string): PostRef | null {
  const r = relay.resolve(id);
  if (!r) return null;
  const into = r.D.store.state.sessions[r.local] ? null : foldedInto(r.D.store.state, r.local);
  const local = into || r.local;
  const s = r.D.store.state.sessions[local];
  return s ? { D: r.D, local, s, agent: r.D.store.state.agents[s.agent] || null, id: into ? relay.idOf(r.D, into) : id } : null;
}
// agentbook's own (a pipeline's runs) is no one's to open, name, share or start: nothing here finds it.
export function agentRef(id: string): AgentRef | null {
  const r = relay.resolve(id);
  const a = r && r.D.store.state.agents[r.local];
  return a && isListed(a) ? { D: r.D, local: r.local, a, id } : null;
}
// An agent a message names (@agent:<id>), as `uid`'s own: by its id on this page, or, written on another of their pages,
// which may call it otherwise, "<machine>~<id>" (the page's id when another machine has that id there), by its
// machine's name and its id on it. null for none, or when two of their machines have that name.
export function namedAgentRef(id: string, uid: string | null | undefined): AgentRef | null {
  const a = agentRef(id);
  if (a) return a;
  const i = id.lastIndexOf("~");
  if (!uid || i <= 0) return null;
  const machine = id.slice(0, i);
  const local = id.slice(i + 1);
  const hits = [...relay.devices.values()].filter((D) => (D.name === machine || D.id === machine) && ownerOf(D)?.id === uid && D.store.state.agents[local] && isListed(D.store.state.agents[local]));
  return hits.length === 1 ? { D: hits[0], local, a: hits[0].store.state.agents[local], id: relay.idOf(hits[0], local) } : null;
}
// Whether an agent works in a folder of the machine that starts it. OpenClaw's agents work in their own workspace
// (Devin's and Claude Agent's where they run), so a folder means nothing to them, and the machine's gate refuses one
// it doesn't share, such as the workspace's path on the gateway's machine.
export const takesFolders = (D: Device, local: string) => relay.infoOf(D)?.[`agent:${local}`]?.folders !== false;
export const ownerOf = (D: Device): User | null => relay.ownerOf(D);
// The machines that are `uid`'s, each looked up once: what goes through their threads asks this of each thread's.
export const machinesOf = (uid: string | null | undefined): Set<Device> => new Set([...relay.devices.values()].filter((D) => ownerOf(D)?.id === uid));
export const ownerName = (D: Device) => ownerOf(D)?.username || D.name;
// Whether the person asking is the machine's: they steer its agents, and see everything on it.
export const isOwner = (req: Viewer, D: Device) => !!req.user && !!D && ownerOf(D)?.id === req.user.id;
export const viewerName = (req: Viewer) => req.user?.username || null;
// Every machine's posts, by the page's ids: one that machines share (an OpenClaw agent's thread, reached from two)
// once, from the machine that has it now. `where`: only those it says, asked of each thread as its machine has it before
// anything is looked up for it: nearly all of a person's threads are archived ones, thousands of them.
export function* allPosts(where: ((s: Session, D: Device) => boolean) | null = null): Generator<PostRef> {
  for (const D of relay.devices.values()) for (const s of Object.values(D.store.state.sessions)) if ((!where || where(s, D)) && !relay.shadowed(D, s.id)) yield { D, local: s.id, s, id: relay.idOf(D, s.id), agent: D.store.state.agents[s.agent] || null };
}
export const agentsById = () => {
  const m = new Map<string, Agent>();
  for (const D of relay.devices.values()) for (const a of Object.values(D.store.state.agents)) if (!relay.shadowed(D, a.id)) m.set(relay.idOf(D, a.id), a);
  return m;
};
// What you set on a post or an agent (archived, hidden, who sees it, its avatar), on every machine that has it, so
// it stays when another of them has it (tower's own agentbook-cli, after laptop reached its gateway). `field`:
// "post" or "agent", the op's field for its id there. markAll also keeps it to go to your other machines' pages
// (api/marks.ts); markHere is for what came from one.
export const markHere = (ref, field, op) => {
  for (const t of relay.twins(ref.D, ref.local)) t.D.store.commit({ ...op, [field]: t.local });
};
let marked: ((ref, field: "post" | "agent", op) => void) | null = null;
export const sayMarked = (f: typeof marked) => void (marked = f);
export const markAll = (ref, field, op) => {
  markHere(ref, field, op);
  marked?.(ref, field, op);
};
// A thread by its whole name, "Claude kite" (wholeName in shared/ids.ts); `or` when there's no thread.
// A pipeline's run by the pipeline's.
export const threadNameOf = (p: { s?: { label?: string | null; pipeline?: { name: string } | null } | null; agent?: { name?: string | null } | null } | null | undefined, or = "a thread"): string => p?.s?.pipeline?.name || wholeName(p?.s?.label, p?.agent?.name) || or;
// Who sent a ping, the same way: its thread's whole name (a ping keeps its sender's bird and agent).
export const pingName = (p: { from_label?: string | null; from_agent?: string | null }): string => wholeName(p.from_label, p.from_agent) || "an agent";
export const agentOfPost = (p: PostRef) => (p?.agent ? { D: p.D, local: p.s.agent, a: p.agent, id: relay.idOf(p.D, p.s.agent) } : null);
// The machine a request means (`?machine=`, or a body's `machine`): one of the person's, by name. Without one: their
// first machine that's on (the one they logged in first), else the one seen last, so it doesn't change as they poll.
export function deviceFor(req: Viewer, name?: string | null) {
  const mine = [...relay.devices.values()].filter((D) => isOwner(req, D));
  if (name) return byName(mine, machineName(name));
  return firstMachine(mine);
}
// A machine unlinked and logged in again is a new device under its old name, and the old one stays (with the threads
// it had) though it's gone: by its name, the one that isn't, or the gone one when that's all there is.
export function byName(list: Iterable<Device>, name: string): Device | null {
  const named = [...list].filter((D) => D.name === name);
  return named.find((D) => !accounts.deviceById(D.id)?.revoked) || named[0] || null;
}
export const createdOf = (D: Device) => (D.created ??= accounts.deviceById(D.id)?.created || "");
export const firstMachine = (list) => list.filter((D) => relay.online(D)).sort((a, b) => createdOf(a).localeCompare(createdOf(b)))[0] || [...list].sort((a, b) => (b.seen || 0) - (a.seen || 0))[0] || null;

// Whether a thread of a person's is off their lists while Private terminals is on (withoutKeptOff).
export const keptOff = (uid: string, id: string) => !!state.prefs?.[uid]?.private_terminals && state.private_off?.[id] === uid;
// Whether a thread's latest turn was a step of a pipeline's run.
export const stepTurn = (D: Device | undefined, s: Session | null | undefined): boolean => !!D && !!s && inStep(D.store.state, s);
// The thread a guest is: its post, or, while it starts, the post its launch became.
export function guestPost(g: ThreadGuest): string | null {
  if (g.post) return g.post;
  const r = g.launch && relay.resolve(g.launch);
  const l = r && r.D.store.state.launches[r.local];
  return l?.post ? relay.idOf(r.D, l.post) : null;
}
// The threads that took another over (plugin/shared/fallbacks.ts), each with the one whose work it does, whoever has that
// one now. That's what its start says: one that took a guest over is in the thread the guest is in, and does the guest's.
export function tookOver(): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of Object.values(state.thread_guests || {})) {
    const id = g.over ? guestPost(g) : null;
    if (!id) continue;
    const r = g.launch ? relay.resolve(g.launch) : null;
    const of = r?.D.store.state.launches[r.local]?.over;
    out.set(id, of ? relay.idOf(r.D, of) : g.host);
  }
  return out;
}
// When their person last wrote in either of two threads that do the same work.
const later = (a: Iso | null | undefined, b: Iso | null | undefined): Iso | undefined => ((b || "") > (a || "") ? b : a) || undefined;
// Whether a thread is a run of a routine whose runs stay off the feed (routine-feed.ts), whatever it's doing now. One that
// took another over goes on with that one's runs. `going`, `over`: the threads routines go on in, and those that took
// another over, given by who asks of many.
export function quietThread(D: Device | undefined, s: Session | null | undefined, going = goingOn(state), over = tookOver()): boolean {
  if (!D || !s) return false;
  const id = relay.idOf(D, s.id);
  const host = over.has(id) ? postRef(over.get(id)!) : null;
  const p = host || { D, s, id };
  const is = host ? { ...host.s, wrote: later(s.wrote, host.s.wrote) } : s;
  const on = going.get(p.id);
  return on ? !routinePosts(on.r) && onlyRuns(is, on) : quietRun(is, p.D.store.state, state.routines, state.pipelines);
}
// The routine it's a run of (one of agentbook's; an agent's own job is on the thread already, `cron`), or that goes on in
// it (`routine_in`), and whether its runs post to the feed, for its chip and its button: nothing for any other thread.
export function runOf(p: PostRef | null | undefined, going = goingOn(state)): { routine?: RoutineRef; routine_in?: RoutineRef; runs_post?: boolean } {
  if (!p) return {};
  const routine = p.D.store.state.launches[p.s.launch]?.routine || p.s.run;
  const there = going.get(p.id);
  // A paused one doesn't go on: only while its last run is the last thing there.
  const r = there && (there.r.on || onlyRuns(p.s, there)) ? there.r : null;
  const on = r ? routinePosts(r) : runsPost(p.s, p.D.store.state, state.routines, state.pipelines);
  return { ...(routine ? { routine } : {}), ...(r ? { routine_in: { id: r.id, name: r.name } } : {}), ...(on == null ? {} : { runs_post: on }) };
}
// The routine whose run a thread is on now: the one that started it or goes on in it, until its person writes there.
// `wrote`: when they last did, there or in one that has its work.
export function runNow(p: PostRef | null | undefined, wrote = p?.s.wrote): RoutineRef | null {
  if (!p) return null;
  const on = goingOn(state).get(p.id);
  if (on) return onlyRuns({ wrote }, on) ? { id: on.r.id, name: on.r.name } : null;
  return wrote ? null : p.s.run || (p.s.cron ? { ...p.s.cron, why: "cron" } : null);
}
// Whether the runs of a routine a post is from (`routine`, runNow's) post to the feed: null when it isn't here any more.
export function postsToFeed(routine: RoutineRef, agent: string | null | undefined): boolean | null {
  if (routine.why === "cron") return agentRef(agent || "") ? !agentRef(agent!)!.a.feed_off?.includes(routine.id) : null;
  const r = state.routines[routine.id];
  return routinePosts(r);
}
