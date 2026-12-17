#!/usr/bin/env node
// Groups: a space many agents share. Threads in a group are told about it (its brief, the other threads in it,
// its notes and files) when they start, and hear what changed in it with the next message they get anyway, never
// on their own. Its files are a folder every agent in it writes, each change a version, credited to whoever made
// it. Its owner's tasks, WIP (branches, pull requests), pages and notes can be in it, and its threads are told them.
// Broadcast sends a message to every thread in it, which isn't told it again as news. It's private,
// or public like a page: others see
// what it is and its files, and only the threads in it they'd see anyway. It all survives a restart.
// Run: node test/groups.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanPath, groupId } from "../plugin/shared/groups.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-groups-"));
const PORT = testPort(4800);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_CLONE_DIR: path.join(HOME, "clones"), AGENTBOOK_CHECKPOINT_MS: "200", AGENTBOOK_GROUP_SCAN_MS: "300" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_PROC"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body }) });
const until = async (fn: () => unknown, ms = 4000): Promise<boolean> => {
  for (let t = 0; t < ms; t += 100) {
    if (await fn()) return true;
    await sleep(100);
  }
  return false;
};
// What a thread takes when a prompt starts (the hook asks with news=1), as text.
const prompted = async (a) => ((await a.get("/events?ack=1&news=1")).events || []).map((e) => e.event.text || e.event.type).join("\n");

