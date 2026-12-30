// What waits for a person on a web page, on a card there: Agentbook for Chrome in a real Chrome, on pages a test serves,
// with an agent's questions and replies. A page that would cover the card or press what's on it, one that takes no
// frames, a sign-in that leads to another page, and what's answered in agentbook instead (test/web-pages.ts has which
// page and which tab).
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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-needs-on-page-"));
const out = await buildExtension(path.join(dir, "unpacked"));
const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["http://127.0.0.1/*", "http://localhost/*"] }));
fs.writeFileSync(path.join(out, "open.html"), "<h1>Open</h1>");
const app = await start("needs-on-page", 4430, 30, (home) => ({ CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_CLOUD_SYNC_MS: "600000" }), out, ["--window-size=1280,900"]);
const { send, req, cookie, hello, openTab } = app;

/* ---------- pages ---------- */

const look = `body{margin:0;font:16px/1.5 system-ui;background:#f6f9fc;color:#1a1f36}header{display:flex;justify-content:space-between;padding:18px 32px;background:#fff;border-bottom:1px solid #e3e8ee}main{max-width:420px;margin:90px 0 0 14%}input,button{font:inherit;padding:10px 12px;border:1px solid #d5dbe1;border-radius:8px}button{background:#635bff;color:#fff;border:0}`;
const web = http.createServer((q, res) => {
  const name = new URL(q.url!, "http://x").pathname.slice(1);
  res.setHeader("content-type", "text/html; charset=utf-8");
  if (name === "strict") {
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; require-trusted-types-for 'script'");
    res.setHeader("cross-origin-embedder-policy", "require-corp");
    res.setHeader("cross-origin-opener-policy", "same-origin");
  }
  res.end(`<!doctype html><title>${name} · Payly</title><style>${look}</style><header><b>Payly</b><span>Help</span></header><main><h1>${name === "home" ? "Payouts" : "Sign in"}</h1><form action="/home"><input name="email" placeholder="Email"> <button>Continue</button></form><p><a href="/home">Payouts</a></p></main>`);
});
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
const site = "http://127.0.0.1:" + (web.address() as { port: number }).port;

/* ---------- Chrome ---------- */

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
type Tab = Awaited<ReturnType<typeof openTab>>;
const page = async (name: string) => {
  const t = await openTab();
  // The window as it is: a press on a frame of another process goes by where that is on the screen.
  await t.cdp("Emulation.clearDeviceMetricsOverride");
  await t.cdp("Page.navigate", { url: site + "/" + name });
  assert(await until(() => t.js("document.readyState === 'complete'")));
  return t;
};
// The one card there is, as its person sees and presses it on tab `t`: where the page has it, by the middle of what a
// selector finds ("=Allow": the button that says so).
const cards = async () => (await targets()).filter((t) => t.type === "iframe" && t.url.endsWith("/card.html"));
async function cardOn(t: Tab, says: string) {
  const found = await until(async () => {
    for (const { targetId } of await cards()) {
      const card = await attach(targetId);
      if ((await card.js("document.body.innerText")).includes(says)) return { ...card, targetId };
    }
    return null;
  }, 60_000); // Chrome's workers get what other programs leave of a busy machine.
  assert(found, `no card that says “${says}”: ` + await known());
  const { js, cdp, targetId } = found;
  const [width, height] = await t.js("[innerWidth, innerHeight]") as number[];
  const text = () => js("document.body.innerText") as Promise<string>;
  const at = async (selector: string) => {
    const spot = await until(() => js(`(() => {
      const e = ${selector.startsWith("=") ? `[...document.querySelectorAll("button, a")].find((x) => x.innerText.trim() === ${JSON.stringify(selector.slice(1))})` : `document.querySelector(${JSON.stringify(selector)})`};
      if (!e || ![360, 48].includes(innerWidth)) return null;
      e.scrollIntoView({ block: "nearest" });
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: innerWidth };
    })()`), 5000) as { x: number; y: number; w: number } | null;
    assert(spot, "no " + selector + " on the card: " + await text());
    // Put away, it's at the window's edge.
    const [right, top] = spot.w === 48 ? [0, height * .4] : [16, 16];
    return { x: width - right - spot.w + spot.x, y: top + spot.y };
  };
  const ready = () => until(() => js(`!!document.querySelector(".pc-body") && !document.querySelector("[data-early]")`), 8000);
  // As a hand presses, which brings the pointer there first. `jump`: as an agent's browser tools do.
  const pressAt = async (selector: string, jump = false) => {
    const { x, y } = await at(selector);
    if (!jump) {
      for (let i = 8; i; i--) await t.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - i * 6, y: y + i * 2 });
      await sleep(300);
    }
    await t.clickAt(x, y);
    await sleep(120);
  };
  return {
    js, cdp, text, at, ready, pressAt,
    press: async (selector: string) => { assert(await ready(), "the card takes no presses"); await pressAt(selector); },
    write: async (words: string) => { await pressAt("ab-box"); await cdp("Input.insertText", { text: words }); await sleep(120); },
    gone: async (why: string) => assert(await until(async () => !(await targets()).some((x) => x.targetId === targetId), 15000), why + ": " + await text().catch(() => "")),
  };
}
type Card = Awaited<ReturnType<typeof cardOn>>;
const noCard = async (why: string, ms = 2500) => {
  await sleep(ms);
  assert.equal((await cards()).length, 0, why + ": " + await known());
};
// What the extension knows, for a check that fails.
let known = async () => "";

