// Whether a routine's runs post to the feed, which its person picks per routine, whichever agent runs it: on the
// routine's page, or on any of its runs (Watch routine, Unwatch routine). Off, a run is a
// thread as before (on its routine's page, its agent's and in search), but has no card on the feed, isn't counted
// there, and a long one ending isn't news on the bell. It shows all the same while it needs its person, and from when
// they write in it: it's a conversation then. Its subthreads (what it started, who was asked in) go with it, and any of
// them that needs its person or that they wrote in shows it (server/api/views.ts's quietIn). What an agent writes in one,
// the prompt it started the thread with or a ping, isn't its person's writing (`wrote`).
//
// A routine that goes on in a thread (its `thread`) has that one for all its runs: it's a run from when the routine
// writes in it until its person does, so off, it leaves the feed at the next run and is back once they write there.
// What a run posts (ab_feed_post) goes with the runs: the post keeps the routine it's from (`routine`), and off, it shows
// only while it asks something, or once its person picked or wrote under it (server/api/feed-posts.ts).
//
// Where it's kept, "off" only (a routine nobody set posts):
// - one of agentbook's routines: on the routine (`feed: false`), which goes to its person's other pages as it changes.
// - a job of an agent's own scheduler (Hermes's and OpenClaw's cron jobs): on the agent (`feed_off`, the jobs' ids),
//   which goes to the other pages as a mark (marks.ts, `feed:<job>`).
//
// A thread is a routine's run when the routine started it: by its launch (agentbook's; `run` on the thread, which stays
// once something wakes it), or by the job whose prompt opened it (`cron` on the thread). Not one a job of OpenClaw's
// writes to in a thread you had going.

import { runtimeInfo } from "./runtimes.ts";
import type { Agent, Iso, Launch, Message, Routine, RoutineRef, Session, State } from "./types.ts";

// The jobs of an agent's own scheduler whose runs are threads here, one each (or the job's own): it's told a prompt,
// in a session of the job's. A script's run has no thread, and one told to a session it didn't make goes on in that.
export const jobStartsThreads = (kind: string | null | undefined, job: { kind?: string | null; target?: string } | null | undefined): boolean =>
  !!job && !!runtimeInfo(kind)?.caps.jobThreads && job.kind === "agentTurn" && (job.target || "isolated") === "isolated";

// The job that opened a thread, from its first message; none for one agentbook started, or that its person had going.
export const openedBy = (s: Pick<Session, "launch" | "prompt" | "wrote" | "cron">, routine: RoutineRef | null | undefined): Session["cron"] | null =>
  routine?.why === "cron" && !s.cron && !s.launch && !s.prompt && !s.wrote ? { id: routine.id, name: routine.name } : null;

// What threads from before are missing: the routine whose run each is (`run`), or the job that opened it (`cron`), and
// what an agent wrote in it, or a run's own prompt, no longer taken for its person's writing (`wrote`). Once, as a store
// loads, when every message is in memory.
export function markRuns(state: Pick<State, "sessions" | "messages" | "launches">): void {
  // What each thread was started by, which one picked up again since no longer says itself.
  const starts = new Map<string, Launch>();
  for (const l of Object.values(state.launches)) {
    if (l.post && !l.resume) starts.set(l.post, l);
    const s = l.post && isRun(l) ? state.sessions[l.post] : null;
    if (s && !s.run) s.run = { id: l.routine!.id, name: l.routine!.name };
  }
  const met = new Set<string>();
  const opened = new Set<string>();
  const wrote = new Map<string, Iso>();
  const mistaken = new Set<Session>();
  for (const m of state.messages as Message[]) {
    const s = state.sessions[m.post];
    if (!s) continue;
    if (!met.has(m.post) && m.routine?.why === "cron" && !s.launch && !s.cron) s.cron = { id: m.routine.id, name: m.routine.name };
    met.add(m.post);
    if (m.from !== "human" || m.routine || m.hook || m.poll || m.goal) continue;
    if (m.ping && !(s.pinged >= m.at)) s.pinged = m.at;
    const opens = !m.ping && !opened.has(m.post) && startedWith(starts.get(m.post), m.text);
    if (opens) opened.add(m.post);
    if (!m.ping && !opens) wrote.set(m.post, m.at);
    else if (s.wrote === m.at) mistaken.add(s);
  }
  for (const s of mistaken) {
    if (wrote.has(s.id)) s.wrote = wrote.get(s.id);
    else delete s.wrote;
  }
}

