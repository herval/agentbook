#!/usr/bin/env node
// Goals in a real browser (web/components/bar/StartButton.tsx, thread/GoalBar.tsx, post/PlanSteps.tsx): the menu beside
// Start and /goal typed in the box, the bar on a thread's card and page with its button and the dialog behind it, and a
// lead's plan with a step on each line, on a computer and a phone. Its agent is the stand-in Codex, whose rounds are what
// FAKE_GOAL's file says (fake-step.ts).
// Run: node test/goals-ui.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { GoalRound } from "./fake-step.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { claudeGoals } from "./harness-goals.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goals-ui-"));
const PORT = testPort(7650);
const URL = `http://127.0.0.1:${PORT}`;
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const ROUNDS = path.join(HOME, "goal.json");
const project = path.join(HOME, "dev", "shop");
for (const d of [project, path.join(HOME, "cli"), path.join(HOME, "claude")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: "0", CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
  AGENTBOOK_CODEX_BETWEEN_MS: "1000", AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_SETTLE_MS: "60000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_CODEX", "CLAUDE_JOB_DIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, detail: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${cond ? "" : `  [${typeof detail === "string" ? detail : JSON.stringify(detail)}]`}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until<T>(f: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 15e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) {
    const x = await f();
    if (x) return x;
  }
  return null;
}
let COOKIE = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), cookie: COOKIE }, body: body ? JSON.stringify(body) : undefined });
  if (!COOKIE) COOKIE = (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body?: unknown) => req("POST", p, body || {});
const rounds = (r: GoalRound) => fs.writeFileSync(ROUNDS, JSON.stringify(r));
const threadOf = async (goal: string): Promise<Json | null> => (await stateOf(get)).sessions?.find((s: Json) => s.goal?.text === goal) || null;
const goalOf = async (id: string): Promise<Json> => (await get(`/api/sessions/${id}`)).goal || {};

rounds({ say: "Two checks still fail.", ms: 400 });
const daemon = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: { ...process.env, FAKE_GOAL: ROUNDS } });
await until(() => fs.existsSync(SOCK));
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-goals-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

