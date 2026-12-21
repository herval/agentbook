#!/usr/bin/env node
// The app's mode in a real browser (web/lib/app-mode.ts, web/components/ModePicker.tsx): the row that says it and has
// the seven, on the screens it heads; a thread that opens in it from anywhere and stays open through a change of it;
// a group's and an agent's page in each; your threads beside another screen in the Workbench and the Chat; a phone's.
// Run: node test/modes-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, start, until } from "./harness-chrome.ts";

const t = await start("modes-ui", 7842, 15);
const thread = async (name: string, title: string, says: string) => {
  await t.hello({ proc: `p-${name}`, label: name, session_id: `${name}-0001` });
  await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: says } });
  await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
};
await thread("lark", "Dinner on Friday", "Tasca do Chico has a table for four at 20:30.");
await thread("robin", "Speed up the importer", "The slow query has an index now.");
await thread("heron", "Ship the queue", "The queue change is merged.");
const group = await t.req("POST", "/api/groups", { cookie: t.cookie, body: { name: "Launch week", brief: "Everything for Tuesday." } });
for (const name of ["robin", "heron"]) await t.req("POST", `/api/groups/${group.id}/threads`, { cookie: t.cookie, body: { post: `${name}-0001` } });
const G = `#/groups/${group.id}`;

const tab = await t.openTab(undefined, 1440, 900);
type Tab = typeof tab;
const on = async (expr: string, label: string, of: Tab = tab) => {
  const v = await until(() => of.js(`!!(${expr})`), 8000);
  check(v, label, v ? "" : await of.js("location.hash + ' ' + (document.querySelector('#root')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 300)"));
};
const pick = async (mode: string, of: Tab = tab, within = "") => {
  await of.click(`${within}.mp-now`);
  await of.click(`${within}.mp-list [data-mode="${mode}"]`);
};
const to = (hash: string, of: Tab = tab) => of.js(`location.hash = ${JSON.stringify(hash)}`);
const at = (hash: string) => `location.hash === ${JSON.stringify(hash)}`;

// The row: what it says, and the seven it opens, one of them picked.
await tab.go("#/");
await tab.click(".col-side > .mp > .mp-now");
const row = await tab.js(`({
  says: document.querySelector(".mp-now").innerText.replace(/\\s+/g, " ").trim(),
  modes: [...document.querySelectorAll(".mp-list [role=menuitemradio]")].map((b) => b.dataset.mode).join(),
  on: [...document.querySelectorAll(".mp-list [aria-checked=true]")].map((b) => b.dataset.mode).join(),
})`);
check(row.says === "Cards" && row.modes === "cards,compact,board,inbox,pictures,workbench,chat" && row.on === "cards", "the left column's row names the mode, and opens the seven", JSON.stringify(row));
await tab.click('.mp-list [data-mode="cards"]');
check(!(await tab.js(`!!document.querySelector(".fb-show") || /Show as/.test(document.body.innerText)`)), "the feed's filters have no Show as");

// A group's page: its columns and its whole head in Cards; in Chat, the Workbench and the Board its threads have the
// page, and the columns are its About tab.
await to(G);
await on(`document.querySelector('main [data-thread="heron-0001"]') && !document.querySelector(".is-slim")`, "Cards: a group's threads are cards, under its whole head");
await pick("chat");
await on(`${at(G)} && document.querySelector(".is-slim h1") && document.querySelectorAll("[data-chat-thread]").length === 2`, "Chat, picked on a group, lists the group's two threads there");
await tab.click('[data-chat-thread="heron-0001"]');
await on(`${at(`${G}?open=heron-0001`)} && /queue change is merged/.test(document.querySelector(".cm-thread")?.innerText)`, "a row opens its conversation, and the group stays");
await tab.shot("group-chat");
await pick("workbench");
await on(`${at(`${G}?open=heron-0001`)} && /Ship the queue/.test(document.querySelector(".wb-mid .wb-title")?.textContent)`, "Workbench keeps the thread open");
check((await tab.js(`document.querySelectorAll(".wb-rail [data-wb-row]").length`)) === 2, "with the group's two in its rail");
await tab.shot("group-workbench");
await pick("board");
await on(`${at(`${G}?open=heron-0001`)} && document.querySelector('.bmodal[data-board-open="heron-0001"], .bmodal [data-board-open="heron-0001"]')`, "Board has the thread over the group's columns");
await to(`${G}/about`);
await on(`document.querySelector('.prof-body[data-tab="about"]') && /Everything for Tuesday/.test(document.querySelector("#root").innerText)`, "About has what was beside the threads");
await to(`${G}?open=heron-0001`);
await on(`document.querySelector(".bmodal")`, "the address opens the thread again");
await tab.js(`localStorage.setItem("agentbook.feedView", "cards")`);
await tab.go(`${G}?open=heron-0001`);
await on(at("#/threads/heron-0001"), "in Cards, that address is the thread's page");

