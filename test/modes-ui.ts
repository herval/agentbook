#!/usr/bin/env node
// The app's mode in a real browser (web/lib/app-mode.ts, web/components/ModePicker.tsx): the row that says it and has
// the seven, the title of each list of threads, with where you are first of the filters beside it; a thread that opens
// in it from anywhere and stays open through a change of it; a group's and an agent's page in each, and its head as wide
// as they are; your threads beside another screen in the Workbench and the Chat; a phone's, where Compact's rows open over
// the list.
// Run: node test/modes-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";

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

// The row, the list's title: what it says, and the seven it opens, one of them picked.
await tab.go("#/");
await tab.click(".list-head .lh-title > .mp > .mp-now");
const row = await tab.js(`({
  says: document.querySelector(".mp-now").innerText.replace(/\\s+/g, " ").trim(),
  modes: [...document.querySelectorAll(".mp-list [role=menuitemradio]")].map((b) => b.dataset.mode).join(),
  on: [...document.querySelectorAll(".mp-list [aria-checked=true]")].map((b) => b.dataset.mode).join(),
})`);
check(row.says === "Cards" && row.modes === "cards,compact,board,inbox,pictures,workbench,chat" && row.on === "cards", "the list's title names the mode, and opens the seven", JSON.stringify(row));
await tab.click('.mp-list [data-mode="cards"]');
check(!(await tab.js(`!!document.querySelector(".fb-show") || /Show as/.test(document.body.innerText)`)), "the feed's filters have no Show as");
// Beside it, where you are is the first of the filters: your feed, or one page or group.
const filters = await tab.js(`({ keys: [...document.querySelectorAll(".list-head > .fb-f[data-fb]")].map((e) => e.dataset.fb).join(), says: document.querySelector('.list-head [data-fb="page"]').innerText.trim(), column: !!document.querySelector(".col-side .mp") })`);
check(filters.keys === "page,agent,workspace,status" && filters.says === "Feed" && !filters.column, "Feed is the first of the filters, and the left column has no Mode row", JSON.stringify(filters));
await tab.click('[data-fb="page"] .fb-opt');
await tab.js(`[...document.querySelectorAll('[data-fb="page"] .fb-row')].find((b) => /Launch week/.test(b.textContent)).click()`);
await on(`location.hash.includes(${JSON.stringify(`group=${group.id}`)}) && document.querySelector('[data-fb="page"].is-set .fb-v').textContent === "Launch week" && document.querySelector('main [data-thread="heron-0001"]') && !document.querySelector('main [data-thread="lark-0001"]')`, "a group picked there leaves the feed its threads");
await tab.click('[data-fb="page"] .fb-x');
await on(`!/group=/.test(location.hash) && document.querySelector('main [data-thread="lark-0001"]') && document.querySelector('[data-fb="page"]').innerText.trim() === "Feed"`, "and its × is the whole feed again");

// With three picked in a column of cards, the title, the menus and what's picked are side by side, inside the bar.
await tab.go(`#/?group=${group.id}&agent=claude&status=needs`);
await until(() => tab.js(`document.querySelectorAll(".list-head .fb-f.is-set").length === 3`));
// Whether a list's bar has room for what's in it, at that width: side by side, and inside the bar. The Workbench's is in
// the top bar, between search and your picture.
const bar = async (width: number) => {
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  return tab.js(`(() => {
    const at = (e) => e.getBoundingClientRect(), head = document.querySelector(".list-head"), top = head.closest(".top-mid");
    const parts = [...head.querySelectorAll(":scope > :not(.lh-title), .lh-title > *")].map(at).filter((r) => r.width);
    const you = [...document.querySelectorAll(".top-right :is(button, a)")].filter((e) => !top?.contains(e)).map(at).find((r) => r.width);
    const from = top ? at(document.querySelector(".top .search")).right : 0, to = top ? you.left : at(head).right;
    return { fits: parts.every((r, i) => r.left >= (i ? parts[i - 1].right : from) - 1) && parts.at(-1).right <= to + 1, picked: [...head.querySelectorAll(".is-set .fb-v")].map((e) => e.clientWidth), says: head.innerText.replace(/\\s+/g, " ").trim() };
  })()`);
};
for (const width of [1440, 1280, 600]) {
  const b = await bar(width);
  check(b.fits && b.picked.length === 3 && b.picked.every((w: number) => w >= 40) && /Clear all/.test(b.says), `at ${width}px three picked filters fit beside the title, with Clear all`, JSON.stringify(b));
}
// A mode with a longer name takes the room off what's picked, as you pick it.
await bar(1280);
await pick("pictures", tab, ".list-head ");
await until(() => tab.js(`document.querySelector(".list-head .mp-now b")?.textContent === "Pictures"`));
const longer = await bar(1280);
check(longer.fits && longer.picked.length === 3 && /^Pictures/.test(longer.says), "and still do as you pick a mode with a longer name", JSON.stringify(longer));
await pick("cards", tab, ".list-head ");
await bar(1440); // Let the filter buttons settle before clicking. A missed × leaves the phone's feed filtered too.
await tab.click('[data-fb="agent"] .fb-x');
await tab.click('[data-fb="status"] .fb-x');
await tab.click('[data-fb="page"] .fb-x');
await on(`!document.querySelector(".list-head .fb-f.is-set") && document.querySelector('main [data-thread="lark-0001"]')`, "and each one's × takes it out");

