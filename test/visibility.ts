#!/usr/bin/env node
// Who sees what: only the owner and the people they share a thing with, on a thread (an agent's, and one of your own), an
// agent (the people each thread it starts from then on starts with), a page, a group and a task; a workspace and a worktree
// are their owner's alone. oscar owns them all; alice is his contact, bob isn't until the end, and someone signed out.
// Following is only what's in your feed. Run: node test/visibility.ts

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { detailFor, groupFor, type MachineView, pageFor, viewFor } from "../server/policy.ts";
import { isLevel, levelOf, storedLevel } from "../plugin/shared/visibility.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-visibility-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5000, 50);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CODEX_BIN: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-codex-cli.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), GIT_ALLOW_PROTOCOL: "file" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
type Person = ReturnType<typeof as>;
const sees = async (who: Person, id: string) => (await who.get(`/api/sessions/${encodeURIComponent(id)}`)).status === 200;
const keys = (r: Json) => Object.keys(r.records || {});
// On their main feed: what reaches them (feed=1), not every thread they may see.
const inFeed = async (who: Person, id: string) => ((await who.get("/api/q/feed?feed=1&n=100")).list || []).includes(`thread:${id}`);
const shows = async (who: Person, p: string) => (await who.get(p)).status === 200;

// ---------- the rule, on its own ----------
{
  check(isLevel("public") && isLevel("private") && !isLevel("followers") && levelOf("nope") === "private" && storedLevel("followers") === "public" && storedLevel(undefined) === null, "an old level still reads as one: private or public, and followers as public");
  const at = "2026-10-30T10:00:00Z";
  const view: MachineView = { seq: 1, agents: [{ id: "claude", name: "Claude", kind: "claude-code", glyph: "C", visibility: "public", created: at }, { id: "codex", name: "Codex", kind: "codex", glyph: "X", created: at }], sessions: ["p1", "p2"].map((id) => ({ id, agent: "claude", title: id, visibility: "public" as const, messages: [] })), pages: [] };
  const none = viewFor(view, false, "oscar", "alice");
  check(!none.sessions.length && !none.agents.length, "what was public shows to nobody who isn't on it, its agent neither");
  const on = viewFor(view, false, "oscar", "alice", (id) => (id === "p1" ? true : undefined));
  check(on.sessions.map((x) => x.id).join() === "p1" && on.sessions[0].agent === null && !on.agents.length, "someone on one thread sees that one, and not which agent writes it");
  const named = viewFor(view, false, "oscar", "alice", (id) => (id === "p1" ? true : undefined), (id) => id === "claude");
  check(named.sessions[0].agent === "claude" && named.agents.map((a) => a.id).join() === "claude", "on the agent too, they see which: it, and no other of his");
  // A pipeline's run says what the step at work does, which has a thread of its own that isn't theirs.
  const doing = { steps: 2, step: { id: "s1", title: "Read notes/salaries.md", path: "/home/oscar/notes/salaries.md" } };
  const visit = { stage: "pay", started: at, decisions: [] }, error = "Claude Payroll isn't active on this machine.";
  const pipeline = { name: "Payday", status: "failed", stages: [], visits: [{ ...visit, error: "The bank is closed.", told: true }, { ...visit, error }], error };
  const sessions = view.sessions.map((x) => (x.id === "p1" ? { ...x, pipeline } : x));
  const { live } = viewFor({ ...view, sessions, live: { p1: doing, p2: doing } } as unknown as MachineView, false, "oscar", "alice", () => true);
  const [ofRun, ofThread] = sessions.map((x) => detailFor({ ...x, live: doing } as never, false, "oscar"));
  check(JSON.stringify([ofRun.pipeline.visits.map((v) => v.error), ofRun.pipeline.error]) === '[["The bank is closed.","Ended without a result."],"Ended without a result."]', "nor why its machine ended a step, only what the step's agent said of that");
  check(!live.p1 && !ofRun.live && !!live.p2 && !!ofThread.live, "someone on a pipeline's run isn't told what the step at work is doing, as they are on another thread");
  const g = { id: "g1", name: "Platform", owner: "u1", visibility: "public" as const, emoji: "", brief: "", brief_by: null, brief_at: null, by: null, members: [], created: at, updated: at, archived: null, agents: [], posts: 0 };
  const someone = { owner: false, ownerName: "oscar" };
  check(!groupFor(g, someone) && groupFor(g, { ...someone, person: true, role: "view" })?.name === "Platform", "a group shows to the people in it alone, whatever its level was");
  const page = { id: "pg", title: "Costs", emoji: "", color: null, about: "", by: { user: "u1" }, contributors: [{ user: "alice", at }], version: 1, created: at, updated: at, archived: null, visibility: "public" as const, widgets: [] };
  check(!pageFor(page, false, "oscar", null) && !pageFor(page, false, "oscar", "bob") && pageFor(page, false, "oscar", "alice")?.id === "pg", "and a page to the people on it");
}

