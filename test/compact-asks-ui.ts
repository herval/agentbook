#!/usr/bin/env node
// What needs you, answered from a compact feed, in a real browser (web/views/feed/CompactThread.tsx): a yellow box under
// each row that needs you, with what it asks and its buttons; a question that takes more is whole from the start, and
// folds; a reply that asks opens first; answered, the row is an ordinary one again. What a question says is markdown there,
// in the Chat and on its thread, but for a permission prompt's words. And a row says what its thread is on: tasks, a
// page, a group. An answer that doesn't get there, from a row or from the Chat, can be given again: words
// stay in their box, and buttons can be pressed.
// Run: node test/compact-asks-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-compact-asks-ui-")));
const PORT = testPort(7860, 30);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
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

async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ca-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

async function connectChrome() {
  const endpoint = await until(async () => {
    try {
      const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
      return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
    } catch {
      return null;
    }
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws!.addEventListener("open", resolve);
    ws!.addEventListener("error", reject);
  });
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    }
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return {
    async openTab(url: string, cookie: string, width = 1280, height = 960, mobile = false) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      await cdp("Page.navigate", { url });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      return { cdp, js, shot };
    },
  };
}

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } })).cookie as string;

  // A thread each, and what it needs.
  const thread = async (name: string, title: string) => {
    await req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: HOME } });
    await req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  };
  const turn = (name: string, running: boolean) => req("POST", `/api/procs/p-${name}/status`, { body: running ? { state: "working", turn: "start" } : { state: "idle", turn: "end" } });
  const ask = async (name: string, title: string, body: object) => {
    await thread(name, title);
    await req("POST", `/api/procs/p-${name}/questions`, { body });
  };
  const ends = async (name: string, title: string, line: string, text: string, replies: string[] = [], verdict = "needs_you") => {
    await thread(name, title);
    await req("POST", `/api/procs/p-${name}/shape`, { body: { verdict, line } });
    if (replies.length) await req("POST", `/api/procs/p-${name}/shape`, { body: { replies } });
    await req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text } });
    await req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
  };
  const fails = async (name: string, title: string, failed: string, text: string) => {
    await thread(name, title);
    await req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end", failed, text } });
  };
  await ask("wren", "Move the log sinks", { kind: "permission", title: "Allow Bash?", tool_name: "Bash", detail: "Apply the plan to *.tf, not *.bak or `old`", preview: "terraform apply -target=module.sinks", request_id: "r1" });
  await ask("kite", "Clean the build", { kind: "permission", title: "Allow Bash?", tool_name: "Bash", preview: "cd /srv/app\nrm -rf build\nmake all", request_id: "r2" });
  await ask("heron", "Ship the queue", { title: "Merge the `queue` change now?", detail: "[The change](https://example.com/pull/12) moves accounts/<id>/ with `make move`: ~$2k now, less later (~$1k).", options: ["Merge now", "Merge after the next release", "Not yet"] });
  await ask("finch", "Build the menubar", { title: "Which icon?", options: ["Outline|matches the `system` icons", "Filled"], default: "Outline", until: new Date(Date.now() + 5 * 3600e3).toISOString() });
  await ask("plover", "Forecast the bill", { kind: "text", title: "What growth should it assume?", default: "9%" });
  await ask("snipe", "Split the tests", { kind: "multi", title: "Which run every night?", options: ["Unit", "Browser", "Load"] });
  await req("POST", "/api/procs/p-snipe/questions", { body: { kind: "text", title: "At what time?" } });
  // A subthread's, and a tool with a name wider than a phone.
  const TOOL = "mcp__claude_ai_Google_Drive__download_file_content";
  await thread("quail", "Watch the queue");
  await thread("swift", "Check the alarms");
  await turn("swift", true);
  await req("POST", "/api/procs/p-swift/questions", { body: { kind: "permission", title: "Allow the download?", tool_name: TOOL, preview: "fileId: 1Zk3\nexportMimeType: text/csv", request_id: "r3" } });
  await req("POST", "/api/sessions/swift-0001/from", { cookie, body: { from: "quail-0001" } });
  await ends("dunlin", "What's in the renewal", "3 clauses matter", "The rest is the same as last year's.", ["Renew it", "Not now"]);
  await ends("tern", "Book the venue", "Three things to check first", "1. The date still works.\n2. The deposit is fine.\n3. Forty chairs are enough.", [], "blocked");
  await fails("egret", "Speed up the importer", "rate_limit", "You've hit your limit, which resets at 14:00");
  // Claude has a fallback by now, which takes nothing over because of a login.
  await req("POST", "/api/agents/claude/fallbacks", { cookie, body: { list: [{ agent: "claude", model: "sonnet" }], auto: true } });
  await fails("osprey", "Hello world", "authentication_failed", "Not logged in");
  await thread("lark", "Dinner on Friday");
  await req("POST", "/api/procs/p-lark/status", { body: { state: "idle", turn: "end" } });
  // The queue's thread is on a group, a page and a task, and the one that asks on the group; the dinner's on nothing.
  await thread("robin", "Drain the queue overnight");
  await req("POST", "/api/procs/p-robin/status", { body: { state: "idle", turn: "end" } });
  const billing = await req("POST", "/api/groups", { cookie, body: { name: "Billing", brief: "Invoices and the queue behind them." } });
  const queuePage = await req("POST", "/api/pages", { cookie, body: { title: "A page about the queue and everything that waits in line behind it until Tuesday" } });
  const queueTask = await req("POST", "/api/tasks", { cookie, body: { text: "Empty the queue" } });
  const idOf = (r: Json) => r.id || r.group?.id || r.page?.id || r.task?.id;
  for (const post of ["robin-0001", "heron-0001"]) await req("POST", `/api/groups/${idOf(billing)}/threads`, { cookie, body: { post } });
  await req("POST", `/api/pages/${idOf(queuePage)}/threads`, { cookie, body: { post: "robin-0001" } });
  await req("POST", `/api/tasks/${idOf(queueTask)}/link`, { cookie, body: { post: "robin-0001" } });

  const browser = await connectChrome();
  const boxOf = (name: string) => `document.querySelector('[data-row-ask="${name}-0001"]')`;
  type Tab = Awaited<ReturnType<typeof browser.openTab>>;
  const open = async (width: number, height: number, mobile: boolean) => {
    const tab = await browser.openTab(`${URL}/`, cookie, width, height, mobile);
    await until(() => tab.js("!!document.querySelector('[data-thread], .act-row, .compose')"));
    await tab.js("localStorage.setItem('agentbook.feedView', 'compact')");
    await tab.cdp("Page.reload");
    await until(() => tab.js("document.querySelectorAll('[data-row-ask]').length === 11"));
    return tab;
  };
  const said = (tab: Tab, name: string): Promise<string> => tab.js(`${boxOf(name)}?.innerText.replace(/\\s+/g, " ").trim() ?? null`);
  const buttons = (tab: Tab, name: string): Promise<string> => tab.js(`[...(${boxOf(name)}?.querySelectorAll("button, a.btn") || [])].map((b) => b.textContent.trim()).filter(Boolean).join("|")`);
  const press = (tab: Tab, name: string, label: string) => tab.js(`[...${boxOf(name)}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
  const rowOf = (name: string) => `document.querySelector('.feed-rows .act-row:has(a[href*="${name}-0001"]), .feed-rows a.act-row[href*="${name}-0001"]')`;
  const row = (tab: Tab, name: string): Promise<string> => tab.js(`(() => { const a = ${rowOf(name)}; return a ? a.innerText.replace(/\\s+/g, " ") : null; })()`);

  const tab = await open(1280, 1600, false);
  // A question can stay open while another thread on the same row starts and stops working.
  // The chip names a working subthread on hover, has no title for the row's own agent, and goes away at rest.
  const live = (t: Tab, name: string, title: string | null, boxed = true) => until(() => t.js(`(() => {
    const r = ${rowOf(name)}, chip = r?.querySelector(".chip--live");
    if (!r || !!${boxOf(name)} !== ${boxed} || r.querySelector(".chip--sun")) return false;
    if (!!r.querySelector(".av .on") !== ${title !== null}) return false;
    return ${title === null} ? !chip : chip?.offsetWidth > 0 && chip.innerText.trim() === "Live" && chip.title === ${JSON.stringify(title)};
  })()`), 4000);
  check(await live(tab, "heron", null), "a question alone doesn't show Live");
  await turn("heron", true);
  check(await live(tab, "heron", ""), "the agent can keep working while asking a question");
  await turn("heron", false);
  check(await live(tab, "heron", null), "the agent can end the turn without closing the question");
  await thread("ibis", "Check the queue");
  await req("POST", "/api/sessions/ibis-0001/from", { cookie, body: { from: "heron-0001" } });
  await turn("ibis", true);
  check(await live(tab, "heron", "Claude ibis is working"), "a newly started subthread shows Live above the parent's question");
  await turn("ibis", false);
  check(await live(tab, "heron", null), "Live goes when the subthread stops, and the question stays");
  await turn("quail", true);
  check(await live(tab, "quail", ""), "a working parent shows Live above a subthread's permission prompt");
  await turn("ibis", true);
  check(await live(tab, "heron", "Claude ibis is working"), "a new turn brings Live back on the same row");
  check((await tab.js("document.querySelectorAll('[data-row-ask]').length")) === 11, "every thread that needs you has a box under its row, and the idle one has none");
  check((await tab.js("document.querySelectorAll('.feed-rows .act-row .chip--sun').length")) === 0, "no row says Needs you over a box that says it");
  check((await tab.js("[...document.querySelectorAll('.feed-rows .act-row .chip')].filter((c) => c.textContent.trim() === 'Idle').length")) === 0 && /Dinner on Friday/.test(await row(tab, "lark")), `an idle thread's row doesn't say Idle (${await row(tab, "lark")})`);
  check((await said(tab, "wren"))?.startsWith("Wants to use Bash terraform apply -target=module.sinks Apply the plan") && (await buttons(tab, "wren")) === "Allow|Deny", `a command, whole, with Allow and Deny (${await said(tab, "wren")})`);
  check(/^Wants to use Bash .*cd \/srv\/app rm -rf build make all Allow Deny/.test(await said(tab, "kite")) && (await buttons(tab, "kite")) === "Allow|Deny|Show less", `a command of several lines is there whole, with Allow and Deny (${await said(tab, "kite")})`);
  check((await buttons(tab, "snipe")) === "Skip|Unit|Browser|Load|Send your choices|Show less" && /1 more after this/.test(await said(tab, "snipe")), `so is a list to pick several from, which says how many more it asks (${await said(tab, "snipe")})`);
  check((await said(tab, "quail"))?.startsWith(`Claude swift wants to use ${TOOL}`), `a subthread's is on its parent's row, by its name (${await said(tab, "quail")})`);
  check((await buttons(tab, "heron")) === "Merge now|Merge after the next release|Not yet|Skip", "a choice, as its buttons, and Skip");
  check((await said(tab, "dunlin"))?.startsWith("3 clauses matter") && (await buttons(tab, "dunlin")) === "Pick from 2|Reply|Dismiss", `one that asks in its reply: its line, the reply to pick in, Reply, and Dismiss (${await buttons(tab, "dunlin")})`);
  check((await buttons(tab, "tern")) === "Read reply|Reply|Dismiss", "with nothing to pick, its reply to read, Reply, and Dismiss");
  check(/resets at 14:00/.test(await said(tab, "egret")), `a usage limit says when it resets (${await said(tab, "egret")})`);
  check(/expired/i.test(await said(tab, "osprey")), `an expired login says so (${await said(tab, "osprey")})`);
  check(!!(await until(async () => /^Sign in\|Continue with Claude Sonnet[^|]*\|Dismiss$/.test(await buttons(tab, "osprey")))), `with Sign in first, and Continue for the fallback that waits (${await buttons(tab, "osprey")})`);
  const ways = Object.fromEntries(await Promise.all(["wren", "heron", "finch", "plover", "dunlin", "tern", "egret", "osprey"].map(async (n) => [n, (await buttons(tab, n)).split("|").find((b) => /^(Dismiss|Skip|Deny)$/.test(b))])));
  check(JSON.stringify(ways) === JSON.stringify({ wren: "Deny", heron: "Skip", finch: "Skip", plover: "Skip", dunlin: "Dismiss", tern: "Dismiss", egret: "Dismiss", osprey: "Dismiss" }), `each box has its way out with nothing to answer (${JSON.stringify(ways)})`);
  const yellow = (name: string) => tab.js(`getComputedStyle(${boxOf(name)}.firstElementChild).backgroundColor`);
  const colors = new Set(await Promise.all(["wren", "dunlin", "egret", "osprey"].map(yellow)));
  check(colors.size === 1, `all in the same yellow (${[...colors].join(", ")})`);
  await tab.shot("compact-asks-desktop");

  // What a thread is on, in its row: links of their own, over the row's, which opens the thread everywhere else.
  const on = (t: Tab, name: string): Promise<Json> => t.js(`(() => {
    const r = ${rowOf(name)}, chips = [...r.querySelectorAll(".put-in > .chip")], box = r.getBoundingClientRect();
    const at = (e) => { const b = e.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest("a")?.getAttribute("href") || ""; };
    r.scrollIntoView({ block: "center" });
    return {
      chips: chips.map((c) => c.lastElementChild.textContent.trim()).join("|"),
      edits: r.querySelectorAll(".put-add, .put-x").length,
      own: chips.every((c) => at(c) === c.getAttribute("href")),
      thread: [r.querySelector(".av"), r.querySelector("b"), r.querySelector("small")].every((e) => at(e).includes("${name}-0001")),
      inside: chips.every((c) => { const b = c.getBoundingClientRect(); return b.left >= box.left && b.right <= box.right && b.height < 24; }) && document.documentElement.scrollWidth <= innerWidth,
      tall: Math.round(box.height),
    };
  })()`);
  const all = "Empty the queue|A page about the queue and everything that waits in line behind it until Tuesday|Billing";
  await until(async () => (await on(tab, "robin")).chips === all, 5e3);
  const [robinOn, heronOn, larkOn] = [await on(tab, "robin"), await on(tab, "heron"), await on(tab, "lark")];
  check(robinOn.chips === all && !robinOn.edits && robinOn.inside, `a row says the task, page and group its thread is on, with no + or × (${JSON.stringify(robinOn)})`);
  check(robinOn.own && robinOn.thread, "each chip opens what it names, and the rest of the row the thread");
  check(heronOn.tall - larkOn.tall <= 2 && robinOn.tall - larkOn.tall <= 22, `one is beside who and where, so the row is no taller, and three take a line more at most (${heronOn.tall}, ${robinOn.tall}, and ${larkOn.tall} on nothing)`);
  check(heronOn.chips === "Billing" && heronOn.own && heronOn.thread, `so does one with a box under it (${JSON.stringify(heronOn)})`);
  check(!larkOn.chips && !larkOn.edits && larkOn.thread, `one on nothing has none (${JSON.stringify(larkOn)})`);

  // What a question says, as its agent wrote it: its words, its links, its `code`, what's bold and what's struck out.
  const drawn = (t: Tab, at: string): Promise<Json> => until(() => t.js(`(() => {
    const e = ${at}, all = (css, of = (x) => x.textContent) => [...e.querySelectorAll(css)].map(of).join("|");
    return { text: e.innerText.replace(/\\s+/g, " ").trim(), links: all("a.md-link", (a) => a.textContent + " " + a.href), code: all("code"), bold: all("strong"), items: all("li"), struck: all("del"), wide: e.scrollWidth <= e.clientWidth };
  })()`)) as Promise<Json>;
  const change = await drawn(tab, `${boxOf("heron")}.querySelector(".ask-row-q")`);
  check(change.text === "Merge the queue change now? The change moves accounts/<id>/ with make move: ~$2k now, less later (~$1k)." && change.links === "The change https://example.com/pull/12" && change.code === "queue|make move" && !change.struck && change.wide, `a question's words are markdown on a row, and nothing of them is lost (${JSON.stringify(change)})`);
  const plan = await drawn(tab, `${boxOf("wren")}.querySelector(".ask-text")`);
  check(plan.text === "Apply the plan to *.tf, not *.bak or `old`" && !plan.code, `a permission prompt's stay word for word (${JSON.stringify(plan)})`);

  // Folded in place, and opened again.
  await press(tab, "kite", "Show less");
  check((await until(async () => (await said(tab, "kite")) === "Wants to use Bash cd /srv/app… Show all")) === true, `folded, a command says how it starts, with no Allow (${await said(tab, "kite")})`);
  await press(tab, "kite", "Show all");
  check((await until(async () => /rm -rf build/.test(await said(tab, "kite")) && /Allow/.test(await buttons(tab, "kite")))) === true, "and it opens again");
  await press(tab, "finch", "Compare");
  const marked = await until(() => tab.js(`[...${boxOf("finch")}.querySelectorAll(".poll-opt")].map((o) => o.innerText.replace(/\\s+/g, " ").trim()).join("|")`));
  check(marked === "Outline matches the system icons Default|Filled", `Compare says what each option means, and which is the default (${marked})`);
  await press(tab, "tern", "Read reply");
  check(!!(await until(async () => /Forty chairs are enough/.test(await said(tab, "tern")))), "its reply is read in the box");
  check(await tab.js(`!!${boxOf("tern")}.querySelector('[data-draft="c:tern-0001"]')`), "with the box to write to it");
  await tab.shot("compact-asks-open");
  await press(tab, "tern", "Show less");
  await press(tab, "tern", "Reply");
  check(!!(await until(() => tab.js(`document.activeElement?.matches('[data-draft="c:tern-0001"]')`))), "Reply is ready to type in");

  // Answered on the row: it goes to the agent, and the row is an ordinary one again.
  const answered = (name: string) => until(async () => ((await req("GET", `/api/sessions/${name}-0001`, { cookie })).questions || []).find((x: Json) => x.answered));
  await press(tab, "wren", "Allow");
  check((await answered("wren"))?.value === "allow", "Allow allows it");
  await press(tab, "heron", "Not yet");
  check((await answered("heron"))?.value === "Not yet", "a choice is sent as it's written");
  check(await live(tab, "heron", "Claude ibis is working", false), "answering leaves Live while the subthread works");
  await turn("ibis", false);
  check(await live(tab, "heron", null, false), "the row goes idle once both are done");
  await req("POST", "/api/sessions/ibis-0001/from", { cookie, body: { from: "quail-0001" } });
  await turn("quail", false);
  check(await live(tab, "quail", null), "a permission prompt on its own has no Live indicator");
  await turn("ibis", true);
  check(await live(tab, "quail", "Claude ibis is working"), "one subthread works while another waits for permission");
  const line = `${boxOf("plover")}.querySelector("ab-box")`;
  const write = async (text: string) => {
    await tab.js(`(() => { ${line}.focus(); getSelection().selectAllChildren(${line}); document.execCommand("insertText", false, ${JSON.stringify(text)}); })()`);
    for (const type of ["keyDown", "keyUp"]) await tab.cdp("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  };
  check((await tab.js(`${line}.textContent`)) === "9%", "a question for words has its default in its box");
  await write("x".repeat(2001));
  const over = await until(() => tab.js(`[...document.querySelectorAll(".toast")].map((x) => x.innerText).find((x) => /1 character over/.test(x))`));
  check(!!over && (await tab.js(`${line}.textContent.length`)) === 2001, `an answer too long to send stays there, and says by how much (${over})`);
  await write("12%");
  check((await answered("plover"))?.value === "12%", "so are your own words, with Enter");
  await press(tab, "snipe", "Unit");
  await press(tab, "snipe", "Load");
  await press(tab, "snipe", "Send 2 choices");
  check((await answered("snipe"))?.value === "Unit, Load" && !!(await until(async () => /^At what time\?/.test(await said(tab, "snipe")))), `so are several, and its next question comes (${await said(tab, "snipe")})`);
  check(!!(await until(() => tab.js(`!${boxOf("wren")} && !${boxOf("heron")} && !${boxOf("plover")}`))), "their boxes go");
  check(!/Needs you/.test((await row(tab, "wren")) || "Needs you"), `and the row is an ordinary one (${await row(tab, "wren")})`);
  await press(tab, "dunlin", "Pick from 2");
  const lines = await until(() => tab.js(`[...${boxOf("dunlin")}.querySelectorAll(".sh-next label")].map((l) => l.textContent.trim()).join("|")`));
  check(lines === "Renew it|Not now", `what a reply says is next is lines to tick in the row's box, as in the thread (${lines})`);
  await tab.js(`${boxOf("dunlin")}.querySelector(".sh-next input").click()`);
  const picked = await until(() => tab.js(`${boxOf("dunlin")}.querySelector("form ab-box")?.value`));
  check(picked === "- Renew it", `one ticked is a line in the reply box under them (${JSON.stringify(picked)})`);
  await tab.js(`${boxOf("dunlin")}.querySelector("form button[type=submit]").click()`);
  const sent = await until(async () => (await req("GET", `/api/sessions/dunlin-0001`, { cookie })).messages?.find((m: Json) => m.from === "human"));
  check(sent?.text === "Renew it", "what you ticked goes as your message");

  // Nothing to answer: off Needs you from the box.
  await press(tab, "finch", "Skip");
  check(!!(await answered("finch")) && !!(await until(() => tab.js(`!${boxOf("finch")}`))), "Skip closes a question, and its box goes");
  await press(tab, "osprey", "Dismiss");
  check(!!(await until(() => tab.js(`!${boxOf("osprey")}`))) && (await req("GET", `/api/sessions/osprey-0001`, { cookie })).effective !== "needs", "Dismiss takes an expired login's thread off Needs you");

  const phone = await browser.openTab(`${URL}/`, cookie, 390, 844, true);
  await until(() => phone.js("document.querySelectorAll('[data-row-ask]').length >= 3"));
  check(await live(phone, "quail", "Claude ibis is working"), "Live and the subthread's prompt show together on a phone too");
  const fits = (await phone.js(`(() => { const b = ${boxOf("kite")}.getBoundingClientRect(); const r = ${rowOf("kite")}.querySelector(".av").getBoundingClientRect(); return { wide: document.documentElement.scrollWidth, left: Math.abs(b.left - r.left), right: b.right }; })()`)) as Json;
  check(fits.wide <= 390 && fits.left < 2 && fits.right <= 390, `on a phone the box is as wide as the row, and the page no wider than the screen (${JSON.stringify(fits)})`);
  const out = (await phone.js(`[...document.querySelectorAll("[data-row-ask]")].flatMap((b) => [...b.querySelectorAll(":not(.cmd *, svg *)")].filter((el) => el.getBoundingClientRect().right > b.getBoundingClientRect().right + 0.5 || (el.matches(".ask-flag, .ask-row") && el.scrollWidth > el.clientWidth + 1)).map((el) => b.dataset.rowAsk + " " + (el.className || el.tagName)))`)) as string[];
  check((await said(phone, "quail"))?.includes(TOOL) && !out.length, `nor does anything stick out of a box, with a tool's name that long (${JSON.stringify(out)})`);
  const small = await on(phone, "robin");
  check(small.chips === all && !small.edits && small.inside && small.own && small.thread, `a row on a phone has the chips too, inside the row (${JSON.stringify(small)})`);
  await turn("ibis", false);
  check(await live(phone, "quail", null), "the phone drops Live when the working sibling stops");
  await turn("ibis", true);
  check(await live(phone, "quail", "Claude ibis is working"), "the phone brings Live back without reloading or answering");
  await sleep(200);
  await phone.shot("compact-asks-phone");

  // Back to the top for a new row. On a thread of your own the agents are guests, and the chip says Working.
  await phone.js("window.scrollTo(0, 0)");
  const talk = await req("POST", "/api/talks", { cookie, body: { text: "Plan the release" } });
  for (const name of ["jay", "gull"]) {
    await thread(name, "Check the release");
    await req("POST", `/api/talks/${talk.id}/send`, { cookie, body: { mid: talk.mid, join: `${name}-0001` } });
  }
  await req("POST", "/api/procs/p-jay/questions", { body: { title: "Which build?", options: ["Beta", "Stable"] } });
  const guestsWorking = (working: boolean) => until(() => phone.js(`(() => {
    const box = document.querySelector('[data-row-ask="${talk.id}"]');
    const r = document.querySelector('.feed-rows .act-row:has(a[href*="${talk.id}"])');
    return box?.innerText.includes("Which build?") && !!r && (r.querySelector(".chip--live")?.innerText.trim() === "Working") === ${working};
  })()`), 4000);
  check(await guestsWorking(false), "a guest asking alone leaves the row at rest");
  await turn("gull", true);
  check(await guestsWorking(true), "your thread shows Working when one guest works and another asks");
  await turn("gull", false);
  check(await guestsWorking(false), "the guest's question stays after the other stops");

  // One that doesn't get there. `refuse`: what the page is told, until the next.
  const refuse = (why: string | null) => tab.js(`(() => {
    window.realFetch ||= window.fetch;
    window.fetch = ${JSON.stringify(why)} ? (url, o) => /\\/answer$/.test(String(url)) ? Promise.resolve(new Response(JSON.stringify({ error: ${JSON.stringify(why)} }), { status: 502, headers: { "content-type": "application/json" } })) : window.realFetch(url, o) : window.realFetch;
  })()`);
  const toasted = (re: RegExp) => until(() => tab.js(`[...document.querySelectorAll(".toast")].some((x) => ${re}.test(x.innerText))`), 5e3);
  await refuse("orchard is off.");
  await press(tab, "kite", "Allow");
  check(!!(await toasted(/orchard is off/)) && !!(await until(() => tab.js(`!${boxOf("kite")}.querySelector(".is-sending")`), 5e3)), "a question opened on a row can be answered again when its answer didn't get there");
  await refuse(null);
  await press(tab, "kite", "Allow");
  check((await answered("kite"))?.value === "allow", "and the next press answers it");

  // In the Chat, words go in the thread's own box.
  await req("POST", "/api/procs/p-plover/questions", { body: { kind: "text", title: "Over how many months?", detail: "[The plan](https://example.com/plan) has two parts:\n\n1. **Billing** first\n2. then `search`" } });
  await req("POST", "/api/procs/p-finch/questions", { body: { title: "Which size?", options: ["Small", "Large"] } });
  await tab.js(`localStorage.setItem('agentbook.feedView', 'chat'); location.hash = "#/?open=plover-0001"`);
  await tab.cdp("Page.reload");
  const chatBox = `document.querySelector(".cm-reply ab-box")`;
  check(!!(await until(() => tab.js(`/Over how many months/.test(document.querySelector(".cm-convo")?.innerText || "") && !!${chatBox}`))), "the Chat asks in the conversation, over the box");
  const parts = await drawn(tab, `document.querySelector(".cm-asks .ask-text")`);
  check(parts.text === "The plan has two parts: Billing first then search" && parts.links === "The plan https://example.com/plan" && parts.items === "Billing first|then search" && parts.bold === "Billing" && parts.code === "search", `in markdown too (${JSON.stringify(parts)})`);
  const inChat = async (text: string) => {
    await tab.js(`(() => { ${chatBox}.focus(); getSelection().selectAllChildren(${chatBox}); document.execCommand("insertText", false, ${JSON.stringify(text)}); })()`);
    for (const type of ["keyDown", "keyUp"]) await tab.cdp("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  };
  const months = async () => ((await req("GET", `/api/sessions/plover-0001`, { cookie })).questions || []).find((x: Json) => /months/.test(x.title));
  await inChat("y".repeat(2003));
  check(!!(await toasted(/3 characters over/)) && (await tab.js(`${chatBox}.textContent.length`)) === 2003 && !(await months())?.answered, `an answer too long stays in its box, and says by how much (${await tab.js(`${chatBox}.textContent.length`)}, ${JSON.stringify((await months())?.value)?.length})`);
  await refuse("orchard is off.");
  await inChat("18 of them");
  check(!!(await toasted(/orchard is off/)) && !!(await until(() => tab.js(`${chatBox}.textContent === "18 of them"`), 5e3)), `one that didn't get there is back in the box (${await tab.js(`${chatBox}.textContent`)})`);
  await tab.shot("chat-answer-back");
  await refuse(null);
  await inChat("18 of them");
  check(!!(await until(async () => (await months())?.value === "18 of them")) && !!(await until(() => tab.js(`${chatBox}.textContent === ""`), 5e3)), "and sent again, it answers, and the box is empty");
  await tab.js(`location.hash = "#/?open=finch-0001"`);
  const size = (label: string) => `[...document.querySelectorAll("[data-chat-answers] button")].find((b) => b.textContent.trim() === "${label}")`;
  await until(() => tab.js(`!!${size("Large")}`));
  await refuse("orchard is off.");
  await tab.js(`${size("Large")}.click()`);
  check(!!(await until(() => tab.js(`!!${size("Large")} && ${size("Large")}.disabled === false`), 5e3)), "a button that didn't get there can be pressed again");
  await refuse(null);
  await tab.js(`${size("Large")}?.click()`);
  check(!!(await until(async () => ((await req("GET", `/api/sessions/finch-0001`, { cookie })).questions || []).some((x: Json) => x.value === "Large"))), "and answers");

  // Once it's answered, on its thread.
  await tab.js(`localStorage.setItem('agentbook.feedView', 'cards'); location.hash = "#/threads/heron-0001"`);
  await tab.cdp("Page.reload");
  const was = await drawn(tab, `document.querySelector("[data-answered] .cmt-ask")`);
  check(was?.links === "The change https://example.com/pull/12" && was.code === "queue|make move" && /accounts\/<id>\//.test(was.text) && !/[`\]]/.test(was.text), `answered, a question's words stay in markdown on its thread (${JSON.stringify(was)})`);

  // In the Workbench's list, under its thread's title.
  await req("POST", "/api/procs/p-heron/questions", { body: { title: "Run `make deploy` too?", options: ["Yes", "No"] } });
  await tab.js(`localStorage.setItem('agentbook.feedView', 'workbench'); location.hash = "#/"`);
  await tab.cdp("Page.reload");
  const listed = await drawn(tab, `document.querySelector('[data-wb-row="heron-0001"] .wb-ask')`);
  check(listed?.text === "Run make deploy too?" && listed.code === "make deploy", `the Workbench lists a question with its code as code (${JSON.stringify(listed)})`);
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  try {
    server.kill("SIGTERM");
  } catch {}
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