// A group's page: its columns and its whole head in Cards; in Chat, the Workbench and the Board its threads have the
// page, and the columns are its About tab.
await to(G);
await on(`document.querySelector('main [data-thread="heron-0001"]') && !document.querySelector(".is-slim")`, "Cards: a group's threads are cards, under its whole head");
await on(`document.querySelector(".list-head .lh-title").innerText.replace(/\\s+/g, " ").trim() === "Cards 2 threads"`, "whose title is the mode, with how many there are");
await pick("chat");
await on(`${at(G)} && document.querySelector(".is-slim h1") && document.querySelectorAll("[data-chat-thread]").length === 2`, "Chat, picked on a group, lists the group's two threads there");
await tab.click('[data-chat-thread="heron-0001"]');
await on(`${at(`${G}?open=heron-0001`)} && /queue change is merged/.test(document.querySelector(".cm-thread")?.innerText)`, "a row opens its conversation, and the group stays");
await tab.shot("group-chat");
await pick("workbench");
await on(`${at(`${G}?open=heron-0001`)} && /Ship the queue/.test(document.querySelector(".wb-mid .wb-title")?.textContent)`, "Workbench keeps the thread open");
check((await tab.js(`document.querySelectorAll(".wb-rail [data-wb-row]").length`)) === 2, "with the group's two in its rail");
await tab.shot("group-workbench");
for (const width of [1000, 1280, 1440]) {
  const b = await bar(width);
  check(b.fits && (width < 1280 || /Agent Workspace Status/.test(b.says)), `at ${width}px the group's filters fit in the top bar, between search and your picture`, JSON.stringify(b));
}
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
await on(`document.querySelector(".compose--task-new ab-box") && !document.querySelector(".compose--task-new .compose-row .av")`, "a new task's box is the words alone, with no picture of yours");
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
// Each list of threads has the row once, and so has the list beside another screen; a screen with neither has none.
for (const [hash, mode, n] of [["#/artifacts", "cards", 0], ["#/artifacts", "chat", 1], [G, "cards", 1], [G, "board", 1], [G, "workbench", 1], ["#/agents/claude", "compact", 1]] as const) {
  await tab.js(`localStorage.setItem("agentbook.feedView", "${mode}")`);
  await tab.go(hash);
  const rows = `document.querySelector("main, .prof-body")?.innerText.trim() ? document.querySelectorAll(".mp").length : -1`;
  await until(async () => (await tab.js(rows)) === n, 4000);
  check((await tab.js(rows)) === n, `${n ? "one" : "no"} Mode row on ${hash} in ${mode}`, String(await tab.js(rows)));
}