// An agent's, the same way. A thread the Workbench opened by itself isn't one you opened.
await to("#/agents/claude");
await on(`document.querySelector(".ag-head") && document.querySelector('.prof-body [data-thread="lark-0001"]')`, "Cards: an agent's threads are cards");
await pick("compact");
await pick("workbench");
await on(`/^#\\/agents\\/claude\\?open=/.test(location.hash) && document.querySelector(".is-slim") && document.querySelector(".wb-mid .wb-title")`, "Workbench, on an agent, opens one of the agent's threads");
await pick("inbox");
await on(`${at("#/agents/claude")} && document.querySelector(".inbox-deck")`, "Inbox goes back to the agent's, with no thread open");
await pick("pictures");
await on(`${at("#/agents/claude")} && document.querySelector(".mp-now b").textContent === "Pictures"`, "and Pictures stays on the agent too");

// New thread is said once: over the list of threads where there is one.
await pick("workbench");
const inHead = `[...document.querySelectorAll(".ag-head .prof-acts button")].some((b) => b.textContent.trim() === "New thread")`;
await on(`!${inHead} && [...document.querySelectorAll(".wb-rail button, .wb-railbox button")].some((b) => b.textContent.trim() === "New thread")`, "New thread is over the list of threads there, not in the agent's head too");
await to("#/agents/claude/skills");
await on(inHead, "and in the head on the agent's other tabs, which have no list");
await tab.js(`[...document.querySelectorAll(".ag-head .prof-acts button")].find((b) => b.textContent.trim() === "New thread").click()`);
await on(`${at("#/agents/claude?open=new")} && !${inHead} && document.querySelector(".wb-mid ab-box, .wb-mid textarea")`, "where New thread opens the box on the agent's threads");
await pick("chat");
await on(`!${inHead} && document.querySelector("[data-chat-new]")`, "Chat has the pencil over the list, and none in the head");
await to("#/agents/claude?open=lark-0001");
await on(`(() => { const bg = (s) => { const e = document.querySelector(s); return e && getComputedStyle(e).backgroundColor; }; const open = bg(".cm-row.is-on"); return open && open !== bg(".cm-list") && open !== bg(".cm-row:not(.is-on)") && !/, 0\\)$|\\/ 0\\)$/.test(open); })()`, "and shades the row of the thread that's open");
await to("#/agents/claude");

// A thread's address opens it in the mode from any screen; its own page is a link away.
await pick("chat");
await to("#/tasks");
await on(`document.querySelector(".tasks-shell") && document.querySelectorAll(".col-side--threads [data-chat-thread]").length >= 3`, "Chat keeps the list of threads beside Tasks");
await tab.shot("tasks-chat");
await tab.click('.col-side--threads [data-chat-thread="robin-0001"]');
await on(`${at("#/?open=robin-0001")} && document.querySelector(".cm-thread")`, "a row there opens in the chat");
await tab.js("history.back()");
await on(`${at("#/tasks")} && document.querySelector(".tasks-shell")`, "and Back is Tasks");
await pick("workbench");
await on(`${at("#/tasks")} || document.querySelector(".wb-mid")`, "Workbench is picked there");
await to("#/artifacts");
await on(`document.querySelectorAll(".col-side--threads [data-wb-row]").length >= 3`, "Workbench keeps the rail beside Artifacts");
await to("#/threads/lark-0001?page=1");
await on(`${at("#/threads/lark-0001?page=1")} && !document.querySelector(".wb-rail") && /Dinner on Friday/.test(document.querySelector("#root").innerText)`, "Open page has a thread on a page of its own");

