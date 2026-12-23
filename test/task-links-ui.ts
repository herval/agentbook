#!/usr/bin/env node
// A task's Links (web/components/tasks/Links.tsx), in a real browser, on a task that's already there: one list with its
// threads, the pull requests and worktrees it ships, its group and its pages; Add finds and links each kind; × unlinks
// one, with Undo; a group with other people says first who'll see the task; and a Viewer has nothing to add or unlink.
// Run: node test/task-links-ui.ts   (needs Chrome: CHROME=<path>)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pull } from "./fake-gh-pulls.ts";
import { startGitHub } from "./fake-github.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

// oscar's GitHub, a stand-in: one pull request, open.
const TOKEN = "ghu_oscar_0123456789";
const R = "acme/shop";
const hub = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-task-links-gh-"));
const ghFile = path.join(hub, "gh.json");
fs.writeFileSync(ghFile, JSON.stringify({ tokens: { [TOKEN]: { login: "oscar" } }, repos: { [R]: { pulls: [pull({ repo: R, number: 7, title: "Read the rows in batches", head: "batches", checks: [["unit", "pass"]] })] } } }));
const site = await startGitHub({ ghFile });

const t = await start("task-links-ui", 7515, 15, () => ({ AGENTBOOK_GITHUB_API_URL: site.url }));
const { req, cookie } = t;
try {
  // A shop, on the branch wren opened the pull request from, with a worktree for search, which finch works in.
  const shop = path.join(t.HOME, "dev", "shop");
  const wt = path.join(t.HOME, "dev", "shop-search");
  fs.mkdirSync(shop, { recursive: true });
  const git = (...args: string[]) => spawnSync("git", ["-C", shop, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(shop, "README"), "shop\n");
  git("add", ".");
  git("commit", "-q", "-m", "shop");
  git("remote", "add", "origin", `git@github.com:${R}.git`);
  git("worktree", "add", "-q", "-b", "search", wt);
  git("checkout", "-q", "-b", "batches");
  fs.writeFileSync(path.join(wt, "search.js"), "export const find = () => [];\n");
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "finch", agent: "Claude", session_id: "sess-b", cwd: wt, root: shop, branch: "search" } });
  await req("POST", "/api/hello", { body: { proc: "box-3", label: "wren", agent: "Claude", session_id: "sess-c", cwd: shop, root: shop, branch: "batches" } });
  await req("POST", "/api/procs/box-3/post", { body: { title: "Speed up the importer" } });
  await req("POST", "/api/procs/box-2/post", { body: { title: "Faster search" } });
  await req("POST", "/api/connectors", { cookie, body: { kind: "github", api_key: TOKEN, states: [] } });
  await req("POST", "/api/workspaces", { cookie, body: { repo: R } });
  await req("POST", "/api/sessions/sess-c/prs", { cookie, body: { url: `https://github.com/${R}/pull/7` } });

  const bob = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  await req("POST", "/api/people/bob/contact", { cookie, body: { act: "ask" } });
  await req("POST", "/api/people/oscar/contact", { cookie: bob, body: { act: "yes" } });
  const page = (await req("POST", "/api/pages", { cookie, body: { title: "Import times" } })).id as string;
  const alone = (await req("POST", "/api/groups", { cookie, body: { name: "Billing" } })).id as string;
  const shared = (await req("POST", "/api/groups", { cookie, body: { name: "Checkout" } })).id as string;
  await req("POST", `/api/groups/${shared}/members`, { cookie, body: { user: "bob" } });
  const task = (await req("POST", "/api/tasks", { cookie, body: { text: "Halve the import time" } })).id as string;
  check(!!page && !!alone && !!shared && !!task, "a task, a page and two groups, one of them with bob in it", JSON.stringify({ page, alone, shared, task }));

  const tab = await t.openTab();
  type Tab = typeof tab;
  const rows = (o: Tab = tab) => o.js(`[...document.querySelectorAll('.tk-links .act-row')].map((r) => r.querySelector('b').textContent.trim())`) as Promise<string[]>;
  const has = (...names: string[]) => until(async () => { const r = await rows(); return r?.length === names.length && names.every((n) => r.includes(n)); }, 8000);
  const count = () => tab.js(`document.querySelector('.tk-links h2 .n')?.textContent || ''`);
  const text = () => tab.js(`document.querySelector('.tk-links')?.innerText || document.body.innerText.slice(0, 600)`).then(String);
  const toast = () => tab.js(`document.querySelector('.toast')?.textContent || ''`).then(String);
  const ADD = `.tk-links [aria-label="Add link"]`;
  const menu = () => tab.js(`[...document.querySelectorAll('.lk-menu .fb-list > *')].filter((e) => e.checkVisibility()).map((e) => e.innerText.replace(/\\s+/g, ' ').trim()).join(' | ')`).then(String);
  // Add, then what's typed to find one, then the first row that has it.
  const add = async (find: string) => {
    await tab.click(ADD);
    await until(() => tab.js(`!!document.querySelector('.lk-menu input')`), 4000);
    await tab.js(`document.querySelector('.lk-menu input').focus()`);
    await tab.type(find);
    const row = `[...document.querySelectorAll('.lk-menu [data-pk-value]')].find((b) => b.checkVisibility() && b.textContent.includes(${JSON.stringify(find)}))`;
    if (!(await until(() => tab.js(`!!${row}`), 4000))) return false;
    await tab.js(`${row}.click()`);
    return true;
  };
  const out = (name: string) => tab.js(`(() => { const li = [...document.querySelectorAll('.tk-links li')].find((x) => x.querySelector('.act-row b')?.textContent.trim() === ${JSON.stringify(name)}); const b = li?.querySelector('[aria-label="Unlink"]'); b?.click(); return !!b; })()`);
  const undo = () => tab.js(`(() => { const b = [...document.querySelectorAll('.toast button')].find((x) => x.textContent.trim() === 'Undo'); b?.click(); return !!b; })()`);
  const now = async () => (await req("GET", "/api/q/side", { cookie })).records?.[`task:${task}`] as Json;

  // ---------- one list ----------
  await tab.go(`#/tasks/${task}`);
  check(await until(() => tab.js(`!!document.querySelector('.tk-links')`)), "a task that's already there has a Links card");
  check(/^Links\s+Add\s+No links yet\.$/.test((await text()).trim()), "with nothing linked: Add, and that there are none", await text());
  const heads = String(await tab.js(`[...document.querySelectorAll('.tk-page h2')].map((h) => h.textContent).join('|')`));
  check(!/Threads|Pull requests|Dashboards/.test(heads), "and no card of its own for threads, pull requests or pages", heads);

  // ---------- Add ----------
  await tab.click(ADD);
  await until(async () => /Import times/.test(await menu()) && /#7/.test(await menu()), 15e3); // GitHub is read first
  const all = await menu();
  check(/^Thread \|.*Pull request or worktree \|.*Group \|.*Page \|/.test(all) && ["Speed up the importer", "#7", "worktree", "Billing", "Checkout", "Import times"].every((x) => all.includes(x)), "Add has threads, pull requests, worktrees, groups and pages in one menu", all);
  await tab.shot("menu");
  await tab.key("Escape");
  await until(() => tab.js(`!document.querySelector('.lk-menu')`), 3000);

  check((await add("Import times")) && (await has("Import times")), "a page is linked", await text());
  check((await add("Billing")) && (await has("Import times", "Billing")) && (await now()).group === alone, "a group of his alone is, at once", await text());
  check(!(await tab.js(`!!document.querySelector('.gnote-ask')`)), "with nobody to say who'll see it");
  check((await add("Read the rows in batches")) && (await until(async () => (await rows()).length === 3, 8000)), "a pull request is", await text());
  check((await add("Faster search")) && (await until(async () => /finch/.test(await text()), 8000)), "a thread is", await text());
  await sleep(300);
  const n = (await rows()).length;
  check(/#7/.test(await text()) && /\bsearch\b/.test(await text()) && String(n) === (await count()), "the thread's worktree comes with it, and the count is of every row", await text());
  await tab.shot("all");

  // ---------- × and Undo ----------
  check((await out("Import times")) && (await until(async () => !(await rows()).includes("Import times"), 6000)) && /^Unlinked Import times\./.test(await toast()), "× unlinks the page and says so", `${await toast()} / ${await text()}`);
  check((await undo()) && (await until(async () => (await rows()).includes("Import times"), 6000)), "Undo links it again", await text());
  check((await out("Billing")) && (await until(async () => !(await rows()).includes("Billing") && !(await now()).group, 6000)), "× takes it out of the group", await text());
  check((await undo()) && (await until(async () => (await now()).group === alone, 6000)), "and Undo puts it back", await text());
  check((await out("Faster search")) && (await until(async () => !/finch/.test(await text()), 6000)) && !(await now()).posts?.length, "× unlinks the thread, and its worktree goes with it", await text());

  // ---------- a group with bob in it ----------
  check(await add("Checkout"), "a group with bob in it is picked");
  const asks = await until(() => tab.js(`document.querySelector('.tk-links .gnote-ask')?.innerText`), 5000);
  check(/@bob will see "Halve the import time"/.test(String(asks)) && (await now()).group === alone, "who'll see the task is said first, and it hasn't moved", String(asks));
  await tab.shot("ask");
  await tab.js(`document.querySelector('.tk-links .gnote-ask .btn').click()`);
  check((await until(async () => (await now()).group === shared, 6000)) && (await until(async () => (await rows()).includes("Checkout") && !(await rows()).includes("Billing"), 6000)), "said yes, it's in that group and out of the other", await text());

  // ---------- bob, a Viewer ----------
  const his = await t.openTab(bob);
  await his.go(`#/tasks/${task}`);
  const seen = await until(async () => (await rows(his)).includes("Checkout") && (await rows(his)), 8000);
  check(seen && !(await his.js(`!!document.querySelector('${ADD}') || !!document.querySelector('.tk-links [aria-label="Unlink"]')`)), "bob, a Viewer, sees the list with nothing to add or unlink", String(await his.js(`document.querySelector('.tk-links')?.innerText || document.body.innerText.slice(0, 400)`)));
  check(!((seen || []) as string[]).includes("Import times"), "and not the page, which he isn't on", String(seen));
  await his.shot("bob");

  // ---------- a phone ----------
  const phone = await t.openTab(cookie, 390, 844);
  await phone.go(`#/tasks/${task}`);
  await until(async () => (await rows(phone)).includes("Import times"), 8000);
  const fits = `document.documentElement.scrollWidth <= 390 && [...document.querySelectorAll('.tk-links li > *, .lk-menu')].every((e) => e.getBoundingClientRect().right <= 390 && e.getBoundingClientRect().left >= 0)`;
  check(await phone.js(fits), "on a phone, every row fits");
  await phone.click(ADD);
  await until(() => phone.js(`!!document.querySelector('.lk-menu')`), 4000);
  check(await phone.js(fits), "and so does Add's menu");
  await phone.shot("phone");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
site.close();
fs.rmSync(hub, { recursive: true, force: true });
await t.end();