// In a window wider than any column, a group's head begins and ends where its threads do, at the window's edges.
await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 2200, height: 900, deviceScaleFactor: 1, mobile: false });
for (const [mode, list] of [["board", ".fboard"], ["workbench", ".wb"], ["chat", ".cm"]]) {
  await tab.js(`localStorage.setItem("agentbook.feedView", "${mode}")`);
  await tab.go(G);
  await until(() => tab.js(`!!document.querySelector(".is-slim h1") && !!document.querySelector("${list}")`));
  const ends = await tab.js(`(() => {
    const w = document.documentElement.clientWidth;
    const of = (l, r) => [Math.round(l.getBoundingClientRect().left), Math.round(w - r.getBoundingClientRect().right)];
    const head = document.querySelector(".is-slim > .profile-in");
    const box = document.querySelector("${list}");
    const shown = [...head.querySelectorAll("*")].filter((e) => e.offsetWidth && !e.children.length);
    return { head: [Math.min(...shown.map((e) => Math.round(e.getBoundingClientRect().left))), Math.min(...[...head.querySelectorAll("button, a")].filter((e) => e.offsetWidth).map((e) => Math.round(w - e.getBoundingClientRect().right)))], list: of(box, box) };
  })()`);
  check(ends.head.every((x: number) => x >= 0 && x <= 20) && ends.list.every((x: number) => x >= 0 && x <= 20), `in ${mode} the head and the threads both reach the window's edges`, JSON.stringify(ends));
}
await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await tab.js(`localStorage.setItem("agentbook.feedView", "cards")`);

// A phone: on a screen with no list of threads the row is at the foot of the menu your picture opens, and the seven
// open in place, above the row. Over a list the row is the title, and the menu has none.
const phone = await t.openTab(undefined, 390, 844);
await phone.go("#/tasks");
await phone.click(".top-you");
await phone.click(".drawer--left .mp-now");
await phone.shot("phone-menu");
const inPlace = await phone.js(`(() => { const d = document.querySelector(".drawer--left"); const m = d.querySelector(":scope > .mp"); const b = m?.querySelector(".mp-now").getBoundingClientRect(); const l = m?.querySelector(".mp-list"); return !!l && m === d.lastElementChild && Math.abs(b.bottom - d.getBoundingClientRect().bottom) <= 12 && getComputedStyle(l).position === "static" && l.getBoundingClientRect().bottom <= b.top + 1; })()`);
check(inPlace, "a phone's menu has the row at its foot, and the seven open in place, above the row");
await phone.go(G);
await phone.click(".top-you");
await on(`document.body.classList.contains("drawer-left") && document.querySelector(".drawer--left a") && !document.querySelector(".drawer--left .mp") && document.querySelector(".list-head .mp-now")`, "over a group's threads the row is the title there too, and the menu has none", phone);
await phone.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
await until(() => phone.js(`!document.body.classList.contains("drawer-left") && !(document.querySelector(".drawer--left")?.getBoundingClientRect().right > 0)`)); // it slides out
await pick("chat", phone, ".list-head ");
await on(`${at(G)} && !document.body.classList.contains("drawer-left") && document.querySelectorAll("[data-chat-thread]").length === 2 && document.querySelector(".is-slim h1").offsetWidth > 60`, "Chat, picked there, is the group's on a phone, under its name", phone);
check((await phone.js("document.documentElement.scrollWidth")) <= 390, "which fits the phone");
await on(`document.querySelector(".cm-list-h .mp-now b").textContent === "Chat" && 390 - document.querySelector(".cm-list-h .icon-btn").getBoundingClientRect().right < 20`, "with the mode for a title on the left, and the ✓ at the right edge", phone);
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

// Cards on a phone: a card's chips on one line, its pin among them, and +N the ones it leaves out, not the + that puts
// the thread on something.
await t.req("POST", "/api/pins", { cookie: t.cookie, body: { post: "heron-0001", pinned: true } });
await phone.js(`localStorage.setItem("agentbook.feedView", "cards")`);
await phone.go(G);
const CARD = `document.querySelector('main [data-thread="heron-0001"]')`;
await on(`${CARD}?.querySelector(".post-meta .pinned")`, "on a phone, a pinned thread's card has its pin", phone);
const few = await phone.js(`(() => {
  const m = ${CARD}.querySelector(".post-meta"), more = m.querySelector(".pm-more");
  const tops = new Set([...m.children].filter((e) => e.offsetHeight).map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  return { says: more?.textContent || "", left: [...m.querySelectorAll(".pm-rest > *")].map((e) => e.innerText.trim() || e.textContent.trim()), adds: m.querySelectorAll(".pm-rest > .put-at").length, lines: tops.size };
})()`);
check(few.adds === 1 && few.left.filter(Boolean).length > 0 && few.says === `+${few.left.filter(Boolean).length}` && few.lines === 1, "its chips are on one line, and +N is how many it leaves out", JSON.stringify(few));
await phone.shot("phone-card");

