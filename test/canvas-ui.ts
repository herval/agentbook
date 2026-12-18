#!/usr/bin/env node
// A phone opening a large Design canvas, including a link straight to one screen.
// Run: node test/canvas-ui.ts (needs Chrome)

import { check, start, until } from "./harness-chrome.ts";

const t = await start("canvas-ui", 7260, 20);
const b64 = (s: string) => Buffer.from(s).toString("base64");
const order = Array.from({ length: 23 }, (_, i) => `Screen-${i + 1}.dc.html`);
const boards = Object.fromEntries(order.map((file, i) => [file, { title: `Step ${i + 1}`, x: (i % 6) * 1520, y: Math.floor(i / 6) * 1800, w: 1440, h: 1640, expand: i === 0 ? "fill" : undefined }]));
const notes = { heading: { x: 0, y: -250, kind: "title1", text: "Checkout" } };
const screens = Object.fromEntries(order.map((file) => [file, b64(`<!doctype html><title>${file}</title><a href="${order[1]}" style="display:block;height:80px">Next</a><h1>${file}</h1><script>top.postMessage({ ran: document.title }, "*")</script>`)]));
try {
  const made = await t.req("POST", "/api/procs/box-1/artifacts", { body: { title: "Design", files: { "canvas.json": b64(JSON.stringify({ order, boards, notes })), ...screens } } });
  const tab = await t.openTab(t.cookie, 390, 844);
  await tab.cdp("Page.enable");
  await tab.cdp("Page.addScriptToEvaluateOnNewDocument", { source: 'window.ran = []; addEventListener("message", e => { if (e.data?.ran) ran.push(e.data.ran) })' });
  const viewer = /\/api\/artifact\/\w+\/index\.html/;
  const runs = () => tab.js("ran.join()");
  await tab.go(`#/pages/${made.id}`);
  const f = (await t.frame(viewer))!;
  const layout = await until(() => f.js(`document.querySelector('[aria-label="Open Step 23"]') && [frames.length, document.documentElement.scrollWidth, innerWidth, document.querySelectorAll("#list button").length]`));
  check(layout?.[0] === 0 && layout[1] <= layout[2] && layout[3] === 23, "the phone lists all 23 screens without starting any", JSON.stringify(layout));
  await tab.shot("canvas-phone");
  const alone = (i: number) => until(async () => (await f.js(`frames.length === 1 && document.querySelector("#hold iframe")?.src.includes("/${order[i]}")`)) && (await runs()).endsWith(order[i]), 4000);
  await f.tap(75, 34);
  check((await alone(0)) && (await runs()) === order[0], "only the screen opened runs", await runs());
  await f.tap(45, 80);
  check(await until(async () => (await runs()).endsWith(order[1]) && (await f.js('frames.length === 1 && !document.querySelector("#hold.fill") && document.title === "Step 2"')), 4000), "a link from a full-width screen to a scaled one keeps a single frame");
  await f.js('document.getElementById("next").click()');
  check((await alone(2)) && (await tab.js('location.hash.includes("in=Screen-3")')), "Next replaces the screen and updates the address");
  await f.js('document.getElementById("back").click()');
  check(await until(() => f.js("frames.length === 0"), 3000), "All releases the open screen");
  const scrolled = await f.js('document.querySelector("#list button:last-child").scrollIntoView(); document.getElementById("list").scrollTop');
  await f.js('document.querySelector("#list button:last-child").click()');
  check(await alone(22), "the last screen also opens from the list");
  await f.js('document.getElementById("back").click()');
  check(scrolled > 0 && await until(() => f.js(`!frames.length && document.getElementById("list").scrollTop === ${scrolled}`), 3000), "All keeps the reading position in the list");

  // Canvas keeps the layout and notes. Fitting all the screens doesn't load every preview, even in landscape.
  await f.js('document.getElementById("mode").click()');
  check(await f.js('!!document.querySelector("#stage [data-note]") && document.querySelectorAll("#stage .b").length === 23 && !frames.length'), "Canvas shows the layout and notes without loading tiny previews");
  await f.js('for (let i = 0; i < 6; i++) document.getElementById("in").click()');
  check(await until(() => f.js("frames.length === 2"), 3000), "zooming in runs at most two visible previews");
  const pan = (dx: number) => f.js(`document.getElementById("view").dispatchEvent(new WheelEvent("wheel", {deltaX: ${dx}}))`);
  await pan(3000);
  check(await until(() => f.js("frames.length === 0"), 3000), "panning away releases offscreen previews");
  await pan(-3000);
  check(await until(() => f.js("frames.length === 2"), 3000), "panning back restores only visible previews");
  await f.js('document.querySelector(".b:not(.empty) button").click()');
  check(await until(() => f.js('frames.length === 1 && !!document.querySelector("#hold iframe")'), 3000), "opening a preview unloads both background screens");
  await f.js('document.getElementById("back").click()');
  check(await until(() => f.js("frames.length === 2"), 3000), "All returns to the same zoom");
  await f.js('document.getElementById("fit").click()');
  check(await until(() => f.js("frames.length === 0"), 3000), "fitting the canvas unloads the previews");
  await f.js('document.getElementById("mode").click()');
  check(await f.js('document.querySelector("#list button")?.innerText === "Step 1" && !frames.length'), "List shows the screen names again");

  await tab.go(`#/pages/${made.id}?in=Screen-22&full=1`);
  const linked = (await t.frame(viewer, [f.id]))!;
  await until(() => tab.js('ran.includes("Screen-22.dc.html")'));
  check((await linked.js("frames.length")) === 1 && (await runs()) === order[21], "a deep link starts just the named screen", await runs());
  await tab.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
  await until(() => linked.js("innerWidth > 720"), 3000);
  await linked.js('document.getElementById("back").click()');
  const landscape = await until(() => linked.js('innerWidth > 720 && document.querySelectorAll("#list button").length === 23 && !frames.length'), 4000);
  check(landscape, "a landscape phone still returns to the list", JSON.stringify(await linked.js('[innerWidth, innerHeight, matchMedia("(pointer: coarse)").matches, navigator.maxTouchPoints, location.hash, frames.length, document.querySelectorAll("#list button").length]')));
  await tab.shot("canvas-landscape");

  const launch = { view: "focused", file: order[2], page: "b" };
  const artboards = order.map((file, i) => ({ file, ...boards[file], page: i < 2 ? "a" : "b" }));
  const pages = [{ id: "a" }, { id: "b" }];
  const focused = await t.req("POST", "/api/procs/box-1/artifacts", { body: { title: "Launch", files: { "canvas.json": b64(JSON.stringify({ launch, artboards, pages })), ...screens } } });
  await tab.go(`#/pages/${focused.id}`);
  const launched = (await t.frame(viewer, [f.id, linked.id]))!;
  await until(() => tab.js('ran.includes("Screen-3.dc.html")'));
  check((await launched.js("frames.length")) === 1 && (await runs()) === order[2], "an exported canvas that starts focused runs only the requested screen", await runs());
  await launched.js('document.getElementById("back").click()');
  check(await until(() => launched.js('!frames.length && document.querySelectorAll("#list button").length === 21'), 3000), "the list includes only screens on the selected page");
  await launched.js('document.querySelector("#pages button").click()');
  check(await until(() => launched.js('frames.length === 2 && document.getElementById("mode").hidden'), 3000), "a page with two screens keeps side-by-side previews");
  await launched.js('document.querySelector("#pages button:last-child").click()');
  check(await until(() => launched.js('!frames.length && !document.getElementById("list").hidden'), 3000), "switching pages releases the previous previews");
  await tab.cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  check(await until(() => launched.js('frames.length === 21 && document.getElementById("mode").hidden'), 5000), "a wide desktop still shows the full canvas");
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  check(await until(() => launched.js('!frames.length && document.querySelectorAll("#list button").length === 21'), 5000), "shrinking to a phone releases the desktop previews");
  check(!t.errors.length, "no error in the viewer", t.errors.join("\n"));
} catch (e) {
  check(false, "the canvas checks ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