/* ---------- its agent ---------- */

const proc = (name: string, what: string, body: object) => req("POST", `/api/procs/${name}/${what}`, { body });
const ask = async (body: object, name = "box-1") => (await proc(name, "questions", body)).id as string;
const all = () => stateOf((p) => req("GET", p, { cookie }));
const questionOf = async (id: string) => ((await all()).questions as Json[]).find((q) => q.id === id) || {};
const answerOf = (id: string, ms = 6000) => until(async () => { const q = await questionOf(id); return q.answered && { value: q.value, by: q.by }; }, ms);
const saidLast = async (post = "sess-a") => ((await req("GET", "/api/sessions/" + post, { cookie })).messages as Json[]).filter((m) => m.from === "human").at(-1)?.text;
// A turn that ends with a reply its agent shaped.
async function reply(shape: object, text: string, name = "box-1") {
  await proc(name, "status", { state: "working", turn: "start" });
  assert.equal((await proc(name, "shape", shape)).status, 200);
  await proc(name, "messages", { from: "agent", text });
  await proc(name, "status", { state: "idle", turn: "end" });
}

try {
  const worker = await until(async () => (await targets()).find((t) => t.type === "service_worker" && t.url.endsWith("/worker.js")), 20000);
  assert(worker, "the extension loaded");
  const w = await attach(worker.targetId);
  // The hub's own tab, at localhost, which can have a passkey.
  const origin = app.URL.replace("127.0.0.1", "localhost");
  const book = await openTab();
  const [name, value] = cookie.split(/=(.*)/s);
  await book.cdp("Network.setCookie", { url: origin, name, value });
  await book.cdp("Page.navigate", { url: origin + "/#/threads" });
  assert(await until(() => book.js(`!!document.querySelector("[data-view]")`)));
  const opener = await openTab();
  await opener.cdp("Page.navigate", { url: new URL("open.html", worker.url).href });
  assert(await until(() => opener.js("!!chrome.sidePanel")));
  known = () => opener.js(`Promise.all([chrome.storage.session.get("needs"), chrome.tabs.query({})]).then(([k, all]) => JSON.stringify([k, all.map((t) => [t.id, t.active, t.url])]))`);
  const badge = () => opener.js("Promise.all([chrome.action.getBadgeText({}), chrome.action.getTitle({})]).then(x => x.join(' '))");
  const tabAt = (url: string) => opener.js(`chrome.tabs.query({}).then((all) => all.find((t) => t.url.startsWith(${JSON.stringify(url)}))?.id)`) as Promise<number>;
  const front = (id: number) => opener.js(`chrome.tabs.update(${id}, {active: true}).then(() => 1)`);
  const inFront = () => opener.js(`chrome.tabs.query({active: true}).then(([t]) => t.id)`) as Promise<number>;
  const hub = await tabAt(origin);

  // Connected as its person does, in a panel.
  const pair = await openTab(undefined, 400, 800);
  await pair.cdp("Page.navigate", { url: new URL("panel.html?tab=" + hub, worker.url).href });
  assert(await until(() => pair.js(`!!document.querySelector("#origin, .connect .address")`)));
  if (await pair.js(`!!document.querySelector("#origin")`)) {
    await pair.js(`(() => { const e = document.querySelector("#origin"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, ${JSON.stringify(origin)}); e.dispatchEvent(new Event("input", {bubbles: true})); })()`);
    await pair.js(`document.querySelector("form button.primary").click()`);
  }
  assert(await until(() => pair.js(`!!document.querySelector(".connect .address")`)), await pair.js("document.body.innerText"));
  await pair.js(`document.querySelector(".connect button.primary").click()`);
  assert(await until(() => pair.js(`!!document.querySelector(".compose")`), 60e3), await pair.js("document.body.innerText"));
  await pair.js("window.close()");
  await proc("box-1", "post", { title: "Export last month's payouts" });
  await proc("box-1", "messages", { from: "human", text: "Export last month's payouts." });

  // A question, on the page it's about.
  let id = await ask({ kind: "choice", title: "Which account has the payouts?", options: ["Acme Inc", "Acme Labs"], url: site + "/login" });
  const login = await page("login");
  const loginTab = await tabAt(site + "/login");
  let c: Card = await cardOn(login, "Which account has the payouts?");
  assert((await c.text()).includes("Export last month's payouts"), "it says which thread");
  await c.js(`document.querySelector(".poll-opt").click()`);
  assert(await c.ready());
  await login.shot("card-choice");
  await c.js(`document.querySelector(".poll-opt").click()`);
  await sleep(500);
  assert(!(await questionOf(id)).answered, "a press the page's own script made up is none");
  assert.equal(await badge(), " Open Agentbook", "in front, it's on the page and not on the toolbar");
  await c.pressAt("=Acme Inc", true);
  await sleep(400);
  assert(!(await questionOf(id)).answered, "nor is one an agent's tools made, with the pointer there in one jump");
  await c.press("=Acme Labs");
  assert.equal((await answerOf(id))?.value, "Acme Labs");
  await c.gone("an answered question leaves the page");
  assert.equal(await login.js("document.documentElement.outerHTML.includes('popover') || frames.length > 0"), false, "nothing's left on the page");
  console.log("PASS  A question shows on the page it's about, is answered there, and leaves");

  // Something only the person can do: the steps, their button, the whole reply, and words of their own.
  const steps = { verdict: "blocked", line: "Payly wants a code from your phone before the export.", move: { where: "On the sign-in page", steps: [{ text: "Enter the 6-digit code", link: site + "/login" }, { text: "Press Continue" }], then: "Then I download October's payouts." }, url: site + "/login", replies: ["Use last month's export instead", "Skip the export"] };
  const says = "The sign-in needs a code that goes to your phone.\n\nOnce you're in, I pick up the export from there.";
  await reply(steps, says);
  c = await cardOn(login, "Payly wants a code from your phone");
  await c.ready();
  await login.shot("card-steps");
  assert.equal(await c.js(`document.querySelectorAll(".pc-body a").length`), 0, "no link to the page it's on");
  await c.press("=Full reply");
  assert((await c.text()).includes("Once you're in, I pick up the export from there."));
  await c.ready();
  await login.shot("card-reply");
  await c.press("=Done, go on");
  assert(await until(async () => await saidLast() === "Done, go on"), await saidLast());
  await c.gone("steps that are done leave the page");
  await reply(steps, says);
  c = await cardOn(login, "Payly wants a code from your phone");
  await c.ready();
  await c.write("The code went to my old number.");
  await c.press(".reply-send");
  assert(await until(async () => await saidLast() === "The code went to my old number."), await saidLast());
  await c.gone("answered in words");
  console.log("PASS  A reply that needs its person shows its steps there, and takes their button and their words");

  // What an agent wants to do in the browser, and a key, which is never typed on a page.
  id = await ask({ kind: "permission", title: "Allow claude-in-chrome computer?", tool_name: "claude-in-chrome computer", detail: "Click Export", preview: "left_click (842, 311)", url: site + "/login" });
  c = await cardOn(login, "Wants to use claude-in-chrome computer");
  await c.ready();
  await login.shot("card-permission");
  assert.deepEqual(await c.js(`[...document.querySelectorAll(".pc-body button")].map((b) => b.innerText)`), ["Allow", "Deny"], "for this once, or not");
  await c.press("=Deny");
  assert.equal((await answerOf(id))?.value, "deny");
  await c.gone("denied");
  id = await ask({ kind: "file", title: "Which invoice goes in the form?", url: site + "/login" });
  c = await cardOn(login, "Which invoice goes in the form?");
  assert.equal(await c.js(`document.querySelectorAll("input").length`), 0);
  await c.press("=Open in agentbook");
  assert(await until(async () => await inFront() === hub), "in agentbook's own tab");
  assert(await until(() => book.js(`location.hash.includes("sess-a")`)), await book.js("location.href"));
  console.log("PASS  A permission is given once or not, and a file goes through agentbook");

  // From agentbook, the page is the tab that has it, not a new one.
  assert(await until(async () => (await badge()).startsWith("1 “login · Payly” needs you")), await badge());
  const tabs = await opener.js("chrome.tabs.query({}).then((all) => all.length)");
  assert(await until(() => book.js(`!!document.querySelector(".ask-page")`)));
  await book.shot("app-link");
  await book.click(".ask-page");
  assert(await until(async () => await inFront() === loginTab), await known());
  assert(await until(async () => await opener.js("chrome.tabs.query({}).then((all) => all.length)") === tabs), "the new tab is closed");
  assert(await until(async () => await badge() === " Open Agentbook"), await badge());
  await req("POST", `/api/questions/${encodeURIComponent(id)}/answer`, { cookie, body: { skip: true } });
  await c.gone("skipped in agentbook");
  console.log("PASS  A link in agentbook goes to the tab with the card, which the toolbar counts while that's behind another");

  // Through a sign-in, the card stays on its tab, with what's half written. Folded, it stays folded.
  id = await ask({ kind: "text", title: "What should the export be called?", url: site + "/login" });
  c = await cardOn(login, "What should the export be called?");
  await c.ready();
  await c.write("Payouts, Octo");
  await sleep(500);
  await login.js(`document.querySelector("main button").click()`);
  assert(await until(() => login.js(`document.title.startsWith("home")`)));
  c = await cardOn(login, "What should the export be called?");
  assert(await until(() => c.js(`document.querySelector("ab-box").value === "Payouts, Octo"`)), await c.js(`document.querySelector("ab-box").value`));
  await c.press('[aria-label="Hide"]');
  assert(await until(() => c.js("innerWidth === 48 && innerHeight === 48")), await c.js("innerWidth + ' ' + innerHeight"));
  await login.shot("card-folded");
  await login.cdp("Page.reload");
  await sleep(800);
  c = await cardOn(login, "");
  assert(await until(() => c.js("innerWidth === 48")), "folded still");
  assert.equal(await c.js(`document.querySelector(".pc-tab").ariaLabel`), "Export last month's payouts needs you");
  await c.pressAt(".pc-tab");
  assert(await until(() => c.js(`document.querySelector("ab-box")?.value === "Payouts, Octo"`)));
  await c.ready();
  await c.write("ber");
  await c.press(".reply-send");
  assert.equal((await answerOf(id))?.value, "Payouts, October");
  await c.gone("answered");
  console.log("PASS  The card goes along through a sign-in, with what's half written, and folds away");

  // An address the person types is somewhere else.
  id = await ask({ kind: "choice", title: "Export as what?", detail: "[The brief](https://example.com/brief) is in `brief.md`.", options: ["CSV", "PDF"], url: site + "/home" });
  c = await cardOn(login, "Export as what?");
  assert.deepEqual(await c.js(`(() => { const d = document.querySelector(".ask-text"), a = d.querySelector("a"); return [d.innerText.trim(), a.href, a.target, d.querySelector("code").textContent, d.querySelectorAll("button").length]; })()`),
    ["The brief is in brief.md.", "https://example.com/brief", "_blank", "brief.md", 0], "in markdown, with no button for a file that can't open here");
  await login.cdp("Page.navigate", { url: site + "/news", transitionType: "typed" });
  await noCard("on another page");
  await login.cdp("Page.navigate", { url: site + "/home", transitionType: "typed" });
  c = await cardOn(login, "Export as what?");
  console.log("PASS  Where the person goes on their own, there's no card, and back on the page there is");

  // The page covers the card, or has a dialog of its own over everything.
  await c.ready();
  const cover = (css: string) => login.js(`(() => { const e = document.createElement("div"); e.id = "cover"; e.style.cssText = "position:fixed;inset:0;z-index:2147483647;${css}"; document.documentElement.append(e); })()`);
  await login.js(`(() => { const e = document.createElement("div"); e.popover = "manual"; e.id = "cover"; e.style.cssText = "position:fixed;inset:0;width:auto;height:auto;margin:0;border:0;padding:0;opacity:.02;background:red;pointer-events:none"; document.body.append(e); e.showPopover(); })()`);
  assert(await until(() => c.js(`!!document.querySelector("[data-early]")`), 3000), "covered, it takes no presses");
  await c.pressAt("=PDF");
  await sleep(300);
  assert(!(await questionOf(id)).answered, "nothing's answered through what covers it");
  assert(await c.ready(), "it comes out on top");
  await login.js(`document.querySelector("#cover").remove()`);
  await cover("background:#fff");
  assert(await c.ready(), "nothing in the page's own layers is over it");
  await login.js(`document.querySelector("#cover").remove()`);
  await login.js(`(() => { const d = document.createElement("dialog"); d.innerHTML = "<h2>Session expired</h2><button>Sign in</button>"; document.body.append(d); d.showModal(); })()`);
  await sleep(2500);
  assert(await c.ready(), "in the page's own dialog, it takes presses");
  await login.shot("card-dialog");
  console.log("PASS  What a page puts over the card stops every press until the card is on top");

  // All that the page can reach is the card's element. Where the card is, as the page finds it by its points.
  const inPlace = () => login.js(`(() => {
    const card = (fromRight, y) => !!document.elementFromPoint(innerWidth - fromRight, y)?.matches("[popover]");
    return card(18, 40) && card(374, 40) && !card(14, 40) && !card(378, 40) && !card(200, 14);
  })()`);
  assert(await inPlace(), "the card is in the window's corner");
  for (const zoom of [".3", "8", ""]) {
    await login.js(`document.documentElement.style.zoom = "${zoom}"`);
    // Right with the next picture Chrome draws, which a busy computer takes a while over.
    assert(await until(inPlace, 5000), "zoomed to " + (zoom || "1") + ", the page leaves the card where it was");
    assert.equal(await c.js("innerWidth"), 360, "and as big as it was");
  }
  assert(await c.ready());
  await c.js(`(() => { window.stops = 0; new MutationObserver(() => { if (document.querySelector("[data-early]")) window.stops++; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-early"] }); })()`);
  await login.cdp("Emulation.setDeviceMetricsOverride", { width: 380, height: 800, deviceScaleFactor: 0, mobile: false });
  assert(await until(() => c.js("innerWidth === 348 && window.stops > 0"), 5000), "once it's another size, it has to be seen anew before a press counts");
  await login.cdp("Emulation.clearDeviceMetricsOverride");
  assert(await until(async () => (await c.js("innerWidth")) === 360 && await inPlace(), 5000));
  await login.js(`document.querySelector("dialog [popover]").toggleAttribute("folded")`);
  assert(await inPlace(), "nothing said on the card's element moves the card");
  // Out of the layer that's over everything, and somewhere else.
  await login.js(`(() => { const e = document.querySelector("dialog [popover]"), box = document.createElement("div"); box.style.cssText = "position:fixed;top:0;right:0;transform:translate(-400px, 200px)"; document.querySelector("dialog").append(box); box.moveBefore(e, null); e.removeAttribute("popover"); window.moved = e; })()`);
  assert.equal(await login.js("moved.checkVisibility()"), false, "taken elsewhere, the card doesn't show");
  assert(await until(inPlace, 8000), "and is back in its place by itself");
  // A click meant for a window that was over the card, and closed just before: the pointer turns up from nowhere.
  const away = async () => {
    await login.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 700 });
    // Chrome tells the card of a hand's pointer that leaves, and not of a tool's.
    await c.js(`document.documentElement.dispatchEvent(new PointerEvent("pointerleave"))`);
  };
  await c.js(`(() => { let from; addEventListener("pointermove", (e) => { from ??= e.timeStamp; }, true); addEventListener("click", (e) => { window.took = e.timeStamp - from; from = undefined; }, true); })()`);
  const words = await c.at(".ask-q");
  // Whether a press on the question's own words counts, and how long after the pointer turned up on the card it came. One
  // that doesn't count has the card wait anew.
  const turnsUp = async (steps: number[], wait: number) => {
    await away();
    assert(await c.ready());
    await c.js("window.stops = 0");
    for (const by of steps) await login.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: words.x + by, y: words.y });
    await sleep(wait);
    await login.clickAt(words.x + steps.at(-1)!, words.y);
    await sleep(120);
    return await c.js("[!window.stops, window.took]") as [boolean, number];
  };
  for (const wait of [0, 0, 350]) {
    const [counts, took] = await turnsUp([0, 6, 12, 18, 24], wait);
    assert.equal(counts, took >= 300, `a press ${took} ms after the pointer turned up on the card`);
  }
  assert.deepEqual((await turnsUp([0, 1, 2, 3, 2], 350))[0], false, "a press where the pointer has hardly moved is none");
  // On a remote screen the pointer jumps: pressed again, it counts, but not once the pointer has been elsewhere.
  await away();
  assert(await c.ready());
  await c.pressAt("=PDF", true);
  await sleep(800);
  assert(!(await questionOf(id)).answered, "nor is one in a jump");
  await c.pressAt("=PDF", true);
  assert.equal((await answerOf(id))?.value, "PDF", "pressed again, it is");
  await c.gone("answered over the dialog");
  console.log("PASS  A page can't shrink the card, move it, or have it pressed by a pointer that only turned up there");

  // A page that takes no scripts, no frames and nothing embedded that doesn't ask for it.
  id = await ask({ kind: "approve", title: "Send the report to 214 people?", preview: "To: all-hands@acme.example\nSubject: October payouts", options: ["Send", "Don't send"], url: site + "/strict" });
  const strict = await page("strict");
  c = await cardOn(strict, "Send the report to 214 people?");
  await c.ready();
  await strict.shot("card-strict");
  // Answered in agentbook meanwhile.
  await req("POST", `/api/questions/${encodeURIComponent(id)}/answer`, { cookie, body: { value: "Send" } });
  await c.gone("answered in agentbook");
  console.log("PASS  A page that takes no frames has the card, which leaves once agentbook has the answer");

  // An agent at work in the tab: its clicks would land on a card, so there's none until it stops, which here is to ask.
  // The page and the tab come from what its browser's tools said (test/web-pages.ts).
  await front(loginTab);
  const strictTab = await tabAt(site + "/strict");
  const record = path.join(app.HOME, "heron.jsonl");
  const entry = (e: object) => fs.appendFileSync(record, JSON.stringify({ timestamp: new Date().toISOString(), ...e }) + "\n");
  let tools = 0;
  const pressIn = (tab: number) => {
    const tool = "t" + ++tools;
    const where = tab === loginTab ? `"Sign in" ("${site}/login")` : `"Report" ("${site}/strict")`;
    entry({ type: "assistant", message: { model: "claude-opus-5-6", content: [{ type: "tool_use", id: tool, name: "mcp__claude-in-chrome__computer", input: { action: "left_click", tabId: tab } }] } });
    entry({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: tool, content: [{ type: "text", text: `Clicked.\n\nTab Context:\n- Executed on tabId: ${tab}\n- Available tabs:\n  • tabId ${tab}: ${where}` }] }] } });
  };
  const worksIn = (tab: number) => until(async () => (await opener.js(`chrome.storage.session.get("needs").then(({needs}) => needs.working.map((p) => p.tab).join())`)) === String(tab), 40000);
  entry({ type: "user", message: { role: "user", content: "Change the payout address." } });
  assert.equal((await hello({ proc: "box-2", label: "heron", session_id: "sess-b", transcript: record })).status, 200);
  await proc("box-2", "post", { title: "Change the payout address" });
  await proc("box-2", "messages", { from: "human", text: "Change the payout address." });
  await proc("box-2", "status", { state: "working", turn: "start" });
  pressIn(loginTab);
  assert(await worksIn(loginTab), "its page is on its live line: " + await known());
  const waits = await ask({ kind: "choice", title: "Which month?", options: ["October", "November"], url: site + "/home" });
  await noCard("an agent is at work in the tab", 4000);
  assert.equal(await login.js("location.pathname"), "/home", "the tab has gone on from the page its agent said");
  const may = await ask({ kind: "permission", title: "Allow claude-in-chrome computer?", tool_name: "claude-in-chrome computer", preview: "left_click (842, 311)" }, "box-2");
  assert.equal((await questionOf(may)).web?.tab, loginTab, "the prompt is about that tab");
  c = await cardOn(login, "Which month?");
  await c.press("=November");
  assert.equal((await answerOf(waits))?.value, "November", "the one that waited longer is first");
  c = await cardOn(login, "Wants to use claude-in-chrome computer");
  assert((await c.text()).includes("Change the payout address"), await c.text());
  await c.press("=Allow");
  assert.equal((await answerOf(may))?.value, "allow");
  await c.gone("allowed");
  // Stuck on that page, it asks and goes on in another tab.
  const stuck = await ask({ kind: "choice", title: "Whose address is it?", options: ["Acme Inc", "Acme Labs"], url: site + "/home" }, "box-2");
  pressIn(strictTab);
  assert(await worksIn(strictTab), await known());
  c = await cardOn(login, "Whose address is it?");
  // Back in the tab, it's at work there again.
  pressIn(loginTab);
  await c.gone("its agent is back in the tab");
  await proc("box-2", "messages", { from: "agent", text: "Everything else is changed." });
  await proc("box-2", "status", { state: "idle", turn: "end" });
  c = await cardOn(login, "Whose address is it?");
  await c.press("=Acme Labs");
  assert.equal((await answerOf(stuck))?.value, "Acme Labs");
  await c.gone("answered once it stopped");
  console.log("PASS  While an agent works in the tab there's no card for its clicks to land on, and one once it asks or goes on in another");

  // The tab's own panel has the thread: once is enough.
  const next = await ask({ kind: "choice", title: "Which currency?", options: ["EUR", "USD"], url: site + "/home" });
  c = await cardOn(login, "Which currency?");
  const { connection } = await opener.js(`chrome.storage.local.get("connection")`) as { connection: Json };
  await opener.js(`chrome.storage.session.set({ "thread:${loginTab}": { profile: ${JSON.stringify(connection.id)}, post: "sess-a" } })`);
  await w.js(`chrome.action.onClicked.dispatch({id: ${loginTab}})`);
  assert.equal(await opener.js(`chrome.sidePanel.open({tabId: ${loginTab}}).then(() => "opened", (e) => e.message)`), "opened");
  await c.gone("the panel has it");
  await opener.js(`void chrome.sidePanel.close({tabId: ${loginTab}})`).catch(() => {});
  c = await cardOn(login, "Which currency?");
  console.log("PASS  A thread open in the tab's panel isn't on a card too");

  // agentbook restarts, and a key is asked for: never typed on a page.
  await app.restart("agentbook-server");
  await req("POST", `/api/questions/${encodeURIComponent(next)}/answer`, { cookie, body: { value: "EUR" } });
  await c.gone("answered after the restart");
  const key = await ask({ kind: "secret", name: "PAYLY_API_KEY", title: "An API key for Payly?", url: site + "/home" });
  assert(key, "asked for a key");
  c = await cardOn(login, "An API key for Payly?");
  assert.equal(await c.js(`document.querySelectorAll("input, ab-box").length`), 0, "no box for a key on a page");
  await c.ready();
  await login.shot("card-key");
  await c.press("=Skip");
  await c.gone("skipped");
  console.log("PASS  The card goes on after agentbook restarts, and has no box for a key");

  // A machine that takes only what a passkey signed: that's asked for in agentbook's own tab, and the page comes back.
  await book.cdp("WebAuthn.enable");
  const { authenticatorId } = (await book.cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).result;
  const { challenge } = await req("POST", "/api/passkeys/options", { body: {}, cookie });
  await front(hub);
  const credential = await book.js(`(async () => {
    const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    const c = await navigator.credentials.create({ publicKey: { challenge: Uint8Array.from(${JSON.stringify([...Buffer.from(challenge, "base64url")])}), rp: { name: "agentbook", id: "localhost" }, user: { id: Uint8Array.of(1), name: "oscar", displayName: "Oscar" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required" } } });
    return { id: c.id, alg: -7, spki: b64(c.response.getPublicKey()), clientDataJSON: b64(c.response.clientDataJSON), name: "Test Chrome" };
  })()`);
  assert.equal((await req("POST", "/api/passkeys", { body: credential, cookie })).status, 200);
  const machine = (await req("GET", "/api/devices", { cookie })).devices[0].name;
  assert((await req("POST", `/api/machines/${encodeURIComponent(machine)}/signing`, { body: { on: true, origin, rp_id: "localhost" }, cookie })).signs);
  const signed = async () => (await book.cdp("WebAuthn.getCredentials", { authenticatorId })).result.credentials[0].signCount as number;
  const before = await signed();
  id = await ask({ kind: "approve", title: "Submit the payout form?", options: ["Submit", "Don't submit"], url: site + "/home" });
  await front(loginTab);
  c = await cardOn(login, "Submit the payout form?");
  // With a pointer that jumps, as on a remote screen, the second press is the one that counts.
  assert(await c.ready());
  await c.pressAt("=Submit", true);
  await sleep(800);
  assert(!(await questionOf(id)).answered);
  await c.pressAt("=Submit", true);
  assert.equal((await answerOf(id, 15000))?.value, "Submit");
  assert(await signed() > before, "the passkey signed the answer");
  assert(await until(async () => await inFront() === loginTab), "back on the page");
  await c.gone("signed and answered");
  console.log("PASS  An answer that needs a passkey is signed in agentbook's tab, and the page comes back");
  assert.deepEqual(app.errors, []);
} finally {
  web.close();
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
