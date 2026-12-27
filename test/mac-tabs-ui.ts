#!/usr/bin/env node
// The tabs of a window of agentbook for Mac (web/components/MacTabs.tsx), in a real browser with a stand-in for the app
// around the page: none with one tab; with two, a row above the top bar, where the window's buttons are, and all that
// sticks below the bar moved down by the row; what a click on one, its X and + ask of the app; dragging one to another
// place, and a right-click's menu, which an app from before those can't do. And Settings' row for the app's Server menu,
// and what the page says when the app is about to load it again.
// (The app's side: mac/App/Sources/PageWindow.swift, which takes the app itself: docs/mac.md.)
// Run: node test/mac-tabs-ui.ts   (needs Chrome: CHROME=<path>)

import { check, start, until } from "./harness-chrome.ts";

const t = await start("mac-tabs-ui", 7465, 10);
try {
  const tab = await t.openTab();
  await tab.cdp("Page.enable");
  await tab.cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (window === top) {
      window.asked = [];
      window.macTabs = [{ id: "a", title: "Feed", on: true }];
      window.macClosed = [];
      Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: "", request: async (t, body) => {
        window.asked.push([t, body]);
        return t === "tabs" ? { tabs: window.macTabs, closed: window.macClosed } : t === "session" ? null : {};
      } }) });
    }`,
  });
  await tab.go("#/");
  await tab.js("document.documentElement.setAttribute('data-mac-bar', '')");
  const say = (tabs: object[]) => tab.js(`window.macTabs = ${JSON.stringify(tabs)}; dispatchEvent(new CustomEvent("agentbook-tabs", { detail: ${JSON.stringify(tabs)} }))`);
  const box = (sel: string) => tab.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom } : null; })()`);
  const left = (sel: string) => tab.js(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(sel)})).paddingLeft)`);
  const asked = (act: string) => tab.js(`window.asked.filter(([t, b]) => t === "tabs" && b.act === ${JSON.stringify(act)}).map(([, b]) => b.id || "").join()`);

  const before = await box(".top .wordmark");
  check(!(await box(".mac-tabs")) && (await box(".top")).h === 60, "one tab: no row of tabs");
  check((await left(".top")) === 88, "and the top bar leaves the window's buttons room");
  await tab.shot("mac-tabs-one");

  await say([{ id: "a", title: "Feed", on: true }, { id: "b", title: "Fix the checkout test", on: false }]);
  check(await until(() => tab.js("document.querySelectorAll('.mac-tab').length === 2"), 5000), "two tabs: a row with both");
  const row = await box(".mac-tabs");
  const word = await box(".top .wordmark");
  check(row.y === 0 && row.b <= word.y, `the row is at the top of the window, above the top bar (${row.b} <= ${word.y})`);
  check(Math.abs(word.y - before.y - row.h) < 1, "and the top bar is as it was, below it");
  check((await left(".mac-tabs")) === 88 && (await left(".top")) < 88, "the window's buttons have their room on the row, not on the top bar");
  const on = await box(".mac-tab.is-on");
  check(on.x >= 88 && on.b === row.b, "the tab in front is past the buttons, and joined to the top bar");
  check(await tab.js("getComputedStyle(document.querySelector('.mac-tab.is-on')).backgroundColor === getComputedStyle(document.querySelector('.top')).backgroundColor"), "in the top bar's color");
  check((await box(".top")).h === 60 + row.h, "what sticks below the bar has the row's height added");
  await tab.shot("mac-tabs-two");

  await tab.click(".mac-tab:nth-child(2) .mac-tab-t");
  check((await asked("pick")) === "b", "a click on a tab picks it");
  await tab.click(".mac-tab:nth-child(1) .mac-tab-x");
  check((await asked("close")) === "a", "its X closes it");
  await tab.js("window.asked = []");
  await tab.click(".mac-tab-new");
  check(await tab.js(`window.asked.some(([t, b]) => t === "tabs" && b.act === "new")`), "+ asks for a new one");

  // Dragged to another place. An app that doesn't say where a tab is knows no move.
  const mid = row.y + row.h - 15;
  const drag = async (from: number, to: number, drop = true) => {
    const at = await box(`.mac-tab:nth-child(${from}) .mac-tab-t`);
    const step = (await box(".mac-tab:nth-child(2)")).x - (await box(".mac-tab:nth-child(1)")).x;
    const mouse = (type: string, x: number) => tab.cdp("Input.dispatchMouseEvent", { type, x, y: mid, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    await mouse("mousePressed", at.x + 20);
    for (const part of [0.2, 0.6, 1]) await mouse("mouseMoved", at.x + 20 + (to - from) * step * part);
    if (drop) await mouse("mouseReleased", at.x + 20 + (to - from) * step);
    return () => mouse("mouseReleased", at.x + 20 + (to - from) * step);
  };
  const names = () => tab.js("Array.from(document.querySelectorAll('.mac-tab-t'), (b) => b.textContent).join()");
  await tab.js("window.asked = []");
  await drag(1, 2);
  check((await names()) === "Feed,Fix the checkout test" && !(await asked("move")), "an older app's tabs stay where they are");
  check(await tab.js("document.querySelector('.mac-tab-t').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))"), "and a right-click there is the browser's own");
  const three = [{ id: "a", title: "Feed", at: "/", on: true }, { id: "b", title: "Fix the checkout test", at: "/thread/b", on: false }, { id: "c", title: "Notes", at: "/notes", prefs: "kept", on: false }];
  await say(three);
  await until(() => tab.js("document.querySelectorAll('.mac-tab').length === 3"), 5000);
  await tab.js("window.asked = []");
  const places = () => tab.js("Array.from(document.querySelectorAll('.mac-tab'), (t) => Math.round(t.getBoundingClientRect().x))");
  const was = await places();
  const drop = await drag(3, 1, false);
  check(await until(async () => String(await places()) === String([was[1], was[2], was[0]]), 3000), `a tab dragged over the others: they make room (${was} to ${await places()})`);
  await tab.shot("mac-tabs-dragged");
  await drop();
  check(await until(async () => (await names()) === "Notes,Feed,Fix the checkout test", 3000), `dropped, the tab is in its new place (${await names()})`);
  check(String(await places()) === String(was), "and none jumps");
  check(await tab.js(`JSON.stringify(window.asked) === JSON.stringify([["tabs", { act: "move", id: "c", i: 0 }]])`), "the app is asked to move that tab, and not to bring it to the front", await tab.js("JSON.stringify(window.asked)"));
  await tab.click(".mac-tab:nth-child(1) .mac-tab-t");
  check((await asked("pick")) === "c", "a click after that picks a tab again", await tab.js("JSON.stringify(window.asked)"));

  // A right-click on a tab: a menu for that tab, and the tabs closed here.
  const menu = () => tab.js("Array.from(document.querySelectorAll('.mac-tab-menu .fb-row, .mac-tab-menu .pk-div'), (r) => r.textContent).join()");
  const right = async (n: number) => {
    const at = await box(`.mac-tab:nth-child(${n}) .mac-tab-t`);
    for (const type of ["mousePressed", "mouseReleased"]) await tab.cdp("Input.dispatchMouseEvent", { type, x: at.x + 40, y: mid, button: "right", buttons: type === "mousePressed" ? 2 : 0, clickCount: 1 });
    await until(menu, 3000);
    return at.x + 40;
  };
  const pick = async (text: string) => {
    await tab.js(`window.asked = []; Array.from(document.querySelectorAll('.mac-tab-menu .fb-row')).find((r) => r.textContent === ${JSON.stringify(text)}).click()`);
    check(await until(async () => !(await menu()), 3000), `${text}: the menu closes`);
    return tab.js("JSON.stringify(window.asked.map(([, b]) => b))");
  };
  await say(three);
  await tab.js("window.asked = []");
  await tab.js("for (const b of document.querySelectorAll('.mac-tab:nth-child(2) button')) b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, detail: 1 }))");
  check(!(await asked("pick")) && !(await asked("close")), "a ctrl-click, which is a click too in WebKit, neither picks a tab nor closes one");
  const x = await right(3);
  check((await menu()) === "Duplicate,Close others", `a right-click on a tab: its menu, with none closed yet (${await menu()})`);
  check(!(await asked("pick")), "and the tab in front stays");
  const at = await box(".mac-tab-menu .fb-menu");
  check(Math.abs(at.x - x) < 1 && at.y >= row.b, `the menu is under the row, where the click was (${at.x}, ${at.y})`);
  check((await pick("Duplicate")) === JSON.stringify([{ act: "new", at: "/notes", i: 3, prefs: "kept" }]), "Duplicate: another at the same address with the same mode and filters, after that one");
  await tab.js(`window.macClosed = Array.from({ length: 12 }, (_, i) => ({ id: "z" + i, title: "Closed " + i, at: "/z" + i }))`);
  await right(2);
  check((await menu()) === "Duplicate,Close others,Recently closed," + [0, 1, 2, 3, 4].map((i) => `Closed ${i}`), `the last 5 closed are in the menu, the last one first (${await menu()})`);
  check(await tab.js("(() => { const l = document.querySelector('.mac-tab-menu .fb-list'); return l.scrollHeight <= l.clientHeight; })()"), "without scrolling");
  await tab.shot("mac-tabs-menu");
  check((await pick("Closed 2")) === JSON.stringify([{ act: "reopen", id: "z2" }]), "one of those opens again");
  await right(2);
  check((await pick("Close others")) === JSON.stringify(["c", "a"].map((id) => ({ act: "close", id }))), "Close others: all but that one, the page's own tab last");
  await right(1);
  await tab.key("Escape");
  check(await until(async () => !(await menu()), 3000), "Escape closes the menu");
  await right(1);
  await say(three.map((o) => ({ ...o, on: o.id === "b" })));
  check(await until(async () => !(await menu()), 3000), "and so does another tab in front");
  await say(three);
  await until(() => tab.js("document.querySelector('.mac-tab:nth-child(1)').matches('.is-on')"), 3000);

  // Two windows side by side are narrow: the phone's bar, below the same row.
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 700, height: 900, deviceScaleFactor: 1, mobile: false });
  check(await until(() => tab.js("!!document.querySelector('.top--phone .mac-tabs')"), 5000), "a narrow window has the row too");
  const you = await box(".top--phone .top-left");
  check((await box(".mac-tabs")).b <= you.y, "above its bar");
  await tab.shot("mac-tabs-narrow");
  await say(three);
  await right(3);
  const last = await box(".mac-tab-menu .fb-menu");
  check(last.x + last.w <= 700 && last.y >= row.b, `a menu at the right edge stays in the window (${last.x + last.w} <= 700)`);
  await tab.shot("mac-tabs-menu-narrow");
  await tab.key("Escape");
  await say([{ id: "a", title: "Feed", on: true }]);
  check(await until(async () => !(await box(".mac-tabs")) && (await left(".top")) === 88, 5000), "back to one tab: no row, and the buttons' room is on the bar again");
  await tab.shot("mac-tabs-narrow-one");

  // The app's Server menu, from Settings, by the name it has there.
  await tab.cdp("Emulation.clearDeviceMetricsOverride");
  await tab.go("#/people/oscar/settings");
  const rows = () => tab.js("Array.from(document.querySelectorAll('#set-app .set-name button'), (b) => b.textContent).join()");
  check(await until(async () => (await rows()) === "Server,Notifications", 5000), `Settings has the app's Server and Notifications (${await rows()})`);
  await tab.click("#set-app .set-rows li:nth-child(1) button");
  check(await tab.js("window.asked.some(([t]) => t === 'hubs')"), "Server opens the app's menu of them");

  // Each tab has its own mode, filters and sort, though all of them share what the browser keeps.
  const other = await t.openTab();
  await other.cdp("Page.enable");
  // `prefs`: what the app kept for the tab.
  const asApp = (prefs: string | null) => other.cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (window === top) { window.asked = []; Object.defineProperty(window, "agentbookShell", { configurable: true, value: Object.freeze({ v: 1, platform: "macos", key: "", prefs: ${JSON.stringify(prefs)}, request: async (t, body) => { window.asked.push([t, body]); return t === "tabs" ? { tabs: [], closed: [] } : t === "session" ? null : {}; } }) }); }`,
  });
  const mode = (of: typeof tab) => of.js(`document.querySelector(".mp-now b")?.textContent || ""`);
  const shows = (of: typeof tab, m: string) => until(async () => (await mode(of)) === m, 5000);
  const toMode = async (of: typeof tab, m: string) => {
    await of.click(".mp-now");
    await of.click(`.mp-list [data-mode="${m}"]`);
  };
  const told = (of: typeof tab) => of.js(`JSON.parse(window.asked.filter(([t, b]) => t === "tabs" && b.act === "keep").at(-1)?.[1].prefs || "{}").feedView`);
  await tab.go("#/");
  await shows(tab, "Cards");
  await tab.js("window.asked = []");
  await toMode(tab, "compact");
  check(await shows(tab, "Compact") && (await told(tab)) === "compact", "a mode picked in a tab: the app is told, to keep it", await told(tab));
  await asApp(null);
  await other.go("#/");
  check(await shows(other, "Compact") && (await told(other)) === "compact", "a tab with no mode yet takes the one last picked, and says so", `${await mode(other)} ${await told(other)}`);
  await toMode(other, "pictures");
  check(await shows(other, "Pictures"), "another is picked in that tab");
  // And a status, a scope and a sort in that one: the first has none, whatever its address leaves out.
  await other.js(`document.querySelector('[data-fb="status"] .fb-opt').click()`);
  await until(() => other.js(`!!document.querySelector('[data-fb="status"] .fb-row')`), 5000);
  await other.js(`[...document.querySelectorAll('[data-fb="status"] .fb-row')].find((b) => /^Idle/.test(b.textContent.trim())).click()`);
  const status = (of: typeof tab) => of.js(`document.querySelector('[data-fb="status"].is-set .fb-v')?.textContent || ""`);
  check(await until(async () => (await status(other)) === "Idle", 5000), "a status is picked there", await status(other));
  const all = (of: typeof tab) => of.js(`JSON.parse(sessionStorage.getItem("agentbook.tab"))`);
  check((await all(other)).feedFilter === "idle" && ((await all(tab)).feedFilter || "all") === "all" && (await other.js(`localStorage.getItem("agentbook.feedFilter")`)) === "idle", "kept for that tab, and as the last picked", JSON.stringify([await all(tab), await all(other)]));
  // Another screen and back draws the list again.
  await tab.js(`location.hash = "#/people/oscar/settings"`);
  await until(() => tab.js("!!document.querySelector('#set-app')"), 5000);
  await tab.js(`location.hash = "#/"`);
  check(await shows(tab, "Compact"), `and the first tab stays in its own (${await mode(tab)})`);
  check(!(await status(tab)) && !/status=/.test(await tab.js("location.hash")), "with no status picked", await status(tab));
  await tab.cdp("Page.reload");
  await until(() => tab.js("document.readyState === 'complete'"), 5000);
  check(await shows(tab, "Compact"), `after a reload too (${await mode(tab)})`);
  // The next launch: a new page, with what the app kept.
  await other.js("sessionStorage.clear()");
  await asApp(JSON.stringify({ feedView: "inbox", feedFilter: "needs", feedSort: "oldest" }));
  await other.js(`history.replaceState(null, "", "#/")`);
  await other.cdp("Page.reload");
  check(await shows(other, "Inbox"), `a tab from the last launch opens in the mode the app kept (${await mode(other)})`);
  check(await until(async () => /^Needs/.test(await status(other)), 5000) && (await all(other)).feedSort === "oldest", `with its status and sort (${await status(other)})`);
  await toMode(tab, "cards");
  await shows(tab, "Cards");
  await tab.go("#/people/oscar/settings");
  await until(() => tab.js("!!document.querySelector('#set-phones [data-phone-add]')"), 5000);

  // The app asks before it loads the page at another address (move in mac/App/Sources/Model.swift).
  const busy = () => tab.js("window.agentbookBusy()");
  check((await busy()) === false, "a page with nothing to lose can be loaded again");
  await tab.click("#set-phones [data-phone-add]");
  check(await until(() => tab.js("!!document.querySelector('dialog[open].modal--phone')"), 5000) && (await busy()) === false, "with Add phone open too, which opens again with the page");
  await tab.click("dialog[open] [aria-label=Close]");
  await tab.go("#/");
  await until(() => tab.js(`!!document.querySelector("[data-launch] ab-box")`), 5000);
  await tab.click("[data-launch] ab-box");
  await tab.cdp("Input.insertText", { text: "Fix the" });
  check(await until(busy, 3000), "not while you're writing to a new thread");
  check(!t.errors.length, "no errors", t.errors.join("\n"));
} finally {
  await t.end();
}
