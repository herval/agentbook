#!/usr/bin/env node
// Choices on a reply in a real browser: when a reply has several decisions (two drafts and a cover picker; what it
// decided and what's next), each one picked is a line in the thread's box, under what's there, and unpicking takes the
// line out unless you changed it. The box's Send sends them, with In parallel beside it for two or more pieces of work.
// On the thread's page, its card in the feed and in Chat. A reply with only one decision keeps its one-click send.
// Run: node test/reply-choices-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { banner } from "./demo-shots.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { PARALLEL_SAYS } from "../web/components/thread/reply-choices.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-reply-choices-ui-")));
const PORT = testPort(7920, 30);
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
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-rc-chrome-")));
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
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;

  // Two sample cover images on disk, sent up through the thread's shape.
  const coverB = path.join(HOME, "cover-b.png");
  const coverA = path.join(HOME, "cover-a.png");
  fs.writeFileSync(coverB, banner({ accent: "#2f9e6b" }));
  fs.writeFileSync(coverA, banner({ accent: "#4f7cf7" }));

  // Thread 1: two drafts + one picture-options compare (3 decisions on one reply).
  const multiId = "multi-choice-0001";
  await req("POST", "/api/hello", { body: { proc: "p-multi", label: "starling 33", agent: "Claude", session_id: multiId, cwd: HOME } });
  await req("POST", "/api/procs/p-multi/post", { body: { title: "Draft the V-1 wingtip brief" } });
  await req("POST", "/api/procs/p-multi/shape", {
    body: {
      verdict: "needs_you",
      line: "Post copy is written; pick cover A or B before anything is scheduled",
      draft: { kind: "message", to: "YouTube Short, @ExampleHistory", via: "Metricool", body: "Title: A Spitfire pilot flipped a V-1 flying bomb with his wingtip (1944)\n\nOn 23 June 1944 Flying Officer Kenneth Collier ran out of ammunition attacking a V-1.", action: "Approve the YouTube copy" },
    },
  });
  await req("POST", "/api/procs/p-multi/shape", {
    body: {
      draft: { kind: "message", to: "Instagram Reel, @example.history", via: "Metricool", body: "This Spitfire pilot ran out of ammunition, so he flipped a flying bomb over with his wingtip.", action: "Approve the Instagram caption" },
      compare: {
        kind: "options",
        title: "Cover for the V-1 wingtip short: which one goes out?",
        action: "Use this cover",
        pictures: [
          { picture: coverB, label: "B. The bomb tipped over", text: "Bomb on its side at his wingtip.", pick: true, says: "Go with cover B, the bomb tipped over" },
          { picture: coverA, label: "A. Wing under wing", text: "Moment before the lift.", says: "Go with cover A, wing under wing" },
        ],
      },
    },
  });
  await req("POST", "/api/procs/p-multi/messages", { body: { from: "agent", text: "The copy and two covers are below, and I would use cover B." } });

  // Thread 2: a single decision (picture-options compare alone).
  const singleId = "single-choice-0001";
  await req("POST", "/api/hello", { body: { proc: "p-single", label: "wren 1", agent: "Claude", session_id: singleId, cwd: HOME } });
  await req("POST", "/api/procs/p-single/post", { body: { title: "Pick a cover" } });
  await req("POST", "/api/procs/p-single/shape", {
    body: {
      verdict: "needs_you",
      line: "Pick cover A or B",
      compare: {
        kind: "options",
        title: "Cover: which one goes out?",
        action: "Use this cover",
        pictures: [
          { picture: coverB, label: "B. Tipped", pick: true, says: "Go with cover B" },
          { picture: coverA, label: "A. Wing", says: "Go with cover A" },
        ],
      },
    },
  });
  await req("POST", "/api/procs/p-single/messages", { body: { from: "agent", text: "Pick one of the two covers below." } });

  type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof connectChrome>>["openTab"]>>;
  const browser = await connectChrome();
  // A thread's box on a tab: what's in it, and its buttons.
  const boxIn = (id: string) => `[...document.querySelectorAll('ab-box[data-draft="c:${id}"]')].at(-1)`;
  const text = (t: Tab, id: string): Promise<string> => t.js(`${boxIn(id)}?.value ?? null`);
  const has = (t: Tab, id: string, want: string) => until(async () => (await text(t, id)) === want, 3e3);
  const parallel = (t: Tab, id: string) => t.js(`(() => { const x = ${boxIn(id)}.closest("form").querySelector("[data-parallel]"); return x ? (x.checked ? "on" : "off") : "none"; })()`);
  const press = (t: Tab, id: string) => t.js(`${boxIn(id)}.closest("form").querySelector("button[type=submit]").click()`);
  // Written by hand at the end of the box, or all of it taken out.
  const write = async (t: Tab, id: string, words: string) => {
    await t.js(`(() => { const b = ${boxIn(id)}; b.focus(); const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); })()`);
    await t.cdp("Input.insertText", { text: words });
  };
  const wipe = (t: Tab, id: string) => t.js(`(() => { const b = ${boxIn(id)}; b.focus(); getSelection().selectAllChildren(b); document.execCommand("delete"); })()`);
  const answered = (id: string, n = 2) =>
    until(async () => {
      const d = await req("GET", `/api/sessions/${id}`, { cookie });
      return d.messages.length === n ? (d.messages[n - 1] as Json) : null;
    });

  // Thread 1: drafts and a picture, picked into the box.
  const tab = await browser.openTab(`${URL}/#/threads/${multiId}`, cookie, 1280, 960, false);
  const ready = await until(() => tab.js(`document.querySelectorAll(".rs-card").length === 2 && document.querySelectorAll(".vz-opt").length === 2 && !!${boxIn(multiId)}`));
  check(ready, "multi-choice reply renders both drafts, both cover options, and the thread's box");
  const marked = await tab.js('[...document.querySelectorAll(".vz-opt")].map((o) => o.querySelector(".vz-its")?.textContent || "").join("|")');
  check(marked === "Recommended|", `the picture its agent would go with says Recommended (${marked})`);
  const sends = () => tab.js(`[...document.querySelectorAll("button")].map((b) => b.textContent.trim()).filter((x) => /^(Send \\d|Send choices|In parallel|Clear)/.test(x)).join("|")`);
  check((await sends()) === "" && (await text(tab, multiId)) === "", "nothing of its own to send with: the box is what sends");

  const draft = (t: Tab, label: string) => t.js(`[...document.querySelectorAll(".rs-card .rs-acts button")].find((b) => b.textContent.includes(${JSON.stringify(label)})).click()`);
  const cover = (t: Tab, i: number) => t.js(`document.querySelectorAll(".vz-opt")[${i}].querySelector("button").click()`);
  const YT = "- Approve the YouTube copy: the message to YouTube Short, @ExampleHistory, as drafted.";
  const IG = "- Approve the Instagram caption: the message to Instagram Reel, @example.history, as drafted.";
  const [A, B] = ["- Go with cover A, wing under wing", "- Go with cover B, the bomb tipped over"];
  await write(tab, multiId, "Post both on Friday.");
  await tab.js("document.activeElement.blur()");
  await draft(tab, "Approve the YouTube copy");
  check(await has(tab, multiId, `Post both on Friday.\n${YT}`), `a draft picked is a line under what's in the box (${JSON.stringify(await text(tab, multiId))})`);
  const state = (await tab.js(`(() => {
    const yt = [...document.querySelectorAll(".rs-card .rs-acts button")].find((b) => b.textContent.includes("Approve the YouTube copy"));
    return { pressed: yt.getAttribute("aria-pressed"), on: yt.closest(".rs-card").classList.contains("is-on"), typing: !!document.activeElement.closest("ab-box") };
  })()`)) as Json;
  check(state.pressed === "true" && state.on && !state.typing, `the draft says it's picked, and the cursor isn't put in the box (${JSON.stringify(state)})`);
  check((await req("GET", `/api/sessions/${multiId}`, { cookie })).messages.length === 1, "nothing went");
  await cover(tab, 0);
  await draft(tab, "Approve the Instagram caption");
  await cover(tab, 1);
  check(await has(tab, multiId, `Post both on Friday.\n${YT}\n${A}\n${IG}`), `the other picture takes the first one's line (${JSON.stringify(await text(tab, multiId))})`);
  check((await parallel(tab, multiId)) === "none", "drafts and pictures aren't work to do in parallel");
  await tab.js("window.scrollTo(0, document.body.scrollHeight)");
  await sleep(120);
  await tab.shot("multi-desktop");

  const phoneTab = await browser.openTab(`${URL}/#/threads/${multiId}`, cookie, 390, 844, true);
  await until(() => phoneTab.js(`document.querySelectorAll(".vz-opt").length === 2 && !!${boxIn(multiId)}`));
  await draft(phoneTab, "Approve the YouTube copy");
  await draft(phoneTab, "Approve the Instagram caption");
  // Three lines tall, which three picks are over in any font (Linux's is smaller): the last is in view only if it scrolls.
  await phoneTab.js(`${boxIn(multiId)}.style.maxHeight = "3lh"`);
  await cover(phoneTab, 1);
  await has(phoneTab, multiId, `${YT}\n${IG}\n${A}`);
  await phoneTab.js("window.scrollTo(0, document.body.scrollHeight)");
  await sleep(120);
  check((await phoneTab.js("document.documentElement.scrollWidth")) <= 390, "on a phone the box with three picks is no wider than the screen");
  const inView = (await phoneTab.js(`(() => { const b = ${boxIn(multiId)}; return { over: b.scrollHeight - b.clientHeight, left: b.scrollHeight - b.clientHeight - b.scrollTop }; })()`)) as Json;
  check(inView.over > 0 && inView.left < 2, `in a box as tall as it gets, the line just put there is in view (${JSON.stringify(inView)})`);
  await phoneTab.js(`${boxIn(multiId)}.style.maxHeight = ""`);
  await phoneTab.shot("multi-phone");

  // Edit on a draft goes under what's picked, rather than over it.
  await tab.js(`[...document.querySelectorAll(".rs-card .rs-acts button")].find((b) => b.textContent.trim() === "Edit").click()`);
  check(await until(async () => (await text(tab, multiId))?.startsWith(`Post both on Friday.\n${YT}\n${A}\n${IG}\nAbout the message to YouTube Short`), 3e3), `Edit goes under what's picked (${JSON.stringify(await text(tab, multiId))})`);

  await wipe(tab, multiId);
  const cleared = await until(async () => (await tab.js('document.querySelectorAll(".cmt-shaped .is-on, .cmt-shaped [aria-pressed=true]").length')) === 0, 3e3);
  check(cleared && (await text(tab, multiId)) === "", "emptying the box unpicks everything");
  await draft(tab, "Approve the YouTube copy");
  check(await has(tab, multiId, YT), "and one picked again is a line again");
  await draft(tab, "Approve the YouTube copy");
  check(await has(tab, multiId, ""), "which goes as it's unpicked");

  // One that doesn't get there: the lines are back, and what was picked still is.
  await draft(tab, "Approve the YouTube copy");
  await draft(tab, "Approve the Instagram caption");
  await cover(tab, 1);
  await tab.js(`(() => { window.realFetch = window.fetch; window.fetch = (u, o) => /\\/messages$/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ error: "brick is offline." }), { status: 502, headers: { "content-type": "application/json" } })) : window.realFetch(u, o); })()`);
  await press(tab, multiId);
  check(await until(() => tab.js(`[...document.querySelectorAll(".toast")].some((x) => /brick is offline/.test(x.innerText))`)), "a message that doesn't get there says so");
  const back = await has(tab, multiId, `${YT}\n${IG}\n${A}`);
  check(back && (await tab.js('document.querySelectorAll(".cmt-shaped [aria-pressed=true]").length')) === 3, `and its lines are back in the box, with their picks (${JSON.stringify(await text(tab, multiId))})`);
  await tab.js("window.fetch = window.realFetch");
  await press(tab, multiId);
  const sentMulti = await answered(multiId);
  check(sentMulti?.from === "human" && sentMulti.text === `${YT}\n${IG}\n${A}`, `Send sends the box as it reads (${JSON.stringify(sentMulti?.text)})`);
  check((await text(tab, multiId)) === "" && !!(await until(() => tab.js('!document.querySelector(".cmt-shaped [aria-pressed]")'))), "then the box is empty, and there's nothing left to pick");

  // Thread 2: a lone choice sends on one click, with nothing in the box.
  const tab2 = await browser.openTab(`${URL}/#/threads/${singleId}`, cookie, 1280, 960, false);
  const ready2 = await until(() => tab2.js('document.querySelectorAll(".vz-opt").length === 2'));
  check(ready2, "single-choice reply renders both options");
  await cover(tab2, 1);
  const sentSingle = await answered(singleId);
  check(sentSingle?.text === "Go with cover A" && (await text(tab2, singleId)) === "", `single-choice click still sends immediately (${JSON.stringify(sentSingle?.text)})`);

  // Thread 3: what it decided and what's next, one card, with the replies an older plugin suggests in it. One of what's
  // next names a thread that isn't its agent's to read.
  const cardId = "next-card-0001";
  const nextCard = async (id: string, proc: string, label: string) => {
    await req("POST", "/api/hello", { body: { proc, label, agent: "Claude", session_id: id, cwd: HOME } });
    await req("POST", `/api/procs/${proc}/post`, { body: { title: "The sidebar's sections" } });
    await req("POST", `/api/procs/${proc}/shape`, {
      body: {
        verdict: "done",
        line: "The sidebar keeps Agents too, under Machines",
        calls: [
          { what: "Threads under Agents", chose: "Up to 5 per agent, idle ones too", other: [{ label: "Only agents, no threads" }, { label: "Only idle ones" }] },
          { what: "Which section comes first", chose: "Machines, since it has what needs you", other: { label: "Agents first" } },
        ],
        open: [
          { text: "Push main to GitHub (4 commits), then update the laptop", whose: "me", do: { label: "Push and update the laptop" } },
          { text: "Log in again on the laptop", whose: "you" },
        ],
      },
    });
    await req("POST", `/api/procs/${proc}/shape`, { body: { replies: [`Read @thread:${singleId} first`, "Not now"] } });
    await req("POST", `/api/procs/${proc}/messages`, { body: { from: "agent", text: "Agents is back under Machines." } });
  };
  await nextCard(cardId, "p-card", "jay 32");
  const tab3 = await browser.openTab(`${URL}/#/threads/${cardId}`, cookie, 1280, 960, false);
  const look = `(() => {
    const card = document.querySelector(".sh-next");
    return { cards: document.querySelectorAll(".sh-next").length, heads: [...card.querySelectorAll("h4")].map((h) => h.textContent).join("|"), radios: card.querySelectorAll("input[type=radio]").length, boxes: card.querySelectorAll("input[type=checkbox]").length, on: [...card.querySelectorAll("input:checked")].map((i) => i.closest("label").textContent.trim()).join("|"), twice: card.textContent.includes("Push and update the laptop"), quick: !!document.querySelector("#convo .quick-row"), buttons: card.querySelectorAll("button").length };
  })()`;
  await until(() => tab3.js(`!!document.querySelector(".sh-next") && !!${boxIn(cardId)}`));
  const card = (await tab3.js(look)) as Json;
  check(card.cards === 1 && card.heads === "What I decided|What's next" && card.radios === 5 && card.boxes === 3 && !card.quick && !card.twice && !card.buttons, `one card: every way of each decision, and what's next with the suggested replies in it (${JSON.stringify(card)})`);
  check(card.on === "Up to 5 per agent, idle ones too|Machines, since it has what needs you" && (await text(tab3, cardId)) === "", "what it chose is picked, and that puts nothing in the box");
  const tickIn = (t: Tab, words: string) => t.js(`[...document.querySelectorAll(".sh-next label")].find((l) => l.textContent.includes(${JSON.stringify(words)})).click()`);
  const tick = (words: string) => tickIn(tab3, words);
  const [IDLE, PUSH, READ] = ["- Threads under Agents: Only idle ones", "- Push and update the laptop", `- Read @thread:${singleId} first`];
  for (const t of ["Only agents, no threads", "Only idle ones", "Agents first", "Machines, since"]) await tick(t);
  check(await has(tab3, cardId, IDLE), `one way a decision, and back to its own takes the line out (${JSON.stringify(await text(tab3, cardId))})`);
  check((await parallel(tab3, cardId)) === "none", "one piece of work has nothing to go in parallel with");
  await tick("Push main");
  check((await has(tab3, cardId, `${IDLE}\n${PUSH}`)) && (await until(async () => (await parallel(tab3, cardId)) === "off", 3e3)), `two have In parallel by Send, off (${await parallel(tab3, cardId)})`);
  await tick("Read ");
  await has(tab3, cardId, `${IDLE}\n${PUSH}\n${READ}`);
  const picked = (await tab3.js(look)) as Json;
  check(picked.on.split("|").length === 4 && (await text(tab3, cardId)) === `${IDLE}\n${PUSH}\n${READ}`, `any number of what's next, a line each (${JSON.stringify(await text(tab3, cardId))})`);
  const chip = await tab3.js(`${boxIn(cardId)}.querySelector("[data-ref]")?.dataset.ref`);
  check(chip === `thread:${singleId}`, `what a line names is a chip in the box, as if you'd named it (${chip})`);
  await tab3.shot("next-card");

  // A line you changed is yours: unticking leaves it there.
  await tick("Push main");
  await tick("Push main");
  await write(tab3, cardId, " after lunch");
  await tick("Push main");
  const CHANGED = `${IDLE}\n${READ}\n${PUSH} after lunch`;
  check(await has(tab3, cardId, CHANGED), `a line you changed stays when it's unticked (${JSON.stringify(await text(tab3, cardId))})`);
  await tick("Not now");
  await tab3.js(`document.querySelector("[data-parallel]").click()`);
  check((await parallel(tab3, cardId)) === "on" && (await has(tab3, cardId, `${CHANGED}\n- Not now`)), "In parallel is a checkbox, and puts nothing in the box");
  await tab3.shot("next-card-parallel");
  await press(tab3, cardId);
  const sentCard = await answered(cardId);
  check(sentCard?.text === `${CHANGED}\n- Not now\n\n${PARALLEL_SAYS}`, `they go in one message, with what In parallel asks under them (${JSON.stringify(sentCard?.text)})`);
  check(sentCard?.own === `${PUSH} after lunch`, `only the line you changed is said to be your own words (${JSON.stringify(sentCard?.own)})`);
  const still = await until(() => tab3.js('!document.querySelector(".sh-next input") && document.querySelector(".sh-next")?.textContent'));
  check(/Which section comes first Machines, since/.test(String(still)) && !/Agents first|Not now/.test(String(still)), `answered, it keeps what it decided and what was next, with nothing to pick (${JSON.stringify(still)})`);
  check((await parallel(tab3, cardId)) === "none", "and In parallel goes with them");
  await tab3.shot("next-card-after");

  // Thread 4: only what's next, and no verdict to put it on (Claude Desktop's next-step box, an older plugin): the same
  // card, never buttons under the reply.
  const nextId = "next-only-0001";
  await req("POST", "/api/hello", { body: { proc: "p-next", label: "kite 4", agent: "Claude", session_id: nextId, cwd: HOME } });
  await req("POST", "/api/procs/p-next/post", { body: { title: "Competitors and product plan" } });
  await req("POST", "/api/procs/p-next/shape", { body: { replies: ["Compare the two on five trial cases", "Design the first ten minutes"] } });
  await req("POST", "/api/procs/p-next/messages", { body: { from: "agent", text: "Two of them already do this." } });
  const tab4 = await browser.openTab(`${URL}/#/threads/${nextId}`, cookie, 420, 860, true);
  await until(() => tab4.js(`!!document.querySelector(".sh-next") && !!${boxIn(nextId)}`));
  const only = (await tab4.js(look)) as Json;
  check(only.cards === 1 && only.heads === "What's next" && only.boxes === 2 && !only.radios && !only.on && !only.buttons && !only.quick, `what's next alone is the card too, with no buttons under the reply (${JSON.stringify(only)})`);
  await tab4.shot("next-only");
  await tickIn(tab4, "Design the first");
  await has(tab4, nextId, "- Design the first ten minutes");
  await press(tab4, nextId);
  const sentNext = await answered(nextId);
  check(sentNext?.text === "Design the first ten minutes" && sentNext.own === "", `one tick and Send says that line as your message, with no bullet (${JSON.stringify([sentNext?.text, sentNext?.own])})`);

  // Threads 5 and 6: the same on a card in the feed and in Chat, whose boxes are the thread's own.
  const [feedId, chatId] = ["next-feed-0001", "next-chat-0001"];
  await nextCard(feedId, "p-feed", "wren 5");
  await nextCard(chatId, "p-chat", "wren 6");
  const view = async (t: Tab, name: string, hash: string) => {
    await t.js(`(localStorage["agentbook.feedView"] = ${JSON.stringify(name)}, location.hash = ${JSON.stringify(hash)}, location.reload())`);
    await sleep(500);
  };
  const feed = await browser.openTab(`${URL}/`, cookie, 1280, 960, false);
  await view(feed, "feed", "#/");
  const onCard = `${boxIn(feedId)}?.closest("article")`;
  check(await until(() => feed.js(`!!${onCard}?.querySelector(".sh-next")`)), "a card in the feed has the reply's options, and the box under them");
  const tickCard = (words: string) => feed.js(`[...${onCard}.querySelectorAll(".sh-next label")].find((l) => l.textContent.includes(${JSON.stringify(words)})).click()`);
  await tickCard("Only idle ones");
  await tickCard("Push main");
  check((await has(feed, feedId, `${IDLE}\n${PUSH}`)) && (await parallel(feed, feedId)) === "off", `ticked there, they're in the card's box (${JSON.stringify(await text(feed, feedId))})`);
  await feed.js(`${onCard}.scrollIntoView({ block: "end" })`);
  await feed.shot("feed-card");
  await feed.js(`location.hash = "#/threads/${feedId}"`);
  await until(() => feed.js('document.querySelectorAll(".sh-next").length === 1 && !!document.querySelector(".thread-page")'));
  check((await has(feed, feedId, `${IDLE}\n${PUSH}`)) && (await feed.js('document.querySelectorAll(".sh-next input:checked").length')) === 3, "and on its page, still ticked");
  const small = await browser.openTab(`${URL}/#/threads/${feedId}`, cookie, 390, 844, true);
  await until(() => small.js(`!!document.querySelector(".sh-next") && !!${boxIn(feedId)}`));
  await tickIn(small, "Only idle ones");
  await tickIn(small, "Push main");
  await has(small, feedId, `${IDLE}\n${PUSH}`);
  await small.js("window.scrollTo(0, document.body.scrollHeight)");
  await sleep(150);
  const room = (await small.js(`({ box: Math.round(${boxIn(feedId)}.getBoundingClientRect().width), wide: document.documentElement.scrollWidth })`)) as Json;
  await small.shot("parallel-phone");
  check(room.box >= 200 && room.wide <= 390, `on a phone, In parallel leaves the words their room (${JSON.stringify(room)})`);
  await press(feed, feedId);
  check((await answered(feedId))?.text === `${IDLE}\n${PUSH}`, "Send there sends them");

  for (const [name, width, height, mobile] of [["desktop", 1280, 900, false], ["phone", 390, 844, true]] as const) {
    const chat = await browser.openTab(`${URL}/`, cookie, width, height, mobile);
    await view(chat, "chat", `#/?open=${chatId}`);
    check(await until(() => chat.js(`document.querySelectorAll(".cm-keys input").length === 3 && !!${boxIn(chatId)}`)), `Chat has them too (${name})`);
    const key = (i: number) => `document.querySelectorAll(".cm-keys input")[${i}]`;
    const top = (i: number): Promise<number> => chat.js(`${key(i)}.getBoundingClientRect().top`);
    await sleep(300);
    const at0 = await top(1);
    await chat.js(`${key(0)}.click()`);
    await has(chat, chatId, PUSH);
    const at1 = await top(1);
    check(Math.abs(at1 - at0) < 2, `the next option is where it was after a tick: the box grows into the room over it (${name}: ${at0} to ${at1})`);
    await chat.js(`[...document.querySelectorAll(".cm-way")].find((b) => b.textContent.includes("Only idle ones")).click()`);
    check((await has(chat, chatId, `${PUSH}\n${IDLE}`)) && (await parallel(chat, chatId)) === "off", `another way is a line there, and In parallel is by Send (${name}: ${JSON.stringify(await text(chat, chatId))})`);
    check(!(await chat.js('!!document.querySelector(".cm-thread > .quick-row")')) && (await chat.js("document.documentElement.scrollWidth")) <= width, `there's no row of buttons over the box, and nothing is wider than the screen (${name})`);
    await chat.shot(`chat-${name}`);
    if (!mobile) continue;
    await chat.js(`document.querySelector("[data-parallel]").click()`);
    await press(chat, chatId);
    check((await answered(chatId))?.text === `${PUSH}\n${IDLE}\n\n${PARALLEL_SAYS}`, "Send in Chat sends the box, in parallel when that's ticked");
    check(!!(await until(() => chat.js('!document.querySelector(".cm-keys, .cm-room")'))), "then there's nothing to pick, and no room kept for it");
  }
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
