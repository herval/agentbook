// agentbook's own runtime, for pipelines' runs: each run is a thread with no process or app behind it. The runs
// themselves are cli/pipelines/'s to go through, and their threads to write (cli/pipelines/thread.ts). What a person does
// on one as on any thread comes to them from here: an answer to what it asks, Stop, and archiving it.
import { RUNTIMES } from "../../../shared/runtimes.ts";
import type { Live } from "../kit/steps.ts";
import type { Runtime, RuntimeContext } from "../runtime.ts";

export interface Runs {
  // The answer to an approval, and who gave it.
  answered(post: string, question: string): Promise<void>;
  stopped(post: string): Promise<void>;
  // What its step at work is doing.
  live(post: string): Live | null;
}

export function createPipelineRuntime(runs: Runs): Runtime {
  let ctx: RuntimeContext | null = null;
  const log = (what: string, id: string) => (e: Error) => ctx?.log(`pipelines: ${what} ${id}: ${e.message}`);
  return {
    id: "pipeline",
    info: RUNTIMES.pipeline,
    echoes: "self",
    owns: (id) => ctx?.state.agents[id]?.kind === "pipeline",
    connect: (c) => void (ctx = c),
    health: () => ({ enabled: true }),
    start: () => Promise.reject(new Error("A run starts from its pipeline.")),
    // What its person writes goes to the step at work before it gets here (post.deliver).
    send: () => Promise.reject(new Error("No step is at work.")),
    // Every answer is the run's to take: none goes on as words.
    answer(id, e) {
      if ("question_id" in e) void runs.answered(id, String(e.question_id)).catch(log("couldn't take an answer on", id));
      return true;
    },
    interrupt: (id) => runs.stopped(id),
    async sleep(s) {
      await runs.stopped(s.id).catch(log("couldn't stop", s.id));
      return true;
    },
    read: async () => null,
    live: (s) => runs.live(s.id),
    summary: () => null,
    working: (id) => !!ctx?.state.sessions[id]?.busy,
    blocked: (s) => (s.pipeline?.status === "running" ? null : "No step is at work."),
    resumeCommand: () => null,
  };
}
