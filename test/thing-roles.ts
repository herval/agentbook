#!/usr/bin/env node
// What each role on a group, a task and a thread lets someone do (plugin/shared/roles.ts, server/core/may.ts's groupMay and
// taskMay, server/core/follows.ts's threadMay): a Viewer sees it, an Editor changes it, an Owner decides who's on it, who
// sees it and whether it's put away, and only whoever made it can't be taken off. On a thread, a Commenter's words wait
// for its owner and an Editor's go to its agent as they come, marked as theirs; and Full access and Editors don't mix.
// (Pages and docs: roles.ts. Agents' own roles: agents-on.ts. In a browser: sharing-ui.ts.)
// Run: node test/thing-roles.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || !more ? "" : `\n      ${more}`}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 10e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(80);
  }
  return null;
};

/* ---------- the server, as several people and their agents ---------- */

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-thing-roles-"));
const PORT = testPort(7800, 10);
const SETUP = "thing-roles-setup-token";
const BASE = `http://127.0.0.1:${PORT}`;
const env = { PATH: process.env.PATH, HOME, AGENTBOOK_SERVER_HOME: path.join(HOME, "server"), AGENTBOOK_SERVER_PORT: String(PORT), AGENTBOOK_SERVER_HOST: "127.0.0.1", AGENTBOOK_TEST_PEOPLE: SETUP };
const server = spawnTied(path.join(REPO, "bin", "agentbook-server"), [], { env, stdio: ["ignore", "ignore", "pipe"] });
let serverErr = "";
server.stderr.on("data", (d) => (serverErr += d));
const jar: Record<string, string> = {};
type Got = { status: number; json: Json; text: string };
async function call(who: string, method: string, p: string, body?: unknown): Promise<Got> {
  const raw = body instanceof Uint8Array;
  const r = await fetch(BASE + p, { method, headers: { ...(jar[who] ? { cookie: jar[who] } : {}), ...(body === undefined ? {} : { "content-type": raw ? "application/octet-stream" : "application/json" }) }, body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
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
// A machine of `who`'s, logged in with a code they approve: what it sends and asks, with its token. Until it listens, it
// counts as off, and what's sent to it waits there.
let over = false;
async function machine(who: string) {
  const start = (await post("", "/api/devices/start", { name: `${who}mac` })).json;
  await post(who, "/api/devices/approve", { code: start.code });
  const token = (await get("", `/api/devices/poll?poll=${encodeURIComponent(start.poll)}`)).json.token;
  const auth = { authorization: `Bearer ${token}` };
  let seq = 0;
  const json = (r: Response) => r.json().catch(() => ({})) as Promise<Json>;
  const ops = (list: [string, object][]) => fetch(`${BASE}/api/cli/ops`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ ops: list.map(([kind, args]) => ({ kind, seq: ++seq, at: new Date().toISOString(), args })) }) }).then(json);
  await ops([
    ["agent.hello", { agent: "claude", agent_name: "Claude", kind: "claude-code" }],
    ["post.hello", { proc: `${who}-proc`, session_id: `${who}-thread`, agent: "claude", agent_name: "Claude", kind: "claude-code", label: `${who}s`, prompt: `SECRET-${who} thread` }],
  ]);
  // What's sent to it, taken as it comes and answered, as a machine that's on does: from when it's first asked for.
  const sent: Json[] = [];
  let on: Promise<void> | null = null;
  const take = async () => {
    while (!over) {
      const { commands = [] } = await fetch(`${BASE}/api/cli/commands?wait=5`, { headers: auth }).then(json).catch(() => ({}) as Json);
      for (const c of commands as Json[]) {
        sent.push(c);
        await fetch(`${BASE}/api/cli/results`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ cid: c.cid, result: { ok: true, ...(c.args?.lid ? { lid: c.args.lid } : {}) } }) }).catch(() => null);
      }
    }
  };
  return {
    ops,
    sent,
    listen: () => void (on ||= take()),
    ask: (what: string, body: object, from: object = { post: `${who}-thread` }) => fetch(`${BASE}/api/cli/ask/${what}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ agent: "claude", ...from, ...body }) }).then(json),
  };
}

// olga makes one of each, and puts three people on them; kim, a contact of hers too, is on none.
const ON: [string, string | null][] = [["kim", null], ["vic", "view"], ["ed", "edit"], ["ona", "own"], ["olga", "manage"]];
const RANK: Record<string, number> = { view: 1, comment: 2, edit: 3, own: 4, manage: 5 };

try {
  const up = await until(async () => (await fetch(`${BASE}/api/health`).catch(() => null))?.ok);
  check(!!up, "agentbook-server starts", serverErr.slice(-400));
  for (const who of ["olga", "ona", "ed", "cam", "vic", "kim"]) await post(who, "/api/auth/test-person", { test: SETUP, username: who, display_name: who[0].toUpperCase() + who.slice(1) });
  for (const who of ["ona", "ed", "cam", "vic", "kim"]) {
    await post(who, "/api/people/olga/contact", { act: "ask" });
    await post("olga", `/api/people/${who}/contact`, { act: "yes" });
  }
  const mac = await machine("olga");
  const edmac = await machine("ed");
  mac.listen();
  edmac.listen();
  const group = (await post("olga", "/api/groups", { name: "Checkout" })).json.id as string;
  const task = (await post("olga", "/api/tasks", { text: "Check the totals" })).json.id as string;
  const G = `/api/groups/${group}`;
  const T = `/api/tasks/${task}`;
  check(group && task, "olga has a group and a task");
  // Who may, of everyone: each tries, the weakest first, and only those with the role it needs get through.
  const tries = async (label: string, need: string, act: (who: string) => Promise<Got>, ok = 200) => {
    const wrong: string[] = [];
    for (const [who, may] of ON) {
      const r = await act(who);
      const can = !!may && RANK[may] >= RANK[need];
      if (can !== (r.status === ok)) wrong.push(`${who} (${may || "not on it"}): ${r.status} ${r.text.slice(0, 160)}`);
    }
    check(!wrong.length, label, wrong.join("\n      "));
  };

  // ---------- a group and a task ----------
  for (const [what, at, people] of [["group", G, "members"], ["task", T, "people"]] as const) {
    console.log(`\n-- a ${what}`);
    const put = (who: string, user: string, more: Json = {}) => post(who, `${at}/${people}`, { user, ...more });
    const rows = async (): Promise<Json[]> => ((r) => (what === "group" ? r.members : r.task.people) || [])((await get("olga", at)).json);
    const roleIn = async (user: string) => (await rows()).find((x) => x.user === user)?.role || ((await rows()).some((x) => x.user === user) ? "edit" : null);
    const puts = [await put("olga", "vic", { role: "view" }), await put("olga", "ed"), await put("olga", "ona", { role: "own" })];
    check(puts.every((r) => r.status === 200) && (await roleIn("vic")) === "view" && (await roleIn("ed")) === "edit" && (await roleIn("ona")) === "own", "a Viewer, an Editor (as with no role said), and an Owner", JSON.stringify(await rows()));
    for (const role of ["comment", "boss", "manage"]) check((await put("olga", "vic", { role })).status === 400, `${role} isn't a role there`);
    const seen = await Promise.all(ON.slice(1).map(([who]) => get(who, at)));
    check(seen.every((r) => r.status === 200) && (await get("kim", at)).status === 404, "everyone on it sees it, and nobody else", seen.map((r) => r.status).join());
    await tries("an Editor changes it, a Viewer doesn't", "edit", (who) => (what === "group" ? post(who, at, { brief: `By ${who}` }) : post(who, at, { note: `By ${who}` })));
    const no = await (what === "group" ? post("vic", at, { brief: "x" }) : post("vic", at, { note: "x" }));
    check(no.status === 403 && no.json.error === "You're a Viewer here, so you can't make changes.", "who's told why", no.text);
    if (what === "group") {
      await tries("its Broadcast is an Editor's to write on", "edit", (who) => post(who, `${at}/notes`, { text: `From ${who}` }));
      await tries("and so is putting a file in it", "edit", (who) => post(who, `${at}/files`, { path: `${who}.md`, text: "hi" }));
    } else await tries("and ticks it", "edit", (who) => post(who, `${at}/done`, { done: who !== "olga" }));
    await tries("who's on it is an Owner's to change", "own", (who) => put(who, "cam", { role: "view" }));
    await tries("who sees it, too", "own", (who) => post(who, `${at}/visibility`, { visibility: "private" }));
    const denied = await put("ed", "kim", {});
    check(denied.status === 403 && denied.json.error === "You're an Editor here. An Owner can do that.", "and an Editor is told whose it is", denied.text);
    check((await put("ona", "ed", { role: "view" })).status === 200 && (await roleIn("ed")) === "view" && (await put("ona", "ed", { role: "edit" })).status === 200, "an Owner gives someone another role");
    check((await put("ona", "olga", { remove: true })).status >= 400 && (await put("ona", "olga", { role: "view" })).status >= 400, "but not whoever made it, who stays");
    check((await put("ona", "cam", { remove: true })).status === 200 && (await roleIn("cam")) === null, "and takes someone off");
    const own = await get("ona", at);
    check((what === "group" ? own.json.role : own.json.task.role) === "own", "each is told their own role", own.text.slice(0, 300));
  }
  await tries("a group is put away and brought back by its Owners", "own", (who) => post(who, `${G}/archive`, { archived: false }));
  const gone = [await post("ed", `${T}/delete`), await post("ona", `${T}/delete`), await get("olga", T)];
  check(gone.map((r) => r.status).join() === "403,200,404", "a task is deleted by its Owners", gone.map((r) => r.text).join(" "));
  check((await post("vic", `${G}/threads`, { post: "ed-thread" })).status === 404 && (await post("ed", `${G}/threads`, { post: "ed-thread" })).status === 200, "an Editor puts a thread of theirs in the group");
  check((await post("ona", `${G}/threads`, { post: "ed-thread", remove: true })).status === 200, "and an Owner takes it out");

  // ---------- a thread ----------
  console.log("\n-- a thread");
  const THREAD = "olga-thread";
  const put = (who: string, user: string, more: Json = {}) => post(who, `/api/threads/${THREAD}/people`, { user, ...more });
  const say = (who: string, text: string) => post(who, `/api/sessions/${THREAD}/messages`, { text });
  const at = `/api/q/thread/${THREAD}?n=1`;
  const seen = async (who: string): Promise<Json> => (await get(who, at)).json.records?.[`thread:${THREAD}`];
  const heard = (words: string) => mac.sent.filter((c) => c.kind === "post.deliver" && String(c.args?.text).includes(words));
  const first = await put("olga", "cam");
  check(first.status === 200 && first.json.people.find((x: Json) => x.user === "cam")?.role === "comment", "put on a thread with no role said, someone is a Commenter", first.text);
  check((await put("olga", "vic", { role: "view" })).status === 200 && (await put("olga", "ed", { role: "edit" })).status === 200 && (await put("olga", "ona", { role: "own" })).status === 200, "or a Viewer, an Editor, an Owner");
  check((await seen("ed"))?.role === "edit" && (await seen("vic"))?.role === "view" && (await get("kim", at)).status === 404, "each sees it, and is told their role", JSON.stringify([(await seen("ed"))?.role, (await seen("vic"))?.role]));
  check((await say("vic", "from-vic")).status === 403 && (await say("cam", "from-cam")).status === 403 && [403, 404].includes((await say("kim", "from-kim")).status), "a Viewer and a Commenter don't message its agent");
  const went = await say("ed", "Run the import again, from-ed");
  check(went.status === 200 && !!(await until(async () => heard("from-ed").length)), "an Editor does, and the agent gets it at once", JSON.stringify([went.text, mac.sent.map((c) => c.kind)]));
  const got = String(heard("from-ed")[0]?.args?.text || "");
  check(/@ed\b/.test(got) && /Editor/.test(got) && /Olga/.test(got) && heard("from-ed")[0]?.args?.own === "", "marked as theirs, not its owner's, with the role that lets them", got);
  check((await say("ona", "from-ona")).status === 200 && !!(await until(async () => heard("from-ona").length)), "and so does an Owner");
  check(!heard("from-vic").length && !heard("from-cam").length, "nothing of the others' got there");
  // What stays its owner's.
  check((await post("ona", `/api/sessions/${THREAD}/flag`, { hidden: true })).status === 403, "hiding it from the feed stays its creator's");
  check((await put("ed", "kim")).status === 403 && (await put("ona", "kim", { role: "view" })).status === 200 && (await put("ona", "kim", { remove: true })).status === 200, "an Owner puts people on it, and an Editor doesn't");
  check((await post("ed", `/api/sessions/${THREAD}/visibility`, { visibility: "public" })).status === 403 && (await post("ona", `/api/sessions/${THREAD}/visibility`, { visibility: "private" })).status === 200, "nor says who sees it");
  check((await post("ed", `/api/sessions/${THREAD}/flag`, { archived: true })).status === 403 && (await post("ona", `/api/sessions/${THREAD}/flag`, { archived: true })).status === 200 && (await post("ona", `/api/sessions/${THREAD}/flag`, { archived: false })).status === 200, "nor archives it");
  // Full access.
  const full = await post("olga", `/api/sessions/${THREAD}/mode`, { mode: "full" });
  check(full.status >= 400 && /@ed and @ona can message this agent/.test(full.json.error), "its agent doesn't go into Full access while someone else can message it", full.text);
  // Taken back.
  check((await put("olga", "ed", { role: "comment" })).status === 200 && (await say("ed", "again-ed")).status === 403 && !heard("again-ed").length, "made a Commenter, an Editor messages it no more");
  check((await put("olga", "ona", { remove: true })).status === 200 && (await get("ona", at)).status === 404, "and off it, an Owner doesn't see it");

  // A thread of a person's own has no agent to message: no Editors.
  const talk = (await post("olga", "/api/talks", { text: "Who takes the launch?" })).json.id as string;
  const inTalk = (user: string, role: string) => post("olga", `/api/threads/${talk}/people`, { user, role });
  check((await inTalk("ed", "edit")).status === 400 && (await inTalk("ona", "own")).status === 200 && (await inTalk("cam", "comment")).status === 200, "a thread of her own has Viewers, Commenters and Owners, and no Editors");
  check((await post("cam", `/api/talks/${talk}`, { title: "Cam's" })).status === 403 && (await post("ona", `/api/talks/${talk}`, { title: "Launch" })).status === 200, "which an Owner renames");
} catch (e) {
  check(false, `crashed: ${(e as Error).stack}`);
} finally {
  over = true;
  server.kill("SIGTERM");
  await sleep(300);
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