async function connectChrome() {
  const endpoint = await until(() => {
    try {
      const [p, ep] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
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
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return async (url: string, width = 1280, height = 960) => {
    const { targetId } = (await send("Target.createTarget", { url: "about:blank" })).result;
    const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
    const cdp = (method: string, params: object = {}) => send(method, params, sid);
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
    if (width < 600) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    const eq = COOKIE.indexOf("=");
    await cdp("Network.setCookie", { url: URL, name: COOKIE.slice(0, eq), value: COOKIE.slice(eq + 1) });
    await cdp("Page.navigate", { url: URL + url });
    const js = async <T = string>(expression: string): Promise<T> => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    return {
      cdp, js,
      // A real press on what `el` finds, once it's there and stays where it is (a page that loads moves what it has). A
      // thread's card still goes up the feed as that needs you, between the look and the press: one that lands on something
      // else is turned away before the page hears of it, and made again, as harness-chrome.ts does.
      async press(el: string, tries = 5): Promise<void> {
        let was = "";
        const at = await until(async () => {
          const now = await js<number[] | null>(`(() => { const e = ${el}; if (!e || e.disabled) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); const at = [r.x + r.width / 2, r.y + r.height / 2]; return e.contains(document.elementFromPoint(...at)) ? at : null; })()`);
          const still = !!now && was === now.join();
          was = now?.join() || "";
          return still && now;
        }, 8000);
        if (!at) throw new Error(`nothing to press: ${el}`);
        await js(`(() => {
          let missed = false;
          const events = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
          const guard = (ev) => {
            if (ev.type === "pointerdown") missed = !(${el})?.contains(ev.target);
            if (missed) ev.preventDefault(), ev.stopImmediatePropagation();
          };
          for (const k of events) addEventListener(k, guard, true);
          window.testMissed = () => (events.forEach((k) => removeEventListener(k, guard, true)), missed);
        })()`);
        // Both at once: nothing moves from under the mouse in between.
        await Promise.all(["mousePressed", "mouseReleased"].map((type) => cdp("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 })));
        if ((await js<boolean>("!!window.testMissed?.()")) && tries > 1) return this.press(el, tries - 1);
        await sleep(120);
      },
      type: (text: string) => cdp("Input.insertText", { text }),
      async shot(name: string) {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      },
    };
  };
}

// What the box says and does now, and the menu beside its button.
const BOX = `(() => { const f = document.querySelector("form[data-launch]"); const b = f?.querySelector("ab-box"); return f && JSON.stringify({ button: f.querySelector("[data-start]")?.getAttribute("aria-label"), box: b?.getAttribute("aria-label"), asks: b?.dataset.ph, says: b?.innerText.trim(), menu: !!f.querySelector(".start-more"), admin: [...f.querySelectorAll(".opt")].some((o) => /Admin/.test(o.getAttribute("aria-label") || "")), focus: document.activeElement === b }); })()`;
const row = (text: string) => `[...document.querySelectorAll("[role=menu] [role^=menuitem]")].find((x) => x.innerText.trim() === ${JSON.stringify(text)})`;
const MORE = `document.querySelector("form[data-launch] .start-more")`;
const card = (id: string) => `[...document.querySelectorAll(".goalbar")].find((x) => x.closest("article, [data-post], [data-thread]")?.outerHTML.includes(${JSON.stringify(id)}))`;

try {
  await until(() => fetch(`${URL}/api/health`).then((r) => r.ok, () => false), 30e3);
  await req("POST", "/api/auth/test-person", { username: "olga" });
  await until(async () => (await stateOf(get)).agents?.some((a: Json) => a.id === "codex"));
  const open = await connectChrome();
  const page = await open("/");
  const box = async (): Promise<Json> => JSON.parse((await page.js(BOX)) || "{}");
  await until(async () => (await box()).menu, 25e3);

  // ---------- the menu beside Start ----------
  const plain = await box();
  check(plain.button === "Start thread" && !plain.admin, "a new thread is an ordinary one", plain);
  await page.press(MORE);
  const rows = await page.js<string[]>(`[...document.querySelectorAll("[role=menu] [role^=menuitem]")].map((x) => x.innerText.trim() + (x.getAttribute("aria-checked") === "true" ? " *" : ""))`);
  check(rows?.join() === "Start thread *,Start as a goal", "the menu beside Start has two ways, the one it does ticked", rows);
  await page.shot("goal-menu");
  await page.press(row("Start as a goal"));
  const armed = await until(async () => ((b) => b.button === "Start goal" && b)(await box()));
  check(armed?.asks === "What should be true at the end?" && armed.box === "Goal", "picked, the button starts a goal and the box asks for one", armed || (await box()));
  check(armed?.admin, "on Admin, which its agent's chip says", armed);
  await page.press(MORE);
  await page.press(row("Start thread"));
  const back = await box();
  check(back.button === "Start thread" && !back.admin, "and back, it's an ordinary one, on the access it had", back);

  // ---------- typed ----------
  await page.press(`document.querySelector("form[data-launch] ab-box")`);
  await page.type("/goal Every check on main passes");
  const typed = await until(async () => ((b) => b.button === "Start goal" && b)(await box()));
  check(typed?.admin, "/goal typed in the box does the same", typed || (await box()));
  await page.press(`document.querySelector("form[data-launch] [data-start]")`);
  const GOAL = "Every check on main passes";
  const lead = await until(() => threadOf(GOAL));
  check(lead?.goal.by === "you" && (await get(`/api/sessions/${lead?.id}`)).admin === true, "it starts with the words after /goal, on Admin", lead);
  const after = await until(async () => ((b) => b.button === "Start thread" && !b.says && b)(await box()));
  check(after && !after.admin, "and the box is an ordinary one again", after || (await box()));

  // ---------- the bar ----------
  const bar = async (id: string): Promise<Json> => JSON.parse((await page.js(`(() => { const b = ${card(id)}; return b && JSON.stringify({ is: b.dataset.goal, says: b.querySelector("b")?.firstChild?.textContent.trim(), why: b.querySelector(".goalbar-w > span")?.innerText, act: b.querySelector("[data-goal-act]")?.innerText }); })()`)) || "{}");
  const press = async (id: string) => page.press(`${card(id)}?.querySelector("[data-goal-act]")`);
  const live = await until(async () => ((b) => b.why === "Two checks still fail." && b)(await bar(lead!.id)));
  check(live?.is === "live" && live.says === "Working" && live.act === "Pause", "its card says that it's working, and its agent's own reason", live || (await bar(lead!.id)));
  await press(lead!.id);
  const paused = await until(async () => ((b) => b.is === "paused" && b)(await bar(lead!.id)));
  check(paused?.says === "Paused" && paused.act === "Resume" && (await goalOf(lead!.id)).state === "paused", "Pause holds it", paused || (await bar(lead!.id)));
  await until(async () => !(await get(`/api/sessions/${lead!.id}`)).busy);

  // ---------- unfolded, and edited ----------
  const DIALOG = `document.querySelector("dialog[open][aria-label=Goal]")`;
  const more = (id: string) => `${card(id)}?.querySelector(".goalbar-more")`;
  const under = (id: string) => page.js<string>(`${more(id)}?.innerText.replace(/\\s+/g, " ").trim() || ""`);
  const edit = async (id: string) => {
    if (!(await page.js(`!!${more(id)}`))) await page.press(`${card(id)}?.querySelector(".goalbar-t")`);
    await page.press(`[...(${more(id)}?.querySelectorAll("button") || [])].find((b) => b.innerText.trim() === "Edit goal")`);
    await until(() => page.js(`!!${DIALOG}`));
  };
  await page.press(`${card(lead!.id)}?.querySelector(".goalbar-t")`);
  const shown = await until(() => under(lead!.id));
  check(/^\d+ rounds?\b.* Edit goal$/.test(shown || "") && !(await page.js(`!!${DIALOG}`)), "a press on the bar unfolds what it used, right there: no window, and nothing the bar or the title says", shown);
  await page.shot("goal-open");
  await edit(lead!.id);
  const form = JSON.parse((await page.js(`(() => { const d = ${DIALOG}; return JSON.stringify({ title: d.querySelector(".viewer-t").textContent, words: d.querySelector("textarea").value, limits: [...d.querySelectorAll("select option")].map((o) => o.textContent), buttons: [...d.querySelectorAll("footer button")].map((b) => b.innerText.trim()) }); })()`)) || "{}");
  check(form.title === "Edit goal" && form.words === GOAL && form.limits?.[0] === "Never" && form.limits.some((x: string) => /token/.test(x)) && form.buttons?.join() === "Remove,Save", "Edit goal has its words and when it stops, and that's all", form);
  await page.shot("goal-dialog");
  await page.js(`(() => { const s = ${DIALOG}.querySelector("select"); s.value = [...s.options].find((o) => /round/.test(o.textContent)).value; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await page.press(`[...${DIALOG}.querySelectorAll("button")].find((b) => b.innerText.trim() === "Save")`);
  check((await until(async () => (await goalOf(lead!.id)).limit?.rounds > 0)) && (await until(() => page.js(`!${DIALOG}`))), "a limit is saved, and the window closes", await goalOf(lead!.id));
  check(await until(async () => / · Stops after \d+ rounds Edit goal$/.test(await under(lead!.id))), "which the unfolded bar says", await under(lead!.id));
  await press(lead!.id);
  check(await until(async () => (await bar(lead!.id)).is === "live"), "Resume has it go on", await bar(lead!.id));
  rounds({ say: "All twelve pass on main.", ms: 200, end: "done" });
  const done = await until(async () => ((b) => b.is === "done" && b)(await bar(lead!.id)));
  check(done?.says === "Done" && done.why === "All twelve pass on main." && done.act === "Reopen", "met, it's done, with what was found", done || (await bar(lead!.id)));

  // Opened again with more to it, and then it can't go on.
  rounds({ say: "The key for the docs host is gone.", ms: 200, end: "blocked" });
  await press(lead!.id);
  await until(() => page.js(`!!${DIALOG}`));
  await page.js(`(() => { const t = ${DIALOG}.querySelector("textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, "Every check on main passes, and the docs are up"); t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await page.press(`[...${DIALOG}.querySelectorAll("button")].find((b) => b.innerText.trim() === "Reopen")`);
  const stuck = await until(async () => ((b) => b.is === "stuck" && b)(await bar(lead!.id)));
  check(stuck?.why === "The key for the docs host is gone." && stuck.act === "Message" && (await goalOf(lead!.id)).text.endsWith("the docs are up"), "Reopen takes other words, and one that can't go on is Stuck, with why", stuck || (await bar(lead!.id)));
  await press(lead!.id);
  check(await until(() => page.js(`document.activeElement?.closest("form[data-comment]")?.dataset.comment === ${JSON.stringify(lead!.id)}`), 3000), "whose Message puts you in its reply box");

  // ---------- a lead's plan ----------
  const group = (await post("/api/groups", { name: "Launch 2.0" })).id;
  rounds({ say: "The plan is on your feed.", ms: 300, call: ["ab_threads", { do: "plan", steps: [{ agent: "Codex", title: "Write the release notes" }, { agent: "Codex", title: "Check every link" }] }] });
  await post("/api/launch", { agent: "codex", root: project, prompt: "Launch 2.0 is out", goal: true, mode: "auto", group });
  const planner = await until(() => threadOf("Launch 2.0 is out"));
  const wants = await until(async () => ((b) => b.is === "needs" && b)(await bar(planner!.id)));
  check(wants?.act === "Answer" && wants.why === "Start 2 threads?", "a plan to OK is what the bar says it needs", wants || (await bar(planner!.id)));
  const steps = await until(() => page.js<string>(`[...document.querySelectorAll(".ask-steps li")].map((x) => x.innerText.replace(/\\s+/g, " ").trim()).join(" / ")`));
  check(steps === "Write the release notes Codex / Check every link Codex", "with a step on each line, and who takes it", steps);
  await page.js(`localStorage.setItem("agentbook.feedView", "board")`);
  await page.cdp("Page.reload");
  const small = await until(() => page.js<string>(`[...document.querySelectorAll(".bcard-ask")].map((x) => x.innerText.replace(/\\s+/g, " ").trim()).join(" / ")`), 20e3);
  check(small?.split(" / ").includes("Start 2 threads? Answer"), "a board's card, which has no room for them, opens it instead of offering its OK", small);
  await page.js(`localStorage.setItem("agentbook.feedView", "cards")`);
  await page.cdp("Page.reload");
  rounds({ say: "Both are under way.", ms: 300 });
  await page.press(`[...document.querySelectorAll(".ask button, .ask-box button, button")].find((b) => b.innerText.trim() === "OK the plan")`);
  check(await until(async () => !((await get(`/api/sessions/${planner!.id}`)).questions || []).some((q: Json) => !q.answered)), "OK the plan answers it");

  // ---------- one of Claude Code's ----------
  // It says what a goal used only once that's met, so there's no limit to keep it to.
  const fake = path.join(HOME, "fake-claude");
  fs.mkdirSync(fake);
  fs.writeFileSync(path.join(fake, "agents.json"), "[]");
  const claude = claudeGoals({ env, home: HOME, fake, project, root: path.join(TEST, "..", "plugin") }).session("cafe-0001");
  claude.hook("SessionStart", { source: "startup" });
  claude.prompt("/goal The docs build clean");
  const own = await until(() => threadOf("The docs build clean"));
  check(own?.title === "The docs build clean", "a goal typed in its own app is the thread's title, without the command", own?.title);
  await page.cdp("Page.reload");
  await edit(own!.id);
  const most = await page.js<string[]>(`[...${DIALOG}.querySelectorAll("select option")].map((o) => o.textContent)`);
  check(most?.[0] === "Never" && most.some((x) => /round/.test(x)) && !most.some((x) => /token/.test(x)), "Claude Code's goal is offered no limit of tokens", most);
  await page.press(`${DIALOG}?.querySelector("[aria-label=Close]")`);

  // ---------- what waits for a goal ----------
  rounds({ say: "One is on the docs.", ms: 7000, call: ["ab_threads", { do: "start", agent: "Codex", prompt: "linger over the docs" }] });
  await post("/api/launch", { agent: "codex", root: project, prompt: "The docs are proofread", goal: true, mode: "admin" });
  const busy = await until(() => threadOf("The docs are proofread"));
  await post(`/api/sessions/${busy!.id}/messages`, { text: "And the index", queue: true });
  const queue = await until(async () => ((q: Json[]) => q?.length === 2 && q)((await stateOf(get)).sessions?.find((s: Json) => s.id === busy!.id)?.queue));
  const TRAY = `${card(busy!.id)}?.closest("article, [data-post], [data-thread]")?.querySelector(".q-tray")?.innerText.replace(/\\s+/g, " ").trim()`;
  // On its own tab: the card is on the one with the latest message, which may be the thread it started.
  await page.press(`document.querySelector('[data-sub-tabs="${busy!.id}"] [data-sub-tab=""]')`);
  const tray = await until(() => page.js<string>(TRAY));
  check(queue?.some((m: Json) => m.goal) && /^Queued · 1 /.test(tray || "") && /And the index/.test(tray || "") && !/News/.test(tray || ""), "news for a goal waits its turn out of its person's queue", [queue, tray]);

  // ---------- on a phone ----------
  const phone = await open("/", 390, 844);
  await phone.press(`[...document.querySelectorAll("button")].find((b) => /^(New thread|New post|Write)/.test(b.getAttribute("aria-label") || ""))`);
  await until(() => phone.js(`!!${MORE}`));
  await phone.press(MORE);
  await phone.press(row("Start as a goal"));
  const sheet = JSON.parse((await phone.js(BOX)) || "{}");
  check(sheet.button === "Start goal" && sheet.focus, "on a phone the same menu is on its sheet, whose box keeps the keyboard up", sheet);
  check(await phone.js(`document.documentElement.scrollWidth <= innerWidth`), "which fits");
  await phone.shot("goal-sheet-phone");
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  daemon.kill();
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await Promise.race([gone, sleep(5000)]);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
