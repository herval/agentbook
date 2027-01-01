import { PIPELINE_FILES } from "../../shared/pipelines.ts";
import { FIELDS_MAX, OPTIONS_MAX } from "../../shared/forms.ts";
import { localDisk, pathOn } from "./disk.ts";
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
      fields: {
        type: "array", minItems: 1, maxItems: FIELDS_MAX,
        description: "When the next approval asks the person to pick from your proposals, give the actual options here. Never preselect, ask for confirmation or put routes here. Omit for a yes/no approval.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", maxLength: 80 },
            kind: { type: "string", enum: ["choice", "several"] },
            options: { type: "array", minItems: 2, maxItems: OPTIONS_MAX, items: { type: "string" }, description: "Distinct labels up to 80 characters, optionally 'Label|short detail'." },
            optional: { type: "boolean" },
          },
          required: ["label", "kind", "options"],
        },
      },
      output: { anyOf: [
        { type: "object" }, { type: "boolean" }, { type: "number" }, { type: "string" },
        { type: "array", items: { anyOf: [{ type: "object" }, { type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }] } },
        { type: "null" },
      ], description: "Optional typed JSON output up to 8 KiB. Only include the value the flow requests." },
      files: { type: "array", items: { type: "string" }, maxItems: PIPELINE_FILES, description: "Paths of files the person should see with the result, above all where they approve it: a picture, a video, a PDF. They show beside the result and on your thread, so don't send them with ab_file too." },
      edge: { type: "integer", description: "Only on a numbered choice, the first matching route, starting at 1." },
      reason: { type: "string", maxLength: 600, description: "Why that condition holds." },
    },
    required: ["run", "stage", "version", "status", "result"],
  },
  // A step that only reads runs in Plan mode, where Claude Code turns away a tool without this. It changes nothing the
  // agent works on: only Agentbook's record of the run its own thread was started for.
  annotations: { readOnlyHint: true },
  async run({ files, ...args }, { call, who, disk, where }) {
    if (who.sub) return err("Only the assigned thread can report a pipeline step.");
    if (files?.length && disk !== localDisk) return err("Files go with a step only from the machine that runs the pipeline.");
    const paths = (files || []).map((p: string) => pathOn(disk, where, p));
    const r = await call("POST", "/pipeline-step", { ...args, ...(paths.length ? { files: paths } : {}) }, { timeout: paths.length ? 600000 : undefined });
    return text(r.instruction);
  },
});
