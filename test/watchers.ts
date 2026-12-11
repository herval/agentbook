#!/usr/bin/env node
// Watchers (design/tasks-from-watchers.md): a routine that watches GitHub or Linear and puts what matches on Tasks, or
// starts an agent on each new match. First the engine on its own (watching.ts), with a stand-in for a connector's
// query: an agent watcher primes on its first check, then runs on what's new; a question goes to a decider, and with
// none the watcher pauses. Then end to end, a real server against the stand-ins for GitHub and Linear: the sentence
// read into a setup, checked against what's yours; Test; a watcher turned on, the tasks it holds, two watchers
// holding one task, and each way a task leaves.
// Run: node test/watchers.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pull } from "./fake-gh-pulls.ts";
import { startGitHub } from "./fake-github.ts";
import { issue, startLinear } from "./fake-linear.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { applyRoutine } from "../plugin/shared/routines.ts";
import { githubAsks, linearFilter, watchPills } from "../plugin/shared/watch.ts";
import { createWatching } from "../server/integrations/watching.ts";
import { readSentence } from "../server/watch-reader.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-watchers-"));
const PORT = testPort(5595, 40);
const TOKEN = "github_pat_oscar_watch_0123456789";
const LINEAR_KEY = "lin_api_watchers_0123456789";
const GH_FILE = path.join(HOME, "gh.json");

