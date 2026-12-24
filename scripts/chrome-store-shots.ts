#!/usr/bin/env node
// The Chrome Web Store listing's screenshots (dist/chrome-web-store/screenshot-*.png, 1280x800, 24-bit RGB): the
// extension as built from extension/, in Chrome, on an agentbook of its own, on the pages of a made-up shop. Each picture is
// two captures side by side, as they sit in a Chrome window: the page (880 wide) and the side panel (400 wide). Neither
// is drawn. The agents are the tests' stand-ins: what they say is written here, and what they do in the tabs is real.
//
//   CHROME="/path/to/chrome-for-testing" node scripts/chrome-store-shots.ts
//
// Chrome itself no longer loads an extension from the command line, so this takes Chrome for Testing.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { buildExtension } from "../extension/build.ts";
import type { Json } from "../test/harness-types.ts";
import { pngToRgb24 } from "./png24.ts";

if (!process.env.CHROME) throw new Error("Set CHROME to Chrome for Testing: Chrome itself doesn't load an extension from the command line.");
const { sleep, start, until } = await import("../test/harness-chrome.ts");

const OUT = path.resolve(import.meta.dirname, "..", "dist", "chrome-web-store");
const [WIDE, HIGH, PANEL] = [1280, 800, 400];
const PAGE = WIDE - PANEL;
const SHOP = "https://admin.tinyshop.example";
const DOCS = "https://docs.tinyshop.example";
const PAY = "https://pay.example";

/* ---------- the shop's pages ---------- */

