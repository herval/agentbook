#!/usr/bin/env node
// Bots on the page, in a real browser (web/components/agents/Bots.tsx): adding one from Add agent, which needs a public
// address first (a stand-in tailscale, fake-tailscale.ts); the message to send it; its setup ticking along while a
// stand-in Grok Bot (fake-grokbot.ts) does what the message says; pasting its routine's key on its profile; and its
// card there, on a desktop and a phone.
// Run: node test/bots-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { testPort } from "./harness-ports.ts";
import { fakeGrokbot } from "./fake-grokbot.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-bots-ui-ts-"));
const BOTS = testPort(7740, 15);
fs.writeFileSync(path.join(DIR, "ts.json"), JSON.stringify({ serve: { TCP: { 443: {} }, Web: { "mybox.tail0.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:18789" } } } } } }));
fs.writeFileSync(path.join(DIR, "tailscale"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
Object.assign(process.env, { AGENTBOOK_BOTS_PORT: String(BOTS), AGENTBOOK_TAILSCALE: path.join(DIR, "tailscale"), FAKE_TAILSCALE: path.join(DIR, "ts.json"), AGENTBOOK_BOT_WAKE_LOCAL: "1", AGENTBOOK_BOT_WAKE_GAP_MS: "500" });
delete process.env.AGENTBOOK_BOTS;

const t = await start("bots-ui", 7465, 20);
const grok = await fakeGrokbot({ name: "Acme Cofounder" });
const tab = await t.openTab(t.cookie);
const has = (sel: string, text = "") => until(() => tab.js(`[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.textContent.includes(${JSON.stringify(text)}))`), 12e3);
const press = async (text: string, within = "body") => {
  const found = await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)} && !x.disabled); document.querySelectorAll("[data-press]").forEach((x) => x.removeAttribute("data-press")); if (!b) return false; b.setAttribute("data-press", ""); return true; })()`), 12e3);
  return !!found && tab.click("[data-press]");
};
const pick = (sel: string, value: string) => tab.js(`(() => { const s = document.querySelector(${JSON.stringify(sel)}); if (!s) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event("change", { bubbles: true })); return s.value; })()`);
const fits = (on: typeof tab) => on.js(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".bot-card, .bot-card *, .modal--add, .modal--add *")].every((e) => e.getBoundingClientRect().right <= innerWidth + 1)`);

/* ---------- adding one ---------- */
await tab.go("#/people/oscar/agents");
check(await press("Add agent"), "Add agent opens");
await has(".modal--add select");
check((await pick(".modal--add select", "bot")) === "bot", "and has Grok Bot, Muse or another bot in its list");
check(await has(".bot-address small", "Off"), "it says the address bots call is off");
await tab.click(".bot-add input[name=name]");
await tab.type("Acme Cofounder");
check(await tab.js(`document.querySelector(".bot-add [type=submit]").disabled`), "which it needs on, before one's added");
await tab.shot("bots-add-off");
await press("Turn on", ".bot-address");
check(await has(".bot-address small", "mybox.tail0.ts.net:8443"), "turned on, it says where");
await tab.shot("bots-add");
await press("Add", ".bot-add");
check(await has(".bot-text", "Connect yourself to my agentbook"), "adding it shows the message to send it");
const message = (await tab.js(`document.querySelector(".bot-text").textContent`)) as string;
check(/https:\/\/mybox\.tail0\.ts\.net:8443\/mcp/.test(message) && /Bearer abb_[\w-]{40}/.test(message), "with the public address and its key in it");
check(await has(".bot-steps .is-now", "Send Acme Cofounder the message"), "and the steps of its setup, this one first");
await tab.shot("bots-message");

/* ---------- it sets itself up ---------- */
grok.read(message);
grok.at(`http://127.0.0.1:${BOTS}/mcp`); // the stand-in's address goes nowhere
check(await until(async () => (await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null))?.ok, 10e3), "the bots' port answers");
await grok.call("set_up");
check(await has(".bot-steps .is-done", "Connected"), "once it calls, the step ticks by itself");
await grok.call("set_up", { webhook_url: grok.hook });
check(await has(".bot-steps .is-now", "Paste that routine's key"), "then the routine it made, and it asks for that one's key");
await grok.call("set_up", { done: "routine" });
await grok.call("post", { title: "Hello from Acme", text: "I look after **acme.example**: posts, replies and what's next." });
await tab.shot("bots-steps");

/* ---------- its profile ---------- */
await press("Open Acme Cofounder");
check(await has(".bot-card h3", "Setup"), "its profile has what's left of its setup, over its threads");
await tab.click(".bot-key input");
await tab.type("wrong");
await press("Save", ".bot-key");
check(await has(".bot-key .auth-err", "key was refused"), "a wrong key says so right there");
await tab.shot("bots-key-wrong");
await tab.js(`document.querySelector(".bot-key input").value = ""`);
await tab.click(".bot-key input");
await tab.type(grok.hookKey);
await press("Save", ".bot-key");
check(await until(() => tab.js(`!document.querySelector(".bot-card")`), 12e3), "the right one wakes it, and the setup's done and gone");
check(await until(() => tab.js(`!!document.querySelector(".compose")`)), "with a box to start a thread with it");
await tab.shot("bots-profile-threads");
const at = (await tab.js("location.hash")) as string;
await tab.go(`${at}/about`);
check(await has(".bot-card .facts", "Last checked in"), "its About has how it's connected");
check(await has(".bot-card .facts", "Woken at 127.0.0.1"), "and where it's woken");
await tab.shot("bots-profile-about");
const woken = grok.woken.length;
await press("Wake now", ".bot-card");
check(await until(async () => grok.woken.length === woken + 1), "Wake now calls it");
await press("Pause", ".bot-card");
check(await has(".bot-card .chip", "Paused") && (await grok.call("check_in")).error, "Pause turns it away");
await press("Resume", ".bot-card");
check(await until(async () => !(await grok.call("check_in")).error), "and Resume lets it back");
const disabled = (text: string) => until(() => tab.js(`[...document.querySelectorAll(".bot-card button")].some((b) => b.textContent.trim() === ${JSON.stringify(text)} && b.disabled)`), 12e3);
await press("Turn off", ".bot-address");
await tab.click(".bot-address button");
check((await has(".bot-address small", "Off")) && (await disabled("New key")), "with the address off there's no new key to send, as its message has the address in it");
await tab.shot("bots-profile-off");
await press("Turn on", ".bot-address");
check(await until(() => tab.js(`[...document.querySelectorAll(".bot-card button")].some((b) => b.textContent.trim() === "New key" && !b.disabled)`), 12e3), "and there is once it's on");

