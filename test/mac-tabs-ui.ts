#!/usr/bin/env node
// The tabs of a window of agentbook for Mac (web/components/MacTabs.tsx), in a real browser with a stand-in for the app
// around the page: none with one tab; with two, a row above the top bar, where the window's buttons are, and all that
// sticks below the bar moved down by the row; what a click on one, its X and + ask of the app; and dragging one to
// another place, which an app from before that can't do. And Settings' row for the app's Server menu.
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
      Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: "", request: async (t, body) => {
        window.asked.push([t, body]);
        return t === "tabs" ? { tabs: window.macTabs } : t === "session" ? null : {};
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
  const three = [{ id: "a", title: "Feed", at: "/", on: true }, { id: "b", title: "Fix the checkout test", at: "/thread/b", on: false }, { id: "c", title: "Notes", at: "/notes", on: false }];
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

  // Two windows side by side are narrow: the phone's bar, below the same row.
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 700, height: 900, deviceScaleFactor: 1, mobile: false });
  check(await until(() => tab.js("!!document.querySelector('.top--phone .mac-tabs')"), 5000), "a narrow window has the row too");
  const you = await box(".top--phone .top-left");
  check((await box(".mac-tabs")).b <= you.y, "above its bar");
  await tab.shot("mac-tabs-narrow");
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
  check(!t.errors.length, "no errors", t.errors.join("\n"));
} finally {
  await t.end();
}
