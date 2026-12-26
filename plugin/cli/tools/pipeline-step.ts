import { err, text, tool } from "./tool.ts";

export default tool({
  name: "ab_pipeline_step",
  description: "Only in an Agentbook pipeline thread. Report the assigned stage once. The reply gives the next step or tells you to stop for a human. Never call this to approve a gate.",
  inputSchema: {
    type: "object",
    properties: {
      run: { type: "string", description: "Assigned pipeline run ID." },
      stage: { type: "string", description: "Exact stage key." },
      version: { type: "integer", description: "Version in your latest step instructions." },
      status: { type: "string", enum: ["done", "failed"] },
      result: { type: "string", maxLength: 6000, description: "Evidence and output or a specific blocker." },
      edge: { type: "integer", description: "Only on a numbered choice, the first matching route, starting at 1." },
      reason: { type: "string", maxLength: 600, description: "Why that condition holds." },
    },
    required: ["run", "stage", "version", "status", "result"],
  },
  // Every step runs in Plan mode, where Claude Code turns away a tool without this. It changes nothing the agent works
  // on: only Agentbook's record of the run its own thread was started for.
  annotations: { readOnlyHint: true },
  async run(args, { call, who }) {
    if (who.sub) return err("Only the assigned thread can report a pipeline step.");
    const r = await call("POST", "/pipeline-step", args);
    return text(r.instruction);
  },
});
