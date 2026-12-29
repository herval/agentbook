// Pipelines' runs that a machine had before it starts, for the demo and for tests that look at the page: each as a thread,
// with one under it for each step, in that machine's store and with nothing at work behind them. Any agent can have a
// step, there or not. What's told to the steps and asked at their approvals is in the machine's own record of a run, for
// all but one still at work, which that machine would find nobody working on. Run in a process of its own, with the
// machine's AGENTBOOK_HOME, before the machine starts:
//   node test/harness-runs.ts <folder the projects go in>
import { mock } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { createRunThreads } from "../plugin/cli/pipelines/thread.ts";
import type { Op } from "../plugin/shared/ops.ts";
import type { PipelineFile, PipelineRecord, PipelineStatus } from "../plugin/shared/pipelines.ts";
import type { Mode } from "../plugin/shared/runtimes.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { createStore, FILES_DIR } from "../plugin/shared/store.ts";
import { board, phone } from "./demo-shots.ts";

interface Step {
  id: string;
  name: string;
  agent: string;
  runs: [model: string, effort: string, mode: Mode];
  told: string;
  gates?: { name: string; prompt: string }[];
  to?: { stage: string; when?: string }[];
}
// What a step did: how many minutes it took, what it handed over, and where that went. `answers`: what its person said at
// each of its approvals, after `wait` minutes.
interface Did {
  stage: string;
  mins: number;
  says?: string;
  result?: string;
  files?: string[];
  pics?: [name: string, png: Buffer][];
  answers?: string[];
  wait?: number;
  edge?: number;
  error?: string;
}
interface Ran {
  id: string;
  name: string;
  path: string;
  folder: string;
  branch: string;
  input: string;
  // How many minutes ago it started.
  ago: number;
  steps: Step[];
  did: Did[];
  status: PipelineStatus;
  automation?: string;
}

const AGENTS: Record<string, [name: string, kind: string]> = {
  claude: ["Claude", "claude-code"], codex: ["Codex", "codex"], grok: ["Grok", "grok"], dsh: ["DeepSeek", "dsh"], antigravity: ["Antigravity", "antigravity"], hermes: ["Hermes", "hermes"],
};

