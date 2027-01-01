// The unpacked extension, a disposable Chrome for Testing profile and real
// Agentbook HTTP/MCP routes. No live provider, personal profile or remote site.
import "./harness-extension.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { qrCode, qrPath } from "../web/lib/qr.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import { hermesHome } from "./harness-hermes.ts";
import { buildExtension } from "../extension/build.ts";
import { afterPage, browserProtocol } from "../plugin/shared/browser.ts";
import { THEMES, DEFAULT_THEME, type ThemeId } from "../plugin/shared/themes.ts";
import { findEdition } from "../web/themes/catalog.ts";
import { tokens } from "../web/themes/palette.ts";
import { start, sleep, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness-tied.ts";
import type { Json } from "./harness-types.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-extension-"));
const out = await buildExtension(path.join(dir, "unpacked"));
const manifest = path.join(out, "manifest.json");
const extension = JSON.parse(fs.readFileSync(manifest, "utf8"));
assert.equal(extension.homepage_url, "https://useagentbook.com");
assert.deepEqual(extension.action.default_icon, extension.icons);
for (const size of [16, 32, 48, 128]) {
  const rel = extension.icons[String(size)];
  assert.equal(rel, `icons/slip-${size}.png`);
  const bytes = fs.readFileSync(path.join(out, rel));
  assert.deepEqual(bytes, fs.readFileSync(path.join(import.meta.dirname, "../extension", rel)));
  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(bytes.readUInt32BE(16), size);
  assert.equal(bytes.readUInt32BE(20), size);
}
// Limit the temporary test copy to the local fixtures.
fs.writeFileSync(manifest, JSON.stringify({ ...extension, host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
// A toolbar click isn't exposed by CDP. The worker hears of one, and a test-only
// extension page has the user gesture that opens Chrome's actual side panel.
fs.writeFileSync(path.join(out, "open.html"), "<h1>Open</h1>");
const fake = path.join(dir, "fake");
fs.mkdirSync(fake);
fs.writeFileSync(path.join(fake, "next.txt"), "sess-chrome");
const socket = path.join(dir, "codex.sock");
const codexLog = path.join(dir, "codex.jsonl");
const codex = spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), socket, codexLog, dir], { stdio: "ignore" });
// Hermes: a conversation from its terminal, and a scheduled job.
let hermes: ReturnType<typeof hermesHome>;
function hermesEnv(home: string) {
  hermes = hermesHome(home, path.join(home, "dev", "app"));
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  fs.mkdirSync(path.join(hermes.HERMES_HOME, "cron"));
  fs.writeFileSync(path.join(hermes.HERMES_HOME, "cron", "jobs.json"), JSON.stringify({ jobs: [{ id: "water09", name: "Water the plants", prompt: "Remind me to water the plants", schedule: { kind: "cron", expr: "0 9 * * *", display: "0 9 * * *" }, enabled: true, state: "scheduled", deliver: "local", created_at: iso(-86400e3), next_run_at: iso(3600e3), last_run_at: iso(-600e3), last_status: "ok" }], updated_at: iso(0) }));
  return hermes.env;
}
const app = await start("extension", 7410, 50, (home) => ({
  ...hermesEnv(home),
  AGENTBOOK_PHONE_LOCAL: "1", FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000",
  AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
  AGENTBOOK_CODEX_SOCK: socket, AGENTBOOK_CODEX_SYNC_MS: "300", FAKE_CODEX_CLI_LOG: path.join(dir, "codex-cli.jsonl"),
}), out);
const { send, req, cookie, hello, openTab } = app;
const embedded = http.createServer((_req, res) => {
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!DOCTYPE html><title>Release widget</title>
    <h2>Widget controls</h2><textarea aria-label="Widget draft">private-widget</textarea>
    <button onclick="document.querySelector('h2').textContent='Widget saved'">Update widget</button>
    <input type="password" value="private-widget-pass"><div style="height:900px"></div>`);
});
await new Promise<void>((resolve) => embedded.listen(0, "127.0.0.1", resolve));
const widget = "http://localhost:" + (embedded.address() as { port: number }).port;
const example = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!DOCTYPE html><title>${req.url === "/report" ? "Search report" : "Release notes"}</title>
    <h1>December release</h1><p>Three fixes for search</p><p hidden>hidden-content</p>
    <input type="password" value="private-input"><textarea aria-label="Draft">private-draft</textarea>
    <button onclick="document.querySelector('h1').innerText='Preview ready'">Preview</button>
    <a href="/report">Report</a><a href="/preview?token=private-link">Preview draft</a>
    <div><canvas width="112" height="66"></canvas></div>
    <canvas id="chart" width="740" height="276" style="position:absolute;right:0;top:0;width:41%;height:220px;pointer-events:none"></canvas>
    <script>const chart=document.getElementById('chart').getContext('2d');
      for(let i=0;i<18000;i++){chart.fillStyle='hsl('+(160+i%100)+' 65% '+(i%60+25)+'%)';chart.fillRect((i*239)%740,Math.floor((Math.sin(i*7)+1)*138),4,4)}
    </script>
    <script>const g=document.querySelector('canvas').getContext('2d');g.fillStyle='#38be84';g.fillRect(0,0,112,66)</script>
    ${/^\/(notes|private)/.test(req.url!) ? '<iframe width="500" height="150" src="' + widget + '/embedded?key=private-link"></iframe><iframe hidden srcdoc="ignored"></iframe>' : ""}
    <div><input aria-label="Filter" type="search"><button aria-expanded="false" onclick="document.querySelector('output').innerText='All results'">Show more</button>
    <a href="/delete">Delete report</a><button onclick="document.querySelector('output').innerText='Purchased'">Confirm purchase</button><output></output></div>
    <div style="height:2000px"></div>`);
});
await new Promise<void>((resolve) => example.listen(0, "127.0.0.1", resolve));
const site = "http://127.0.0.1:" + (example.address() as { port: number }).port;

async function targets() {
  return (await send("Target.getTargets")).result.targetInfos as Json[];
}
async function attach(id: string) {
  const sid = (await send("Target.attachToTarget", { targetId: id, flatten: true })).result.sessionId;
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  await cdp("Runtime.enable");
  const js = async (expression: string) => {
    const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.error || r.result?.exceptionDetails) throw new Error(r.error?.message || r.result.exceptionDetails.exception?.description);
    return r.result?.result?.value;
  };
  const detach = () => send("Target.detachFromTarget", { sessionId: sid });
  return { cdp, js, detach };
}