// Compact on a phone: a row's thread fills the screen over the list, which stays where it was; shut, Back doesn't open it
// again. On a computer it's the thread's page, as any other link to a thread is on both.
await t.req("POST", "/api/pins", { cookie: t.cookie, body: { post: "heron-0001", pinned: false } });
for (let i = 0; i < 14; i++) await thread(`finch${i}`, `Sort the receipts, part ${i + 1}`, `Part ${i + 1} is sorted.`);
await phone.js(`localStorage.setItem("agentbook.feedView", "compact")`);
await phone.go("#/tasks");
await phone.go("#/");
const ROW = `[data-key="thread:heron-0001"] .act-row-t`;
await on(`document.querySelector(${JSON.stringify(ROW)}) && document.documentElement.scrollHeight > innerHeight + 200`, "Compact on a phone lists the threads as rows", phone);
await phone.js(`document.querySelector(${JSON.stringify(ROW)}).scrollIntoView({ block: "center" })`);
await sleep(200);
const place = await phone.js("Math.round(scrollY)");
const steps = await phone.js("history.length");
const SHEET = `document.querySelector('.tsheet [data-board-open="heron-0001"]')`;
await phone.js(`window.listed = document.querySelector(".feed-rows")`);
await phone.click(ROW);
await on(`${at("#/?open=heron-0001")} && ${SHEET} && /queue change is merged/.test(${SHEET}.innerText)`, "a row opens its thread in a sheet over the list", phone);
await sleep(300);
await phone.shot("phone-compact-sheet");
const over = await phone.js(`(() => {
  const sheet = document.querySelector(".tsheet"), r = sheet.getBoundingClientRect(), box = sheet.querySelector(".wb-reply :is(textarea, ab-box)").getBoundingClientRect();
  return { top: r.top, bottom: innerHeight - r.bottom, wide: r.left === 0 && r.right === innerWidth, radius: getComputedStyle(sheet).borderRadius, box: box.top > r.top && box.bottom < innerHeight, list: window.listed.isConnected, y: Math.round(scrollY), typing: document.activeElement?.matches("textarea, ab-box") };
})()`);
check(over.top === 0 && over.bottom === 0 && over.wide && over.radius === "0px" && over.box && !over.typing, "the thread fills the screen edge to edge, with the reply box in view and unfocused", JSON.stringify(over));
const keyboard = await phone.js(`(() => {
  const sheet = document.querySelector(".tsheet"), vv = visualViewport;
  Object.defineProperty(vv, "height", { value: innerHeight - 350, configurable: true });
  vv.dispatchEvent(new Event("resize"));
  const r = sheet.getBoundingClientRect(), box = sheet.querySelector(".wb-reply :is(textarea, ab-box)").getBoundingClientRect();
  const fits = r.top === 0 && r.bottom === vv.height && box.top > r.top && box.bottom <= r.bottom;
  delete vv.height;
  vv.dispatchEvent(new Event("resize"));
  return fits && sheet.getBoundingClientRect().height === innerHeight;
})()`);
check(keyboard, "the thread fills the space above the keyboard and grows back when the keyboard closes");
const names = await phone.js(`({ row: document.querySelector('[data-key="thread:heron-0001"] small').textContent, sheet: document.querySelector(".tsheet .bmodal-sub .where")?.textContent || "" })`);
check(names.sheet && names.row.includes(names.sheet.split(" · ")[0]), "its head says the machine, as the row does", JSON.stringify(names));
check(place > 0 && over.list && over.y === place, "the scrolled list stays in place behind the thread", JSON.stringify({ ...over, place }));
await phone.click(`.tsheet [aria-label="Close"]`);
await on(`!document.querySelector(".tsheet, .compose-sheet-scrim") && ["", "#/"].includes(location.hash)`, "✕ shuts it", phone);
check((await phone.js("Math.round(scrollY)")) === place && (await phone.js("window.listed.isConnected && !document.querySelector('[data-view]').inert && !document.body.classList.contains('sheet-open')")), "with the list as it was", String(await phone.js("scrollY")));
await phone.click(ROW);
await on(SHEET, "it opens again", phone);
check((await phone.js("history.length")) === steps + 1, "in the same step of the history: Back from the list doesn't open it", String(await phone.js("history.length")));
// Close twice, as fast as a finger does.
await phone.js(`(() => { const x = document.querySelector('.tsheet [aria-label="Close"]'); x.click(); x.click(); })()`);
await on(`!document.querySelector(".tsheet") && ["", "#/"].includes(location.hash) && document.querySelector(${JSON.stringify(ROW)})`, "a double tap on Close stays on the list", phone);
await phone.click(ROW);
await on(SHEET, "and again", phone);
await phone.js("history.back()");
await on(`!document.querySelector(".tsheet") && window.listed.isConnected`, "Back shuts it", phone);
await phone.click(ROW);
await on(SHEET, "once more", phone);
await phone.js(`(() => {
  const top = document.querySelector(".tsheet h2"), y = top.getBoundingClientRect().top + 4;
  const touch = (type, dy) => { const p = new Touch({ identifier: 1, target: top, clientX: 100, clientY: y + dy }); top.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [p], changedTouches: [p] })); };
  touch("touchstart", 0); touch("touchmove", 60); touch("touchmove", 140); touch("touchend", 140);
})()`);
await on(`!document.querySelector(".tsheet") && window.listed.isConnected`, "dragging its head down shuts it", phone);
await phone.go("#/?open=heron-0001");
await on(`${at("#/?open=heron-0001")} && ${SHEET}`, "a reload has it open", phone);
await phone.click(`.tsheet [aria-label="Close"]`);
await on(`!document.querySelector(".tsheet") && ["", "#/"].includes(location.hash) && document.querySelector(${JSON.stringify(ROW)})`, "and shuts to the list, with no step before it", phone);
await phone.click(ROW);
await phone.click(`.tsheet [aria-label="Open page"]`);
await on(`location.hash.startsWith("#/threads/heron-0001") && document.querySelector(".thread-page")`, "Open page has the thread's page", phone);
await phone.js("history.back()");
await on(SHEET, "whose Back is the sheet", phone);
await phone.go(G);
await phone.click(ROW);
await on(`${at(`${G}?open=heron-0001`)} && ${SHEET}`, "a group's rows open the same way", phone);
await to("#/threads/heron-0001", phone);
await on(`${at("#/threads/heron-0001")} && document.querySelector(".thread-page")`, "any other link to a thread is its page", phone);
// With the keyboard up there's half a screen (409px of an iPhone 17), which the reply box and the conversation get: the
// thread's pull requests, though opened, and what's under its title make way, and a long message scrolls in its box. With
// the keyboard down all of it is back, and the conversation is where it was.
await thread("plover", "Tidy the importer", "Part 1 is tidy.");
for (let n = 2; n <= 20; n++) {
  await t.req("POST", "/api/procs/p-plover/messages", { body: { from: "you", text: `And part ${n}?` } });
  await t.req("POST", "/api/procs/p-plover/messages", { body: { from: "agent", text: `Part ${n} is tidy.` } });
}
for (let n = 1; n <= 6; n++) await t.req("POST", "/api/sessions/plover-0001/prs", { cookie: t.cookie, body: { url: `https://github.com/acme/importer/pull/${n}` } });
await phone.go("#/?open=plover-0001");
await phone.click('.tsheet [data-sec="board-prs"]');
await on(`document.querySelectorAll('.tsheet [data-board-open="plover-0001"] [data-pr-row]').length === 6`, "a thread's pull requests open over its conversation", phone);
// As in Safari: asking for a height lays the page out, a list whose room changes isn't scrolled back by the browser, and
// the list says it scrolled once its room has changed already.
await phone.js(`document.head.appendChild(document.createElement("style")).textContent = ".wb-chat { overflow-anchor: none; }"`);
const keys = async (up: boolean) => {
  await phone.js(`(() => {
    Object.defineProperty(visualViewport, "height", { get: () => (document.body.offsetHeight, ${up ? 409 : "innerHeight"}), configurable: true });
    visualViewport.dispatchEvent(new Event("resize"));
    document.querySelector(".tsheet .wb-chat").dispatchEvent(new Event("scroll"));
  })()`);
  await sleep(150);
};
const room = () =>
  phone.js(`(() => {
    const sheet = document.querySelector(".tsheet"), q = (s) => sheet.querySelector(s), r = (e) => e.getBoundingClientRect();
    const chat = q(".wb-chat"), card = r(q(".wb-replycard")), send = r(q(".wb-replycard [type=submit]"));
    return {
      sheet: r(sheet).height,
      box: card.top >= r(chat).bottom && card.bottom <= r(sheet).bottom && send.bottom <= card.bottom,
      chat: chat.clientHeight,
      top: Math.round(chat.scrollTop),
      end: Math.round(chat.scrollHeight - chat.scrollTop - chat.clientHeight),
      prs: q(".prs-strip").offsetHeight > 0,
      under: q(".bmodal-sub").offsetHeight > 0,
    };
  })()`);