const issue: Step[] = [
  { id: "repro", name: "Reproduce", agent: "claude", runs: ["opus", "high", "auto"], told: "Read the report and find the code behind the problem. Write one test that fails because of the problem, and change nothing else.\n\nName the cause in one sentence: the file, the function, and why.", to: [{ stage: "fix", when: "Reproduced" }, { stage: "reply", when: "Can't reproduce" }] },
  { id: "reply", name: "Reply", agent: "claude", runs: ["haiku", "low", "plan"], told: "Write a reply to the person who reported the problem. Ask for the one detail that's missing.", to: [{ stage: "end" }] },
  { id: "fix", name: "Fix", agent: "codex", runs: ["", "xhigh", "auto"], told: "Make the failing test pass with the smallest change that fixes the cause. Then look for every other caller with the same problem.\n\nKeep public names and types as they are.", to: [{ stage: "check" }] },
  { id: "check", name: "Check", agent: "grok", runs: ["", "high", "ask"], told: "Try to prove the fix wrong. Run every test, then try what the tests leave out: other time zones, an empty shop, the last minute of a day.\n\nTake a picture of every screen the change touches, before and after.", gates: [{ name: "approval", prompt: "Open the pull request?" }], to: [{ stage: "pr", when: "All good" }, { stage: "fix", when: "Something's wrong" }] },
  { id: "pr", name: "Pull request", agent: "dsh", runs: ["", "low", "full"], told: "Commit on a new branch and open a pull request. Say what was wrong, what changed and how to try the change, in under 120 words.", to: [{ stage: "end" }] },
];
const news: Step[] = [
  { id: "topics", name: "Topics", agent: "grok", runs: ["", "low", "ask"], told: "Find three topics for this week's issue.", gates: [{ name: "approval", prompt: "Which topic?" }], to: [{ stage: "draft" }] },
  { id: "draft", name: "Draft", agent: "claude", runs: ["opus", "max", "plan"], told: "Write the issue in 600 words.", to: [{ stage: "facts" }] },
  { id: "facts", name: "Fact check", agent: "codex", runs: ["", "high", "auto"], told: "Check every fact against the interview, and fix the draft.", to: [{ stage: "pics" }] },
  { id: "pics", name: "Pictures", agent: "antigravity", runs: ["", "medium", "auto"], told: "Make three pictures for the top of the issue, 1600 × 900.", gates: [{ name: "approval", prompt: "Use these pictures?" }], to: [{ stage: "layout" }] },
  { id: "layout", name: "Layout", agent: "claude", runs: ["sonnet", "medium", "auto"], told: "Lay the issue out as an email.", to: [{ stage: "lang" }] },
  { id: "lang", name: "Translate", agent: "dsh", runs: ["", "high", "auto"], told: "Translate the issue into Portuguese and German.", to: [{ stage: "test" }] },
  { id: "test", name: "Test email", agent: "hermes", runs: ["", "", "auto"], told: "Send the issue to the test list, and check every link.", gates: [{ name: "approval", prompt: "Send to 4,210 readers?" }], to: [{ stage: "send" }] },
  { id: "send", name: "Send", agent: "hermes", runs: ["", "", "auto"], told: "Send the issue to every reader.", to: [{ stage: "post" }] },
  { id: "post", name: "Post", agent: "grok", runs: ["", "", "auto"], told: "Post the issue's first line, with a link.", to: [{ stage: "end" }] },
];
const tinyshop = { name: "Issue to PR", path: ".agents/pipelines/issue-to-pr/factory.yaml", folder: "tinyshop", steps: issue };
export const RUNS: Ran[] = [
  {
    ...tinyshop, id: "run-invoice", branch: "invoice-vat", ago: 1500, status: "succeeded", input: "Invoices show the VAT twice on refunds.",
    did: [
      { stage: "repro", mins: 4, result: "Reproduced: `invoiceLines()` adds the VAT line again for each refund.", edge: 0 },
      { stage: "fix", mins: 7, result: "One VAT line for each rate, refunds included.", files: ["invoice.test.ts"], edge: 0 },
      { stage: "check", mins: 5, result: "All 208 tests pass, and a refund in Berlin adds up.", answers: ["Good."], wait: 12, edge: 0 },
      { stage: "pr", mins: 1, result: "Opened #476." },
    ],
  },
  {
    ...tinyshop, id: "run-search", branch: "search-accents", ago: 190, status: "failed", input: "Search finds nothing when a product has an accent in the name.",
    did: [
      { stage: "repro", mins: 3, result: "Reproduced: “cafe” doesn't find “Café”.", edge: 0 },
      { stage: "fix", mins: 6, result: "Search ignores accents, in names and in what's typed.", edge: 0 },
      { stage: "check", mins: 2, error: "Grok is out of usage until 21:00." },
    ],
  },
  {
    ...tinyshop, id: "run-orders", branch: "orders-day", ago: 38, status: "running", input: "Orders page shows yesterday's total after midnight\nThree shops in Berlin and Athens still see yesterday's total after midnight.",
    did: [
      { stage: "repro", mins: 6, says: "The total comes from `dayOf()` in `src/orders/day.ts`. Checking which midnight that uses.", result: "Reproduced with a shop in Athens: the total stays on yesterday's until 02:00. `dayOf()` cuts the day at midnight in UTC, not in the shop's time zone.", files: ["orders-day.test.ts"], edge: 0 },
      { stage: "fix", mins: 9, says: "The function has no idea which shop is asking. Passing the time zone in from the page.", result: "`dayOf()` now takes the shop's time zone, and the Orders page passes the shop's. The new test passes.", edge: 0 },
      { stage: "check", mins: 4, says: "All 212 tests pass. Trying what the tests leave out.", result: "The weekly report calls `dayOf()` too, with no time zone, so Monday's total lands on Sunday.", answers: ["Fix the report too."], wait: 11, edge: 1 },
      { stage: "fix", mins: 0, says: "Looking for every other caller of `dayOf()`." },
    ],
  },
  {
    id: "run-issue31", name: "Weekly newsletter", path: ".agents/pipelines/newsletter/factory.yaml", folder: "newsletter", branch: "main", steps: news, ago: 64, status: "waiting", input: "Issue 31: the bakery with one oven", automation: "thursday",
    did: [
      { stage: "topics", mins: 3, result: "Three topics: a ferry that sells out in winter, a bakery with one oven, and a map drawn by readers.", answers: ["The bakery."], wait: 17, edge: 0 },
      { stage: "draft", mins: 11, result: "640 words, 3 minutes to read. Opens on the oven at 4 in the morning.", files: ["issue-31.md"], edge: 0 },
      { stage: "facts", mins: 5, result: "Checked 14 facts against the interview. One was wrong: the oven is from 1974, not 1947. Fixed in the draft.", edge: 0 },
      { stage: "pics", mins: 7, result: "Three pictures, 1600 × 900.", pics: [["oven.png", board({ accent: "#d98a43" })], ["loaves.png", board({ accent: "#c57a34", layout: "grid" })], ["street.png", phone({ accent: "#22386b" })]] },
    ],
  },
];