// Whether a launch is a run of a routine that starts a thread each time (not one that woke the thread it goes on in).
export const isRun = (l: Launch | null | undefined): l is Launch & { routine: RoutineRef } => !!l?.routine && !l.resume;
// Whether a thread's first message is the prompt it was started with, and not its person's words: a run's, or one an agent
// wrote (a subthread's) or was given (a fallback's, whose person said it in the thread it took over).
export const startedWith = (l: Launch | null | undefined, text: string | null | undefined): boolean => !!l && !l.resume && (!!l.routine || l.own === "") && !!text?.startsWith(l.prompt.trim());

// Whether the routine a thread is a run of posts to the feed; null for a thread that's no run, or whose routine is gone.
// `routines`: agentbook's.
type Has = { agents: Record<string, Pick<Agent, "feed_off">> };
// The reducer omits the default. Code opts in, prompts opt out. The original
// kind keeps its default when another step is added.
export const routinePosts = (r?: Pick<Routine, "kind" | "feed"> | null): boolean | null =>
  r ? r.feed ?? r.kind === "agent" : null;
export function runsPost(s: Session | null | undefined, { agents }: Has, routines: State["routines"], pipelines?: State["pipelines"]): boolean | null {
  if (!s) return null;
  const graph = s.pipeline?.pipeline;
  if (graph?.startsWith("routine:")) {
    const r = routines[graph.slice(8)];
    return routinePosts(r);
  }
  if (graph && pipelines?.[graph]) return pipelines[graph].feed !== false;
  if (s.run) return routinePosts(routines[s.run.id]);
  return s.cron ? !agents[s.agent]?.feed_off?.includes(s.cron.id) : null;
}
// Whether a thread is a run its person keeps off their feed and hasn't written in.
export const quietRun = (s: Session | null | undefined, has: Has, routines: State["routines"], pipelines?: State["pipelines"]): boolean => !!s && !s.wrote && runsPost(s, has, routines, pipelines) === false;

// When a routine that goes on in a thread last wrote there (by `before`): its last run that got to that thread (one that
// was skipped, or couldn't reach it, didn't).
export function wroteIn(r: Routine, runs: State["routine_runs"], before?: Iso): Iso | null {
  const there = (x: { at: Iso; ok: boolean; stopped?: boolean; skipped?: string | null; post?: string | null } | null | undefined) => !!x && (x.ok || !!x.stopped) && !x.skipped && x.post === r.thread && !(before && x.at > before);
  const last = r.last_delivery;
  return (there(r.last) ? r.last!.at : last && last.post === r.thread && (!before || last.at <= before) ? last.at : runs.findLast((x) => x.routine === r.id && there(x))?.at) || null;
}
// The threads routines go on in, by the page's ids, each with the routine that wrote there last (`at`: when).
export function goingOn({ routines, routine_runs: runs }: Pick<State, "routines" | "routine_runs">): Map<string, { r: Routine; at: Iso }> {
  const out = new Map<string, { r: Routine; at: Iso }>();
  for (const r of Object.values(routines)) {
    const at = r.kind === "agent" && r.thread && !r.archived ? wroteIn(r, runs) : null;
    if (at && !(out.get(r.thread!)?.at >= at)) out.set(r.thread!, { r, at });
  }
  return out;
}
// Whether that's all a thread has been since: its person hasn't written there.
export const onlyRuns = (s: Pick<Session, "wrote">, on: { at: Iso } | undefined): boolean => !!on && !(s.wrote > on.at);