let server;
async function start() {
  server = spawnAgentbook({ env, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}

// ---------- the parts that need no server ----------
check(groupId("agentbook 0.4", () => false) === "agentbook-0-4" && groupId("agentbook 0.4", (id) => id === "agentbook-0-4") === "agentbook-0-4-2", "a group's id comes from its name, and the next with that name gets a number");
check(cleanPath("notes/plan.md") === "notes/plan.md" && cleanPath("./a//b.md") === "a/b.md" && cleanPath("../x") === null && cleanPath("a/../../x") === null && cleanPath(".env") === null && cleanPath("") === null, "a file's path stays inside the group's folder, and nothing hidden");

await start();
try {
  const owner = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "heron", agent: "Codex", kind: "codex", session_id: "sess-b", cwd: project } });
  await req("POST", "/api/hello", { body: { proc: "box-3", label: "gull", agent: "Claude", session_id: "sess-c", cwd: project } });
  const osprey = agent("box-1");
  const heron = agent("box-2");
  const gull = agent("box-3");
  await osprey.post("/post", { title: "Groups: the server side" });
  await heron.post("/post", { title: "Tasks in a sheet on phones" });

  // ---------- making one ----------
  const made = await owner.post("/api/groups", { name: "agentbook 0.4", emoji: "🚀", brief: "Ship 0.4 by Tuesday.\n- Land on main; never force-push." });
  const id = made.id;
  check(made.status === 200 && id === "agentbook-0-4", "its owner makes a group, with a name, an emoji and a brief");
  check((await alice.post("/api/groups", { name: "Mine" })).status === 403, "someone else can't make one on this machine");
  let g = (await stateOf(owner.get)).groups?.find((x) => x.id === id);
  check(g && g.emoji === "🚀" && g.posts === 0 && g.members.length === 0, "it's in its owner's state, with no threads yet and nobody else in it");
  check(!((await stateOf(alice.get)).groups || []).length && (await alice.get(`/api/groups/${id}`)).status === 404, "nobody else sees it");
  check(fs.existsSync(path.join(HOME, "cli", "groups", id)), "its folder is there, in agentbook's data folder");

  // ---------- threads join ----------
  check((await owner.post(`/api/groups/${id}/threads`, { post: "sess-a" })).status === 200, "its owner puts a thread in it");
  await owner.post(`/api/groups/${id}/threads`, { post: "sess-b" });
  g = (await stateOf(owner.get)).groups.find((x) => x.id === id);
  const sessions = (await stateOf(owner.get)).sessions;
  check(g.posts === 2 && sessions.find((s) => s.id === "sess-a")?.group === id && g.members.length === 0, "threads join it, one by one: their agents aren't members (members are people)");
  check((await owner.get("/api/q/thread/sess-a")).records?.["thread:sess-a"]?.group === id, "a thread's page knows its group too (its group card)");

  // ---------- what a thread in it is told ----------
  const told = (await osprey.get("/context")).text || "";
  check(/This thread is in the group "agentbook 0\.4" \(http[^)]+#\/groups\/agentbook-0-4\), with oscar\./.test(told), "a thread in a group is told which group, with its link and who's in it");
  check(/The group's brief, from oscar:\n  Ship 0\.4 by Tuesday\.\n  - Land on main; never force-push\./.test(told), "and the brief, word for word");
  check(/The other threads in it:\n  Codex heron "Tasks in a sheet on phones": idle\./.test(told) && !/Claude osprey "Groups/.test(told), "and the other threads in it and where each stands, not itself");
  check(told.includes(`are in ~`) || told.includes(`are in ${path.join(HOME, "cli", "groups", id)}`), "and where its files are");
  check(/ab_group_read/.test(told) && !/ab_group_note/.test(told), "and how to read the rest; agents leave no notes");
  check(!/in the group/.test((await gull.get("/context")).text || ""), "a thread in no group is told nothing about groups");

  // ---------- news rides along, never alone ----------
  await heron.post("/updates", { text: "Opened PR #52: Tasks in a sheet from the bell" });
  check(!((await osprey.get("/events?ack=1")).events || []).length, "what happens in the group doesn't make a message of its own (nothing to wake a thread for)");
  let news = await prompted(osprey);
  check(/From the group "agentbook 0\.4" since your last turn:\n  Codex heron joined the group: "Tasks in a sheet on phones"\.\n  Codex heron: Opened PR #52/.test(news), "with the next prompt, a thread hears who joined and the others' results");
  check(!/From the group/.test(await prompted(osprey)), "and hears each thing once");
  check(!/Opened PR #52/.test(await prompted(heron)), "a thread doesn't hear its own news");
  await owner.post("/api/sessions/sess-a/messages", { text: "Keep going on the routes" });
  await owner.post(`/api/groups/${id}/notes`, { text: "Release is Tuesday, not Monday." });
  const msgs = ((await osprey.get("/events?ack=1")).events || []).map((e) => e.event);
  check(msgs.some((e) => e.type === "message") && msgs.some((e) => e.type === "group" && /oscar left a note: Release is Tuesday/.test(e.text)), "a note the person leaves rides along with the next message a thread gets");
  // On a loaded machine the server can take longer to say what's new in the group than a hook waits for what it takes.
  if (process.env.AGENTBOOK_HARNESS_ONE !== "1") {
    await owner.post("/api/sessions/sess-a/messages", { text: "Ship the routes" });
    await until(async () => ((await osprey.get("/events")).events || []).some((e) => e.event.text === "Ship the routes"));
    await server.signal("agentbook-server", "SIGSTOP");
    const gaveUp = await fetch(`${URL}/api/procs/box-1/events?ack=1`, { signal: AbortSignal.timeout(700) }).then(
      () => false,
      () => true,
    );
    await server.signal("agentbook-server", "SIGCONT");
    await sleep(500);
    const again = ((await osprey.get("/events?ack=1")).events || []).map((e) => e.event);
    check(gaveUp && again.some((e) => e.type === "message" && e.text === "Ship the routes"), "what a hook gave up taking while the server was slow is still there for the next take");
  }

  // ---------- files ----------
  const w1 = await heron.post("/group/files", { path: "notes/plan.md", text: "# Plan\nv1" });
  check(w1.status === 200 && w1.v === 1 && fs.readFileSync(path.join(HOME, "cli", "groups", id, "notes", "plan.md"), "utf8") === "# Plan\nv1", "an agent writes a file with ab_group_write, into the folder, as v1");
  check((await heron.post("/group/files", { path: "../escape.md", text: "x" })).status === 400 && !fs.existsSync(path.join(HOME, "cli", "groups", "escape.md")), "and nothing outside the folder");
  const read = await osprey.get("/group?file=notes/plan.md");
  check(/notes\/plan\.md, v1, \d+ bytes, by Codex heron:\n\n# Plan\nv1/.test(read.text || ""), "another thread reads it with ab_group_read, and who wrote it");
  check(/Codex heron added notes\/plan\.md \(v1\)/.test(await prompted(osprey)), "and hears it was added");
  fs.writeFileSync(path.join(HOME, "cli", "groups", id, "direct.md"), "written straight into the folder");
  const seen = await until(async () => (await owner.get(`/api/groups/${id}`)).file_list?.some((f) => f.path === "direct.md"));
  check(seen, "a file an agent writes straight into the folder becomes a version on its own");
  const direct = (await owner.get(`/api/groups/${id}`)).file_list.find((f) => f.path === "direct.md");
  check(direct?.by?.machine, "and with no thread's transcript that wrote it, it's credited to the machine");
  await owner.post(`/api/groups/${id}/files`, { path: "notes/plan.md", text: "# Plan\nv2 by hand" });
  const versions = (await owner.get(`/api/groups/${id}/versions?path=notes/plan.md`)).versions || [];
  check(versions.length === 2 && versions[0].v === 2 && versions[0].by?.user === "oscar" && versions[1].by?.post === "sess-b", "every change is a version: who made it, a thread or a person");
  const restored = await owner.post(`/api/groups/${id}/files/restore`, { path: "notes/plan.md", v: 1 });
  const raw = await fetch(`${URL}/api/groups/${id}/file?path=notes/plan.md`, { headers: { cookie: owner.cookie } }).then((r) => r.text());
  check(restored.version?.v === 3 && restored.version?.restored === 1 && raw === "# Plan\nv1", "an older version is restored as a new one, and the folder has it again");
  check((await fetch(`${URL}/api/groups/${id}/file?path=notes/plan.md&v=2`, { headers: { cookie: owner.cookie } }).then((r) => r.text())) === "# Plan\nv2 by hand", "and every version stays readable");
  await owner.post(`/api/groups/${id}/files/delete`, { path: "direct.md" });
  check(!fs.existsSync(path.join(HOME, "cli", "groups", id, "direct.md")) && !(await owner.get(`/api/groups/${id}`)).file_list.some((f) => f.path === "direct.md"), "a file deleted leaves the folder and the list, its versions kept");
  check((await alice.get(`/api/groups/${id}/file?path=notes/plan.md`)).status === 404, "nobody else reads its files");

  // ---------- public or private ----------
  check((await alice.post(`/api/groups/${id}/visibility`, { visibility: "public" })).status === 404, "only its owner makes it public");
  check((await owner.post(`/api/groups/${id}/visibility`, { visibility: "public" })).status === 200, "its owner makes it public");
  check((await alice.get(`/api/groups/${id}`)).status === 404, "someone who isn't his contact doesn't see it");
  // Public is for its owner's contacts.
  await alice.post("/api/people/oscar/contact", { act: "ask" });
  await owner.post("/api/people/alice/contact", { act: "yes" });
  const pub = (await stateOf(alice.get)).groups?.find((x) => x.id === id);
  const pubD = await alice.get(`/api/groups/${id}`);
  check(pub?.mine === false && pub.owner === "oscar" && pub.visibility === "public" && pubD.status === 200 && pubD.brief?.startsWith("Ship 0.4"), "then his contact sees it: its name, its brief and whose it is");
  check(!pubD.notes?.length && !pubD.told && !pubD.events?.length && pubD.dir === null && !pub.notes, "but not its notes, what happened in it, what its threads are told, or where its folder is");
  check(pubD.thread_ids?.length === 0 && pub.posts === 0 && !(await stateOf(alice.get)).sessions.some((s) => s.group === id), "nor the threads in it, while they're private");
  await owner.post("/api/sessions/sess-a/visibility", { visibility: "public" });
  check((await stateOf(alice.get)).sessions.find((s) => s.id === "sess-a")?.group === id && (await alice.get(`/api/groups/${id}`)).thread_ids?.join() === "sess-a", "a thread in it that's public itself shows in it");
  const theirs = await alice.get(`/api/groups/${id}/file?path=notes/plan.md`);
  const theirVersions = (await alice.get(`/api/groups/${id}/versions?path=notes/plan.md`)).versions || [];
  check(theirs.status === 200 && theirs.text === "# Plan\nv1" && theirVersions.length === 3, "they read its files, and their versions");
  check(theirVersions.at(-1).by?.post === null && theirVersions.at(-1).by?.agent === null && !theirVersions.some((v) => v.sha), "without which private thread or agent wrote one");
  check((await alice.post(`/api/groups/${id}/files`, { path: "x.md", text: "x" })).status === 404 && (await alice.post(`/api/groups/${id}/notes`, { text: "hi" })).status === 404 && (await alice.post(`/api/groups/${id}`, { name: "Mine now" })).status === 404, "only its owner changes it");
  check(/The group is public: its owner's contacts see/.test((await osprey.get("/context")).text || ""), "its threads are told it's public, to whom");
  await owner.post(`/api/groups/${id}/visibility`, { visibility: "private" });
  check((await alice.get(`/api/groups/${id}`)).status === 404 && !((await stateOf(alice.get)).groups || []).length && !(await stateOf(alice.get)).sessions.find((s) => s.id === "sess-a")?.group, "made private again, his contact doesn't see it, or that a thread is in it");

  // ---------- ab_group_read ----------
  const overview = (await osprey.get("/group")).text || "";
  check(/Other threads \(1\):\n  Codex heron "Tasks in a sheet on phones": idle\. Latest: Opened PR #52/.test(overview) && /Files \(1\)/.test(overview) && /notes\/plan\.md  v3/.test(overview) && /Release is Tuesday/.test(overview), "ab_group_read gives the group: its threads, notes and files");
  const one = (await osprey.get("/group?thread=heron")).text || "";
  check(/^Codex heron "Tasks in a sheet on phones": idle\./.test(one) && /Results:\n  .*Opened PR #52/.test(one), "and one thread in it, as the others read it");
  check((await gull.get("/group")).status === 404, "a thread in no group is told it isn't in one");

  // ---------- its tasks ----------
  const tk = await owner.post("/api/tasks", { text: "Write the 0.4 release notes", group: id });
  check(tk.status === 200 && ((await stateOf(owner.get)).tasks || []).find((t) => t.id === tk.id)?.group === id, "a task goes in a group, as one goes on a page");
  check(new RegExp(`The group's tasks \\(1 open[^\\n]*\\n  \\[${tk.id}\\] Write the 0\\.4 release notes`).test((await osprey.get("/context")).text || ""), "a thread in the group is told its tasks, by id");
  check(/oscar added a task: Write the 0\.4 release notes/.test(await prompted(osprey)), "and hears when one is added");
  check(((await osprey.get("/tasks")).open || []).find((t) => t.id === tk.id)?.for === "group" && /Tasks \(1 open\):\n  \[k/.test((await osprey.get("/group")).text || ""), "ab_tasks puts the group's tasks first after its own, and ab_group_read lists them");
  await osprey.post("/tasks/done", { ids: [tk.id] });
  check(/Claude osprey ticked off a task: Write the 0\.4/.test(await prompted(heron)) && !/ticked off/.test(await prompted(osprey)), "a thread ticks one off, and the others hear it");
  const todo = await heron.post("/todos", { text: "Approve the phone build", later: true });
  check(((await stateOf(owner.get)).tasks || []).find((t) => t.id === todo.id)?.group === id, "a to-do for later a thread in the group leaves goes in the group");
  const own = await heron.post("/todos", { text: "Restart the simulator on the build Mac" });
  const ownRow = ((await stateOf(owner.get)).tasks || []).find((t) => t.id === own.id);
  check(own.thread && ownRow?.scope === "thread" && !ownRow.group && !/Restart the simulator/.test(await prompted(osprey)), "one about its own work stays on its thread, out of the group: the others don't hear it");
  const sneaky = await alice.post("/api/tasks", { text: "In oscar's group", group: id });
  check(sneaky.status === 200 && !((await stateOf(alice.get)).tasks || []).find((t) => t.id === sneaky.id)?.group, "nobody else puts a task in it");

  // ---------- its WIP ----------
  const pr = { id: "ws1-pr61", kind: "pr", title: "Tasks in a sheet on phones", ref: "#61", repo: "app", url: "https://github.com/acme/app/pull/61" };
  check((await owner.post(`/api/groups/${id}/wips`, { wip: pr })).status === 200 && (await owner.get(`/api/groups/${id}`)).wips?.[0]?.id === "ws1-pr61", "a pull request goes in a group");
  check(/The branches and pull requests oscar put in the group:\n  pull request #61 "Tasks in a sheet on phones" \(https:\/\/github\.com\/acme\/app\/pull\/61\)/.test((await osprey.get("/context")).text || ""), "a thread in the group is told its WIP");
  check(/oscar put pull request #61 "Tasks in a sheet on phones" \(https:/.test(await prompted(osprey)), "and hears when one is put in it");
  await owner.post(`/api/groups/${id}/wips`, { wip: { id: "0a1b2c3d4e5f", kind: "branch", title: "Retry the sync", ref: "fix-sync", repo: "erp-sync" } });
  check(/WIP oscar put in it \(2\):\n  pull request #61[^\n]*\n  the branch fix-sync in erp-sync \("Retry the sync"\)/.test((await osprey.get("/group")).text || ""), "and a branch; ab_group_read lists them");
  check((await alice.post(`/api/groups/${id}/wips`, { wip: pr })).status === 404 && (await owner.post(`/api/groups/${id}/wips`, { wip: { id: "no spaces" } })).status === 400, "nobody else puts one in it, and it says which");
  await owner.post(`/api/groups/${id}/visibility`, { visibility: "public" });
  const peek = await alice.get(`/api/groups/${id}`);
  check(peek.status === 200 && !("wips" in peek) && !((await stateOf(alice.get)).groups || []).some((g) => "wips" in g), "someone who sees it public doesn't see its WIP");
  await owner.post(`/api/groups/${id}/visibility`, { visibility: "private" });
  await owner.post(`/api/groups/${id}/wips`, { wip: { id: "0a1b2c3d4e5f" }, remove: true });
  check((await owner.get(`/api/groups/${id}`)).wips?.length === 1 && /oscar took the branch fix-sync in erp-sync \("Retry the sync"\) out of the group/.test(await prompted(osprey)), "one taken out is gone, and its threads hear so, by what it was");

  // ---------- Broadcast ----------
  await prompted(osprey);
  await prompted(heron);
  const sent = await owner.post("/api/sessions/sess-a/messages", { text: "Freeze main at 5pm.", broadcast: id });
  const got = ((await osprey.get("/events?ack=1")).events || []).map((e) => e.event);
  check(sent.status === 200 && got.some((e) => e.type === "message" && e.text?.startsWith("Freeze main at 5pm.") && e.text.includes('oscar sent this message to every thread in the group "agentbook 0.4", not only this one.')), "a broadcast reaches a thread as a message, and its agent is told it went to the whole group");
  const bc = await owner.post(`/api/groups/${id}/notes`, { text: "Freeze main at 5pm.", told: ["sess-a", "sess-zzz"] });
  check(bc.status === 200 && (await owner.get(`/api/groups/${id}`)).notes?.[0]?.told?.join() === "sess-a" && bc.reaches?.includes("heron") && !bc.reaches?.includes("osprey"), "it's kept in the group, naming the threads it went to (only ones in it)");
  check(!/Freeze main/.test(await prompted(osprey)) && /oscar sent every thread in the group a message: Freeze main at 5pm\./.test(await prompted(heron)), "a thread it went to isn't told it again; the others hear it with their next message");

  // ---------- its pages and notes ----------
  const pg = await owner.post("/api/pages", { title: "Release dashboard" });
  const nt = await owner.post("/api/notes", { title: "Release checklist" });
  check((await owner.post(`/api/groups/${id}/items`, { kind: "page", id: pg.id })).status === 200 && (await owner.post(`/api/groups/${id}/items`, { kind: "note", id: nt.id })).status === 200, "its owner puts a page and a note of theirs in it");
  const withThings = await owner.get(`/api/groups/${id}`);
  check(withThings.pages?.[0]?.id === pg.id && withThings.docs?.[0]?.id === nt.id && ((await stateOf(owner.get)).groups || []).find((x) => x.id === id)?.pages?.length === 1, "and the group has them, on its page and in the chrome");
  const ctx = (await osprey.get("/context")).text || "";
  check(ctx.includes(`The group's pages, by id (ab_page_read reads one):\n  ${pg.id}: "Release dashboard"`) && ctx.includes(`The group's notes, by id (ab_note_read reads one):\n  ${nt.id}: "Release checklist"`), "a thread in the group is told them, by id");
  check((await prompted(osprey)).includes(`oscar put the page "Release dashboard" (${pg.id}) in the group.`), "and hears when one is put in it");
  check(new RegExp(`Pages \\(1\\), by id[^\\n]*\\n  ${pg.id}: "Release dashboard"`).test((await osprey.get("/group")).text || ""), "ab_group_read lists them");
  check((await alice.post(`/api/groups/${id}/items`, { kind: "page", id: pg.id })).status === 404 && (await owner.post(`/api/groups/${id}/items`, { kind: "page", id: "no-such-page" })).status === 404 && (await owner.post(`/api/groups/${id}/items`, { kind: "file", id: pg.id })).status === 400, "nobody else puts one in it, nor one that isn't there");
  await owner.post(`/api/groups/${id}/visibility`, { visibility: "public" });
  const peek2 = await alice.get(`/api/groups/${id}`);
  check(peek2.status === 200 && !("pages" in peek2) && !("docs" in peek2), "someone who sees it public doesn't see its pages or notes");
  await owner.post(`/api/groups/${id}/visibility`, { visibility: "private" });
  await owner.post(`/api/groups/${id}/items`, { kind: "note", id: nt.id, remove: true });
  check(!(await owner.get(`/api/groups/${id}`)).docs?.length && (await prompted(osprey)).includes(`oscar took the note "Release checklist" (${nt.id}) out of the group.`), "one taken out is gone, and its threads hear so");

  // ---------- starting a thread in it ----------
  // In a workspace, it gets the group's folder with --add-dir, which Claude Code refuses when it doesn't trust it. Before
  // the start below, nothing has trusted it yet.
  fs.mkdirSync(path.join(HOME, "claude"), { recursive: true });
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-proj");
  const inProject = await owner.post("/api/launch", { prompt: "Review it", agent: "claude", group: id, root: project });
  const trust = JSON.parse(fs.readFileSync(path.join(HOME, "claude", ".claude.json"), "utf8")).projects || {};
  check(inProject.status === 200 && trust[fs.realpathSync(path.join(HOME, "cli", "groups", id))]?.hasTrustDialogAccepted === true && !trust[fs.realpathSync(project)], "a thread started in a group in a workspace starts: agentbook trusts the group's folder in Claude Code, and only that");
  fs.writeFileSync(path.join(FAKE, "next.txt"), "sess-new");
  const launched = await owner.post("/api/launch", { prompt: "Write the release notes", agent: "claude", group: id });
  const call = fs
    .readFileSync(path.join(FAKE, "calls.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .filter((c) => c.args.includes("--bg"))
    .at(-1);
  const dir = path.join(HOME, "cli", "groups", id);
  check(launched.status === 200 && call.args.includes("--add-dir") && call.args[call.args.indexOf("--add-dir") + 1] === dir && fs.realpathSync(call.cwd) === fs.realpathSync(dir), "a thread started in a group can write its folder, and with no workspace it starts there");
  await req("POST", "/api/hello", { body: { proc: "box-4", label: "wren", agent: "Claude", session_id: "sess-new", cwd: dir, launch: launched.lid } });
  check((await stateOf(owner.get)).sessions.find((s) => s.id === "sess-new")?.group === id && /This thread is in the group "agentbook 0\.4"/.test((await agent("box-4").get("/context")).text || ""), "and it joins the group when it starts, and is told so");
  check(!/Opened PR #52|Release is Tuesday/.test(await prompted(agent("box-4"))), "what happened before it joined is context, not news");

  // ---------- leaving ----------
  await owner.post(`/api/groups/${id}/threads`, { post: "sess-b", remove: true });
  check(!(await stateOf(owner.get)).sessions.find((s) => s.id === "sess-b")?.group && !/in the group/.test((await heron.get("/context")).text || "") && /Codex heron left the group/.test(await prompted(osprey)), "a thread taken out of it stops hearing from it, and the others hear it left");
  await owner.post("/api/groups", { name: "Reliability" });
  await owner.post("/api/groups/reliability/threads", { post: "sess-c" });
  await owner.post("/api/groups/reliability/threads", { post: "sess-a" });
  check((await stateOf(owner.get)).sessions.find((s) => s.id === "sess-a")?.group === "reliability", "a thread is in one group at most: adding it to another moves it");
  await prompted(osprey);
  await owner.post("/api/groups/reliability/wips", { wip: pr });
  check(!(await owner.get(`/api/groups/${id}`)).wips?.length && (await owner.get("/api/groups/reliability")).wips?.[0]?.id === "ws1-pr61" && /oscar put pull request #61/.test(await prompted(osprey)) && (await owner.get(`/api/groups/${id}`)).events?.some((e) => /moved pull request #61 "Tasks in a sheet on phones" \(https:[^)]*\) to the group "Reliability"/.test(e.text)), "and so is a WIP: put in another, it moves, and the one it left says where");

  await owner.post("/api/groups/reliability/items", { kind: "page", id: pg.id });
  check(!(await owner.get(`/api/groups/${id}`)).pages?.length && (await owner.get("/api/groups/reliability")).pages?.[0]?.id === pg.id && (await owner.get(`/api/groups/${id}`)).events?.some((e) => e.text === `oscar moved the page "Release dashboard" (${pg.id}) to the group "Reliability".`), "and so is a page: put in another, it moves, and the one it left says where");

  // ---------- an agent puts a thread in one (ab_group_add) ----------
  // heron is in no group now; osprey and gull are in Reliability.
  const which = await heron.post("/group/threads", {});
  check(which.status === 400 && /this thread isn't in one\. [^]*"agentbook 0\.4" \(agentbook-0-4\)/.test(which.error) && !/Reliability/.test(which.error), `a thread in no group that names none is told the groups its agent is in, and no others (${which.error})`);
  check((await heron.post("/group/threads", { group: "Launch" })).status === 404, "and one that isn't there is refused");
  const joined = await heron.post("/group/threads", { group: "agentbook 0.4" });
  check(joined.status === 200 && /This thread is in the group "agentbook 0\.4" now/.test(joined.text) && (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-b")?.group === id, "an agent puts its own thread in a group, by the group's name");
  check(/This thread is in the group "agentbook 0\.4"/.test((await heron.get("/context")).text || ""), "and it's told about the group as one the person put in is");
  const stays = await osprey.post("/group/threads", { thread: "heron" });
  check(stays.status === 409 && /heron "Tasks in a sheet on phones" is in the group "agentbook 0\.4"\. Say move: true/.test(stays.error) && (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-b")?.group === id, "an agent doesn't take another thread out of a group it's in, unless it says move");
  await prompted(gull);
  const notIn = await osprey.post("/group/threads", { thread: "heron", move: true });
  check(notIn.status === 403 && /Codex isn't in "Reliability"/.test(notIn.error) && (await heron.post("/group/threads", { group: "Reliability", move: true })).status === 404, `an agent puts no agent in a group, itself neither (${notIn.error})`);
  await owner.post("/api/groups/reliability/agents", { agent: "codex" });
  const moved = await osprey.post("/group/threads", { thread: "heron", move: true });
  check(moved.status === 200 && /heron is in the group "Reliability" now, out of "agentbook 0\.4"/.test(moved.text) && (await stateOf(owner.get)).sessions.find((s) => s.id === "sess-b")?.group === "reliability", "with move, it puts another thread of the person's in its own group, by that thread's name");
  check(/Codex heron joined the group: "Tasks in a sheet on phones"\. Claude osprey put it in\./.test(await prompted(gull)), "and the group's threads hear who put it in");
  check((await osprey.post("/group/threads", { thread: "heron" })).text === 'Codex heron "Tasks in a sheet on phones" is in "Reliability" already.', "putting in one that's there already changes nothing");
  check((await osprey.post("/group/threads", { thread: "no-such-thread" })).status === 404, "a thread that isn't there, or isn't the person's, is refused");

  // ---------- it all survives a restart ----------
  await sleep(500);
  await stop();
  await start();
  const back = await owner.get(`/api/groups/${id}`);
  check(back.name === "agentbook 0.4" && back.notes?.length === 2 && back.file_list?.some((f) => f.path === "notes/plan.md" && f.v === 3) && back.events?.length > 3, "groups, their notes, files and what happened survive a restart");
  check(((await owner.get(`/api/groups/${id}/versions?path=notes/plan.md`)).versions || []).length === 3, "and every version");
  check((await stateOf(owner.get)).sessions.find((s) => s.id === "sess-a")?.group === "reliability" && /This thread is in the group "Reliability"/.test((await osprey.get("/context")).text || ""), "and which group each thread is in");
  check((await owner.get("/api/groups/reliability")).wips?.map((w) => w.id).join() === "ws1-pr61", "and which WIP");
  check((await owner.get("/api/groups/reliability")).pages?.map((w) => w.id).join() === pg.id, "and which pages");
} finally {
  await stop().catch(() => {});
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