export function makeRuns(dev: string, runs = RUNS) {
  const now = Date.now();
  mock.timers.enable({ apis: ["Date"], now });
  const store = createStore();
  const { state } = store;
  const commit = (op: Op) => store.commit(op);
  const at = (ms: number) => mock.timers.setTime(ms);
  const file = (post: string, name: string, body: Buffer | string) => {
    const fid = `${post}-${name}`;
    fs.mkdirSync(FILES_DIR, { recursive: true });
    fs.writeFileSync(path.join(FILES_DIR, fid), body);
    commit({ t: "file.add", fid, post, from: "agent", name, size: body.length, stored: fid } as Op);
    return { id: fid, name };
  };
  let birds = 0;
  let branch = "";
  const label = () => ["wren", "heron", "linnet", "finch", "robin", "swift", "avocet", "dunnock", "pipit", "siskin", "plover", "kestrel", "stork", "puffin", "grebe", "lapwing", "magpie", "nuthatch", "crake", "teal"][birds++ % 20];
  const threads = createRunThreads({
    state, commit, label, where: (root) => ({ repo: `github.com/oscar/${path.basename(root)}`, branch }),
    copy(id, post) {
      const f = state.files.find((x) => x.id === id);
      const fid = `${id}-shown`;
      if (!state.files.some((x) => x.id === fid)) {
        fs.copyFileSync(path.join(FILES_DIR, f.stored), path.join(FILES_DIR, fid));
        commit({ t: "file.add", fid, post, from: "agent", name: f.name, size: f.size, stored: fid } as Op);
      }
      return fid;
    },
  });
  for (const run of runs) {
    branch = run.branch;
    let time = now - run.ago * 60e3;
    at(time);
    const root = path.join(dev, run.folder);
    fs.mkdirSync(root, { recursive: true });
    const stage = (id: string) => run.steps.find((s) => s.id === id);
    const r = {
      id: run.id, thread: run.id, name: run.name, path: run.path, revision: "0".repeat(40), root, workspace: "", agent: "", input: run.input, status: "running", stage: run.steps[0].id,
      started: new Date(time).toISOString(), updated: "", version: 0, lid: "", turnRequested: "", visits: [], agents: Object.fromEntries(run.steps.map((s) => [s.id, s.agent])),
      ...(run.automation ? { automation: run.automation } : {}),
      definition: { graph: { worker: "lead", start: [{ stage: run.steps[0].id }], stages: run.steps.map((s) => ({ id: s.id, name: s.name, worker: s.id, gates: (s.gates || []).map((g) => ({ ...g, outputs: "Your OK" })), to: s.to || [{ stage: "end" }] })) }, team: run.steps.map(({ id, agent, told, runs: [model, effort, mode] }) => ({ id, harness: AGENTS[agent][1], model, effort, mode, instructions: told, secrets: [] })) },
    } as unknown as PipelineRecord;
    const iso = () => new Date(Date.now()).toISOString();
    const show = () => {
      r.version++;
      r.updated = iso();
      threads.show(r);
    };
    run.did.forEach((d, i) => {
      const s = stage(d.stage);
      const last = i === run.did.length - 1;
      const post = `${run.id}-${s.id}`;
      const [name, kind] = AGENTS[s.agent];
      r.stage = s.id;
      r.agent = s.agent;
      const files: PipelineFile[] = [];
      const visit = { stage: s.id, agent: s.agent, post, started: iso(), decisions: [] } as PipelineRecord["visits"][number];
      r.visits.push(visit);
      show();
      const words = [`Run ${run.name} · ${s.name}`, run.input].join("\n\n");
      if (!state.sessions[post]) {
        const lid = `${post}-l`;
        commit({ t: "launch.add", lid, agent: s.agent, root, prompt: words, started_from: run.id, visibility: "private" } as Op);
        commit({ t: "session.hello", proc: `${kind}:${post}`, session_id: post, launch: lid, channel: true, agent: s.agent, agent_name: name, kind, label: label(), cwd: root, root, repo: `github.com/oscar/${run.folder}`, branch: run.branch } as Op);
        commit({ t: "session.post", post, title: `${run.name} · ${s.name}` } as Op);
      }
      const say = (n: string, from: "human" | "agent", text: string) => commit({ t: "message.add", post, mid: `${post}-${i}-${n}`, ext: `${post}-${i}-${n}`, from, via: "dash", text } as Op);
      say("in", "human", words);
      commit({ t: "session.status", post, state: "working", turn: "start" } as Op);
      if (d.says) {
        at((time += 5000));
        say("say", "agent", d.says);
      }
      if (last && run.status === "running") return show();
      at((time += d.mins * 60e3));
      for (const f of d.files || []) files.push(file(post, f, `${f}\n`));
      for (const [f, png] of d.pics || []) files.push(file(post, f, png));
      if (d.result) say("out", "agent", d.result);
      commit({ t: "session.status", post, state: "idle", turn: "end", ...(d.error ? { failed: "rate_limit", text: d.error } : {}) } as Op);
      if (d.error) {
        Object.assign(visit, { error: d.error, finished: iso() });
        Object.assign(r, { status: "failed", error: d.error });
        return show();
      }
      Object.assign(visit, { result: d.result, reported: iso(), ...(files.length ? { files } : {}) });
      const answers = d.answers || [];
      if (s.gates?.length) {
        r.status = "waiting";
        show();
        if (!answers.length) return;
        at((time += (d.wait || 0) * 60e3));
        visit.decisions = answers.map((answer, n) => ({ gate: s.gates[n].name, answer, by: "oscar", at: iso() }));
        r.status = "running";
      }
      Object.assign(visit, { finished: iso(), edge: d.edge ?? 0 });
      if (last) r.status = run.status;
      if (last || (s.to?.[visit.edge]?.stage || "end") === "end") show();
    });
    at(now);
    if (r.status === "running") continue;
    const version = r.version;
    for (r.version = 1; r.version <= version; r.version++) store.storage.use(PipelineHistory).save(r);
  }
  mock.timers.reset();
  store.close();
}

if (process.argv[1] === import.meta.filename) makeRuns(process.argv[2]);
