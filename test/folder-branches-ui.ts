#!/usr/bin/env node
// A folder's branches on a page, in a real browser: the chrome has only the ones something in it names, and says that there
// are more; a screen that lists them asks for the rest (q/folders), hears of the ones that change while it shows, and asks
// for none once it's gone. The composer's Branch menu asks for the picked repo's own, and an archived thread's chip still
// says that its branch was deleted.
// Run: node test/folder-branches-ui.ts   (needs Chrome: CHROME=<path>)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("folder-branches-ui", 7575, 15);
const { req, cookie } = t;
try {
  const shop = path.join(t.HOME, "dev", "shop");
  const wt = (name: string) => path.join(t.HOME, "dev", `shop-${name}`);
  fs.mkdirSync(shop, { recursive: true });
  const git = (cwd: string, ...args: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
  git(shop, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(shop, "README"), "shop\n");
  git(shop, "add", ".");
  git(shop, "commit", "-q", "-m", "shop");
  const work = (name: string, commit = true) => {
    fs.writeFileSync(path.join(wt(name), `${name}.js`), "export {};\n");
    if (commit) git(wt(name), "add", "."), git(wt(name), "commit", "-q", "-m", `Work on ${name}`);
  };
  for (const b of ["search", "cart", "ledger", "old", "older"]) {
    git(shop, "worktree", "add", "-q", "-b", b, wt(b));
    work(b, b !== "search");
  }
  git(shop, "branch", "spare");
  // Threads: one going on search; an archived one on each of cart, ledger (which a task names) and old; one on older.
  const threads: [string, string, string][] = [["b", "search", "Faster search"], ["c", "cart", "Cart in one page"], ["d", "ledger", "Batch the ledger"], ["e", "old", "An old idea"], ["f", "older", "An older idea"]];
  const say = (n: string, text: string) => req("POST", `/api/procs/box-${n}/messages`, { body: { from: "agent", text } });
  for (const [n, branch, title] of threads) {
    await req("POST", "/api/hello", { body: { proc: `box-${n}`, label: `bird${n}`, agent: "Claude", session_id: `sess-${n}`, cwd: wt(branch), root: shop, branch } });
    await req("POST", `/api/procs/box-${n}/post`, { body: { title } });
  }
  const task = (await req("POST", "/api/tasks", { cookie, body: { text: "Books that close" } })).id as string;
  await req("POST", `/api/tasks/${task}/link`, { cookie, body: { post: "sess-d" } });
  for (const id of ["sess-c", "sess-d", "sess-e"]) await req("POST", `/api/sessions/${id}/flag`, { cookie, body: { archived: true } });
  for (const b of ["old", "older"]) git(shop, "worktree", "remove", "--force", wt(b)), git(shop, "branch", "-D", b);
  await req("POST", "/api/workspaces", { cookie, body: { folder: { path: shop } } });

  // ---------- what's sent ----------
  const folder = async (): Promise<Json | undefined> => Object.values<Json>((await req("GET", "/api/q/side", { cookie })).records || {}).find((r) => r.root === shop && "machine" in r && "sessions" in r);
  const full = async (of?: string, who = cookie): Promise<Json> => req("GET", `/api/q/folders${of ? `?of=${encodeURIComponent(of)}` : ""}`, { cookie: who });
  const names = (list: Json[] | undefined) => (list || []).map((w) => w.branch).sort().join();
  let nudge = 0;
  const f = await until(async () => {
    await say("b", `Looking (${nudge++})`);
    const x = await folder();
    return names(x?.wip) === "ledger,search" && x?.gone?.join() === "older" && x.wip.find((w: Json) => w.branch === "search")?.dirty === 1 ? x : null;
  }, 30e3);
  check(f, "the chrome has the branches of an open thread and of a task's, and that an open thread's is gone", JSON.stringify(await folder()));
  check(f && !("branches" in f) && !!f.full_v && !f.wip.some((w: Json) => "fork" in w || "base_head" in w || "root" in w), "not every branch there, nor where each left main, but that there's more", JSON.stringify(f));
  const id = `${f?.machine}|${shop}`;
  const all = await full();
  const mine = all.folders?.find((x: Json) => x.id === id);
  check(all.folders?.length === 1 && names(mine?.wip) === "cart,ledger,search" && mine.full_v === f?.full_v && mine.gone.sort().join() === "old,older", "asked for in full, each with work on it, and the archived threads' that are gone", JSON.stringify(all.folders));
  check(mine?.wip.every((w: Json) => w.fork?.sha && w.base_head?.sha) && mine.wip.find((w: Json) => w.branch === "cart").posts.join() === "sess-c", "with where each left main and the threads on it");
  check((await full(id)).folders?.length === 1 && !(await full("elsewhere|/tmp")).folders?.length, "by its id, that folder's alone");
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie as string;
  check(same((await full(undefined, alice)).folders, []) && same((await full(id, alice)).folders, []), "someone else gets none of it");
  const listed = await req("GET", `/api/branches?root=${encodeURIComponent(shop)}`, { cookie });
  const at = Object.fromEntries((listed.branches || []).map((b: Json) => [b.name, b]));
  check(listed.branch === "main" && Object.keys(at).sort().join() === "cart,ledger,search,spare" && at.cart.ahead === 1 && at.search.dirty === 1 && !("ahead" in at.spare), "its branches for the composer, each with what isn't on main", JSON.stringify(listed.branches));

  // ---------- on the page ----------
  const tab = await t.openTab();
  const asks = async (of = "/api/q/folders") => Number(await tab.js(`performance.getEntriesByType('resource').filter((e) => e.name.includes(${JSON.stringify(of)})).length`));
  const text = (of = "main") => tab.js(`(document.querySelector(${JSON.stringify(of)}) || document.body).innerText`).then(String);
  const says = (want: RegExp, of?: string) => until(async () => want.test(await text(of)), 20e3);
  await tab.go("#/");
  check(await says(/Faster search/), "the feed shows", (await text()).slice(0, 300));
  const chip = (branch: string) => tab.js(`[...document.querySelectorAll('.chip--branch')].filter((c) => c.textContent.includes(${JSON.stringify(branch)})).map((c) => c.className + ' ' + c.title)[0] || ''`).then(String);
  check(await until(async () => /chip--gone.*was deleted/.test(await chip("older")), 8000), "a card says that its branch was deleted", await chip("older"));
  await sleep(500);
  check((await asks()) === 0, "without asking for every branch", String(await asks()));

  // The composer's Branch menu.
  const menu = `document.querySelector('.pk[data-pk$=":branch"]')`;
  check(await until(async () => tab.js(`!!${menu}`), 8000), "the composer has a Branch menu");
  await tab.js(`${menu}.querySelector('button').click()`);
  const rows = () => tab.js(`[...(${menu}.querySelectorAll('.pk-div, .fb-row') || [])].map((r) => r.classList.contains('pk-div') ? '# ' + r.textContent : r.querySelector('.fb-nm').textContent).join('|')`).then(String);
  const want = "Current folder (main)|New worktree|# In progress|cart|ledger|search|# Other existing branches|spare";
  check(await until(async () => (await rows()) === want, 8000), "with every branch of its repo, the ones with work first", await rows());
  check(/1 commit not on main/.test(String(await tab.js(`[...${menu}.querySelectorAll('.fb-row')].find((r) => r.textContent.includes('cart')).title`))), "each with what isn't on main");
  await tab.shot("menu");
  git(shop, "branch", "another");
  await until(async () => { await say("b", `Looking (${nudge++})`); return (await folder())?.full_v !== f?.full_v; }, 30e3);
  await sleep(1500);
  await tab.js(`${menu}.querySelector('button').click()`);
  await sleep(200);
  await tab.js(`${menu}.querySelector('button').click()`);
  check(await until(async () => /\|another\|/.test(`|${await rows()}|`), 8000), "opened again, one made since is there", await rows());
  await tab.js(`[...${menu}.querySelectorAll('.fb-row')].find((r) => r.textContent.trim() === 'spare').click()`);
  // Picked, it's what the menu says as the page opens again, before its branches are here.
  await tab.js(`location.reload()`);
  await sleep(500);
  check(await until(async () => /spare/.test(String(await tab.js(`${menu}?.querySelector('button').textContent || ''`))), 15e3), "a branch picked stays picked");
  check((await asks()) === 0, "and none of that asked for every folder's", String(await asks()));

  // Worktrees lists them all, and hears of what changes while it shows.
  await tab.go("#/worktrees");
  check(await says(/Cart in one page/), "Worktrees has the branch of an archived thread that nothing names", (await text()).slice(0, 400));
  await sleep(500);
  check((await asks()) === 1, "asked for once", String(await asks()));
  await tab.shot("worktrees");
  git(shop, "worktree", "add", "-q", "-b", "coupons", wt("coupons"));
  work("coupons");
  await req("POST", "/api/hello", { body: { proc: "box-g", label: "birdg", agent: "Claude", session_id: "sess-g", cwd: wt("coupons"), root: shop, branch: "coupons" } });
  await req("POST", "/api/procs/box-g/post", { body: { title: "Coupons" } });
  check(await until(async () => { await say("g", `Looking (${nudge++})`); return /Coupons[\s\S]*↑1|↑1[\s\S]*Coupons|1 commit/.test(await text()) && /Cart in one page/.test(await text()); }, 30e3), "one that got work while it shows comes in, and the others stay", (await text()).slice(0, 600));
  await tab.go("#/tasks");
  await sleep(1500);
  const off = await asks();
  git(shop, "branch", "last");
  const v = (await folder())?.full_v;
  await until(async () => { await say("g", `Looking (${nudge++})`); return (await folder())?.full_v !== v; }, 30e3);
  await sleep(1500);
  check((await asks()) === off, "and off that screen none are asked for", `${off} then ${await asks()}`);

  // An archived thread's own page: what became of its branch.
  await tab.go("#/?status=archived");
  check(await until(async () => /chip--gone.*was deleted/.test(await chip("old")), 20e3), "an archived thread's card says its branch was deleted too", `${await chip("old")} / ${(await text()).slice(0, 300)}`);
  check(await until(async () => /not on main/.test(await chip("cart")), 8000), "and what's left on one that's there", await chip("cart"));
  await tab.shot("archived");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
await t.end();

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