let failures = 0;
const check = (cond: unknown, label: string, detail?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && detail !== undefined ? `\n      ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const v = await fn();
    if (v || Date.now() > end) return v;
  }
};

// ---------- the words ----------
check(JSON.stringify(linearFilter("assignee:me state:todo,in-progress team:eng label:bug")) === JSON.stringify({ assignee: "me", states: ["unstarted", "started"], teams: ["ENG"], labels: ["bug"] }), "Linear's words read as its filter: Todo and In progress are its unstarted and started");
let threw = "";
try {
  linearFilter("assignee:me priority:urgent");
} catch (e) {
  threw = e.message;
}
check(/priority/.test(threw), "a word Linear's filter doesn't take is turned down, saying which", threw);
check(githubAsks("is:pr is:open review-requested:@me repo:acme/shop").reviews && githubAsks("is:issue assignee:@me").assigned, "a GitHub search says whether it's your reviews or what's assigned to you");
const pills = watchPills({ source: "github", query: "is:pr is:open repo:acme/shop label:bug archived:false", filter: { files: ["billing/"] }, ask: "looks risky" });
check(JSON.stringify(pills.map((p) => p.text)) === JSON.stringify(["GitHub", "open PRs", "acme/shop", "labeled bug", "change files under billing/", "that looks risky", "checked every 2 minutes"]), "a watch reads back as pills, in plain words", pills.map((p) => p.text));

// ---------- the reader, with no model ----------
const cat = {
  connectors: [{ id: "github", kind: "github", name: "GitHub", usable: true }],
  repos: ["acme/shop", "acme/api"],
  workspaces: [{ id: "w-shop", name: "shop", repo: "github.com/acme/shop", folders: [{ machine: "hub", path: "/dev/shop" }] }],
  agents: [{ id: "claude", name: "Claude", kind: "claude", machine: "hub", machine_id: "hub", online: true }],
  notes: [{ id: "n1", title: "Style guide" }],
  decider: false,
};
const a = await readSentence("Watch for PRs in shop that touch billing, and have Claude review them against our style guide", cat);
check(a.kind === "agent" && a.watch?.query.includes("repo:acme/shop") && a.watch.filter?.files?.[0] === "billing/" && a.agent?.agent === "claude" && /\[\[Style guide\]\]/.test(a.agent.prompt) && !a.blocked, "a sentence reads as a setup: its repo, its files, the agent that's yours and the note it names", a);
check(a.guessed.includes("agent.thread") && a.guessed.includes("watch.most_an_hour"), "what it didn't say is a guess, to show as one");
const b = await readSentence("Watch for PRs in acme/api that look risky, and ping me on Slack", cat);
check(b.unsure.some((u) => u.why === "decider" && /look risky/.test(u.text)) && b.unsure.some((u) => u.why === "connector" && /Slack/.test(u.text)) && b.kind === "tasks" && !b.watch?.ask, "what needs a decider or a connector that isn't there stays yellow, and meanwhile it's skipped and matches go on Tasks", b.unsure);
const c = await readSentence("Watch for PRs in nope-repo", cat);
check(c.unsure.some((u) => u.why === "unknown" && u.field === "watch.repo") && !c.watch?.query.includes("nope"), "a repo the sign-in can't see is yellow, never a pill");
const d = await readSentence("starred emails", cat);
check(!!d.blocked && !d.watch, "with nothing that can watch it, it can't be turned on, and says why");
const m = await readSentence("PRs waiting for my review", cat, async () => ({ when: "PRs in acme/api waiting for my review", then: "put them on Tasks" }));
check(m.reader === "model" && m.watch?.query.includes("repo:acme/api") && m.watch.query.includes("review-requested:@me"), "a model's reading goes through the same checks");

// ---------- the engine, on its own ----------
{
  const st = { routines: {}, routine_code: [], routine_runs: [], tasks: {}, workspaces: {} } as never as Parameters<typeof createWatching>[0]["state"];
  const commit = (op: Json) => {
    if (String(op.t).startsWith("routine.")) applyRoutine(st as never, op as never, new Date().toISOString());
    return op;
  };
  const conn = { id: "github", kind: "github", owner: "u1", name: "GitHub", api_key: "x", states: [], off: false } as never;
  const w = createWatching({ state: st, commit, log: () => {}, workspaceOf: () => null, issueTaskId: (o, k, i) => `${o}-${k}-${i}`, mine: () => [conn] });
  let items = [1, 2].map((n) => ({ id: `I${n}`, key: `acme/shop#${n}`, title: `Item ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: "Open", state_type: "started", state_id: null, team: "acme/shop", updated: null, mine: true }));
  const kind = { query: async (_c, asks) => Object.fromEntries(asks.map((x) => [x.id, { items, total: items.length }])) } as never;
  const ran: string[][] = [];
  w.hooks.run = (_r, _v, found) => void ran.push(found.map((i) => i.key));
  const make = (rid: string, watch: Json) => {
    commit({ t: "routine.write", rid, kind: "agent", owner: "u1", page: null, by: null, name: rid, schedule: { kind: "watch" }, keeps: [], prompt: "Look at it.", agent: "claude", root: "/dev/shop", watch });
    commit({ t: "routine.ok", rid, v: 1, use: true, by: null });
    commit({ t: "routine.on", rid, on: true });
  };
  make("agent-w", { source: "github", query: "is:pr is:open" });
  await w.check(conn, conn, kind, "u1");
  check(!ran.length, "an agent watcher's first check starts nothing: what matches already is what was there");
  items = [...items, { ...items[0], id: "I3", key: "acme/shop#3", title: "Item 3" }];
  await w.check(conn, conn, kind, "u1");
  check(JSON.stringify(ran) === '[["acme/shop#3"]]', "then each new match starts a run, once", ran);
  await w.check(conn, conn, kind, "u1");
  check(ran.length === 1, "and the same match doesn't start another");
  make("also-now", { source: "github", query: "is:pr is:open", also_now: true });
  ran.length = 0;
  await w.check(conn, conn, kind, "u1");
  check(ran.length === 1 && ran[0].length === 3, "one told to run on what matches now starts on all of it at once", ran);
  // A question: each item asked once, its answer kept until it changes.
  make("asks", { source: "github", query: "is:pr is:open", ask: "does it touch billing?", also_now: true });
  let asked = 0;
  w.hooks.decide = async (_u, _q, its) => (asked += its.length, Object.fromEntries(its.map((i) => [i.id, i.id === "I2"])));
  ran.length = 0;
  await w.check(conn, conn, kind, "u1");
  check(JSON.stringify(ran) === '[["acme/shop#2"]]' && asked === 3, "a watcher with a question asks a decider about each, and runs on the yes", { ran, asked });
  await w.check(conn, conn, kind, "u1");
  check(asked === 3, "and doesn't ask again about what didn't change");
  w.hooks.decide = async () => {
    throw Object.assign(new Error("No decider is on."), { paused: true });
  };
  make("no-decider", { source: "github", query: "is:pr is:open", ask: "is it risky?" });
  await w.check(conn, conn, kind, "u1");
  check(/needs a decider/.test(w.statusOf("no-decider").paused || ""), "with no decider on, it pauses, saying so", w.statusOf("no-decider"));
}

