import { DEFAULT_DAYS, HOOKS_MAX, MAX_DAYS, UNTIL } from "../../shared/hooks.ts";
import { PING_MAX_HOPS } from "../../shared/guests.ts";
import { tool, text } from "./tool.ts";

export default tool({
  name: "ab_when",
  brief: "ab_when: wait for something rather than checking for it again and again (a loop, sleep, a routine that looks): a pull request merged or its checks failing, another thread of the person's finishing its turn or needing them, a task done. End your turn: this thread wakes when it happens, or at its deadline.",
  description: `Wait for something to happen instead of polling for it: this thread wakes when it does, with what happened, and costs nothing until then. Name one pull request, or threads, or tasks, that exist now, and what to wait until: a pull request ${UNTIL.pr.join(", ")}; threads ${UNTIL.thread.join(", ")} (idle: its turn ended, which is what waiting for another thread to finish almost always means; done: it said with ab_verdict that its work is done, which agents do only once it's merged); tasks ${UNTIL.task.join(", ")}. It also wakes you if that can't happen any more (a pull request closed instead of merged, a thread archived), and at once if it's so already. It's yours and this thread's only: it fires once, and ends then, at its deadline (${DEFAULT_DAYS} days unless you say, ${MAX_DAYS} at most), or when the thread is archived. Then end your turn. At most ${HOOKS_MAX} at once; each wake counts with peer pings: ${PING_MAX_HOPS} until your person writes in this thread, so two threads waiting on each other stop there. Not for something that stands or doesn't exist yet ("any new pull request", "when a task is created"): that's a watcher your person makes. With nothing named, it lists what this thread waits for; stop ends one.`,
  inputSchema: {
    type: "object",
    properties: {
      pr: { anyOf: [{ type: "string" }, { type: "number" }], description: "A pull request on GitHub your person can see: its URL, owner/name#123, or its number alone (one of this thread's, or in this folder's repo). agentbook reads it from GitHub as your person while it waits." },
      threads: { type: "array", items: { type: "string" }, description: "Threads of your person's: their names ('rook 2', 'Claude rook 2') or ids." },
      tasks: { type: "array", items: { type: "string" }, description: "Tasks on your person's list: their ids, or their words." },
      until: { type: "string", enum: [...new Set([...UNTIL.pr, ...UNTIL.thread, ...UNTIL.task])], description: "What to wait for, for what you named (see above)." },
      all: { type: "boolean", description: "With several threads or tasks: wait for every one, and wake once. Otherwise the first wakes you." },
      by: { type: "string", description: `When to give up and wake anyway: a date ('2026-12-20'), a time, or how long ('3d', '12h'). ${DEFAULT_DAYS} days unless said.` },
      say: { type: "string", description: "A note to yourself, given back when it wakes you: what to do then." },
      stop: { type: "string", description: "Stop waiting: one of this thread's hooks by its id, or 'all'." },
    },
  },
  async run(args, { call }) {
    const r = await call("POST", "/thread/when", args);
    return text(r.text || "Done.");
  },
});
