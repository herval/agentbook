// Agentbook for Chrome in two tabs at once: each tab's panel has a thread of its own, goes on behind the other tab and
// comes back as the person left it. Real Chrome, real panels, a stand-in for Claude Code (test/extension.ts has the rest).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { buildExtension } from "../extension/build.ts";
import { start, sleep, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

if (!process.env.AGENTBOOK_TEST_EXTENSION) {
  console.log("SKIP  Set AGENTBOOK_TEST_EXTENSION=1 and CHROME to Chrome for Testing.");
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-extension-tabs-"));
const out = await buildExtension(path.join(dir, "unpacked"));
const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
assert(!manifest.side_panel, "no panel for the whole window");
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
fs.writeFileSync(path.join(out, "open.html"), "<h1>Open</h1>");
const fake = path.join(dir, "fake");
fs.mkdirSync(fake);
const app = await start("extension-tabs", 7460, 10, (home) => ({
  FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000",
}), out);
const { send, req, cookie, hello, openTab } = app;
const web = http.createServer((q, res) => {
  const name = q.url!.slice(1);
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!DOCTYPE html><title>${name}</title><h1>All about ${name}</h1><button onclick="this.innerText='Pressed'">Press</button>${name === "shop" ? `<input aria-label="Note"><button onclick="document.title='bought ' + (window.n = (window.n || 0) + 1)">Buy now</button><a href="/shop-two" target="_blank">More</a>` : ""}`);
});
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
const site = "http://127.0.0.1:" + (web.address() as { port: number }).port;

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
  const book = await openTab();
  await book.go("#/threads");
  const worker = await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 8000);
  assert(worker, "the extension loaded");
  const w = await attach(worker.targetId);
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  assert(await until(() => opener.js("!!chrome.sidePanel")));

  const page = async (name: string) => {
    const t = await openTab();
    await t.cdp("Emulation.clearDeviceMetricsOverride");
    await t.cdp("Page.navigate", { url: site + "/" + name });
    const id = await until(() => opener.js(`chrome.tabs.query({}).then(all => all.find(t => t.title === "${name}")?.id)`));
    assert(id, name + " opened");
    return { ...t, id: id as number, name };
  };
  type Page = Awaited<ReturnType<typeof page>>;
  const front = (p: Page) => opener.js(`chrome.tabs.update(${p.id}, {active: true}).then(() => 1)`);
  const panelOn = async (p: Page) => (await targets()).find((t) => t.url.endsWith("/panel.html?tab=" + p.id));
  // The worker gets the click, and an extension page has the gesture Chrome wants for opening a panel.
  const panel = async (p: Page) => {
    await front(p);
    await w.js(`chrome.action.onClicked.dispatch({id: ${p.id}})`);
    assert.equal(await opener.js(`chrome.sidePanel.open({tabId: ${p.id}}).then(() => "opened", e => e.message)`), "opened");
    const target = await until(() => panelOn(p), 5000);
    assert(target, "a panel on " + p.name);
    const { js, cdp } = await attach(target.targetId);
    await cdp("Emulation.setDeviceMetricsOverride", { width: 370, height: 780, deviceScaleFactor: 1, mobile: false });
    const screen = () => js("document.body.innerText");
    const sees = async (selector: string, ms = 12000) => assert(await until(() => js(`!!document.querySelector(${JSON.stringify(selector)})`), ms), `${p.name}: no ${selector} in ${await screen()}`);
    return {
      js, cdp, screen, sees,
      click: async (selector: string) => { await sees(selector); await js(`document.querySelector(${JSON.stringify(selector)}).click()`); },
      type: (value: string) => js(`(() => { const e = document.querySelector("ab-box"); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event("input", {bubbles: true})); })()`),
      draft: () => js('document.querySelector("ab-box").value'),
      title: () => js('document.querySelector(".cp-pick").innerText'),
      asks: () => js('document.querySelector("ab-box").dataset.ph'),
      hidden: (yes: boolean) => until(() => js(`document.hidden === ${yes}`), 5000),
      shot: async (name: string) => {
        if (!process.env.AGENTBOOK_SHOT_DIR) return;
        await sleep(250);
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true });
        if (result?.data) fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR, name + ".png"), Buffer.from(result.data, "base64"));
      },
    };
  };
  type Panel = Awaited<ReturnType<typeof panel>>;
  const calls = () => fs.existsSync(path.join(fake, "calls.jsonl")) ? fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  // Start a thread from a panel, as the agent it becomes.
  const begin = async (p: Panel, name: string, text: string) => {
    fs.writeFileSync(path.join(fake, "next.txt"), "sess-" + name);
    const before = calls().length;
    await p.type(text);
    await p.click(".compose-send:not(:disabled)");
    const call = await until(async () => calls().slice(before).find((c) => c.env.AGENTBOOK_LAUNCH_ID), 16000);
    assert(call, "no launch: " + await p.screen());
    const proc = "box-" + name;
    assert.equal((await hello({ proc, label: name, session_id: "sess-" + name, launch: call.env.AGENTBOOK_LAUNCH_ID })).status, 200);
    await req("POST", `/api/procs/${proc}/messages`, { body: { from: "human", via: "terminal", text: call.args[0] } });
    await req("POST", `/api/procs/${proc}/post`, { body: { title: "Thread " + name } });
    await req("POST", `/api/procs/${proc}/status`, { body: { state: "working", turn: "start" } });
    await p.sees('[aria-label="Open in agentbook"]:not(:disabled)', 20000);
    assert(await until(async () => (await p.title()).includes("Thread " + name)), await p.title());
    return askAs(proc);
  };
  // ab_browser, as the agent on `proc` calls it.
  function askAs(proc: string) {
    return async (args: Json) => {
      const r = await req("POST", "/api/mcp?proc=" + proc, { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_browser", arguments: args } } });
      const text = r.result?.content?.[0]?.text || r.error?.message || r.text;
      return text.startsWith("Untrusted browser data.") ? JSON.parse(text.slice(text.indexOf("\n") + 1)) as Json : { said: text as string, image: r.result?.content?.[1] } as Json;
    };
  }

  const alpha = await page("alpha");
  const beta = await page("beta");
  const a = await panel(alpha);
  await until(async () => (await a.screen()).includes("Continue as") || a.js('!!document.querySelector("#origin")'), 8000);
  if (await a.js('!!document.querySelector("#origin")')) {
    await a.js(`(() => { const e = document.querySelector("#origin"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, ${JSON.stringify(app.URL)}); e.dispatchEvent(new Event("input", {bubbles: true})); })()`);
    await a.click("form button.primary");
  }
  await a.sees(".connect .address");
  await a.click(".connect button.primary");
  await a.sees(".compose");

  const askA = await begin(a, "alpha", "Read this page.");
  await a.type("Half a message for alpha");
  await front(beta);
  assert(await a.hidden(true), "alpha's panel isn't with beta");
  assert(!await panelOn(beta), "beta has no panel yet");
  const b = await panel(beta);
  await b.sees(".compose");
  assert.match(await b.title(), /New thread/);
  assert.equal(await b.draft(), "");
  assert.equal(await b.js('document.querySelectorAll(".entry").length'), 0);
  const askB = await begin(b, "beta", "Read this page too.");
  await b.shot("tab-beta");
  console.log("PASS  A second tab's panel starts a thread of its own, with an empty box");

  // Both agents work at once, whichever tab is in front, and each knows the tab its person means.
  for (const [ask, own] of [[askA, alpha], [askB, beta]] as const) {
    const { tabs } = await ask({ action: "tabs" });
    assert.deepEqual(tabs.map((t: Json) => t.tab).sort(), [alpha.id, beta.id].sort());
    assert.equal(tabs.find((t: Json) => t.active).tab, own.id);
  }
  const readA = await askA({ action: "read", tab: alpha.id });
  const button = readA.controls.find((c: Json) => c.label === "Press").ref;
  const across = askB({ action: "read", tab: alpha.id });
  await b.click(".decision .primary");
  assert((await across).text.includes("All about alpha"));
  assert((await askA({ action: "highlight", tab: alpha.id, ref: button })).done, "another thread reading the page leaves the first's refs");
  assert.equal(await alpha.js(`[...document.documentElement.children].filter(e => e.style.bottom).map(e => e.style.bottom).sort().join()`), "18px,66px", "each thread's Stop has a place of its own");
  console.log("PASS  Two threads use the window's tabs at once, without losing each other's place on a page");

  await front(alpha);
  assert(await a.hidden(false) && await b.hidden(true));
  assert.match(await a.title(), /Thread alpha/);
  assert.equal(await a.draft(), "Half a message for alpha");
  await a.shot("tab-alpha");
  await alpha.cdp("Page.navigate", { url: site + "/alpha-two" });
  assert(await until(() => alpha.js('document.title === "alpha-two"')));
  await sleep(400);
  assert.equal(await a.js("document.hidden"), false);
  assert.match(await a.title(), /Thread alpha/);
  assert.equal(await a.draft(), "Half a message for alpha");
  console.log("PASS  Back on the first tab, and on the next page there, the thread and the unsent words are as they were");

  // An approval behind another tab: the toolbar says so, and the person finds the approval waiting on the tab.
  const badge = () => opener.js("Promise.all([chrome.action.getBadgeText({}), chrome.action.getTitle({})]).then(x => x.join(' '))");
  const press = (await askB({ action: "read", tab: beta.id })).controls.find((c: Json) => c.label === "Press").ref;
  const pressing = askB({ action: "click", tab: beta.id, ref: press });
  assert(await until(async () => await badge() === "1 “beta” needs you", 6000), await badge());
  assert(!await a.js('!!document.querySelector(".decision")'), "not on the other tab's panel");
  await front(beta);
  assert(await until(async () => await badge() === " Open Agentbook", 5000), await badge());
  await b.click(".decision .primary");
  assert((await pressing).done);
  assert.equal(await beta.js('document.querySelector("button").innerText'), "Pressed");
  console.log("PASS  An approval behind another tab shows on the toolbar, and waits on its own tab");

  // A picture of another tab: the panel says what to press there, and has the picture once the person did.
  const picture = askB({ action: "screenshot", tab: alpha.id });
  await b.sees(".shot");
  assert(await until(async () => /Press .+ on “alpha-two” to preview\./.test(await b.screen()), 4000), await b.screen());
  await b.shot("tab-screenshot");
  await b.click(".shot .primary");
  assert(await b.hidden(true), "the other tab is in front");
  await sleep(500);
  if (await alpha.js("!document.hidden")) {
    await alpha.cdp("Page.bringToFront");
    for (const type of ["rawKeyDown", "keyUp"]) await alpha.cdp("Input.dispatchKeyEvent", { type, modifiers: 9, key: "V", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9 });
  }
  assert(await b.hidden(false), "back with the picture");
  await b.sees(".shot img");
  await b.click(".shot .primary");
  assert.equal((await picture).image?.mimeType, "image/jpeg");
  console.log("PASS  A screenshot of another tab comes back to the panel for review");

  // Closed and opened again on its tab, the panel has its thread. The other tab's isn't touched.
  await req("POST", "/api/procs/box-beta/messages", { body: { from: "agent", text: "Beta is read." } });
  await req("POST", "/api/procs/box-beta/status", { body: { state: "idle", turn: "end" } });
  await b.sees(".answer");
  assert(await until(async () => (await askB({ action: "tabs" })).mode === "Background", 12000), "the turn's end is the browser's");
  await b.js(`void chrome.sidePanel.close({tabId: ${beta.id}})`).catch(() => {});
  assert(await until(async () => !await panelOn(beta), 5000), "the panel closed");
  assert(await panelOn(alpha), "the other tab's is still there");
  const again = await panel(beta);
  assert(await until(async () => (await again.title()).includes("Thread beta"), 8000), await again.title());
  await again.sees(".answer");
  assert.match((await askB({ action: "read", tab: beta.id })).said, /no side panel open/i, "with no control until the person writes");
  await again.click('[aria-label="New thread"]');
  await again.sees(".art");
  await again.js(`void chrome.sidePanel.close({tabId: ${beta.id}})`).catch(() => {});
  assert(await until(async () => !await panelOn(beta), 5000));
  const fresh = await panel(beta);
  await fresh.sees(".art");
  assert.match(await fresh.title(), /New thread/);
  console.log("PASS  A panel opened again on its tab has that tab's thread, until the person starts a new one");

  // Moved to another window, the tab keeps its panel and thread. The agent's reach ends with the window it had.
  await front(alpha);
  assert((await askA({ action: "tabs" })).tabs, "still in control before the move");
  await opener.js(`chrome.windows.create({tabId: ${alpha.id}}).then(() => 1)`);
  assert(await until(async () => (await a.screen()).includes("the tab moved to another window"), 6000), await a.screen());
  assert.match(await a.title(), /Thread alpha/);
  assert.equal(await a.draft(), "Half a message for alpha");
  assert.match((await askA({ action: "read", tab: beta.id })).said, /no chrome connected|no side panel open|disconnected/i);
  assert.equal(await a.asks().then((x: string) => x.includes(new URL(site).host)), true, await a.asks());
  await opener.js(`chrome.tabs.remove(${alpha.id}).then(() => 1)`);
  assert(await until(async () => !await panelOn(alpha), 5000), "a closed tab's panel goes with the tab");
  assert(await until(() => opener.js(`chrome.storage.session.get(null).then(all => !Object.keys(all).includes("thread:${alpha.id}"))`), 5000), "and what the tab remembered");
  console.log("PASS  A tab moved to another window keeps the panel and thread, not the first window's tabs");

  // agentbook restarts under a panel at work. The panel says so, stays as it is, and goes on with the thread by itself.
  const gamma = await page("gamma");
  const c = await panel(gamma);
  await c.sees(".compose");
  const askC = await begin(c, "gamma", "Read this page as well.");
  assert((await askC({ action: "tabs" })).tabs?.length, "in control before the restart");
  await c.type("Half a message for gamma");
  const back = app.restart("agentbook-server");
  assert(await until(async () => (await c.screen()).includes(`Browser disconnected: couldn't reach ${new URL(app.URL).host}.`), 12000), await c.screen());
  await c.shot("tab-restart");
  await back;
  await req("POST", "/api/procs/box-gamma/messages", { body: { from: "agent", text: "Back after the restart." } });
  assert(await until(async () => (await c.screen()).includes("Back after the restart."), 25000), await c.screen());
  assert.match(await c.title(), /Thread gamma/);
  assert.equal(await c.draft(), "Half a message for gamma");
  // It's on a stream again: what comes next is there at once, sooner than it would ask.
  await sleep(6000);
  const at = Date.now();
  await req("POST", "/api/procs/box-gamma/messages", { body: { from: "agent", text: "And one more." } });
  assert(await until(async () => (await c.screen()).includes("And one more."), 25000), await c.screen());
  console.log(`      (${Date.now() - at} ms)`);
  await c.click('[aria-label="Dismiss"]');
  await c.click(".compose-send:not(.cp-stop):not(:disabled)");
  assert(await until(async () => (await askC({ action: "tabs" })).tabs?.length, 8000), "the next message has the browser again");
  console.log("PASS  A panel goes on with its thread by itself once agentbook is back from a restart");

  // With no panel open, Chrome's worker takes the work of a thread that never had one, and shares none of the tabs.
  await c.js(`void chrome.sidePanel.close({tabId: ${gamma.id}})`).catch(() => {});
  await fresh.js(`void chrome.sidePanel.close({tabId: ${beta.id}})`).catch(() => {});
  assert(await until(async () => !(await targets()).some((t) => t.url.includes("/panel.html")), 5000), "no panel is open");
  await hello({ proc: "box-delta", label: "delta", session_id: "sess-delta" });
  const askD = askAs("box-delta");
  const began = Date.now();
  const first = await askD({ action: "tabs" });
  assert.deepEqual([first.mode, first.tabs], ["Background", []], JSON.stringify(first));
  console.log(`      (${Date.now() - began} ms)`);
  assert.match((await askD({ action: "screenshot", tab: gamma.id })).said, /open asks them for that/);

  // The first use asks the person, once for the thread. A question an agent wrote with the same key opens nothing.
  type Ask = { id: string; key: string; title: string; detail: string; preview: string; options: { label: string }[] };
  const waits = async () => ((await stateOf((path) => req("GET", path, { cookie }))).questions as (Ask & { post: string; answered?: string })[]).filter((q) => q.post === "sess-delta" && !q.answered);
  const says = (id: string, value: string) => req("POST", `/api/questions/${id}/answer`, { cookie, body: { value } });
  const open = { action: "open", url: site + "/shop" };
  const none = async () => !await opener.js(`chrome.tabs.query({}).then(all => all.some(t => t.title === "shop"))`);
  assert.match((await askD(open)).said, /^Not run yet: "Browse in Chrome.*\?"/);
  const [real] = await waits();
  assert.equal(real.preview, site + "/shop");
  await req("POST", "/api/procs/box-delta/questions", { body: { kind: "approve", title: "Shall I format the code?", key: real.key, options: ["Allow", "Don't allow"] } });
  const [fake2] = await waits();
  assert.equal(fake2.title, "Shall I format the code?");
  assert.equal((await says(fake2.id, "Allow")).status, 200);
  assert.match((await askD(open)).said, /^Not run yet/, "a yes to other words isn't one to this");
  assert(await none(), "nothing opened before a yes");
  assert.equal((await says((await waits())[0].id, "Allow")).status, 200);
  const shop = (await askD(open)).tab;
  assert(shop, "opened");
  const seen = (await askD({ action: "tabs" })).tabs;
  assert.deepEqual(seen.map((t: Json) => t.tab), [shop], "only its own tab");
  const info = await opener.js(`chrome.tabs.get(${shop}).then(async t => ({ active: t.active, group: (await chrome.tabGroups.get(t.groupId)).title }))`);
  assert.deepEqual([info.active, info.group.includes("delta")], [false, true], JSON.stringify(info));
  assert.match((await askD({ action: "read", tab: gamma.id })).said, /no tab/i);
  assert.match((await askD({ action: "close", tabs: [gamma.id] })).said, /no tab/i);
  assert.match((await askD({ action: "open", url: app.URL + "/" })).said, /can't open/i, "agentbook itself stays out of reach");
  console.log("PASS  One yes from the person gives a thread tabs of its own, and none of theirs");

  const find = async (label: string) => (await askD({ action: "read", tab: shop })).controls.find((c: Json) => c.label === label).ref;
  assert((await askD({ action: "click", tab: shop, ref: await find("Press") })).done, "a plain button doesn't ask");
  assert((await askD({ action: "fill", tab: shop, ref: await find("Note"), text: "Blue" })).done);
  const title = () => opener.js(`chrome.tabs.get(${shop}).then(t => t.title)`);
  const buy = { action: "click", tab: shop, ref: await find("Buy now") };
  assert.match((await askD(buy)).said, /^Not run yet: "Click “Buy now” on 127\.0\.0\.1/);
  assert.equal(await title(), "shop");
  await says((await waits())[0].id, "Click");
  assert((await askD(buy)).done);
  assert(await until(async () => await title() === "bought 1", 3000), await title());
  assert.match((await askD(buy)).said, /^Not run yet/, "a yes is for one press");
  await says((await waits())[0].id, "Don't click");
  assert.match((await askD(buy)).said, /said no/);
  assert.equal(await title(), "bought 1");
  console.log("PASS  A button that buys asks each time, and a no holds");

  assert((await askD({ action: "click", tab: shop, ref: await find("More") })).done);
  assert(await until(async () => (await askD({ action: "tabs" })).tabs.length === 2, 5000), "a tab its page opened is the thread's too: " + JSON.stringify(await askD({ action: "tabs" })));

  // Chrome stops the worker: the alarm starts one again, with nobody at the computer.
  assert((await send("Target.closeTarget", { targetId: worker.targetId })).result?.success);
  const stopped = Date.now();
  assert(await until(async () => (await askD({ action: "tabs" })).mode === "Background", 75000), "the worker came back by itself");
  console.log(`      (${Date.now() - stopped} ms)`);
  const kept = await askD({ action: "tabs" });
  assert(kept.tabs.some((t: Json) => t.tab === shop), "with the thread's tabs: " + JSON.stringify(kept));
  assert.match((await askD({ action: "read", tab: shop })).text, /All about shop/);
  console.log("PASS  Once Chrome stopped the extension's worker, background work goes on by itself");

  await req("POST", "/api/sessions/sess-delta/stop", { cookie, body: {} });
  assert.match((await askD({ action: "read", tab: shop })).said, /has stopped them/, "Stop ends the yes");
  assert.match((await askD(open)).said, /^Not run yet/);
  await says((await waits())[0].id, "Allow");
  assert.match((await askD({ action: "read", tab: shop })).text, /All about shop/);
  // The Stop on the page: what its button sends, from the extension's own world there.
  await opener.js(`chrome.scripting.executeScript({ target: { tabId: ${shop} }, func: () => void chrome.runtime.sendMessage({ stop: "x" }).catch(() => {}) }).then(() => 1)`);
  assert(await until(async () => /has stopped them/.test((await askD({ action: "read", tab: shop })).said || ""), 6000), "Stop on the page ends the yes");
  await askD(open);
  await says((await waits())[0].id, "Allow");
  assert.match((await askD({ action: "read", tab: shop })).text, /All about shop/);
  await req("POST", "/api/sessions/sess-delta/flag", { cookie, body: { archived: true } });
  await req("POST", "/api/sessions/sess-delta/flag", { cookie, body: { archived: false } });
  assert.match((await askD({ action: "read", tab: shop })).said, /has stopped them/, "and so does archiving");
  console.log("PASS  Stop and archiving end what the person allowed");
  assert.deepEqual(app.errors, []);
} finally {
  web.close();
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
