#!/usr/bin/env node
// A folder that isn't a git repo: agentbook runs no git there. On a Mac without Apple's developer tools, git is a
// placeholder that opens a window offering to install them, and agentbook looks at a folder with a thread several times
// a minute. A real agentbook with a thread in a folder of notes and the same thread in a repo beside it, and a git on the
// PATH that writes down what it's asked; then what counts as a repo, against what git itself says.
// Run: node test/plain-folder.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inRepo } from "../plugin/lib/common.ts";
import { startApis } from "./fake-apis.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-plain-folder-")));
const PORT = testPort(5010, 40);
const URL = `http://127.0.0.1:${PORT}`;
const HOST = os.hostname().split(".")[0];

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond || more === "" ? "" : `\n      ${typeof more === "string" ? more : JSON.stringify(more)}`}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};

// A git of ours first on the PATH: it writes down where it's run and what it's asked, then does it.
const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
const LOG = path.join(HOME, "asked");
fs.mkdirSync(path.join(HOME, "bin"));
fs.writeFileSync(path.join(HOME, "bin", "git"), `#!/bin/sh\necho "$PWD | $*" >> "${LOG}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
const asked = (dir: string) => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter((l) => l.includes(dir)) : []);
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync(realGit, ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
  if (r.status) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

const plain = path.join(HOME, "dev", "Garden plan");
const repo = path.join(HOME, "dev", "app");
for (const dir of [plain, repo]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "beds.txt"), "Bed 1: beans\n");
}
git(repo, "init", "-q", "-b", "main");
git(repo, "add", "-A");
git(repo, "commit", "-q", "-m", "start");

const fake = await startApis();
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
process.env.PATH = `${path.join(HOME, "bin")}:${process.env.PATH}`;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE_ROUTINES: "0",
  AGENTBOOK_OPENAI_URL: `${fake.url}/openai`,
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"),
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR);

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
let COOKIE = "";
const call = async (method: string, p: string, body?: object): Promise<Json> => {
  const r = await fetch(URL + p, { method, headers: { ...(COOKIE ? { cookie: COOKIE } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  if (cookie && !COOKIE) COOKIE = cookie;
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const get = (p: string) => call("GET", p);
const hook = (event: string, dir: string, pid: number, input: object) =>
  spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: dir, ...input }), env: { ...env, AGENTBOOK_PID: String(pid) }, cwd: dir, encoding: "utf8", timeout: 20000 });

// A thread in `dir`, whose one turn writes a file there, and all that the page asks about it and its folder.
async function work(dir: string, id: string, pid: number) {
  const transcript = path.join(HOME, `${id}.jsonl`);
  const write = (...entries: object[]) => fs.appendFileSync(transcript, entries.map((e) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...e })}\n`).join(""));
  write({ type: "user", message: { content: "Plan the beds" } });
  hook("SessionStart", dir, pid, { session_id: id, source: "startup", transcript_path: transcript });
  hook("UserPromptSubmit", dir, pid, { session_id: id, prompt: "Plan the beds", transcript_path: transcript });
  const file = path.join(dir, "plan.md");
  const content = "Beans first\n";
  fs.writeFileSync(file, content);
  write(
    { type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "e1", name: "Write", input: { file_path: file } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "e1", content: "ok" }] }, toolUseResult: { type: "create", filePath: file, content, structuredPatch: [], originalFile: null } },
  );
  hook("Stop", dir, pid, { session_id: id, stop_hook_active: false, last_assistant_message: "Done.", transcript_path: transcript });
  const thread = async () => (await stateOf(get)).sessions?.find((s) => s.id === id);
  const line = await until(async () => (await thread())?.updates.find((u) => u.changes));
  const changes = await get(`/api/sessions/${id}/changes?scope=all`);
  const picture = await call("POST", `/api/procs/${HOST}-${pid}/apis/call`, { api: "openai.image", input: { prompt: "a bean", n: 1 }, dir, here: true });
  const branches = await get(`/api/branches?root=${encodeURIComponent(dir)}`);
  const ws = (await call("POST", "/api/workspaces", { folder: { path: dir }, name: id })).id;
  const [at] = (await get(`/api/workspaces/${ws}/pipelines`)).checkouts || [];
  const pipelines = await get(`/api/workspaces/${ws}/pipelines?${new URLSearchParams({ view: "catalog", machine: at?.machine, folder: at?.folder })}`);
  const worktree = await call("POST", "/api/launch", { agent: "claude", root: dir, prompt: "Again, on its own", worktree: true });
  await sleep(1500); // the page's folders are looked at in the background
  const folder = (await stateOf(get)).folders?.find((f) => f.root === dir);
  return { thread: await thread(), line, changes, picture, branches, pipelines, worktree, folder };
}