// ---------- end to end ----------
const now = new Date().toISOString();
const gh = {
  tokens: { [TOKEN]: { login: "oscar", name: "Oscar", repos: ["acme/shop", "acme/api"] } },
  repos: {
    "acme/shop": {
      pushedAt: now,
      pulls: [
        pull({ repo: "acme/shop", number: 11, title: "Bill the cart", head: "bill", author: "maria", files: [["billing/cart.ts", 4, 1]], labels: ["bug"], requested: ["oscar"] }),
        pull({ repo: "acme/shop", number: 12, title: "Tidy the README", head: "readme", author: "maria", files: [["README.md", 2, 2]] }),
      ],
      issues: [{ id: "I_9", number: 9, title: "Cart total is off", assignees: ["oscar"], updatedAt: now }],
    },
    "acme/api": { pushedAt: now, pulls: [pull({ repo: "acme/api", number: 5, title: "Rate limits", head: "rl", author: "oscar" })] },
  },
};
fs.writeFileSync(GH_FILE, JSON.stringify(gh));
const site = await startGitHub({ ghFile: GH_FILE });
const linear = await startLinear({ key: LINEAR_KEY });
linear.issues.push(issue("ENG", 1, "Fix the login bug", { state: "todo", labels: ["bug"] }), issue("ENG", 2, "Ship the cart", { state: "doing" }), issue("OPS", 1, "Rotate the keys", { state: "todo" }));
const changeGh = (f: (g: typeof gh) => void) => {
  const g = JSON.parse(fs.readFileSync(GH_FILE, "utf8"));
  f(g);
  fs.writeFileSync(GH_FILE, JSON.stringify(g));
};

const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "hub", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_GITHUB_API_URL: site.url, AGENTBOOK_LINEAR_URL: linear.url, AGENTBOOK_CONNECTOR_TICK_MS: "200", AGENTBOOK_CONNECTOR_MIN_EVERY: "1" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR, { recursive: true });
const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "inherit"] });

function req(method: string, p: string, { cookie, body }: { cookie?: string; body?: unknown } = {}) {
  return new Promise<Json>((resolve) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { host: `hub.example:${PORT}`, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
      let text = "";
      res.on("data", (x) => (text += x));
      res.on("end", () => {
        let json: Json = {};
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, text, ...json });
      });
    });
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

