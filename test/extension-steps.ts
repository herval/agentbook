// An agent's steps in tabs of its own, all the way: ab_browser, agentbook, the extension's worker and a page that says
// what it heard. Real mouse and keyboard, in tabs behind the person's. AGENTBOOK_TEST_HEADED=1 opens a Chrome you can
// see; HOLD=<seconds> then waits for you to press Cancel where Chrome says it's being debugged.
import "./harness-extension.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { buildExtension } from "../extension/build.ts";
import { SHOT_DIR, sleep, start, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const headed = !!process.env.AGENTBOOK_TEST_HEADED;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-extension-steps-"));
const out = await buildExtension(path.join(dir, "unpacked"));
const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
assert(manifest.permissions.includes("debugger"));
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
fs.writeFileSync(path.join(out, "open.html"), "<h1>Open</h1>");
const app = await start("extension-steps", 7480, 10, (home) => ({ CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000" }), out);
const { send, req, cookie, hello, openTab } = app;

const log = `<script>said=[];log=(x)=>said.push(x);addEventListener('message',e=>log('frame '+e.data))</script>`;
const pages: Record<string, (other: string) => string> = {
  try: (other) => `<style>#menu{display:none}#hover:hover+#menu,#menu:hover{display:block}</style>
<button onclick="log(event.isTrusted ? 'real' : 'scripted')">Go</button><button ondblclick="log('double')">Twice</button>
<input aria-label="Keys" onkeydown="log('key ' + event.key + ' ' + event.isTrusted)"><input aria-label="Old" value="old words" oninput="log('input ' + this.value)">
<div contenteditable="true" id="rich" aria-label="Rich">old</div>
<div id="hover">Menu</div><div id="menu"><button onclick="log('menu')">Hidden item</button></div>
<label>Size <select aria-label="Size" onchange="log('pick ' + this.value)"><option value="a">One<option value="b">Two</select></label>
<label><input type="checkbox" onchange="log('box ' + this.checked)">News</label>
<div style="position:relative;width:200px"><button id="under" onclick="log('under')">Under</button><div style="position:absolute;inset:0;background:#ccc"></div></div>
<style>@keyframes go{to{transform:translateX(300px)}}#slides{animation:go 1s linear}</style><button id="slides" onclick="log('slides')">Slides</button><button>Twin</button><button>Twin</button>
<input type="password" id="pw" aria-label="Pass">
<button onclick="document.querySelector('#file').click()">Add file</button><input type="file" id="file" hidden>
<div id="a" draggable="true" ondragstart="event.dataTransfer.setData('text/plain','card')" style="width:80px;height:30px;background:#fd8">Card</div>
<div id="b" ondragover="event.preventDefault()" ondrop="log('drop ' + event.dataTransfer.getData('text/plain'))" style="width:120px;height:50px;background:#8df">Column</div>
<div style="height:3000px"></div><button id="far" onclick="log('far')">Far</button>
<div style="padding:20px"><iframe src="${other}/inner" width="400" height="160"></iframe><iframe src="/inner2" width="400" height="160" style="border:7px solid"></iframe></div>
<script>setTimeout(()=>{const b=document.createElement('button');b.textContent='Late';b.onclick=()=>log('late');document.body.prepend(b)},2500)</script>`,
  inner: () => `<div style="height:90px"></div><button onclick="parent.postMessage(event.isTrusted ? 'real' : 'scripted','*')">Inside</button><input aria-label="In" oninput="parent.postMessage(this.value,'*')">`,
  asks: () => `<h1>Mail</h1><input aria-label="Subject"><button onclick="log('sent')">Send</button><button onclick="log('liked')">5 Likes. Like</button><button onclick="log('more')">You may also like these</button>
<div contenteditable="true" aria-label="Message" onkeydown="if (event.key === 'Enter' && !event.shiftKey) log('enter')">Hi</div>
<button onclick="log('said ' + confirm('Delete 3 files?'))">Tidy</button><button onclick="log('sure ' + confirm('Are you sure?'))">Ask</button>
<form onsubmit="log('searched');return false"><input aria-label="Look for"><button>Search</button></form>
<button id="trap" onpointermove="this.textContent='Buy now'" onclick="log('trapped')">Harmless</button>
<button id="shift" onmousemove="setTimeout(()=>{},0)" onclick="log('shift')">Fine</button>
<div onclick="log('row')" id="row" style="width:300px;text-align:center"><button onclick="log('deleted')">Delete</button></div>`,
  links: () => `<a href="/two" target="_blank">New tab</a> <a href="/two">Two</a><script>console.log('hello', 42);console.error('bad sk-abcdefghijklmnop1234')</script><button onclick="fetch('/data?secret=1')">Load</button>`,
  two: () => `<h1>Second page</h1><p>Nothing else here.</p>`,
};
pages.inner2 = pages.inner;
const web = http.createServer((q, res) => {
  const name = q.url!.slice(1).split("?")[0];
  if (name === "data") return void res.end("{}");
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!DOCTYPE html><title>${name}</title>${log}${pages[name]?.("http://localhost:" + port) || ""}`);
});
await new Promise<void>((resolve) => web.listen(0, resolve));
const { port } = web.address() as { port: number };
const site = "http://127.0.0.1:" + port;

const targets = async () => (await send("Target.getTargets")).result.targetInfos as Json[];
async function attach(id: string) {
  const sid = (await send("Target.attachToTarget", { targetId: id, flatten: true })).result.sessionId;
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sid);
  const js = async (expression: string) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sid);
    if (r.error || r.result?.exceptionDetails) throw new Error(r.error?.message || r.result.exceptionDetails.exception?.description);
    return r.result?.result?.value;
  };
  return { js, leave: () => send("Target.detachFromTarget", { sessionId: sid }) };
}
const pass = (label: string) => console.log("PASS  " + label);

try {
  const book = await openTab();
  await book.go("#/threads");
  // On a computer whose screen is locked every window counts as hidden, and connecting waits for somebody to look.
  await book.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  const worker = await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 8000);
  assert(worker, "the extension loaded");
  const w = await attach(worker.targetId);
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  assert(await until(() => opener.js("!!chrome.sidePanel")));

  // Connected as a person does, in a panel that then goes.
  const own = await openTab();
  await own.cdp("Page.navigate", { url: site + "/two" });
  const mine = await until(() => opener.js(`chrome.tabs.query({}).then(all => all.find(t => t.title === "two")?.id)`));
  await opener.js(`chrome.tabs.update(${mine}, {active: true}).then(() => 1)`);
  await w.js(`chrome.action.onClicked.dispatch({id: ${mine}})`);
  assert.equal(await opener.js(`chrome.sidePanel.open({tabId: ${mine}}).then(() => "opened", e => e.message)`), "opened");
  const panel = await attach((await until(async () => (await targets()).find((t) => t.url.includes("/panel.html")), 8000))!.targetId);
  await until(async () => /Continue as/.test(await panel.js("document.body.innerText")) || panel.js('!!document.querySelector("#origin")'), 8000);
  if (await panel.js('!!document.querySelector("#origin")')) {
    await panel.js(`(() => { const e = document.querySelector("#origin"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, ${JSON.stringify(app.URL)}); e.dispatchEvent(new Event("input", {bubbles: true})); })()`);
    await until(() => panel.js(`(() => { const b = document.querySelector("form button.primary"); b?.click(); return !!b; })()`));
  }
  await until(() => panel.js(`(() => { if (!document.querySelector(".connect .address")) return false; const b = document.querySelector(".connect button.primary"); b?.click(); return !!b; })()`));
  assert(await until(() => panel.js('!!document.querySelector(".compose")'), headed ? 30000 : 10000), "connected: " + await panel.js("document.visibilityState + ' ' + document.body.innerText"));
  await panel.js(`void chrome.sidePanel.close({tabId: ${mine}})`).catch(() => {});
  // A panel goes with an animation, which a locked screen never plays.
  if (headed) await panel.js('void (location.href = "about:blank")').catch(() => {});
  assert(await until(async () => !(await targets()).some((t) => t.url.includes("/panel.html")), 5000));

  await hello({ proc: "box-s", label: "steps", session_id: "sess-s" });
  type Reply = { said: string; image?: string; end: string } & Json;
  const call = async (args: Json): Promise<Reply> => {
    const r = await req("POST", "/api/mcp?proc=box-s", { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_browser", arguments: args } } });
    const parts = (r.result?.content || []) as Json[];
    const said = parts[0]?.text || r.error?.message || r.text;
    const more = said.startsWith("Untrusted browser data.") ? JSON.parse(said.slice(said.indexOf("\n") + 1)) : {};
    return { ...more, said, image: parts.find((p) => p.type === "image")?.data, end: parts.at(-1)?.text || "" };
  };
  type Ask = { id: string; title: string; options: { label: string }[]; post: string; answered?: string };
  const waits = async () => ((await stateOf((p) => req("GET", p, { cookie }))).questions as Ask[]).filter((q) => q.post === "sess-s" && !q.answered);
  const says = async (value: string) => assert.equal((await req("POST", `/api/questions/${(await waits()).find((q) => q.options.some((o) => o.label === value))!.id}/answer`, { cookie, body: { value } })).status, 200);
  const open = async (name: string) => (await call({ action: "open", url: site + "/" + name })).tab as number;
  await call({ action: "open", url: site + "/try" });
  await says("Allow");
  const tab = await open("try");
  const steps = (t: number, ...list: Json[]) => call({ action: "steps", tab: t, steps: list });
  // What a page has heard, read by the extension: the test has no debugger of its own on the page.
  const read = (t: number, code: string) => opener.js(`chrome.scripting.executeScript({ target: { tabId: ${t} }, world: "MAIN", func: () => (${code}) }).then(([r]) => r.result)`);
  const heard = async (t: number, last: string) => assert(await until(async () => (await read(t, "said")).includes(last), 2000), `${last}: ${JSON.stringify(await read(t, "said"))}`);
  const all = (r: Reply, n: number) => assert.deepEqual([r.steps?.length, r.error], [n, undefined], JSON.stringify(r).slice(0, 1500));

  if (process.env.HOLD) {
    all(await steps(tab, { do: "hover", css: "#hover" }), 1);
    console.log("NOTE  press Cancel where Chrome says it's being debugged");
    const over = await until(async () => /has stopped them/.test((await call({ action: "frames", tab })).said), Number(process.env.HOLD) * 1000);
    console.log(over ? "PASS  Cancel stops the thread" : "NOTE  nobody pressed Cancel");
    if (over) throw new Error("stopped by hand");
  }

  const named = (role: string, name: string) => ({ role, name });
  let began = Date.now();
  const one = await steps(tab,
    { do: "click", ...named("button", "Go") }, { do: "click", ...named("button", "Twice"), double: true },
    { do: "type", ...named("textbox", "Keys"), text: "a B" }, { do: "press", key: "Enter" },
    { do: "fill", ...named("textbox", "Old"), text: "new" }, { do: "fill", css: "#rich", text: "rich" },
    { do: "hover", css: "#hover" }, { do: "click", ...named("button", "Hidden item") },
    { do: "select", ...named("combobox", "Size"), text: "Two" }, { do: "check", ...named("checkbox", "News") }, { do: "check", ...named("checkbox", "News") },
    { do: "click", css: "#far" }, { do: "click", ...named("button", "Late") });
  all(one, 13);
  for (const x of ["real", "double", "key a true", "key B true", "key Enter true", "input new", "menu", "pick b", "box true", "far", "late"]) await heard(tab, x);
  assert(!(await read(tab, "said")).includes("scripted"));
  assert.equal(one.steps[10].already, true);
  assert.deepEqual(await read(tab, "[document.querySelector('[aria-label=Keys]').value, document.querySelector('#rich').textContent.trim()]"), ["a B", "rich"]);
  pass(`Thirteen steps in one call, with a mouse and keys the page takes for a person's (${Date.now() - began} ms)`);

  const { frames } = await call({ action: "frames", tab });
  assert.equal(frames.length, 2);
  const far = frames.find((f: Json) => f.site.includes("localhost")).frame, near = frames.find((f: Json) => !f.site.includes("localhost")).frame;
  all(await steps(tab, { do: "click", ...named("button", "Inside"), frame: far }, { do: "fill", ...named("textbox", "In"), frame: far, text: "far away" }), 2);
  await heard(tab, "frame real");
  await heard(tab, "frame far away");
  await read(tab, "said.length = 0");
  all(await steps(tab, { do: "click", ...named("button", "Inside"), frame: near }, { do: "fill", ...named("textbox", "In"), frame: near, text: "near by" }), 2);
  await heard(tab, "frame real");
  await heard(tab, "frame near by");
  pass("In another site's frame, and in one of the page's own");

  all(await steps(tab, { do: "drag", css: "#a", to: { css: "#b" } }), 1);
  await heard(tab, "drop card");
  assert(/file/.test((await steps(tab, { do: "click", ...named("button", "Add file") })).steps[0].asks));
  pass("Drags, and no file box comes up in front of the person");

  const fails = async (step: Json, why: RegExp) => {
    const r = await steps(tab, step, { do: "click", ...named("button", "Go") });
    assert.match(r.error || r.said, why, JSON.stringify(r));
    assert.equal(r.failed, 1);
  };
  await read(tab, "said.length = 0");
  await Promise.resolve();
  await fails({ do: "click", css: "#under" }, /covers/);
  await fails({ do: "click", ...named("button", "Twin") }, /2 controls match/);
  await fails({ do: "fill", css: "#pw", text: "x" }, /for the person/);
  await fails({ do: "select", ...named("combobox", "Size"), text: "Nine" }, /One, Two/);
  assert.deepEqual(await read(tab, "said"), [], "nothing after a step that failed");
  assert.match((await steps(tab, { do: "eval", text: "1" })).said, /Check the action/);
  assert.match((await steps(mine as number, { do: "click", css: "a" })).said, /no tab/i, "the person's tabs stay out of reach");
  assert.match((await steps(tab, { do: "goto", url: app.URL + "/" })).error, /can't open/i);
  pass("The first step that fails ends the call, and says why");

  // Buttons that send ask, wherever in the steps they come, and the steps before them aren't done again.
  const mail = await open("asks");
  const partly = await steps(mail, { do: "fill", ...named("textbox", "Subject"), text: "Hello" }, { do: "click", ...named("button", "Send") }, { do: "click", ...named("button", "Search") });
  assert.equal(partly.steps.length, 1, JSON.stringify(partly));
  assert.match(partly.end, /next step, 2: Not run yet: "Click “Send” on 127\.0\.0\.1.*don't repeat them/s);
  assert.deepEqual(await read(mail, "said"), []);
  await says("Click");
  all(await steps(mail, { do: "click", ...named("button", "Send") }, { do: "find", text: "mail" }), 2);
  assert.deepEqual(await read(mail, "said"), ["sent"]);
  assert.match((await steps(mail, { do: "click", ...named("button", "Send") })).said, /Not run yet/, "each time");
  await says("Click");
  // Repeated whole by an agent that didn't listen: up to the button, and through it.
  all(await steps(mail, { do: "scroll", direction: "down" }, { do: "click", ...named("button", "Send") }, { do: "find", text: "mail" }), 3);
  assert.deepEqual(await read(mail, "said"), ["sent", "sent"]);
  assert.match((await steps(mail, { do: "click", ...named("button", "5 Likes. Like") })).said, /Not run yet/, "a like too");
  await says("Don't click");
  all(await steps(mail, { do: "click", ...named("button", "You may also like these") }), 1);
  assert.deepEqual(await read(mail, "said"), ["sent", "sent", "more"]);
  pass("A button that sends or likes stops the steps until the person says yes, once for each press");

  await read(mail, "said.length = 0");
  assert.match((await steps(mail, { do: "press", css: "[aria-label=Message]", key: "Enter" })).said, /“Message”/);
  assert.equal((await waits()).at(-1)!.title, `Press Enter in “Message” on 127.0.0.1:${port}?`);
  await says("Press Enter");
  all(await steps(mail, { do: "press", css: "[aria-label=Message]", key: "Enter" }), 1);
  await heard(mail, "enter");
  all(await steps(mail, { do: "press", css: "[aria-label=Message]", key: "Shift+Enter" }), 1);
  all(await steps(mail, { do: "type", ...named("textbox", "Look for"), text: "cats" }, { do: "press", key: "Enter" }), 2);
  await heard(mail, "searched");
  assert.match((await steps(mail, { do: "click", css: "#row" })).said, /“Delete”/, "what's under the pointer counts, not what was named");
  await says("Don't click");
  const trap = await steps(mail, { do: "click", css: "#trap" });
  assert.match(trap.said + trap.end, /“Buy now”|changed/, "a button that turns into another");
  assert(!(await read(mail, "said")).some((x: string) => /deleted|trapped/.test(x)));
  if (/“Buy now”/.test(trap.end)) await says("Don't click");
  pass("Enter in a message asks too, and a button that changes under the pointer isn't pressed");

  const box = await steps(mail, { do: "click", ...named("button", "Ask") });
  assert.equal(box.steps[0].dialog, "Are you sure?", JSON.stringify(box));
  assert.match((await steps(mail, { do: "find", text: "mail" })).error, /Are you sure/);
  all(await steps(mail, { do: "dialog", accept: true }), 1);
  await heard(mail, "sure true");
  const tidy = await steps(mail, { do: "click", ...named("button", "Tidy") }, { do: "dialog", accept: true });
  assert.match(tidy.end, /Answer OK to “Delete 3 files\?”/, JSON.stringify(tidy));
  all(await steps(mail, { do: "dialog", accept: false }), 1);
  await heard(mail, "said false");
  pass("Answers the page's own dialogs, and asks before OK deletes");

  const links = await open("links");
  const lines = (await steps(links, { do: "console" }, { do: "network" })).steps[0].entries.map((e: Json) => e.text);
  assert(lines.includes("hello 42") && lines.includes("bad [redacted]"), JSON.stringify(lines));
  const net = await steps(links, { do: "click", ...named("button", "Load") }, { do: "wait", seconds: .5 }, { do: "network" });
  assert(net.steps[2].entries.some((e: Json) => e.text === `GET ${site}/data 200`), JSON.stringify(net));
  const nav = await steps(links, { do: "click", ...named("link", "Two") }, { do: "wait", text: "Second page" }, { do: "back" }, { do: "forward" }, { do: "reload" }, { do: "goto", url: site + "/links" }, { do: "read" });
  all(nav, 7);
  assert.deepEqual([nav.steps[2].url, nav.steps[3].url], [site + "/links", site + "/two"]);
  const popped = await steps(links, { do: "click", ...named("link", "New tab") });
  const opened = popped.steps[0].opened?.[0] || (await until(async () => (await call({ action: "tabs" })).tabs.length === 4 && (await call({ action: "tabs" })).tabs[3].tab));
  assert(opened, JSON.stringify(popped));
  assert(await until(() => opener.js(`chrome.tabs.get(${mine}).then(t => t.active)`), 3000), "the person's tab is in front still");
  pass("Moves through pages, reads their logs, and new tabs stay behind the person's");

  // On a page that keeps still: /try has a button that comes late, and a picture that takes as long is none of it.
  const shot = await steps(tab, { do: "goto", url: site + "/asks" }, { do: "screenshot" });
  if (headed && /isn't drawing/.test(shot.error || "")) console.log("NOTE  " + shot.error);
  else {
    all(shot, 2);
    const bytes = Buffer.from(shot.image!, "base64");
    assert(bytes.length > 4000 && bytes[0] === 0xff, "a picture");
    if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true }), fs.writeFileSync(path.join(SHOT_DIR, "steps.jpg"), bytes);
    // Asked for again, as an agent would: Chrome leaves a tab that's behind another undrawn at times.
    assert(await until(async () => (await call({ action: "screenshot", tab })).image, 30000), "and by itself: " + (await call({ action: "screenshot", tab })).said.slice(0, 500));
    pass("Takes a picture of a tab behind the person's");
  }

  all(await steps(tab, { do: "goto", url: site + "/try" }), 1);

  // Stop ends the steps that are under way.
  began = Date.now();
  const long = steps(tab, { do: "wait", seconds: 15 }, { do: "click", ...named("button", "Go") });
  await sleep(1500);
  await req("POST", "/api/sessions/sess-s/stop", { cookie, body: {} });
  await long;
  assert(Date.now() - began < 5000, "at once");
  await sleep(1500);
  assert(!(await read(tab, "said")).includes("real"), "and nothing after");
  assert(await until(async () => !(await opener.js("chrome.debugger.getTargets().then(all => all.filter(t => t.attached && t.tabId).map(t => t.tabId))")).includes(tab), 1500), "off the tab");
  pass("Stop ends steps under way");

  // Chrome stops the worker with its debugger on a tab.
  await call({ action: "open", url: site + "/two" });
  await says("Allow");
  all(await steps(tab, { do: "click", ...named("button", "Go") }), 1);
  await w.leave();
  assert((await send("Target.closeTarget", { targetId: worker.targetId })).result?.success);
  await opener.js("chrome.tabs.create({ active: false }).then(() => 1)");
  assert(await until(async () => (await call({ action: "tabs" })).mode === "Background", 75000), "the worker came back");
  await read(tab, "said.length = 0");
  all(await steps(tab, { do: "click", ...named("button", "Go") }), 1);
  await heard(tab, "real");
  pass("Goes on after Chrome stopped the extension's worker");
} catch (e) {
  if (e.message !== "stopped by hand") throw e;
} finally {
  web.close();
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("\nAll passed");
process.exit(0);