try {
  const agentbook = await openTab();
  // Localhost is a passkey origin. Register a real WebAuthn credential in
  // this Chrome profile and make the disposable machine require signatures.
  const origin = app.URL.replace("127.0.0.1", "localhost");
  const eq = cookie.indexOf("=");
  await agentbook.cdp("Network.setCookie", { url: origin, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
  await agentbook.cdp("WebAuthn.enable");
  const { authenticatorId } = (await agentbook.cdp("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } })).result;
  await agentbook.cdp("Page.navigate", { url: origin + "/#/threads" });
  assert(await until(() => agentbook.js('!!document.querySelector("[data-view]")')));
  const options = await req("POST", "/api/passkeys/options", { body: {}, cookie });
  const credential = await agentbook.js(`(async () => {
    const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    const c = await navigator.credentials.create({publicKey: {
      challenge: Uint8Array.from(${JSON.stringify([...Buffer.from(options.challenge, "base64url")])}),
      rp: {name: "Agentbook", id: location.hostname},
      user: {id: Uint8Array.of(1), name: "oscar", displayName: "Oscar"},
      pubKeyCredParams: [{type:"public-key",alg:-7}], authenticatorSelection: {userVerification:"required"},
    }});
    return {id:c.id, alg:-7, spki:b64(c.response.getPublicKey()), clientDataJSON:b64(c.response.clientDataJSON), name:"Test Chrome"};
  })()`);
  const key = await req("POST", "/api/passkeys", { body: credential, cookie });
  assert.equal(key.status, 200, key.error);
  const machine = (await req("GET", "/api/devices", { cookie })).devices[0].name;
  const signed = await req("POST", "/api/machines/" + encodeURIComponent(machine) + "/signing", { body: { on: true, origin, rp_id: "localhost" }, cookie });
  assert(signed.signs, signed.error);
  assert(await until(async () => {
    const { agents } = await req("GET", "/api/browser", { cookie });
    return ["claude-code", "codex"].every((kind) => agents?.some((a) => a.kind === kind));
  }));
  const doc = await req("POST", "/api/notes", { body: { title: "Release checklist", text: "private-doc" }, cookie });
  const todo = await req("POST", "/api/tasks", { body: { text: "Ship the search fix", note: "private-task" }, cookie });
  assert(doc.id && todo.id, "a doc and a task to name");
  // A contact with a picture, and someone who isn't one.
  const [bea, cato] = await Promise.all(["bea", "cato"].map(async (username) => (await req("POST", "/api/auth/test-person", { body: { username } })).cookie as string));
  await fetch(app.URL + "/api/me/avatar", { method: "POST", headers: { "content-type": "image/png", cookie: bea }, body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await req("POST", "/api/people/bea/contact", { body: { act: "ask" }, cookie });
  await req("POST", `/api/people/${(await req("GET", "/api/auth/me", { cookie })).user.username}/contact`, { body: { act: "yes" }, cookie: bea });
  assert(cato && (await req("GET", "/api/browser", { cookie })).app.people.map((p) => p.username).join() === "bea", "a contact to name");
  const worker = await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 20000);
  assert(worker, "extension worker loaded");
  const w = await attach(worker.targetId);
  const page = await openTab();
  const { windowId } = (await page.cdp("Browser.getWindowForTarget")).result;
  await send("Browser.setWindowBounds", { windowId, bounds: { width: 1320, height: 944 } });
  await page.cdp("Page.navigate", { url: site + "/notes?key=private-query#private-fragment" });
  assert(await until(() => page.js('document.title === "Release notes"')));
  const tab = await w.js('(async () => (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0])()');
  assert(tab.url.startsWith(site + "/notes"));
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  assert(await until(() => opener.js('!!document.querySelector("h1") && !!chrome.sidePanel')));
  const panelOn = async (id: number) => (await targets()).find((t) => t.url.endsWith("/panel.html?tab=" + id));
  const openOn = async (id: number, view: Pick<typeof page, "cdp">) => {
    await w.js(`chrome.action.onClicked.dispatch({id: ${id}})`);
    await view.cdp("Page.bringToFront");
    assert.equal(await opener.js(`chrome.sidePanel.open({tabId: ${id}}).then(() => "opened", e => e.message)`), "opened");
    const target = await until(() => panelOn(id), 15e3);
    assert(target, "native side panel opened");
    return attach(target.targetId);
  };
  let { js, cdp } = await openOn(tab.id, page);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 370, height: 780, deviceScaleFactor: 1, mobile: false });
  const shot = async (name: string) => {
    if (!process.env.AGENTBOOK_SHOT_DIR) return;
    await sleep(250);
    const { result } = await cdp("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true });
    if (result?.data) fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR, name + ".png"), Buffer.from(result.data, "base64"));
  };
  const sees = (selector: string, timeout = 30e3) => until(() => js(`!!document.querySelector(${JSON.stringify(selector)})`), timeout);
  const type = async (selector: string, value: string) => js(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event("input", {bubbles:true}));
  })()`);
  const click = async (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  // A chip or a menu at the top, by its name, and the row to pick in what opens.
  const chip = (name: string) => `[aria-haspopup]:is([aria-label=${JSON.stringify(name)}],[aria-label^=${JSON.stringify(name + ": ")}])`;
  const menuRows = (name: string) => `[...document.querySelectorAll(${JSON.stringify(`.pk-menu[aria-label=${JSON.stringify(name)}] [data-pk-value]`)})]`;
  const open = async (name: string) => {
    assert(await sees(chip(name) + ":not(:disabled)", 20000), "no " + name + " button: " + await screen());
    await click(chip(name));
    assert(await sees(`.pk-menu[aria-label=${JSON.stringify(name)}]`), name + " menu: " + await screen());
  };
  // The settings chip starts the row: the agent and the access are lines in its panel, or its one menu where only the
  // agent can be picked.
  const settingsChip = '.launch-opts [data-pk$=":agent"] > button';
  const shutPanel = () => js(`document.querySelector(".run-menu") && document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))`);
  const setAccess = async (mode: string) => {
    assert(await sees(settingsChip + ":not(:disabled)", 20000), "no settings chip: " + await screen());
    await click(settingsChip);
    const at = `.run-menu [data-set="mode"] [data-pk-value="${mode}"]`;
    assert(await sees(at, 20000), "no access " + mode + ": " + await screen());
    await click(at);
    await shutPanel();
    assert(await until(() => js('!document.querySelector(".pk-menu")')), "the panel closed");
  };
  const choose = async (name: string, row: string) => {
    if (name === "Agent") {
      assert(await sees(settingsChip + ":not(:disabled)", 20000), "no settings chip: " + await screen());
      await click(settingsChip);
      if (await sees('.run-menu [data-set="agent"]', 1000)) await click('.run-menu [data-set="agent"]');
      assert(await sees('.pk-menu[aria-label="Agent"]'), "Agent list: " + await screen());
      assert(await until(() => js(`${menuRows("Agent")}.some(e => !e.hidden && e.textContent.includes(${JSON.stringify(row)}))`), 20000), "no " + row);
      await js(`${menuRows("Agent")}.find(e => !e.hidden && e.textContent.includes(${JSON.stringify(row)})).click()`);
      await shutPanel();
      assert(await until(() => js('!document.querySelector(".pk-menu")')), "the panel closed");
      return;
    }
    await open(name);
    // One that's off, like Unattended until the panel hears that a turn is over, takes no click.
    assert(await until(() => js(`${menuRows(name)}.some(e => !e.hidden && !e.matches(":disabled, [aria-disabled=true]") && e.textContent.includes(${JSON.stringify(row)}))`), 20000), `${name}: no ${row} in ${await js(`${menuRows(name)}.map(e => e.textContent).join(" | ")`)}`);
    await js(`${menuRows(name)}.find(e => !e.hidden && e.textContent.includes(${JSON.stringify(row)})).click()`);
    assert(await until(() => js('!document.querySelector(".pk-menu")')), name + " menu closed: " + await screen());
  };
  const closePanel = async () => {
    await js(`(() => { if (chrome.sidePanel.close) void chrome.sidePanel.close({ tabId: ${tab.id} }); else window.close(); })()`).catch(() => {});
    assert(await until(async () => !await panelOn(tab.id), 20000), "native panel closed");
  };
  const threadIn = (timeout: number) => sees('[aria-label="Open in agentbook"]:not(:disabled)', timeout);
  const enabled = (label: string) => until(() => js(`!!document.querySelector('[aria-label=${JSON.stringify(label)}]:not(:disabled)')`), 20000);
  const screen = () => js("document.body.innerText");
  async function pickWidget(tabId: number, view: Pick<typeof page, "cdp" | "js">) {
    assert(await sees(".picking"));
    await view.cdp("Page.bringToFront");
    // The picker UI appears before the cross-site frame has received the
    // listener. Wait for the real hover outline before dispatching a click.
    let dx = 0;
    const point = await until(async () => {
      const hit = await view.js(`(() => {
        if (document.hidden) return null;
        const f = document.querySelector("iframe");
        f.scrollIntoView({block:"nearest", behavior:"instant"});
        const r = f.getBoundingClientRect();
        return {x:r.left+43, y:r.top+32};
      })()`);
      if (!hit) return null;
      hit.x += dx++ % 2;
      await view.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...hit, button: "none" });
      const outlined = await js(`(async () => {
        const tabId = ${tabId};
        const frame = (await chrome.webNavigation.getAllFrames({tabId})).find(f => f.url.startsWith(${JSON.stringify(widget + "/embedded")}));
        if (!frame) return false;
        const [result] = await chrome.scripting.executeScript({
          target: {tabId, documentIds:[frame.documentId]},
          func: () => document.querySelector("html > div")?.style.pointerEvents === "none",
        });
        return result?.result;
      })()`);
      return outlined ? hit : null;
    }, 6000);
    assert(point, "Widget did not highlight: " + await screen());
    for (const type of ["mousePressed", "mouseReleased"]) await view.cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    assert(await until(async () => (await screen()).includes("Widget controls"), 20000), await screen());
  }
  assert(await sees("input#origin"));
  await type("#origin", origin);
  await click("form button.primary");
  if (!await sees(".connect .address")) throw new Error(await screen());
  assert.match(await screen(), /Continue as @/);
  const edition = (id: ThemeId) => js(`document.documentElement.dataset.edition === "${id}" &&
    document.querySelector("header img")?.src.endsWith("/${id}.${id === "original" ? "png" : "svg"}") &&
    document.querySelector("header img").naturalWidth > 0 &&
    document.querySelector('link[rel="icon"]').href.endsWith("/icons/${id}.png")`);
  assert(await until(() => edition("slip")));
  assert(await sees("header .wordmark"));
  await shot("connect");
  await click(".connect button.primary");
  if (!await sees(".compose")) throw new Error(await screen());
  const profileId = await js('chrome.storage.local.get("connection").then(x => x.connection?.id)');
  assert.equal((await req("GET", "/api/browsers", { cookie })).browsers[0].id, profileId);
  assert.equal(await js(`chrome.tabs.get(${tab.id}).then(t => t.groupId)`), -1, "pairing shared no tabs");
  assert(await js(`chrome.scripting.executeScript({target:{tabId:${tab.id}},func: async () => {
    try { return !(await chrome.storage.local.get("connection")).connection; } catch { return true; }
  }}).then(x=>x[0].result)`), "no profile credentials in content scripts");
  console.log("PASS  Explicit passkey pairing shared no pages and kept the credential outside content scripts");
  assert(await until(() => edition(DEFAULT_THEME)));
  assert(await until(() => js('!!document.querySelector(".art")?.getAnimations({subtree:true}).every(a => a.playState === "finished")'), 20000), "the drawing ends");
  await shot("empty");
  assert(await js('!document.querySelector(".wordmark") && !document.querySelector("main h1") && !!document.querySelector(".art path")'));
  assert.equal(await js('document.querySelector("ab-box").dataset.ph'), "Ask about " + new URL(site).host);
  const chipText = (name: string) => js(`document.querySelector(${JSON.stringify(name === "Workspace" ? ".launch-opts " + chip(name) : settingsChip)})?.innerText || ""`);
  const accessNow = () => js(`document.querySelector(${JSON.stringify(settingsChip)})?.querySelector("[data-access]")?.dataset.access || "auto"`);
  const browserNow = () => js('document.querySelector(".cp-browser")?.title || ""');
  await choose("Agent", "Codex");
  assert.match(await chipText("Agent"), /Codex/);
  await choose("Agent", "Claude");
  assert.match(await chipText("Agent"), /Claude/);
  assert(await chipText("Workspace"), "chip Workspace: " + await screen());
  assert.equal(await browserNow(), "Browser: Auto");
  const extra = await js(`chrome.tabs.create({url: ${JSON.stringify(site + "/report")}, active: false})`);
  const groupOf = (id: number) => js(`chrome.tabs.get(${id}).then(t => t.groupId)`);
  assert(!(await screen()).includes("Search report"));
  console.log("PASS  The drawing alone before a thread, and the Feed's chips under the box: agent, mode, workspace and browser");
  // The panel is about its own tab, whichever is in front.
  const front = (id: number) => js(`chrome.tabs.update(${id}, {active:true}).then(() => 1)`);
  const asks = () => js('document.querySelector("ab-box").dataset.ph');
  await click('[aria-label="Point to page"]');
  assert(await sees(".picking"), await screen());
  await sleep(450);
  await click('[aria-label="Stop picking"]');
  assert(await until(() => js('!document.querySelector(".picking")')));
  await front(extra.id);
  assert(await until(() => js("document.hidden")), "another tab in front hides the panel");
  assert.equal(await asks(), "Ask about " + new URL(site).host);
  await front(tab.id);
  assert(await until(() => js("!document.hidden")), "and the panel is back with its own");
  // A page of Chrome's own: both buttons say so.
  await js(`chrome.tabs.update(${tab.id}, {url: "chrome://extensions/"}).then(() => 1)`);
  assert(await until(() => js(`chrome.tabs.get(${tab.id}).then(t => t.title === "Extensions" && t.status === "complete")`), 20000));
  assert(await until(async () => await asks() === "Ask"));
  for (const label of ["Point to page", "Screenshot"]) {
    await click(`[aria-label="${label}"]`);
    assert(await until(async () => (await screen()).includes("Can't read “Extensions”. Open a web page."), 20000), label + ": " + await screen());
    if (label === "Screenshot") await shot("no-page");
    await click('[aria-label="Dismiss"]');
  }
  await js(`chrome.tabs.update(${tab.id}, {url: ${JSON.stringify(tab.url)}}).then(() => 1)`);
  assert(await until(() => page.js('document.title === "Release notes" && document.readyState === "complete"')));
  assert(await until(async () => await asks() === "Ask about " + new URL(site).host));
  console.log("PASS  The panel shows with its own tab alone, stays as that tab navigates, and a page of Chrome's own says why not");
  await click('[aria-label="Point to page"]');
  assert(await sees(".picking"));
  await sleep(450);
  await page.click("h1");
  assert(await sees('[aria-label="Remove selection"]'), "target attached to the composer");
  console.log("PASS  Agent picker and a real mouse selection");
  await page.cdp("Emulation.setPageScaleFactor", { pageScaleFactor: 1.4 });
  assert(await enabled("Screenshot"));
  await click('[aria-label="Screenshot"]');
  assert(await sees(".shot"));
  assert(await sees(".shot [role=alert]"));
  if ((await screen()).includes("to preview")) {
    await page.cdp("Page.bringToFront");
    for (const type of ["rawKeyDown", "keyUp"]) await page.cdp("Input.dispatchKeyEvent", {
      type, modifiers: 9, key: "V", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9,
    });
  }
  if (!await until(async () => (await screen()).includes("size differs"), 20000)) throw new Error("Viewport check failed " + await screen());
  assert(await js('!document.querySelector(".shot img")'));
  console.log("PASS  Chrome granted activeTab through the shortcut and refused a pinch-zoomed viewport");
  await page.cdp("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await page.cdp("Emulation.clearDeviceMetricsOverride");
  await sleep(750);
  await click(".shot .primary");
  if (!await sees(".shot img", 20000)) throw new Error("Preview failed " + await screen());
  await shot("screenshot");
  const jpeg = await js('document.querySelector(".shot img").src.split(",")[1]');
  // Where the picture has each thing, as parts of the window then: Chrome gives the window another size later on.
  const spots = await page.js(`["canvas","textarea","iframe"].map(q=>{
    const r=document.querySelector(q).getBoundingClientRect();
    return [(r.x+16)/innerWidth,(r.y+16)/innerHeight];
  })`);
  assert(jpeg.startsWith("/9j/") && jpeg.length > 64000, "large image " + jpeg.length);
  await click(".shot .primary");
  assert(await sees('[aria-label="Remove screenshot"]'));
  console.log("PASS  The person reviewed a masked image before attaching a screenshot");
  await type("ab-box", "Check the release notes and prepare a draft.");
  await click(".compose-send:not(.cp-stop)");
  const call = await until(async () => fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((c) => c.env.AGENTBOOK_LAUNCH_ID), 40000);
  if (!call) throw new Error("No launch: " + await screen());
  await sleep(750);
  const joined = await hello({ proc: "box-chrome", label: "wren", session_id: "sess-chrome", launch: call.env.AGENTBOOK_LAUNCH_ID });
  assert.equal(joined.status, 200);
  await req("POST", "/api/procs/box-chrome/messages", { body: { from: "human", via: "terminal", text: call.args[0] } });
  await req("POST", "/api/procs/box-chrome/post", { body: { title: "December release" } });
  await req("POST", "/api/procs/box-chrome/status", { body: { state: "working", turn: "start" } });
  if (!await threadIn(35000)) {
    console.log("panel", await screen(), app.errors);
    const activity = await agentbook.js('performance.getEntriesByType("resource").filter(e => /api\\/(browser|launch)/.test(e.name)).slice(-8).map(e => [e.name, Math.round(e.duration), e.responseStatus])');
    console.log("handoff", call.env.AGENTBOOK_LAUNCH_ID, activity);
    console.log("resolve", (await req("GET", "/api/browser?launch=" + call.env.AGENTBOOK_LAUNCH_ID, { cookie })).text.slice(0, 1000));
    console.log("recent", (await req("GET", "/api/browser", { cookie })).text.slice(0, 1000));
    console.log("targets", (await targets()).map((x) => x.url));
    await shot("failed");
    throw new Error("launch unresolved");
  }
  const signedCount = async () => (await agentbook.cdp("WebAuthn.getCredentials", { authenticatorId })).result.credentials[0].signCount;
  const launchCount = await signedCount();
  assert(launchCount > 0);
  assert(await js(`chrome.tabs.get(${tab.id}).then(t => t.active)`));
  assert.equal(await groupOf(tab.id), -1);
  console.log("PASS  A passkey signed the launch, focus returned to the page and no tab was grouped");
  await shot("started");
  const mcp = async (args: Json, proc = "box-chrome") => {
    const r = await req("POST", "/api/mcp?proc=" + encodeURIComponent(proc), { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_browser", arguments: args } } });
    return r;
  };
  const tool = async (args: Json, proc = "box-chrome") => {
    const r = await mcp(args, proc);
    // What a page said never has the last word.
    if (r.result && !r.result.isError) assert.equal(r.result.content.at(-1).text, afterPage);
    return r.result?.content?.[0]?.text || r.error?.message || r.text;
  };
  const result = async (args: Json, proc?: string) => {
    const t = await tool(args, proc);
    if (!t.startsWith("Untrusted browser data.")) throw new Error(args.action + " failed: " + t);
    return JSON.parse(t.slice(t.indexOf("\n") + 1));
  };
  const otherCookie = (await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie;
  const lookup = "/api/browser?launch=" + encodeURIComponent(call.env.AGENTBOOK_LAUNCH_ID);
  assert.equal((await req("GET", lookup, { cookie: otherCookie })).status, 404);
  assert.equal((await req("GET", lookup, { cookie })).post, "sess-chrome");
  // The same agentbook at another of its addresses: Chrome is paired with it at localhost.
  const atPage = await js(`chrome.tabs.create({url: ${JSON.stringify(app.URL + "/#/threads")}, active: false})`);
  assert(await until(() => js(`chrome.tabs.get(${atPage.id}).then(t => t.status === "complete" && t.url.startsWith(${JSON.stringify(app.URL)}))`)), "agentbook at its other address");
  const list = await result({ action: "tabs" });
  assert.deepEqual(list.tabs.map((t) => t.tab).sort(), [tab.id, extra.id].sort(), JSON.stringify(list));
  const listed = list.tabs.find((t) => t.tab === tab.id);
  assert(listed.active && !list.tabs.find((t) => t.tab === extra.id).active);
  assert.equal(listed.selected?.label, "December release");
  assert.equal(listed.url, site + "/notes");
  assert.equal(list.tabs.find((t) => t.tab === extra.id).title, "Search report");
  assert(list.tabs.every((t) => t.group === undefined && !t.needsAccess) && list.groups.length === 0);
  assert(!JSON.stringify(list).includes("private-"));
  assert.match(await tool({ action: "read", tab: atPage.id }), /No tab/);
  assert.match(await tool({ action: "open", url: app.URL + "/#/threads" }), /can't open the URL/);
  await js(`chrome.tabs.remove(${atPage.id})`);
  console.log("PASS  Every web tab in the window, without the Agentbook tab at any of its addresses, a query string or a fragment");
  assert.equal(listed.screenshotReady, true);
  const visual = { action: "screenshot", tab: tab.id };
  const response = await mcp(visual);
  const image = response.result?.content?.[1];
  assert(image && image.type === "image" && image.mimeType === "image/jpeg", response.result?.content?.[0]?.text);
  assert.equal(response.result.content.at(-1).text, afterPage);
  assert.equal(image.data, jpeg);
  assert(!(await result({ action: "tabs" })).tabs.find((t) => t.tab === tab.id).screenshotReady);
  const sample = await page.js(`(async () => {
    const img=new Image();
    img.src="data:image/jpeg;base64,${jpeg}";
    await img.decode();
    const c=document.createElement("canvas");
    c.width=img.width;c.height=img.height;
    const g=c.getContext("2d");g.drawImage(img,0,0);
    return ${JSON.stringify(spots)}.map(([x,y])=>[...g.getImageData(x*c.width,y*c.height,1,1).data].slice(0,3));
  })()`);
  const closeColor = (a: number[], b: number[]) => a.every((v,i) => Math.abs(v - b[i]) < 14);
  assert(closeColor(sample[0], [56,190,132]) && sample.slice(1).every(v => closeColor(v, [37,39,43])), JSON.stringify(sample));
  console.log("PASS  MCP got the exact reviewed JPEG with the canvas visible and field and frame pixels masked");
  const deniedShot = tool(visual);
  assert(await sees(".shot img", 20000), await screen());
  await click(".shot .outline");
  assert.match(await deniedShot, /declined/i);
  console.log("PASS  A second screenshot needs fresh approval");
  let read = await result({ action: "read", tab: tab.id });
  assert(read.text.includes("Three fixes for search"));
  assert(!/private-|hidden-content/.test(JSON.stringify(read)));
  console.log("PASS  Page text and refs exclude hidden elements and field values");
  const marked = await result({ action: "highlight", tab: tab.id, ref: listed.selected.ref });
  assert.equal(marked.done, true);
  assert((await result({ action: "scroll", tab: tab.id, direction: "down" })).done);
  assert(await page.js("scrollY > 0"));
  assert((await result({ action: "scroll", tab: tab.id, direction: "up" })).done);
  const liveFrames = async () => (await result({ action: "frames", tab: tab.id })).frames;
  const embeds = await liveFrames();
  assert.equal(embeds.length, 1);
  assert.equal(embeds[0].site, widget);
  assert(!JSON.stringify(embeds).includes("private-link"));
  const frame = embeds[0].frame;
  const inside = { tab: tab.id, frame };
  const controls = await result({ action: "read", ...inside });
  assert(await js('!document.querySelector(".decision")'));
  assert.equal(controls.frame, frame);
  assert(controls.text.includes("Widget controls") && !JSON.stringify(controls).includes("private-widget"));
  const inDraft = controls.controls.find(c => c.label === "Widget draft").ref;
  const inButton = controls.controls.find(c => c.label === "Update widget").ref;
  assert.match(await tool({ action: "click", tab: tab.id, ref: inButton }), /changed/i);
  const widgetValue = async () => js(`chrome.webNavigation.getAllFrames({tabId:${tab.id}}).then(frames =>
    chrome.scripting.executeScript({target:{tabId:${tab.id},documentIds:[frames.find(f=>f.url.startsWith("${widget}/")).documentId]},func:()=>document.querySelector("textarea").value})).then(r=>r[0].result)`);
  const widgetEdit = { action: "fill", ...inside, ref: inDraft, text: "Reviewed widget change" };
  const replace = result(widgetEdit);
  assert(await sees(".decision"));
  await click(".decision .primary");
  assert((await replace).done);
  assert.equal(await widgetValue(), widgetEdit.text);
  assert.equal(await page.js('document.querySelector("textarea").value'), "private-draft");
  assert((await result({ action: "highlight", ...inside, ref: inButton })).done);
  // The outline brings the page to the frame, in a window too low for both.
  const at = await page.js("scrollY");
  assert((await result({ action: "scroll", ...inside, direction: "down" })).done);
  assert.equal(await page.js("scrollY"), at);
  const updateWidget = result({ action: "click", ...inside, ref: inButton });
  assert(await sees(".decision"));
  await click(".decision .primary");
  assert((await updateWidget).done);
  assert((await result({ action: "read", ...inside })).text.includes("Widget saved"));
  console.log("PASS  Only the live web frame was listed, Auto read the frame unasked, and approved edits stayed inside the frame's document");
  const reloading = tool(widgetEdit);
  assert(await sees(".decision"));
  await page.js('new Promise(resolve=>{ const f=document.querySelector("iframe"); f.onload=()=>resolve(true); f.src=f.src; })');
  await click(".decision .primary");
  assert.match(await reloading, /changed|moved|frame/i);
  assert.match(await tool({action:"read", ...inside}), /changed|frames/i);
  const replacement = (await liveFrames())[0];
  assert(replacement.frame !== frame);
  console.log("PASS  A same-URL iframe reload invalidated its approval and all prior handles");
  const unrelated = await js(`chrome.tabs.create({url: ${JSON.stringify(site + "/private")}, active: false})`);
  // In Auto the panel's own tab is open to the agent. Any other asks before a word of the page goes out.
  const allowed = async (args: Json, who?: string) => {
    const going = result(args, who);
    assert(await sees(".decision"), "asks first: " + JSON.stringify(args));
    await click(".decision .primary");
    return going;
  };
  const elsewhere = { action: "read", tab: unrelated.id };
  const refused = tool(elsewhere);
  assert(await sees(".decision"));
  assert.match(await js('document.querySelector(".decision").innerText'), /^Read page\s+http:\/\/127\.0\.0\.1:\d+\s+Release notes\s+Decline\s+Allow$/);
  await shot("read-other-tab");
  await click(".decision .outline");
  const refusal = await refused;
  assert(/declined/i.test(refusal) && !refusal.includes("Three fixes"), refusal);
  for (const args of [{ action: "scroll", tab: unrelated.id, direction: "down" }, { action: "frames", tab: unrelated.id }]) {
    const other = tool(args);
    assert(await sees(".decision"), args.action);
    await click(".decision .outline");
    assert.match(await other, /declined/i);
  }
  assert((await allowed(elsewhere)).text.includes("Three fixes for search"));
  assert((await result(elsewhere)).text.includes("Three fixes for search"));
  assert((await result({ action: "scroll", tab: unrelated.id, direction: "up" })).done);
  assert(await js('!document.querySelector(".decision")'), "a yes is good for the page as it's loaded");
  const [inner] = (await result({ action: "frames", tab: unrelated.id })).frames;
  assert((await allowed({ action: "read", tab: unrelated.id, frame: inner.frame })).text.includes("Widget"), "a frame in there is another site's page");
  await js(`chrome.tabs.reload(${unrelated.id})`);
  await sleep(300);
  assert(await until(() => js(`chrome.tabs.get(${unrelated.id}).then(t => t.status === "complete")`)));
  const reloaded = tool(elsewhere);
  assert(await sees(".decision"), "a reloaded page asks again");
  await click(".decision .outline");
  assert.match(await reloaded, /declined/i);
  console.log("PASS  Auto asks before reading, scrolling or listing frames in any other tab, for that page alone and until it's loaded again");
  const bookTab = (await js("chrome.tabs.query({})")).find((t) => t.url?.startsWith(origin + "/"));
  assert(bookTab);
  assert.match(await tool({ action: "read", tab: bookTab.id }), /no tab/i);
  console.log("PASS  Scroll and highlight in the panel's own tab, and no access to the Agentbook tab");
  read = await result({ action: "read", tab: tab.id });
  const draft = read.controls.find((c) => c.label === "Draft").ref;
  const preview = read.controls.find((c) => c.label === "Preview").ref;
  const edit = { action: "fill", tab: tab.id, ref: draft, text: "Search now handles quoted phrases." };
  const first = tool(edit);
  assert(await sees(".decision"), "approval card");
  assert((await screen()).includes("Replace text"));
  await shot("approval");
  assert.equal(await page.js('document.querySelector("textarea").value'), "private-draft");
  await click(".decision .outline");
  assert.match(await first, /declined/i);
  assert.equal(await page.js('document.querySelector("textarea").value'), "private-draft");
  const second = result(edit);
  assert(await sees(".decision"));
  await click(".decision .primary");
  assert((await second).done);
  assert.equal(await page.js('document.querySelector("textarea").value'), edit.text);
  console.log("PASS  First fill declined, second allowed, no form submission");
  const change = tool({ action: "click", tab: tab.id, ref: preview });
  assert(await sees(".decision"));
  await page.js('document.querySelector("button").innerText = "Delete"');
  await click(".decision .primary");
  assert.match(await change, /changed/i);
  assert.equal(await page.js('document.querySelector("h1").textContent'), "December release");
  console.log("PASS  A replaced button label invalidates a pending approval");
  const reviewLink = read.controls.find((c) => c.label === "Preview draft");
  assert(!reviewLink.link);
  const follow = tool({ action: "click", tab: tab.id, ref: reviewLink.ref });
  assert(await sees(".decision"));
  assert((await screen()).includes(site + "/preview") && !(await screen()).includes("private-link"));
  await click(".decision .outline");
  assert.match(await follow, /declined/i);
  console.log("PASS  Link review shows the destination without the private query");
  // Always allow is for clicks and text on that site, less a button that pays, deletes, sends or publishes and what leads or belongs elsewhere.
  await page.js(`document.body.append(Object.assign(document.createElement("a"), { href: ${JSON.stringify(widget + "/")}, textContent: "Widget site" }))`);
  const asPerson = ["Leave a comment", "Follow", "5 Likes. Like", "Aceitar", "Add friend", "Join group", "Conectar"];
  await page.js(`document.body.append(...${JSON.stringify(asPerson)}.map((label) => Object.assign(document.createElement("button"), { ariaLabel: label, onclick: () => { document.querySelector("output").innerText = label; } })))`);
  read = await result({ action: "read", tab: tab.id });
  const refOf = (label: string, from = read) => from.controls.find((c) => c.label === label).ref;
  const more = { action: "click", tab: tab.id, ref: refOf("Show more") };
  const output = () => page.js('document.querySelector("output").innerText');
  const answers = () => js('[...document.querySelectorAll(".decision .buttons button")].map(b => b.innerText).join()');
  const asksAgain = async (args: Json, buttons: string, why: string) => {
    const going = tool(args);
    assert(await sees(".decision"), why);
    assert.equal(await answers(), buttons, why);
    await click(".decision .outline");
    assert.match(await going, /declined/i);
  };
  const all = "Decline,Always allow,Allow once", once = "Decline,Allow once";
  assert.match((await result({ action: "tabs" })).limits, /Clicks and text ask too, so/);
  const firstMore = result(more);
  assert(await sees(".decision"));
  assert.equal(await answers(), all);
  assert.equal(await js('document.querySelector(".decision .buttons button:nth-child(2)").title'), "Clicks and text on " + new URL(site).host + ", in every thread");
  await shot("always-allow");
  await click(".decision .buttons button:nth-child(2)");
  assert((await firstMore).done);
  assert.equal(await output(), "All results");
  assert((await result({ action: "tabs" })).limits.includes("except on " + new URL(site).origin + ","), "the agent hears where clicks don't ask");
  await page.js('document.querySelector("output").innerText = ""');
  assert((await result(more)).done);
  assert.equal(await output(), "All results");
  assert((await result({ action: "fill", tab: tab.id, ref: refOf("Filter"), text: "December" })).done);
  assert((await result({ action: "fill", tab: tab.id, ref: refOf("Filter"), text: "December fixes" })).done);
  assert.equal(await page.js('document.querySelector("[aria-label=Filter]").value'), "December fixes");
  await asksAgain({ action: "click", tab: tab.id, ref: refOf("Confirm purchase") }, once, "a purchase asks each time");
  await asksAgain({ action: "click", tab: tab.id, ref: refOf("Delete report") }, once, "a deletion asks each time");
  for (const label of asPerson) await asksAgain({ action: "click", tab: tab.id, ref: refOf(label) }, once, label + " asks each time");
  await asksAgain({ action: "click", tab: tab.id, ref: refOf("Widget site") }, once, "a link to another site asks each time");
  const [embed] = await liveFrames();
  const embedRead = await result({ action: "read", tab: tab.id, frame: embed.frame });
  await asksAgain({ action: "click", tab: tab.id, frame: embed.frame, ref: refOf("Update widget", embedRead) }, once, "another site's frame asks each time");
  assert.equal(await output(), "All results");
  console.log("PASS  One Always allow covers clicks, fills and replaced text on that site, not purchases, deletions, comments, follows, likes, acceptances, friends, groups, connections, other sites' links or their frames");
  await choose("Browser", "Manual");
  await asksAgain(more, once, "Manual asks for everything");
  await choose("Browser", "Auto");
  assert((await result(more)).done);
  await click('[data-pk="browser"] > button');
  assert(await sees('[data-pk="browser"] [data-pk-remove]'));
  assert.match(await js('document.querySelector(\'[data-pk="browser"] [role=menu]\').innerText'), new RegExp("Always allowed\\s+" + new URL(site).host.replaceAll(".", "\\.") + "\\s*$"));
  await shot("always-allowed");
  await click('[data-pk="browser"] [data-pk-remove]');
  assert(await until(() => js('!document.querySelector("[data-pk-remove]")')));
  await click('[data-pk="browser"] > button');
  await asksAgain(more, all, "taken back, a click asks");
  console.log("PASS  Manual asks for an always-allowed click too, and the Browser menu takes one back");
  // A file an agent hands over is a message with no words.
  const png = fs.readFileSync(path.join(import.meta.dirname, "../web/icons/scamper-512.png")).toString("base64");
  for (const [name, title] of [["cover.png", "Cover, 512 by 512"], ["notes.csv", ""], ["broken.png", ""]]) {
    assert.equal((await req("POST", "/api/procs/box-chrome/files", { body: { name, title, content_base64: name === "cover.png" ? png : Buffer.from("not a picture").toString("base64") } })).status, 200);
  }
  const lastAnswer = () => js('[...document.querySelectorAll(".answer")].at(-1)?.innerText.replace(/\\s+/g, " ").trim()');
  const pictures = () => js('[...document.querySelectorAll(".answer:last-of-type .cover img")].map(i => i.alt + " " + i.naturalWidth).join()');
  assert(await until(async () => await pictures() === "Cover, 512 by 512 512"), "the picture itself: " + await screen());
  assert(await until(async () => /^Cover, 512 by 512 csv notes\.csv 1 KB png broken\.png 1 KB$/i.test(await lastAnswer() || "")), "files with no reply yet: " + await lastAnswer());
  await shot("files-alone");
  assert.equal((await req("POST", "/api/procs/box-chrome/messages", { body: { from: "agent", text: "Both files are attached." } })).status, 200);
  assert(await until(async () => /^Both files are attached\. Cover, 512 by 512 csv/i.test(await lastAnswer() || "")), "and in the reply: " + await lastAnswer());
  assert(await until(() => js('(() => { const c = document.querySelector(".chat"); return c.scrollHeight - c.scrollTop - c.clientHeight < 2; })()')), "the conversation stays at its end");
  assert(await js('[...document.querySelectorAll(".answer, .user")].every(e => e.innerText.trim())'), "no empty message");
  await shot("files");
  // The panel's own call, for a file of a thread: only a picture, and only of the thread named.
  const picturesOf = (file: string, post: string) => js(`chrome.storage.local.get("connection").then(async ({ connection }) => {
    const r = await fetch(${JSON.stringify(origin)} + "/api/chrome", { method: "POST", credentials: "omit",
      headers: { "content-type": "application/json", authorization: "Browser " + connection.secret, "x-agentbook-hub": ${JSON.stringify(origin)} },
      body: JSON.stringify({ op: "picture", post: ${JSON.stringify(post)}, file: ${JSON.stringify(file)}, version: 1, protocol: ${browserProtocol} }) });
    return r.status + " " + r.headers.get("content-type").split(";")[0];
  })`);
  const fileIds = await js('[...document.querySelectorAll(".answer:last-of-type a[href*=\'/api/files/\']")].map(a => decodeURIComponent(a.pathname.split("/").pop()))') as string[];
  const ownPost = (await req("GET", "/api/browser", { cookie })).threads.find((t) => t.title === "December release").id as string;
  assert.equal(await picturesOf(fileIds[0], ownPost), "200 image/png");
  assert.equal(await picturesOf(fileIds[1], ownPost), "404 application/json", "not a file that's no picture");
  await click(".answer .cover a");
  const picture = await until(() => js(`chrome.tabs.query({}).then(all => all.find(t => t.url.startsWith(${JSON.stringify(origin + "/api/files/")}) && t.status === "complete"))`));
  assert(picture, "the file opened in a tab");
  const opening = await attach((await targets()).find((t) => t.url === picture.url)!.targetId);
  assert.equal(await opening.js('document.contentType + " " + document.images[0]?.naturalWidth'), "image/png 512");
  await js(`chrome.tabs.remove(${picture.id}).then(() => chrome.tabs.update(${tab.id}, {active: true})).then(() => 1)`);
  assert(await until(() => js("!document.hidden")));
  console.log("PASS  An agent's pictures and files show in the reply that comes next, and open in a tab with the person's sign-in");
  const unknown = tool({ action: "open", url: site + "/unseen" });
  assert(await sees(".decision"));
  await click(".decision .outline");
  assert.match(await unknown, /declined/i);
  assert(!(await targets()).some((t) => t.url === site + "/unseen"));
  console.log("PASS  Auto asks before opening an unseen URL and respects a decline");
  const opened = await result({ action: "open", url: site + "/report" });
  assert.notEqual(opened.tab, tab.id);
  const other = await js(`chrome.tabs.get(${opened.tab})`);
  assert(!other.active && other.groupId === -1);
  assert.equal((await result({ action: "tabs" })).tabs.length, 4);
  console.log("PASS  A discovered link opened in a background tab, in no group");
  const made = await result({ action: "group", tabs: [tab.id, opened.tab], title: "Release", color: "blue" });
  const group = made.group;
  assert(group >= 0 && await groupOf(tab.id) === group && await groupOf(opened.tab) === group);
  assert.deepEqual((await result({ action: "tabs" })).groups, [{ group, title: "Release", color: "blue" }]);
  assert.equal((await result({ action: "group", tabs: [unrelated.id], group })).group, group);
  assert.equal(await groupOf(unrelated.id), group);
  await result({ action: "group", group, title: "Release work" });
  assert.equal(await js(`chrome.tabGroups.get(${group}).then(g => g.title)`), "Release work");
  await result({ action: "ungroup", tabs: [unrelated.id] });
  assert.equal(await groupOf(unrelated.id), -1);
  const grouped = await result({ action: "tabs" });
  assert(grouped.tabs.find((t) => t.tab === tab.id).group === group && grouped.tabs.find((t) => t.tab === unrelated.id).group === undefined);
  assert.match(await tool({ action: "group", tabs: [bookTab.id] }), /no tab/i);
  assert.match(await tool({ action: "group", tabs: [unrelated.id], group: 2 ** 31 - 2 }), /no group/i);
  assert(await js('!document.querySelector(".decision")'));
  console.log("PASS  Auto grouped, renamed and ungrouped tabs without asking, and never the Agentbook tab");
  const closing = tool({ action: "close", tabs: [extra.id] });
  assert(await sees(".decision"));
  assert((await screen()).includes("Close 1 tab") && (await screen()).includes("Search report"));
  await shot("close");
  await click(".decision .outline");
  assert.match(await closing, /declined/i);
  assert.equal((await js(`chrome.tabs.get(${extra.id})`)).id, extra.id);
  const closed = result({ action: "close", tabs: [extra.id] });
  assert(await sees(".decision"));
  await click(".decision .primary");
  assert.deepEqual((await closed).closed, [extra.id]);
  assert(await until(async () => !(await js("chrome.tabs.query({})")).some((t) => t.id === extra.id)));
  assert.match(await tool({ action: "read", tab: extra.id }), /no tab/i);
  console.log("PASS  Closing a tab asks, and a decline keeps the tab open");
  await choose("Browser", "Manual");
  const manual = result({action:"read", tab:opened.tab});
  assert(await sees(".decision"));
  await click(".decision .primary");
  const again = await manual;
  const button = again.controls.find((c) => c.label === "Preview");
  const approved = result({action:"click", tab:opened.tab, ref:button.ref});
  assert(await sees(".decision"));
  await click(".decision .primary");
  assert((await approved).done);
  const content = (await targets()).find((t) => t.url === site + "/report");
  const background = await attach(content.targetId);
  assert.equal(await background.js('document.querySelector("h1").textContent'), "Preview ready");
  assert.equal(await page.js('document.querySelector("h1").textContent'), "December release");
  console.log("PASS  Manual read and an approved click targeted only the background tab");
  const stale = tool({ ...edit, tab: opened.tab, ref: again.controls.find((c) => c.label === "Draft").ref });
  assert(await sees(".decision"));
  await background.cdp("Page.reload");
  assert(await until(() => background.js('document.querySelector("h1")?.textContent === "December release"')));
  await click(".decision .primary");
  assert.match(await stale, /changed|moved|expired/i);
  assert.equal(await background.js('document.querySelector("textarea").value'), "private-draft");
  console.log("PASS  A same-URL reload invalidates the old document during approval");
  const question = await req("POST", "/api/procs/box-chrome/questions", { body: {
    title: "Which `kind` of example?", kind: "choice", options: ["Release notes", "Search guide"],
    detail: "[The brief](https://example.com/brief) asks for **one**, from accounts/<id>/.",
  } });
  assert.equal(question.status, 200);
  assert(await until(() => js('document.querySelector(".decision")?.innerText.includes("Which kind of example?")')));
  assert.deepEqual(await js(`(() => { const d = document.querySelector(".decision .md"), a = d.querySelector("a"); return [d.innerText, a.textContent, a.href, a.target, d.querySelector("strong").textContent]; })()`),
    ["The brief asks for one, from accounts/<id>/.", "The brief", "https://example.com/brief", "_blank", "one"]);
  await click(".decision .buttons button");
  assert(await until(() => js('!document.querySelector(".decision")')));
  console.log("PASS  The panel answered an Agentbook choice in the same thread");
  // The test agent must consume the answer before ending the turn. An unread
  // answer wakes the session again on the next CLI poll.
  const pending = await req("GET", "/api/procs/box-chrome/events?ack=1");
  assert(pending.events?.some(e => e.event.type === "answer" && e.event.value === "Release notes"));
  await req("POST", "/api/procs/box-chrome/messages", { body: { from: "agent", text: "I checked both tabs and drafted a note about **quoted searches**. The preview is ready in Search report." } });
  await req("POST", "/api/procs/box-chrome/status", { body: { state: "idle", turn: "end" } });
  assert(await sees(".answer"), "reply in the panel");
  assert(await sees(".steps"));
  // The last two on each side of the reply with the files.
  assert.equal(await js('document.querySelectorAll(".chat > .entry > .event").length'), 4);
  await click(".steps summary");
  assert(await js('document.querySelector(".steps").open'));
  await click(".steps summary");
  assert(await until(() => js('!document.querySelector(".progress")'), 20000), await screen());
  await shot("answer");
  await click('[aria-label="New thread"]');
  assert(await sees(".art"));
  assert(await js('document.querySelector(".art").classList.contains("still")'), "drawn once");
  assert.match(await js('document.querySelector(".cp-pick").innerText'), /New thread/);
  await open("Threads");
  assert(await until(() => js(`${menuRows("Threads")}.some(e => e.textContent.includes("December release"))`)));
  assert(await js('[...document.querySelectorAll(".pk-menu .pk-div")].some(e => !e.hidden && /Needs you|Working|Earlier/.test(e.textContent))'));
  await shot("threads");
  await type("[data-pk-q]", "zzz");
  assert(await until(() => js('document.querySelector(".fb-none:not([hidden])")?.textContent === "No thread found."')));
  assert(await js(`${menuRows("Threads")}.every(e => e.hidden)`));
  await type("[data-pk-q]", "december");
  assert(await until(() => js(`${menuRows("Threads")}.filter(e => !e.hidden).length === 1`)));
  await js(`${menuRows("Threads")}.find(e => !e.hidden).click()`);
  assert(await sees(".answer"));
  assert.match(await js('document.querySelector(".cp-pick").innerText'), /December release/);
  console.log("PASS  The thread selector finds a thread by name and brings the real conversation in");

  // By what's in a thread: words of a message, and a pull request's link as the page's address has one.
  await req("POST", "/api/procs/box-chrome/messages", { body: { from: "agent", text: "The fix waits on https://github.com/acme/search/pull/71 for review." } });
  const shown = `${menuRows("Threads")}.filter(e => !e.hidden)`;
  for (const [typed, marked] of [["drafted quoted", "drafted"], ["https://github.com/acme/search/pull/71/files", "/pull/71"]]) {
    await click('[aria-label="New thread"]');
    assert(await sees(".art"));
    await open("Threads");
    await type("[data-pk-q]", typed);
    assert(await until(() => js(`${shown}.length === 1 && ${shown}[0].querySelector(".cp-hit mark")?.textContent === ${JSON.stringify(marked)}`)), typed + ": " + await js('document.querySelector(".pk-menu").innerText'));
    assert(await js('[...document.querySelectorAll(".pk-menu .pk-div")].filter(e => !e.hidden).map(e => e.textContent).join() === "In messages"'));
    await shot(marked === "drafted" ? "threads-words" : "threads-pull");
    await js(`${shown}[0].click()`);
    assert(await sees(".answer"));
    assert.match(await js('document.querySelector(".cp-pick").innerText'), /December release/);
  }
  console.log("PASS  The thread selector finds a thread by a message's words, and by a pull request's link");

  // Another agent with agentbook's tools: its threads are in the list, and one it starts here has the window's tabs.
  const run = "cron_water09_20261006_080000";
  const ran = Date.now() / 1000;
  hermes.db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES (?, 'cron', 'Water the plants', ?, ?, ?)").run(run, ran, ran, app.project);
  for (const [role, text] of [["user", "Remind me to water the plants"], ["assistant", "Water the ferns today."]]) hermes.db.prepare("INSERT INTO messages (session_id, role, content, timestamp, finish_reason) VALUES (?, ?, ?, ?, 'stop')").run(run, role, text, ran);
  const jobRun = async () => (await req("GET", "/api/sessions/" + run, { cookie })) as Json;
  assert(await until(async () => (await jobRun()).cron?.name === "Water the plants", 20000), "agentbook has the job's run: " + JSON.stringify(await jobRun()).slice(0, 600));
  await click('[aria-label="New thread"]');
  assert(await sees(".art"));
  await open("Threads");
  assert(await until(() => js(`${menuRows("Threads")}.some(e => e.textContent.includes("Fix the login test"))`)), "Hermes's thread is listed: " + await js('document.querySelector(".pk-menu").innerText'));
  assert(await js(`!${menuRows("Threads")}.some(e => e.textContent.includes("Water the plants"))`), "and a scheduled job's run isn't");
  await shot("threads-hermes");
  await click(chip("Threads"));
  await choose("Agent", "Hermes");
  await choose("Browser", "Auto");
  await type("ab-box", "Compare the pages. One waits.");
  await click(".compose-send:not(.cp-stop)");
  const asked = await until(async () => (await req("GET", "/api/browser", { cookie })).threads?.find((t) => t.agent === "hermes" && t.state === "working"), 20000);
  assert(asked, "Hermes started a thread: " + await screen());
  assert(await threadIn(30000), await screen());
  const hermesTabs = await until(async () => { const r = await result({ action: "tabs" }, "hermes:" + asked.id); return r.tabs.length && r; }, 20000);
  assert(hermesTabs?.tabs.some((t) => t.tab === tab.id && t.url === site + "/notes"), "Hermes sees the window's tabs: " + await tool({ action: "tabs" }, "hermes:" + asked.id));
  assert.match((await result({ action: "read", tab: tab.id }, "hermes:" + asked.id)).text, /December release/);
  assert(await until(async () => /no chrome connected|no side panel (is )?open/i.test(await tool({ action: "tabs" })), 20000), "and the thread that had the panel before doesn't");
  await shot("hermes");
  await type("ab-box", "Go on");
  await click(".compose-send:not(.cp-stop)");
  assert(await sees(".answer", 30000), await screen());
  assert(await until(async () => /no chrome connected|no side panel (is )?open/i.test(await tool({ action: "tabs" }, "hermes:" + asked.id)), 20000), "the turn's end is the browser's");
  console.log("PASS  Hermes's threads are in the panel, without its scheduled jobs' runs, and one started there reads the window's tabs until its turn ends");
  await choose("Threads", "December release");
  assert(await sees(".answer"));

  // With a pull request in front, its threads come first and nothing is typed. The tab is offline: the address is all
  // the panel goes by.
  const pull = await openTab();
  await pull.cdp("Network.enable");
  await pull.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await pull.cdp("Page.navigate", { url: "https://github.com/acme/search/pull/71/files?w=1" });
  const pullTab = await until(() => js('chrome.tabs.query({}).then(all => all.find(t => t.url.startsWith("https://github.com/"))?.id)'), 20000);
  const own_ = { js, cdp };
  ({ js, cdp } = await openOn(pullTab, pull));
  assert(await sees(".compose"), await screen());
  assert.match(await js('document.querySelector(".cp-pick").innerText'), /New thread/, "another tab's panel starts a thread of its own");
  await choose("Threads", "December release");
  assert(await until(async () => (await asks()).endsWith(" about github.com"), 20000), await asks());
  const heads = () => js('[...document.querySelectorAll(".pk-menu .pk-div")].filter(e => !e.hidden).map(e => e.textContent).join()');
  await open("Threads");
  assert(await until(async () => /^Pull request #71\b/.test(await heads()), 20000), "its threads first: " + await heads());
  assert(await js(`${shown}[1].textContent.includes("December release") && ${shown}[1].querySelector(".cp-hit mark")?.textContent === "/pull/71"`), await js('document.querySelector(".pk-menu").innerText'));
  assert.equal(await js(`${shown}.filter(e => e.textContent.includes("December release")).length`), 1, "listed once");
  await shot("threads-on-pull");
  ({ js, cdp } = own_);
  await front(tab.id);
  await open("Threads");
  assert(await until(async () => !(await heads()).includes("Pull request")), "another page: " + await heads());
  await click(chip("Threads"));
  await js('chrome.tabs.query({}).then(all => chrome.tabs.remove(all.find(t => t.url.startsWith("https://github.com/")).id))');
  console.log("PASS  On a pull request's page, the list starts with its threads");

  // The real web picker changes the paired account's edition. Keep the thread
  // and an unsent draft in the panel while the settings page changes.
  await agentbook.js('location.hash = "#/people/oscar/settings"');
  const appearance = "#set-appearance";
  assert(await until(() => agentbook.js(`!!document.querySelector("${appearance} .theme-tiles")`)));
  const pick = async (kind: "theme-tiles" | "theme-pick", id: string) => {
    assert(await agentbook.js(`(() => {
      const b = document.querySelector('${appearance} .${kind} button[value="${id}"]');
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`), "Appearance " + id);
  };
  const mode = (id: string) => js(`(document.documentElement.dataset.theme || "system") === "${id}"`);
  const unsent = "Add an example with two words.";
  await type("ab-box", unsent);
  for (const id of THEMES) {
    await pick("theme-tiles", id);
    assert(await until(() => edition(id), 20000), "Live theme " + id);
    const e = findEdition(id);
    for (const scheme of ["light", "dark"]) {
      await pick("theme-pick", scheme);
      assert(await until(() => mode(scheme), 20000), "Live color mode " + scheme);
      const family = e?.font.body || "Geist";
      assert(await js(`document.fonts.load('16px "${family}"').then(fonts => fonts.length > 0)`), family);
      await js("document.fonts.ready.then(() => true)");
      const shown = await js(`(() => {
        const root = getComputedStyle(document.documentElement);
        const css = (selector) => getComputedStyle(document.querySelector(selector));
        const kit = document.querySelector("main .ab-kit");
        const box = css(".compose .text-box").backgroundColor;
        return { icon: document.querySelector('link[rel="icon"]').href, kit: kit.dataset.edition || "original", box, draft: document.querySelector("ab-box").value,
          font: css(".answer").fontFamily, color: root.getPropertyValue("--ab-top").trim(),
          chip: css(".compose .opt").fontFamily, fits: document.body.scrollWidth <= innerWidth };
      })()`);
      assert(shown.icon.endsWith("/icons/" + id + ".png") && shown.kit === id && shown.fits, JSON.stringify(shown));
      assert(shown.chip.includes(family), shown.chip);
      assert.equal(shown.draft, unsent);
      assert(shown.font.includes(family), shown.font);
      if (e) {
        assert.equal(shown.color, tokens(e, scheme === "dark")["ab-top"]);
      }
      await shot("theme-" + id + "-" + scheme);
    }
  }
  await pick("theme-pick", "system");
  await pick("theme-tiles", "slip");
  assert(await until(async () => await edition("slip") && await mode("system"), 20000));
  await type("ab-box", "");
  console.log("PASS  All account themes and color modes update in place with the reply and draft intact");
  await choose("Browser", "Auto");
  await page.cdp("Page.bringToFront");
  assert(await enabled("Point to page"), await screen());
  await click('[aria-label="Point to page"]');
  await choose("Frame", "Frame 1");
  await pickWidget(tab.id, page);
  const followup = "Add an example to the draft.";
  await type("ab-box", followup);
  await click(".compose-send:not(.cp-stop)");
  if (!await until(() => js('!document.querySelector("ab-box").value'), 20000)) throw new Error("Reply failed: " + await screen());
  const onWidget = (await result({ action: "tabs" })).tabs.find(t => t.tab === tab.id).selected;
  assert(onWidget?.frame && onWidget.label === "Widget controls");
  assert((await result({ action: "highlight", tab: tab.id, frame: onWidget.frame, ref: onWidget.ref })).done);
  console.log("PASS  Frame 1 in the pointing row shared a real mouse selection in the embedded document");
  await allowed({ action: "read", tab: opened.tab });
  const notes = await result({ action: "read", tab: tab.id });
  assert(await js('!document.querySelector(".decision")'), "the panel's own tab doesn't ask after rejoining");
  assert(await signedCount() > launchCount, "the passkey also signed the reply");
  const nextDraft = notes.controls.find((c) => c.label === "Draft").ref;
  const pendingWrite = tool({ ...edit, ref: nextDraft, text: 'Search now matches exact phrases in quotes. Try “release notes” to find both words together.' });
  assert(await sees(".decision"));
  await shot("preview");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 660, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await shot("narrow");
  assert(await js('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".cp-top, .decision, .compose")].every(e => e.scrollWidth <= e.clientWidth)'));
  await click(".cp-stop");
  assert.match(await pendingWrite, /disconnect|closed|declined/i);
  assert.equal(await page.js('document.querySelector("textarea").value'), edit.text);
  console.log("PASS  Follow-up in the original thread, narrow panel and Stop during approval");
  assert(await until(() => js('!document.querySelector(".decision")')));
  const pinned = await js(`chrome.tabs.update(${unrelated.id}, {pinned:true, active:true})`);
  await click('[aria-label="New thread"]');
  assert(await sees(".art"));
  assert(await until(() => js(`document.querySelector("ab-box").dataset.ph === ${JSON.stringify("Ask about " + new URL(site).host)}`)));
  await choose("Agent", "Codex");
  await setAccess("ask");
  await open("Workspace");
  await shot("workspaces");
  assert(await js(`${menuRows("Workspace")}.some(e => e.textContent.includes("Add a workspace"))`));
  await js(`${menuRows("Workspace")}.find(e => e.getAttribute("aria-checked") === "true").click()`);
  await js(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(["quoted phrases"], "search-notes.txt", {type: "text/plain"}));
    data.items.add(new File([Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0))], "results.png", {type: "image/png"}));
    document.querySelector("ab-box").dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}));
  })()`);
  assert(await sees('[aria-label="Remove search-notes.txt"]'));
  await shot("attached");
  // The app's own box: @ lists the person's docs and tasks, and a pick is a chip in the words.
  await js('document.querySelector("ab-box").focus()');
  const key_ = async (key: string) => { for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: key === "Enter" ? 13 : 27 }); };
  const write = (text: string) => cdp("Input.insertText", { text });
  const offered = () => js('[...document.querySelectorAll(".ab-kit .mention-pop .mp-name")].map(e => e.innerText).join(" | ")');
  await write("Read the heading for @");
  assert(await sees(".ab-kit .mention-pop .mp-row", 20000), "the @ list");
  await shot("mentions");
  assert(await js('(() => { const r = document.querySelector(".mention-pop").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()'), "the list fits the panel");
  const names = await offered();
  for (const name of ["Release checklist", "Ship the search fix", "December release", "Claude"]) assert(names.includes(name), name + " in " + names);
  await write("checkl");
  assert(await until(async () => /^Release checklist/.test(await offered())), await offered());
  await key_("Enter");
  assert(await sees(`ab-box .mchip[data-ref="note:${doc.id}"]`, 20000), "the doc is a chip");
  await write("and @search fix");
  assert(await until(async () => /^Ship the search fix/.test(await offered())), await offered());
  await click(".mention-pop .mp-row");
  assert(await sees(`ab-box .mchip[data-ref="task:${todo.id}"]`, 20000), "and so is the task");
  await write("with @be");
  assert(await until(async () => /^bea$/i.test(await offered())), await offered());
  await key_("Enter");
  assert(await sees('ab-box .mchip--person[data-ref="bea"] img[src^="data:"]', 20000), "and a contact, with their picture");
  assert(await until(() => js('document.querySelector("ab-box .mchip--person img").naturalWidth > 0')), "which loads");
  await write("and @cato ");
  assert.equal(await js('document.querySelectorAll("ab-box .mchip--person").length'), 1, "someone who isn't a contact stays text");
  await write("and hold across reconnect.");
  const said = await js('document.querySelector("ab-box").value');
  assert.equal(said, `Read the heading for @note:${doc.id} and @task:${todo.id} with @bea and @cato and hold across reconnect.`);
  assert.equal(await js('getComputedStyle(document.querySelector("ab-box .mchip")).display'), "inline-flex", "drawn as the app draws one");
  await shot("named");
  await click(".compose-send:not(.cp-stop)");
  if (!await threadIn(15000)) throw new Error("Codex launch failed: " + await screen());
  assert(await js('!document.querySelector(".staged")'), "the file went with the message");
  const proc = "codex:th-new-1";
  const started = fs.readFileSync(codexLog, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Json);
  assert(started.some((c) => c.method === "thread/start" && c.params.approvalPolicy === "untrusted"), "started in Ask");
  assert(started.some((c) => c.method === "turn/start" && JSON.stringify(c.params.input).includes("search-notes.txt")), "with the pasted file");
  assert(started.some((c) => c.method === "turn/start" && JSON.stringify(c.params.input).includes("@note:" + doc.id)), "and the names");
  assert(await until(() => js('[...document.querySelectorAll(".user .mchip")].map(e => e.innerText.trim()).join()').then((t) => /Release checklist,.*Ship the search fix/s.test(t)), 20000), "the names show in the message: " + await screen());
  assert(!(await screen()).includes("@note:") && !(await screen()).includes("@task:"), await screen());
  const { task: put } = await req("GET", "/api/tasks/" + todo.id, { cookie });
  assert(put.sent?.length || put.posts?.length, "the thread is on the task");
  assert(await js('!!document.querySelector(".user .mchip--person img[src^=\'data:\']")'), "the contact too");
  // A panel behind another tab asks for no picture: its own tab in front, then back.
  await js(`chrome.tabs.update(${tab.id}, {active: true}).then(() => 1)`);
  assert(await until(() => js("!document.hidden")));
  assert(await until(() => js('document.querySelector(".user .cover img")?.naturalWidth === 512')), "and the picture sent: " + await screen());
  await shot("sent-files");
  await js(`chrome.tabs.update(${pinned.id}, {active: true}).then(() => 1)`);
  assert.match(await js('document.querySelector(".user").innerText'), /search-notes\.txt/);
  assert(!/Attached files/.test(await screen()), await screen());
  const about = JSON.stringify(started.find((c) => c.method === "turn/start").params.input);
  assert(/@bea: /.test(about) && !/@cato: /.test(about), "the agent is told who the contact is: " + about);
  assert.equal((await req("GET", "/api/sessions/th-new-1", { cookie: bea })).status, 404, "and the contact doesn't see the thread");
  console.log("PASS  @ in the app's own box names a doc, a task and a contact, and all show by name in the message");
  assert.equal(await accessNow(), "ask");
  const signatures = await signedCount();
  await setAccess("auto");
  const picked = async () => (await req("GET", "/api/sessions/th-new-1", { cookie })) as Json;
  assert.equal(await picturesOf(fileIds[0], (await picked()).id), "404 application/json", "not another thread's picture");
  assert(await until(async () => { const s = await picked(); return (s.mode_pick || s.mode) === "auto"; }), JSON.stringify(await picked()).slice(0, 600) + await screen());
  assert(await until(async () => await accessNow() === "auto"), await accessNow());
  assert(await signedCount() > signatures, "the passkey signed the switch");
  console.log("PASS  A thread started in the mode picked, with a pasted file, and switched modes from the box");
  const own = await result({ action: "tabs" }, proc);
  assert.deepEqual(own.tabs.map((t) => t.tab).sort(), [tab.id, opened.tab, pinned.id].sort());
  assert(own.tabs.some((t) => t.tab === pinned.id && t.pinned) && own.tabs.filter((t) => t.active).map((t) => t.tab).join() === String(tab.id), "active is the panel's own tab");
  assert.equal(own.groups[0]?.title, "Release work");
  const codexRead = await allowed({ action: "read", tab: pinned.id }, proc);
  assert(codexRead.text.includes("Three fixes for search"));
  assert(codexRead.controls.some((c) => c.link === site + "/report"));
  assert.match(await tool({ action: "read", tab: pinned.id }), /no chrome connected|no side panel (is )?open/i);
  assert(fs.readFileSync(codexLog, "utf8").includes("ab_browser"));
  console.log("PASS  The Codex driver opened a separate thread with every tab, a pinned one too, and the previous thread lost the browser");
  const declineOldLink = async () => {
    const reopen = tool({ action: "open", url: site + "/report" }, proc);
    assert(await sees(".decision", 20000));
    await click(".decision .outline");
    assert.match(await reopen, /declined/i);
  };
  await js(`chrome.tabs.reload(${pinned.id})`);
  assert(await until(() => js(`chrome.tabs.get(${pinned.id}).then(t => t.status === "complete")`)));
  await declineOldLink();
  assert((await allowed({ action: "read", tab: pinned.id }, proc)).controls.some((c) => c.link === site + "/report"));
  console.log("PASS  Reloading a page invalidates previously discovered links");
  fs.writeFileSync(codexLog + ".release", "");
  assert(await sees(".answer"));
  fs.unlinkSync(codexLog + ".release");
  await front(tab.id);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 370, height: 780, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  // An archived thread is found too, and read. A message brings the thread back, and the browser goes with it.
  const archived = async () => (await req("GET", "/api/sessions/th-new-1", { cookie })).archived;
  assert.equal((await req("POST", "/api/sessions/th-new-1/flag", { cookie, body: { archived: true } })).status, 200);
  assert.equal(await archived(), true);
  await click('[aria-label="New thread"]');
  assert(await sees(".art"));
  await open("Threads");
  assert(await until(() => js(`${menuRows("Threads")}.length > 1 && !${menuRows("Threads")}.some(e => e.dataset.pkValue === "th-new-1")`)), "an archived thread isn't in the list: " + await js('document.querySelector(".pk-menu").innerText'));
  await type("[data-pk-q]", "across reconnect");
  assert(await until(() => js(`${shown}.length === 1 && !!${shown}[0].querySelector('.cp-arch[aria-label="Archived"]')`)), await js('document.querySelector(".pk-menu").innerText'));
  await shot("threads-archived");
  await js(`${shown}[0].click()`);
  assert(await sees(".answer"), await screen());
  assert.equal(await archived(), true, "reading leaves the thread archived");
  await type("ab-box", "Is the heading right? Look, and hold across reconnect.");
  await click(".compose-send:not(.cp-stop)");
  assert(await until(async () => !await archived(), 20000), "a message brings the thread back: " + await screen());
  assert(await until(async () => (await tool({ action: "tabs" }, proc)).startsWith("Untrusted browser data."), 20000), "with the browser: " + await screen());
  assert(!(await screen()).includes("private thread"), await screen());
  console.log("PASS  An archived thread is found and read, and a message brings the thread back with the browser");
  fs.writeFileSync(codexLog + ".release", "");
  assert(await until(() => js('!document.querySelector(".cp-stop")'), 20000), await screen());
  fs.unlinkSync(codexLog + ".release");
  await click('[aria-label="New thread"]');
  assert(await sees(".art"));
  await choose("Agent", "Codex");
  await choose("Browser", "Unattended");
  await type("ab-box", "Filter by search, expand the details and hold across reconnect.");
  await click(".compose-send:not(.cp-stop)");
  assert(await sees(".confirm-run"));
  assert((await screen()).includes("10 min") && (await screen()).includes("40 actions") && (await screen()).includes(new URL(site).host));
  await shot("confirm-run");
  await click('.confirm-run [aria-label="Close"]');
  assert.equal(await js('document.querySelector("ab-box").value'), "Filter by search, expand the details and hold across reconnect.");
  assert.equal(await js('chrome.action.getBadgeText({})'), "");
  await click(".compose-send:not(.cp-stop)");
  assert(await sees(".confirm-run"));
  await js(`chrome.tabs.reload(${pinned.id})`);
  assert(await until(() => js(`chrome.tabs.get(${pinned.id}).then(t => t.status === "complete")`)));
  await click(".confirm-run .primary");
  assert(await sees(".error", 20000), await screen());
  assert.equal(await js('chrome.action.getBadgeText({})'), "");
  console.log("PASS  A page reload voided the confirmation before the run could start");
  await click(".compose-send:not(.cp-stop)");
  assert(await sees(".confirm-run"));
  await click(".confirm-run .primary");
  if (!await sees(".run-bar", 20000)) throw new Error("Start failed: " + await screen());
  if (!await threadIn(11000)) throw new Error("Worker launch failed: " + await screen());
  const away = "codex:th-new-2";
  const limited = await result({ action: "tabs" }, away);
  assert.deepEqual(limited.tabs.map(t => t.tab).sort(), [tab.id, opened.tab, pinned.id].sort());
  assert(limited.mode === "Unattended" && limited.remaining === 39);
  assert.equal(await js('chrome.action.getBadgeText({})'), "ON");
  console.log("PASS  Explicit confirmation launched a signed, time-limited unattended Codex turn");
  const late = await js(`chrome.tabs.create({url: ${JSON.stringify(site + "/added-later")}, active:false})`);
  await js(`chrome.tabs.group({tabIds:[${late.id}], groupId:${group}})`);
  assert.deepEqual((await result({action:"tabs"}, away)).tabs.map(t=>t.tab).sort(), [tab.id, opened.tab, pinned.id].sort());
  assert.match(await tool({action:"read",tab:late.id},away), /no tab/i);
  assert.match(await tool({action:"group",tabs:[late.id]},away), /no tab/i);
  assert.match(await tool({action:"screenshot",tab:pinned.id},away), /preview/i);
  assert.match(await tool({action:"open",url:widget + "/other"},away), /approval/i);
  assert.match(await tool({action:"close",tabs:[opened.tab]},away), /approval/i);
  await result({ action: "ungroup", tabs: [opened.tab] }, away);
  assert.equal(await groupOf(opened.tab), -1);
  console.log("PASS  Unattended: tab groups, but no automatic screenshots, new sites, closing or a tab opened later");
  await closePanel();
  const remote = async () => result({action:"read",tab:pinned.id},away);
  const live = await remote();
  const getRef = (name: string) => live.controls.find(c => c.label === name).ref;
  const fillFilter = { action:"fill", tab:pinned.id, ref:getRef("Filter"), text:"search" };
  assert((await result(fillFilter,away)).done);
  const expand = {action:"click", tab:pinned.id, ref:getRef("Show more")};
  assert((await result(expand,away)).done);
  assert((await remote()).text.includes("All results"));
  assert.match(await tool({...fillFilter,text:"overwritten"},away), /approval/i);
  assert.match(await tool({...expand,ref:getRef("Confirm purchase")},away), /approval/i);
  assert.match(await tool({action:"open",url:site+"/delete"},away), /approval/i);
  const managed = await result({action:"open",url:site+"/report"}, away);
  assert((await result({action:"read",tab:managed.tab},away)).text.includes("Three fixes"));
  assert.deepEqual((await result({action:"tabs"},away)).tabs.map(t=>t.tab).sort(), [tab.id, opened.tab, pinned.id, managed.tab].sort());
  console.log("PASS  With the sidebar closed, the worker read, typed, expanded and opened a known link but refused payment and replacement");
  for (const url of [widget + "/outside", site + "/report"]) {
    await w.js(`chrome.tabs.update(${managed.tab}, {url:${JSON.stringify(url)}})`);
    assert(await until(() => w.js(`chrome.tabs.get(${managed.tab}).then(t => t.status === "complete" && t.url === ${JSON.stringify(url)})`)));
    assert.deepEqual((await result({ action: "tabs" }, away)).tabs.map(t => t.tab).sort(), [tab.id, opened.tab, pinned.id].sort());
    assert.match(await tool({ action: "read", tab: managed.tab }, away), /no tab/i);
  }
  console.log("PASS  Navigating a tab off site and back permanently revoked access for the run");
  ({ js, cdp } = await openOn(tab.id, page));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 370, height: 780, deviceScaleFactor: 1, mobile: false });
  assert(await sees(".run-bar"));
  assert(await threadIn(30000));
  assert(await sees(".event"));
  await sleep(300);
  await shot("running");
  fs.writeFileSync(codexLog + ".release", "");
  assert(await until(() => js('!document.querySelector(".run-bar")'), 20000), await screen());
  assert(await sees(".answer"));
  assert.equal(await js('chrome.action.getBadgeText({})'), "");
  assert.match(await tool(fillFilter,away), /no chrome connected|no side panel (is )?open/i);
  assert.equal(await browserNow(), "Browser: Auto");
  console.log("PASS  The reopened panel rejoined the task and the grant ended with the turn");
  // The turn is over, as the hub has it. The panel says so too, but only while it's in front: behind another tab it
  // follows nothing, and shows what it last heard (use-thread.ts).
  const atRest = async () => assert(await until(async () => (await req("GET", "/api/sessions/th-new-2", { cookie })).busy === false, 20000), await screen());
  const runAgain = async (message: string) => {
    await atRest();
    assert(await until(() => js('!!document.querySelector(".compose-send:not(.cp-stop)") && !document.querySelector(".cp-stop,.run-bar")'), 20000), await screen());
    await choose("Browser", "Unattended");
    await type("ab-box", message);
    await click(".compose-send:not(.cp-stop)");
    assert(await sees(".confirm-run", 20000), await screen());
    await click(".confirm-run .primary");
    if (!await sees(".run-bar", 20000)) throw new Error("Follow-up failed: " + await screen());
    const listing = await result({ action: "tabs" }, away);
    assert.equal(listing.mode, "Unattended");
    return listing;
  };
  const ended = async () => {
    assert(await until(() => js('!document.querySelector(".run-bar")'), 20000), await screen());
    assert.equal(await js('chrome.action.getBadgeText({})'), "");
    const lateRead = { action: "read", tab: pinned.id };
    // The first request can meet the close in flight. Neither gets any data.
    assert.match(await tool(lateRead, away), /no chrome connected|no side panel (is )?open|disconnected/i);
    assert.match(await tool(lateRead, away), /no chrome connected|no side panel (is )?open/i);
    assert.equal(await js('document.querySelector("ab-box")?.value'), "");
  };
  const nextRun = await runAgain("Check the slow filter.");
  assert.deepEqual(nextRun.tabs.map(t => t.tab).sort(), [tab.id, opened.tab, pinned.id, late.id, managed.tab].sort());
  await remote();
  await click(".run-bar button");
  await ended();
  console.log("PASS  Stop in a reopened panel revoked access during an unattended follow-up");
  await atRest();
  // Stop before the hub has said which thread took the message: the agent is stopped once it has.
  const interrupts = () => fs.readFileSync(codexLog, "utf8").split("\n").filter(l => l.includes('"turn/interrupt"') && l.includes("th-new-2")).length;
  const interrupted = interrupts();
  await w.js(`{ const real = fetch; globalThis.fetch = async (...a) => {
    const r = await real(...a);
    if (String(a[1]?.body).includes('"op":"say"')) { globalThis.fetch = real; await new Promise(done => setTimeout(done, 2000)); }
    return r;
  }; }`);
  await choose("Browser", "Unattended");
  await type("ab-box", "Compare the slow pages.");
  await click(".compose-send:not(.cp-stop)");
  assert(await sees(".confirm-run", 20000), await screen());
  await click(".confirm-run .primary");
  assert(await sees(".run-bar", 20000), await screen());
  await click(".run-bar button");
  await ended();
  assert(await until(async () => interrupts() > interrupted, 20000), "Codex was never told to stop: " + await screen());
  console.log("PASS  Stop while an unattended run was only starting stopped the agent too");
  await runAgain("Watch the slow results.");
  await js(`chrome.tabs.update(${pinned.id},{active:true})`);
  await remote();
  const copies = (await targets()).filter(t => t.url === site + "/private");
  let stoppedByPage = false;
  for (const t of copies) {
    const active = await attach(t.targetId);
    if (!await active.js('!document.hidden')) continue;
    const point = await active.js('(()=>{const r=document.documentElement.lastElementChild.getBoundingClientRect();return {x:r.right-28,y:r.top+r.height/2}})()');
    for (const type of ["mousePressed","mouseReleased"]) await active.cdp("Input.dispatchMouseEvent", { type, ...point, button:"left", clickCount:1 });
    stoppedByPage = true;
    break;
  }
  assert(stoppedByPage);
  await ended();
  await front(tab.id);
  console.log("PASS  The page's Stop control ended browser access without using a panel button");
  const stopOtherWork = async () => {
    if (await sees(".cp-stop", 1500)) await click(".cp-stop");
    assert(await until(() => js('!!document.querySelector(".compose-send:not(.cp-stop)") && !document.querySelector(".cp-stop")'), 20000));
  };
  const capped = await runAgain("Check the slow report up to the action limit.");
  for (let i = capped.remaining - 1; i >= 0; i--) {
    const info = await result({ action: "tabs" }, away);
    assert.equal(info.remaining, i);
  }
  await ended();
  assert((await screen()).includes("limit reached"));
  console.log("PASS  The worker released the channel at 40 actions and rejected a late read");
  await stopOtherWork();
  await atRest();

  // Transfer the approved selection and JPEG from the panel to the worker.
  const trialUrl = site + "/notes-trial";
  await js(`chrome.tabs.update(${tab.id},{active:true,url:${JSON.stringify(trialUrl)}})`);
  const trial = await until(async () => (await targets()).find(t => t.url === trialUrl));
  assert(trial);
  const view = await attach(trial.targetId);
  assert(await until(() => view.js('document.readyState === "complete" && !!document.querySelector("iframe")')));
  assert(await enabled("Point to page"), await screen());
  await click('[aria-label="Point to page"]');
  await choose("Frame", "Frame 1");
  await pickWidget(tab.id, view);
  assert(await enabled("Screenshot"));
  await click('[aria-label="Screenshot"]');
  assert(await sees(".shot"));
  assert(await sees(".shot img, .shot [role=alert]"));
  if ((await screen()).includes("to preview")) {
    await view.cdp("Page.bringToFront");
    for (const type of ["rawKeyDown", "keyUp"]) await view.cdp("Input.dispatchKeyEvent", {
      type, modifiers: 9, key: "V", code: "KeyV", windowsVirtualKeyCode: 86, nativeVirtualKeyCode: 9,
    });
  }
  assert(await sees(".shot img", 20000), await screen());
  const approvedJpeg = await js('document.querySelector(".shot img").src.split(",")[1]');
  await click(".shot .primary");
  assert(await sees('[aria-label="Remove screenshot"]'));
  const combined = (await runAgain("Review the chart and check the slow widget.")).tabs.find(t => t.tab === tab.id);
  assert(combined.screenshotReady && combined.selected?.frame && combined.selected.label === "Widget controls");
  const shotCommand = { action: "screenshot", tab: tab.id };
  assert.equal((await mcp(shotCommand, away)).result?.content?.[1]?.data, approvedJpeg);
  assert.match(await tool(shotCommand, away), /preview/i);
  const inWidget = { action: "read", tab: tab.id, frame: combined.selected.frame };
  assert((await result(inWidget, away)).text.includes("Widget controls"));
  await view.js('new Promise(resolve=>{const f=document.querySelector("iframe");f.onload=()=>resolve(true);f.src=f.src})');
  assert.match(await tool(inWidget, away), /frame changed/i);
  const fresh = (await result({ action: "frames", tab: tab.id }, away)).frames[0];
  assert(fresh.frame !== combined.selected.frame);
  assert((await result({ ...inWidget, frame: fresh.frame }, away)).text.includes("Widget controls"));
  await click(".run-bar button");
  await ended();
  await view.detach();
  console.log("PASS  An unattended run accepted exactly one reviewed JPEG, and a frame reload took fresh handles");

  if (process.env.AGENTBOOK_TEST_RUN_EXPIRY) {
    const expiring = await runAgain("Read the slow report while I step away.");
    const deadline = Date.parse(expiring.expires);
    assert(deadline - Date.now() > 570_000 && deadline - Date.now() <= 600_000);
    await closePanel();
    // No signed-in tab, panel or debugger can keep the MV3 worker awake.
    await agentbook.cdp("Page.close");
    await w.detach();
    await sleep(45000);
    assert((await remote()).text.includes("Three fixes"));
    console.log("PASS  A worker without a debugger still served the thread after 45 seconds in the background");
    await sleep(Math.max(0, deadline - Date.now() - 14_000));
    assert((await remote()).text.includes("Three fixes"));
    await sleep(Math.max(0, deadline - Date.now() + 1000));
    assert(await until(() => opener.js('chrome.action.getBadgeText({}).then(b=>!b)'), 20000));
    assert.match(await tool({action:"read",tab:pinned.id},away), /no chrome connected|no side panel (is )?open/i);
    console.log("PASS  The background session survived nine minutes and expired after ten with the sidebar closed");
    await page.cdp("Page.bringToFront");
    assert.equal(await opener.js(`chrome.sidePanel.open({tabId: ${tab.id}}).then(() => "opened", e => e.message)`), "opened");
    const after = await until(() => panelOn(tab.id), 20000);
    assert(after);
    ({ js, cdp } = await attach(after.targetId));
    assert(await sees(".compose"));
  } else {
    await js(`chrome.tabs.remove([${opened.tab}, ${late.id}, ${managed.tab}])`);
    const last = await runAgain("Read the slow report until I close the tabs.");
    assert.deepEqual(last.tabs.map(t => t.tab).sort(), [tab.id, pinned.id].sort());
    await js(`chrome.tabs.remove(${pinned.id})`);
    await page.cdp("Page.navigate", { url: widget + "/outside" });
    await ended();
    assert((await screen()).includes("No approved tabs left"));
    await stopOtherWork();
    console.log("PASS  Closing one tab and leaving the site on the other stopped an unattended turn's browser access");
    await page.cdp("Page.navigate", { url: site + "/notes" });
    assert(await until(() => page.js('document.title === "Release notes"')));
  }
  // Reopen the panel from saved state without a web sign-in.
  if (!process.env.AGENTBOOK_TEST_RUN_EXPIRY) {
    await pick("theme-pick", "dark");
    assert(await until(() => mode("dark"), 20000));
    await agentbook.cdp("Page.close");
  }
  const hubTabs = () => js(`chrome.tabs.query({}).then(list=>list.filter(t=>t.url?.startsWith(${JSON.stringify(origin+"/")})).length)`);
  assert(await until(async () => await hubTabs() === 0));
  await cdp("Page.reload");
  await sleep(350);
  assert(await sees(".compose"), await screen());
  assert(await sees(".answer"), "the tab's own thread is back");
  assert(!/New thread|December release/.test(await js('document.querySelector(".cp-pick").innerText')), await screen());
  await choose("Threads", "December release");
  assert(await sees(".answer"));
  assert.equal(await hubTabs(), 0);
  assert(await until(() => edition("slip")));
  if (!process.env.AGENTBOOK_TEST_RUN_EXPIRY) assert(await until(() => mode("dark"), 3000));
  assert.equal((await req("POST", "/api/me/prefs", { cookie, body: { theme: "courier" } })).status, 200);
  assert(await until(() => edition("courier"), 20000));
  assert.equal(await hubTabs(), 0);
  console.log("PASS  The paired profile follows account changes with every Agentbook tab closed");
  assert.equal(await js('chrome.storage.local.get("connection").then(x=>x.connection?.id)'), profileId);
  console.log("PASS  Without a hub tab, the reopened panel restored its own profile and live thread");
  await choose("Account", "Disconnect");
  assert(await sees("#origin"));
  assert(await until(() => js('chrome.storage.local.get(["origin","appearance","always"]).then(x => !x.origin && !x.appearance && !x.always)')));
  assert(await until(() => edition("slip")));
  assert.match(await tool({ ...edit, text: "After disconnect" }), /no chrome connected|no side panel (is )?open/i);
  assert.notEqual(await page.js('document.querySelector("textarea").value'), "After disconnect");
  console.log("PASS  Disconnect forgets the address and keeps a late edit out");
  // Opening from a signed-in tab discovers the account without enrolling.
  const authPage = await openTab();
  await authPage.cdp("Page.navigate", { url: origin + "/#/threads" });
  assert(await until(() => authPage.js('!!document.querySelector("[data-view]")')));
  const authTab = await js(`chrome.tabs.query({}).then(all => all.find(t => t.url.startsWith(${JSON.stringify(origin)})).id)`);
  ({ js, cdp } = await openOn(authTab, authPage));
  assert(await sees(".connect .address"), await screen());
  assert.match(await screen(), /Continue as @oscar/);
  assert.equal((await req("GET", "/api/browsers", { cookie })).browsers.length, 0);
  console.log("PASS  Opening on Agentbook offers the active account without creating a profile");

  // The phone is paired to a different account. Chrome must show that name
  // and wait for confirmation even though the web page is signed in as Oscar.
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie;
  const device = makePasskey(-7, "Test iPhone");
  const phoneSite = { origin, rpId: "localhost" };
  const phonePost = async (path: string, body: object, session = "") => {
    const res = await fetch(origin + path, {
      method: "POST", headers: { origin, "content-type": "application/json", ...(session ? { cookie: session } : {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json() as Json;
    assert.equal(res.status, 200, path + " " + data.error);
    return data;
  };
  const fromLink = (s: string) => JSON.parse(Buffer.from(s.split("#v1.")[1], "base64url").toString());
  const enrollPhone = await phonePost("/api/phones/pair", { origin }, alice);
  const phoneCode = fromLink(enrollPhone.link).c;
  const claimed = await phonePost("/api/auth/phone/claim", {
    code: phoneCode, platform: "ios", name: "iPhone", key: device.record,
    sig: signPayload(device, { v: 1, kind: "phone.pair", code: phoneCode }, phoneSite),
  });
  await phonePost("/api/phones/pair/" + enrollPhone.id + "/approve", {}, alice);
  const session = await phonePost("/api/auth/phone/poll", { poll: claimed.poll });
  const phoneCookie = "agentbook_session=" + session.session.token;
  // Observe the fixture's QR response, then compare every rendered module.
  // No token or QR link is exposed by a debug hook in the extension.
  await js(`(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const r = await send(...args);
      if (r.url.endsWith("/api/chrome")) {
        const response = await r.clone().json();
        if (response.link) { window.pairLink = response.link; window.fetch = send; }
      }
      return r;
    };
  })()`);
  await click(".connect .outline");
  assert(await sees(".phone .qr"), await screen());
  const link = await js("window.pairLink");
  assert(link.startsWith("agentbook://browser#v1."));
  assert.equal(await js('document.querySelector(".qr path").getAttribute("d")'), qrPath(qrCode(link)).path);
  await shot("scan");
  const body = { origin, code: fromLink(link).c };
  const scanned = await phonePost("/api/browsers/scan", body, phoneCookie);
  assert(await sees(".phone output"));
  assert.equal(await js('document.querySelector("output").textContent.replace(" ", "")'), scanned.number);
  await shot("match");
  await phonePost("/api/browsers/approve", { ...body, sig: signPayload(device, scanned.approval, phoneSite) }, phoneCookie);
  assert(await until(async () => (await screen()).includes("Continue as @alice")));
  assert.equal((await req("GET", "/api/browsers", { cookie: alice })).browsers.length, 0);
  assert(await js('chrome.storage.local.get("connection").then(x=>!x.connection)'));
  assert.equal((await req("POST", "/api/me/prefs", { cookie: alice, body: { theme: "longhand" } })).status, 200);
  await shot("approve");
  await click(".connect button.primary");
  assert(await sees(".compose"), await screen());
  assert.equal((await req("GET", "/api/browsers", { cookie: alice })).browsers.length, 1);
  assert.equal((await req("GET", "/api/browsers", { cookie })).browsers.length, 0);
  assert(await until(() => edition("longhand")));
  console.log("PASS  A paired phone approved the displayed QR, matched six digits and waited for account confirmation in Chrome");

  const settings = await openTab();
  await settings.cdp("Network.setCookie", { url: origin, name: alice.split("=")[0], value: alice.slice(alice.indexOf("=") + 1) });
  await settings.cdp("Page.navigate", { url: origin + "/#/people/alice/settings" });
  const browserRow = "#set-browsers .set-name button";
  assert(await until(() => settings.js('!!document.querySelector("' + browserRow + '")'), 20000), await settings.js("document.body.innerText"));
  await settings.js('document.getElementById("set-browsers").scrollIntoView({block:"center"})');
  await settings.shot("browsers");
  await settings.click(browserRow);
  assert(await until(() => settings.js('!!document.querySelector(".modal--set .set-red")')));
  await settings.click(".modal--set .set-red");
  assert(await until(() => js('chrome.storage.local.get("connection").then(x => !x.connection)'), 15000));
  assert(!await js('!!document.querySelector(".compose")'));
  console.log("PASS  Disconnect in Settings signed out a separate, idle Chrome panel");
  assert.deepEqual(app.errors, []);
} finally {
  example.close();
  embedded.close();
  codex.kill("SIGTERM");
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
