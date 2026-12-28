#!/usr/bin/env node
// Batched choices on a reply in a real browser: when a reply has several decisions (two drafts + a cover picker),
// clicking each choice selects it locally and updates one confirmation bar without sending, and clicking the
// confirmation button sends every picked choice together in one message. A reply with only one decision keeps its
// one-click send with no confirmation bar. What it decided and what's next are one card, and what's next alone is that card too.
// Run: node test/reply-choices-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { banner } from "./demo-shots.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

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

  const browser = await connectChrome();
  const tab = await browser.openTab(`${URL}/#/threads/${multiId}`, cookie, 1280, 960, false);

  const ready = await until(() => tab.js('!!document.querySelector("[data-choices-bar]") && document.querySelectorAll(".rs-card").length === 2 && document.querySelectorAll(".vz-opt").length === 2'));
  check(ready, "multi-choice reply renders both drafts, both cover options, and one confirmation bar");

  const marked = await tab.js('[...document.querySelectorAll(".vz-opt")].map((o) => o.querySelector(".vz-its")?.textContent || "").join("|")');
  check(marked === "Recommended|", `the picture its agent would go with says Recommended (${marked})`);

  const initialBar = (await tab.js(`(() => {
    const bar = document.querySelector("[data-choices-bar]");
    const btn = bar?.querySelector("button.btn");
    return { text: btn?.textContent?.trim(), disabled: !!btn?.disabled, hint: bar?.querySelector(".muted")?.textContent?.trim(), hasClear: !!bar?.querySelector(".rs-ghost") };
  })()`)) as Json;
  check(initialBar.text === "Send choices" && initialBar.disabled && /Pick what you want/.test(initialBar.hint) && !initialBar.hasClear, `confirmation bar starts disabled (${JSON.stringify(initialBar)})`);

  // Pick YouTube copy, Cover A, and Instagram caption — nothing sends yet.
  await tab.js(`(() => {
    const btns = [...document.querySelectorAll(".rs-card .rs-acts button")];
    btns.find(b => b.textContent.includes("Approve the YouTube copy")).click();
  })()`);
  await sleep(150);
  const after1 = (await tab.js(`(() => {
    const bar = document.querySelector("[data-choices-bar]");
    const yt = [...document.querySelectorAll(".rs-card .rs-acts button")].find(b => b.textContent.includes("Approve the YouTube copy"));
    return { btn: bar?.querySelector("button.btn")?.textContent?.trim(), disabled: !!bar?.querySelector("button.btn")?.disabled, hint: bar?.querySelector(".muted")?.textContent?.trim(), pressed: yt?.getAttribute("aria-pressed"), cardOn: yt?.closest(".rs-card")?.classList.contains("is-on") };
  })()`)) as Json;
  check(after1.btn === "Send 1 choice" && !after1.disabled && after1.hint === "1 of 3 picked" && after1.pressed === "true" && after1.cardOn, `picking draft 1 updates the bar without sending (${JSON.stringify(after1)})`);

  const detailMid = await req("GET", `/api/sessions/${multiId}`, { cookie });
  check(detailMid.messages.length === 1, "still only 1 message on the thread after picking draft 1");

  await tab.js(`(() => {
    const opts = [...document.querySelectorAll(".vz-opt")];
    opts[1].querySelector("button").click();
    const btns = [...document.querySelectorAll(".rs-card .rs-acts button")];
    btns.find(b => b.textContent.includes("Approve the Instagram caption")).click();
  })()`);
  await sleep(150);
  const after3 = (await tab.js(`(() => {
    const bar = document.querySelector("[data-choices-bar]");
    const opts = [...document.querySelectorAll(".vz-opt")];
    return {
      btn: bar?.querySelector("button.btn")?.textContent?.trim(),
      hint: bar?.querySelector(".muted")?.textContent?.trim(),
      ready: bar?.classList.contains("is-ready"),
      hasClear: !!bar?.querySelector(".rs-ghost"),
      opt0On: opts[0]?.classList.contains("is-on"),
      opt1On: opts[1]?.classList.contains("is-on"),
    };
  })()`)) as Json;
  check(after3.btn === "Send 3 choices" && after3.hint === "3 of 3 picked" && after3.ready && after3.hasClear && !after3.opt0On && after3.opt1On, `all 3 choices selected cleanly before confirming (${JSON.stringify(after3)})`);

  // Capture desktop & phone screenshots while all 3 choices are selected above the confirmation bar.
  await tab.js('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(120);
  await tab.shot("multi-desktop");

  const phoneTab = await browser.openTab(`${URL}/#/threads/${multiId}`, cookie, 390, 844, true);
  await until(() => phoneTab.js('!!document.querySelector("[data-choices-bar]") && document.querySelectorAll(".vz-opt").length === 2'));
  await phoneTab.js(`(() => {
    const btns = [...document.querySelectorAll(".rs-card .rs-acts button")];
    btns.find(b => b.textContent.includes("Approve the YouTube copy")).click();
    btns.find(b => b.textContent.includes("Approve the Instagram caption")).click();
    document.querySelectorAll(".vz-opt")[1].querySelector("button").click();
  })()`);
  await sleep(150);
  await phoneTab.js('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(120);
  await phoneTab.shot("multi-phone");

  // Test Clear resets everything, then re-pick all 3 and confirm.
  await tab.js('document.querySelector("[data-choices-bar] .rs-ghost").click()');
  await sleep(120);
  const cleared = (await tab.js(`(() => {
    const bar = document.querySelector("[data-choices-bar]");
    return { disabled: !!bar?.querySelector("button.btn")?.disabled, on: document.querySelectorAll(".cmt-shaped .is-on").length };
  })()`)) as Json;
  check(cleared.disabled && cleared.on === 0, `Clear unpicks all selected choices (${JSON.stringify(cleared)})`);

  await tab.js(`(() => {
    const btns = [...document.querySelectorAll(".rs-card .rs-acts button")];
    btns.find(b => b.textContent.includes("Approve the YouTube copy")).click();
    btns.find(b => b.textContent.includes("Approve the Instagram caption")).click();
    document.querySelectorAll(".vz-opt")[1].querySelector("button").click();
  })()`);
  await sleep(100);
  await tab.js('document.querySelector("[data-choices-bar] button.btn").click()');

  const sentMulti = await until(async () => {
    const d = await req("GET", `/api/sessions/${multiId}`, { cookie });
    return d.messages.length === 2 ? d.messages[1] : null;
  });
  check(
    !!sentMulti &&
      sentMulti.from === "human" &&
      sentMulti.text ===
        "- Approve the YouTube copy: the message to YouTube Short, @ExampleHistory, as drafted.\n- Approve the Instagram caption: the message to Instagram Reel, @example.history, as drafted.\n- Go with cover A, wing under wing",
    `confirming sends all 3 picks together in one bulleted message (${JSON.stringify(sentMulti?.text)})`,
  );
  const barGone = await until(() => tab.js('!document.querySelector("[data-choices-bar]")'));
  check(barGone, "confirmation bar hides after the combined reply lands");

  // Thread 2: single choice sends on one click with no confirmation bar.
  const tab2 = await browser.openTab(`${URL}/#/threads/${singleId}`, cookie, 1280, 960, false);
  const ready2 = await until(() => tab2.js('document.querySelectorAll(".vz-opt").length === 2'));
  check(ready2, "single-choice reply renders both options");
  const noBar = await tab2.js('!document.querySelector("[data-choices-bar]")');
  check(noBar, "single-choice reply renders no confirmation bar");
  await tab2.js('document.querySelectorAll(".vz-opt")[1].querySelector("button").click()');
  const sentSingle = await until(async () => {
    const d = await req("GET", `/api/sessions/${singleId}`, { cookie });
    return d.messages.length === 2 ? d.messages[1] : null;
  });
  check(!!sentSingle && sentSingle.text === "Go with cover A", `single-choice click still sends immediately (${JSON.stringify(sentSingle?.text)})`);

  // Thread 3: what it decided and what's next, one card, with the replies an older plugin suggests in it.
  const cardId = "next-card-0001";
  await req("POST", "/api/hello", { body: { proc: "p-card", label: "jay 32", agent: "Claude", session_id: cardId, cwd: HOME } });
  await req("POST", "/api/procs/p-card/post", { body: { title: "The sidebar's sections" } });
  await req("POST", "/api/procs/p-card/shape", {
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
  await req("POST", "/api/procs/p-card/shape", { body: { replies: ["Use the faces under Agents too", "Not now"] } });
  await req("POST", "/api/procs/p-card/messages", { body: { from: "agent", text: "Agents is back under Machines." } });
  const tab3 = await browser.openTab(`${URL}/#/threads/${cardId}`, cookie, 1280, 960, false);
  const look = `(() => {
    const card = document.querySelector(".sh-next");
    return { cards: document.querySelectorAll(".sh-next").length, heads: [...card.querySelectorAll("h4")].map((h) => h.textContent).join("|"), radios: card.querySelectorAll("input[type=radio]").length, boxes: card.querySelectorAll("input[type=checkbox]").length, on: [...card.querySelectorAll("input:checked")].map((i) => i.closest("label").textContent.trim()).join("|"), twice: card.textContent.includes("Push and update the laptop"), quick: !!document.querySelector("#convo .quick-row"), send: card.querySelector("[data-choices-bar] .btn")?.textContent || "" };
  })()`;
  await until(() => tab3.js('!!document.querySelector(".sh-next")'));
  const card = (await tab3.js(look)) as Json;
  check(card.cards === 1 && card.heads === "What I decided|What's next" && card.radios === 5 && card.boxes === 3 && !card.quick && !card.twice, `one card: every way of each decision, and what's next with the suggested replies in it (${JSON.stringify(card)})`);
  check(card.on === "Up to 5 per agent, idle ones too|Machines, since it has what needs you" && !card.send, "what it chose is picked, and there's no Send until you change something");
  const tick = (text: string) => tab3.js(`[...document.querySelectorAll(".sh-next label")].find((l) => l.textContent.includes(${JSON.stringify(text)})).click()`);
  for (const t of ["Only agents, no threads", "Only idle ones", "Agents first", "Machines, since", "Push main", "Use the faces"]) await tick(t);
  await sleep(150);
  const picked = (await tab3.js(look)) as Json;
  check(picked.on === "Only idle ones|Machines, since it has what needs you|Push main to GitHub (4 commits), then update the laptop|Use the faces under Agents too" && picked.send === "Send 3 choices", `one way a decision, back to its own is no change, and any number of what's next (${JSON.stringify(picked)})`);
  await tab3.shot("next-card");
  await tab3.js('document.querySelector(".sh-next [data-choices-bar] .btn").click()');
  const sentCard = await until(async () => {
    const d = await req("GET", `/api/sessions/${cardId}`, { cookie });
    return d.messages.length === 2 ? d.messages[1] : null;
  });
  check(sentCard?.text === "- Threads under Agents: Only idle ones\n- Push and update the laptop\n- Use the faces under Agents too", `they go in one message (${JSON.stringify(sentCard?.text)})`);
  const still = await until(() => tab3.js('!document.querySelector(".sh-next input") && document.querySelector(".sh-next")?.textContent'));
  check(/Which section comes first Machines, since/.test(String(still)) && !/Agents first|Use the faces|Not now/.test(String(still)), `answered, it keeps what it decided and what was next, with nothing to pick (${JSON.stringify(still)})`);
  await tab3.shot("next-card-after");

  // Thread 4: only what's next, and no verdict to put it on (Claude Desktop's next-step box, an older plugin): the same
  // card, never buttons under the reply.
  const nextId = "next-only-0001";
  await req("POST", "/api/hello", { body: { proc: "p-next", label: "kite 4", agent: "Claude", session_id: nextId, cwd: HOME } });
  await req("POST", "/api/procs/p-next/post", { body: { title: "Competitors and product plan" } });
  await req("POST", "/api/procs/p-next/shape", { body: { replies: ["Compare the two on five trial cases", "Design the first ten minutes"] } });
  await req("POST", "/api/procs/p-next/messages", { body: { from: "agent", text: "Two of them already do this." } });
  const tab4 = await browser.openTab(`${URL}/#/threads/${nextId}`, cookie, 420, 860, true);
  await until(() => tab4.js('!!document.querySelector(".sh-next")'));
  const only = (await tab4.js(look)) as Json;
  check(only.cards === 1 && only.heads === "What's next" && only.boxes === 2 && !only.radios && !only.on && !only.send && !only.quick, `what's next alone is the card too, with no buttons under the reply (${JSON.stringify(only)})`);
  await tab4.shot("next-only");
  await tab4.js('[...document.querySelectorAll(".sh-next label")].find((l) => l.textContent.includes("Design the first")).click()');
  await until(() => tab4.js('!!document.querySelector(".sh-next [data-choices-bar] .btn")'));
  await tab4.js('document.querySelector(".sh-next [data-choices-bar] .btn").click()');
  const sentNext = await until(async () => {
    const d = await req("GET", `/api/sessions/${nextId}`, { cookie });
    return d.messages.length === 2 ? d.messages[1] : null;
  });
  check(sentNext?.text === "Design the first ten minutes", `a tick and Send says that line as your message (${JSON.stringify(sentNext?.text)})`);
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
