#!/usr/bin/env node
// Comments on words you select, in a file and in an agent's reply (web/components/thread/WordComments.tsx), in a real
// browser: Comment over the selection, its box under the words, numbers on them, and those that wait along the viewer's
// foot and over the reply box; sent from either, quoted in the thread, and a quote pressed goes back to its words.
// Run: node test/word-comments-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("word-comments-ui", 6600, 20);
const { req, cookie } = t;
const SPEC = `# Saved carts

A cart stays for **30 days**. After that the line goes, and the shopper isn't told.

- The cart follows the account, so a phone's cart is there on a computer.
- A guest's cart stays on the phone.

| Case | Cart |
| --- | --- |
| Signed in | kept |
| Guest | gone |
`;
const file = path.join(t.project, "docs", "saved-carts.md");
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, SPEC);
fs.writeFileSync(path.join(t.project, "cart.ts"), Array.from({ length: 80 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join("\n"));
const REPLY = "Most carts are left behind on phones, at the weekend. People fill one on the sofa and pick up at a computer later.\n\nI left out reminder emails, because the work would double. The spec is in `docs/saved-carts.md`, and the code in `cart.ts`.";
const say = (text: string) => req("POST", "/api/procs/p-wren/messages", { body: { from: "agent", text } });
const status = (body: object) => req("POST", "/api/procs/p-wren/status", { body });
await req("POST", "/api/hello", { body: { proc: "p-wren", label: "wren", agent: "Claude", session_id: "wren-0001", cwd: t.project, root: t.project } });
await req("POST", "/api/procs/p-wren/post", { body: { title: "Saved carts" } });
await req("POST", "/api/procs/p-wren/files", { body: { name: "plan.md", title: "The plan", content_base64: Buffer.from("# Plan\n\nShip on Monday. Tell support on Monday.\n").toString("base64") } });
await say(REPLY);
await status({ state: "idle", turn: "end" });
const sent = async () => (await req("GET", "/api/sessions/wren-0001", { cookie })).messages?.filter((m: { from: string }) => m.from === "human") as { text: string; own?: string; queued?: unknown }[];
const NOW = process.platform === "darwin" ? 4 : 2; // ⌘, or Ctrl off a Mac

type Tab = Awaited<ReturnType<typeof t.openTab>>;
type Spot = { x: number; y: number };
// Where words are on screen: the first and the last letter of them, in the last that `within` finds with them, after `after`.
const spots = (tab: Tab, within: string, words: string, after = "") =>
  until(
    () =>
      tab.js(`(() => {
        const root = [...document.querySelectorAll(${JSON.stringify(within)})].findLast((r) => r.textContent.includes(${JSON.stringify(words)}));
        if (!root) return null;
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let text = "";
        const nodes = [];
        for (let n; (n = walk.nextNode()); text += n.data) nodes.push([n, text.length]);
        const at = text.indexOf(${JSON.stringify(words)}, text.indexOf(${JSON.stringify(after)}));
        if (at < 0) return null;
        const spot = (i, end) => {
          const [n, from] = nodes.findLast(([, a]) => a <= i);
          const r = document.createRange();
          r.setStart(n, i - from);
          r.setEnd(n, i - from + 1);
          if (!end) n.parentElement.scrollIntoView({ block: "center" });
          const b = r.getBoundingClientRect();
          return { x: end ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 };
        };
        spot(at);
        return [spot(at), spot(at + ${words.length - 1}, true)];
      })()`) as Promise<[Spot, Spot] | null>,
    8000,
  );
// A drag over them, as a mouse makes one.
const select = async (tab: Tab, within: string, words: string, after = "") => {
  const at = await spots(tab, within, words, after);
  if (!at) return false;
  const mouse = (type: string, p: Spot, buttons = 1) => tab.cdp("Input.dispatchMouseEvent", { type, ...p, button: buttons ? "left" : "none", buttons, clickCount: 1 });
  await mouse("mouseMoved", at[0], 0);
  await mouse("mousePressed", at[0]);
  await mouse("mouseMoved", { x: (at[0].x + at[1].x) / 2, y: at[1].y });
  await mouse("mouseMoved", at[1]);
  await mouse("mouseReleased", at[1]);
  await sleep(150);
  return true;
};
const BOX = ".word-pop ab-box";
const REPLY_AT = '[data-msg]:not(:has(.qn)) .cmt-bub';
interface Now { over: boolean; box: string | null; focus: string; chips: string[]; pins: string[]; shaded: string[]; send: string | null; viewer: boolean }
const now = (tab: Tab) =>
  tab.js(`(() => {
    const seen = (e) => !!e && e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== "hidden";
    const front = document.querySelector("dialog.viewer[open]") || document;
    const a = document.activeElement;
    return {
      over: seen(document.querySelector("[data-comment-words]")),
      box: document.querySelector("${BOX}")?.value ?? null,
      focus: a?.matches("${BOX}") ? "box" : a?.matches("[data-comments-send]") ? "send" : a?.closest("form[data-words-box]") ? "reply" : "",
      chips: [...front.querySelectorAll(".marks-chip")].map((c) => c.innerText.replace(/\\s+/g, " ").trim()),
      pins: [...front.querySelectorAll(".word-pin")].map((c) => c.innerText),
      shaded: ["comment", "comment-on"].flatMap((k) => [...(CSS.highlights.get(k) || [])].map((r) => String(r))),
      send: document.querySelector("[data-comments-send]")?.innerText.trim() ?? null,
      viewer: !!document.querySelector("dialog.viewer[open]"),
    };
  })()`) as Promise<Now>;
const is = async (tab: Tab, ok: (n: Now) => boolean, label: string) => {
  let last: Now | null = null;
  const good = await until(async () => ok((last = await now(tab))), 5000);
  check(good, label, JSON.stringify(last));
};
const press = (tab: Tab, what: string) => tab.click(what);

const tab = await t.openTab(cookie, 1280, 900);
await tab.go("#/threads/wren-0001");
await until(() => tab.js("!!document.querySelector('.md-path')"));
await sleep(500);

/* ---------- a reply ---------- */
await select(tab, REPLY_AT, "eft behind on phon");
await is(tab, (n) => n.over, "selecting words in a reply shows Comment");
const over = (await tab.js(`(() => { const b = document.querySelector(".words-tb").getBoundingClientRect(); const s = getSelection().getRangeAt(0).getBoundingClientRect(); return { above: b.bottom <= s.top, near: b.left < s.right && b.right > s.left }; })()`)) as { above: boolean; near: boolean };
check(over.above && over.near, "over them", JSON.stringify(over));
await tab.shot("words-over");
await press(tab, "[data-comment-words]");
await is(tab, (n) => !n.over && n.box === "" && n.focus === "box" && n.shaded.join() === "left behind on phones" && n.pins.join() === "1", "Comment opens a box to write in, on whole words, shaded and numbered");
check(!!(await tab.js(`(() => { const b = document.querySelector(".word-pop").getBoundingClientRect(), p = document.querySelector(".word-pin").getBoundingClientRect(); return b.top > p.top && b.bottom <= innerHeight; })()`)), "under the words");
await tab.key("Escape");
await is(tab, (n) => n.box === null && !n.pins.length && !n.shaded.length && !n.chips.length, "Esc with nothing written leaves nothing");
await select(tab, REPLY_AT, "left behind on phones");
await tab.key("M", NOW | 8);
await is(tab, (n) => n.box === "", "⌘⇧M does as Comment does");
await tab.type("And tablets?");
await tab.shot("words-box");
await tab.key("Enter");
await is(tab, (n) => n.box === null && n.chips.join() === "1 And tablets?" && n.focus === "reply", "Enter adds the comment over the reply box, which has the caret");
await select(tab, REPLY_AT, "reminder emails");
await press(tab, "[data-comment-words]");
await tab.type("Put them in");
await press(tab, ".word-pop .reply-send");
await is(tab, (n) => n.chips.join() === "1 And tablets?,2 Put them in" && n.pins.join() === "1,2" && n.shaded.length === 2, "a second one is number 2");
await tab.shot("words-tray");
check((await sent()).length === 0, "and nothing went yet");

/* ---------- a file an agent named, in the viewer ---------- */
await tab.js(`[...document.querySelectorAll(".md-path")].find((b) => b.innerText.includes("saved-carts")).click()`);
await until(() => tab.js("!!document.querySelector('dialog.viewer .viewer-text h1')"));
await is(tab, (n) => n.viewer && n.chips.length === 2 && n.send === "Send 2 comments", "the viewer's foot has the thread's comments, and Send");
await select(tab, "dialog.viewer .viewer-text", "the line goes, and the shopper isn't told");
await is(tab, (n) => n.over, "words in a file have Comment too");
await press(tab, "[data-comment-words]");
await tab.type("Tell them");
await tab.key("Escape");
await is(tab, (n) => n.viewer && n.box === null && n.chips.at(-1) === "3 Tell them" && n.pins.join() === "3", "Esc closes the box, not the viewer, and keeps what's written");
await select(tab, "dialog.viewer .viewer-text", "cart", "A cart");
await press(tab, "[data-comment-words]");
await tab.type("Whose?");
await tab.key("Enter");
await is(tab, (n) => n.focus === "send" && n.send === "Send 4 comments", "Enter adds the comment, and the caret goes to Send");
await tab.shot("words-viewer");
await press(tab, "dialog.viewer .marks-chip:nth-child(3)");
await is(tab, (n) => n.box === "Tell them", "a chip opens its comment again");
const acts = (await tab.js(`[...document.querySelectorAll(".word-pop .text-acts .btn")].map((b) => b.innerText.trim()).join()`)) as string;
check(acts === "Remove,Save", "with Remove and Save", acts);
await tab.shot("words-again");
await press(tab, ".word-pop .btn--line");
await is(tab, (n) => n.box === null && n.send === "Send 3 comments" && n.pins.join() === "3", "Remove takes it away, and the next moves up");

// The agent writes the file again while they wait.
await tab.key("Escape");
await is(tab, (n) => !n.viewer && n.chips.length === 3, "closed, they're over the reply box");
fs.writeFileSync(file, SPEC.replace("# Saved carts\n", "# Saved carts\n\nWritten again, with a line on top.\n"));
await press(tab, "[data-word-chip]:nth-child(3)");
await is(tab, (n) => n.viewer && n.box === "Whose?" && n.shaded.at(-1) === "cart", "a chip opens the file at its words, in its new version");
await tab.key("Escape");
await sleep(250);
await tab.key("Escape");
await is(tab, (n) => !n.viewer && n.chips.length === 3, "Esc closes the box, then the viewer");
await tab.click("form[data-words-box] ab-box");
await tab.type("Then ship.");
await tab.shot("words-with-draft");
await tab.key("Enter");
const first = (await until(async () => ((await sent()).length ? (await sent())[0] : null), 8000)) as { text: string } | null;
const time = /\((\d\d:\d\d)\)/.exec(first?.text || "")?.[1];
const want = `Comments on your reply (${time}), each under the words it's on:

1. > left behind on phones
   And tablets?

2. > reminder emails
   Put them in

Comments on “saved-carts.md” (${file}), each under the words it's on:

3. (in “A cart stays for 30 days. After that the line goes,…”) > cart
   Whose?

Then ship.`;
check(first?.text === want, "Enter in the reply box sends them with what's written there, in one message, each under its words", first?.text);
await is(tab, (n) => !n.chips.length && !n.pins.length && !n.shaded.length, "and they're gone from the box and the words");
const drawn = (await until(() => tab.js(`(() => { const q = document.querySelector(".qn"); return q && { heads: [...q.querySelectorAll(".qn-h")].map((x) => x.innerText), quotes: [...q.querySelectorAll(".qn-q")].map((x) => x.innerText), said: [...q.querySelectorAll(".qn-t")].map((x) => x.innerText.replace(/\\s+/g, " ")), rest: q.nextElementSibling?.innerText }; })()`), 8000)) as { heads: string[]; quotes: string[]; said: string[]; rest: string } | null;
check(JSON.stringify(drawn) === JSON.stringify({ heads: [`Reply, ${time}`, "saved-carts.md"], quotes: ["left behind on phones", "reminder emails", "cart"], said: ["1 And tablets?", "2 Put them in", "3 Whose?"], rest: "Then ship." }), "the thread shows each quote over what was said", JSON.stringify(drawn));
await tab.js(`document.querySelector(".qn").scrollIntoView({ block: "center" })`);
await tab.shot("words-sent");

/* ---------- back from a quote ---------- */
await press(tab, ".qn-i:nth-of-type(1) .qn-q");
await is(tab, (n) => n.shaded.join() === "left behind on phones" && !n.viewer, "a quote from the reply lights its words up there");
await is(tab, (n) => !n.shaded.length, "for a moment");
await press(tab, ".qn-g:nth-child(2) .qn-q");
await is(tab, (n) => n.viewer && n.shaded.join() === "cart", "one from the file opens the file at its words");
check((await tab.js(`(() => { const r = [...CSS.highlights.get("comment-on")][0]; return r.startContainer.parentElement.closest("p, h1, li")?.innerText.startsWith("A cart stays"); })()`)) === true, "the right ones, of all the same words in the file");
await tab.shot("words-back");
await tab.key("Escape");

/* ---------- code, while a turn runs ---------- */
await status({ state: "working", turn: "start" });
await tab.js(`[...document.querySelectorAll(".md-path")].find((b) => b.innerText.includes("cart.ts")).click()`);
await until(() => tab.js("!!document.querySelector('dialog.viewer .peek-code')"));
await select(tab, "dialog.viewer .viewer-text", "export const line12 = 12;export const line13");
await press(tab, "[data-comment-words]");
await tab.type("Why two?");
await tab.shot("words-code");
await tab.key("Enter");
await is(tab, (n) => n.send === "Enqueue 1 comment", "while a turn runs, Send says the comment waits for the turn's end");
await tab.key("Enter");
const queued = (await until(async () => (await sent()).find((m) => /Why two/.test(m.text)), 8000)) as { text: string; queued?: unknown } | null;
check(queued?.text === `Comments on “cart.ts” (${path.join(t.project, "cart.ts")}), each under the words it's on:\n\n1. (lines 12–13) > export const line12 = 12;\n   > export const line13\n   Why two?`, "Enter again sends one comment, which says its lines", queued?.text);
check(!!queued?.queued, "queued");
await is(tab, (n) => !n.viewer && !n.chips.length, "and the viewer closes");
await status({ state: "idle", turn: "end" });

/* ---------- a file the agent sent ---------- */
await tab.go("#/threads/wren-0001");
await until(() => tab.js(`!!document.querySelector('a[data-file][data-name="plan.md"]')`));
await sleep(400);
await tab.js(`document.querySelector('a[data-file][data-name="plan.md"]').click()`);
await until(() => tab.js("!!document.querySelector('dialog.viewer .viewer-text h1')"));
await select(tab, "dialog.viewer .viewer-text", "Tell support");
await press(tab, "[data-comment-words]");
await tab.type("And sales");
await tab.key("Enter", NOW);
const plan = (await until(async () => (await sent()).find((m) => /And sales/.test(m.text)), 8000)) as { text: string } | null;
check(plan?.text === "Comments on “The plan” (plan.md), each under the words it's on:\n\n1. > Tell support\n   And sales", "⌘Enter adds the comment and sends it", plan?.text);
await until(() => tab.js(`!document.querySelector("dialog.viewer[open]") && [...document.querySelectorAll(".qn-q")].some((q) => q.innerText === "Tell support")`));
await tab.js(`[...document.querySelectorAll(".qn-q")].find((q) => q.innerText === "Tell support").click()`);
await is(tab, (n) => n.viewer && n.shaded.join() === "Tell support", "its quote opens that file");
// Follow the quote as soon as the viewer closes. The browser dispatches
// the old dialog's close event later, sometimes after the new file opens.
const reopened = await tab.js(`new Promise((resolve) => {
  const viewer = document.querySelector("dialog.viewer[open]");
  const quote = [...document.querySelectorAll("button.qn-q")].find((q) => q.innerText === "Tell support");
  if (!viewer || !quote) return resolve(false);
  const reopen = new MutationObserver(() => {
    reopen.disconnect();
    quote.click();
  });
  reopen.observe(viewer, { attributes: true, attributeFilter: ["open"] });
  const timer = setTimeout(() => { reopen.disconnect(); resolve(false); }, 5000);
  viewer.addEventListener("close", () => {
    clearTimeout(timer);
    requestAnimationFrame(() => resolve(viewer.open));
  }, { once: true });
  viewer.querySelector('button[aria-label="Close"]').click();
})`);
check(reopened, "the previous close leaves the reopened quote on screen");
await tab.key("Escape");

/* ---------- in Chat, on a card in the feed, and in the dark ---------- */
const mode = (m: string) => tab.js(`localStorage.setItem("agentbook.feedView", "${m}")`);
await mode("chat");
await tab.go("#/threads/wren-0001");
await until(() => tab.js("!!document.querySelector('.cm-words .qn')"));
await sleep(400);
const inChat = ".cm-say:not(.is-you) .cm-words";
await tab.shot("words-chat-sent");
const row = (await tab.js(`document.querySelector('[data-chat-thread="wren-0001"] small')?.innerText`)) as string;
check(row === "You: On “The plan”: And sales", "Chat's list says what you said, and on what", row);
await select(tab, inChat, "left behind on phones");
await is(tab, (n) => n.over, "in Chat, words in a reply have Comment");
await press(tab, "[data-comment-words]");
await tab.type("In Chat");
await tab.key("Enter");
await is(tab, (n) => n.chips.join() === "1 In Chat" && n.pins.join() === "1", "and the comment waits over the box there");
await tab.shot("words-chat");
const offline = (on: boolean) => tab.cdp("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
await tab.cdp("Network.enable");
await offline(true);
await press(tab, "form[data-words-box] button[type=submit]");
check(!!(await until(() => tab.js(`!!document.querySelector(".toast, #toast")?.innerText.trim()`), 4000)), "a send that fails says so");
await is(tab, (n) => n.chips.join() === "1 In Chat" && n.pins.join() === "1", "one that couldn't be sent is back over the box");
check(!(await sent()).some((m) => /In Chat/.test(m.text)), "and didn't go");
await offline(false);
await press(tab, "form[data-words-box] button[type=submit]");
check(await until(async () => (await sent()).some((m) => /left behind on phones\n {3}In Chat$/.test(m.text)), 8000), "Send with nothing typed sends the comments alone");
await is(tab, (n) => !n.chips.length, "and they leave the box");
await mode("cards");
await say("Carts from phones are back in the app.");
await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
await tab.go("#/");
await until(() => tab.js(`!!document.querySelector("form[data-words-box]")`), 8000);
await sleep(600);
// Show the visible reply and the folded one in the same minute on this card.
await tab.js(`Date.prototype.toTimeString = () => "${time}:00"`);
await tab.js(`[...document.querySelectorAll(".qn-q")].find((q) => q.innerText === "left behind on phones").click()`);
await is(tab, (n) => n.shaded.join() === "left behind on phones", "a quote pressed on a card, whose reply is folded there, opens the thread at its words");
await tab.go("#/");
await until(() => tab.js(`!!document.querySelector("form[data-words-box]")`), 8000);
await sleep(600);
await select(tab, REPLY_AT, "back in the app");
await tab.shot("words-card-over");
await press(tab, "[data-comment-words]");
await tab.type("On the card");
await tab.key("Enter", NOW);
const card = (await until(async () => (await sent()).find((m) => /On the card/.test(m.text)), 8000)) as { text: string } | null;
check(/^Comments on your reply \(\d\d:\d\d\), each under the words it's on:\n\n1\. > back in the app\n {3}On the card$/.test(card?.text || ""), "on the thread's card in the feed, ⌘Enter sends from the card's box", card?.text);
await tab.go("#/threads/wren-0001");
await until(() => tab.js("!!document.querySelector('.qn')"));
await sleep(400);
await select(tab, REPLY_AT, "back in the app");
await press(tab, "[data-comment-words]");
await tab.type("In the dark");
await tab.shot("words-dark");
await tab.key("Escape");
await press(tab, "[data-comments-clear]");

/* ---------- a phone ---------- */
const phone = await t.openTab(cookie, 390, 844);
await phone.go("#/threads/wren-0001");
await until(() => phone.js("!!document.querySelector('[data-convo-all]')"));
await sleep(500);
await select(phone, REPLY_AT, "Carts from phones");
await is(phone, (n) => n.over, "on a phone, Comment shows too");
const foot = (await phone.js(`(() => { const r = document.querySelector(".words-tb").getBoundingClientRect(); return { left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom }; })()`)) as Record<string, number>;
check(foot.left === 12 && foot.right === 12 && foot.bottom === 12, "at the foot of the screen", JSON.stringify(foot));
await phone.shot("words-phone-over");
await press(phone, "[data-comment-words]");
await phone.type("How many?");
const fits = (await phone.js(`(() => { const r = document.querySelector(".word-pop").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`)) as boolean;
check(fits, "its box fits the screen");
await phone.shot("words-phone-box");
await press(phone, ".word-pop .reply-send");
await is(phone, (n) => n.chips.join() === "1 How many?", "and the comment waits over the reply box");
await phone.shot("words-phone-tray");
await phone.js(`document.querySelector("[data-convo-all]").click()`);
await until(() => phone.js(`!!document.querySelector(".md-path")`));
await phone.js(`[...document.querySelectorAll(".md-path")].find((b) => b.innerText.includes("saved-carts")).click()`);
await until(() => phone.js("!!document.querySelector('dialog.viewer .viewer-text h1')"));
await sleep(300);
await phone.shot("words-phone-viewer");
check(((await phone.js("document.documentElement.scrollWidth")) as number) <= 390, "nothing is wider than the screen");
await press(phone, "dialog.viewer [data-comments-clear]");
await is(phone, (n) => !n.chips.length && n.send === null, "Clear takes them all away");

check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
