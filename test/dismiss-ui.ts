#!/usr/bin/env node
// Dismiss on what needs you, in a real browser (web/components/thread/DismissAsk.tsx): a thread whose last turn ended
// saying it needs you, or that an API error stopped, with nothing left to do about it. Dismissed, it's off the Needs you
// list, its counts and the Inbox, idle again and read, with Undo; asking again brings it back. On the list beside the
// feed, the phone's sheet, the thread's reply, a compact row, a board card and the box a usage limit leaves.
// Run: node test/dismiss-ui.ts

import { check, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("dismiss-ui", 5430, 10);
try {
  const ends = async (name: string, title: string, line: string, kind = "needs_you") => {
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: t.project } });
    await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    await t.req("POST", `/api/procs/p-${name}/shape`, { body: { verdict: kind, line, ...(kind === "needs_you" ? { replies: ["Go on"] } : {}) } });
    await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: "The build is up.\n\nNothing else changed." } });
    await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
  };
  const fails = async (name: string, title: string) => {
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: t.project } });
    await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    await t.req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end", failed: "rate_limit", text: "You've hit your limit, which resets at 14:00" } });
  };
  await t.req("POST", "/api/procs/box-1/status", { body: { state: "idle", turn: "end" } });
  await ends("tern", "Book the venue", "Three things to check first");
  await ends("wren", "Move the log sinks", "No access to the sinks", "blocked");
  await ends("kite", "Clean the build", "Pick a date for the cleanup");
  await fails("egret", "Speed up the importer");
  await ends("murre", "Put the app on TestFlight", "The 9:00 check is ready, and starts once you OK it");
  await t.req("POST", "/api/hello", { body: { proc: "p-heron", label: "heron", agent: "Claude", session_id: "heron-0001", cwd: t.project } });
  await t.req("POST", "/api/procs/p-heron/post", { body: { title: "Ship the queue" } });
  await t.req("POST", "/api/procs/p-heron/questions", { body: { title: "Merge the queue change now?", options: ["Merge now", "Not yet"] } });

  const thread = async (name: string) => (await t.req("GET", `/api/sessions/${name}-0001`, { cookie: t.cookie })) as Json;
  const side = async () => (await t.req("GET", "/api/q/side", { cookie: t.cookie })) as Json;
  const row = async (name: string) => (await side()).records?.[`thread:${name}-0001`] as Json;
  const needs = async () => (await side()).data?.unread_counts?.needs;
  check((await thread("murre")).effective === "needs" && (await needs()) === 6, `six need you (${await needs()})`);

  // ---------- the list beside the feed ----------
  const tab = await t.openTab(t.cookie, 1500, 1000);
  await tab.go("#/");
  const x = (name: string) => `.rail-need-box:has(a[href*="${name}-0001"]) .rail-need-x`;
  const has = (sel: string) => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`);
  const toast = () => tab.js("document.querySelector('.toast')?.innerText.replace(/\\s+/g, ' ').trim() || ''");
  check(!!(await until(() => has(x("murre")))), "a thread on the Needs you list has an X");
  check((await tab.js(`document.querySelector(${JSON.stringify(x("murre"))}).title`)) === "Dismiss" && (await tab.js(`document.querySelector(${JSON.stringify(x("murre"))}).getAttribute("aria-label")`)) === "Dismiss Put the app on TestFlight", "named Dismiss, and which");
  check((await has('.rail-need-row[href*="heron-0001"]')) && !(await has(x("heron"))), "one with a question open has none: Skip is there");
  const spot = await tab.js(`(() => { const r = document.querySelector(${JSON.stringify(x("murre"))}).getBoundingClientRect(); return { x: r.x + 13, y: r.y + 13 }; })()`);
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...spot });
  // With a mouse it's over the time of the row pointed at. With none (hover: none, as headless Chrome on Linux says it
  // is) it's always there, and the time beside it.
  const at = await tab.js(`(() => { const x = getComputedStyle(document.querySelector(${JSON.stringify(x("murre"))})), t = getComputedStyle(document.querySelector('.rail-need-row[href*="murre-0001"] time')); return { mouse: matchMedia("(hover: hover)").matches, x: x.opacity, time: t.visibility }; })()`);
  check(at.x === "1" && at.time === (at.mouse ? "hidden" : "visible"), `over its time, on the row you point at, and beside it with no mouse (${JSON.stringify(at)})`);
  await tab.shot("dismiss-rail");
  const updated = (await row("murre")).updated;
  await tab.click(x("murre"));
  check(!!(await until(async () => !(await has('.rail-need-row[href*="murre-0001"]')))), "dismissed, its row goes");
  check(/^Dismissed · Put the app on TestFlight/.test(await toast()), `and the toast says so (${await toast()})`);
  await tab.shot("dismiss-rail-after");
  const after = await thread("murre");
  check(after.effective === "idle" && !after.asking && (await needs()) === 5, `it's idle, and off the count (${after.effective}, ${await needs()})`);
  check(!!(await until(async () => (await row("murre")).unread === false)) && (await row("murre")).updated === updated, "read, and where it was in the lists");
  check((await tab.js("location.hash")) === "#/", "and the thread isn't opened");

  // Undo, and asking again.
  await tab.js(`[...document.querySelectorAll(".toast button")].find((b) => b.textContent.trim() === "Undo").click()`);
  check(!!(await until(() => has('.rail-need-row[href*="murre-0001"]'))) && (await thread("murre")).effective === "needs", "Undo puts it back");
  check(!!(await until(async () => (await row("murre")).unread === true)), "unread, as it was");
  await tab.click(x("murre"));
  await until(async () => (await thread("murre")).effective === "idle");
  await ends("murre", "Put the app on TestFlight", "Build 4 waits for your OK");
  check(!!(await until(async () => (await thread("murre")).effective === "needs")) && (await thread("murre")).asking.line === "Build 4 waits for your OK", "asking again, it needs you again");

  // ---------- on the thread ----------
  await tab.go("#/threads/murre-0001");
  const inReply = '.verdict [data-dismiss="murre-0001"]';
  check(!!(await until(() => has(inReply))), "the reply that asks has Dismiss beside its line");
  check((await tab.js("document.querySelectorAll('.verdict [data-dismiss]').length")) === 1, "and the earlier one, dismissed or answered, doesn't");
  await tab.shot("dismiss-thread");
  await tab.click(inReply);
  check(!!(await until(async () => (await thread("murre")).effective === "idle")) && !!(await until(async () => !(await has(inReply)))), "pressed there, it's idle and the button goes");
  await tab.shot("dismiss-thread-after");
  await tab.go("#/threads/egret-0001");
  check(!!(await until(() => has('.err-box [data-dismiss="egret-0001"]'))), "a usage limit's box has it too");
  await tab.shot("dismiss-limit");
  await tab.click('.err-box [data-dismiss="egret-0001"]');
  check(!!(await until(async () => (await thread("egret")).effective === "idle")), "and a thread it stopped is idle once dismissed");
  check(!!(await until(() => has(".live--cut"))), "still saying what cut it off");

  // ---------- a compact row, a board card, the Inbox ----------
  const view = async (v: string) => {
    await tab.js(`localStorage.setItem('agentbook.feedView', ${JSON.stringify(v)})`);
    await tab.go("#/");
  };
  await view("compact");
  check(!!(await until(() => has('[data-row-ask="tern-0001"] [data-dismiss="tern-0001"]'))), "a compact row's box has Dismiss");
  await tab.shot("dismiss-compact");
  await tab.click('[data-row-ask="tern-0001"] [data-dismiss="tern-0001"]');
  check(!!(await until(async () => (await thread("tern")).effective === "idle")) && !!(await until(async () => !(await has('[data-row-ask="tern-0001"]')))), "and its box goes");
  await view("board");
  check(!!(await until(() => has('.bcard [data-dismiss="wren-0001"]'))), "so does a board card, one that's blocked too");
  await tab.shot("dismiss-board");
  await tab.click('.bcard [data-dismiss="wren-0001"]');
  check(!!(await until(async () => (await thread("wren")).effective === "idle")) && !!(await until(async () => !(await has(".bcard.is-needs[data-thread='wren-0001']")))), "and the card leaves Needs you");
  await view("inbox");
  await until(() => has(".inbox-card--top"));
  await tab.shot("dismiss-inbox");
  check((await needs()) === 2, `two left: the question and one that asks (${await needs()})`);

  // ---------- a phone ----------
  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await phone.go("#/");
  await phone.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await phone.go("#/");
  await until(() => phone.js("!!document.querySelector('.needs-pill')"));
  await phone.click(".needs-pill");
  const big = await until(() => phone.js(`(() => { const b = document.querySelector('.sheet ' + ${JSON.stringify(x("kite"))}); const r = b?.getBoundingClientRect(); return r && { w: r.width, h: r.height, right: r.right, o: getComputedStyle(b).opacity, wide: document.documentElement.scrollWidth }; })()`));
  check(!!big && (big as Json).o === "1" && (big as Json).w >= 44 && (big as Json).h >= 44 && (big as Json).right <= 390 && (big as Json).wide <= 390, `on a phone the X is always there, big enough for a finger (${JSON.stringify(big)})`);
  await phone.shot("dismiss-phone-sheet");
  await phone.click(`.sheet ${x("kite")}`);
  check(!!(await until(async () => (await thread("kite")).effective === "idle")) && (await phone.js("!!document.querySelector('.sheet .rail-need-row[href*=\"heron-0001\"]')")), "dismissed there, the sheet stays open on what's left");
  await ends("kite", "Clean the build", "The cleanup on the old build server still waits for a date from you");
  await phone.go("#/threads/kite-0001");
  await until(() => phone.js(`!!document.querySelector('.verdict [data-dismiss="kite-0001"]')`));
  const line = (await phone.js(`(() => { const v = document.querySelector('.verdict:has([data-dismiss])'); const b = v.querySelector('[data-dismiss]').getBoundingClientRect(); return { right: b.right, above: b.bottom <= v.querySelector("b").getBoundingClientRect().top + 8, card: v.parentElement.getBoundingClientRect().right, wide: document.documentElement.scrollWidth }; })()`)) as Json;
  check(line.above && line.right <= line.card + 8 && line.wide <= 390, `and on a reply it is up by the chip, the line whole under it (${JSON.stringify(line)})`);
  await phone.shot("dismiss-phone-thread");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
