#!/usr/bin/env node
// What someone else writes on your thread, in a real browser (web/components/thread/SubPane.tsx): each message is held
// in their card until you press Send or Reject, one at a time or all of theirs at once. Your agent gets what you send,
// several as one message, and never what you reject; Undo on a rejection holds it again. On a thread's page, on its
// feed card, and on a phone. How a message gets here from another agentbook is test/people.ts's.
// Run: node test/held-ui.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { fakeRelay } from "./fake-relay.ts";
import { browserFor, hasChrome, sleep, until as untilFor } from "./harness-chrome.ts";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";

if (!hasChrome) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}
let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const until = <T>(f: () => Promise<T>, ms = 6000) => untilFor(f, ms);

// The page is oscar's account's (`agentbook login`, on the tests' own relay): what other people write only comes to a
// page that is someone's.
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-held-ui-")));
const HOME = path.join(BASE, "oscar");
const project = path.join(BASE, "app");
for (const d of [path.join(HOME, "cli"), project]) fs.mkdirSync(d, { recursive: true });
const PORT = await freePort(5440, 10);
const URL = `http://127.0.0.1:${PORT}`;
const relay = await fakeRelay();
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, HOME: BASE, CLAUDE_CONFIG_DIR: path.join(BASE, ".claude"), AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_MACHINE: "orchard", AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_IROH: "local" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete env[k];
const login = await new Promise<string>((resolve) => {
  const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let answered = false;
  const take = (b: Buffer) => {
    out += b;
    const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
    if (code && !answered) (answered = true), setTimeout(() => relay.approve(code, crypto.randomUUID()), 50);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  child.on("exit", (status) => resolve(status === 0 ? "" : out || `exit ${status}`));
});
const server = spawnAgentbook({ env, stdio: "ignore" });
const req = async (method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> => {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...((await r.json().catch(() => ({}))) as Json) };
};
let browser: Awaited<ReturnType<typeof browserFor>> | null = null;
try {
  check(!login && (await untilFor(async () => (await fetch(`${URL}/api/health`)).ok, 30e3)), "oscar's page runs, on his account", login);
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } })).cookie as string;
  const aliceId = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice Lee" } })).user?.id as string;

  // A thread of his: a Claude Code session, its hooks as Claude Code runs them.
  const T = path.join(BASE, "sess-a.jsonl");
  const at = new Date().toISOString();
  fs.writeFileSync(T, [{ type: "user", timestamp: at, message: { role: "user", content: "Rotate the keys" } }, { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "The staging keys are rotated." }] } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
  for (const [event, more] of [["SessionStart", { source: "startup" }], ["UserPromptSubmit", { prompt: "Rotate the keys" }], ["Stop", { last_assistant_message: "The staging keys are rotated." }]] as const)
    spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: "sess-a", cwd: project, transcript_path: T, ...more }), env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_PID: "970301", AGENTBOOK_LABEL: "osprey" }, encoding: "utf8", timeout: 30e3 });
  const row = await until(async () => {
    const f = await req("GET", "/api/q/feed?feed=1&n=20", { cookie });
    return (Object.values(f.records || {}) as Json[]).find((x) => x.session_id === "sess-a" || x.label === "osprey") || null;
  }, 15e3);
  const ID = String(row?.id || "");
  check(!!aliceId && !!ID, "with a thread of his, and alice, whom his page knows", JSON.stringify(row)?.slice(0, 200));
  // Done with the setup wizard, so his page opens on what he goes to.
  await req("POST", "/api/history", { cookie, body: { machine: "orchard", days: 0, out_agents: [], out_folders: [], codex_tools: false, claude_plugin: false } });

  // Her messages, as her agentbook's would be kept.
  const db = new DatabaseSync(path.join(HOME, "storage.db"));
  db.exec("pragma busy_timeout = 5000");
  let n = 0;
  const writes = (text: string) => {
    const id = `c-${++n}`;
    db.prepare("insert into remote_comments (id, thread, user_id, text, at) values (?, ?, ?, ?, ?)").run(id, ID, aliceId, text, new Date(Date.now() + n * 1000).toISOString());
    return id;
  };
  const said = async (): Promise<Json[]> => ((await req("GET", `/api/threads/${encodeURIComponent(ID)}/people`, { cookie })) as Json).said || [];
  const one = async (id: string) => (await said()).find((x) => x.id === id);
  const got = async () => {
    const q = (await req("GET", `/api/q/thread/${encodeURIComponent(ID)}?n=40`, { cookie })) as Json;
    return [...(q.messages || []).map((k: string) => q.records?.[k]?.text), ...(q.records?.[`thread:${ID}`]?.waiting || []).map((w: Json) => w.text || w.args?.text)].filter(Boolean) as string[];
  };
  const first = writes("Did you try the staging vault?");

  browser = await browserFor("held-ui", URL, cookie);
  const tab = await browser.openTab(cookie, 1280, 1000);
  type Tab = typeof tab;
  const msg = (id: string) => `[data-person-msg="${id}"]`;
  const text = (sel: string, on: Tab = tab) => on.js(`(document.querySelector(${JSON.stringify(sel)})?.innerText || '').replace(/\\s+/g, ' ').trim()`) as Promise<string>;
  const has = (sel: string, on: Tab = tab) => on.js(`!!document.querySelector(${JSON.stringify(sel)})`);
  const press = async (sel: string, on: Tab = tab) => !!(await until(() => on.js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || b.disabled) return false; b.click(); return true; })()`), 8000));
  const toast = (on: Tab = tab) => text(".toast", on);
  const tabOf = `[data-sub-tab="u:alice"]`;

  // ---------- one held, on the thread's page ----------
  await tab.go(`#/threads/${encodeURIComponent(ID)}`);
  check(await press(tabOf), "alice has a tab on the thread");
  check(!!(await until(() => has(msg(first)))), "with what she wrote");
  if (failures) throw new Error("her messages aren't on the page, so nothing after this says anything");
  const held = await text(msg(first));
  check(/Did you try the staging vault\? Held Send to Claude osprey Reject$/.test(held), "held, with Send to Claude osprey and Reject under the message", held);
  check(!(await has("[data-person-held]")), "and no batch for just one");
  check(await until(() => has(".person-box textarea")), "and the box that replies to her");
  await tab.shot("held-one");

  // ---------- rejected, and Undo ----------
  await press(`[data-person-reject="${first}"]`);
  check(!!(await until(async () => /Rejected · \d/.test(await text(msg(first))))), "rejected, the message stays, saying when", await text(msg(first)));
  check(!!(await until(async () => /^Rejected\. Undo$/.test(await toast()))) && !!(await one(first))?.rejected, "and the toast has Undo", await toast());
  check(await tab.js(`+getComputedStyle(document.querySelector(${JSON.stringify(`${msg(first)} .md, ${msg(first)} .subx-bub > :not(.held-done)`)})).opacity < 1`), "faded");
  await tab.shot("held-rejected");
  await press(".toast button");
  check(!!(await until(async () => /Held Send to Claude osprey Reject$/.test(await text(msg(first))))) && (await one(first))?.held === true, "Undo holds it again", await text(msg(first)));

  // ---------- several at once ----------
  const second = writes("The old key still works in CI.");
  const third = writes("And the README names the old one.");
  await tab.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf);
  check(!!(await until(async () => /Alice Lee Send 3 Reject 3$/.test(await text("[data-person-held]")))), "three held: Send 3 and Reject 3 beside her name", await text("[data-person-held]"));
  await tab.shot("held-three");
  await press(`[data-person-reject="${second}"]`);
  check(!!(await until(async () => /Send 2 Reject 2$/.test(await text("[data-person-held]")))), "one rejected leaves two", await text("[data-person-held]"));
  const stale = await req("POST", `/api/threads/${encodeURIComponent(ID)}/people/pass`, { cookie, body: { ids: [first, second, third] } });
  check(stale.status === 409 && /rejected already/.test(stale.error || "") && !(await got()).some((x) => /@alice wrote/.test(x)), "a page that still had the rejected one in its batch sends nothing", `${stale.status} ${stale.error}`);
  await press("[data-person-pass-all]");
  check(!!(await until(async () => /Sent to Claude osprey · \d/.test(await text(msg(first))) && /Sent to Claude osprey · \d/.test(await text(msg(third))))), "Send 2: each says sent, and when", `${await text(msg(first))} | ${await text(msg(third))}`);
  check(!!(await until(async () => /^Sent 2 to Claude osprey\.$/.test(await toast()))), "and so does the toast", await toast());
  check(!(await has("[data-person-held]")) && /Rejected/.test(await text(msg(second))), "with the batch gone, and the rejected one as it was");
  const went = (await until(async () => ((await got()).some((x) => x.includes("staging vault")) ? got() : null))) || [];
  const hers = went.filter((x) => /@alice wrote on this thread/.test(x));
  check(hers.length === 1 && hers[0].indexOf("staging vault") < hers[0].indexOf("README names") && !hers[0].includes("still works in CI"), "her agent's message is one, with both, oldest first, and nothing of the rejected one", JSON.stringify(went));
  await tab.shot("held-sent");

  // ---------- deleted, once rejected ----------
  await press(`[data-person-delete="${second}"]`);
  check(!!(await until(async () => !(await has(msg(second))))) && !(await one(second)), "Delete on a rejected one takes it from everyone");

  // ---------- on a phone ----------
  const fourth = writes("One more thing: the cron on the old box.");
  const fifth = writes("It runs at 3.");
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf, phone);
  check(!!(await until(async () => /Send 2 Reject 2$/.test(await text("[data-person-held]", phone)))), "on a phone, the same batch", await text("[data-person-held]", phone));
  check(await phone.js("[...document.querySelectorAll('[data-person-held] button, .person-held button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth"), "and every button fits the screen");
  await phone.js("document.querySelector('[data-person-held]').scrollIntoView({ block: 'center' })");
  await phone.shot("held-phone");
  await press("[data-person-reject-all]", phone);
  check(!!(await until(async () => !!(await one(fourth))?.rejected && !!(await one(fifth))?.rejected)) && !!(await until(async () => /^Rejected 2\. Undo$/.test(await toast(phone)))), "Reject 2 rejects both, with one Undo", await toast(phone));
  await press(".toast button", phone);
  check(!!(await until(async () => !!(await one(fourth))?.held && !!(await one(fifth))?.held)), "which holds both again");

  // ---------- on its card in the feed ----------
  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/");
  check(!!(await until(() => has(tabOf))), "the feed's card has her tab");
  await press(tabOf);
  check(!!(await until(async () => /Send 2 Reject 2$/.test(await text("[data-person-held]")))), "with the same buttons", await text("[data-person-held]"));
  await tab.shot("held-feed");
  await press(`[data-person-pass="${fourth}"]`);
  check(!!(await until(async () => !!(await one(fourth))?.passed)) && !(await one(fifth))?.passed, "one sent from there, and the other still held");
  check(!browser.errors.length, "no errors on the page", browser.errors.join("\n"));
  db.close();
} catch (e) {
  check(false, `crashed: ${(e as Error).stack}`);
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await sleep(500);
  relay.close?.();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
