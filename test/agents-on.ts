#!/usr/bin/env node
// An agent sees a private thing only if it's on it (design/agents-on-things.md). olga has a page, a dashboard, an app, a
// Sheet, a doc, a group, a task, a routine, a post and a poll that Claude works on, all private, and Codex, on the same
// machine, is on none of them. Then:
// - everything a machine asks for its agents (askFor in server/api/cli.ts) is asked as Codex, of each of them: it gets what
//   it would for one that doesn't exist, and changes nothing. An ask that isn't listed here fails, so a tool added later
//   can't skip the rule.
// - each way olga puts an agent on something, and what its being on lets it do; what doesn't put one on.
// - taking one off, in the middle of its work.
// - the list filled from what happened before there was one, twice; two copies of a list changed apart; and
//   AGENTBOOK_AGENT_RULE=log, which refuses nothing.
// Run: node test/agents-on.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { agentRole, mergeAgentsOn, setAgentOn } from "../plugin/shared/agents-on.ts";
import type { AgentOn, HasAgents } from "../plugin/shared/agents-on.ts";
import { stateOf } from "./harness-state.ts";
import { closeSql, sql } from "./harness-sql.ts";
import { spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T | Promise<T>, ms = 15000) => {
  const t = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t > ms) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
};

/* ---------- the list, on its own ---------- */

{
  const at = (n: number) => `2026-12-17T10:00:${String(n).padStart(2, "0")}.000Z`;
  const x: HasAgents & { created: string } = { created: at(0) };
  check(setAgentOn(x, { agent: "codex", by: "olga" }, at(1)) && agentRole(x, "codex") === "edit" && !("role" in x.agents![0]), "put on, an agent edits: kept as no role, as a person's is");
  check(!setAgentOn(x, { agent: "codex", fill: true, role: "comment" }, at(2)) && agentRole(x, "codex") === "edit", "what's filled in from history never changes an entry that's there");
  setAgentOn(x, { agent: "codex", remove: true, by: "olga" }, at(3));
  check(agentRole(x, "codex") === null && !setAgentOn(x, { agent: "codex", fill: true }, at(4)) && agentRole(x, "codex") === null, "taken off, it isn't brought back by history");
  const ahead: HasAgents = { agents: [{ agent: "a", at: at(9), by: "olga" }] };
  setAgentOn(ahead, { agent: "a", remove: true, by: "olga" }, at(2));
  check(agentRole({ agents: mergeAgentsOn(ahead.agents, [{ agent: "a", at: at(9), by: "olga" }]) }, "a") === null, "taken off by a machine whose clock is behind the one that put it on, it's off in both copies");
  // Two hubs' copies, changed apart: each agent's later entry stands, whichever page puts them together.
  const start: AgentOn[] = [{ agent: "a", at: at(1), by: "olga" }, { agent: "b", at: at(1), by: "olga" }];
  const one: HasAgents = { agents: structuredClone(start) };
  const two: HasAgents = { agents: structuredClone(start) };
  setAgentOn(one, { agent: "a", remove: true, by: "olga" }, at(5));
  setAgentOn(one, { agent: "c", by: "olga" }, at(6));
  setAgentOn(two, { agent: "a", role: "view", by: "olga" }, at(4));
  setAgentOn(two, { agent: "b", role: "comment", by: "olga" }, at(7));
  const [here, there] = [mergeAgentsOn(one.agents, two.agents), mergeAgentsOn(two.agents, one.agents)];
  const both: HasAgents = { agents: here };
  check(JSON.stringify(here) === JSON.stringify(there) && agentRole(both, "a") === null && agentRole(both, "b") === "comment" && agentRole(both, "c") === "edit", "two copies changed apart come together the same on both: the later change to each agent stands", { here, there });
}

