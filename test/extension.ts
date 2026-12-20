// The unpacked extension, a disposable Chrome for Testing profile and real
// Agentbook HTTP/MCP routes. No live provider, personal profile or remote site.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { buildExtension } from "../extension/build.ts";
import { start, sleep, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness-tied.ts";
import type { Json } from "./harness-types.ts";

if (!process.env.AGENTBOOK_TEST_EXTENSION) {
  console.log("SKIP  Set AGENTBOOK_TEST_EXTENSION=1 and CHROME to Chrome for Testing.");
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-extension-"));
const out = await buildExtension(path.join(dir, "unpacked"));
const manifest = path.join(out, "manifest.json");
// Chrome's host prompt lives outside the document. Grant just the fixture
// hosts at install time in this temporary copy, as after pressing Allow.
fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, "utf8")), host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
// A toolbar click isn't exposed by CDP. Click a test-only extension button
// with the same user gesture to open Chrome's actual side panel.
fs.writeFileSync(path.join(out, "open.html"), '<button>Open</button><script src="open.js"></script>');
fs.writeFileSync(path.join(out, "open.js"), 'chrome.windows.getCurrent().then(w => document.querySelector("button").onclick = () => chrome.sidePanel.open({windowId: w.id}))');
const fake = path.join(dir, "fake");
fs.mkdirSync(fake);
fs.writeFileSync(path.join(fake, "next.txt"), "sess-chrome");
const socket = path.join(dir, "codex.sock");
const codexLog = path.join(dir, "codex.jsonl");
const codex = spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), socket, codexLog, dir], { stdio: "ignore" });
const app = await start("extension", 7410, 50, (home) => ({
  FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000",
  AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
  AGENTBOOK_CODEX_SOCK: socket, AGENTBOOK_CODEX_SYNC_MS: "300", FAKE_CODEX_CLI_LOG: path.join(dir, "codex-cli.jsonl"),
}), out);
const { send, req, cookie, hello, openTab } = app;
const example = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!DOCTYPE html><title>${req.url === "/report" ? "Search report" : "Release notes"}</title>
    <h1>December release</h1><p>Three fixes for search</p><p hidden>hidden-content</p>
    <input type="password" value="private-input"><textarea aria-label="Draft">private-draft</textarea>
    <button onclick="document.querySelector('h1').innerText='Preview ready'">Preview</button>
    <a href="/report">Report</a><a href="/preview?token=private-link">Preview draft</a>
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
  return { cdp, js };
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
  const worker = await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 5000);
  assert(worker, "extension worker loaded");
  const w = await attach(worker.targetId);
  const page = await openTab();
  await page.cdp("Page.navigate", { url: site + "/notes?key=private-query#private-fragment" });
  assert(await until(() => page.js('document.title === "Release notes"')));
  const tab = await w.js('(async () => (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0])()');
  assert(tab.url.startsWith(site + "/notes"));
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  assert(await until(() => opener.js('!!document.querySelector("button")?.onclick')));
  await opener.click("button");
  await page.cdp("Page.bringToFront");
  const target = await until(async () => (await targets()).find((t) => t.url.endsWith("/panel.html")), 5000);
  assert(target, "native side panel opened");
  const { js, cdp } = await attach(target.targetId);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 370, height: 780, deviceScaleFactor: 1, mobile: false });
  const shot = async (name: string) => {
    if (!process.env.AGENTBOOK_SHOT_DIR) return;
    await sleep(250);
    const { result } = await cdp("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true });
    if (result?.data) fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR, name + ".png"), Buffer.from(result.data, "base64"));
  };
  const sees = (selector: string, timeout = 12000) => until(() => js(`!!document.querySelector(${JSON.stringify(selector)})`), timeout);
  const type = async (selector: string, value: string) => js(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event("input", {bubbles:true}));
  })()`);
  const click = async (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const choose = (name: string) => js(`[...document.querySelectorAll(".popup button")].find(e => e.textContent.includes(${JSON.stringify(name)})).click()`);
  const screen = () => js("document.body.innerText");
  assert(await sees("input#origin"));
  await type("#origin", origin);
  await click("form button.primary");
  if (!await sees(".composer")) throw new Error(await screen());
  await shot("empty");
  await click('[aria-label="Agent"]');
  await choose("Codex");
  assert(await sees(".agent") && (await screen()).includes("Codex"));
  await click('[aria-label="Agent"]');
  await choose("Claude");
  const extra = await js(`chrome.tabs.create({url: ${JSON.stringify(site + "/report")}, active: false})`);
  const groupOf = (id: number) => js(`chrome.tabs.get(${id}).then(t => t.groupId)`);
  await click('[aria-label="Add context"]');
  await choose("Tabs");
  assert(await until(() => js('document.querySelector(".popup")?.innerText.includes("Search report")')));
  await choose("Search report");
  assert(await sees('[aria-label="Unshare Search report"]'));
  assert(await groupOf(tab.id) >= 0 && await groupOf(tab.id) === await groupOf(extra.id));
  await click('[aria-label="Unshare Search report"]');
  assert(await until(async () => await groupOf(extra.id) === -1));
  await js(`chrome.tabs.remove(${extra.id})`);
  await click('.popup [aria-label="Close"]');
  console.log("PASS  Adding a second page before sending keeps the first page in the group");
  await js(`chrome.tabs.ungroup(${tab.id})`);
  assert(await until(() => js('!document.querySelector(".chip")'), 4000));
  await click('[aria-label="Add context"]');
  await choose("Tabs");
  await choose("Release notes");
  assert(await sees('[aria-label="Unshare Release notes"]'));
  await click('.popup [aria-label="Close"]');
  console.log("PASS  The last tab can be withdrawn and shared again before the first message");
  await click('[aria-label="Add context"]');
  await choose("Point to page");
  assert(await sees(".picking"));
  await sleep(450);
  await page.click("h1");
  assert(await sees(".chip + .chip"), "target attached to the composer");
  console.log("PASS  Agent picker and a real mouse selection");
  await type("textarea", "Check the release notes and prepare a draft.");
  await click(".send");
  const call = await until(async () => fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((c) => c.env.AGENTBOOK_LAUNCH_ID), 16000);
  if (!call) throw new Error("No launch: " + await screen());
  await sleep(750);
  const joined = await hello({ proc: "box-chrome", label: "wren", session_id: "sess-chrome", launch: call.env.AGENTBOOK_LAUNCH_ID });
  assert.equal(joined.status, 200);
  await req("POST", "/api/procs/box-chrome/messages", { body: { from: "human", via: "terminal", text: call.args[0] } });
  await req("POST", "/api/procs/box-chrome/post", { body: { title: "December release" } });
  await req("POST", "/api/procs/box-chrome/status", { body: { state: "working", turn: "start" } });
  if (!await sees(".thread", 35000)) {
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
  console.log("PASS  A passkey signed the launch and focus returned to the shared page");
  await shot("started");
  const tool = async (args: Json, proc = "box-chrome") => {
    const r = await req("POST", "/api/mcp?proc=" + encodeURIComponent(proc), { body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_browser", arguments: args } } });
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
  const list = await result({ action: "tabs" });
  assert.equal(list.tabs.length, 1);
  assert.equal(list.tabs[0].tab, tab.id);
  assert.equal(list.tabs[0].selected?.label, "December release");
  assert.equal(list.tabs[0].url, site + "/notes");
  assert(!JSON.stringify(list).includes("private-"));
  console.log("PASS  Only the grouped tab and no query string or fragment");
  const read = await result({ action: "read", tab: tab.id });
  assert(read.text.includes("Three fixes for search"));
  assert(!/private-|hidden-content/.test(JSON.stringify(read)));
  const draft = read.controls.find((c) => c.label === "Draft").ref;
  const preview = read.controls.find((c) => c.label === "Preview").ref;
  console.log("PASS  Page text and refs exclude hidden elements and field values");
  const marked = await result({ action: "highlight", tab: tab.id, ref: list.tabs[0].selected.ref });
  assert.equal(marked.done, true);
  assert((await result({ action: "scroll", tab: tab.id, direction: "down" })).done);
  assert(await page.js("scrollY > 0"));
  assert((await result({ action: "scroll", tab: tab.id, direction: "up" })).done);
  const unrelated = await js(`chrome.tabs.create({url: ${JSON.stringify(site + "/private")}, active: false})`);
  assert.match(await tool({action: "read", tab: unrelated.id}), /moved|shared/i);
  console.log("PASS  Scroll, highlight and rejection of a tab outside the group");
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
  const unknown = tool({ action: "open", url: site + "/unseen" });
  assert(await sees(".decision"));
  await click(".decision .outline");
  assert.match(await unknown, /declined/i);
  assert(!(await targets()).some((t) => t.url === site + "/unseen"));
  console.log("PASS  Auto asks before opening an unseen URL and respects a decline");
  const opened = await result({ action: "open", url: site + "/report" });
  assert.notEqual(opened.tab, tab.id);
  const two = await result({ action: "tabs" });
  assert.equal(two.tabs.length, 2);
  console.log("PASS  A discovered link opened in the same native group");
  const group = await js(`chrome.tabs.get(${tab.id}).then(t => t.groupId)`);
  assert(group >= 0);
  const other = await js(`chrome.tabs.get(${opened.tab})`);
  assert.equal(other.groupId, group);
  assert(!other.active);
  await js(`chrome.tabs.group({tabIds: [${unrelated.id}], groupId: ${group}})`);
  const dragged = await result({ action: "tabs" });
  assert.equal(dragged.tabs.length, 3);
  assert(dragged.tabs.some((t) => t.tab === unrelated.id && t.needsAccess && !t.title));
  const pending = tool({action:"read", tab:unrelated.id});
  assert(await sees(".decision"));
  await js(`chrome.tabs.ungroup(${unrelated.id})`);
  await click(".decision .primary");
  assert.match(await pending, /moved|changed/i);
  assert.equal((await result({ action: "tabs" })).tabs.length, 2);
  console.log("PASS  Drag in shares a tab, drag out revokes a pending approval");
  await click('[aria-label="Permissions"]');
  await choose("Manual");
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
    title: "Which example?", kind: "choice", options: ["Release notes", "Search guide"],
  } });
  assert.equal(question.status, 200);
  assert(await until(() => js('document.querySelector(".decision")?.innerText.includes("Which example?")')));
  await click(".decision .buttons button");
  assert(await until(() => js('!document.querySelector(".decision")')));
  console.log("PASS  The panel answered an Agentbook choice in the same thread");
  await req("POST", "/api/procs/box-chrome/messages", { body: { from: "agent", text: "I checked both tabs and drafted a note about **quoted searches**. The preview is ready in Search report." } });
  await req("POST", "/api/procs/box-chrome/status", { body: { state: "idle", turn: "end" } });
  assert(await sees(".answer"), "reply in the panel");
  assert(await sees(".steps"));
  assert.equal(await js('document.querySelectorAll(".chat > .entry > .event").length'), 2);
  await click(".steps summary");
  assert(await js('document.querySelector(".steps").open'));
  await click(".steps summary");
  await until(() => js('!document.querySelector(".progress")'), 2500);
  await shot("answer");
  await click('[aria-label="New thread"]');
  assert(await sees(".empty"));
  await click('[aria-label="Threads"]');
  assert(await until(() => js('document.querySelector(".popup")?.innerText.includes("December release")')));
  await choose("December release");
  assert(await sees(".answer"));
  assert((await screen()).includes("2 tabs"));
  console.log("PASS  Thread history rejoins the group and shows the real conversation");
  await click('[aria-label="Permissions"]');
  await choose("Auto");
  const followup = "Add an example to the draft.";
  await type("textarea", followup);
  await click(".send");
  if (!await until(() => js('!document.querySelector("textarea").value'), 6000)) throw new Error("Reply failed: " + await screen());
  const resumed = result({ action: "read", tab: tab.id });
  assert(await sees(".decision"), "renew site access after rejoining");
  await click(".decision .primary");
  const notes = await resumed;
  assert(await signedCount() > launchCount, "the passkey also signed the reply");
  const nextDraft = notes.controls.find((c) => c.label === "Draft").ref;
  const pendingWrite = tool({ ...edit, ref: nextDraft, text: 'Search now matches exact phrases in quotes. Try “release notes” to find both words together.' });
  assert(await sees(".decision"));
  await shot("preview");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 660, deviceScaleFactor: 1, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await shot("narrow");
  assert(await js('document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".tools, .decision, .composer")].every(e => e.scrollWidth <= e.clientWidth)'));
  await click(".halt");
  assert.match(await pendingWrite, /disconnect|closed|declined/i);
  assert.equal(await page.js('document.querySelector("textarea").value'), edit.text);
  console.log("PASS  Follow-up in the original thread, narrow panel and Stop during approval");
  const activeCopy = async (original: number) => {
    await js(`chrome.tabs.update(${original}, { active: true })`);
    await click('[aria-label="New thread"]');
    assert(await sees(".empty .copy"));
    await click(".empty .copy");
    const copy = await until(async () => {
      const [t] = await js("chrome.tabs.query({active:true,currentWindow:true})");
      return t?.id !== original && t.groupId >= 0 && t.groupId !== group ? t : null;
    });
    assert(copy, await screen());
    return copy;
  };
  assert(await until(() => js('!document.querySelector(".decision")')));
  const copy = await activeCopy(tab.id);
  assert.equal(copy.url, tab.url);
  assert.equal(await groupOf(tab.id), group);
  assert.equal(await groupOf(opened.tab), group);
  await js(`chrome.tabs.update(${unrelated.id}, {pinned:true})`);
  const pinned = await activeCopy(unrelated.id);
  assert.equal(pinned.url, site + "/private");
  assert(!pinned.pinned && await js(`chrome.tabs.get(${unrelated.id}).then(t => t.pinned)`));
  console.log("PASS  Share copy leaves a pinned tab and the previous thread's group in place");
  await click('[aria-label="Agent"]');
  await choose("Codex");
  await type("textarea", "Read the heading and hold across reconnect.");
  await click(".send");
  if (!await sees(".thread", 15000)) throw new Error("Codex launch failed: " + await screen());
  const proc = "codex:th-new-1";
  const own = await result({ action: "tabs" }, proc);
  assert.deepEqual(own.tabs.map((t) => t.tab), [pinned.id]);
  const codexRead = await result({ action: "read", tab: pinned.id }, proc);
  assert(codexRead.text.includes("Three fixes for search"));
  assert(codexRead.controls.some((c) => c.link === site + "/report"));
  assert.match(await tool({ action: "read", tab: tab.id }, proc), /shared group/i);
  assert.match(await tool({ action: "read", tab: pinned.id }), /no chrome panel/i);
  assert(fs.readFileSync(codexLog, "utf8").includes("ab_browser"));
  console.log("PASS  The Codex driver opened a separate thread and neither agent could use the other group");
  const declineOldLink = async () => {
    const reopen = tool({ action: "open", url: site + "/report" }, proc);
    assert(await sees(".decision", 4000));
    await click(".decision .outline");
    assert.match(await reopen, /declined/i);
  };
  await js(`chrome.tabs.reload(${pinned.id})`);
  assert(await until(() => js(`chrome.tabs.get(${pinned.id}).then(t => t.status === "complete")`)));
  await declineOldLink();
  assert((await result({ action: "read", tab: pinned.id }, proc)).controls.some((c) => c.link === site + "/report"));
  console.log("PASS  Reloading a shared page invalidates previously discovered links");
  await js(`chrome.tabs.ungroup(${pinned.id})`);
  assert(await until(() => js('!document.querySelector(".chip")'), 4000));
  assert.equal((await result({ action: "tabs" }, proc)).tabs.length, 0);
  await declineOldLink();
  assert.equal((await result({ action: "tabs" }, proc)).tabs.length, 0);
  console.log("PASS  Dragging out the last tab clears the composer and revokes automatic link opens");
  fs.writeFileSync(codexLog + ".release", "");
  assert(await sees(".answer"));
  await click('[aria-label="Add context"]');
  await choose("Account");
  await choose("Disconnect");
  assert(await sees("#origin"));
  assert(await until(() => js('chrome.storage.local.get("origin").then(x => !x.origin)')));
  assert.match(await tool({ ...edit, text: "After disconnect" }), /no chrome panel/i);
  assert.equal(await page.js('document.querySelector("textarea").value'), edit.text);
  console.log("PASS  Disconnect forgets the address and keeps a late edit out");
  assert.deepEqual(app.errors, []);
} finally {
  example.close();
  codex.kill("SIGTERM");
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
