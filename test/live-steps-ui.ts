#!/usr/bin/env node
// What a thread's page shows as its agent works, in a real browser (headless Chrome): Working as soon as you send, while
// agentbook still wakes the thread, with no Stop for a turn that hasn't started; a Codex reply growing in its
// conversation as it's written, said there once and not on the live line too; then the reply, in its place.
// (What the server sends and how fast: live-steps.ts.)
// Run: node test/live-steps-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures of each)

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const ID = "bg-wakes";
let env: NodeJS.ProcessEnv = {};
let fakeCodex: ReturnType<typeof spawnTied> | null = null;
const t = await start("live-steps-ui", 5160, 20, (home) => {
  const FAKE = path.join(home, "fake-claude");
  const SOCK = path.join(home, "codex.sock");
  fs.mkdirSync(FAKE);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: ID, sessionId: ID, kind: "background", state: "working", status: "idle", cwd: path.join(home, "dev", "app"), pid: 5000, name: ID }]));
  fakeCodex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, path.join(home, "codex.jsonl"), path.join(home, "dev", "app")], { stdio: "ignore" });
  env = { FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "1000", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(home, "codex-cli.jsonl"), AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0" };
  return env;
});
const { req, cookie, HOME, URL, project } = t;
const hook = (event: string, input: object) =>
  new Promise<void>((done, fail) => {
    const mine: NodeJS.ProcessEnv = { ...process.env, ...env, AGENTBOOK_HOME: HOME, AGENTBOOK_URL: URL, AGENTBOOK_PORT: new globalThis.URL(URL).port, AGENTBOOK_PID: "7000" };
    for (const k of ["AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete mine[k];
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: mine, stdio: ["pipe", "ignore", "ignore"], timeout: 15000 });
    child.on("error", fail).on("exit", () => done());
    child.stdin.end(JSON.stringify({ session_id: ID, cwd: project, ...input }));
  });
// Each different thing the page showed at its conversation's end, and when: what its agent says as it works, its live
// line, whether Stop is offered, its last reply.
const WATCH = `(() => {
  window.__seen = [];
  const look = () => {
    const text = (sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent.trim());
    const now = { say: text(".cmt-say .md").at(-1) || "", live: text(".cmt-now .live b").at(-1) || "", stop: !!document.querySelector("[data-stop]"), reply: text(".cmt-agent:not(.cmt-say):not(.cmt-now) .cmt-bub .md").at(-1) || "" };
    const json = JSON.stringify(now);
    if (json !== window.__last) { window.__last = json; window.__seen.push({ at: Date.now(), ...now }); }
  };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  look();
})()`;
interface Seen {
  at: number;
  say: string;
  live: string;
  stop: boolean;
  reply: string;
}
try {
  const tab = await t.openTab();
  const box = (id: string) => `form[data-comment="${id}"] .text-box`;
  const seen = async () => (await tab.js("window.__seen")) as Seen[];
  const write = async (id: string, text: string) => {
    await until(() => tab.js(`!!document.querySelector('${box(id)} [contenteditable], ${box(id)} textarea')`));
    await tab.js(WATCH);
    await tab.js(`document.querySelector('${box(id)} [contenteditable], ${box(id)} textarea').focus()`);
    await tab.type(text);
    await sleep(150);
    const at = Date.now();
    await tab.key("Enter");
    return at;
  };

  // ---------- a Claude thread agentbook wakes ----------
  await hook("SessionStart", { source: "startup" });
  await hook("UserPromptSubmit", { prompt: "Work on it" });
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done. Which one?" });
  await until(async () => !(await req("GET", `/api/sessions/${ID}`, { cookie })).busy);
  await sleep(2500); // its runtime seen as a background session's, and its turn's end settled
  fs.writeFileSync(path.join(HOME, "fake-claude", "slow-stop.txt"), "3000");
  await tab.go(`#/threads/${ID}`);
  const sent = await write(ID, "The second one");
  await until(async () => (await seen()).some((x) => x.at >= sent && x.live));
  const first = (await seen()).find((x) => x.at >= sent && x.live);
  console.log(`      Working shows ${first ? first.at - sent : "-"} ms after Enter`);
  await tab.shot("waking");
  check(first?.live === "Working" && first.at - sent < 1200, "Working shows as soon as you send, while the thread is still being woken", JSON.stringify(first));
  check(!!first && !first.stop, "with no Stop, as no turn has started");

  // ---------- a Codex reply, as it's written ----------
  await until(async () => (await req("GET", "/api/sessions/th-live", { cookie })).rt?.name === "Codex");
  await tab.go("#/threads/th-live");
  const FULL = "Here is the plan.\n\nFirst the schema, then the import, and last the page that shows it all.";
  const flat = (x: string) => x.replace(/\s+/g, "");
  const asked = await write("th-live", "write it out");
  await until(async () => (await seen()).filter((x) => x.say).length >= 5);
  await tab.shot("writing");
  await until(async () => flat((await seen()).at(-1)?.reply || "") === flat(FULL));
  await sleep(600);
  await tab.shot("written");
  const all = (await seen()).filter((x) => x.at >= asked);
  const grew = all.filter((x) => x.say).map((x) => flat(x.say)).filter((x, i, l) => x !== l[i - 1]);
  console.log(`      its words came in ${grew.length} parts, the first ${(all.find((x) => x.say)?.at || 0) - asked} ms after Enter`);
  check(grew.length >= 5 && grew.every((x, i) => flat(FULL).startsWith(x) && (!i || x.length > grew[i - 1].length)), "what it writes grows in its conversation", JSON.stringify(grew));
  check(all.filter((x) => x.say).every((x) => !x.live || x.live === "Working"), "said once: its live line doesn't say the same words", JSON.stringify(all.map((x) => x.live)));
  const last = all.at(-1);
  check(flat(last?.reply || "") === flat(FULL) && !last?.say && !last?.live, "then it's the reply, in its place", JSON.stringify(last));
  const gap = all.findIndex((x) => flat(x.reply) === flat(FULL));
  check(!all.slice(0, gap).some((x, i, l) => i > 0 && !x.say && l[i - 1].say), "and never gone in between", JSON.stringify(all.slice(gap - 3, gap + 2)));
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  console.error(e);
  check(false, "it ran to its end");
} finally {
  fakeCodex?.kill();
}
await t.end();
