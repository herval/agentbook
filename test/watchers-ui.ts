#!/usr/bin/env node
// New watcher, in a real browser (web/components/routines/WatcherForm.tsx; design/watchers.md): the
// sentence read into When and Then pills (who runs it, where, and what it does), a yellow part with its fixes, a pill
// opening its field, Test's result, Turn it on asking first and then making it, and the watcher's own page with its
// pills and how its check went. Against a
// real server and the stand-in for GitHub. AGENTBOOK_SHOT_DIR=<folder> keeps a screenshot of each step.
// Run: node test/watchers-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pull } from "./fake-gh-pulls.ts";
import { startGitHub } from "./fake-github.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-watchers-ui-")));
const PORT = testPort(7905, 15);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const TOKEN = "github_pat_oscar_watchui_0123456789";
const GH_FILE = path.join(HOME, "gh.json");
const PROJECT = path.join(HOME, "dev", "storefront");
fs.mkdirSync(PROJECT, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string, detail?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && detail !== undefined ? `\n      ${JSON.stringify(detail)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 20e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(120);
  }
  return null;
};

const now = new Date().toISOString();
fs.writeFileSync(
  GH_FILE,
  JSON.stringify({
    tokens: { [TOKEN]: { login: "oscar", name: "Oscar", repos: ["acme/storefront", "acme/api"] } },
    repos: {
      "acme/storefront": {
        pushedAt: now,
        pulls: [pull({ repo: "acme/storefront", number: 31, title: "Charge tax on the cart", head: "tax", author: "maria", files: [["billing/tax.ts", 9, 2]] }), pull({ repo: "acme/storefront", number: 32, title: "New footer", head: "footer", author: "maria", files: [["web/footer.tsx", 3, 1]] })],
      },
      "acme/api": { pushedAt: now },
    },
  }),
);
const site = await startGitHub({ ghFile: GH_FILE });
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_GITHUB_API_URL: site.url, AGENTBOOK_CONNECTOR_TICK_MS: "200", AGENTBOOK_CONNECTOR_MIN_EVERY: "1" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR!, { recursive: true });
const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-watchers-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...json };
}

async function openTab(cookie: string) {
  const endpoint = await until(async () => {
    const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
    return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws!.addEventListener("open", resolve);
    ws!.addEventListener("error", reject);
  });
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const errors: string[] = [];
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  });
  const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
  const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1180, height: 1300, deviceScaleFactor: 2, mobile: false });
  const eq = cookie.indexOf("=");
  await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
  const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const go = (hash: string) => cdp("Page.navigate", { url: `${URL}/${hash}` });
  const shot = async (name: string) => {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const { result } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
  };
  return { js, go, shot, errors };
}

// Typing into a field React keeps, and pressing a button by its words.
const type = (sel: string, text: string) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set; set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
const press = (label: string, within = "document") => `(() => { const b = [...${within}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && !x.disabled); b?.click(); return !!b; })()`;
const textOf = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.textContent.trim())`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const me = await req("POST", "/api/auth/test-person", { body: { username: "oscar" } });
  const cookie = me.cookie;
  await req("POST", "/api/workspaces", { cookie, body: { repo: "acme/storefront", folder: { machine: "orchard", path: PROJECT } } });
  const conn = await req("POST", "/api/connectors", { cookie, body: { kind: "github", api_key: TOKEN, states: [] } });
  check(conn.status === 200, "GitHub is connected", conn.error);
  const tab = await openTab(cookie);
  // Routines is your profile's tab: its old address forwards there, and it's one list, not a section per machine.
  await tab.go("#/people/oscar/routines");
  check(await until(async () => (await tab.js("location.hash")) === "#/people/oscar/routines"), "#/routines, the old page, forwards to your profile's Routines tab", await tab.js("location.hash"));
  check(await until(() => tab.js("!!document.querySelector('.machine-agents .card.rl') && !document.querySelector('.machine-card')")), "which is one list, with no section per machine");
  check(await until(() => tab.js(press("New"))), "Routines has one New, for routines and watchers alike");
  check(await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')")), "which opens the form, with a box to say it in");
  check(await until(() => tab.js(`${textOf(".wch-presets .pill")}.includes("PRs waiting for my review")`)), "and the presets for what's connected");
  await tab.shot("1-new-watcher");

  await tab.js(type(".wch-say textarea", "Watch for PRs in storefront that touch billing or look risky, and have Claude review them"));
  await tab.js(press("Read it"));
  const when = await until(async () => {
    const t = await tab.js(textOf(".wch-line:first-child .wch-pill"));
    return t?.length > 2 ? t : null;
  });
  check(when && when.includes("GitHub") && when.includes("open PRs") && when.includes("acme/storefront") && when.includes("change files under billing/"), "the sentence reads into When pills", when);
  const then = await tab.js(textOf(".wch-line:nth-child(2) .wch-pill"));
  check(then?.[0] === "Claude" && then.includes("orchard") && then.includes("storefront") && then.some((x) => /^Review/.test(x)) && then.includes("a new thread for each"), "and Then pills: who runs it, where, and what it does", then);
  check(await tab.js("document.querySelectorAll('.wch-pill.is-guess').length > 0"), "what it guessed is marked as a guess");
  const yellow = await tab.js(textOf(".wch-unsure li"));
  check(yellow?.some((y) => /look risky/.test(y) && /decider/.test(y)), "a part it can't do yet is yellow, saying why", yellow);
  await tab.shot("2-read");

  await tab.js("[...document.querySelectorAll('.wch-pill')].find((p) => p.textContent === 'change files under billing/')?.click()");
  check(await until(() => tab.js("document.querySelector('.wch-fields .is-on')?.value === 'billing/'")), "a pill opens its field");
  await tab.js(press("Drop it", "document.querySelector('.wch-unsure')"));
  check(await until(async () => !(await tab.js("document.querySelector('.wch-unsure')"))), "Drop it clears the yellow part");

  await tab.js(press("Test"));
  const tested = await until(() => tab.js("document.querySelector('.wch-test')?.textContent || ''"));
  check(/1 match/.test(tested || "") && /#31/.test(tested || ""), "Test says what matches", tested);
  await tab.shot("3-tested");

  await tab.js(press("Turn it on"));
  const asked = await until(() => tab.js("document.querySelector('.wch-confirm')?.textContent || ''"));
  check(/Turn it on\?/.test(asked || "") && /starts a run for each new match/.test(asked || ""), "Turn it on asks first, saying what it'll do", asked);
  await tab.js(press("Yes, turn it on"));
  const page = await until(async () => ((await tab.js("location.hash")) as string).startsWith("#/routines/") && tab.js("document.querySelector('.wch-about')?.textContent || ''"));
  check(page && /storefront/.test(page) && /start a run for each new match/.test(page), "it's made, and its page shows what it watches and does", page);
  const checked = await until(async () => {
    const s = await tab.js("document.querySelector('.wch-about')?.textContent || ''");
    return /Checked .*: 1 match/.test(s) ? s : null;
  });
  check(checked, "and, once it's checked, how many match");
  await tab.shot("4-watcher-page");

  // What GitHub and Linear can't say is a check, which an agent writes.
  await tab.go("#/people/oscar/routines");
  check(await until(() => tab.js(press("New"))), "New again");
  await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')"));
  await tab.js(type(".wch-say textarea", "Watch the disk space on orchard and have Claude tell me when it falls below 20 GB"));
  await tab.js(press("Read it"));
  const offer = await until(async () => {
    const t = await tab.js(textOf(".wch-unsure li"));
    return t?.some((y) => /check/.test(y)) ? t : null;
  });
  check(offer && offer.some((y) => /Have an agent write a check/.test(y)), "disk space reads as a check, and the fix is an agent writing it", offer);
  await tab.shot("5-check-offer");
  await tab.js(press("Have an agent write a check"));
  const calls = () => {
    try {
      return fs.readFileSync(path.join(HOME, "fake-claude", "calls.jsonl"), "utf8");
    } catch {
      return "";
    }
  };
  const started = await until(async () => (/give it a check/.test(calls()) && /disk space on orchard/.test(calls()) ? true : null));
  check(started, "which starts an agent, told what you said and how a check works", calls().slice(-600));
  // A routine on a schedule, from the same box.
  await tab.go("#/people/oscar/routines");
  check(await until(() => tab.js(press("New"))), "New once more");
  await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')"));
  await tab.js(type(".wch-say textarea", "Every weekday at 9, have Claude post a digest of what my agents did yesterday"));
  await tab.js(press("Read it"));
  const rtWhen = await until(async () => {
    const t = await tab.js(textOf(".wch-line:first-child .wch-pill"));
    return t?.length ? t : null;
  });
  check(JSON.stringify(rtWhen) === JSON.stringify(["every weekday at 09:00"]), "a sentence that says when reads as a routine on that schedule", rtWhen);
  const rtThen = await tab.js(textOf(".wch-line:nth-child(2) .wch-pill"));
  check(rtThen?.[0] === "Claude" && rtThen.some((x) => /^Post a digest/.test(x)) && rtThen.includes("a new thread each run") && !rtThen.some((x) => /an hour/.test(x)), "and its Then is who runs it and what it does, each run a new thread", rtThen);
  check(await tab.js("![...document.querySelectorAll('.rtf-foot button')].some((b) => b.textContent.trim() === 'Test')") && (await tab.js("!!document.querySelector('.wch-fields .rtf-pills')")), "a routine shows its schedule picker, and no watcher's Test");
  await tab.shot("6-routine-read");
  await tab.js(press("Turn it on"));
  const rtAsk = await until(() => tab.js("document.querySelector('.wch-confirm')?.textContent || ''"));
  check(/runs it every weekday at 09:00, each time in a new thread/.test(rtAsk || "") && /The first run is/.test(rtAsk || "") && /about 5 model runs a week/.test(rtAsk || ""), "Turn it on says when it runs, its first run, and what that costs", rtAsk);
  await tab.js(press("Yes, turn it on"));
  const rtPage = await until(async () => ((await tab.js("location.hash")) as string).startsWith("#/routines/") && tab.js("location.hash"));
  const rid = decodeURIComponent(String(rtPage).replace("#/routines/", ""));
  const made = (await req("GET", `/api/routines/${encodeURIComponent(rid)}`, { cookie })) as Json;
  check(made.status === 200 && made.kind === "agent" && made.every?.kind === "cron" && made.every.expr === "0 9 * * 1-5" && /Post a digest/.test(made.prompt || "") && /^Every weekday at 9/.test(made.said || ""), "it's made, an agent routine on that cron, with its sentence kept", { kind: made.kind, every: made.every, said: made.said, error: made.error });

  // @ names what's yours: a list of it, a pick put in the sentence as its words and marked there, read as exactly that.
  await tab.go("#/people/oscar/routines");
  await until(() => tab.js(press("New")));
  await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')"));
  // What's yours is in once the presets are.
  await until(() => tab.js("!!document.querySelector('.wch-presets')"));
  check(/Type @ to name/.test((await tab.js("document.querySelector('.say-hint')?.textContent || ''")) as string), "the box says @ names what's yours");
  await tab.js(type(".wch-say textarea", "Every weekday at 9, have @cla"));
  const atAgents = await until(async () => {
    const t = await tab.js(textOf("#say-pop .mp-row .mp-name"));
    return t?.length ? t : null;
  });
  check(JSON.stringify(atAgents) === '["Claude"]' && JSON.stringify(await tab.js(textOf("#say-pop .mp-h--in"))) === '["Agents"]', "typing @ lists what of yours matches: here, your agent", atAgents);
  await tab.shot("7-at-list");
  // On an iPhone with its keyboard up, Safari shows the page down to just under the box, and draws a fixed box higher than
  // its numbers (web/lib/screen.ts): the list goes over the box, on screen.
  const onPhone = await tab.js(`(async () => {
    const b = document.querySelector('.wch-say textarea').getBoundingClientRect();
    const own = Object.getOwnPropertyDescriptor(window, "visualViewport");
    const shown = { width: innerWidth, height: b.bottom + 40, pageLeft: 0, get pageTop() { return scrollY; }, scale: 1, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, "visualViewport", { value: shown, configurable: true });
    const css = document.head.appendChild(document.createElement("style"));
    css.textContent = ".say-pop { margin-top: -320px; }";
    dispatchEvent(new Event("resize"));
    const r = document.querySelector("#say-pop").getBoundingClientRect();
    css.remove();
    Object.defineProperty(window, "visualViewport", own);
    dispatchEvent(new Event("resize"));
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), box: [Math.round(b.top), Math.round(b.bottom)] };
  })()`) as { top: number; bottom: number; box: number[] } | undefined;
  check(onPhone && onPhone.top >= 0 && onPhone.bottom <= onPhone.box[0] && onPhone.box[0] - onPhone.bottom < 20, "on an iPhone with its keyboard up, the list is on screen, just over the box", onPhone);
  const enter = "document.querySelector('.wch-say textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))";
  await tab.js(enter);
  const picked = await until(async () => ((await tab.js("document.querySelector('.wch-say textarea').value")) === "Every weekday at 9, have Claude " && !(await tab.js("!!document.querySelector('#say-pop')")) ? true : null), 5e3);
  check(picked, "Enter picks it: its words go in the sentence, and the list closes", await tab.js("[document.querySelector('.wch-say textarea').value, !!document.querySelector('#say-pop')]"));
  await tab.js(type(".wch-say textarea", "Every weekday at 9, have Claude summarize what merged in @store"));
  const atStore = await until(async () => {
    const t = await tab.js(textOf("#say-pop .mp-h--in"));
    return t?.length ? t : null;
  });
  check(JSON.stringify(atStore) === '["Workspaces","Repos"]', "it lists workspaces and repos too, each under its own heading", atStore);
  await tab.js(enter);
  const marks = await until(async () => {
    const t = await tab.js(textOf(".say-marks mark"));
    return t?.length === 2 ? t : null;
  });
  check(JSON.stringify(marks) === '["Claude","storefront"]', "what's picked is marked in the box", marks);
  await tab.js(press("Read it"));
  const atThen = await until(async () => {
    const t = (await tab.js("[...document.querySelectorAll('.wch-line:nth-child(2) .wch-pill')].map((x) => x.textContent.trim() + (x.classList.contains('is-guess') ? '?' : ''))")) as string[];
    return t?.length ? t : null;
  });
  check(atThen?.[0] === "Claude" && atThen.includes("storefront") && atThen.some((x) => /^Summarize what merged in storefront/.test(x)), "and it reads as exactly what was picked: that agent, in that workspace, not guesses", atThen);
  await tab.shot("8-at-read");
  await tab.js(press("Cancel"));
  // "Make x every 2 hours" is a routine on that schedule, said any usual way.
  await until(() => tab.js(press("New")));
  await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')"));
  await tab.js(type(".wch-say textarea", "Make a summary of what my agents did every two hours"));
  await tab.js(press("Read it"));
  const every2 = await until(async () => {
    const t = await tab.js(textOf(".wch-line:first-child .wch-pill"));
    return t?.length ? t : null;
  });
  check(JSON.stringify(every2) === '["every 2 hours"]' && !(await tab.js("[...document.querySelectorAll('.rtf-foot button')].some((b) => b.textContent.trim() === 'Test')")), "“every two hours” reads as a routine every 2 hours, not a watcher", every2);
  await tab.js(press("Cancel"));

  // One that doesn't say when asks, with the usual times as fixes; and the full form is a click away.
  await tab.go("#/people/oscar/routines");
  await until(() => tab.js(press("New")));
  await until(() => tab.js("!!document.querySelector('.wch .wch-say textarea')"));
  await tab.js(type(".wch-say textarea", "post a digest of what my agents did"));
  await tab.js(press("Read it"));
  const asksWhen = await until(async () => {
    const t = await tab.js(textOf(".wch-unsure li"));
    return t?.some((y) => /when it runs/.test(y)) ? t : null;
  });
  check(asksWhen && asksWhen.some((y) => /Every weekday at 9/.test(y)), "a sentence with no when asks when, offering the usual times", asksWhen);
  await tab.js(press("Every hour", "document.querySelector('.wch-unsure')"));
  check(await until(async () => JSON.stringify(await tab.js(textOf(".wch-line:first-child .wch-pill"))) === JSON.stringify(["every hour"])), "picking one sets it");
  await tab.js(press("Fill in a form instead"));
  check(await until(() => tab.js("!!document.querySelector('.rtf-name') && !document.querySelector('.wch-say')")), "and Fill in a form instead opens the full form");
  // A thread's Repeat… (#/routines/new?thread=…) opens the same editor as Flows.
  await tab.go("#/feed");
  await tab.go("#/routines/new");
  check(await until(async () => (await tab.js("location.hash")) === "#/flows/new" && (await tab.js("!!document.querySelector('.flow-edit .pw-title')"))), "#/routines/new opens the Flows editor");
  await tab.js(press("Watch"));
  const connector = await until(() => tab.js(`(() => {
    const s = document.querySelector(".flow-watch select");
    if (!s?.options[1] || s.options[1].disabled) return false;
    s.selectedIndex = 1;
    s.dispatchEvent(new Event("change",{bubbles:true}));
    return s.value;
  })()`));
  check(connector, "Watch lists enabled sources");
  await tab.js(type(".flow-watch input[aria-label=Search]", "is:pr is:open repo:acme/storefront"));
  await tab.js(type(".flow-watch .pw-f input", "billing/"));
  await tab.js(press("Test watch"));
  const watchResult = await until(() => tab.js("document.querySelector('.flow-watch .flow-match,.flow-watch [role=alert]')?.innerText"));
  check(/1 match/.test(watchResult || "") && /#31/.test(watchResult || ""), "Testing the watch in a flow previews matching items", watchResult);
  await tab.shot("flow-watch");
  check(!tab.errors.length, "with no errors on the page", tab.errors);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid);
  } catch {}
  server.kill();
  site.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