/* ---------- on the feed, and a thread with it ---------- */
grok.routine = async () => {
  const heard = (await grok.call("check_in")).text;
  const thread = /id "(bt[0-9a-f]+)"/.exec(heard)?.[1];
  if (thread) await grok.call("say", { thread, text: "Three to pitch: **Indie Hackers**, **My First Million** and **Lenny's**." });
};
await tab.go("#/");
check(await has(".fp-post", "Hello from Acme"), "its post is on your feed");
await sleep(800);
await tab.shot("bots-feed");
await tab.go(at);
await until(() => tab.js(`!!document.querySelector(".compose [contenteditable], .compose textarea")`));
await tab.click(".compose [contenteditable], .compose textarea");
await tab.type("Find three podcasts to pitch");
await tab.key("Enter");
const went = await has("body", "Three to pitch");
if (!went) {
  await tab.key("Enter", 4);
  await has("body", "Three to pitch");
}
check(await has("body", "Three to pitch"), "you start a thread with it there, it wakes, and its answer shows");
await tab.shot("bots-thread");

/* ---------- on a phone ---------- */
const phone = await t.openTab(t.cookie, 390, 844);
await phone.go(`${at}/about`);
await until(() => phone.js(`!!document.querySelector(".bot-card .facts li")`));
await sleep(500);
check(await fits(phone), "on a phone, its card fits");
await phone.js(`document.querySelector(".bot-card").scrollIntoView()`);
await phone.shot("bots-phone-about");
await phone.go("#/people/oscar/agents");
await phone.js(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Add agent")?.click()`);
await until(() => phone.js(`!!document.querySelector(".modal--add select")`));
await phone.js(`(() => { const s = document.querySelector(".modal--add select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "bot"); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
await until(() => phone.js(`!!document.querySelector(".bot-address small") && !/Loading/.test(document.querySelector(".bot-address small").textContent)`));
check(await fits(phone), "and so does adding one");
await phone.shot("bots-phone-add");

/* ---------- removing it ---------- */
await tab.go(`${at}/about`);
await press("Remove", ".bot-card");
await press("Remove Acme Cofounder? Threads stay", ".bot-card");
check(await until(() => tab.js(`!location.hash.includes("bot-")`)) && (await grok.rpc("ping").catch(() => ({ status: 0 }))).status !== 200, "Remove asks once, then it's gone, and its key is no good");
/* ---------- one that never connected, with the address off ---------- */
await press("Add agent");
await has(".modal--add select");
await pick(".modal--add select", "bot");
await press("Turn on", ".bot-address");
await has(".bot-address small", "mybox");
await tab.click(".bot-add input[name=name]");
await tab.type("Second");
await press("Add", ".bot-add");
await has(".bot-text", "Connect yourself");
await press("Open Second");
check(await until(() => tab.js(`[...document.querySelectorAll(".bot-card button")].some((b) => b.textContent.trim() === "New message" && !b.disabled)`), 12e3), "one that hasn't connected can have a new message");
check(!(await tab.js(`!!document.querySelector(".bot-card .bot-address")`)), "and its setup says nothing of the address while that's on");
await tab.js(`fetch("/api/bots/address", { method: "POST", headers: { "content-type": "application/json" }, body: '{"on":false}' }).then((r) => r.status)`);
await tab.go("#/");
await tab.go("#/people/oscar/agents");
await tab.js(`[...document.querySelectorAll("a")].find((a) => a.textContent.includes("Second"))?.click()`);
check((await has(".bot-card .bot-address small", "Off")) && (await disabled("New message")), "off, its setup has the address to turn on first");
await tab.shot("bots-setup-off");
/* ---------- Muse, whose key goes in a box of its own ---------- */
await tab.go("#/people/oscar/agents");
await press("Add agent");
await has(".modal--add select");
await pick(".modal--add select", "bot");
await press("Turn on", ".bot-address");
await has(".bot-address small", "mybox");
await pick(".bot-add select", "muse");
await tab.click(".bot-add input[name=name]");
await tab.type("Muse");
await press("Add", ".bot-add");
check(await has(".bot-text", "Build a custom connector"), "Muse has a message of its own");
await tab.js(`(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s) => { window.copied = s; } } }); })()`);
await press("Copy key");
check(/^abb_[\w-]{40,}$/.test(String(await until(() => tab.js("window.copied || null")))), "and Copy key copies the key alone: Muse puts Bearer before it");
await tab.shot("bots-muse");
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await grok.close();
fs.rmSync(DIR, { recursive: true, force: true });
await t.end();
