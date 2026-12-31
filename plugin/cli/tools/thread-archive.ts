import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_thread_archive",
  description: `Archive a thread on agentbook, as the person's Archive does: it leaves their feed, what it still asks them is closed, and a background session goes to sleep. Only this thread, or a thread you started (one an agent started from this thread, not a side thread the person made); any thread of your person's here if this one is on Admin (ab_threads), and any it leads if they gave it a goal (your context says which). Unless it's on Admin or leads by a goal, only when the person asks you to ("archive this once it's merged", "archive the threads you started"). Archiving this thread, finish your turn as usual: its session sleeps once the turn ends. Anything the person writes in it brings it back.`,
  inputSchema: {
    type: "object",
    properties: {
      thread: { type: "string", description: "A thread you started, or any on this machine from a thread on Admin, by its name or id. Leave it out to archive this thread." },
    },
  },
  async run(args, { call }) {
    const r = await call("POST", "/archive", { thread: args.thread });
    return text(served(r, r.text));
  },
});
