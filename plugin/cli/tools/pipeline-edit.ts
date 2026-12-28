import { err, text, tool } from "./tool.ts";

export default tool({
  name: "ab_pipeline_edit",
  description: "Only in a thread that Agentbook's pipeline editor started. Hand over the changed workflow, once. The thread's instructions say how.",
  inputSchema: {
    type: "object",
    properties: {
      ask: { type: "string", description: "The request's ID." },
      workflow: { type: "object", description: "What's different in the workflow." },
    },
    required: ["ask", "workflow"],
  },
  // The thread is in Plan mode, as a step's is (pipeline-step.ts). What it hands over is only shown to its person.
  annotations: { readOnlyHint: true },
  async run(args, { call, who }) {
    if (who.sub) return err("Only the thread's own agent can hand over the workflow.");
    const r = await call("POST", "/pipeline-edit", args);
    return text(r.instruction);
  },
});