const open = await room();
check(open.prs && open.under && open.box && open.end < 2 && open.top > 600, "they're over it with the thread's own line under its title, and it's at its end", JSON.stringify(open));
await keys(true);
const short = await room();
check(short.sheet === 409 && short.box && short.chat > 120 && short.end < 2 && !short.prs && !short.under, "with the keyboard up the whole reply box is in view, under the end of the conversation", JSON.stringify(short));
await phone.click(".tsheet .wb-reply ab-box");
await phone.js(`document.execCommand("insertText", false, ${JSON.stringify(Array.from({ length: 14 }, (_, i) => `Line ${i + 1}`).join("\n"))})`);
await sleep(150);
const long = await room();
await phone.shot("phone-compact-keyboard");
check(long.box && long.chat > 60 && /Line 14/.test(await phone.js(`document.querySelector(".tsheet .wb-reply ab-box").innerText`)), "and with a long message too, with Send", JSON.stringify(long));
await keys(false);
const back = await room();
check(back.sheet === 844 && back.prs && back.under && back.box && back.end < 2, "with the keyboard down they're back, and the conversation is still at its end", JSON.stringify(back));
await phone.js(`document.querySelector(".tsheet .wb-chat").scrollTop = 200`);
await sleep(100);
await keys(true);
const upper = await room();
await keys(false);
const same = await room();
check(upper.top === 200 && same.top === 200, "one you'd scrolled up stays where you were", JSON.stringify({ upper, same }));
// A question's own box at the foot of the conversation, with more said under it: the reply box doesn't come up over it.
await t.req("POST", "/api/procs/p-plover/questions", { body: { title: "What should the importer be called?" } });
for (let n = 1; n <= 9; n++) await t.req("POST", "/api/procs/p-plover/messages", { body: { from: "agent", text: `Check ${n} passed.` } });
const OWN = `document.querySelector(".tsheet .wb-chat [data-ask] ab-box")`;
await on(`${OWN} && /Check 9 passed/.test(document.querySelector(".tsheet .wb-chat").innerText)`, "a question asked further up the conversation has a box", phone);
const own = (put = "") =>
  phone.js(`(() => {
    const chat = document.querySelector(".tsheet .wb-chat"), box = ${OWN}, r = (e) => e.getBoundingClientRect();
    ${put}
    return { above: Math.round(r(box).top - r(chat).top), under: Math.round(r(chat).bottom - r(box).bottom), typing: document.activeElement === box };
  })()`);
