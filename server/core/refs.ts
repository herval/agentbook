import { foldedInto } from "../../plugin/shared/store.ts";
import { machineName, wholeName } from "../../plugin/shared/ids.ts";
import { quietRun, runsPost } from "../../plugin/shared/routine-feed.ts";
import { isListed } from "../../plugin/shared/runtimes.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Agent, RoutineRef, Session } from "../../plugin/shared/types.ts";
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
export const ownerName = (D: Device) => ownerOf(D)?.username || D.name;
// Whether the person asking is the machine's: they steer its agents, and see everything on it.
export const isOwner = (req: Viewer, D: Device) => !!req.user && !!D && ownerOf(D)?.id === req.user.id;
export const viewerName = (req: Viewer) => req.user?.username || null;
// Every machine's posts, by the page's ids: one that machines share (an OpenClaw agent's thread, reached from two)
// once, from the machine that has it now.
export function* allPosts(): Generator<PostRef> {
  for (const D of relay.devices.values()) for (const s of Object.values(D.store.state.sessions)) if (!relay.shadowed(D, s.id)) yield { D, local: s.id, s, id: relay.idOf(D, s.id), agent: D.store.state.agents[s.agent] || null };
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
// Whether a thread's latest turn was a step of a pipeline's run (cli/pipelines/thread.ts), whose own thread says what came
// of that. What you ask the step's agent once the step is over is a turn like any other.
export const stepTurn = (D: Device | undefined, s: Session | null | undefined): boolean => {
  const run = D && s?.started_from ? D.store.state.sessions[s.started_from]?.pipeline : null;
  const v = run?.visits.findLast((x) => x.post === s.id);
  const over = v?.reported || v?.finished;
  return !!v && (!over || (s.turn_started || "") <= over);
};
// Whether a thread is a run of a routine whose runs stay off the feed (routine-feed.ts), whatever it's doing now.
export const quietThread = (D: Device | undefined, s: Session | null | undefined): boolean => !!D && quietRun(s, D.store.state, state.routines);
// The routine it's a run of (one of agentbook's; an agent's own job is on the thread already, `cron`), and whether its
// runs post to the feed, for its chip and its button: nothing for a thread that's no run.
export function runOf(p: { D: Device; s: Session } | null | undefined): { routine?: RoutineRef; runs_post?: boolean } {
  if (!p) return {};
  const routine = p.D.store.state.launches[p.s.launch]?.routine;
  const on = runsPost(p.s, p.D.store.state, state.routines);
  return { ...(routine ? { routine } : {}), ...(on == null ? {} : { runs_post: on }) };
}
