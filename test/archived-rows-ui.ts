#!/usr/bin/env node
// Archived threads on a page, in a real browser: the chrome doesn't send the ones that only a task or a branch names, so
// the page asks for them (web/lib/side.ts), once, on the screen that shows them; one archived while a screen names it
// keeps its name there without asking; and one taken out of Archived is back among the rest.
// Run: node test/archived-rows-ui.ts   (needs Chrome: CHROME=<path>)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("archived-rows-ui", 7560, 15);
const { req, cookie } = t;
try {
  // Two threads on a task, one of them on a branch of its own, with work that isn't on main.
  const shop = path.join(t.HOME, "dev", "shop");
  const wt = path.join(t.HOME, "dev", "shop-search");
  fs.mkdirSync(shop, { recursive: true });
  const git = (...args: string[]) => spawnSync("git", ["-C", shop, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(shop, "README"), "shop\n");
  git("add", ".");
  git("commit", "-q", "-m", "shop");
  git("worktree", "add", "-q", "-b", "search", wt);
  fs.writeFileSync(path.join(wt, "search.js"), "export const find = () => [];\n");
  for (const [n, label, cwd, branch, title] of [["b", "finch", wt, "search", "Faster search"], ["c", "wren", shop, "main", "Speed up the importer"]]) {
    await req("POST", "/api/hello", { body: { proc: `box-${n}`, label, agent: "Claude", session_id: `sess-${n}`, cwd, root: shop, branch } });
    await req("POST", `/api/procs/box-${n}/post`, { body: { title } });
  }
  const task = (await req("POST", "/api/tasks", { cookie, body: { text: "A quicker shop" } })).id as string;
  for (const id of ["sess-b", "sess-c"]) await req("POST", `/api/tasks/${task}/link`, { cookie, body: { post: id } });
  const flag = (id: string, archived: boolean) => req("POST", `/api/sessions/${id}/flag`, { cookie, body: { archived } });
  await flag("sess-b", true);
  const sent = async () => (await req("GET", "/api/q/side", { cookie })).records || {};
  const linked = await until(async () => { const r = await sent(); return r[`task:${task}`]?.posts?.length === 2 && !r["thread:sess-b"]; }, 8000);
  check(linked, "the chrome has a task with two threads, and no row of the one that's archived", JSON.stringify(Object.keys(await sent())));

  const tab = await t.openTab();
  await tab.go("#/agents");
  // How many times the page asked for rows, and what a screen says.
  const asks = async () => Number(await tab.js(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/q/rows')).length`));
  const text = (of = "main") => tab.js(`(document.querySelector(${JSON.stringify(of)}) || document.body).innerText`).then(String);
  const says = (want: RegExp, of?: string) => until(async () => want.test(await text(of)), 20e3);
  await says(/Claude/);
  await sleep(500);
  check((await asks()) === 0, "a screen that names no archived thread asks for none", String(await asks()));

  await tab.go(`#/tasks/${task}`);
  check(await says(/finch|Faster search/, ".tk-links"), "the task's page names its archived thread", await text(".tk-links"));
  await sleep(500);
  const once = await asks();
  check(once === 1, "having asked for it once", String(once));

  // Archived while the task's page shows it.
  await flag("sess-c", true);
  await until(async () => !(await sent())["thread:sess-c"], 8000);
  await sleep(1500);
  check(/wren|Speed up the importer/.test(await text(".tk-links")) && (await asks()) === once, "a thread archived while the page names it keeps its name there, without asking", `${await text(".tk-links")} / ${await asks()}`);
  await tab.shot("task");

  // Opened afresh on Worktrees, whose rows go by their threads' titles.
  const other = await t.openTab();
  await other.go("#/worktrees");
  const trees = () => other.js(`document.querySelector('main')?.innerText || ''`).then(String);
  check(await until(async () => /Faster search/.test(await trees()), 20e3), "a branch goes by its archived thread's title on Worktrees", (await trees()).slice(0, 400));
  await other.shot("worktrees");

  // Out of Archived again: the chrome's own row, which takes the place of the one asked for. (From the tab in front: one
  // behind another draws no feed.)
  await flag("sess-b", false);
  await other.go("#/");
  check(await until(async () => /Faster search\n[^\n]*finch[^\n]*\nIdle/.test(await trees()), 20e3), "one taken out of Archived is on the feed again", (await trees()).slice(0, 400));
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
await t.end();