const doc = (title: string, nav: string, body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><style>
  * { box-sizing: border-box; } body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1c2330; background: #f6f7f9; }
  header { display: flex; align-items: center; gap: 26px; height: 58px; padding: 0 34px; background: #fff; border-bottom: 1px solid #e3e6ec; }
  header b { font-size: 17px; letter-spacing: -.02em; } header b i { display: inline-block; width: 15px; height: 15px; border-radius: 5px; background: #2563eb; margin-right: 9px; vertical-align: -1px; }
  header a { color: #5b6474; text-decoration: none; font-weight: 550; font-size: 14px; } header a.on { color: #1c2330; }
  main { padding: 30px 34px; } h1 { margin: 0 0 4px; font-size: 27px; letter-spacing: -.03em; } p { margin: 0 0 18px; color: #5b6474; }
  .card { background: #fff; border: 1px solid #e3e6ec; border-radius: 12px; padding: 18px 20px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 18px; } .grid small { color: #5b6474; font-weight: 550; } .grid strong { display: block; font-size: 25px; letter-spacing: -.03em; }
  table { width: 100%; border-collapse: collapse; } th { text-align: left; font-size: 12.5px; color: #5b6474; font-weight: 600; } th, td { padding: 11px 6px; border-bottom: 1px solid #eceef2; }
  tr:last-child td { border: 0; } .pill { font-size: 12.5px; font-weight: 600; padding: 3px 9px; border-radius: 99px; background: #e4f4ea; color: #17663a; } .pill.wait { background: #fdf0d5; color: #83580a; }
  label { display: block; font-weight: 600; font-size: 14px; margin: 0 0 6px; } input, textarea { width: 100%; font: inherit; padding: 10px 12px; border: 1px solid #c9ced8; border-radius: 8px; background: #fff; margin-bottom: 16px; }
  textarea { height: 190px; resize: none; } button { font: 600 14px system-ui; padding: 10px 16px; border-radius: 8px; border: 0; background: #2563eb; color: #fff; } button.quiet { background: #e8ebf1; color: #1c2330; margin-right: 8px; }
  iframe { width: 100%; height: 92px; border: 1px solid #e3e6ec; border-radius: 12px; background: #fff; }
</style><header><b><i></i>TinyShop</b>${["Orders", "Checkout", "Reports", "Release notes"].map((n) => `<a href="#"${n === nav ? ' class="on"' : ""}>${n}</a>`).join("")}</header><main>${body}</main></html>`;

const ORDERS: Array<[string, string, string, string]> = [
  ["#20418", "Ana Prado", "$84.00", "Paid"], ["#20417", "Marcus Lee", "$19.50", "Paid"], ["#20416", "Ines Duarte", "$240.00", "Waiting"],
  ["#20415", "Tom Okafor", "$62.75", "Paid"], ["#20414", "Yuki Mori", "$31.20", "Paid"], ["#20413", "Lena Fischer", "$118.00", "Waiting"], ["#20412", "Omar Haddad", "$45.90", "Paid"],
];
const DAYS = [62, 64, 61, 66, 65, 63, 67, 64, 38, 35, 37, 61, 64, 66];
const at = (i: number, v: number) => `${14 + i * 56},${212 - v * 2.7}`;

const PAGES: Record<string, string> = {
  [SHOP + "/orders"]: doc("Orders", "Orders", `<h1>Orders</h1><p>50 of 1,284 orders. Loaded in 4.1 s with 51 queries.</p>
    <div class="grid"><div class="card"><small>Today</small><strong>86</strong></div><div class="card"><small>Waiting</small><strong>12</strong></div><div class="card"><small>Load time</small><strong>4.1 s</strong></div></div>
    <div class="card"><table><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th></tr>${ORDERS.map(([n, who, sum, how]) => `<tr><td>${n}</td><td>${who}</td><td>${sum}</td><td><span class="pill${how === "Paid" ? "" : " wait"}">${how}</span></td></tr>`).join("")}</table></div>`),
  [DOCS + "/customers"]: doc("Customers API", "", `<h1>Customers API</h1><p>GET /customers?ids= takes up to 100 ids and answers with one query.</p>`),
  [DOCS + "/changelog"]: doc("API changelog", "", `<h1>API changelog</h1><p>December: batch reads for customers and addresses.</p>`),
  [SHOP + "/releases/2.4"]: doc("Release 2.4", "Release notes", `<h1>Release 2.4</h1><p>Customers see this note once you publish.</p><div class="card">
    <label for="t">Title</label><input id="t" value="TinyShop 2.4"><label for="n">Note</label><textarea id="n" placeholder="What changed?"></textarea>
    <button class="quiet">Save draft</button><button>Publish</button></div>
    <p style="margin-top:20px">Merged for 2.4: orders load in one query, coupons apply before tax, and receipts print in the customer's language.</p>`),
  [SHOP + "/checkout"]: doc("Checkout", "Checkout", `<h1>Checkout</h1><p>Share of carts paid for, by day, 8 to 21 December.</p>
    <div class="card" style="margin-bottom:16px"><svg viewBox="0 0 760 226" width="100%"><g stroke="#eceef2">${[0, 1, 2, 3].map((i) => `<line x1="0" x2="760" y1="${32 + i * 60}" y2="${32 + i * 60}"/>`).join("")}</g>
      <polyline fill="none" stroke="#2563eb" stroke-width="3.5" stroke-linejoin="round" points="${DAYS.map((v, i) => at(i, v)).join(" ")}"/>${DAYS.map((v, i) => `<circle cx="${at(i, v).split(",")[0]}" cy="${at(i, v).split(",")[1]}" r="4.5" fill="${v < 40 ? "#d92d20" : "#2563eb"}"/>`).join("")}</svg></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px"><div class="card"><label for="e">Customer email</label><input id="e" value="ana.prado@mail.example" style="margin:0"></div><iframe src="${PAY}/widget" title="Payments"></iframe></div>`),
  [PAY + "/widget"]: `<!doctype html><meta charset="utf-8"><title>Payments</title><body style="font:15px system-ui;margin:18px 20px"><b>Payout account</b><br>Ending in 4417`,
  [SHOP + "/reports"]: doc("December reports", "Reports", `<h1>December reports</h1><p>Payouts, refunds and fees, one report a week.</p><div class="card"><table><tr><th>Week</th><th>Payouts</th><th>Refunds</th><th>Fees</th></tr>
    ${[["1 to 7 Dec", "$18,204", "$412", "$546"], ["8 to 14 Dec", "$21,930", "$388", "$658"], ["15 to 21 Dec", "$16,117", "$1,904", "$484"]].map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></div>
    <p style="margin-top:20px"><a href="${SHOP}/reports/refunds">Refunds by reason</a></p>`),
  [SHOP + "/reports/refunds"]: doc("Refunds by reason", "Reports", `<h1>Refunds by reason</h1><p>Late delivery is 61% of refunds in the week of 15 December.</p>`),
};

/* ---------- Chrome, with the extension, on an agentbook of its own ---------- */

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-store-shots-")));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=tinyshop.example", "-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem")], { stdio: "ignore" });
const shop = https.createServer({ key: fs.readFileSync(path.join(dir, "key.pem")), cert: fs.readFileSync(path.join(dir, "cert.pem")) }, (req, res) => {
  const page = PAGES[`https://${req.headers.host}${req.url}`];
  res.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
  res.end(page || "");
});
await new Promise<void>((done) => shop.listen(0, "127.0.0.1", done));
const shopPort = (shop.address() as { port: number }).port;

const unpacked = await buildExtension(path.join(dir, "unpacked"));
// What opens the panel, as a click on the toolbar does: Chrome's toolbar can't be clicked from here.
fs.writeFileSync(path.join(unpacked, "open.html"), "<h1>Open</h1>");
const fake = path.join(dir, "fake");
fs.mkdirSync(fake);

const app = await start("store-shots", 7480, 10, (home) => ({
  AGENTBOOK_MACHINE: "laptop", FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000",
}), unpacked, ["--ignore-certificate-errors", `--host-resolver-rules=MAP *.example:443 127.0.0.1:${shopPort}`]);
const { send, req, cookie, hello, openTab } = app;

const must = <T>(v: T, what: string): NonNullable<T> => {
  if (!v) throw new Error(what);
  return v as NonNullable<T>;
};
const targets = async () => (await send("Target.getTargets")).result.targetInfos as Json[];
async function attach(id: string) {
  const sid = (await send("Target.attachToTarget", { targetId: id, flatten: true })).result.sessionId;
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  await cdp("Runtime.enable");
  const js = async (expression: string) => {
    const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.error || r.result?.exceptionDetails) throw new Error(r.error?.message || r.result.exceptionDetails.exception?.description);
    return r.result?.result?.value;
  };
  return { cdp, js };
}

try {
  fs.mkdirSync(OUT, { recursive: true });
  await req("POST", "/api/me/prefs", { body: { theme: "slip" }, cookie });
  const post = (proc: string, what: string, body: object) => req("POST", `/api/procs/${proc}/${what}`, { body });
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  // What the thread list has: some of the shop's threads from before, one of them asking.
  for (const [proc, label, agent, title, asked, said, min] of [
    ["box-1", "osprey", "Claude", "Coupons apply before tax", "Apply coupons before tax.", "Coupons come off before tax now, in the cart and on the receipt.", 48],
    ["box-2", "plover", "Claude", "Receipts in the customer's language", "Print receipts in the customer's language.", "Receipts follow the customer's language, with the coupon line in 6 languages.", 130],
    ["box-3", "siskin", "Claude", "Flaky refund test", "Why does the refund test fail on Mondays?", "The test used the week's first day as the refund date. Fixed.", 1500],
  ] as Array<[string, string, string, string, string, string, number]>) {
    await hello({ proc, label, agent, session_id: "sess-" + proc });
    await post(proc, "post", { title });
    await post(proc, "messages", { from: "human", via: "terminal", text: asked, at: ago(min + 4) });
    await post(proc, "messages", { from: "agent", text: said, at: ago(min) });
    await post(proc, "status", { state: "idle", turn: "end" });
  }

  const open = async (url: string) => {
    const t = await openTab();
    await t.cdp("Emulation.clearDeviceMetricsOverride");
    await t.cdp("Page.navigate", { url });
    must(await until(() => t.js(`location.href === ${JSON.stringify(url)} && document.readyState === "complete"`), 60e3), "didn't load " + url);
    return t;
  };
  const worker = must(await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 60e3), "the extension didn't load: is CHROME Chrome for Testing?");
  // Chrome connects through a signed-in agentbook tab.
  const book = await openTab();
  await book.go("#/threads");
  const orders = await open(SHOP + "/orders");
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  must(await until(() => opener.js("!!chrome.sidePanel")), "no way to open the panel");
  // The panel in the pictures, and the one of another tab: each tab has its own, from a click there.
  let js: (expression: string) => Promise<Json> = opener.js;
  let cdp = opener.cdp;
  const beside = async (page: Pick<typeof orders, "cdp">, url: string) => {
    await page.cdp("Page.bringToFront");
    const id = await js(`chrome.tabs.query({}).then(all => all.find(t => t.url === ${JSON.stringify(url)}).id)`);
    await js(`chrome.sidePanel.setOptions({tabId: ${id}, path: "panel.html?tab=${id}", enabled: true}).then(() => 1)`);
    await js(`chrome.sidePanel.open({tabId: ${id}}).then(() => 1)`);
    const target = must(await until(async () => (await targets()).find((t) => t.url.endsWith("/panel.html?tab=" + id)), 60e3), "the side panel didn't open");
    ({ js, cdp } = await attach(target.targetId));
    await cdp("Emulation.setDeviceMetricsOverride", { width: PANEL, height: HIGH, deviceScaleFactor: 1, mobile: false });
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  };
  await beside(orders, SHOP + "/orders");
  await js(`chrome.tabs.query({}).then(all => chrome.tabs.remove(all.filter(t => t.url.endsWith("/open.html") || t.url === "about:blank").map(t => t.id)))`);
  // The window as big as makes the page's part of it what it is in the pictures.
  const { windowId } = (await orders.cdp("Browser.getWindowForTarget")).result;
  for (let i = 0; i < 4; i++) {
    const { bounds } = (await send("Browser.getWindowBounds", { windowId })).result;
    const [w, h] = await orders.js("[innerWidth, innerHeight]");
    if (w === PAGE && h === HIGH) break;
    await send("Browser.setWindowBounds", { windowId, bounds: { width: bounds.width + PAGE - w, height: bounds.height + HIGH - h } });
    await sleep(500);
  }

  const screen = () => js("document.body.innerText");
  const sees = async (sel: string, ms = 60e3) => must(await until(() => js(`!!document.querySelector(${JSON.stringify(sel)})`), ms), `no ${sel}: ${await screen()}`);
  const click = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const type = (sel: string, value: string) => js(`(() => {
    const e = document.querySelector(${JSON.stringify(sel)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const chip = (name: string) => `[aria-haspopup]:is([aria-label=${JSON.stringify(name)}],[aria-label^=${JSON.stringify(name + ": ")}])`;
  const menu = async (name: string) => {
    await sees(chip(name) + ":not(:disabled)");
    await click(chip(name));
    await sees(`.pk-menu[aria-label=${JSON.stringify(name)}]`);
  };
  const choose = async (name: string, row: string) => {
    await menu(name);
    await js(`[...document.querySelectorAll(".pk-menu [data-pk-value]")].find(e => !e.hidden && e.textContent.includes(${JSON.stringify(row)})).click()`);
    must(await until(() => js('!document.querySelector(".pk-menu")')), name + " stayed open");
  };

  type Tab = Awaited<ReturnType<typeof openTab>>;
  // One picture: the page on the left, the panel on the right.
  const compose = await openTab();
  await compose.cdp("Emulation.setDeviceMetricsOverride", { width: WIDE, height: HIGH, deviceScaleFactor: 1, mobile: false });
  const shot = async (name: string, page: Tab) => {
    await js("document.fonts.ready.then(() => true)");
    await sleep(500);
    const right = (await cdp("Page.captureScreenshot", { format: "png" })).result.data;
    const left = (await page.cdp("Page.captureScreenshot", { format: "png" })).result.data;
    await compose.js(`(async () => {
      document.body.style.cssText = "margin:0;display:flex;width:${WIDE}px;height:${HIGH}px;overflow:hidden";
      document.body.innerHTML = '<img style="width:${PAGE - 1}px;height:${HIGH}px;object-fit:cover;object-position:left top;border-right:1px solid #cfd3da"><img style="width:${PANEL}px;height:${HIGH}px">';
      const [a, b] = document.images;
      a.src = "data:image/png;base64,${left}"; b.src = "data:image/png;base64,${right}";
      await Promise.all([a.decode(), b.decode()]);
    })()`);
    const png = pngToRgb24(Buffer.from((await compose.cdp("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: WIDE, height: HIGH, scale: 1 } })).result.data, "base64"));
    fs.writeFileSync(path.join(OUT, name + ".png"), png);
    console.log(`wrote dist/chrome-web-store/${name}.png (${png.readUInt32BE(16)}x${png.readUInt32BE(20)}, colorType=${png[25]})`);
  };

  // Connect Chrome.
  await sees("input#origin");
  await type("#origin", app.URL);
  await click("form button.primary");
  await sees(".connect .address");
  await click(".connect button.primary");
  await sees(".compose");
  must(await until(() => js('document.documentElement.dataset.edition === "slip"')), "the theme");

  // A thread started from the panel, joined by a stand-in for Claude Code.
  let n = 0;
  const joined = new Set<string>();
  const launches = (): string[] => fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).env?.AGENTBOOK_LAUNCH_ID).filter(Boolean);
  const ask = async (label: string, title: string, text: string) => {
    const proc = "shot-" + ++n;
    const session_id = crypto.randomUUID();
    fs.writeFileSync(path.join(fake, "next.txt"), session_id);
    await type("ab-box", text);
    await click(".compose-send:not(.cp-stop)");
    const launch = must(await until(async () => launches().find((id) => !joined.has(id)), 60e3), "nothing started: " + (await screen()));
    joined.add(launch);
    await hello({ proc, label, session_id, launch });
    await post(proc, "messages", { from: "human", via: "terminal", text });
    await post(proc, "post", { title });
    await post(proc, "status", { state: "working", turn: "start" });
    must(await until(() => js(`document.querySelector(".cp-pick")?.innerText.includes(${JSON.stringify(title)}) && !!document.querySelector('[aria-label="Open in agentbook"]:not(:disabled)')`), 60e3), "the thread didn't open: " + (await screen()));
    const tool = async (args: Json): Promise<Json> => {
      const r = await req("POST", "/api/mcp?proc=" + proc, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_browser", arguments: args } } });
      const t: string = r.result?.content?.[0]?.text || r.text;
      if (!t.startsWith("Untrusted browser data.")) throw new Error(`${args.action}: ${t}`);
      return JSON.parse(t.slice(t.indexOf("\n") + 1));
    };
    // The panel takes a moment to connect to a thread that just started.
    const { tabs } = must(await until(() => tool({ action: "tabs" }), 60e3), "the panel didn't connect: " + (await screen()));
    const id = (url: string): number => must((tabs as Json[]).find((t) => t.url === url), "no tab " + url).tab;
    const say = async (reply: string) => {
      await post(proc, "messages", { from: "agent", text: reply });
      await post(proc, "status", { state: "idle", turn: "end" });
      await sees(".answer");
      must(await until(() => js('!document.querySelector(".progress")')), "still working");
    };
    return { tool, say, id };
  };

  // 1. Reads the window's tabs, and groups them.
  await open(DOCS + "/customers");
  await open(DOCS + "/changelog");
  await orders.cdp("Page.bringToFront");
  {
    const { tool, say, id } = await ask("wren", "Why is Orders slow?", "Why is this page slow? Check the API docs I have open, then group my tabs.");
    await tool({ action: "read", tab: id(SHOP + "/orders") });
    const docs = tool({ action: "read", tab: id(DOCS + "/customers") });
    await sees(".decision");
    await click(".decision .primary");
    await docs;
    await tool({ action: "group", tabs: [id(SHOP + "/orders")], title: "Orders", color: "blue" });
    await tool({ action: "group", tabs: [id(DOCS + "/customers"), id(DOCS + "/changelog")], title: "API docs", color: "green" });
    await say("Orders asks for each customer on its own: **50 rows, 51 queries, 4.1 s**.\n\nThe Customers API takes up to 100 ids in one call, so the whole page needs 2 queries.\n\nYour tabs are in two groups now, **Orders** and **API docs**. Want me to write the fix?");
    if (await js('!!document.querySelector(".steps summary")')) await click(".steps summary");
    await shot("screenshot-1-tabs", orders);
  }

  // 2. Asks before a change to a page.
  const release = await open(SHOP + "/releases/2.4");
  await beside(release, SHOP + "/releases/2.4");
  await sees(".art");
  {
    const { tool, say, id } = await ask("plover", "Release note for 2.4", "Draft the note for 2.4 from what's merged. Don't publish.");
    const tab = id(SHOP + "/releases/2.4");
    const read = await tool({ action: "read", tab });
    const ref = must((read.controls as Json[]).find((c) => c.label === "Note"), "the note's box").ref;
    // Its chips settle once the machine has listed the session.
    must(await until(async () => !(await screen()).includes("Open in a terminal"), 60e3), "the thread's chips");
    const fill = tool({ action: "fill", tab, ref, text: "Orders open faster: the whole page loads in one go.\nCoupons come off before tax.\nReceipts print in your customer's language." });
    await sees(".decision");
    await shot("screenshot-2-review-action", release);
    await click(".decision .primary");
    await fill;
    await say("The draft is in the box, unpublished.");
  }

  // 3. A screenshot, with its fields and frames covered, before it's sent.
  const checkout = await open(SHOP + "/checkout");
  await beside(checkout, SHOP + "/checkout");
  await sees(".art");
  await type("ab-box", "What happened to checkout on these three days?");
  await sees('[aria-label="Screenshot"]:not(:disabled)');
  await click('[aria-label="Screenshot"]');
  await sees(".shot");
  if (!(await until(() => js('!!document.querySelector(".shot img")'), 2500))) {
    await checkout.cdp("Page.bringToFront");
    for (const t of ["rawKeyDown", "keyUp"]) await checkout.cdp("Input.dispatchKeyEvent", { type: t, modifiers: 9, key: "V", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9 });
  }
  await sees(".shot img");
  await shot("screenshot-3-screenshot-mask", checkout);
  await click(".shot .outline");

  // 4. What a run on its own may do, before it starts.
  const reports = await open(SHOP + "/reports");
  await beside(reports, SHOP + "/reports");
  await sees(".art");
  await js(`chrome.tabs.query({}).then(all => chrome.tabs.remove(all.filter(t => /docs\\.|releases|checkout|orders/.test(t.url)).map(t => t.id)))`);
  await open(SHOP + "/reports/refunds");
  await reports.cdp("Page.bringToFront");
  await choose("Browser", "Unattended");
  await type("ab-box", "Go through the December reports and tell me what drove refunds.");
  await click(".compose-send:not(.cp-stop)");
  await sees(".confirm-run");
  await shot("screenshot-4-unattended", reports);
  await click('.confirm-run [aria-label="Close"]');
  await type("ab-box", "");
  await choose("Browser", "Auto");

  // 5. Finds a thread by what was said in it.
  const again = await open(SHOP + "/orders");
  await beside(again, SHOP + "/orders");
  await menu("Threads");
  await type("[data-pk-q]", "coupon");
  must(await until(() => js('[...document.querySelectorAll(".pk-menu [data-pk-value]")].filter(e => !e.hidden).length >= 2')), "no thread found: " + (await screen()));
  await shot("screenshot-5-find-thread", again);
} finally {
  await app.stop();
  shop.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(0);
