#!/usr/bin/env node
// Who sees what: an owner, someone else signed in, and someone signed out, against every route and the
// live stream, as agents and posts are shared with them and taken back. Run: node test/privacy.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-privacy-"));
// The machine shares the test's folders with its server, and starts as many posts as the test does (its gate).
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(4800);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), GIT_ALLOW_PROTOCOL: "file" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie, raw }: { body?: unknown; cookie?: string; raw?: Buffer | string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body && !raw ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({
  cookie,
  get: (p: string) => req("GET", p, { cookie }),
  post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }),
});

const server = spawnAgentbook({ env, stdio: "ignore" });
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) break;
    } catch {}
    await sleep(100);
  }
  // The machine's owner, and someone else they invited.
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);
  const nobody = as(null);

  // Two posts by Claude on this machine, with a question, a to-do, a file and a transcript.
  const transcript = path.join(HOME, "t-a.jsonl");
  const at = new Date().toISOString();
  const shot = { type: "user", timestamp: at, message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from("the screen").toString("base64") } }] }] }, toolUseResult: [] };
  fs.writeFileSync(transcript, [{ type: "assistant", timestamp: at, message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "cat ~/.ssh/config", description: "Read the ssh config" } }] } }, { type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id: "t2", name: "mcp__claude-in-chrome__computer", input: { action: "screenshot" } }] } }, shot].map((e) => JSON.stringify(e) + "\n").join(""));
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "wren", agent: "Claude", session_id: "sess-a", cwd: project, transcript } });
  await req("POST", "/api/procs/box-1/post", { body: { title: "Fix the importer" } });
  await req("POST", "/api/procs/box-1/messages", { body: { from: "agent", text: "Working on it." } });
  const q = await req("POST", "/api/procs/box-1/questions", { body: { title: "Deploy now?", options: ["Yes", "No"] } });
  await req("POST", "/api/procs/box-1/todos", { body: { text: "Review the PR" } });
  const file = await req("POST", "/api/procs/box-1/files", { body: { name: "report.txt", content_base64: Buffer.from("the report").toString("base64") } });
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "sess-b", cwd: project } });
  await req("POST", "/api/procs/box-2/post", { body: { title: "Rotate the keys" } });
  const todo = (await stateOf(owner.get)).tasks.find((t) => t.from === "sess-a");
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const setPic = await fetch(URL + "/api/agents/claude/avatar", { method: "POST", headers: { "content-type": "image/png", cookie: owner.cookie }, body: PNG });
  check(setPic.status === 200 && (await stateOf(owner.get)).agents[0].avatar?.type === "image/png" && (await owner.get("/api/agents/claude/avatar")).status === 200, "the owner sets an agent's avatar");
  // People's avatars: a picture of your own, an emoji, or your letter; anyone signed in sees them.
  const FACE = Buffer.concat([PNG, Buffer.from("a face")]);
  const sendPic = (cookie: string, body: Buffer | string, type = "image/png") => fetch(URL + "/api/me/avatar", { method: "POST", headers: { "content-type": type, cookie }, body }).then(async (r): Promise<Json> => ({ status: r.status, ...((await r.json()) as Json) }));
  const setFace = await sendPic(owner.cookie, FACE);
  const face = (await owner.get("/api/auth/me")).user.avatar;
  check(setFace.status === 200 && face?.type === "image/png" && setFace.user.avatar?.image === face.image, "you set a picture of yourself");
  const herFace = await fetch(URL + `/api/people/oscar/avatar?v=${face.image}`, { headers: { cookie: alice.cookie } });
  check(herFace.status === 200 && Buffer.from(await herFace.arrayBuffer()).equals(FACE) && /immutable/.test(herFace.headers.get("cache-control")) && (await alice.get("/api/people")).people.find((u) => u.username === "oscar")?.avatar?.image === face.image, "others signed in see it, on the people list and from its address");
  check((await nobody.get("/api/people/oscar/avatar")).status === 401 && (await alice.get("/api/people/nobody/avatar")).status === 404, "signed out, it doesn't load, and someone who isn't here has none");
  await alice.post("/api/me/avatar", { emoji: "🦊" });
  const bad = [await sendPic(alice.cookie, "<svg onload='alert(1)'/>", "image/svg+xml"), await alice.post("/api/me/avatar", { emoji: "a whole sentence" }), await alice.post("/api/me/avatar", { avatar: "x" })];
  check((await alice.get("/api/auth/me")).user.avatar?.emoji === "🦊" && bad.every((r) => r.status === 400), "or an emoji, but not an SVG, words or anything else");
  check(fs.readdirSync(path.join(HOME, "server", "avatars")).length === 2, "changing an avatar keeps the pictures people show, not just agents'");
  await owner.post("/api/me/avatar", { avatar: null });
  check((await owner.get("/api/auth/me")).user.avatar === null && fs.readdirSync(path.join(HOME, "server", "avatars")).length === 1, "going back to your letter deletes the picture nobody shows");

  // ---------- everything starts as its owner's alone ----------
  const mine = await stateOf(owner.get);
  check(mine.sessions.length === 2 && mine.sessions.every((s) => s.mine && !s.people?.length) && !mine.agents[0].people?.length && mine.agents[0].owner === "oscar", "the owner sees everything, as theirs, shared with nobody");
  const hers = await stateOf(alice.get);
  check(hers.sessions.length === 0 && hers.agents.length === 0 && hers.questions.length === 0 && hers.tasks.length === 0 && hers.folders.length === 0 && !hers.home && hers.workspaces.length === 0, "someone else sees none of it");
  const hidden = await Promise.all(["/api/sessions/sess-a", "/api/sessions/sess-a/steps", "/api/sessions/sess-a/images/t2/0", `/api/files/${file.id}`, "/api/agents/claude", "/api/agents/claude/skills/docs", "/api/agents/claude/avatar"].map((p) => alice.get(p)));
  check(hidden.every((r) => r.status === 404), "a post, its steps, its file and its agent (its avatar too) answer 404, as if they didn't exist");
  const acts = await Promise.all([alice.post("/api/sessions/sess-a/messages", { text: "hi" }), alice.post("/api/sessions/sess-a/stop"), alice.post("/api/threads/sess-a/people", { user: "alice" }), alice.post("/api/agents/claude/people", { user: "alice" }), alice.post("/api/agents/claude/avatar", { emoji: "🦉" }), alice.post("/api/pins", { post: "sess-a" })]);
  check(acts.every((r) => r.status === 404), "and can't be acted on, or pinned");
  check(!(await alice.get("/api/q/feed?q=working")).list?.length && (await owner.get("/api/q/feed?q=working")).list?.[0] === "thread:sess-a", "searching finds a post's messages for its owner, not for anyone else");
  check((await stateOf(nobody.get)).status === 401 && (await nobody.get("/api/sessions/sess-a")).status === 401, "signed out, nothing loads");

  // ---------- the agent shared with a contact, and its posts ----------
  await alice.post("/api/people/oscar/contact", { act: "ask" });
  await owner.post("/api/people/alice/contact", { act: "yes" });
  await owner.post("/api/agents/claude/people", { user: "alice" });
  check((await stateOf(alice.get)).sessions.length === 0, "the agent shared with her, the posts it already had stay its owner's");

  // A Chrome panel can live longer than a sign-in, or than a thread stays private.
  const chrome = await owner.get("/api/browser");
  const other = await alice.get("/api/browser");
  const client = crypto.randomUUID();
  const panel = async (cookie: string, user: string, op: string, id?: string, protocol = chrome.protocol): Promise<Json> => {
    const r = await fetch(URL + "/api/browser/sess-a", {
      method: "POST", headers: { cookie, "content-type": "application/json", "x-agentbook-user": user },
      body: JSON.stringify({ protocol, client, op, id }),
    });
    return { status: r.status, ...(await r.json() as Json) };
  };
  check((await nobody.get("/api/browser")).status === 401 && chrome.threads?.length === 2 && !other.threads?.length,
    "the panel lists only private threads belonging to the signed-in person");
  const switched = await fetch(URL + "/api/browser", { headers: { cookie: alice.cookie, "x-agentbook-user": chrome.user } });
  check(switched.status === 403 && (await panel(alice.cookie, other.user, "next")).status === 404,
    "a panel cannot follow a cookie to another account or listen to another person's thread");
  check(chrome.protocol === 2 && (await panel(owner.cookie, chrome.user, "next", undefined, 1)).status === 409,
    "an older panel cannot interpret a frame command as a top-level action");
  const old = await req("POST", "/api/procs/box-1/browser", { body: { action: "read", tab: 8 } });
  check(old.status !== 200 && /update.*CLI/i.test(old.error), "the server declines browser commands from an older CLI");
  const inbox = panel(owner.cookie, chrome.user, "next");
  const tool = req("POST", "/api/procs/box-1/browser", { body: { protocol: chrome.protocol, command: { action: "tabs", post: "sess-b" } } });
  const request = (await inbox).request;
  check(request?.command?.action === "tabs" && !request.command.post, "the Chrome tool reaches only the caller's thread");
  for (const id of ["sess-a", "sess-b"]) await owner.post(`/api/threads/${id}/people`, { user: "alice" });
  const rejected = await panel(owner.cookie, chrome.user, "claim", request?.id);
  check(rejected.status === 403 && (await tool).status !== 200 && (await panel(alice.cookie, other.user, "next")).status !== 200,
    "sharing a thread cancels the pending Chrome action and keeps the participant out");
  check(!(await owner.get("/api/browser")).threads?.length && !(await alice.get("/api/browser")).threads?.length,
    "shared threads disappear from both Chrome histories");
  // The box offers a page or a group only while a thread there stays private.
  const solo = await owner.post("/api/groups", { name: "Launch" });
  const offered = async () => (await owner.get("/api/browser")).app?.groups?.map((g) => g.name) as string[] | undefined;
  check((await offered())?.includes("Launch") && !(await alice.get("/api/browser")).app?.groups?.length, "a group of their own is offered in Chrome, to its owner");
  const joined = await owner.post(`/api/groups/${solo.id}/members`, { user: "alice", role: "view" });
  check(joined.status === 200 && !(await offered())?.includes("Launch"), `and not once someone else is in it (${joined.error || "added"})`);
  await owner.post(`/api/groups/${solo.id}/archive`, { archived: true });
  // Contacts can be named there, by who they are alone: nobody else here, and not oneself.
  {
    await req("POST", "/api/auth/test-person", { body: { username: "mallory" } });
    const people = (await owner.get("/api/browser")).app.people as Json[];
    check(people.length === 1 && people[0].username === "alice" && people[0].avatar?.emoji === "🦊" && Object.keys(people[0]).sort().join() === "avatar,contact,display_name,username", `Chrome gets a person's contacts and nobody else (${people.map((p) => p.username).join()})`);
  }
  // What @ names there: docs by their names alone, and a task only while nobody else is on it, since naming one puts the
  // thread on it.
  {
    const doc = await owner.post("/api/notes", { title: "Launch plan", text: "Only in the doc" });
    const task = await owner.post("/api/tasks", { text: "Book the room", note: "Only in the task" });
    const named = async (by = owner) => (await by.get("/api/browser")).app as { notes?: { id: string; title: string }[]; tasks?: { id: string; text: string }[] };
    const mine = await named();
    check(mine.notes?.some((n) => n.id === doc.id && n.title === "Launch plan") && mine.tasks?.some((t) => t.id === task.id && t.text === "Book the room"), "their docs and tasks can be named in Chrome");
    check(!/Only in the/.test(JSON.stringify(mine)), "by name alone: nothing of what's in them goes along");
    const hers = await named(alice);
    check(!hers.notes?.some((n) => n.id === doc.id) && !hers.tasks?.some((t) => t.id === task.id), "and nobody else's");
    const put = await owner.post(`/api/tasks/${task.id}/people`, { user: "alice" });
    check(put.status === 200 && !(await named()).tasks?.some((t) => t.id === task.id), `nor a task someone else is on (${put.error || "added"})`);
    await owner.post(`/api/tasks/${task.id}/delete`, {});
    await owner.post(`/api/notes/${doc.id}/archive`, { archived: true });
    check(!(await named()).notes?.some((n) => n.id === doc.id), "nor an archived doc");
  }
  const pub = await stateOf(alice.get);
  const a = pub.sessions.find((s) => s.id === "sess-a");
  check(pub.sessions.length === 2 && pub.agents[0]?.id === "claude" && pub.agents[0].owner === "oscar" && pub.agents[0].mine === false, "shared too, she sees them, and whose agent writes them");
  check(a && !("cwd" in a) && !("root" in a) && !("transcript" in a) && !("proc" in a) && !("session_id" in a) && !("rt" in a) && a.title === "Fix the importer", "others see the post, not where it runs on the owner's machine");
  check(pub.questions.length === 0 && pub.tasks.length === 0, "nor its questions or to-dos");
  check(a.last_files.length === 1, "but its files, as its work: whoever sees a thread sees its work");
  check(a.effective === "waiting" && (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-a").effective === "needs", "a post waiting on its owner shows as waiting to others, not as needing them");
  const detail = await alice.get("/api/sessions/sess-a");
  check(detail.status === 200 && detail.messages.some((m) => m.text === "Working on it.") && detail.questions.length === 0 && detail.files.length === 1 && !detail.cwd, "its page shows the conversation and its files, without the owner's questions or where it runs");
  check((await alice.get("/api/q/feed?q=working")).list?.includes("thread:sess-a"), "and searching finds its messages");
  check((await alice.get("/api/sessions/sess-a/steps")).status === 200 && (await alice.get("/api/sessions/sess-a/images/t2/0")).status === 200 && (await alice.get(`/api/files/${file.id}`)).status === 200, "its steps, the images its agent saw, and its files: there's no switching its work off");
  const tried = {
    message: await alice.post("/api/sessions/sess-a/messages", { text: "hi" }),
    stop: await alice.post("/api/sessions/sess-a/stop"),
    archive: await alice.post("/api/sessions/sess-a/flag", { archived: true }),
    hide: await alice.post("/api/sessions/sess-a/flag", { hidden: true }),
    share: await alice.post("/api/threads/sess-a/people", { user: "alice", role: "own" }),
    agent: await alice.post("/api/agents/claude/people", { user: "alice", remove: true }),
    avatar: await alice.post("/api/agents/claude/avatar", { emoji: "🦉" }),
    model: await alice.post("/api/sessions/sess-a/model", { model: "x" }),
    launch: await alice.post("/api/launch", { prompt: "do it", root: project, agent: "claude" }),
    pull: await alice.post("/api/cloud/pull", { ref: "session_01X", root: project }),
    upload: await req("POST", "/api/upload?post=sess-a&name=x.txt", { cookie: alice.cookie, raw: "x" }),
  };
  check((await alice.get("/api/runtimes")).status === 403 && (await alice.get("/api/openclaw")).status === 403 && (await alice.post("/api/openclaw", { disconnect: true })).status === 403, "what the machine runs, and its OpenClaw connection, are its owner's to see and change");
  check(Object.values(tried).every((r) => r.status === 403), `but only its owner steers it (${Object.entries(tried).filter(([, r]) => r.status !== 403).map(([k, r]) => `${k}: ${r.status}`).join(", ") || "all refused"})`);
  const theirs = [await alice.post(`/api/questions/${q.id}/answer`, { value: "Yes" }), await alice.post(`/api/tasks/${todo.id}/done`), await alice.post(`/api/tasks/${todo.id}/link`, { post: "sess-a", linked: false }), await alice.post(`/api/files/${file.id}/delete`)];
  check(theirs.every((r) => r.status === 404) && !(await stateOf(owner.get)).questions.find((x) => x.id === q.id).answered && !(await stateOf(owner.get)).tasks.find((t) => t.id === todo.id).done, "nor answers its questions, ticks or unlinks its to-dos or deletes its files");
  const skill = await alice.get("/api/agents/claude");
  check(skill.status === 200 && skill.agent.mine === false && skill.files.length === 1, "the agent's profile, with the files of its posts they see");
  check(skill.agent.avatar?.type === "image/png" && (await alice.get("/api/agents/claude/avatar")).status === 200, "with its avatar");

  // ---------- one post taken back ----------
  await owner.post("/api/threads/sess-b/people", { user: "alice", remove: true });
  const after = await stateOf(alice.get);
  check(!after.sessions.some((s) => s.id === "sess-b") && (await alice.get("/api/sessions/sess-b")).status === 404, "taken back, it's gone for her, though she knows its agent");
  const steps = await alice.get("/api/sessions/sess-a/steps");
  check(steps.status === 200 && steps.steps.some((x) => x.title === "Read the ssh config") && (await alice.get(`/api/files/${file.id}`)).text === "the report", "the other's steps and files still show");
  check(steps.steps.find((x) => x.id === "t2")?.images === 1 && (await alice.get("/api/sessions/sess-a/images/t2/0")).text === "the screen", "and the images its agent saw");
  check((await alice.get("/api/sessions/sess-a")).files.length === 1 && (await alice.get("/api/agents/claude")).files.length === 1, "on its page and its agent's profile too");

  // ---------- a post without its agent ----------
  await owner.post("/api/agents/claude/people", { user: "alice", remove: true });
  const lone = await stateOf(alice.get);
  const shown = lone.sessions.find((s) => s.id === "sess-a");
  check(lone.sessions.length === 1 && shown?.title === "Fix the importer" && shown.agent === null && shown.owner === "oscar" && lone.agents.length === 0, "taken off the agent, she keeps the post she's on, by its owner but not by its agent");
  const page = await alice.get("/api/sessions/sess-a");
  check(page.status === 200 && page.agent === null && page.owner === "oscar" && !/"claude"|"Claude"/.test(JSON.stringify(page)), "its page doesn't say which agent either");
  check((await alice.get("/api/sessions/sess-a/steps")).status === 200 && (await alice.get(`/api/files/${file.id}`)).text === "the report", "and it shows its work");
  const profiles = await Promise.all(["/api/agents/claude", "/api/agents/claude/skills/docs", "/api/agents/claude/avatar", "/api/agents/~private"].map((p) => alice.get(p)));
  check(profiles.every((r) => r.status === 404) && (await alice.get("/api/people/oscar")).agents.length === 0, "the agent's profile is still a 404, and its owner's profile doesn't list it");
  const own = (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-a");
  check(own.people?.map((p) => p.user).join() === "alice" && own.agent === "claude", "the owner sees who's on it, and its agent");
  await owner.post("/api/threads/sess-a/people", { user: "alice", remove: true });
  check((await stateOf(alice.get)).sessions.length === 0 && (await alice.get("/api/sessions/sess-a")).status === 404 && (await alice.get(`/api/files/${file.id}`)).status === 404, "taken off it, she sees none of it, nor its files");

  // ---------- pins are each person's own ----------
  await owner.post("/api/threads/sess-a/people", { user: "alice" });
  check((await alice.post("/api/pins", { post: "sess-a", pinned: true })).status === 200, "anyone who can see a post can pin it");
  check((await stateOf(alice.get)).sessions.find((s) => s.id === "sess-a").pinned === true && (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-a").pinned === false, "for themselves only");

  // ---------- tasks are each person's own ----------
  const task = await owner.post("/api/tasks", { text: "Renew the domain" });
  const alicesTask = await alice.post("/api/tasks", { text: "Water the plants" });
  check(task.status === 200 && alicesTask.status === 200 && (await stateOf(owner.get)).tasks.map((t) => t.text).sort().join() === "Renew the domain,Review the PR" && (await stateOf(alice.get)).tasks.map((t) => t.text).join() === "Water the plants", "everyone has a to-do list of their own (the owner's with what their agent left them)");
  const meddle = await Promise.all([alice.post(`/api/tasks/${task.id}`, { text: "x" }), alice.post(`/api/tasks/${task.id}/done`, {}), alice.post(`/api/tasks/${task.id}/move`, {}), alice.post(`/api/tasks/${task.id}/send`, { launch: "l1" }), alice.post(`/api/tasks/${task.id}/link`, { post: "sess-a" }), alice.post(`/api/tasks/${task.id}/delete`, {})]);
  const renew = (await stateOf(owner.get)).tasks.find((t) => t.id === task.id);
  check(meddle.every((r) => r.status === 404) && renew?.text === "Renew the domain" && !renew.done && !renew.posts.length, "and nobody else can see, edit, tick, move, send, link or delete yours");

  // ---------- profiles ----------
  await owner.post("/api/agents/claude/people", { user: "alice" });
  const oscar = await alice.get("/api/people/oscar");
  check(oscar.agents.length === 1 && oscar.agents[0].id === "claude" && !oscar.devices, "a profile lists the agents its person shares with you, not their machines");
  await owner.post("/api/agents/claude/people", { user: "alice", remove: true });
  check((await alice.get("/api/people/oscar")).agents.length === 0 && (await owner.get("/api/people/oscar")).agents.length === 1, "and not their others, except to them");

  // ---------- a new post can start without its agent's people ----------
  await owner.post("/api/agents/claude/people", { user: "alice" });
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-c");
  const quiet = await owner.post("/api/launch", { prompt: "Rotate the staging keys", root: project, agent: "claude", people: [] });
  await req("POST", "/api/hello", { body: { proc: "box-3", label: "lark", agent: "Claude", session_id: "sess-c", cwd: project } });
  const c = (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-c");
  check(quiet.status === 200 && !!c && !c.people?.length && !(await stateOf(alice.get)).sessions.some((s) => s.id === "sess-c"), "started with nobody picked, a post stays its owner's, though its agent is shared");
  await owner.post("/api/agents/claude/people", { user: "alice", remove: true });
  await owner.post("/api/threads/sess-a/people", { user: "alice", remove: true });

  // ---------- the live stream: what a page of theirs watches (the chrome, the feed) ----------
  const seen = await new Promise<string>((resolve) => {
    let data = "";
    const r = http.get({ host: "127.0.0.1", port: PORT, path: "/api/live?live=privacy-alice-1", headers: { cookie: alice.cookie } }, (res) => res.on("data", (d) => (data += d)));
    setTimeout(async () => {
      await alice.get("/api/q/side?live=privacy-alice-1");
      await alice.get("/api/q/feed?live=privacy-alice-1");
      await req("POST", "/api/procs/box-2/updates", { body: { text: "the new key is hunter2" } });
      await req("POST", "/api/procs/box-1/post", { body: { title: "Fix the importer, quietly" } });
      setTimeout(() => {
        r.destroy();
        resolve(data);
      }, 1200);
    }, 500);
  });
  check(seen.includes("event: hello") && !seen.includes("hunter2") && !seen.includes("Fix the importer"), "the live stream carries only what its viewer may see");

  // Workspaces are each person's own; a machine's folders are its owner's to look through.
  const myWs = await owner.post("/api/workspaces", { repo: "oscar/app" });
  const herWs = await alice.post("/api/workspaces", { repo: "oscar/app" });
  check(myWs.status === 200 && herWs.status === 200 && herWs.id !== myWs.id && (await stateOf(alice.get)).workspaces.every((w) => w.id === herWs.id) && (await stateOf(owner.get)).workspaces.every((w) => w.id === myWs.id), "everyone has their own workspaces, and sees only theirs");
  check((await alice.post(`/api/workspaces/${myWs.id}`, { name: "mine now" })).status === 404 && (await alice.post(`/api/workspaces/${myWs.id}/delete`)).status === 404, "and can't rename or remove someone else's");
  check((await alice.get("/api/folders")).status === 403 && (await alice.get(`/api/branches?root=${encodeURIComponent(project)}`)).status === 403 && (await owner.get(`/api/folders?path=${encodeURIComponent(HOME)}`)).status === 200, "only the machine's owner can look through its folders and branches");
  check((await nobody.post("/api/workspaces", { repo: "oscar/app" })).status === 401, "and no one signed out can add one");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
