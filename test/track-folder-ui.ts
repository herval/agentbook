#!/usr/bin/env node
// A thread's folder that isn't a workspace, added as one from its chip, in a real browser.
// heron works in tinyshop, which isn't a workspace there: its chip is a button whose menu says so and adds it, and you
// stay on the thread, whose chip then goes to the workspace, with a toast that opens it. petrel's dashy is a
// workspace already: its chip goes to it, with no menu. (Adding a folder itself is test/smoke.ts's.)
// Run: node test/track-folder-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check, start, until as untilTrue } from "./harness-chrome.ts";

const t = await start("track-folder-ui", 7980, 20);
// A thread idle in a repo of its own.
const thread = async (name: string, repo: string, title: string): Promise<string> => {
  const dir = path.join(t.HOME, "dev", repo);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: dir, root: dir, repo, branch: "main" } });
  await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: "Done." } });
  await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
  return dir;
};
const dashy = await thread("petrel", "dashy", "Tidy the dashboard's tiles");
await t.req("POST", "/api/workspaces", { cookie: t.cookie, body: { folder: { path: dashy } } });
await thread("heron", "tinyshop", "Build the menubar popover");

const tab = await t.openTab(t.cookie, 1440, 1000);
const js = <T = unknown>(expression: string) => tab.js(expression) as Promise<T>;
const until = async (expr: string, ms = 10e3) => !!(await untilTrue(() => js(expr), ms));
const load = async (hash: string, ready: string) => {
  await tab.go(`#${hash}`);
  return until(ready, 15e3);
};
const text = (selector: string) => js<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText || ""`);

const TRACK = ".post-head .chip--track";
const WS_LINK = ".post-head a.chip--ws";

/* ---------- petrel: dashy is a workspace ---------- */

const PETREL = "petrel-0001";
check(await load(`/threads/${PETREL}`, `!!document.querySelector(${JSON.stringify(WS_LINK)})`), "petrel's dashy chip is a link");
check(/^#\/workspaces\/w/.test(await js<string>(`document.querySelector(${JSON.stringify(WS_LINK)}).getAttribute('href')`)), "to its workspace");
check(await js(`!document.querySelector(${JSON.stringify(TRACK)})`), "with no menu to add it");

/* ---------- heron: tinyshop isn't one ---------- */

const HERON = "heron-0001";
check(await load(`/threads/${HERON}`, `!!document.querySelector(${JSON.stringify(TRACK)})`), "heron's tinyshop chip is a button");
check((await text(TRACK)) === "tinyshop", `that says its folder (${await text(TRACK)})`);
check(await js(`!document.querySelector(${JSON.stringify(WS_LINK)})`), "not a link to a workspace");
const tip = await js<string>(`document.querySelector(${JSON.stringify(TRACK)}).title`);
check(/\/dev\/tinyshop( on orchard)?: not a workspace yet\. Add it as one$/.test(tip), `pointing at it says where it is, and that it isn't a workspace yet (${tip})`);
check(await js(`(() => { const a = document.querySelector('.post-head .chip--machine').getBoundingClientRect(), b = document.querySelector(${JSON.stringify(TRACK)}).getBoundingClientRect(); return Math.abs(a.height - b.height) < 1 && Math.abs(a.top - b.top) < 1; })()`), "the same height as the machine chip beside it, on its line");

await tab.click(TRACK);
check(await until(`!!document.querySelector('.track-menu')`), "a click opens its menu");
check(/\/dev\/tinyshop( on orchard)?: not a workspace yet$/.test(await text(".track-menu .pk-div")), `which says where it is, and that it isn't one (${await text(".track-menu .pk-div")})`);
check((await text(".track-menu .fb-row")) === "Add it as a workspace", `and offers to add it (${await text(".track-menu .fb-row")})`);
await tab.shot("track-folder-menu");

const before = await js<string>("location.hash");
await tab.click(".track-menu .fb-row");
check(await until(`(document.querySelector('.toast')?.innerText || '').startsWith('Added tinyshop. Threads in it show there.')`, 4e3), `Add it as a workspace says it's added (${await text(".toast")})`);
check(await until(`!!document.querySelector(${JSON.stringify(WS_LINK)})`, 3e3), "and makes its chip a link at once, without asking for the thread again");
const href = await js<string>(`document.querySelector(${JSON.stringify(WS_LINK)})?.getAttribute('href') || ''`);
check(/^#\/workspaces\/w/.test(href), `to the new workspace (${href})`);
check((await text(WS_LINK)) === "tinyshop" && (await js(`!document.querySelector(${JSON.stringify(TRACK)})`)), "named as before, with no menu now");
check((await js<string>("location.hash")) === before, "you stay on the thread");
await tab.shot("track-folder-added");

await tab.click(".toast .toast-act");
check(await until(`location.hash === ${JSON.stringify(href)}`), "its Open goes to the workspace");
check(await until(`(document.querySelector('.ws-head .prof-name')?.innerText || '').startsWith('tinyshop')`), `which is tinyshop's (${await text(".ws-head .prof-name")})`);
check(await until(`!!document.querySelector('.ws-head') && document.body.innerText.includes('Build the menubar popover')`), "with heron's thread in it");

check(!t.errors.length, `no error on the page${t.errors.length ? `: ${t.errors[0]}` : ""}`);
await t.end();