await to("#/threads/robin-0001?msg=nothing");
await on(`location.hash.startsWith("#/threads/robin-0001") && !document.querySelector(".wb-rail") && /Speed up the importer/.test(document.querySelector("#root").innerText)`, "and so does a link to one of a thread's messages, which only that page goes to");
// Where no column has the row, the menu does: never both.
for (const [hash, mode] of [["#/machines", "cards"], [G, "cards"], [G, "board"], ["#/agents/claude", "compact"]]) {
  await tab.js(`localStorage.setItem("agentbook.feedView", "${mode}")`);
  await tab.go(hash);
  await until(() => tab.js(`document.querySelectorAll(".mp").length === 1`), 4000);
  check((await tab.js(`document.querySelectorAll(".mp").length`)) === 1, `one Mode row on ${hash} in ${mode}`);
}

// A phone: the row is at the foot of the menu your picture opens, and the seven open in place, above the row.
const phone = await t.openTab(undefined, 390, 844);
await phone.js(`localStorage.setItem("agentbook.feedView", "cards")`);
await phone.go(G);
await phone.click(".top-you");
await phone.click(".drawer--left .mp-now");
await phone.shot("phone-menu");
const inPlace = await phone.js(`(() => { const d = document.querySelector(".drawer--left"); const m = d.querySelector(":scope > .mp"); const b = m?.querySelector(".mp-now").getBoundingClientRect(); const l = m?.querySelector(".mp-list"); return !!l && m === d.lastElementChild && Math.abs(b.bottom - d.getBoundingClientRect().bottom) <= 12 && getComputedStyle(l).position === "static" && l.getBoundingClientRect().bottom <= b.top + 1; })()`);
check(inPlace, "a phone's menu has the row at its foot, and the seven open in place, above the row");
await phone.click('.drawer--left .mp-list [data-mode="chat"]');
await on(`${at(G)} && !document.body.classList.contains("drawer-left") && document.querySelectorAll("[data-chat-thread]").length === 2 && document.querySelector(".is-slim h1").offsetWidth > 60`, "Chat, picked there, is the group's on a phone, under its name", phone);
check((await phone.js("document.documentElement.scrollWidth")) <= 390, "which fits the phone");
await phone.shot("phone-group-chat");
await phone.click('[data-chat-thread="heron-0001"]');
await on(`document.querySelector(".cm-thread") && !document.querySelector(".profile-top").offsetHeight`, "a conversation there has the screen", phone);
await phone.click("[data-chat-close]");
await on(`${at(G)} && document.querySelector(".cm-list")`, "and the arrow is the group's list again", phone);

// The Workbench on a phone: the thread's tab with room to read its title, its buttons all on the screen, and how it's
// going whole at the end of the status bar.
await phone.js(`localStorage.setItem("agentbook.feedView", "workbench")`);
await phone.go(`${G}?open=heron-0001`);
await on(`(() => { const head = document.querySelector(".wb-head"); const bar = document.querySelector(".wb-status"); const state = bar?.querySelector(".wb-sb--state"); return head && state && document.querySelector(".wb-etab.is-on .wb-title")?.offsetWidth > 60 && head.scrollWidth <= head.clientWidth + 1 && state.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1 && state.getBoundingClientRect().left >= bar.getBoundingClientRect().left; })()`, "on a phone the Workbench shows the thread's tab, its buttons and how it's going whole", phone);

check(!t.errors.length, "no errors in the page", t.errors.join("\n"));
await t.end();
