#!/usr/bin/env node
// Connecting Claude from the page, in a real browser (web/components/people/ConnectedApps.tsx and
// web/views/auth/ConnectApp.tsx), with stand-ins for Claude (fake-oauth-app.ts) and tailscale (fake-tailscale.ts): Add
// says what's in its way, then shows the address, a link to Claude's own form and how long sign-in is open; the page
// Claude's sign-in goes to has you make a passkey first, then connects Claude with one, or turns Claude down; and its
// row in Settings has what Claude did, its log and Remove. claude.ai itself is answered here, never asked.
// test/connected-apps.ts has the rest: what the server takes and refuses.
// Run: node test/connected-apps-ui.ts (AGENTBOOK_SHOT_DIR=<folder> for pictures)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS, docHost, oauthApp } from "./fake-oauth-app.ts";
import { browserFor, hasChrome, sleep, until } from "./harness-chrome.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

if (!hasChrome) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}
let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-apps-ui-")));
const PORT = testPort(7395, 25);
const APPS = PORT + 320;
// localhost, not 127.0.0.1: passkeys take a name, not an IP address.
const URL_ = `http://localhost:${PORT}`;
const NAME = "mybox.tail0.ts.net";
const ADDRESS = `https://${NAME}/mcp`;
const TS = path.join(HOME, "ts.json");
const TS_BIN = path.join(HOME, "tailscale");
const others = { TCP: { 8443: { HTTPS: true } }, Web: { [`${NAME}:8443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:4310" } } } } };
fs.writeFileSync(TS, JSON.stringify({ serve: { TCP: { ...others.TCP, 443: { HTTPS: true } }, Web: { ...others.Web, [`${NAME}:443`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:18789" } } } } } }));
fs.writeFileSync(TS_BIN, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
const setTs = (x: object) => fs.writeFileSync(TS, JSON.stringify({ ...JSON.parse(fs.readFileSync(TS, "utf8")), ...x }));
const doc = await docHost({ "/oauth/mcp-oauth-client-metadata": DOCS.claude });
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_SERVER_URL: URL_, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_BOTS_PORT: String(PORT + 300), AGENTBOOK_APPS_PORT: String(APPS), AGENTBOOK_TAILSCALE: TS_BIN, FAKE_TAILSCALE: TS, AGENTBOOK_APPS_STANDINS: JSON.stringify({ "claude.ai": doc.url }), AGENTBOOK_HARNESS_ONE: "1",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_BOTS", "AGENTBOOK_OWNER", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env, stdio: "ignore" });
const ask = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { origin: URL_, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...((await r.json().catch(() => ({}))) as Json) };
};
const claude = oauthApp("claude", { address: () => ADDRESS, reach: `http://127.0.0.1:${APPS}` });
let close = async () => {};

try {
  await until(async () => (await fetch(`${URL_}/api/health`)).ok, 40e3);
  const cookie = (await ask("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie as string;
  const now = () => ask("GET", "/api/connected-apps", undefined, cookie);
  const machine = (await until(async () => (await ask("GET", "/api/devices", undefined, cookie)).devices?.[0]?.name)) as string;
  const browser = await browserFor("apps-ui", URL_, cookie);
  close = browser.close;
  const tab = await browser.openTab(cookie, 1280, 1000);
  const { js, cdp, click, shot } = tab;
  await cdp("WebAuthn.enable");
  const { result: auth } = await cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const finger = (isUserVerified: boolean) => cdp("WebAuthn.setUserVerified", { authenticatorId: auth.authenticatorId, isUserVerified });
  await cdp("Browser.grantPermissions", { origin: URL_, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  const text = (sel: string) => js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() || ""`) as Promise<string>;
  const says = (sel: string, re: RegExp, ms = 10e3) => until(async () => re.test(await text(sel)), ms);
  const press = async (sel: string, label: string) => {
    await until(() => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${sel} :is(button, a)`)})].find((x) => (x.getAttribute("aria-label") || x.textContent).trim() === ${JSON.stringify(label)} && !x.disabled); if (!b) return false; document.querySelector("[data-test-press]")?.removeAttribute("data-test-press"); b.setAttribute("data-test-press", ""); return true; })()`));
    return click("[data-test-press]");
  };
  const phone = (on: boolean) => cdp("Emulation.setDeviceMetricsOverride", on ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  const wide = () => js("document.documentElement.scrollWidth <= innerWidth");
  // A picture of the screen, and of the same on a phone.
  const both = async (name: string) => {
    await shot(name);
    await phone(true);
    await sleep(200);
    await js(`(document.querySelector("dialog[open]") || document.querySelector("#set-connected-apps") || document.body).scrollIntoView({ block: "center" })`);
    check(await wide(), `${name}: nothing runs off a phone's screen`);
    await sleep(150);
    await shot(`${name}-phone`);
    await phone(false);
    await sleep(150);
  };
  const CARD = "#set-connected-apps";
  const PAGE = ".auth-card--app";
  const settings = async () => {
    await tab.go("#/people/oscar/settings/connected-apps");
    return says(CARD, /Connected apps/);
  };
  // A load of its own each time: the same address again isn't one.
  let loads = 0;
  const connectPage = async (id: string) => {
    const at = `?at=${++loads}`;
    await cdp("Page.navigate", { url: `${URL_}/${at}#/connect/${id}` });
    return until(() => js(`location.search === "${at}" && !!document.querySelector("${PAGE}")`));
  };
  // claude.ai is answered here, with a page of no interest. `also`: what the server says instead, where this agentbook
  // can't be brought to say so: that there's something an app with Control can do (step 3 of design/connected-apps.md),
  // say. `drop`: what's sent to a sign-in is lost on the way.
  let also: ((said: Json) => Json) | null = null;
  let drop = false;
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  tab.on("Fetch.requestPaused", async ({ requestId, request, responseStatusCode: status }) => {
    if (request.url.startsWith("https://claude.ai/")) return cdp("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/html" }], body: b64("<!doctype html><title>Claude</title><p>Claude") });
    if (drop && request.method === "POST" && status === undefined) return cdp("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" });
    if (!also || status !== 200) return cdp("Fetch.continueRequest", { requestId });
    const { result } = await cdp("Fetch.getResponseBody", { requestId });
    const said = JSON.parse(result.base64Encoded ? Buffer.from(result.body, "base64").toString("utf8") : result.body);
    return cdp("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: b64(JSON.stringify(also(said))) });
  });
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "https://claude.ai/*" }, { urlPattern: "*/api/connected-apps", requestStage: "Response" }, { urlPattern: "*/api/connected-apps/requests/*", requestStage: "Response" }, { urlPattern: "*/api/connected-apps/requests/*" }] });
  let callback = "";
  const atClaude = () => until(async () => ((callback = (await js("location.href")) as string), callback.startsWith("https://claude.ai/")) || null);

  /* ---------- Add ---------- */
  check(await settings() && await says(CARD, /No apps yet\./), "Settings has Connected apps, with none yet", await text(CARD));
  check(await until(() => js(`(() => { const r = document.querySelector("${CARD}").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; })()`)), "its own address opens at the card");
  await press(CARD, "Add app");
  check(await says(CARD, /Couldn't open sign-in.*Port 443 is in use on this machine: Tailscale sends the port to 127\.0\.0\.1:18789\./), "with something else on port 443, Add says what has it", await text(CARD));
  await both("1-port-in-use");
  setTs({ serve: others, asks: true });
  await press(CARD, "Add app");
  check((await says(CARD, /Open Tailscale/)) && (await js(`document.querySelector("${CARD} .err-box a").href`))?.startsWith("https://login.tailscale.com/"), "where Tailscale wants your approval first, there's the way to it", await text(CARD));
  setTs({ asks: false });
  await press(CARD, "Add app");
  check(await says(CARD, new RegExp(`Claude Connect Address ${ADDRESS.replace(/[.]/g, "\\.")} Copy Sign-in Closes in (10:00|9:5\\d)`)), "Add opens sign-in: the address, and how long there is", await text(CARD));
  check(!/Couldn't|No apps yet/.test(await text(CARD)), "and what was in the way is gone");
  const form = new URL((await js(`document.querySelector('${CARD} a[aria-label="Connect Claude"]').href`)) as string);
  check(form.origin + form.pathname === "https://claude.ai/customize/connectors" && form.searchParams.get("modal") === "add-custom-connector" && form.searchParams.get("connectorUrl") === ADDRESS && form.searchParams.get("connectorName") === "agentbook", "Connect opens Claude's own form with the address in it", form.href);
  const first = await text(CARD);
  check(await until(async () => (await text(CARD)) !== first, 4000), "the time left counts down");
  await press(CARD, "Copy address");
  check((await until(() => js("navigator.clipboard.readText()"))) === ADDRESS, "Copy copies the address");
  await both("2-sign-in-open");
  await press(CARD, "Close sign-in");
  check((await says(CARD, /No apps yet\./)) && (await now()).signin === null, "Close closes sign-in at once", await text(CARD));

  /* ---------- the page Claude's sign-in goes to ---------- */
  const begin = async () => {
    if (!(await now()).signin) await ask("POST", "/api/connected-apps/open", {}, cookie);
    const b = claude.begin((await claude.discover())!);
    return { b, id: (await claude.browse(b.url)).to!.split("#/connect/")[1] };
  };
  const one = await begin();
  check(await connectPage(one.id) && await says(PAGE, /Connect Claude/), "Claude's sign-in shows which app asks", await text(PAGE));
  check((await text(PAGE)) === `Connect Claude App claude.ai Machine ${machine} Make a passkey`, "with no passkey of yours, Claude can't be connected yet", await text(PAGE));
  check(await js(`!document.querySelector("header.top, .drawer--left, dialog[open]")`), "with nothing else on the page");
  await both("3-no-passkey");
  await press(PAGE, "Make a passkey");
  const made = await ask("GET", `/api/connected-apps/requests/${one.id}`, undefined, cookie);
  check((await says(PAGE, /Connect only if you just added agentbook to Claude\. Claude can then read all your threads, tasks, pages and docs\. Connect$/)) && made.passkey === true && made.kept === false && made.origin === URL_, "one press makes a passkey, and Connect is there", [await text(PAGE), JSON.stringify(made)].join("\n      "));
  const devices = (await ask("GET", "/api/devices", undefined, cookie)).devices;
  check(devices.every((x: Json) => !x.signs), "and no machine was changed for it", JSON.stringify(devices));
  check(!/Control/.test(await text(PAGE)), "with nothing for an app to control yet, there's no switch for it");
  await both("4-connect");
  // As it is for someone whose machine keeps other passkeys, or keeps theirs for another address.
  for (const [what, re, href, why] of [
    [{ passkey: false, kept: true }, / trusts none of your passkeys\. Passkeys$/, "#/people/oscar/settings/passkeys", "where the machine trusts other passkeys than yours, the page sends you to Passkeys"],
    [{ origin: "https://box.tail0.ts.net:4410" }, /Open box\.tail0\.ts\.net:4410$/, `https://box.tail0.ts.net:4410/#/connect/${one.id}`, "where yours sign at another address of this page, the page leads there"],
  ] as const) {
    also = (said) => ({ ...said, ...what });
    await connectPage(one.id);
    check((await says(PAGE, re)) && (await js(`document.querySelector("${PAGE} a.btn").getAttribute("href")`)) === href && !(await js(`!!document.querySelector("${PAGE} button.btn")`)), why, await text(PAGE));
  }
  also = null;
  await connectPage(one.id);
  await says(PAGE, /Connect only/);
  await finger(false);
  await press(PAGE, "Connect");
  check((await says(".toast", /passkey/i)) && (await says(PAGE, /^Connect Claude/)) && !(await now()).apps.length, "with no finger of yours, nothing's connected, and the page stays", await text(".toast"));
  await finger(true);
  await press(PAGE, "Connect");
  await atClaude();
  const { code } = claude.back(one.b, callback);
  check(!!code, "your passkey connects Claude, and your browser goes back to Claude", callback);
  const tokens = (await claude.trade(one.b, code!)).body as Json;
  for (let i = 0; i < 2; i++) await claude.call(tokens.access_token, "tools/call", { name: "needs_you", arguments: {} });

  /* ---------- turned down, and closed ---------- */
  const two = await begin();
  await connectPage(two.id);
  await says(PAGE, /Connect Claude/);
  await press(PAGE, "Close");
  await atClaude();
  check(claude.back(two.b, callback).error === "access_denied", "the X turns Claude down, and Claude hears so", callback);
  // The same sign-in in two tabs, answered in one.
  const three = await begin();
  await connectPage(three.id);
  await says(PAGE, /Connect only/);
  const second = await browser.openTab(cookie, 1280, 900);
  await second.cdp("Page.navigate", { url: `${URL_}/?twice=1#/connect/${three.id}` });
  await until(() => second.js(`/Connect only/.test(document.body.innerText)`));
  await second.js(`document.querySelector('${PAGE} [aria-label="Close"]').click()`);
  await until(() => second.js(`location.href.startsWith("https://claude.ai/")`));
  // In front again: a click in a tab that's behind another takes Chrome 5 s.
  await cdp("Page.bringToFront");
  await press(PAGE, "Connect");
  check(await says(PAGE, /^Couldn't connect the app That sign-in was answered already\. Start again from the app\. Connected apps$/) && !(await text(".toast")), "answered in another tab, the page says so, once", [await text(PAGE), await text(".toast")]);
  // A connection lost on the way: the buttons are there again, and nothing's connected.
  const lost = await begin();
  await connectPage(lost.id);
  await says(PAGE, /Connect only/);
  drop = true;
  await press(PAGE, "Connect");
  check((await says(".toast", /^Couldn't reach agentbook\. Try again\.$/)) && (await until(() => js(`[...document.querySelectorAll("${PAGE} button")].every((b) => !b.disabled)`))) && (await now()).apps.length === 1, "a connection lost on the way says so, and the page can try again", await text(".toast"));
  drop = false;
  // What an app with Control could do, there to pick as it connects.
  also = (said) => ({ ...said, request: { ...said.request, controls: true } });
  await connectPage(lost.id);
  await until(() => js(`!!document.querySelector("${PAGE} input[role=switch]")`));
  await click(`${PAGE} .switch`);
  check(await says(PAGE, /Claude can then read and change all your threads/), "with Control on, the page says Claude can change things too", await text(PAGE));
  await press(PAGE, "Connect");
  await atClaude();
  await claude.trade(lost.b, claude.back(lost.b, callback).code!);
  const both2 = (await now()).apps;
  check(both2.length === 2 && both2[1].control === true, "and Claude is connected with Control", JSON.stringify(both2));
  also = null;
  for (const x of (await now()).apps.slice(1)) await ask("POST", `/api/connected-apps/${x.id}/remove`, {}, cookie);
  const shut = await begin();
  await connectPage(shut.id);
  await says(PAGE, /Connect only/);
  await ask("POST", "/api/connected-apps/close", {}, cookie);
  await press(PAGE, "Connect");
  check(await says(PAGE, /^Couldn't connect the app Sign-in closed\. Press Add in Connected apps, then start again from the app\. Connected apps$/) && !(await text(".toast")), "with sign-in closed meanwhile, the page says so, once", [await text(PAGE), await text(".toast")]);
  await both("5-closed");
  await press(PAGE, "Connected apps");
  check(await says(CARD, /Claude Used/), "and leads to Connected apps, where Claude is");

  /* ---------- Claude, connected ---------- */
  check(await js(`[...document.querySelectorAll(".set-nav a")].some((a) => /Connected apps\\s*1/.test(a.innerText))`), "the menu counts it");
  await both("6-connected");
  await press(CARD, "Claude");
  const DIALOG = "dialog[open]";
  check(await says(DIALOG, /^Claude Connected \w+ \d+, \d{4} Used .*Log 2 calls today Remove$/), "its panel says when it connected, when it called last, and how often today", await text(DIALOG));
  await both("7-app");
  await press(DIALOG, "Log");
  check(await says(DIALOG, /^Claude log What needs you .*What needs you /), "its log has each call, by what it asked", await text(DIALOG));
  await both("8-log");
  await tab.key("Escape");
  check(await says(DIALOG, /^Claude Connected /), "Escape goes back from the log to the app", await text(DIALOG));

  // With something to control: the switch takes your passkey.
  also = (said) => ({ ...said, controls: true });
  await settings();
  await press(CARD, "Claude");
  await until(() => js(`!!document.querySelector("dialog[open] input[role=switch]")`));
  await finger(false);
  await click("dialog[open] .switch");
  await says(".toast", /passkey/i);
  check((await now()).apps[0].control === false, "Control turns on only with your passkey");
  await finger(true);
  await click("dialog[open] .switch");
  check(await until(async () => (await now()).apps[0].control === true), "which turns it on");
  check(await until(() => js(`document.querySelector("dialog[open] input[role=switch]").checked`)), "and the switch says so");
  await both("9-control");
  await click("dialog[open] .switch");
  check(await until(async () => (await now()).apps[0].control === false), "off takes nothing");
  also = null;

  /* ---------- its address off, cut off, and removed ---------- */
  also = (said) => ({ ...said, error: "The address was turned off in Tailscale. Press Add to open the port again." });
  await settings();
  check(await says(CARD, /Check the address The address was turned off in Tailscale\. Press Add to open the port again\. Claude Used/), "with the address off while Claude uses the address, the card says so and what to do", await text(CARD));
  also = null;
  await claude.trade(one.b, code!);
  await settings();
  check(await says(CARD, /Claude Cut off/), "an app that was cut off says so", await text(CARD));
  await press(CARD, "Claude");
  check(await says(DIALOG, /Cut off The sign-in was used twice\./), "with why", await text(DIALOG));
  await both("10-cut-off");
  await press(DIALOG, "Remove");
  await press(DIALOG, "Remove Claude?");
  check((await says(CARD, /No apps yet\./)) && !(await now()).apps.length && !(await js("document.querySelector('dialog[open]')")), "Remove asks once more, then takes it off", await text(CARD));

  /* ---------- an app that connects while you look ---------- */
  await press(CARD, "Add app");
  await says(CARD, /Closes in/);
  const four = await begin();
  const watch = await browser.openTab(cookie, 1280, 900);
  await connectPage(four.id);
  await says(PAGE, /Connect only/);
  await press(PAGE, "Connect");
  await atClaude();
  await watch.go("#/people/oscar/settings/connected-apps");
  await until(() => watch.js(`/Closes in/.test(document.querySelector("${CARD}")?.innerText || "")`));
  await claude.trade(four.b, claude.back(four.b, callback).code!);
  check(await until(() => watch.js(`/Claude\\s+Not used yet/.test(document.querySelector("${CARD}").innerText) && !/Closes in/.test(document.querySelector("${CARD}").innerText)`), 8000), "Settings shows an app as it connects, and sign-in closed");

  /* ---------- signed out, and someone else ---------- */
  const five = await begin();
  const stranger = await browser.openTab("none=1", 1280, 900);
  await stranger.cdp("Page.navigate", { url: `${URL_}/#/connect/${five.id}` });
  check(await until(() => stranger.js(`!!document.querySelector('[data-auth="login"]') && location.hash === "#/connect/${five.id}"`)), "signed out, the page asks you to sign in, and keeps where Claude sent you");
  await stranger.cdp("Network.setCookie", { url: URL_, name: cookie.slice(0, cookie.indexOf("=")), value: cookie.slice(cookie.indexOf("=") + 1) });
  await stranger.cdp("Page.reload");
  check(await until(() => stranger.js(`/Connect only if you just added agentbook to Claude/.test(document.body.innerText)`)), "and once you're in, there it is");
  const guest = (await ask("POST", "/api/auth/test-person", { username: "guest" })).cookie as string;
  const theirs = await browser.openTab(guest, 1280, 900);
  await theirs.cdp("Page.navigate", { url: `${URL_}/#/connect/${five.id}` });
  check(await until(() => theirs.js(`document.querySelector("${PAGE}")?.innerText.replace(/\\s+/g, " ").trim() === "Couldn't connect the app Only this page's person connects apps."`)), "someone else on this page can't connect an app to it, and is told so", (await theirs.js(`document.body.innerText`)) as string);
  await theirs.go("#/people/guest/settings");
  check((await until(() => theirs.js(`!!document.querySelector("#set-passkeys")`))) && !(await theirs.js(`!!document.querySelector("${CARD}") || /Connected apps/.test(document.querySelector(".set-nav").innerText)`)), "someone else on this page has no Connected apps in their Settings");
  check(!browser.errors.length, "and nothing threw on the page", browser.errors.join("\n"));
} catch (e) {
  check(false, "the test ran to its end", `${(e as Error).stack}`);
} finally {
  server.kill("SIGTERM");
  await close();
  doc.close();
  if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
