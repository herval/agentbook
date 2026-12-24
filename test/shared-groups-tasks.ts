#!/usr/bin/env node
// A group and a task shared with someone on another agentbook, as shared-with-you.ts has a page and a doc:
//   - shared while their agentbook is off: the one who shares is told at once;
//   - at theirs, counted beside Groups and in the feed's Tasks card, and on top of Groups and of Tasks with Accept and
//     Decline, which a copied link leads to as well;
//   - accepted, among the rest of Groups and of Tasks (the list, the board, the feed's card, quick search); declined, gone;
//   - an Editor's tick reaches alice's agentbook and comes back; a Viewer has only a mark;
//   - an agent of theirs isn't told of any of these; taken out of one, the row goes;
//   - a group, an artifact, a doc and a task with one name have an id each, so all four reach them.
// Two agentbooks and a real browser. Run: node test/shared-groups-tasks.ts

import fs from "node:fs";
import path from "node:path";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { answer, check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import type { Json } from "./harness-types.ts";

await twoContacts("shared-groups-tasks", [7580, 7620], async ({ alice, bob, stop, start }) => {
  const team = (await post(alice, "/api/groups", { name: "Beta launch", brief: "Ship the beta to ten testers." })).id as string;
  const club = (await post(alice, "/api/groups", { name: "Book club", brief: "One book a month." })).id as string;
  const notes = (await post(alice, "/api/tasks", { text: "Write the release notes", note: "One line per change." })).id as string;
  const bills = (await post(alice, "/api/tasks", { text: "Check the invoices" })).id as string;
  const chairs = (await post(alice, "/api/tasks", { text: "Order chairs" })).id as string;
  check([team, club, notes, bills, chairs].every(Boolean), "alice has two groups and three tasks");
  const intoGroup = (id: string, role: string) => post(alice, `/api/groups/${id}/members`, { user: "bob", role });
  const ontoTask = (id: string, role: string) => post(alice, `/api/tasks/${id}/people`, { user: "bob", role });

  // ---------- shared while bob's agentbook is off ----------
  await stop(bob);
  const inGroup = await intoGroup(team, "edit");
  check(inGroup.asked === true, `the group is shared: bob is asked (${JSON.stringify(inGroup).slice(0, 160)})`);
  const waits = await until(async () => {
    const p = ((await get(alice, `/api/spaces/group/${team}/elsewhere`)).people || []).find((x: Json) => x.username === "bob");
    return p?.sent === false && p.off ? p : null;
  }, 15e3);
  check(!!waits, `Shared with knows the invite wasn't delivered (${JSON.stringify(waits)})`);
  const onTask = await ontoTask(notes, "edit");
  check(onTask.asked === true && !!onTask.off, `sharing a task says so at once (${JSON.stringify(onTask).slice(0, 160)})`);
  await intoGroup(club, "view");
  await ontoTask(bills, "view");
  await ontoTask(chairs, "view");

  // ---------- bob is back ----------
  await start(bob);
  const asks = await until(async () => {
    const s = ((await get(bob, "/api/people/alice/spaces")).spaces || []).filter((x: Json) => x.state === "asked");
    return s.length === 5 ? s : null;
  }, 40e3);
  check(!!asks, "the five invites arrive as bob is back");
  const there = (id: string) => `#/people/alice/things/${encodeURIComponent(id)}`;
  for (const [kind, id] of [["group", team], ["task", notes]]) {
    const to = await get(bob, `/api/open/${kind}/${alice.acct}/${encodeURIComponent(id)}`);
    check(to.href === there(id), `a link to the ${kind}, opened before saying yes, leads to the invite (${JSON.stringify(to)})`);
  }

  // ---------- four with one name ----------
  const muse: [string, string, string][] = [
    ["group", (await post(alice, "/api/groups", { name: "Muse" })).id, "groups/:id/members"],
    ["page", (await post(alice, "/api/pages", { title: "Muse" })).id, "pages/:id/contributors"],
    ["note", (await post(alice, "/api/notes", { title: "Muse", text: "Notes on Muse." })).id, "notes/:id/people"],
    ["task", (await post(alice, "/api/tasks", { text: "Muse" })).id, "tasks/:id/people"],
  ];
  const again = (await post(alice, "/api/groups", { name: "Muse" })).id;
  const ids = [...muse.map(([, id]) => id), again];
  check(ids.every(Boolean) && new Set(ids).size === 5 && !ids.some((id) => /muse/.test(id)), `a group, an artifact, a doc and a task called Muse, and a second group, have an id each, none of them the name (${ids})`);
  for (const [, id, way] of muse) await post(alice, `/api/${way.replace(":id", id)}`, { user: "bob", role: "view" });
  const mine = async (state: string) => ((await get(bob, "/api/people/alice/spaces")).spaces || []).filter((x: Json) => ids.includes(x.id) && x.state === state);
  check(!!(await until(async () => (await mine("asked")).length === 4, 20e3)), "bob is asked onto all four");
  for (const [kind, id] of muse) await post(bob, `/api/people/alice/spaces/${kind}/${encodeURIComponent(id)}`, { yes: true });
  const came = await until(async () => {
    const here = ((await get(bob, "/api/q/side")).data?.shared || []).filter((x: Json) => ids.includes(x.id) && x.here);
    return here.length === 4 ? here : null;
  }, 40e3);
  check(!!came, `and once accepted, all four are at his (${(came || []).map((x: Json) => x.kind)})`);
  // Taken back, so what follows is about the five above.
  for (const [, id, way] of muse) await post(alice, `/api/${way.replace(":id", id)}`, { user: "bob", remove: true });
  check(!!(await until(async () => !(await mine("in")).length, 20e3)), "taken back, all four are gone");

  if (!hasChrome) return console.log("SKIP  no Chrome here (set CHROME to its path)");
  const b = await browserFor("shared-gt", bob.base, bob.cookie);
  try {
    const tab = await b.openTab(bob.cookie);
    await tab.go("#/");
    await pastSetup(tab);
    // Groups.
    const declines = (id: string) => tab.js(`[...document.querySelector('[data-asked="${id}"]').querySelectorAll("button")].find((x) => x.innerText.trim() === "Decline").click()`);
    check((await until(() => tab.js(`${textOf('[data-nav="groups"] .nav-unread-pill--blue')} || null`), 10e3)) === "2", "the sidebar counts two beside Groups");
    await tab.go("#/groups");
    const groups = await until(() => tab.js(`document.querySelectorAll(".shared-asks .ctb").length === 2 ? ${textOf(".shared-asks")} : null`), 10e3);
    check(/Beta launch/.test(groups || "") && /Book club/.test(groups || "") && /@alice/.test(groups || "") && !/Launch plan|invoices/.test(groups || ""), `Groups has the two groups on top, and only those (${groups})`);
    check(await tab.js(`!document.querySelector(".gnf") && [...document.querySelectorAll("button")].some((x) => x.innerText.trim() === "New group")`), "with no groups of bob's, the invites show instead of the form for a new one");
    await tab.shot("groups-new");
    await tab.click(`.shared-asks [data-accept="${team}"]`);
    check(await until(() => tab.js(`location.hash === ${JSON.stringify(there(team))} && /Ship the beta to ten testers/.test(document.body.innerText)`), 15e3), "Accept shows the group");
    await tab.go("#/groups");
    await until(() => tab.js(`!!document.querySelector('[data-asked="${club}"]')`), 10e3);
    await declines(club);
    const row = await until(() => tab.js(`!document.querySelector(".shared-asks") && !/on the way/.test(${textOf(".ls-list")}) && document.querySelector('.ls-r[data-shared="${team}"]') ? ${textOf(".ls-list")} : null`), 10e3);
    check(/Beta launch/.test(row || "") && /@alice's · Ship the beta/.test(row || "") && !/Book club/.test(row || ""), `the one accepted stays in Groups, the one declined doesn't (${row})`);
    await tab.shot("groups-after");
    check((await tab.js(`document.querySelector('.ls-r[data-shared="${team}"]').getAttribute("href")`)) === there(team), "and its row opens it");
    check(await until(() => tab.js(`!document.querySelector('[data-nav="groups"] .nav-unread-pill--blue')`), 6000), "nothing new is left beside Groups");

    // Tasks: from the feed's card, which counts them, to the list and the board.
    await tab.go("#/");
    check((await until(() => tab.js(`${textOf("#tasks .nav-unread-pill--blue")} || null`), 10e3)) === "3", "the feed's Tasks card counts three new");
    await tab.shot("feed-tasks-new");
    await tab.go("#/tasks");
    const tasks = await until(() => tab.js(`document.querySelectorAll(".shared-asks .ctb").length === 3 ? ${textOf(".shared-asks")} : null`), 10e3);
    check(/Write the release notes/.test(tasks || "") && /Check the invoices/.test(tasks || "") && /Order chairs/.test(tasks || ""), `Tasks has the three on top (${tasks})`);
    check(await tab.js(`!/No tasks yet/.test(document.body.innerText)`), "and doesn't say there are none under them");
    await tab.shot("tasks-new");
    await tab.go(`#/open/task/${alice.acct}/${encodeURIComponent(notes)}`);
    const waitTask = await until(() => tab.js(`${textOf('.shared-wait[data-state="asked"]')} || null`), 10e3);
    check(/Write the release notes/.test(waitTask || "") && /Accept/.test(waitTask || "") && /Decline/.test(waitTask || ""), `a link to a task shows Accept and Decline (${waitTask})`);
    await tab.click(`.shared-wait [data-accept="${notes}"]`);
    check(await until(() => tab.js(`!document.querySelector(".shared-wait") && /One line per change/.test(document.body.innerText)`), 15e3), "Accept shows the task");
    await tab.go("#/tasks");
    await tab.click(`.shared-asks [data-accept="${bills}"]`);
    check(await until(() => tab.js(`location.hash === ${JSON.stringify(there(bills))} && !document.querySelector(".shared-wait") && /Check the invoices/.test(document.body.innerText)`), 15e3), "Accept in Tasks shows the other");
    await tab.go("#/tasks");
    await until(() => tab.js(`!!document.querySelector('[data-asked="${chairs}"]')`), 10e3);
    await declines(chairs);
    const lines = await until(() => tab.js(`!document.querySelector(".shared-asks") && document.querySelectorAll(".task--line[data-shared]").length === 2 && !/on the way/.test(${textOf(".tasks--page")}) ? ${textOf(".tasks--page")} : null`), 10e3);
    check(/Write the release notes/.test(lines || "") && /Check the invoices/.test(lines || "") && !/Order chairs/.test(lines || ""), `both stay in Tasks, the one declined doesn't (${lines})`);
    check(/2 open, 0 done/.test(lines || ""), "and the bar counts them");
    await tab.shot("tasks-after");
    check(await tab.js(`!!document.querySelector('[data-shared="${notes}"] button.tick-box') && !document.querySelector('[data-shared="${bills}"] button.tick-box')`), "an Editor has a tick box, a Viewer only a mark");
    await tab.go("#/tasks?status=todo");
    check(await until(() => tab.js(`document.querySelectorAll(".task--line[data-shared]").length === 2`), 6000), "To do has both");
    await tab.go("#/tasks?status=done");
    check(await until(() => tab.js(`document.querySelectorAll(".task--line[data-shared]").length === 0`), 6000), "Done has neither");
    await tab.go("#/");
    check(await until(() => tab.js(`document.querySelectorAll("#tasks .task[data-shared]").length === 2 && !document.querySelector("#tasks .nav-unread-pill--blue")`), 10e3), "the feed's Tasks card lists both, with nothing new left");
    await tab.shot("feed-tasks-card");

    // Ticked here, done there.
    await tab.go("#/tasks");
    await tab.click(`[data-shared="${notes}"] button.tick-box`);
    const alices = async () => ((await get(alice, "/api/q/side")).records || {})[`task:${notes}`] as Json | undefined;
    check(await until(async () => (await alices())?.done, 15e3), "a tick by bob ticks the task on alice's agentbook");
    check(await until(() => tab.js(`!document.querySelector('.task-list:not(.task-list--done) [data-shared="${notes}"]') && /1 open, 1 done/.test(${textOf(".tasks--page")})`), 15e3), "which sends the task back as done");

    // The board.
    await tab.click('[aria-label="Show as List"]');
    await tab.js(`[...document.querySelectorAll('[role="menuitemradio"]')].find((x) => /Board/.test(x.innerText)).click()`);
    const lane = (k: string, id: string) => `!!document.querySelector('[data-board-lane="${k}"] .bcard[data-shared="${id}"]')`;
    check(await until(() => tab.js(`${lane("todo", bills)} && ${lane("done", notes)}`), 10e3), "the board has one in To do and one in Done");
    await tab.shot("tasks-board");
    await tab.click('[aria-label="Show as Board"]');
    await tab.js(`[...document.querySelectorAll('[role="menuitemradio"]')].find((x) => /List/.test(x.innerText)).click()`);

    // Quick search finds each by name.
    const find = async (q: string) => {
      await tab.js(`document.querySelector("dialog.goto[open]") || document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }))`);
      await until(() => tab.js(`!!document.querySelector("dialog.goto[open] input")`), 5000);
      await tab.js(`(() => { const i = document.querySelector(".goto input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(q)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
      const got = await until(() => tab.js(`[...document.querySelectorAll(".goto-list .goto-row")].map((x) => x.innerText.replace(/\\s+/g, " ")).find((x) => x.toLowerCase().includes(${JSON.stringify(q.toLowerCase())}) && x.includes("@alice")) || null`), 5000);
      await tab.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }))`);
      return got;
    };
    const hits = [await find("Beta launch"), await find("Check the invoices")];
    check(hits.every(Boolean), `quick search finds the group and the task (${JSON.stringify(hits)})`);

    const phone = await b.openTab(bob.cookie, 390, 844);
    const more = (await post(alice, "/api/tasks", { text: "Pick the date and the venue for the launch party in January" })).id as string;
    await ontoTask(more, "edit");
    await intoGroup(club, "view");
    for (const k of ["tasks", "groups"]) {
      await phone.go(`#/${k}`);
      check(await until(() => phone.js("!!document.querySelector('.shared-asks .ctb') && !!document.querySelector('[data-shared]')"), 10e3), `a phone's ${k} has the new one and the accepted one`);
      check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and doesn't scroll sideways");
      await phone.shot(`phone-${k}`);
    }

    await phone.click(".top-you");
    const counts = await until(() => phone.js(`["tasks", "groups"].map((k) => document.querySelector('[data-menu] [data-nav="' + k + '"] .nav-unread-pill--blue')?.innerText || "").join() === "1,1"`), 10e3);
    check(counts, "a phone's menu counts one beside Tasks and one beside Groups");
    await phone.shot("phone-menu");

    // An agent of bob's, asking as agents do (/api/cli/ask), reads none of these: nobody put it on one.
    const hello = await post(bob, "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: bob.home });
    const token = JSON.parse(fs.readFileSync(path.join(bob.home, "cli", "device.json"), "utf8")).token;
    const ask = async (what: string): Promise<Json> => answer(await fetch(`${bob.base}/api/cli/ask/${what}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ agent: "claude", post: "sess-a" }) }));
    const told = await until(async () => {
      const all = await Promise.all(["show", "tasks"].map(ask));
      return all.every((r) => r.status === 200) ? all : null;
    }, 10e3);
    check(hello.status === 200 && !!told && !/Beta launch|Book club|release notes|invoices|launch party/.test(JSON.stringify(told)), `an agent of bob's isn't told of any (${JSON.stringify(told).slice(0, 200)})`);

    // Taken out of the group and off a task: gone, on the page that's open.
    const has = (sel: string) => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`);
    await tab.go("#/groups");
    check(await until(() => has(`[data-shared="${team}"]`), 10e3), "the group is still in Groups");
    await post(alice, `/api/groups/${team}/members`, { user: "bob", remove: true });
    check(await until(async () => !(await has(`[data-shared="${team}"]`)), 15e3), "taken out of the group, the row goes");
    await tab.go("#/tasks");
    check(await until(() => has(`[data-shared="${bills}"]`), 10e3), "the task is still in Tasks");
    await post(alice, `/api/tasks/${bills}/people`, { user: "bob", remove: true });
    check(await until(async () => !(await has(`[data-shared="${bills}"]`)), 15e3), "taken off the task, the line goes");
    check(!b.errors.length, `no errors on bob's page ${b.errors.join("\n")}`);
  } finally {
    await b.close();
  }
});
