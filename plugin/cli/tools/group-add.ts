import { tool, text, served } from "./tool.ts";

export default tool({
  name: "ab_group_add",
  description: `Put a thread in a group you're in on agentbook, as the person would on its page: it's told the group's brief, its files and what the other threads in it do, and they hear it joined. One you aren't in is the person's to put you in: they name it to you (@group:id), start you there, or add you on its page. This thread, or another thread of the person's you can reach (ab_search finds them), by its name or id. A thread is in one group at most, so one already in another stays there unless you say move.`,
  inputSchema: {
    type: "object",
    properties: {
      group: { type: "string", description: "The group, by its name or id. Leave it out for the group this thread is in. A name that isn't one gets you the list of those you're in." },
      thread: { type: "string", description: "The thread to put in it, by its name (e.g. Codex heron, or heron) or id. Leave it out for this thread." },
      move: { type: "boolean", description: "true: move it out of the group it's in now. Only when the person asked for that." },
    },
  },
  async run(args, { call }) {
    const r = await call("POST", "/group/threads", { group: args.group, thread: args.thread, move: args.move === true });
    return text(served(r, r.text));
  },
});
