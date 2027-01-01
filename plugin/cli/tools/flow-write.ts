import { err, tool, text, served, without } from "./tool.ts";

export default tool({
  name: "ab_flow_write",
  description: "Propose a complete flow for owner review. Read with ab_flow_read before changes and keep all unrelated steps, routes, workers and grants. The owner approves on the flow page. Never starts a run, changes the live version, or executes the draft. Use ab_routine_write for simple schedules.",
  inputSchema: { type: "object", properties: {
    flow: { type: "string", description: "For a change, the flow id from ab_flow_read." },
    base: { type: "object", description: "For a change, the complete base from ab_flow_read." },
    draft: { type: "object", description: 'Full {name,start,steps}. Each step has id, name, harness, to:[{stage:"next-id"}] (or "end"). For agents include prompt and optionally agent, model, effort and mode. For JavaScript use harness:"code", script:{code,reach:{tools:[],commands:[]}}. For an approval use harness:"approval", approval:true, prompt. Set worktree:true only for agents or code in a Git checkout.' },
    schedule: { type: "string", description: 'New flows only. "manual" by default, e.g. "30m" or a five-field cron.' },
    summary: { type: "string", description: "What should change and why." },
    test: { type: "boolean", description: "Validate only. Writes nothing." },
  }, required: ["draft"] },
  async run(args, { call, who }) {
    if (who.sub) return err("Only the thread’s own agent can propose a flow.");
    if (!args.draft || (args.flow && !args.base)) return err("Send the complete draft and, for a change, the base from ab_flow_read.");
    const reply = await call("POST", "/flows", args);
    return text(served(reply, JSON.stringify(without(reply), null, 1)));
  },
});