try {
  await until(async () => (await fetch(`${URL}/api/health`).catch(() => null))?.ok, 30e3);
  await call("POST", "/api/auth/test-person", { username: "ada" });
  await call("POST", "/api/connectors", { kind: "openai", api_key: fake.openaiKey });
  await call("POST", "/api/connectors", { id: "openai", settings: { api_image: "on" } });

  const p = await work(plain, "garden", 8101);
  check(p.thread?.root === plain && p.thread.repo === "Garden plan" && !p.thread.branch, "a thread in a folder that isn't a repo is that folder's, on no branch", p.thread);
  check(p.line?.text.startsWith("Changed plan.md") && !p.line.changes.reach && p.changes.files?.[0]?.path === "plan.md", "its turn says what it changed", p.line);
  check(p.picture.saved?.[0]?.path.startsWith(path.join(plain, ".agentbook", "api")), "a picture it made is saved there", p.picture);
  check(p.folder && !p.folder.branch && !p.folder.branches && !p.folder.wip, "the page shows the folder with no branch", p.folder);
  check(p.branches.status === 404 && p.branches.error === `${plain} isn't a git checkout.`, "asked for its branches, it has none", p.branches);
  check(p.pipelines.status === 409 && p.pipelines.error === "No Git commit in the workspace folder.", "nor pipelines", p.pipelines);
  check(p.worktree.status === 409 && p.worktree.error === "Garden plan isn't a git checkout, so it has no branches to pick from.", "nor a worktree for a new thread", p.worktree);
  check(!asked(plain).length, "and git wasn't run there once", asked(plain).join("\n      "));

  // The same in a repo, so what's above would show if git were run.
  const r = await work(repo, "app", 8102);
  check(r.thread?.root === repo && r.thread.branch === "main", "a thread in a repo is on its branch", r.thread);
  check(r.line?.changes.reach?.changed === 1, "its turn says how far the change reaches", r.line);
  check(r.folder?.branch === "main" && r.branches.branch === "main" && r.pipelines.status === 200 && r.worktree.status === 200, "its branch, its pipelines and a worktree are there", { folder: r.folder, branches: r.branches, pipelines: r.pipelines, worktree: r.worktree });
  check(fs.readFileSync(path.join(repo, ".git", "info", "exclude"), "utf8").includes(".agentbook/api/"), "a picture it made is kept out of the repo's commits");
  check(asked(repo).length > 5, "and git was asked", asked(repo));
} finally {
  server.kill();
  fake.close?.();
}

// What counts as a repo: a folder in one, a worktree, a bare repo, a link into one, as git itself says of each.
{
  const at = (...p: string[]) => path.join(HOME, "dev", ...p);
  fs.mkdirSync(at("app", "src", "deep"), { recursive: true });
  for (const name of ["Head", "Objects"]) fs.mkdirSync(at("Garden plan", name));
  git(repo, "worktree", "add", "-q", "-b", "two", at("app two"));
  git(repo, "clone", "-q", "--bare", repo, at("app.git"));
  fs.symlinkSync(at("app", "src"), at("link"));
  const says = (dir: string) => spawnSync(realGit, ["-C", dir, "rev-parse", "--git-dir"]).status === 0;
  const repos = [repo, at("app", "src", "deep"), at("app two"), at("app.git"), at("app.git", "refs"), at("link")];
  const others = [plain, at("Garden plan", "Head"), at(), at("gone")];
  check(repos.every(says) && !others.some(says), "git knows which of these folders are in a repo");
  check(repos.every(inRepo) && !others.some(inRepo), "and agentbook says the same, without git", [...repos, ...others].filter((d) => inRepo(d) !== says(d)));
  process.env.GIT_DIR = path.join(repo, ".git");
  check(inRepo(plain), "a session told where its repo is (GIT_DIR) is in one, wherever its folder is");
  delete process.env.GIT_DIR;
}

console.log(failures ? `\n${failures} check(s) failed\n(test data in ${HOME}, kept a day)` : "\nAll checks passed");
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