try {
  await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => null))?.ok, 8000);
  const setup = await fetch(`http://127.0.0.1:${PORT}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  const cookie = (setup.headers.get("set-cookie") || "").split(";")[0];
  const me = { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: unknown = {}) => req("POST", p, { cookie, body }) };
  const tasks = async () => ((await stateOf(me.get)).tasks || []) as Json[];
  const task = async (key: string) => (await tasks()).find((t) => t.source?.key === key);
  const ws = await me.post("/api/workspaces", { repo: "acme/shop" });
  const conn = await me.post("/api/connectors", { kind: "github", api_key: TOKEN, states: [] });
  check(conn.status === 200, "GitHub is connected, with nothing on Tasks", conn.error);
  const gid = conn.connector?.id;
  const sync = () => me.post(`/api/connectors/${gid}/sync`);

  // ---------- the form's start, and reading ----------
  const start = await me.get("/api/watchers/setup");
  check(start.status === 200 && start.connectors.some((x) => x.kind === "github") && start.repos.includes("acme/shop") && start.repos.includes("acme/api") && start.presets.some((p) => p.id === "gh-reviews") && start.reader === "rules", "the form starts with your connectors, the repos your sign-in sees, presets, and which reader it uses", start);
  const draft = await me.post("/api/watchers/read", { said: "Watch for PRs in shop that touch billing, and put them on my Tasks" });
  check(draft.status === 200 && draft.kind === "tasks" && draft.watch?.query.includes("repo:acme/shop") && draft.watch.filter?.files?.[0] === "billing/", "a sentence is read into a Tasks watcher", draft);
  check((await me.post("/api/watchers/read", { said: "" })).status === 400, "and an empty one is turned down");

  // ---------- Test ----------
  const t = await me.post("/api/watchers/test", { kind: "tasks", watch: draft.watch });
  check(t.ok && t.matches.length === 1 && t.matches[0].key === "acme/shop#11" && /billing\/cart\.ts/.test(t.matches[0].why || ""), "Test runs it once: the PR that changes billing/ matches, saying which file", t);
  check(t.misses.some((x) => x.key === "acme/shop#12" && /billing/.test(x.why)) && /Turning it on puts this one on Tasks/.test(t.on_turn_on), "the one that doesn't, says why; and it says what turning it on does", t);
  check(!(await tasks()).some((x) => x.source), "Test puts nothing on Tasks");
  const bad = await me.post("/api/watchers/test", { kind: "tasks", watch: { source: "github", query: "is:pr is:open repo:acme/secret" } });
  check(bad.ok === false && /can't|cannot|permission|exist/i.test(bad.error || ""), "a repo the sign-in can't see fails the test, saying so", bad);

  // ---------- on ----------
  const made = await me.post("/api/routines", { kind: "tasks", name: "Billing PRs", said: draft.said, guessed: draft.guessed, unsure: draft.unsure, schedule: { kind: "watch" }, watch: draft.watch, tasks: { workspace: "repo", agent: null, close: false } });
  check(made.status === 200 && made.id, "a Tasks watcher is made and on at once: no model, nothing to OK", made.error);
  const rid = made.id;
  await sync();
  const billed = await until(() => task("acme/shop#11"));
  check(billed && !billed.done && JSON.stringify(billed.source.watchers) === JSON.stringify([rid]) && billed.workspace === ws.id, "what it matches goes on Tasks, in its repo's workspace, held by the watcher", billed);
  const row = (await me.get(`/api/routines/${rid}`)) as Json;
  check(row.watching?.on_tasks === 1 && row.watching.count === 1 && row.watching.connector === gid && row.said === draft.said, "its page says how its last check went and what it holds", row.watching);

  // ---------- two watchers, one task ----------
  const bugs = await me.post("/api/routines", { kind: "tasks", name: "Bugs in shop", schedule: { kind: "watch" }, watch: { source: "github", query: "is:pr is:open repo:acme/shop label:bug archived:false" }, tasks: { workspace: "repo", agent: null, close: false } });
  await sync();
  const both = await until(async () => ((await task("acme/shop#11"))?.source.watchers?.length === 2 ? task("acme/shop#11") : null));
  check(both && both.source.watchers.includes(bugs.id) && (await tasks()).filter((x) => x.source?.key === "acme/shop#11").length === 1, "a second watcher that matches it holds the same task: it isn't added twice");
  await me.post(`/api/routines/${rid}/on`, { on: false });
  await sync();
  const still = await task("acme/shop#11");
  check(still && !still.done && JSON.stringify(still.source.watchers) === JSON.stringify([bugs.id]), "one turned off lets go, and the task stays for the other", still?.source);
  await me.post(`/api/routines/${bugs.id}/on`, { on: false });
  await sync();
  const gone = await until(async () => ((await task("acme/shop#11"))?.done ? task("acme/shop#11") : null));
  check(gone?.done && gone.done_by === "sync" && /watcher was turned off/.test(gone.source.gone || ""), "with none holding it, it's ticked, saying its watcher was turned off", gone?.source);
  await me.post(`/api/routines/${rid}/on`, { on: true });
  await sync();
  const back = await until(async () => ((await task("acme/shop#11")) && !(await task("acme/shop#11")).done ? task("acme/shop#11") : null));
  check(!!back, "turned back on, it opens it again");

  // ---------- leaving ----------
  changeGh((g) => {
    const p = g.repos["acme/shop"].pulls.find((x) => x.number === 11);
    p.fileList = { totalCount: 1, nodes: [{ path: "docs/cart.md", additions: 1, deletions: 0, changeType: "MODIFIED" }] };
  });
  await sync();
  const moved = await until(async () => ((await task("acme/shop#11"))?.done ? task("acme/shop#11") : null));
  check(moved?.done && /Doesn't match “Billing PRs” any more/.test(moved.source.gone || ""), "a PR that stops changing billing/ leaves, saying it doesn't match the watcher any more", moved?.source);
  changeGh((g) => {
    const p = g.repos["acme/shop"].pulls.find((x) => x.number === 11);
    p.fileList = { totalCount: 1, nodes: [{ path: "billing/cart.ts", additions: 1, deletions: 0, changeType: "MODIFIED" }] };
  });
  await sync();
  await until(async () => !(await task("acme/shop#11"))?.done);
  changeGh((g) => {
    g.repos["acme/shop"].pulls.find((x) => x.number === 11).state = "MERGED";
  });
  await sync();
  const merged = await until(async () => ((await task("acme/shop#11"))?.done ? task("acme/shop#11") : null));
  check(merged?.done && /Merged on GitHub|on GitHub/.test(merged.source.gone || ""), "merged there, it's ticked here, saying so", merged?.source);
  await me.post(`/api/routines/${rid}/remove`);
  check((await me.get(`/api/routines/${rid}`)).archived, "a watcher is archived as any routine is");

  // ---------- stuck ----------
  const issues = await me.post("/api/routines", { kind: "tasks", name: "My issues", schedule: { kind: "watch" }, watch: { source: "github", query: "is:issue is:open assignee:@me archived:false" }, tasks: { workspace: "repo", agent: null, close: true } });
  await sync();
  check(!!(await until(() => task("acme/shop#9"))), "an issues watcher brings its issues in");
  fs.writeFileSync(`${GH_FILE}.fail`, "");
  await sync();
  const stuck = await me.get(`/api/routines/${issues.id}`);
  check(stuck.watching?.error && !(await task("acme/shop#9")).done, "when GitHub fails, the watcher says so, and what it held stays", stuck.watching);
  fs.rmSync(`${GH_FILE}.fail`);

  // ---------- Linear ----------
  const lin = await me.post("/api/connectors", { kind: "linear", api_key: LINEAR_KEY, teams: "ENG" });
  check(lin.status === 200 && lin.connector.watchers?.some((x) => x.id === "watch-linear-assigned"), "a new Linear connector comes with its usual watcher, issues assigned to you", lin.connector?.watchers);
  const linBugs = await me.post("/api/routines", { kind: "tasks", name: "Linear bugs", schedule: { kind: "watch" }, watch: { source: "linear", query: "assignee:me state:unstarted,started label:bug" }, tasks: { workspace: null, agent: null, close: false } });
  check(linBugs.status === 200, "a Linear watcher with a label", linBugs.error);
  await me.post(`/api/connectors/${lin.connector.id}/sync`);
  const eng1 = await until(async () => ((await task("ENG-1"))?.source.watchers?.length === 2 ? task("ENG-1") : null));
  check(eng1 && eng1.source.watchers.includes(linBugs.id) && !(await task("ENG-2"))?.source.watchers?.includes(linBugs.id) && !(await task("OPS-1")), "Linear's watchers are asked in one request: ENG-1 is held by both, ENG-2 only by the usual one, and OPS isn't in its team", eng1?.source);
  check(linear.calls.some((x) => x.op === "AgentbookWatch"), "as one AgentbookWatch question");
  const badLin = await me.post("/api/routines", { kind: "tasks", name: "Nope", schedule: { kind: "watch" }, watch: { source: "linear", query: "assignee:me priority:urgent" }, tasks: { workspace: null, agent: null, close: false } });
  check(badLin.status === 400 && /priority/.test(badLin.error || ""), "a Linear watcher with a word its filter doesn't take is turned down", badLin.error);

  // ---------- the connector's switches, as shortcuts ----------
  changeGh((g) => {
    g.repos["acme/shop"].pulls.find((x) => x.number === 12).reviewRequests = { nodes: [{ requestedReviewer: { __typename: "User", login: "oscar" } }] };
  });
  await me.post("/api/connectors", { id: gid, states: ["reviews"] });
  const reviews = await me.get("/api/routines/watch-github-reviews");
  check(reviews.status === 200 && reviews.on && reviews.kind === "tasks", "switching a connector's PR reviews on makes its watcher", reviews.error);
  await sync();
  const review = await until(async () => ((await task("acme/shop#12"))?.source.watchers || []).includes("watch-github-reviews") && task("acme/shop#12"));
  check(review && /Review/.test(review.text), "which holds the PRs waiting for your review", review);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server.kill();
  site.close();
  linear.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
