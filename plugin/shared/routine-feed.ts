// Whether a routine's runs post to the feed, which its person picks per routine, whichever agent runs it: on the
// routine's page, or on any of its runs (Watch routine, Unwatch routine). Off, a run is a
// thread as before (on its routine's page, its agent's and in search), but has no card on the feed, isn't counted
// there, and a long one ending isn't news on the bell. It shows all the same while it needs its person, and from when
// they write in it: it's a conversation then. Its subthreads (what it started, who was asked in) go with it, and any of
// them that needs its person or that they wrote in shows it (server/api/views.ts's quietIn).
//
// Where it's kept, "off" only (a routine nobody set posts):
// - one of agentbook's routines: on the routine (`feed: false`), which goes to its person's other pages as it changes.
// - a job of an agent's own scheduler (Hermes's and OpenClaw's cron jobs): on the agent (`feed_off`, the jobs' ids),
//   which goes to the other pages as a mark (marks.ts, `feed:<job>`).
//
// A thread is a routine's run when the routine started it: by its launch (agentbook's), or by the job whose prompt
// opened it (`cron` on the thread). Not one a routine only writes to, a job of OpenClaw's in a thread you had going.

import { runtimeInfo } from "./runtimes.ts";
import type { Agent, Launch, Message, RoutineRef, Session, State } from "./types.ts";

// The jobs of an agent's own scheduler whose runs are threads here, one each (or the job's own): it's told a prompt,
// in a session of the job's. A script's run has no thread, and one told to a session it didn't make goes on in that.
export const jobStartsThreads = (kind: string | null | undefined, job: { kind?: string | null; target?: string } | null | undefined): boolean =>
  !!job && !!runtimeInfo(kind)?.caps.jobThreads && job.kind === "agentTurn" && (job.target || "isolated") === "isolated";

// The job that opened a thread, from its first message; none for one agentbook started, or that its person had going.
export const openedBy = (s: Pick<Session, "launch" | "prompt" | "wrote" | "cron">, routine: RoutineRef | null | undefined): Session["cron"] | null =>
  routine?.why === "cron" && !s.cron && !s.launch && !s.prompt && !s.wrote ? { id: routine.id, name: routine.name } : null;

// What threads from before are missing: the job that opened each (`cron`), and a run's own prompt no longer taken for
// its person writing in it (`wrote`). Once, as a store loads, when every message is in memory.
export function markRuns(state: Pick<State, "sessions" | "messages" | "launches">): void {
  const met = new Set<string>();
  for (const m of state.messages as Message[]) {
    if (met.has(m.post)) continue;
    met.add(m.post);
    const s = state.sessions[m.post];
    if (!s) continue;
    if (m.routine?.why === "cron" && !s.launch && !s.cron) s.cron = { id: m.routine.id, name: m.routine.name };
    if (s.wrote && s.wrote === m.at && opensRun(state.launches[s.launch], m.text)) delete s.wrote;
  }
}

// Whether a launch is a run of a routine that starts a thread each time (not one that woke the thread it goes on in).
export const isRun = (l: Launch | null | undefined): l is Launch & { routine: RoutineRef } => !!l?.routine && !l.resume;
// Whether a message is the prompt a run started with, not its person's words.
export const opensRun = (l: Launch | null | undefined, text: string | null | undefined): boolean => isRun(l) && !!text?.startsWith(l.prompt.trim());

// Whether the routine a thread is a run of posts to the feed; null for a thread that's no run, or whose routine is gone.
// `routines`: agentbook's.
type Has = Pick<State, "launches"> & { agents: Record<string, Pick<Agent, "feed_off">> };
export function runsPost(s: Session | null | undefined, { launches, agents }: Has, routines: State["routines"]): boolean | null {
  if (!s) return null;
  const l = s.launch ? launches[s.launch] : null;
  if (isRun(l)) return routines[l.routine.id] ? routines[l.routine.id].feed !== false : null;
  return s.cron ? !agents[s.agent]?.feed_off?.includes(s.cron.id) : null;
}
// Whether a thread is a run its person keeps off their feed and hasn't written in.
export const quietRun = (s: Session | null | undefined, has: Has, routines: State["routines"]): boolean => !!s && !s.wrote && runsPost(s, has, routines) === false;
