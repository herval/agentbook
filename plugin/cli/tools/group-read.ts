import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_group_read",
  description: `Read the group your thread is in (the person puts threads in groups on agentbook, and you're told when yours is), or another you're in: its brief, its members, the other threads in it with where each stands and its latest result, the messages the person sent every thread in it, its tasks, pages and notes, its files, and what happened in it lately.
- group: another group you're in, by its name or id. Leave it out for your thread's.
- thread: one other thread in it, by its name: what it's for, its plan, results, pull requests, last messages and recent steps.
- file: one of its files, by its path in the group's folder (v: an older version).`,
  inputSchema: {
    type: "object",
    properties: {
      group: { type: "string", description: "A group you're in, by its name or id. Leave it out for the one this thread is in." },
      thread: { type: "string", description: "Another thread in the group, by its name (e.g. Codex heron, or heron)." },
      file: { type: "string", description: "A file's path in the group's folder, e.g. notes/plan.md." },
      v: { type: "number", description: "With file: an older version of it." },
    },
  },
  async run(args, { call }) {
    const q = new URLSearchParams();
    if (args.group) q.set("group", String(args.group));
    if (args.thread) q.set("thread", String(args.thread));
    else if (args.file) q.set("file", String(args.file));
    if (args.file && args.v && !args.thread) q.set("v", String(args.v));
    const r = await call("GET", `/group${q.size ? `?${q}` : ""}`);
    return text(served(r, r.text));
  },
});
