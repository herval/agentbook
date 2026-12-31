#!/usr/bin/env node
// A board has no Status menu, in a real browser: its columns are the statuses. So on the Feed, a group's page, a phone and
// Tasks, and a status in the address or picked in another mode leaves every column there; the other modes have the menu.
// And the older ones in Done come in there, once asked for. The archived threads have a column of their own, which
// Archived in the bar adds: 20 of them and then more, each with Unarchive.
// Run: node test/board-status-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("board-status-ui", 7820, 15);
const { req, cookie } = t;
try {
  const thread = async (n: string, title: string, says: string) => {
    await req("POST", "/api/hello", { body: { proc: `box-${n}`, label: n, agent: "Claude", session_id: `sess-${n}`, cwd: t.project } });
    await req("POST", `/api/procs/box-${n}/post`, { body: { title } });
    await req("POST", `/api/procs/box-${n}/status`, { body: { state: "working", turn: "start" } });
    await req("POST", `/api/procs/box-${n}/messages`, { body: { from: "agent", text: says } });
  };
  const ends = (n: string) => req("POST", `/api/procs/box-${n}/status`, { body: { state: "idle", turn: "end" } });
  // Seven idle, beside the one start() makes.
  for (let i = 1; i <= 7; i++) {
    await thread(`idle${i}`, `Idle thread ${i}`, `Looked at part ${i}.`);
    await ends(`idle${i}`);
  }
  await thread("lark", "Speed up the importer", "Reading the slow query.");
  await thread("robin", "Ship the queue", "The queue change is ready.");
  await req("POST", "/api/procs/box-robin/questions", { body: { title: "Merge the queue change now?", options: ["Merge", "Not yet"] } });
  await thread("swift", "Release notes", "Drafting.");
  await req("POST", "/api/procs/box-swift/shape", { body: { verdict: "done", stage: "done", line: "Release notes published." } });
  await req("POST", "/api/procs/box-swift/messages", { body: { from: "agent", text: "Release notes published." } });
  await ends("swift");
  const group = (await req("POST", "/api/groups", { cookie, body: { name: "Billing", brief: "Invoices." } })) as Json;
  const gid = group.id || group.group?.id;
  for (const n of ["lark", "swift"]) await req("POST", `/api/groups/${gid}/threads`, { cookie, body: { post: `sess-${n}` } });
  for (const text of ["Order toner", "Renew the passport"]) await req("POST", "/api/tasks", { cookie, body: { text } });
  const paid = (await req("POST", "/api/tasks", { cookie, body: { text: "Pay the plumber" } })) as Json;
  await req("POST", `/api/tasks/${paid.id || paid.task?.id}/done`, { cookie, body: { done: true } });

  const tab = await t.openTab(undefined, 1440, 900);
  type Tab = typeof tab;
  // The board as it's drawn: its columns, each with how many cards.
  const drawn = (of: Tab = tab) => of.js(`[...document.querySelectorAll(".board > .board-col")].map((c) => c.dataset.boardLane + ":" + c.querySelectorAll(".bcard").length).join() || "no board"`).then(String);
  const shows = async (want: string, label: string, of: Tab = tab) => {
    const ok = await until(async () => (await drawn(of)) === want, 8000);
    check(ok, label, ok ? "" : `${await drawn(of)}, not ${want}, at ${await of.js("location.hash")}`);
  };
  const menus = (of: Tab = tab) => of.js(`[...document.querySelectorAll(".list-head [data-fb]")].map((e) => e.dataset.fb).join()`).then(String);
  const mode = async (k: string) => {
    await tab.click(".mp-now");
    await tab.click(`.mp-list [data-mode="${k}"]`);
  };
  const pick = async (name: string) => {
    await tab.click('[data-fb="status"] .fb-opt');
    await until(() => tab.js(`!!document.querySelector('[data-fb="status"] .fb-menu')`));
    await tab.js(`[...document.querySelectorAll('[data-fb="status"] .fb-row')].find((b) => b.querySelector(".fb-nm").textContent === ${JSON.stringify(name)}).click()`);
  };
  const WHOLE = "todo:2,idle:8,running:1,needs:1,done:1";

  // ---------- the Feed ----------
  await tab.go("#/");
  await until(async () => !!(await menus()));
  check((await menus()) === "page,agent,workspace,status", "in Cards, the feed has a Status menu", await menus());
  await pick("Running");
  check(await until(() => tab.js(`location.hash === "#/?status=working" && document.querySelectorAll("main .post").length === 1`)), "and Running picked shows what's running", String(await tab.js("location.hash")));
  await mode("board");
  await shows(WHOLE, "Board after it has every column");
  check((await menus()) === "page,agent,workspace", "and no Status menu", await menus());
  check((await tab.js("location.hash")) === "#/", "nor a status in the address", String(await tab.js("location.hash")));
  await tab.shot("board-any");
  await tab.go("#/?status=working");
  await shows(WHOLE, "an address with a status has every column too");
  check(await until(() => tab.js(`location.hash === "#/"`)), "and stops saying the status", String(await tab.js("location.hash")));
  await tab.click('[data-fb="agent"] .fb-opt');
  await tab.js(`document.querySelector('[data-fb="agent"] .fb-row .fb-nm').click()`);
  check(await until(() => tab.js(`/agent=/.test(location.hash) && !!document.querySelector(".fboard")`)), "the other menus narrow the board", String(await tab.js("location.hash")));
  await tab.click('[data-fb="agent"] .fb-x');
  await mode("cards");
  check(await until(async () => (await menus()) === "page,agent,workspace,status" && (await tab.js(`!document.querySelector(".board")`))), "back in Cards, Status is there again", await menus());

  // ---------- a group's page ----------
  await tab.go(`#/groups/${gid}`);
  await until(async () => !!(await menus()));
  check((await menus()) === "agent,workspace,status", "a group's page has Status in Cards", await menus());
  await pick("Done");
  await mode("board");
  await shows("todo:0,idle:0,running:1,needs:0,done:1", "and every column on the board");
  check((await menus()) === "agent,workspace", "with no Status", await menus());
  await tab.shot("board-group");

  // ---------- Tasks ----------
  await tab.go("#/tasks?status=done");
  check(await until(async () => (await menus()).endsWith("status") && (await tab.js(`!!document.querySelector(".task-list--done")`))), "the list of tasks has Status", await menus());
  await tab.click(".fb-show .fb-opt");
  await tab.js(`[...document.querySelectorAll(".fb-show .fb-row")].find((b) => /Board/.test(b.textContent)).click()`);
  await shows("todo:2,with:0,done:1", "the Tasks board has its three columns");
  check((await menus()) === "page,agent,workspace", "and no Status", await menus());
  await tab.shot("board-tasks");
  await tab.go("#/tasks?status=done");
  await shows("todo:2,with:0,done:1", "whatever its address says");

  // ---------- the older ones in Done ----------
  // The page's clock, ten days on: what's done now is older than a week.
  await tab.cdp("Page.enable");
  await tab.cdp("Page.addScriptToEvaluateOnNewDocument", { source: "{ const now = Date.now; Date.now = () => now() + 10 * 864e5; }" });
  const older = (lane = '[data-board-lane="done"]') => tab.js(`document.querySelector('${lane}')?.innerText.replace(/\\s+/g, " ").trim()`).then(String);
  for (const [hash, before, after] of [["#/tasks", "todo:2,with:0,done:0", "todo:2,with:0,done:1"], ["#/", "todo:2,idle:8,running:1,needs:1,done:0", WHOLE]]) {
    await tab.go(hash);
    await shows(before, `a week later, Done is empty (${hash})`);
    check(/^Done 1 Nothing done this week\. 1 older one$/.test(await older()), "and says one is older", await older());
    await tab.click('[data-board-lane="done"] .link-btn');
    await shows(after, "which a click brings into Done");
    check((await tab.js("location.hash")) === hash && !/older/.test(await older()), "on the same board", `${await tab.js("location.hash")} ${await older()}`);
  }

  // ---------- a phone ----------
  const phone = await t.openTab(undefined, 390, 844);
  await phone.go("#/");
  await shows(WHOLE, "a phone has every column", phone);
  await phone.click(".fb-filter .fb-opt");
  const rows = () => phone.js(`[...document.querySelectorAll("[data-fs]")].map((e) => e.dataset.fs).join()`).then(String);
  check(await until(async () => (await rows()) === "page,agent,workspace,sort"), "and its Filter has no Status", await rows());
  await sleep(300);
  await phone.shot("board-phone");

  // ---------- Archived ----------
  const wide = await t.openTab(undefined, 1440, 900);
  const col = '[data-board-lane="archived"]';
  const button = (of: Tab) => of.js(`document.querySelector(".fb-archived .fb-opt")?.getAttribute("aria-pressed") ?? "none"`).then(String);
  const titles = (of: Tab) => of.js(`[...document.querySelectorAll('${col} .bcard-t')].map((e) => e.textContent.trim()).join()`).then(String);
  const count = (of: Tab) => of.js(`document.querySelector('${col} .board-h .n')?.textContent || ""`).then(String);
  await wide.go("#/");
  await shows(WHOLE, "nothing is archived yet", wide);
  check((await button(wide)) === "none", "so the bar has no Archived", await button(wide));
  for (let i = 1; i <= 23; i++) {
    await thread(`old${i}`, `Old thread ${i}`, `Finished part ${i}.`);
    await ends(`old${i}`);
    await req("POST", `/api/sessions/sess-old${i}/flag`, { cookie, body: { archived: true } });
  }
  check(await until(async () => (await button(wide)) === "false", 8000), "with some archived, the bar has Archived", await button(wide));
  await shows(WHOLE, "and the board is as it was", wide);
  await wide.click(".fb-archived .fb-opt");
  await shows(`${WHOLE},archived:20`, "Archived adds a column with the first 20", wide);
  check((await count(wide)) === "23" && (await button(wide)) === "true", "which says how many there are", `${await count(wide)} ${await button(wide)}`);
  check((await menus(wide)) === "page,agent,workspace", "still with no Status", await menus(wide));
  await wide.shot("board-archived");
  check((await wide.js(`document.querySelector('${col} .fcol-more').textContent`)) === "Show 3 more", "Show 3 more is under them", String(await wide.js(`document.querySelector('${col} .fcol-more')?.textContent`)));
  await wide.click(`${col} .fcol-more`);
  await shows(`${WHOLE},archived:23`, "and brings them", wide);
  const first = (await titles(wide)).split(",")[0];
  await wide.js(`document.querySelector('${col} .fcard-x').click()`);
  await shows("todo:2,idle:8,running:1,needs:1,done:1,archived:22", "Unarchive takes one out of the column", wide);
  check(await until(async () => (await count(wide)) === "22" && !(await titles(wide)).split(",").includes(first)), "that one", `${first}: ${await count(wide)}`);
  check(await until(() => wide.js(`document.querySelector('[data-board-lane="idle"] .n').textContent === "9"`)), "and puts it back in Idle", String(await wide.js(`document.querySelector('[data-board-lane="idle"] .n').textContent`)));
  await wide.js(`document.querySelector('[data-board-lane="done"] .fcard-x').click()`);
  await shows("todo:2,idle:8,running:1,needs:1,done:0,archived:23", "one archived on the board goes to the column", wide);
  check((await titles(wide)).includes("Release notes"), "with its title", await titles(wide));
  await wide.js(`document.querySelector('${col} .bcard-t').click()`);
  check(await until(() => wide.js(`/open=/.test(location.hash) && !!document.querySelector('[aria-label="Unarchive"]')`)), "a card there opens its thread over the board", String(await wide.js("location.hash")));
  await wide.go(`#/groups/${gid}`);
  await until(async () => (await button(wide)) !== "none");
  if ((await button(wide)) === "false") await wide.click(".fb-archived .fb-opt");
  await shows("todo:0,idle:0,running:1,needs:0,done:0,archived:1", "a group's board has the group's own", wide);
  await wide.go("#/tasks");
  await shows("todo:2,with:0,done:1", "Tasks has none: no task is archived", wide);
  check((await button(wide)) === "none", "and no Archived in the bar", await button(wide));
  await phone.go("#/");
  await until(async () => (await button(phone)) === "false");
  await phone.click(".fb-archived .fb-opt");
  await shows("todo:2,idle:8,running:1,needs:1,done:0,archived:20", "a phone has the column too", phone);
  check(await until(() => phone.js(`((r) => r.left >= 0 && r.left < 200)(document.querySelector('${col}').getBoundingClientRect())`)), "scrolled into view", String(await phone.js(`document.querySelector('${col}').getBoundingClientRect().left`)));
  await sleep(400);
  await phone.shot("board-phone-archived");
  await phone.click(".fb-archived .fb-opt");
  await shows("todo:2,idle:8,running:1,needs:1,done:0", "and the same button takes it away", phone);
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
await t.end();
