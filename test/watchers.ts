#!/usr/bin/env node
// Watchers (design/watchers.md): a routine, code or agent, that a GitHub or Linear question triggers. Each
// check works out what started and stopped matching and hands that to the routine: an agent routine starts a run for
// each new match; a code routine runs once with both lists as ctx.event, and does what its code says. A watcher
// does nothing of its own, Tasks included (the connectors' sync keeps Tasks). First the engine on its own
// (watching.ts), with a stand-in for a connector's query; then end to end, a real server against the stand-ins for
// GitHub and Linear: the sentence read into a setup, Test, an agent watcher's runs, and a code watcher an agent wrote.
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
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-watchers-")));
const PORT = testPort(5595, 40);
const TOKEN = "github_pat_oscar_watch_0123456789";
const LINEAR_KEY = "lin_api_watchers_0123456789";
const GH_FILE = path.join(HOME, "gh.json");
const PROJECT = path.join(HOME, "dev", "shop");
fs.mkdirSync(PROJECT, { recursive: true });
fs.mkdirSync(path.join(HOME, "claude"), { recursive: true });
fs.writeFileSync(path.join(HOME, "claude", ".claude.json"), JSON.stringify({ projects: { [PROJECT]: { hasTrustDialogAccepted: true } } }));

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
const b = await readSentence("Watch for PRs in acme/api that look risky, and add them to my Tasks", cat);
check(b.unsure.some((u) => u.why === "decider" && /look risky/.test(u.text)) && !b.watch?.ask && b.kind === "agent" && b.agent?.agent === "claude" && /Tasks/.test(b.agent.prompt) && b.guessed.includes("agent.agent"), "what to do is an agent's run in your words, even putting it on Tasks; who does it is a guess when you don't say; what needs a decider stays yellow", b);
const none = await readSentence("Watch for PRs in acme/api", cat);
check(none.unsure.some((u) => u.field === "agent.prompt") && !!none.blocked, "with nothing to do, it says so, and can't be turned on");
const c = await readSentence("Watch for PRs in nope-repo, and have Claude look", cat);
check(c.unsure.some((u) => u.why === "unknown" && u.field === "watch.repo") && !c.watch?.query.includes("nope"), "a repo the sign-in can't see is yellow, never a pill");
const d = await readSentence("starred emails", cat);
check(!!d.blocked && !d.watch, "with nothing that can watch it, it can't be turned on, and says why");
const m = await readSentence("PRs waiting for my review", cat, async () => ({ when: "PRs in acme/api waiting for my review", then: "have Claude review it" }));
check(m.reader === "model" && m.watch?.query.includes("repo:acme/api") && m.watch.query.includes("review-requested:@me") && m.agent?.agent === "claude", "a model's reading goes through the same checks");