const server = spawnAgentbook({ env, stdio: "ignore" });
try {
  // Up to half a minute: on a full run (test/all.ts) ten tests start their agentbooks at once, and five seconds
  // wasn't always enough.
  for (const end = Date.now() + 30e3; Date.now() < end; ) {
    try {
      if ((await fetch(URL + "/api/health")).ok) break;
    } catch {}
    await sleep(100);
  }
  const oscar = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  const join = async (username) => as((await req("POST", "/api/auth/test-person", { body: { username } })).cookie);
  const alice = await join("alice");
  const bob = await join("bob");
  const nobody = as(null);

  // oscar's two threads of his agent Claude: wren (a step) and kite.
  const transcript = path.join(HOME, "t-a.jsonl");
  fs.writeFileSync(transcript, JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls", description: "List the app" } }] } }) + "\n");
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "wren", agent: "Claude", session_id: "sess-a", cwd: project, transcript } });
  await req("POST", "/api/procs/box-1/post", { body: { title: "Fix the importer" } });
  await req("POST", "/api/procs/box-1/messages", { body: { from: "agent", text: "Working on the importer." } });
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "sess-b", cwd: project } });
  await req("POST", "/api/procs/box-2/post", { body: { title: "Rotate the keys" } });
  // The page's answer without its records (not ready yet) is asked again, not a crash.
  await until(async () => (await stateOf(oscar.get)).sessions?.filter((s) => s.id === "sess-a" || s.id === "sess-b").length === 2);
  // What Claude Code's hooks say of a session.
  const hook = (event: string, input: Json, more: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [path.join(PLUGIN, "hooks", "hook.ts"), event], { input: JSON.stringify({ ...input }), env: { ...env, AGENTBOOK_URL: URL, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_PID: "8104", ...more }, encoding: "utf8", timeout: 15000 });
  const put = (id: string, user: string, more: Json = {}) => oscar.post(`/api/threads/${id}/people`, { user, ...more });
  check((await oscar.post("/api/agents/claude/visibility", { visibility: "public" })).status === 404 && (await oscar.post("/api/sessions/sess-a/visibility", { visibility: "public" })).status === 404, "nothing is made public: no route does that any more");

  // ---------- contacts ----------
  check(!(await sees(alice, "sess-a")) && (await alice.get("/api/agents/claude")).status === 404, "before alice is his contact, his thread and agent aren't there for her");
  check((await alice.post("/api/agents/claude/follow", { follow: true })).status === 404, "nor can she follow his agent");
  const asked = await alice.post("/api/people/oscar/contact", { act: "ask", note: "We met at the meetup" });
  check(asked.status === 200 && asked.contact?.asked && !asked.contact.contact && !(await sees(alice, "sess-a")), "alice asks to be his contact: nothing yet");
  check((await alice.post("/api/people/oscar/contact", { act: "yes" })).status === 409, "she can't say yes to her own ask");
  const his = await oscar.get("/api/contacts");
  check(his.asks?.some((a) => a.user === "alice" && !a.yours && a.note === "We met at the meetup"), "oscar's Contacts has her ask, with what she said");
  const yes = await oscar.post("/api/people/alice/contact", { act: "yes" });
  check(yes.status === 200 && yes.contact?.contact && yes.contact.following, "he says yes: they're contacts, and he follows her from the start");
  check((await oscar.get("/api/contacts")).contacts?.some((c) => c.user === "alice" && c.following) && !(await oscar.get("/api/contacts")).asks?.length, "she's among his contacts, and the ask is gone");

  check(!(await sees(alice, "sess-a")) && (await alice.get("/api/agents/claude")).status === 404, "being his contact shows her nothing of his");

  // ---------- an agent: who its new threads start with ----------
  check((await alice.post("/api/agents/claude/people", { user: "alice" })).status === 404 && (await oscar.post("/api/agents/claude/people", { user: "bob" })).status === 409, "only its owner shares an agent, and only with a contact");
  check((await oscar.post("/api/agents/claude/people", { user: "oscar" })).status === 400 && (await oscar.post("/api/agents/claude/people", { user: "alice", role: "boss" })).status === 400, "not with himself, and as one of the roles");
  const shared = await oscar.post("/api/agents/claude/people", { user: "@alice" });
  check(shared.status === 200 && shared.people?.map((p) => `${p.user}:${p.role}`).join() === "alice:comment", "oscar shares Claude with alice: a Commenter, as none was said");
  check((await oscar.get("/api/agents/claude")).agent?.people?.[0]?.user === "alice" && (await stateOf(oscar.get)).agents?.find((a) => a.id === "claude")?.people?.length === 1, "its page and its row say so");
  const profile = await alice.get("/api/agents/claude");
  check(profile.status === 200 && !("people" in (profile.agent || {})) && (await bob.get("/api/agents/claude")).status === 404, "she sees its profile, without who else is on it; bob doesn't");
  check(!(await sees(alice, "sess-a")) && !(await sees(alice, "sess-b")), "the threads it already had stay as they were");
  const hello = async (n: number, title: string) => {
    await req("POST", "/api/hello", { body: { proc: `box-${n}`, label: `finch${n}`, agent: "Claude", session_id: `sess-${n}`, cwd: project } });
    await req("POST", `/api/procs/box-${n}/post`, { body: { title } });
  };
  await hello(3, "Draft the release notes");
  check(await until(() => sees(alice, "sess-3")) && !(await sees(bob, "sess-3")), "a thread it starts now starts with her on it");
  check((await alice.get("/api/sessions/sess-3")).role === "comment" && (await oscar.get("/api/sessions/sess-3")).people?.map((p) => p.user).join() === "alice", "as the Commenter she is, and its own list says so");
  await put("sess-3", "alice", { remove: true });
  await req("POST", "/api/hello", { body: { proc: "box-3", label: "finch3", agent: "Claude", session_id: "sess-3", cwd: project } });
  await sleep(300);
  check(!(await sees(alice, "sess-3")), "taken off that one, she stays off when its session says hello again");
  await oscar.post("/api/agents/claude/people", { user: "alice", role: "view" });
  await hello(4, "Read the logs");
  check((await until(async () => (await alice.get("/api/sessions/sess-4")).role)) === "view", "her role on the agent is hers on what it starts next");
  check((await oscar.post("/api/agents/claude/people", { user: "alice", remove: true })).people?.length === 0 && (await sees(alice, "sess-4")) && (await alice.get("/api/agents/claude")).status === 404, "taken off the agent, she keeps the thread she's on, and not the agent");
  await hello(5, "Clean up");
  await sleep(300);
  check(!(await sees(alice, "sess-5")), "and what it starts next starts without her");

  // ---------- starting a thread with people picked ----------
  const launched = async (people: unknown, more: Json = {}) => oscar.post("/api/launch", { agent: "claude", root: project, prompt: "Look at the importer", worktree: false, people, ...more });
  check((await launched([{ user: "bob" }])).status === 409 && (await launched("alice")).status === 400 && (await launched([{ user: "alice", role: "boss" }])).status === 400, "a start shares with contacts alone, by a role there is");
  check((await launched([{ user: "alice", role: "edit" }])).status === 400, "and a thread has no Editors");
  await oscar.post("/api/agents/claude/people", { user: "alice" });
  // A start's session says hello through Claude Code's hooks, with the start it's of.
  const starts = async (id: string, people: unknown, prompt: string) => {
    fs.writeFileSync(path.join(FAKE, "next.txt"), id);
    const r = await launched(people, { prompt });
    hook("SessionStart", { session_id: id, cwd: project, source: "startup" }, { AGENTBOOK_LAUNCH_ID: r.lid, AGENTBOOK_PID: "8105" });
    return r.status === 200 && !!(await until(async () => (await stateOf(oscar.get)).sessions?.some((x) => x.id === id)));
  };
  const alone = await starts("sess-6", [], "Look at the importer");
  await sleep(300);
  check(alone && !(await sees(alice, "sess-6")), "started with nobody picked, it's oscar's alone, though its agent is shared with her");
  check((await starts("sess-7", undefined, "Look again")) && (await until(() => sees(alice, "sess-7"))), "started with nothing said of who, it starts with its agent's people");
  await oscar.post("/api/agents/claude/people", { user: "alice", remove: true });
  check((await starts("sess-8", [{ user: "alice", role: "view" }], "Check the totals")) && (await until(async () => (await alice.get("/api/sessions/sess-8")).role)) === "view", "with alice picked as a Viewer, it starts with her on it");

  // ---------- pulling one from the cloud with people picked ----------
  const pulled = async (ref: string, people?: unknown) => oscar.post("/api/cloud/pull", { ref, root: project, people });
  check((await pulled("https://claude.ai/code/session_01AAA", [{ user: "bob" }])).status === 409, "a pull shares with contacts alone too");
  await oscar.post("/api/agents/claude/people", { user: "alice" });
  const teleports = async (id: string, people?: unknown) => {
    const r = await pulled(`https://claude.ai/code/session_01${id}`, people);
    hook("SessionStart", { session_id: id, cwd: project, source: "startup" }, { AGENTBOOK_LAUNCH_ID: r.lid, AGENTBOOK_PID: "8106" });
    return r.status === 200 && !!(await until(async () => (await stateOf(oscar.get)).sessions?.some((x) => x.id === id)));
  };
  const aloneToo = await teleports("sess-p1", []);
  await sleep(300);
  check(aloneToo && !(await sees(alice, "sess-p1")), "a claude.ai session pulled with nobody picked is oscar's alone, though Claude is shared with her");
  check((await teleports("sess-p2")) && (await until(() => sees(alice, "sess-p2"))), "pulled with nothing said of who, it has its agent's people");
  await oscar.post("/api/agents/claude/people", { user: "alice", remove: true });
  check((await teleports("sess-p3", [{ user: "alice", role: "view" }])) && (await until(async () => (await alice.get("/api/sessions/sess-p3")).role)) === "view", "with alice picked as a Viewer, it comes with her on it");
  const TASK = "task_e_0123456789abcdef";
  const cloudTask = await pulled(TASK, [{ user: "alice", role: "view" }]);
  check(cloudTask.kind === "codex" && (await until(async () => (await alice.get(`/api/sessions/${TASK}`)).role)) === "view", `so does a Codex Cloud task (${JSON.stringify(cloudTask).slice(0, 200)})`);
  await put(TASK, "alice", { remove: true });
  // By its link in other words: the gate takes the same pull twice in a row for a mistake.
  check(!(await sees(alice, TASK)) && (await pulled(`https://chatgpt.com/codex/tasks/${TASK}`)).status === 200 && !(await sees(alice, TASK)), "pulled again with nothing said, one that's here keeps who's on it");
  check((await pulled(`https://chatgpt.com/codex/tasks/${TASK}?again`, [{ user: "alice" }])).status === 200 && (await until(async () => (await alice.get(`/api/sessions/${TASK}`)).role)) === "comment", "and with alice picked, she's on it");

  // ---------- someone on a thread ----------
  check((await put("sess-a", "alice")).people?.map((p) => p.user).join() === "alice", "oscar shares wren's thread with her");
  check((await sees(alice, "sess-a")) && (await inFeed(alice, "sess-a")), "now she sees it, in her feed too");
  const detail = await alice.get("/api/sessions/sess-a");
  check(detail.mine === false && !("public" in detail) && detail.messages?.some((m) => m.text === "Working on the importer.") && !detail.cwd && !detail.transcript, "its conversation, not where it runs");
  check(!(await sees(bob, "sess-a")) && !(await inFeed(bob, "sess-a")) && !(await sees(nobody, "sess-a")), "bob, who isn't his contact, doesn't; nor someone signed out");
  check(!(await sees(alice, "sess-b")), "nor does she see his other thread");
  check(await shows(alice, "/api/sessions/sess-a/steps"), "and its steps: whoever sees a thread sees its work");
  check(!(await shows(bob, "/api/sessions/sess-a/steps")), "not bob");
  check((await alice.post("/api/sessions/sess-a/messages", { text: "hi" })).status !== 200, "commenting isn't steering it");
  check((await alice.get("/api/agents/claude")).status === 404, "a thread of an agent's shows her none of the agent");
  const told = (await req("GET", "/api/procs/box-1/context")).text || "";
  check(told.includes("Who sees this thread: only oscar; and @alice, whom oscar put on it, sees it with its steps and files"), "the thread is told who sees it");

  // ---------- following is the feed alone ----------
  await oscar.post("/api/agents/claude/people", { user: "alice" });
  check((await oscar.post("/api/agents/claude/follow", { follow: true })).status === 400 && (await alice.post("/api/agents/claude/follow", { follow: "yes" })).status === 400, "nobody follows their own agent, and following is on, off or as you follow its owner");
  const off = await alice.post("/api/agents/claude/follow", { follow: false });
  check(off.status === 200 && off.follow?.on === false && off.follow.set === "off", "alice turns Claude off");
  check((await sees(alice, "sess-a")) && !(await inFeed(alice, "sess-a")), "she still sees its thread, out of her feed");
  const back = await alice.post("/api/agents/claude/follow", { follow: null });
  check(back.follow?.on === true && back.follow.set === null && (await inFeed(alice, "sess-a")), "as she follows oscar again: back in her feed");
  check((await alice.post("/api/people/oscar/follow", { follow: false })).contact?.following === false && !(await inFeed(alice, "sess-a")) && (await sees(alice, "sess-a")), "she stops following oscar: out of her feed, still hers to see");
  check((await alice.post("/api/agents/claude/follow", { follow: true })).follow?.on === true && (await inFeed(alice, "sess-a")), "following Claude alone puts its threads back");
  check((await bob.post("/api/people/oscar/follow", { follow: true })).status === 409, "bob can't follow someone who isn't his contact");
  await alice.post("/api/agents/claude/follow", { follow: null });
  await alice.post("/api/people/oscar/follow", { follow: true });

  // ---------- a thread of your own (talk) ----------
  const talk = await oscar.post("/api/talks", { text: "Why did signups drop Tuesday?", people: [{ user: "alice" }] });
  check(talk.status === 200 && (await until(async () => (await alice.get(`/api/q/thread/${talk.id}?n=5`)).records?.[`thread:${talk.id}`]))?.mine === false, "a thread of his own, sent to no agent, started with alice on it: she reads it");
  check(await inFeed(alice, talk.id), "on her feed");
  check((await bob.get(`/api/q/thread/${talk.id}?n=5`)).status === 404 && !keys(await bob.get("/api/q/feed?filter=all&n=100")).includes(`thread:${talk.id}`), "bob doesn't");
  check((await alice.post(`/api/talks/${talk.id}/messages`, { text: "hi" })).status !== 200, "and only oscar writes in it");
  check((await oscar.post("/api/talks", { text: "x", people: [{ user: "bob" }] })).status === 409 && (await oscar.post("/api/talks", { text: "x", people: [{ user: "alice", role: "edit" }] })).status === 400, "nor does it start with someone who isn't his contact, or an Editor, as it has no agent to message");

  // ---------- a page, a group, a task ----------
  const page = (await oscar.post("/api/pages", { title: "Cloud costs", emoji: "💸" })).id;
  check(!(await shows(alice, `/api/pages/${page}`)) && (await oscar.post(`/api/pages/${page}/visibility`, { visibility: "public" })).status === 404, "a new page is his alone, and isn't made public");
  check((await oscar.post(`/api/pages/${page}/contributors`, { user: "alice", role: "view" })).status === 200 && (await shows(alice, `/api/pages/${page}`)) && !(await shows(bob, `/api/pages/${page}`)) && !(await shows(nobody, `/api/pages/${page}`)), "with alice on it: she sees it, bob doesn't, nor someone signed out");
  check((await stateOf(alice.get)).pages?.some((p) => p.id === page), "it's among the pages she sees");

  const group = (await oscar.post("/api/groups", { name: "Platform", emoji: "🧱" })).id;
  check(!(await shows(alice, `/api/groups/${group}`)) && (await oscar.post(`/api/groups/${group}/visibility`, { visibility: "public" })).status === 404, "a new group too");
  check((await oscar.post(`/api/groups/${group}/members`, { user: "alice" })).status === 200 && (await shows(alice, `/api/groups/${group}`)) && !(await shows(bob, `/api/groups/${group}`)), "with alice in it: she sees the group, bob doesn't");

  const task = (await oscar.post("/api/tasks", { text: "Ship the importer" })).id;
  check(!(await shows(alice, `/api/tasks/${task}`)) && (await oscar.post(`/api/tasks/${task}/visibility`, { visibility: "public" })).status === 404, "and a new task");
  check((await oscar.post(`/api/tasks/${task}/people`, { user: "alice", role: "view" })).status === 200 && (await shows(alice, `/api/tasks/${task}`)) && !(await shows(bob, `/api/tasks/${task}`)), "with alice on it: she sees the task, bob doesn't");
  check((await alice.post(`/api/tasks/${task}/done`)).status !== 200, "seeing it isn't ticking it off");

  // ---------- a workspace and its worktrees ----------
  const repo = path.join(HOME, "dev", "ledger");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  const tree = path.join(repo, ".claude", "worktrees", "fix-totals");
  git(repo, "worktree", "add", "-q", "-b", "fix-totals", tree);
  fs.writeFileSync(path.join(tree, "totals.js"), "export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n");
  git(tree, "add", ".");
  git(tree, "commit", "-qm", "Fix the totals");
  const other = path.join(repo, ".claude", "worktrees", "rotate-keys");
  git(repo, "worktree", "add", "-q", "-b", "rotate-keys", other);
  fs.writeFileSync(path.join(other, "keys.js"), "export const keys = [];\n");
  git(other, "add", ".");
  git(other, "commit", "-qm", "Rotate the keys");
  // A thread that ran in the worktree: its machine reads the folder's branches.
  hook("SessionStart", { session_id: "sess-d", cwd: tree, source: "startup" });
  hook("UserPromptSubmit", { session_id: "sess-d", cwd: tree, prompt: "Fix the totals" });
  hook("SessionEnd", { session_id: "sess-d", cwd: tree, reason: "other" });
  await until(async () => (await stateOf(oscar.get)).sessions.some((x) => x.id === "sess-d"));
  const made = await oscar.post("/api/workspaces", { folder: { path: fs.realpathSync(repo) }, name: "ledger" }); // as the machine lists it
  const W = made.id;
  check(made.status === 200 && W, "oscar adds the repo's folder as a workspace");
  const inState = async (who: Person) => (await stateOf(who.get)).workspaces?.some((w) => w.id === W);
  check((await inState(oscar)) && !(await inState(alice)) && !(await inState(bob)), "it's among his, and nobody else's to see");
  check((await oscar.post(`/api/workspaces/${W}/visibility`, { visibility: "public" })).status === 404 && !("workspaces" in (await alice.get("/api/people/oscar"))), "nor made public, or on his profile");

  // ---------- people on a thread ----------
  check((await oscar.post("/api/threads/sess-b/people", { user: "bob" })).status === 409, "oscar can't put bob on a thread: only a contact goes on something");
  check((await alice.post("/api/threads/sess-b/people", { user: "alice" })).status === 404, "and nobody but its owner puts people on it");
  await bob.post("/api/people/oscar/contact", { act: "ask" });
  check((await oscar.post("/api/people/bob/contact", { act: "no" })).status === 200 && !(await oscar.get("/api/contacts")).asks?.length && !(await sees(bob, "sess-a")), "oscar says no to bob: no contact, the ask gone");
  await bob.post("/api/people/oscar/contact", { act: "ask" });
  check((await bob.post("/api/people/oscar/contact", { act: "take_back" })).status === 200 && !(await oscar.get("/api/contacts")).asks?.length, "bob asks again, then takes it back");
  await oscar.post("/api/people/bob/contact", { act: "ask" });
  await bob.post("/api/people/oscar/contact", { act: "yes" });
  check(!(await sees(bob, "sess-a")) && !(await sees(bob, "sess-b")), "oscar asks bob, bob says yes: that alone shows him none of oscar's threads");
  // Who a message of his names but can't see it: what his page offers to share it with.
  const unseen = await oscar.get("/api/threads/sess-b/unseen?people=bob,@alice,oscar,nobody-here");
  check(unseen.status === 200 && unseen.people?.map((p) => p.user).join() === "bob,alice", "of the people he names, his contacts who can't see his thread: not himself, nor a stranger");
  check((await oscar.get("/api/threads/sess-a/unseen?people=bob,alice")).people?.map((p) => p.user).join() === "bob", "on the thread alice is on, bob alone");
  check((await alice.get("/api/threads/sess-b/unseen?people=bob")).status === 404, "and only its owner asks");
  const bobOn = await put("sess-b", "bob");
  check(bobOn.status === 200 && bobOn.people?.map((p) => p.user).join() === "bob", "oscar puts bob on his thread");
  check((await oscar.get("/api/threads/sess-b/unseen?people=bob,alice")).people?.map((p) => p.user).join() === "alice", "once bob's on it, only alice can't see it");
  check((await stateOf(oscar.get)).sessions?.find((x) => x.id === "sess-b")?.people?.map((p) => p.user).join() === "bob", "its row says who's on it, for its card's + menu");
  check((await sees(bob, "sess-b")) && (await shows(bob, "/api/sessions/sess-b/steps")), "bob sees it and its work");
  check(!(await sees(alice, "sess-b")), "alice, a contact he didn't put on it, doesn't");
  check((await oscar.get("/api/sessions/sess-b")).people?.some((p) => p.user === "bob") && !("people" in (await bob.get("/api/sessions/sess-b"))), "oscar's thread lists who's on it; bob's copy doesn't");
  check(((await stateOf(bob.get)).added || []).some((x) => x.kind === "thread" && x.id === "sess-b" && x.by === "oscar"), "it's on bob's bell");
  const kiteTold = (await req("GET", "/api/procs/box-2/context")).text || "";
  check(kiteTold.includes("Who sees this thread: only oscar; and @bob, whom oscar put on it, sees it with its steps and files"), "the thread is told who's on it");
  check((await oscar.post("/api/threads/sess-b/people", { user: "bob", remove: true })).people?.length === 0 && !(await sees(bob, "sess-b")), "oscar takes bob off: he doesn't see it any more");

  // ---------- removing a contact ----------
  await put("sess-b", "alice");
  check(await sees(alice, "sess-b"), "oscar puts alice on his other thread");
  // A thread started with her picked, whose session hasn't said hello yet: on a machine that's asleep, that takes hours.
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-9");
  const late = await launched([{ user: "alice" }], { prompt: "Plan the layoffs" });
  const gone = await alice.post("/api/people/oscar/contact", { act: "remove" });
  check(gone.status === 200 && !gone.contact?.contact, "alice removes oscar");
  check(!(await sees(alice, "sess-a")) && (await alice.get(`/api/q/thread/${talk.id}?n=5`)).status === 404 && !(await shows(alice, `/api/pages/${page}`)) && !(await shows(alice, `/api/groups/${group}`)) && !(await shows(alice, `/api/tasks/${task}`)) && !(await sees(alice, "sess-b")), "she's off everything he put her on");
  check(!(await oscar.get("/api/agents/claude")).agent?.people?.length && (await alice.get("/api/agents/claude")).status === 404, "his agent too");
  check(!(await oscar.get(`/api/tasks/${task}`)).people?.some((p) => p.user === "alice") && !(await oscar.get("/api/sessions/sess-b")).people?.length, "his task and thread say so");
  check(!(await oscar.get("/api/contacts")).contacts?.some((c) => c.user === "alice") && (await oscar.get("/api/contacts")).contacts?.some((c) => c.user === "bob"), "she's off his contacts; bob is still there");
  check((await alice.post("/api/agents/claude/follow", { follow: true })).status === 404, "and there's nothing of his for her to follow");
  hook("SessionStart", { session_id: "sess-9", cwd: project, source: "startup" }, { AGENTBOOK_LAUNCH_ID: late.lid, AGENTBOOK_PID: "8105" });
  check(late.status === 200 && !!(await until(async () => (await stateOf(oscar.get)).sessions?.some((x) => x.id === "sess-9"))), "the thread he had picked her for starts after she's gone");
  await sleep(300);
  check(!(await sees(alice, "sess-9")) && !(await oscar.get("/api/sessions/sess-9")).people?.length, "without her on it");
} finally {
  server.kill();
  await sleep(200);
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
