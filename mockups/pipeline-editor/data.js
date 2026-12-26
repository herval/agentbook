// The mock's sample data. "Review a change" is the repo's own .agents/pipelines/review-change, with a second agent and
// a schedule; the rest is made up. A step is as factory.yaml has one (inputs, prompt, outputs, gates, to), plus the
// agent and model its worker names.
const AGENTS = {
  codex: { name: "Codex", models: ["GPT-6.1-Sol", "GPT-6-Luna"] },
  claude: { name: "Claude", models: ["Opus", "Sonnet", "Haiku"] },
};
const stage = (id, name, agent, prompt, more = {}) => ({ id, name, agent, model: AGENTS[agent].models[0], inputs: "", prompt, outputs: "", gates: [], to: [], ...more });
const gate = (name, prompt, outputs) => ({ name, prompt, outputs });
const line = (stages) => stages.map((s, i) => (s.to.length ? s : { ...s, to: [{ stage: stages[i + 1]?.id || "end", when: "" }] }));
const MANUAL = { how: "manual", time: "09:00", day: "1", every: "120", input: "", on: true };

const REVIEW = {
  name: "Review a change",
  path: ".agents/pipelines/review-change/factory.yaml",
  commit: "82b2b8c6",
  schedule: { ...MANUAL, how: "weekdays", input: "Every commit since the last run." },
  start: "inspect",
  stages: line([
    stage("inspect", "Inspect the diff", "codex", "Read the change and the surrounding code. Identify concrete regressions a user could observe. Separate hypotheses from verified findings. If the requested change is unavailable, report the missing input as a failure.", {
      inputs: "A local Git range, a pasted patch or a description of changes to check. Default to the latest commit.",
      outputs: "The exact range or patch reviewed, affected files and candidate findings.",
      to: [{ stage: "verify", when: "There is a candidate regression to verify." }, { stage: "report", when: "No candidate regression was found." }],
    }),
    stage("verify", "Verify findings", "claude", "Trace a reproducible example through the code. Check existing tests for coverage by reading the relevant files. Identify false positives. Explain which checks still require running code.", {
      inputs: "Candidate regressions from the diff.",
      outputs: "Findings with paths, line numbers, reproduction steps and remaining uncertainty.",
      gates: [gate("Review", "Review the evidence before the final report.", "Confirm the findings to include or describe a correction for the report.")],
    }),
    stage("report", "Write the report", "codex", "Return a short review ordered by severity. Cite the changed lines, explain impact, and incorporate any reviewer corrections. If no issues were verified, state the remaining test gaps.", {
      outputs: "A private review with supporting evidence.",
    }),
  ]),
};
const flow = (name, stages, schedule = {}) => ({ name, path: `.agents/pipelines/${name.toLowerCase().replace(/[^a-z]+/g, "-")}/factory.yaml`, commit: "", schedule: { ...MANUAL, ...schedule }, start: stages[0].id, stages: line(stages) });
const TEMPLATES = [
  { ...flow("New workflow", [stage("first", "First step", "codex", "")]), label: "Blank" },
  { ...REVIEW, commit: "", schedule: MANUAL },
  flow("Second opinion", [
    stage("answer", "Answer the question", "codex", "Answer from the code. Name the files and lines each claim rests on."),
    stage("holes", "Find the holes", "claude", "Look for what the answer gets wrong or leaves out. Check each claim against the code."),
    stage("settle", "Settle the answer", "codex", "Keep what held up, fix what didn't, and say what is still open."),
  ]),
  flow("Plan a feature", [
    stage("read", "Read the code", "codex", "Find the code this feature touches and the patterns already used there."),
    stage("plan", "Write the plan", "claude", "Write a plan with the files to change, the order, and the tests.", { gates: [gate("Plan", "Build from the plan?", "Approve the plan or say what to change.")] }),
    stage("split", "Split the work", "codex", "Turn the plan into tasks that can each be merged alone."),
  ]),
  flow("Weekly digest", [
    stage("collect", "Collect the week", "codex", "List what was merged in the last 7 days, by area, with links."),
    stage("write", "Write the digest", "claude", "Write five lines a person outside the team would understand."),
  ], { how: "weekly", time: "08:00", input: "The last 7 days." }),
  flow("Release notes", [
    stage("list", "List the changes", "codex", "List every change since the last tag that a user would notice."),
    stage("notes", "Write the notes", "claude", "Write the notes: what changed and what to do.", { gates: [gate("Notes", "Are the notes ready?", "Approve the notes or correct them.")] }),
    stage("final", "Finish the notes", "claude", "Work in the corrections and return the final text."),
  ]),
];
const FLOWS = [REVIEW, { ...TEMPLATES[4], commit: "82b2b8c6" }, { ...TEMPLATES[5], commit: "5d1e07aa" }];
// The run shown: started by the schedule, waiting on the approval.
const RUN = {
  id: "sample", status: "waiting", stage: "verify", at: "Today at 09:00", took: "6m 12s",
  visits: [
    { stage: "inspect", edge: 0, decisions: [], result: "Reviewed 3 commits, 82b2b8c6 to 5d1e07aa. One candidate: retry() in src/queue.ts drops a job's delay when the job fails twice.", reason: "One candidate regression needs a reproduction.", took: "2m 40s" },
    { stage: "verify", decisions: [], result: "Confirmed: a job that fails twice runs again at once, because retry() leaves out the delay (src/queue.ts:88). test/queue.test.ts covers one failure, not two.", took: "3m 32s" },
  ],
};