/* ---------- the server ---------- */

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-agents-on-"));
const PORT = testPort(7830, 10);
const SETUP = "agents-on-setup-token";
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = path.join(HOME, "server");
let server: ReturnType<typeof spawnTied>;
let logged = "";
const up = () => until(async () => (await fetch(`${BASE}/api/health`).catch(() => null))?.ok, 30000);
async function start(more: Record<string, string> = {}) {
  logged = "";
  const env = { PATH: process.env.PATH, HOME, AGENTBOOK_SERVER_HOME: DATA, AGENTBOOK_SERVER_PORT: String(PORT), AGENTBOOK_SERVER_HOST: "127.0.0.1", AGENTBOOK_TEST_PEOPLE: SETUP, ...more };
  server = spawnTied(path.join(REPO, "bin", "agentbook-server"), [], { env, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [server.stdout, server.stderr]) s.on("data", (d) => (logged += d));
  return up();
}
const stop = () =>
  new Promise<void>((r) => {
    server.on("exit", () => r());
    server.kill("SIGTERM");
  });
const jar: Record<string, string> = {};
type Got = { status: number; json: Json; text: string };
async function call(who: string, method: string, p: string, body?: unknown): Promise<Got> {
  const r = await fetch(BASE + p, { method, headers: { ...(jar[who] ? { cookie: jar[who] } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.get("set-cookie");
  if (sc) jar[who] = sc.split(";")[0];
  const text = await r.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, json, text };
}
const post = (who: string, p: string, body: unknown = {}) => call(who, "POST", p, body);
const get = (who: string, p: string) => call(who, "GET", p);

// A machine of `who`'s with Claude and Codex on it, a thread of each, and what it asks as either.
let over = false;
async function machine(who: string) {
  const begun = (await post("", "/api/devices/start", { name: `${who}mac` })).json;
  await post(who, "/api/devices/approve", { code: begun.code });
  const token = (await get("", `/api/devices/poll?poll=${encodeURIComponent(begun.poll)}`)).json.token;
  const auth = { authorization: `Bearer ${token}` };
  let seq = 0;
  const ops = (list: [string, object][]) => fetch(`${BASE}/api/cli/ops`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ ops: list.map(([kind, args]) => ({ kind, seq: ++seq, at: new Date().toISOString(), args })) }) }).then((r) => r.json() as Promise<Json>);
  const thread = (id: string, agent: string, name: string, label: string, title: string) => ops([["post.hello", { proc: `${who}-${id}`, session_id: id, agent, agent_name: name, kind: agent === "claude" ? "claude-code" : "codex", label, prompt: title, root: "/work/app", cwd: "/work/app", repo: "app", branch: label }], ["post.post", { post: id, title, text: title }]]);
  await ops([
    ["agent.hello", { agent: "claude", agent_name: "Claude", kind: "claude-code" }],
    ["agent.hello", { agent: "codex", agent_name: "Codex", kind: "codex" }],
  ]);
  const sent: Json[] = [];
  const take = async () => {
    while (!over) {
      const { commands = [] } = (await fetch(`${BASE}/api/cli/commands?wait=5`, { headers: auth }).then((r) => r.json()).catch(() => ({}))) as Json;
      for (const c of commands as Json[]) {
        sent.push(c);
        await fetch(`${BASE}/api/cli/results`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ cid: c.cid, result: { ok: true, ...(c.args?.lid ? { lid: c.args.lid } : {}) } }) }).catch(() => null);
      }
      if (!(commands as Json[]).length) await new Promise((r) => setTimeout(r, 50));
    }
  };
  void take();
  const ask = (as: "claude" | "codex") => (what: string, body: object = {}, from: object = { post: `${who}-${as}` }): Promise<Json> => fetch(`${BASE}/api/cli/ask/${what}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ agent: as, ...from, ...body }) }).then((r) => r.json().catch(() => ({})) as Promise<Json>);
  const put = async (text: string, type: string) => {
    const buf = Buffer.from(text);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    await fetch(`${BASE}/api/cli/blobs/${sha}`, { method: "PUT", headers: auth, body: buf });
    return { sha, size: buf.length, type };
  };
  return { ops, thread, sent, put, claude: ask("claude"), codex: ask("codex") };
}

try {
  check(await start(), "agentbook-server starts", logged.slice(-400));
  for (const who of ["olga", "ed"]) await post(who, "/api/auth/test-person", { test: SETUP, username: who, display_name: who[0].toUpperCase() + who.slice(1) });
  await post("ed", "/api/people/olga/contact", { act: "ask" });
  await post("olga", "/api/people/ed/contact", { act: "yes" });
  const mac = await machine("olga");
  const eds = await machine("ed");
  await mac.thread("olga-claude", "claude", "Claude", "wren", "SECRET rollout of zebras");
  await mac.thread("olga-codex", "codex", "Codex", "heron", "Codex's own work");
  await eds.thread("ed-codex", "codex", "Codex", "tern", "Ed's own work");
  const seenBy = (who: string) => stateOf(async (p) => (await get(who, p)).json);
  const idOf = async (who: string, name: string) => (await seenBy(who)).agents.find((a: Json) => a.mine && a.name === name)?.id as string;
  const [claude, codex, edsCodex] = [await idOf("olga", "Claude"), await idOf("olga", "Codex"), await idOf("ed", "Codex")];
  const post1 = { claude: (await seenBy("olga")).sessions.find((s: Json) => s.label === "wren")?.id as string, codex: (await seenBy("olga")).sessions.find((s: Json) => s.label === "heron")?.id as string };

  // What Claude works on, every title and text with SECRET in it.
  const html = await mac.put("<!doctype html><title>SECRET board</title><p>SECRET zebras", "text/html");
  const made = {
    page: (await mac.claude("pages/write", { write: { title: "SECRET zebra plan", widgets: [{ id: "n", type: "note", title: "SECRET note", data: { text: "SECRET zebras on the page" } }, { id: "live", type: "metric", title: "SECRET count", data: { value: 1 } }] } })).id,
    dash: (await mac.claude("dashboards/write", { write: { title: "SECRET zebra numbers", panels: [{ id: "n", type: "note", title: "SECRET panel", data: { text: "SECRET" } }] } })).id,
    app: (await mac.claude("artifacts/write", { write: { title: "SECRET zebra board", files: { "index.html": html } } })).id,
    sheet: (await mac.claude("artifacts/sheet", { title: "SECRET zebra budget" })).id,
    doc: (await post("olga", "/api/notes", { title: "SECRET zebra memo", text: "SECRET zebras are coming.\n\nBring hay." })).json.id,
    group: (await post("olga", "/api/groups", { name: "SECRET zebra crew", brief: "SECRET brief" })).json.id,
    task: (await post("olga", "/api/tasks", { text: "SECRET feed the zebras" })).json.id,
  } as Record<string, string>;
  await post("olga", `/api/notes/${made.doc}/agents`, { agent: claude });
  await post("olga", `/api/groups/${made.group}/threads`, { post: post1.claude });
  await post("olga", `/api/groups/${made.group}/files`, { path: "notes/secret.md", text: "SECRET file about zebras" });
  await post("olga", `/api/tasks/${made.task}/link`, { post: post1.claude });
  made.routine = ((r) => r.routine?.id || r.id)(await mac.claude("routines/write", { page: made.page, write: { name: "SECRET count", code: "export default () => ({}) // SECRET", keeps: ["live"], schedule: "1h" } }));
  made.post = (await mac.claude("fposts/put", { write: { id: "zebra", title: "SECRET zebra news", text: "SECRET news" } })).post;
  made.thread = post1.claude;
  made.poll = "no-such-poll";
  check(Object.entries(made).every(([, id]) => typeof id === "string" && id), "olga has one of each, which Claude works on", made);
  const onIt = async (kind: "pages" | "notes" | "groups", id: string, who = "olga") => (((await get(who, `/api/${kind}/${id}`)).json.agents || []) as Json[]).map((a) => `${a.id}${a.role ? `:${a.role}` : ""}`).sort().join();
  check((await onIt("pages", made.page)) === `${claude}:edit` && (await onIt("pages", made.sheet)) === `${claude}:edit` && (await onIt("notes", made.doc)) === `${claude}:edit` && (await onIt("groups", made.group)) === `${claude}:edit`, "Claude is on what it made, what it was put on, and the group its thread went in", [await onIt("pages", made.page), await onIt("notes", made.doc), await onIt("groups", made.group)]);

  /* ---------- every ask ---------- */

  console.log("\n-- everything an agent asks, of what it isn't on");
  type Ids = Record<string, string>;
  // What each takes, with the ids of things in it; or why it isn't about any of them. Everything here is asked twice: with
  // the ids above, and with ids of nothing.
  const ASKS: Record<string, string | ((x: Ids) => object[])> = {
    "pages/read": (x) => [{ page: x.page }, { page: x.dash }, { page: x.app }, { page: x.app, file: "index.html" }],
    "pages/write": (x) => [{ write: { page: x.page, widgets: [{ id: "n", type: "note", data: { text: "mine" } }] } }, { write: { page: x.page, summary: "Mine" } }, { write: { page: x.page, title: "Mine" } }],
    "dashboards/write": (x) => [{ write: { dashboard: x.dash, panels: [{ id: "n", type: "note", data: { text: "mine" } }] } }, { write: { dashboard: x.dash, title: "Mine" } }],
    "artifacts/write": (x) => [{ write: { artifact: x.app, edits: [{ path: "index.html", find: "zebras", replace: "mine" }] } }, { write: { artifact: x.app, title: "Mine", files: { "index.html": html } } }],
    "artifacts/data": (x) => [{ page: x.app }, { page: x.app, writes: [{ path: "a/b", data: { n: 1 } }] }],
    "artifacts/sheet": (x) => [{ page: x.sheet }, { page: x.sheet, edits: [{ type: "set", range: "A1", values: [["mine"]] }], base: 0 }],
    "artifacts/check": (x) => [{ page: x.app }],
    "site/ask": (x) => [{ artifact: x.page }, { artifact: x.dash }, { artifact: x.app }, { artifact: x.sheet }, { artifact: x.doc }],
    "notes/read": (x) => [{ note: x.doc }],
    "notes/write": (x) => [{ note: x.doc, text: "Mine" }, { title: "Mine", text: "x", parent: x.doc }],
    "notes/import": (x) => [{ note: x.doc, title: "Mine", text: "Mine", parent: x.doc }],
    "notes/suggest": (x) => [{ note: x.doc, find: "hay", replace: "mine" }],
    "notes/comment": (x) => [{ note: x.doc, text: "mine" }, { page: x.page, text: "mine" }, { page: x.dash, text: "mine" }],
    "routines/read": (x) => [{ page: x.page }, { page: x.page, routine: x.routine }, { page: "", routine: x.routine }, {}],
    "flows/read": (x) => [{ page: x.page }, { page: x.page, routine: x.routine }, { routine: x.routine }, {}],
    "flows/write": (x) => [{ write: { flow: x.routine, base: {}, draft: { name: "Mine" } } }],
    "routines/write": (x) => [
      { page: x.page, write: { name: "Mine", code: "export default () => ({})", keeps: ["n"], schedule: "1h" } },
      { page: "", write: { routine: x.routine, name: "Mine" } },
      { page: "", write: { routine: x.routine, remove: true } },
    ],
    "group/read": (x) => [{}, { gid: x.group }, { gid: x.group, file: "notes/secret.md" }, { gid: x.group, thread: x.thread }],
    "group/file": (x) => [{ gid: x.group, path: "notes/mine.md", deleted: true }],
    "group/edit": (x) => [{ gid: x.group, name: "Mine" }, { gid: x.group, archive: true }],
    "group/add": (x) => [{ gid: x.group }, { gid: x.group, thread: x.thread }],
    "group/list": () => [{ named: true }],
    "group/news": () => [{}],
    tasks: () => [{}],
    "tasks/done": (x) => [{ ids: [x.task] }],
    "tasks/link": (x) => [{ ids: [x.task] }],
    // From a thread with no goal, so it books none.
    "tasks/book": (x) => [{ book: [{ text: "Mine", on: "1d" }] }, { book: [{ task: x.task, on: "1d" }] }, { book: [{ task: x.task, for: "me" }] }],
    show: () => [{}],
    context: () => [{ root: "/work/app" }],
    "pages/list": () => [{}],
    "notes/list": () => [{}],
    "thread/read": (x) => [{ thread: x.thread }, { thread: "wren" }],
    "thread/ping": (x) => [{ to: x.thread, text: "hello" }, { to: "wren", text: "hello" }],
    "thread/answer": (x) => [{ thread: x.thread }, { thread: "wren" }, { thread: x.thread, answer: "Yes" }],
    "thread/archive": (x) => [{ thread: x.thread }, { thread: "wren" }],
    // From a thread with no goal, so it leads nowhere.
    "goal/where": () => [{}],
    // From a thread that isn't on Admin, so it lists none, starts none and stops none.
    "thread/run": (x) => [{ do: "list" }, { do: "stop", thread: x.thread }, { do: "stop", thread: "wren" }, { do: "start", prompt: "hello" }],
    "thread/search": () => [{ q: "zebras" }, { q: "zebras", everyone: true }],
    "thread/when": (x) => [{ threads: [x.thread] }, { tasks: [x.task] }, { tasks: ["feed the zebras"] }],
    "fposts/read": (x) => [{}, { write: { id: x.post } }, { write: { id: "zebra" } }],
    "fposts/put": (x) => [{ write: { id: "mine", title: "Mine", to: x.group } }],
    "polls/put": (x) => [{ write: { question: "Mine?", options: ["Yes", "No"], to: x.group } }, { write: { poll: x.poll } }],
    "polls/vote": (x) => [{ write: { poll: x.poll, pick: "a" } }],
    todos: "leaves one of its own",
    profile: "its own",
    prefs: "a constant",
    "names/taken": "names alone, so no two threads have one",
    "handover/agent": "which agents there are, not what they work on",
    "git/github": "a cloud machine's sign-in",
    "vault/list": "goes by what olga set in Vault",
    "vault/get": "goes by what olga set in Vault",
    "vault/change": "goes by what olga set in Vault",
    "apis/list": "goes by what olga switched on",
    "apis/call": "goes by what olga switched on",
    "apis/job": "goes by what olga switched on",
    "mcp/list": "goes by what olga switched on",
    "mcp/call": "goes by what olga switched on",
    "mcp/app": "owner opens a logged call from the same thread under the current connector switches (test/mcp-apps-connector.ts)",
    "mcp/ran": "how a call of the asking thread's own ended, for olga's log (test/mcp-local.ts)",
    "mcp/names": "goes by what olga switched on",
    "sources/list": "goes by olga's connectors",
    "sources/discover": "goes by olga's connectors",
    "sources/query": "goes by olga's connectors",
    "browser/action": "only the calling thread's private Chrome panel, never a resource named in the ask (test/browser.ts)",
  };
  const code = fs.readFileSync(path.join(REPO, "server", "api", "cli.ts"), "utf8");
  const body = code.slice(code.indexOf("async function askFor("), code.indexOf("agentbook-server doesn't answer"));
  const all = [...body.matchAll(/^ {4}case "([^"]+)":/gm)].map((m) => m[1]);
  const unlisted = all.filter((w) => !(w in ASKS));
  check(all.length > 40 && !unlisted.length && Object.keys(ASKS).every((w) => all.includes(w)), "every ask there is in askFor is tried here, or says why it isn't about a thing an agent is put on", { unlisted, gone: Object.keys(ASKS).filter((w) => !all.includes(w)) });

  const nothing: Ids = Object.fromEntries(Object.keys(made).map((k) => [k, `no-such-${k}`]));
  // What it's all like to olga: what an ask that was refused leaves as it was.
  const looks = async () => {
    const [p, d, a, s, n, g, t] = await Promise.all([get("olga", `/api/pages/${made.page}`), get("olga", `/api/pages/${made.dash}`), get("olga", `/api/pages/${made.app}`), get("olga", `/api/pages/${made.sheet}`), get("olga", `/api/notes/${made.doc}`), get("olga", `/api/groups/${made.group}`), get("olga", `/api/tasks/${made.task}`)]);
    const r = (await get("olga", `/api/pages/${made.page}/routines/${made.routine}`)).json;
    return JSON.stringify([...[p, d, a, s].map((x) => [x.json.version, x.json.title, (x.json.comments || []).length]), [n.json.version, n.json.text, n.json.comments?.length, n.json.suggestions?.length], [(g.json.files || []).length, g.json.agents], [t.json.task?.done ?? t.json.done, (t.json.sent || t.json.task?.sent || []).length], [r.name || r.routine?.name, r.archived || r.routine?.archived]]);
  };
  const plain = (x: Json, ids: Ids) => Object.entries(ids).sort((a, b) => b[1].length - a[1].length).reduce((t, [k, id]) => t.replaceAll(id, `<${k}>`), JSON.stringify(x)).replaceAll("wren", "<name>").replaceAll("nobody 9", "<name>");
  const was = await looks();
  for (const [what, tries] of Object.entries(ASKS)) {
    if (typeof tries === "string") continue;
    const wrong: string[] = [];
    for (const [i, b] of tries(made).entries()) {
      const there = await mac.codex(what, b);
      const other = JSON.parse(JSON.stringify(tries(nothing)[i]).replaceAll('"wren"', '"nobody 9"').replaceAll("feed the zebras", "feed the lions").replaceAll('"zebra"', '"lion"').replaceAll("notes/secret.md", "notes/none.md"));
      const none = await mac.codex(what, other);
      if (/SECRET/.test(JSON.stringify(there))) wrong.push(`${JSON.stringify(b)} tells it: ${JSON.stringify(there).slice(0, 400)}`);
      const same = (x: Json, ids: Ids) => plain(x, ids).replaceAll("feed the lions", "feed the zebras").replaceAll('\\"lion\\"', '\\"zebra\\"').replaceAll("notes/none.md", "notes/secret.md").replace(/"(at|id)":"[^"]*"/g, "").replace(/\d+:\d\d:\d\d [AP]M/g, "");
      if (same(there, made) !== same(none, nothing)) wrong.push(`${JSON.stringify(b)}\n        got ${same(there, made).slice(0, 400)}\n        and nothing got ${same(none, nothing).slice(0, 400)}`);
    }
    const now = await looks();
    if (now !== was) wrong.push(`it changed something:\n        ${was}\n        ${now}`);
    check(!wrong.length, `${what}: as of what isn't there`, wrong.join("\n      "));
  }
  // A title makes a page, and an id names one there is: with both, one it can't see isn't made a second time.
  const retold = [await mac.codex("pages/write", { write: { page: made.page, title: "Mine" } }), await mac.codex("dashboards/write", { write: { dashboard: made.dash, title: "Mine" } }), await mac.codex("artifacts/write", { write: { artifact: made.app, title: "Mine" } })];
  check(retold.every((x) => /^No (page|dashboard|artifact) ".*that you can see/.test(x.error || "")) && !(await mac.codex("pages/list")).pages.length && (await looks()) === was, "nor does a title with a write make another of one it can't see", retold);
  const told = JSON.stringify((await mac.codex("context", { root: "/work/app" })).others || []);
  check(/wren/.test(told) && /"title":null/.test(told), "in one folder, it's told who else works there and on which branch, without what about", told);

  /* ---------- put on, each way ---------- */

  console.log("\n-- each way on");
  const added = (r: Got) => (r.json.added_agents || []) as string[];
  const newPage = async (title: string) => (await post("olga", "/api/pages", { title })).json.id as string;
  const newDoc = async (title: string, parent?: string) => (await post("olga", "/api/notes", { title, text: "SECRET text", parent })).json.id as string;
  const newGroup = async (name: string) => (await post("olga", "/api/groups", { name })).json.id as string;
  const reads = async (page: string) => !(await mac.codex("pages/read", { page })).error;
  const at = `@agent:${codex}`;

  let r = await post("olga", `/api/pages/${made.page}/comments`, { text: `${at} what do you think?`, to: { agent: codex } });
  check(r.status === 200 && added(r).join() === "Codex added to SECRET zebra plan." && (await onIt("pages", made.page)) === [`${claude}:edit`, `${codex}:view`].sort().join(), "mentioned in a comment on a page, it's on the page as a Viewer, and olga is told so", r.text);
  const said = { page: made.page, text: "It reads well." };
  const write = () => mac.codex("pages/write", { write: { page: made.page, widgets: [{ id: "c", type: "note", data: { text: "Codex here" } }] } });
  check(/SECRET zebras on the page/.test(JSON.stringify(await mac.codex("pages/read", { page: made.page }))) && /Viewer/.test((await write()).error || "") && !!(await mac.codex("notes/comment", said)).error, "and reads it, and neither changes it nor comments on it elsewhere");
  check((await mac.codex("notes/comment", { ...said, comment: r.json.comment })).comment === r.json.comment, "but answers in the comment that named it");
  await post("olga", `/api/pages/${made.page}/agents`, { agent: codex, role: "edit" });
  check((await write()).changed === true, "made an Editor, it changes it");
  check(added(await post("olga", `/api/pages/${made.page}/comments`, { text: `${at} and this?`, to: { agent: codex } })).length === 0 && (await onIt("pages", made.page)).includes(`${codex}:edit`), "mentioned again, nothing more is said, and it's still an Editor");
  const asEditor = await newPage("SECRET as an Editor");
  await post("olga", `/api/pages/${asEditor}/comments`, { text: `${at} fix this`, to: { agent: codex }, roles: { [codex]: "edit" } });
  check((await onIt("pages", asEditor)) === `${codex}:edit`, "with a role picked for it as it's mentioned, it has that one");
  r = await post("olga", `/api/notes/${made.doc}/comments`, { text: "have a look", to: { agent: codex } });
  const suggest = () => mac.codex("notes/suggest", { note: made.doc, find: "hay", replace: "oats" });
  check((await onIt("notes", made.doc)).includes(`${codex}:view`) && !(await mac.codex("notes/read", { note: made.doc })).error && !!(await suggest()).error && !(await mac.codex("notes/comment", { note: made.doc, comment: r.json.comment, text: "Fine." }, { launch: r.json.lid })).error, "asked in a comment in a doc, it reads the doc as a Viewer and answers there, and suggests nothing", r.text);
  await post("olga", `/api/notes/${made.doc}/agents`, { agent: codex, role: "comment" });
  check(!(await suggest()).error && /ab_note_suggest/.test((await mac.codex("notes/write", { note: made.doc, text: "Mine" })).error || ""), "made a Commenter, it suggests there, and doesn't write its text", [await suggest(), await mac.codex("notes/write", { note: made.doc, text: "Mine" })]);
  const inside = await newDoc("SECRET inside", made.doc);
  check(!(await mac.codex("notes/read", { note: inside })).error, "and reads the docs inside it");

  r = await post("olga", `/api/groups/${made.group}/agents`, { agent: codex, role: "view" });
  check((await onIt("groups", made.group)) === [`${claude}:edit`, `${codex}:view`].sort().join(), "put in the group as a Viewer, it's in it as one", r.text);
  const crew = JSON.stringify(await mac.codex("group/read", { gid: "SECRET zebra crew" }));
  check(/SECRET brief/.test(crew) && /secret\.md/.test(crew) && /SECRET file about zebras/.test(JSON.stringify(await mac.codex("group/read", { gid: made.group, file: "notes/secret.md" }))), "and reads the group by its name: its brief and its files", crew);
  check(/SECRET rollout/.test(JSON.stringify(await mac.codex("thread/read", { thread: post1.claude }))) && /SECRET rollout/.test(JSON.stringify(await mac.codex("thread/search", { q: "zebras" }))), "and the other threads in it, by a search too");
  const grouped = await newPage("SECRET in the group");
  const taskIn = (await post("olga", "/api/tasks", { text: "SECRET in the group", group: made.group })).json.id;
  await post("olga", `/api/groups/${made.group}/items`, { kind: "page", id: grouped });
  check((await reads(grouped)) && !!(await mac.codex("pages/write", { write: { page: grouped, title: "Mine" } })).error && JSON.stringify(await mac.codex("tasks")).includes(taskIn), "and its pages, to read, and its tasks");

  // An Owner renames and archives, as its person does; an Editor writes, and does neither.
  const [ownPage, ownDoc, ownGroup] = [await newPage("SECRET to archive"), await newDoc("SECRET to archive"), await newGroup("SECRET to rename")];
  const as = async (role: string) => {
    for (const [kind, id] of [["pages", ownPage], ["notes", ownDoc], ["groups", ownGroup]]) await post("olga", `/api/${kind}/${id}/agents`, { agent: codex, role });
  };
  const endings = async () => [await mac.codex("pages/write", { write: { page: ownPage, archive: true } }), await mac.codex("notes/write", { note: ownDoc, archive: true }), await mac.codex("group/edit", { gid: ownGroup, name: "SECRET renamed" }), await mac.codex("group/edit", { gid: ownGroup, archive: true })];
  await as("edit");
  const ofEditor = await endings();
  check(ofEditor.every((x) => /an Owner of/.test(x.error || "")) && (await mac.codex("notes/read", { note: ownDoc })).can_write === true && (await mac.codex("notes/write", { note: ownDoc, text: "By Codex" })).changed === true, "an Editor of a doc is told it can write it, and does, and renames and archives nothing", ofEditor);
  await as("own");
  const ofOwner = await endings();
  const [endPage, endDoc, endGroup] = (await Promise.all([get("olga", `/api/pages/${ownPage}`), get("olga", `/api/notes/${ownDoc}`), get("olga", `/api/groups/${ownGroup}`)])).map((x) => x.json);
  check(ofOwner.every((x) => !x.error) && !!endPage.archived && !!endDoc.archived && !!endGroup.archived && endGroup.name === "SECRET renamed", "an Owner renames a group, and archives a group, a page and a doc", [ofOwner, endPage.archived, endDoc.archived, endGroup.archived, endGroup.name]);

  const started = await newPage("SECRET started on");
  r = await post("olga", "/api/launch", { agent: codex, page: started, prompt: "look at it" });
  check((await onIt("pages", started)) === `${codex}:edit`, "a thread started on a page puts its agent on the page", r.text);
  const g2 = await newGroup("SECRET second crew");
  r = await post("olga", "/api/launch", { agent: codex, group: g2, prompt: "start here" });
  check((await onIt("groups", g2)) === `${codex}:edit`, "one started in a group puts its agent in the group", r.text);
  const threadOn = await newPage("SECRET thread put on");
  await post("olga", `/api/pages/${threadOn}/threads`, { post: post1.codex });
  const g3 = await newGroup("SECRET third crew");
  await post("olga", `/api/groups/${g3}/threads`, { post: post1.codex });
  check((await onIt("pages", threadOn)) === `${codex}:edit` && (await onIt("groups", g3)) === `${codex}:edit`, "so does putting a thread of its own on a page, or in a group");

  const [namedPage, namedDoc, namedGroup] = [await newPage("SECRET named"), await newDoc("SECRET named doc"), await newGroup("SECRET named crew")];
  const namedTask = (await post("olga", "/api/tasks", { text: "SECRET named task" })).json.id;
  r = await post("olga", `/api/sessions/${encodeURIComponent(post1.codex)}/messages`, { text: `see @${namedPage}, @note:${namedDoc}, @group:${namedGroup} and @task:${namedTask}` });
  check((await onIt("pages", namedPage)) === `${codex}:view` && (await onIt("notes", namedDoc)) === `${codex}:view` && (await onIt("groups", namedGroup)) === `${codex}:edit` && JSON.stringify(await mac.codex("tasks")).includes(namedTask), "a page, a doc, a group and a task named to it in a message are its own to see from then on", [r.text, await onIt("pages", namedPage), await onIt("notes", namedDoc), await onIt("groups", namedGroup)]);
  const quiet = "olga-quiet";
  await mac.thread(quiet, "claude", "Claude", "kite", "SECRET quiet work");
  const quietId = await until(async () => (await seenBy("olga")).sessions.find((s: Json) => s.label === "kite")?.id as string | undefined);
  const before = JSON.stringify(await mac.codex("thread/read", { thread: quietId }));
  // As its machine writes what olga says there, once it has it.
  await mac.ops([["message.add", { post: "olga-codex", mid: "m-named", from: "human", text: `read @thread:${quietId}` }]]);
  check(!!quietId && !/SECRET/.test(before) && /SECRET quiet/.test(JSON.stringify(await mac.codex("thread/read", { thread: quietId }))), "a thread named to it too, and not before", before);
  // What such a task or thread is on isn't the agent's to know of.
  const [offPage, offGroup] = [await newPage("SECRET page it isn't on"), await newGroup("SECRET crew it isn't in")];
  await post("olga", `/api/tasks/${namedTask}/page`, { page: offPage });
  await post("olga", `/api/tasks/${namedTask}`, { group: offGroup });
  await post("olga", `/api/groups/${offGroup}/threads`, { post: quietId });
  const its = async (): Promise<Json> => (await mac.codex("tasks")).open.find((t: Json) => t.id === namedTask);
  const [bare, there] = [await its(), await mac.codex("group/add", { gid: g2, thread: quietId })];
  check(bare?.page === null && bare.group === null && /is in a group you aren't in\. Say move: true/.test(there.error || "") && !/isn't in"/.test(there.error || ""), "a page or a group that task or that thread is on isn't named to it", [bare, there]);
  await post("olga", `/api/pages/${offPage}/agents`, { agent: codex, role: "view" });
  await post("olga", `/api/groups/${offGroup}/agents`, { agent: codex, role: "view" });
  const [whole, knows] = [await its(), await mac.codex("group/add", { gid: g2, thread: quietId })];
  check(whole?.page === "SECRET page it isn't on" && whole.group === "SECRET crew it isn't in" && /is in the group "SECRET crew it isn't in"\. Say move/.test(knows.error || ""), "until it's on them", [whole, knows]);

  const kept = await newPage("SECRET kept");
  r = await post("olga", "/api/routines", { kind: "agent", name: "Keep the page", agent: codex, prompt: "keep it", schedule: "0 9 * * 1", page: kept });
  check((await onIt("pages", kept)) === `${codex}:edit`, "set to run a routine that keeps a page, it's on the page", r.text);
  const picked = await newPage("SECRET picked");
  const pick = (who: string, b: object, id = picked) => post(who, `/api/pages/${id}/agents`, b);
  r = await pick("olga", { agent: codex, role: "view" });
  check(r.json.agents?.[0]?.role === "view" && (await reads(picked)) && !!(await mac.codex("pages/write", { write: { page: picked, title: "Mine" } })).error && !!(await mac.codex("notes/comment", { page: picked, text: "hi" })).error, "picked under Agents to view, it reads the page, and neither changes it nor comments", r.text);
  await pick("olga", { agent: codex, role: "comment" });
  check(!(await mac.codex("notes/comment", { page: picked, text: "hi" })).error && !!(await mac.codex("pages/write", { write: { page: picked, title: "Mine" } })).error, "to comment, it comments");
  const own = (await mac.codex("pages/write", { write: { title: "Codex's page" } })).id;
  check((await onIt("pages", own)) === `${codex}:edit` && !!(await mac.claude("pages/read", { page: own })).error, "what it makes, it's on, and Claude isn't");

  console.log("\n-- and not");
  // What reaches it as olga's that she didn't write: a button its agent made, what someone else said, what woke it.
  const unsaid = await newPage("SECRET unsaid");
  const say = (text: string, more: object = {}) => post("olga", `/api/sessions/${encodeURIComponent(post1.codex)}/messages`, { text, ...more });
  r = await say(`Go on with @${unsaid}`, { own: "" });
  check(r.status === 200 && !added(r).length && !(await reads(unsaid)), "a button an agent made, naming a page, puts nobody on it", r.text);
  check((await until(() => mac.sent.find((c) => c.kind === "post.deliver" && c.args?.text === `Go on with @${unsaid}`)))?.args.own === "", "and its machine hears that none of it is olga's words", mac.sent.at(-1)?.args);
  r = await say(`Look at this:\n\nfrom @${unsaid}`, { own: "Look at this:" });
  check(r.status === 200 && !added(r).length && !(await reads(unsaid)), "nor does what she sends on of someone else's");
  const asks = await mac.codex("fposts/put", { write: { id: "asks", title: "Shall I?", buttons: [{ label: `Yes, with @${unsaid}` }] } });
  const card = asks.post as string;
  r = await post("olga", `/api/posts/${card}/pick`, { value: `Yes, with @${unsaid}` });
  check(r.status === 200 && !added(r).length && !(await reads(unsaid)), "nor a button on a post of its own", [asks, r.text]);
  const quiet2 = "olga-quiet2";
  await mac.thread(quiet2, "claude", "Claude", "swift", "SECRET second quiet work");
  const quiet2Id = await until(async () => (await seenBy("olga")).sessions.find((s: Json) => s.label === "swift")?.id as string | undefined);
  const peek = async () => /SECRET/.test(JSON.stringify(await mac.codex("thread/read", { thread: quiet2Id })));
  await mac.ops([
    ["message.add", { post: "olga-codex", mid: "m-button", from: "human", text: `read @thread:${quiet2Id}`, own: "" }],
    ["message.add", { post: "olga-codex", mid: "m-woke", from: "human", text: `read @thread:${quiet2Id}`, hook: { id: "h1" } }],
    ["message.add", { post: "olga-codex", mid: "m-routine", from: "human", text: `read @thread:${quiet2Id}`, routine: { id: "no-such-routine", name: "Mine" } }],
  ]);
  check(!!quiet2Id && !(await peek()), "a thread named by a button, by what woke it, or by a routine's prompt isn't there for it");
  await mac.ops([["message.add", { post: "olga-codex", mid: "m-own", from: "human", text: "read this\n\nand the rest", own: `read @thread:${quiet2Id}` }]]);
  check(await peek(), "and is once olga's own words name it");
  // Only the owner's words on a manual flow can name another thread.
  await mac.thread("olga-quiet3", "claude", "Claude", "wagtail", "SECRET flow input");
  const quiet3 = await until(async () => (await seenBy("olga")).sessions.find((s: Json) => s.label === "wagtail")?.id as string | undefined);
  const flowPeek = async () => /SECRET flow input/.test(JSON.stringify(await mac.codex("thread/read", { thread: quiet3 })));
  const toFlow = (mid: string, own: string) => mac.ops([["message.add", { post: "olga-codex", mid, from: "human",
    text: `Read the quote @thread:${quiet3}`, own, routine: { id: "no-such-routine", name: "Read" } }]]);
  await toFlow("m-quote", "Read the quote");
  check(!!quiet3 && !(await flowPeek()), "a thread named in the quoted part of a flow input stays private");
  await toFlow("m-flow", `Read the quote @thread:${quiet3}`);
  check(await flowPeek(), "a flow's agent can read a thread its owner names in the box");

  // A routine an agent wrote, which olga OKs: it keeps its page, with what Codex was given there.
  const [asked, unasked] = [await newPage("SECRET asked"), await newPage("SECRET unasked")];
  await pick("olga", { agent: codex, role: "comment" }, asked);
  const wish = await mac.codex("routines/write", { page: "", write: { kind: "agent", name: "Look it over", prompt: `look at @${unasked}`, schedule: "0 9 * * 1", links: [{ kind: "page", id: asked }] } });
  const wished = (wish.routine?.id || wish.id) as string;
  r = await post("olga", `/api/routines/${wished}/ok`, { v: 1, use: true });
  check(r.status === 200 && (await onIt("pages", asked)) === `${codex}:comment` && !(await reads(unasked)), "an agent's routine that olga OKs gives no more than she had, nor what its prompt names", [wish, r.text, await onIt("pages", asked)]);
  await post("olga", "/api/routines", { kind: "agent", name: "Read it", agent: codex, prompt: `look at @${unasked}`, schedule: "0 9 * * 1" });
  check(await reads(unasked), "one she writes herself puts it on what its prompt names");

  const alone = await newPage("SECRET alone");
  await pick("olga", { agent: claude }, alone);
  await mac.claude("notes/comment", { page: alone, text: `${at} look at this` });
  await mac.claude("pages/write", { write: { page: alone, widgets: [{ id: "n", type: "note", data: { text: `${at} look` } }] } });
  check((await onIt("pages", alone)) === `${claude}:edit` && !(await reads(alone)), "an agent naming another puts nobody on");
  check((await pick("ed", { agent: edsCodex }, alone)).status === 404, "someone who isn't on a page puts nobody on it");
  await post("olga", `/api/pages/${alone}/contributors`, { user: "ed", role: "comment" });
  check(!!(await eds.codex("pages/read", { page: alone })).error, "someone put on it doesn't bring their agents with them");
  r = await pick("ed", { agent: edsCodex }, alone);
  check(r.status === 200 && !(await eds.codex("pages/read", { page: alone })).error && !(await eds.codex("notes/comment", { page: alone, text: "from ed's" })).error && !!(await eds.codex("pages/write", { write: { page: alone, title: "Ed's" } })).error, "they put on their own, which does no more than they may", r.text);
  check((await pick("ed", { agent: claude, remove: true }, alone)).status === 404 && (await pick("olga", { agent: edsCodex, remove: true }, alone)).status === 200 && !!(await eds.codex("pages/read", { page: alone })).error, "they can't take olga's off; she, whose page it is, takes theirs off");
  const shown = (await get("ed", `/api/pages/${alone}`)).json.agents as Json[];
  const shared = await newGroup("SECRET shared crew");
  const inShared = await newPage("SECRET in the shared crew");
  await post("olga", `/api/groups/${shared}/members`, { user: "ed" });
  await post("olga", `/api/groups/${shared}/items`, { kind: "page", id: inShared });
  const most = (await get("ed", `/api/pages/${inShared}`)).json.agents_most;
  r = await pick("ed", { agent: edsCodex }, inShared);
  check(most === "view" && r.json.agents?.[0]?.role === "view" && r.status === 200 && !(await eds.codex("pages/read", { page: inShared })).error && !!(await eds.codex("pages/write", { write: { page: inShared, summary: "Ed's" } })).error, "someone who sees a page by its group puts their own on it, to read it", [most, r.text]);
  check(shown.length === 1 && shown[0].name === null && shown[0].owner === "olga", "an agent of hers ed isn't on shows to them as one of hers, with no name", shown);
  check((await post("olga", `/api/pages/${alone}/visibility`, { visibility: "public" })).status === 404 && !(await reads(alone)) && !!(await eds.codex("pages/read", { page: alone })).error, "nothing opens it to every agent: one that isn't on it doesn't read it");

  /* ---------- off ---------- */

  console.log("\n-- taken off, in the middle of its work");
  const wrote = await mac.codex("pages/write", { write: { page: made.page, widgets: [{ id: "c", type: "note", data: { text: "one" } }] } });
  await pick("olga", { agent: codex, remove: true }, made.page);
  const gone = await mac.codex("pages/write", { write: { page: made.page, widgets: [{ id: "c", type: "note", data: { text: "two" } }] } });
  check(wrote.changed === true && /No page/.test(gone.error || "") && !(await reads(made.page)), "off a page, its next call finds no such page", gone);
  // Its thread is still on a page it's off, which ed keeps too: it's told that he sees it, not by what.
  const partly = await newPage("SECRET partly");
  await post("olga", `/api/pages/${partly}/contributors`, { user: "ed", role: "edit" });
  await post("olga", `/api/pages/${partly}/threads`, { post: post1.codex });
  const hears = async () => JSON.stringify([await mac.codex("context", { root: "/work/app" }), await mac.codex("group/news")]);
  const heardOn = await hears();
  await pick("olga", { agent: codex, remove: true }, partly);
  const heardOff = await hears();
  check(/SECRET partly/.test(heardOn) && !/SECRET partly/.test(heardOff) && /@ed, through an artifact/.test(heardOff), "nor is it told the name of a page its thread is still on", [heardOn.slice(0, 1500), heardOff.slice(0, 1500)]);
  const innermost = await newDoc("SECRET innermost", made.doc);
  // Naming the group to its thread put the thread in it.
  const inIt = async () => (await seenBy("olga")).sessions.find((s: Json) => s.id === post1.codex)?.group || null;
  const then = await inIt();
  await post("olga", `/api/groups/${namedGroup}/agents`, { agent: codex, remove: true });
  check(then === namedGroup && !(await inIt()) && !(await onIt("groups", namedGroup)) && !!(await mac.codex("group/read", { gid: namedGroup })).error, "out of a group, its thread leaves too, and it doesn't find the group", [then, await inIt()]);
  await post("olga", `/api/notes/${made.doc}/agents`, { agent: codex, remove: true });
  check(!!(await mac.codex("notes/read", { note: made.doc })).error && !!(await mac.codex("notes/read", { note: inside })).error, "off a doc, it's off the docs inside");
  await post("olga", `/api/notes/${innermost}/agents`, { agent: codex });
  const insideOnly = [await mac.codex("notes/read", { note: innermost }), await mac.codex("notes/list")];
  check(insideOnly[0].title === "SECRET innermost" && !JSON.stringify(insideOnly).includes(made.doc), "on one inside it alone, it isn't told which doc that's in", insideOnly);
  await post("olga", `/api/pages/${made.page}/comments`, { text: `${at} once more`, to: { agent: codex } });
  check(await reads(made.page), "mentioned there again, it's on again");
  await pick("olga", { agent: codex, remove: true }, made.page);

  /* ---------- the first day ---------- */

  console.log("\n-- filled from what happened before there was a list");
  await stop();
  const db = path.join(DATA, "storage.db");
  const strip = (table: string, id: string, f: (x: Json) => void) => {
    const row = sql(db).prepare(`select data from ${table} where scope = 'server' and id = ?`).get(id) as { data: string };
    const x = JSON.parse(row.data);
    f(x);
    sql(db).prepare(`update ${table} set data = ? where scope = 'server' and id = ?`).run(JSON.stringify(x), id);
  };
  // As it was before: nothing has a list but the page Codex was taken off, and it's never been filled.
  for (const [table, id] of [["pages", started], ["pages", kept], ["pages", own], ["pages", made.dash], ["notes", made.doc], ["groups", made.group]]) strip(table, id, (x) => delete x.agents);
  strip("pages", made.page, (x) => (x.agents = x.agents.filter((a: AgentOn) => a.off)));
  sql(db).prepare("delete from meta where key like '%agents_filled'").run();
  closeSql();
  check(await start(), "the server starts again");
  const filled = async () => [await onIt("pages", kept), await onIt("pages", own), await onIt("pages", made.dash), await onIt("pages", made.page), await onIt("notes", made.doc), await onIt("groups", made.group)];
  const first = await filled();
  check(first[0] === `${codex}:edit` && first[1] === `${codex}:edit` && first[2] === `${claude}:edit` && first[5] === `${claude}:edit`, "each is on what it made, what a routine of its keeps, and the groups its threads are in", first);
  check(first[3] === `${claude}:edit`, "and one that was taken off a page since isn't back on it, though it wrote there", first[3]);
  check(/agents: put on \d+ pages, docs and groups/.test(logged), "the log says how many");
  await stop();
  sql(db).prepare("delete from meta where key like '%agents_filled'").run();
  closeSql();
  await start();
  check(JSON.stringify(await filled()) === JSON.stringify(first) && !/agents: put on/.test(logged), "filled a second time, nothing changes", await filled());

  console.log("\n-- AGENTBOOK_AGENT_RULE=log");
  await stop();
  await start({ AGENTBOOK_AGENT_RULE: "log" });
  check(await reads(made.page), "nothing is refused");
  check(await until(() => /would|wouldn't/.test(logged) && logged.includes(made.page), 3000), "and the log says what would have been", logged.slice(-600));

  // One that came from another page of hers before this one knew its machine, by the machine and its id there.
  await stop();
  sql(db).prepare("insert into peers (name, machine, added) values ('edmac', 'm-ed', ?)").run(new Date().toISOString());
  strip("pages", alone, (x) => (x.agents = [{ agent: "?m-ed/codex", at: new Date().toISOString(), by: "ed" }]));
  closeSql();
  await start();
  const byMachine = [await onIt("pages", alone), (await pick("olga", { agent: edsCodex, remove: true }, alone)).status, await onIt("pages", alone)];
  check(byMachine[0] === `${edsCodex}:comment` && byMachine[1] === 200 && byMachine[2] === "", "listed by its machine, an agent shows with no more than ed may, and is taken off as any other", byMachine);
} catch (e) {
  check(false, `crashed: ${(e as Error).stack}`);
} finally {
  over = true;
  server!.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
