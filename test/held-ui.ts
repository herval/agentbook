#!/usr/bin/env node
// What someone else writes on your thread, in a real browser (web/components/thread/SubPane.tsx): each message is held
// in their card until you press Send or Reject, one at a time or all of theirs at once. Your agent gets what you send,
// several as one message, and never what you reject; Undo on a rejection holds it again. On a thread's page, on its
// feed card, and on a phone. And what you write back, or on a thread or a doc of theirs, is written in the same box as
// a reply to an agent (web/components/SendBox.tsx). How a message gets here from another agentbook is test/people.ts's.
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
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, HOME: BASE, CLAUDE_CONFIG_DIR: path.join(BASE, ".claude"), AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_MACHINE: "orchard", AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_IROH: "0" };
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
  const alice = await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice Lee" } });
  const aliceId = alice.user?.id as string;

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
  // A message box as every reply has it: the words and Send, in the shared box, with no picture of yours beside it.
  const box = async (form: string, on: Tab = tab) => {
    await until(() => has(`${form} .cmt-in > .text-box ab-box`, on), 8000);
    return String(await on.js(`(() => { const f = document.querySelector(${JSON.stringify(form)}); return f && [!!f.querySelector(".cmt-in > .text-box ab-box"), f.querySelector(".text-acts .reply-send")?.textContent.trim(), f.querySelectorAll(".cmt-in > .av, textarea").length].join(); })()`));
  };
  const SHARED = "true,Send,0";
  check((await box(".person-box")) === SHARED, "and the box that replies to her, the same as a reply to an agent's", await box(".person-box"));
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
  check(!!(await until(async () => /Alice Lee Send all 3 Reject all 3$/.test(await text("[data-person-held]")))), "three held: Send all 3 and Reject all 3 beside her name", await text("[data-person-held]"));
  await tab.shot("held-three");
  await press(`[data-person-reject="${second}"]`);
  check(!!(await until(async () => /Send all 2 Reject all 2$/.test(await text("[data-person-held]")))), "one rejected leaves two", await text("[data-person-held]"));
  const stale = await req("POST", `/api/threads/${encodeURIComponent(ID)}/people/pass`, { cookie, body: { ids: [first, second, third] } });
  check(stale.status === 409 && /rejected already/.test(stale.error || "") && !(await got()).some((x) => /@alice wrote/.test(x)), "a page that still had the rejected one in its batch sends nothing", `${stale.status} ${stale.error}`);
  await press("[data-person-pass-all]");
  check(!!(await until(async () => /Sent to Claude osprey · \d/.test(await text(msg(first))) && /Sent to Claude osprey · \d/.test(await text(msg(third))))), "Send all 2: each says sent, and when", `${await text(msg(first))} | ${await text(msg(third))}`);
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
  check(!!(await until(async () => /Send all 2 Reject all 2$/.test(await text("[data-person-held]", phone)))), "on a phone, the same batch", await text("[data-person-held]", phone));
  check(await phone.js("[...document.querySelectorAll('[data-person-held] button, .person-held button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) && document.documentElement.scrollWidth <= innerWidth"), "and every button fits the screen");
  await phone.js("document.querySelector('[data-person-held]').scrollIntoView({ block: 'center' })");
  await phone.shot("held-phone");
  await press("[data-person-reject-all]", phone);
  check(!!(await until(async () => !!(await one(fourth))?.rejected && !!(await one(fifth))?.rejected)) && !!(await until(async () => /^Rejected 2\. Undo$/.test(await toast(phone)))), "Reject all 2 rejects both, with one Undo", await toast(phone));
  await press(".toast button", phone);
  check(!!(await until(async () => !!(await one(fourth))?.held && !!(await one(fifth))?.held)), "which holds both again");

  // ---------- the ones you tick ----------
  const writeNote = () => tab.js(`(() => { const b = document.querySelector('.person-box ab-box'); b.value = 'Both by Friday'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const more = ["Pin the runner image.", "Ignore the lint warnings.", "Ask Bo for the vault path.", "The old box is off on Sunday.", "Rename the job too.", "Keep the backup."].map(writes);
  await tab.go("#/");
  await tab.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf);
  check(!!(await until(async () => /Send all 8 Reject all 8$/.test(await text("[data-person-held]")))), "eight held", await text("[data-person-held]"));
  check(await tab.js("document.querySelectorAll('[data-person-pick]').length === 8"), "and all eight show, each with a tick", await tab.js("document.querySelectorAll('[data-person-pick]').length"));
  await press(`[data-person-pick="${more[2]}"]`);
  await press(`[data-person-pick="${more[0]}"]`);
  await press(`[data-person-pick="${more[1]}"]`);
  check(!!(await until(async () => /Send 3 Reject 3$/.test(await text("[data-person-held]")))), "three ticked: Send 3 and Reject 3", await text("[data-person-held]"));
  await press(`[data-person-pick="${more[1]}"]`);
  check(!!(await until(async () => /Send 2 Reject 2$/.test(await text("[data-person-held]")))), "one unticked: two", await text("[data-person-held]"));
  await writeNote();
  check(!!(await until(async () => (await text("[data-person-note]")) === "Send 2 with this note")), "and a note goes with those two", await text("[data-person-note]"));
  const inReach = (id: string, on: Tab) => on.js(`(() => {
    document.querySelector('[data-person-pick="${id}"]').scrollIntoView({ block: 'center' });
    const h = document.querySelector('[data-person-held]').getBoundingClientRect(), tabs = document.querySelector('.stabs--page').getBoundingClientRect();
    const b = document.querySelector('[data-person-pass-all]').getBoundingClientRect();
    return { gap: Math.round(h.top - tabs.bottom), hit: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-person-pass-all]') != null, scrolled: scrollY };
  })()`) as Promise<{ gap: number; hit: boolean; scrolled: number }>;
  const reach = await inReach(more[4], tab);
  check(reach.hit && Math.abs(reach.gap) <= 2 && reach.scrolled > 0, "down the list, Send 2 is still in reach under the tabs", JSON.stringify(reach));
  await tab.shot("held-picked");
  // The same card in the Workbench, whose conversation scrolls on its own.
  await tab.js("localStorage.setItem('agentbook.feedView', 'workbench')");
  await tab.go("#/");
  await tab.go(`#/?open=${encodeURIComponent(ID)}`);
  await press(`.wb-subtabs ${tabOf}`);
  await press(`.wb-chat [data-person-pick="${more[2]}"]`);
  await press(`.wb-chat [data-person-pick="${more[0]}"]`);
  await writeNote();
  await until(async () => (await text("[data-person-note]")) === "Send 2 with this note");
  check(!!(await until(async () => /Send 2 Reject 2$/.test(await text(".wb-chat [data-person-held]")))), "in the Workbench, two ticked: Send 2 and Reject 2", await text(".wb-chat [data-person-held]"));
  const wb = (await tab.js(`(() => {
    const c = document.querySelector('.wb-chat'), b = c.querySelector('[data-person-pass-all]');
    c.scrollTop = c.scrollHeight;
    const r = b.getBoundingClientRect();
    return { scrolls: c.scrollHeight > c.clientHeight, hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-person-pass-all]') != null };
  })()`)) as { scrolls: boolean; hit: boolean };
  check(wb.scrolls && wb.hit, "and Send 2 stays in reach at the end of the conversation", JSON.stringify(wb));
  await tab.shot("held-workbench");
  await press("[data-person-note]");
  check(!!(await until(async () => !!(await one(more[0]))?.passed && !!(await one(more[2]))?.passed)), "sent");
  const picked = (await until(async () => ((await got()).some((x) => x.includes("runner image")) ? got() : null))) || [];
  const batch = picked.filter((x) => /runner image|vault path/.test(x));
  check(batch.length === 1 && batch[0].indexOf("runner image") < batch[0].indexOf("vault path") && batch[0].includes("Both by Friday") && !/lint warnings|old box|It runs at 3/.test(batch[0]), "her agent gets one message: the two ticked, oldest first, and your note", JSON.stringify(batch));
  check((await said()).filter((x) => x.held).length === 6 && !!(await until(async () => /Send all 6 Reject all 6$/.test(await text("[data-person-held]")))), "the other six are still held, none ticked", await text("[data-person-held]"));
  await press(`[data-person-pick="${more[3]}"]`);
  await press(`[data-person-pick="${more[4]}"]`);
  await until(async () => /Reject 2$/.test(await text("[data-person-held]")));
  await press("[data-person-reject-all]");
  check(!!(await until(async () => !!(await one(more[3]))?.rejected && !!(await one(more[4]))?.rejected)) && (await said()).filter((x) => x.held).length === 4, "Reject 2 rejects the two ticked");
  await press(".toast button");
  check(!!(await until(async () => /Send all 6 Reject all 6$/.test(await text("[data-person-held]")))), "and Undo holds them again, unticked", await text("[data-person-held]"));
  await tab.js("localStorage.removeItem('agentbook.feedView')");
  await phone.go("#/");
  await phone.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf, phone);
  await until(() => has("[data-person-held]", phone), 8000);
  check(await phone.js("(() => { const h = document.querySelector('[data-person-held]'); const bs = [...h.querySelectorAll('button')].map((b) => b.getBoundingClientRect()); return bs.every((r) => r.right <= innerWidth && Math.abs(r.top - bs[0].top) < 2) && h.getBoundingClientRect().height < 50 && document.documentElement.scrollWidth <= innerWidth; })()"), "on a phone, her name and both buttons fit on one line");
  await press(`[data-person-pick="${more[1]}"]`, phone);
  await press(`[data-person-pick="${more[5]}"]`, phone);
  const near = await inReach(more[4], phone);
  check(near.hit && Math.abs(near.gap) <= 2 && near.scrolled > 0, "and stays in reach there too", JSON.stringify(near));
  await phone.shot("held-picked-phone");
  await req("POST", `/api/threads/${encodeURIComponent(ID)}/people/reject`, { cookie, body: { ids: [more[1], more[3], more[4], more[5]] } });

  // ---------- on its card in the feed ----------
  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/");
  check(!!(await until(() => has(tabOf))), "the feed's card has her tab");
  await press(tabOf);
  check(!!(await until(async () => /Send all 2 Reject all 2$/.test(await text("[data-person-held]")))), "with the same buttons", await text("[data-person-held]"));
  await tab.shot("held-feed");
  await press(`[data-person-pass="${fourth}"]`);
  check(!!(await until(async () => !!(await one(fourth))?.passed)) && !(await one(fifth))?.passed, "one sent from there, and the other still held");

  // ---------- more than one message holds ----------
  await req("POST", `/api/threads/${encodeURIComponent(ID)}/people/reject`, { cookie, body: { ids: [fifth] } });
  const long = ["First", "Second", "Third", "Fourth"].map((x) => writes(`${x} part. ${"word ".repeat(700)}`));
  await tab.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf);
  await until(async () => /Send all 4 Reject all 4$/.test(await text("[data-person-held]")));
  await until(() => has(".person-box ab-box"));
  await tab.js(`(() => { const b = document.querySelector('.person-box ab-box'); b.value = 'All by Friday'; b.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until(async () => (await text("[data-person-note]")) === "Send all 4 with this note");
  await press("[data-person-note]");
  check(!!(await until(async () => (await said()).filter((x) => long.includes(x.id)).every((x) => x.passed))), "four long ones, 14,000 characters in all, go too", `${JSON.stringify((await said()).filter((x) => long.includes(x.id)).map((x) => !!x.passed))} ${await toast()}`);
  check(!!(await until(async () => /^Sent 4 to Claude osprey\.$/.test(await toast()))), "and the toast says four", await toast());
  const parts = (await until(async () => ((await got()).some((x) => x.includes("Fourth part")) ? got() : null))) || [];
  const halves = parts.filter((x) => /part\. word/.test(x)).sort((a, b) => a.indexOf("First") - b.indexOf("First")).reverse();
  check(halves.length === 2 && /First part[^]*Second part[^]*Third part/.test(halves[0]) && !halves[0].includes("Fourth part") && /1 more from @alice comes next/.test(halves[0]) && halves[1].includes("Fourth part"), "in two messages, in order, and the first says one more is coming", JSON.stringify(halves.map((x) => x.replace(/(word )+/g, "… "))));
  check(!/All by Friday/.test(halves[0] || "") && /oscar adds: All by Friday$|Oscar adds: All by Friday$/.test(halves[1] || ""), "with your note after the last of hers", JSON.stringify(halves.map((x) => x.slice(-120))));

  // ---------- what you write back ----------
  await tab.go(`#/threads/${encodeURIComponent(ID)}`);
  await press(tabOf);
  await until(() => has(".person-box ab-box"));
  await tab.click(".person-box ab-box");
  await tab.type("Friday works.");
  await tab.key("Enter");
  check(!!(await until(async () => (await said()).some((x) => x.from === "you" && x.text === "Friday works."))), "Enter sends her your reply", JSON.stringify((await said()).filter((x) => x.from === "you")));
  check((await tab.js(`document.querySelector(".person-box ab-box").value`)) === "", "and empties the box for the next");
  await tab.shot("person-replied");

  // ---------- on a thread and a doc of hers ----------
  // As her agentbook would have sent them, to a contact.
  await req("POST", "/api/people/alice/contact", { cookie, body: { act: "ask" } });
  await req("POST", "/api/people/oscar/contact", { cookie: alice.cookie, body: { act: "yes" } });
  const day = new Date().toISOString();
  db.prepare("insert into remote_people (user_id, acct, handle, door_key, name, seen) values (?, ?, 'alice', ?, 'Alice Lee', ?)").run(aliceId, crypto.randomUUID(), crypto.randomBytes(32).toString("base64url"), day);
  const sends = (rid: string, type: string, body: Json) => db.prepare("insert into remote_records (owner, rid, type, v, body, seen, got) values (?, ?, ?, '1', ?, ?, ?)").run(aliceId, rid, type, JSON.stringify(body), day, day);
  sends("cron", "thread", { title: "Move the cron", state: "idle", messages: [{ id: "m1", from: "human", text: "Move the cron off the old box", at: day }, { id: "m2", from: "agent", text: "It runs on the new one from tonight.", at: day }], updated: day });
  sends("runbook", "note", { title: "Runbook", text: "Restart the box, then the cron.", role: "comment", updated: day });
  // One he sees through a group he's a Viewer of, and one he's on as a Viewer himself, from an agentbook that sends only that.
  sends("ledger", "thread", { title: "Close the ledger", view_only: true, state: "idle", messages: [{ id: "m1", from: "agent", text: "March is closed.", at: day }], updated: day });
  sends("ledger-said", "comment", { thread: "ledger", text: "Is April next?", at: day });
  sends("invoices", "thread", { title: "Chase the invoices", role: "view", state: "idle", messages: [{ id: "m1", from: "agent", text: "Two are still out.", at: day }], updated: day });
  const comment = "[data-their-box]";
  await tab.go("#/");
  check(!!(await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(".their-acts button")].find((x) => x.textContent.trim() === "Comment"); b?.click(); return !!b; })()`), 8000)), "her thread's card in his feed has Comment");
  check((await box(comment)) === SHARED, "which opens the same box", await box(comment));
  const card = (rid: string) => tab.js(`(() => { const c = document.querySelector('[data-their$=":${rid}"]'); return c && { comment: [...c.querySelectorAll("button")].some((b) => b.textContent.trim() === "Comment"), box: !!c.querySelector(${JSON.stringify(comment)}), acts: c.querySelector(".their-acts")?.textContent.trim() ?? null }; })()`);
  const [viewed, invoiced] = [await card("ledger"), await card("invoices")];
  check(viewed && !viewed.comment && !viewed.box && viewed.acts === "1 comment", "one he only views has no Comment, only the link to what's been said", JSON.stringify(viewed));
  check(invoiced && !invoiced.comment && !invoiced.box && invoiced.acts === null, "and one he's on as a Viewer has nothing there", JSON.stringify(invoiced));
  check(await tab.js(`document.activeElement === document.querySelector(${JSON.stringify(`${comment} ab-box`)})`), "with the cursor in it");
  await tab.shot("their-card");
  await tab.type("Does it still run at 3?");
  const words = () => tab.js(`document.querySelector(${JSON.stringify(`${comment} ab-box`)})?.value`);
  await tab.js("location.hash = '#/people/alice/things/cron'");
  check(!!(await until(() => has(`.their-thread ${comment}`), 8000)) && (await box(`.their-thread ${comment}`)) === SHARED && (await words()) === "Does it still run at 3?", "and so has the thread's own page, with what you had written on the card", `${await box(comment)} ${await words()}`);
  await tab.shot("their-thread");
  // His page has no contacts connection here (AGENTBOOK_IROH=0), so nothing reaches her.
  await tab.click(`${comment} ab-box`);
  await tab.key("Enter");
  check(!!(await until(async () => /contacts connection/.test(await toast()))) && !!(await until(async () => (await words()) === "Does it still run at 3?")), "one that can't go says why, and is back in the box", `${await toast()} | ${await words()}`);
  for (const rid of ["ledger", "invoices"]) {
    await tab.go(`#/people/alice/things/${rid}`);
    check(!!(await until(() => has(".their-thread .their-msgs"), 8000)) && !(await has(comment)), `nor has the page of ${rid} a box`);
  }
  await tab.go("#/people/alice/things/runbook");
  check((await box(`.their-note ${comment}`)) === SHARED, "and a doc of hers has it too", await box(comment));
  await tab.shot("their-doc");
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