// ---------- the engine, on its own ----------
{
  const st = { routines: {}, routine_code: [], routine_runs: [], tasks: {}, workspaces: {} } as never as Parameters<typeof createWatching>[0]["state"];
  const commit = (op: Json) => {
    if (String(op.t).startsWith("routine.")) applyRoutine(st as never, op as never, new Date().toISOString());
    return op;
  };
  const conn = { id: "github", kind: "github", owner: "u1", name: "GitHub", api_key: "x", states: [], off: false } as never;
  const w = createWatching({ state: st, commit, log: () => {}, mine: () => [conn] });
  const item = (n: number) => ({ id: `I${n}`, key: `acme/shop#${n}`, title: `Item ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: "Open", state_type: "started", state_id: null, team: "acme/shop", updated: null, mine: true });
  let items = [item(1), item(2)];
  const kind = { query: async (_c, asks) => Object.fromEntries(asks.map((x) => [x.id, { items, total: items.length }])) } as never;
  const seen: { rid: string; started: string[]; stopped: string[] }[] = [];
  let busy = false;
  w.hooks.run = (r, _v, e) => (busy ? false : void seen.push({ rid: r.id, started: e.started.map((i) => i.key), stopped: e.stopped.map((i) => i.key) }));
  const make = (rid: string, watch: Json, kind = "agent") => {
    commit({ t: "routine.write", rid, kind, owner: "u1", page: null, by: null, name: rid, schedule: { kind: "watch" }, keeps: [], ...(kind === "agent" ? { prompt: "Look at it.", agent: "claude", root: "/dev/shop" } : { code: "export default async () => ({})", reach: { tools: [], commands: [] } }), watch });
    commit({ t: "routine.ok", rid, v: 1, use: true, by: null });
    commit({ t: "routine.on", rid, on: true });
  };
  const of = (rid: string) => seen.filter((x) => x.rid === rid).map((x) => `+${x.started.join(",")} -${x.stopped.join(",")}`);
  make("w", { source: "github", query: "is:pr is:open" });
  await w.check(conn, conn, kind, "u1");
  check(!seen.length, "a watcher's first check hands on nothing: what matches already was there");
  items = [...items, item(3)];
  await w.check(conn, conn, kind, "u1");
  check(JSON.stringify(of("w")) === '["+acme/shop#3 -"]', "then what starts matching is handed on, once", of("w"));
  await w.check(conn, conn, kind, "u1");
  check(of("w").length === 1, "and the same match isn't handed on again");
  items = items.filter((i) => i.id !== "I1");
  await w.check(conn, conn, kind, "u1");
  check(of("w")[1] === "+ -acme/shop#1", "what stops matching is handed on too", of("w"));
  busy = true;
  items = [...items, item(4)];
  await w.check(conn, conn, kind, "u1");
  busy = false;
  await w.check(conn, conn, kind, "u1");
  check(of("w")[2] === "+acme/shop#4 -" && of("w").length === 3, "a routine still busy with the last changes gets these at the next check", of("w"));
  make("code-w", { source: "github", query: "is:pr is:open", also_now: true }, "code");
  await w.check(conn, conn, kind, "u1");
  check(of("code-w")[0] === "+acme/shop#2,acme/shop#3,acme/shop#4 -", "one told to run on what matches now gets all of it at once", of("code-w"));
  commit({ t: "routine.run", rid: "code-w", run: { at: new Date().toISOString(), ms: 1, ok: true, why: "watch", v: 1 }, memo: { mine: 1 } });
  const kept = st.routines["code-w"].memo as Json;
  check(kept.mine === 1 && Object.keys(kept.watcher?.now || {}).length === 3, "a code watcher's run keeps its own memo, and the watcher's state stays beside it", kept);
  // A question: each item asked once, its answer kept until it changes.
  make("asks", { source: "github", query: "is:pr is:open", ask: "does it touch billing?", also_now: true });
  let asked = 0;
  w.hooks.decide = async (_u, _q, its) => (asked += its.length, Object.fromEntries(its.map((i) => [i.id, i.id === "I2"])));
  await w.check(conn, conn, kind, "u1");
  check(of("asks")[0] === "+acme/shop#2 -" && asked === 3, "a watcher with a question asks a decider about each, and hands on the yes", { seen: of("asks"), asked });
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

// `local`: as this machine's own sessions ask (no hub host).
function req(method: string, p: string, { cookie, body, local }: { cookie?: string; body?: unknown; local?: boolean } = {}) {
  return new Promise<Json>((resolve) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { host: local ? `127.0.0.1:${PORT}` : `hub.example:${PORT}`, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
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
  // An agent of theirs, in a session on this machine: it writes code watchers, as agents write code routines.
  const hello = await req("POST", "/api/hello", { local: true, body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: PROJECT } });
  check(hello.status === 200, "an agent of theirs is in a session here", hello.text);
  const agent = { post: (p: string, body: unknown = {}) => req("POST", `/api/procs/box-1${p}`, { body, local: true }) };
  const tasks = async () => ((await stateOf(me.get)).tasks || []) as Json[];
  const task = async (key: string) => (await tasks()).find((t) => t.source?.key === key);
  const lines = async () => (((await me.get("/api/sessions/sess-a")).updates || []) as Json[]).map((u) => String(u.text));
  await me.post("/api/workspaces", { repo: "acme/shop" });
  const conn = await me.post("/api/connectors", { kind: "github", api_key: TOKEN, states: [] });
  check(conn.status === 200, "GitHub is connected, with nothing on Tasks", conn.error);
  const gid = conn.connector?.id;
  const sync = () => me.post(`/api/connectors/${gid}/sync`);

  // ---------- the form's start, and reading ----------
  const start = await me.get("/api/watchers/setup");
  check(start.status === 200 && start.connectors.some((x) => x.kind === "github") && start.repos.includes("acme/shop") && start.repos.includes("acme/api") && start.presets.some((p) => p.id === "gh-reviews") && start.reader === "rules", "the form starts with your connectors, the repos your sign-in sees, presets, and which reader it uses", start);
  const draft = await me.post("/api/watchers/read", { said: "Watch for PRs in shop that touch billing, and have Claude review them" });
  check(draft.status === 200 && draft.kind === "agent" && draft.watch?.query.includes("repo:acme/shop") && draft.watch.filter?.files?.[0] === "billing/" && /Review/.test(draft.agent?.prompt || ""), "a sentence is read into a watcher that starts an agent", draft);
  check((await me.post("/api/watchers/read", { said: "" })).status === 400, "and an empty one is turned down");

  // ---------- Test ----------
  const t = await me.post("/api/watchers/test", { kind: "agent", watch: draft.watch });
  check(t.ok && t.matches.length === 1 && t.matches[0].key === "acme/shop#11" && /billing\/cart\.ts/.test(t.matches[0].why || ""), "Test runs it once: the PR that changes billing/ matches, saying which file", t);
  check(t.misses.some((x) => x.key === "acme/shop#12" && /billing/.test(x.why)) && /starts a run for each new match/.test(t.on_turn_on), "the one that doesn't, says why; and it says what turning it on does", t);
  const bad = await me.post("/api/watchers/test", { kind: "agent", watch: { source: "github", query: "is:pr is:open repo:acme/secret" } });
  check(bad.ok === false && /can't|cannot|permission|exist/i.test(bad.error || ""), "a repo the sign-in can't see fails the test, saying so", bad);

  // ---------- an agent watcher ----------
  const made = await me.post("/api/routines", { kind: "agent", name: "Billing PRs", said: draft.said, guessed: draft.guessed, unsure: draft.unsure, schedule: { kind: "watch" }, watch: { ...draft.watch, also_now: true }, prompt: draft.agent.prompt, agent: "claude", root: PROJECT });
  check(made.status === 200 && made.id && made.live_v === 1, "an agent watcher you make is on at once", made.error || made);
  const rid = made.id;
  await sync();
  const ran = await until(async () => ((await me.get(`/api/routines/${rid}`)).runs || []).find((x) => x.why === "watch"));
  check(ran?.ok && ran.item?.key === "acme/shop#11", "what matches starts a run, which knows the match it's for", ran);
  const row = (await me.get(`/api/routines/${rid}`)) as Json;
  check(row.watching?.count === 1 && row.watching.connector === gid && row.watching.matches?.[0]?.key === "acme/shop#11" && row.said === draft.said && row.watching.on_tasks === undefined, "its page says how its last check went and what started matching", row.watching);
  check(!(await task("acme/shop#11")), "and nothing goes on Tasks: a watcher does only what its routine does");
  await sync();
  check(((await me.get(`/api/routines/${rid}`)).runs || []).filter((x) => x.why === "watch").length === 1, "the same match doesn't start another run");
  await me.post(`/api/routines/${rid}/on`, { on: false });

  // ---------- a code watcher, written by an agent ----------
  const code = 'export default async (ctx) => { ctx.memo.runs = (ctx.memo.runs || 0) + 1; const e = ctx.event; return { summary: e ? `+${e.started.map((i) => i.key).join(",")} -${e.stopped.map((i) => i.key).join(",")} run ${ctx.memo.runs}${"watcher" in ctx.memo ? " sees the watcher" : ""}` : "no event" }; }';
  const watch = { source: "github", query: draft.watch.query, filter: draft.watch.filter, also_now: true };
  const tried = await agent.post("/routines", { name: "Billing log", thread: "this", schedule: "watch", watch, code, test: true });
  check(tried.status === 200 && tried.watch_test?.ok && /\+acme\/shop#11 -/.test(JSON.stringify(tried.test)), "an agent's test of a code watcher runs its code on what matches now, as ctx.event", tried);
  const wrote = await agent.post("/routines", { name: "Billing log", thread: "this", schedule: "watch", watch, code });
  check(wrote.status === 200 && wrote.waiting === 1, "an agent writes a code watcher, which waits for your OK", wrote.error || wrote);
  await me.post(`/api/routines/${wrote.id}/ok`, { v: 1, use: true });
  await sync();
  const first = await until(async () => (await lines()).find((x) => /Billing log: \+acme\/shop#11 - run 1/.test(x)));
  check(!!first && !/sees the watcher/.test(first), "it runs once with what started matching, and its line goes to its thread", await lines());
  changeGh((g) => {
    const p = g.repos["acme/shop"].pulls.find((x) => x.number === 11);
    p.fileList = { totalCount: 1, nodes: [{ path: "docs/cart.md", additions: 1, deletions: 0, changeType: "MODIFIED" }] };
  });
  await sync();
  const second = await until(async () => (await lines()).find((x) => /Billing log: \+ -acme\/shop#11 run 2/.test(x)));
  check(!!second, "a PR that stops changing billing/ runs it again, with what stopped matching, and its memo kept", await lines());
  const runs = ((await me.get(`/api/routines/${wrote.id}`)).runs || []) as Json[];
  check(runs.filter((x) => x.why === "watch").length === 2, "each is a run of the routine, as a watcher's", runs.map((x) => x.why));

  // ---------- stuck ----------
  fs.writeFileSync(`${GH_FILE}.fail`, "");
  await sync();
  const stuck = await me.get(`/api/routines/${wrote.id}`);
  check(stuck.watching?.error, "when GitHub fails, the watcher says so", stuck.watching);
  fs.rmSync(`${GH_FILE}.fail`);
  await me.post(`/api/routines/${wrote.id}/remove`);
  check((await me.get(`/api/routines/${wrote.id}`)).archived, "a watcher is archived as any routine is");

  // ---------- Linear ----------
  const lin = await me.post("/api/connectors", { kind: "linear", api_key: LINEAR_KEY, teams: "ENG" });
  check(lin.status === 200, "Linear is connected", lin.error);
  await me.post(`/api/connectors/${lin.connector.id}/sync`);
  const eng1 = await until(() => task("ENG-1"));
  check(eng1 && !eng1.source.watchers && !(await task("OPS-1")), "the connector keeps your Linear issues on Tasks itself, as before, with no watcher", eng1?.source);
  const linCode = 'export default async (ctx) => ({ summary: `+${ctx.event.started.map((i) => `${i.key} (${i.where})`).join(",")}` })';
  const lw = await agent.post("/routines", { name: "Linear bugs", thread: "this", schedule: "watch", watch: { source: "linear", query: "assignee:me state:unstarted,started label:bug", also_now: true }, code: linCode });
  await me.post(`/api/routines/${lw.id}/ok`, { v: 1, use: true });
  await me.post(`/api/connectors/${lin.connector.id}/sync`);
  check(!!(await until(async () => (await lines()).find((x) => /Linear bugs: \+ENG-1 \(ENG\)$/.test(x)))), "a Linear code watcher gets its matches, each with its team", await lines());
  check(linear.calls.some((x) => x.op === "AgentbookWatch"), "asked as one AgentbookWatch question");
  const badLin = await me.post("/api/routines", { kind: "agent", name: "Nope", schedule: { kind: "watch" }, watch: { source: "linear", query: "assignee:me priority:urgent" }, prompt: "Look.", agent: "claude", root: PROJECT });
  check(badLin.status === 400 && /priority/.test(badLin.error || ""), "a Linear watcher with a word its filter doesn't take is turned down", badLin.error);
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