const foot = await own("chat.scrollTop += r(box).bottom - r(chat).bottom + 10; box.focus({ preventScroll: true });");
await sleep(100);
await keys(true);
const shown = await own();
check(foot.under === 10 && shown.typing && shown.above >= 0 && shown.under >= 0, "which stays in view as the keyboard comes up for it", JSON.stringify({ foot, shown }));
await keys(false);
// The + menu under the title has a find box, which brings the keyboard up too: the menu stays where it opened.
await phone.click(".tsheet .bmodal-on .put-add");
await on(`document.querySelector(".tsheet .bmodal-on [data-pk-q]") === document.activeElement`, "the + under its title opens a menu to type in", phone);
await keys(true);
const find = await phone.js(`(() => { const r = document.querySelector(".tsheet .bmodal-on [data-pk-q]").getBoundingClientRect(); return { h: r.height, top: r.top, bottom: r.bottom }; })()`);
check(find.h > 0 && find.top >= 0 && find.bottom <= 409 && (await room()).under, "which stays there with the keyboard up", JSON.stringify(find));
await phone.shot("phone-compact-keyboard-menu");
await keys(false);

await tab.js(`localStorage.setItem("agentbook.feedView", "compact")`);
await tab.go("#/");
await tab.click(ROW);
await on(`${at("#/threads/heron-0001")} && document.querySelector(".thread-page") && !document.querySelector(".tsheet")`, "on a computer a row opens the thread's page");

check(!t.errors.length, "no errors in the page", t.errors.join("\n"));
await t.end();
