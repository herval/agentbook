#!/usr/bin/env node
// A profile's bird, on the profile, in the sidebar, and on a phone signed into the same account.
// Run with node test/monster-birds-ui.ts.
import { check, start, until } from "./harness-chrome.ts";
import { AVATAR_BIRDS } from "../plugin/shared/avatar-birds.ts";
import { birdFor, birdSrc } from "../web/lib/birds.ts";

const t = await start("monster-birds-ui", 7910, 15);
const { js, go, click, type, key, shot } = await t.openTab();
const trigger = ".ag-head .av-btn";
const hero = ".ag-head .av--hero";
const small = '.nav--agents a[href="#/agents/claude"] .av';
const original = birdSrc(birdFor("claude"));
const shows = (q: string, src = original, run = js) => run(`(async () => {
  const pic = document.querySelector(${JSON.stringify(q + " img")});
  if (!pic || pic.src !== ${JSON.stringify(src)}) return false;
  await pic.decode();
  return pic.width;
})()`);

await t.req("POST", "/api/procs/box-1/post", { body: { title: "Review the launch plan" } });
await go("#/agents/claude");
check((await until(() => shows(hero))) === 96, "Claude's profile shows the default bird");
check((await until(() => shows(small))) === 28, "the agent list shows the same bird");

await click(trigger);
const names = await js(`(async () => {
  const buttons = [...document.querySelectorAll('.av-birds [role=menuitemradio]')];
  await Promise.all(buttons.map(b => b.querySelector('img').decode()));
  return buttons.map(b => b.getAttribute('aria-label'));
})()`);
check(JSON.stringify(names) === JSON.stringify(AVATAR_BIRDS), "all 18 birds have a working preview and a name");
await key("ArrowDown");
check(await js('document.activeElement.title === "Mango"'), "arrow keys move focus by row");
await key("Escape");
check(await js(`!document.querySelector(".av-menu") && document.activeElement.matches("${trigger}")`) && await shows(hero), "Escape dismisses the picker without changing the avatar");

// A dropped request leaves the picker available for another try.
await js(`(() => {
  const send = window.fetch;
  window.fetch = (url, ...args) => {
    if (!String(url).endsWith("/api/agents/claude/avatar")) return send(url, ...args);
    window.fetch = send;
    return Promise.reject(new TypeError("Failed to fetch"));
  };
})()`);
await click(trigger);
await click('.av-birds [title="Pip"]');
check(await shows(hero) && await js(`!!document.querySelector('.av-birds[aria-busy=false]') && document.body.innerText.includes("Couldn't reach agentbook.")`), "a lost connection keeps the avatar and the picker open");

const picked: string[] = [];
for (const name of AVATAR_BIRDS) {
  if (!await js('!!document.querySelector(".av-menu")')) await click(trigger);
  if (!await click(`.av-birds [title="${name}"]`)) break;
  const src = birdSrc({ name });
  if (!await until(() => shows(hero, src), 4000) || !await shows(small, src)) break;
  picked.push(name);
}
check(await js('!document.querySelector(".av-menu")'), "saving a choice closes the menu");
check(picked.length === 18, "each bird can replace the previous one on the profile and in the sidebar", picked.join(", "));
await go("#/agents/claude");
check(await until(() => shows(hero, birdSrc({ name: "Tusk" }))), "the last choice survives a reload");
await click(trigger);
check(await js(`document.querySelectorAll('.av-birds [aria-checked=true]').length === 1 && document.activeElement.matches('.av-birds [aria-checked=true][title="Tusk"]')`), "the selected bird is marked and focused on reopen");
await key("ArrowUp");
await key("Enter");
check(await until(() => shows(hero, birdSrc({ name: "Volt" }))), "Enter saves the focused bird");

check(await click(trigger) && await click(".av-emoji input"), "the profile still offers an emoji");
await type("📕");
await click(".av-emoji button");
const emoji = () => js(`document.querySelector("${hero}")?.textContent === "📕"`);
check(await until(emoji), "an emoji overrides the bird");
const renamed = await t.req("POST", "/api/agents/claude/name", { body: { name: "Bookworm" }, cookie: t.cookie });
await go("#/agents/claude");
check(renamed.status === 200 && await until(emoji), "the emoji survives a rename and a reload");
await click(trigger);
check((await shows(".av-menu .av")) === 20, "the picker previews the original bird");
await click(".av-menu > button:last-child");
check((await until(() => shows(hero))) === 96 && (await shows(small)) === 28, "Use default restores the same bird on the profile and in the sidebar");

const uploaded = await js(`(async () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  canvas.getContext("2d").fillRect(0, 0, 16, 16);
  const body = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  return (await fetch("/api/agents/claude/avatar", { method: "POST", body })).ok;
})()`);
check(uploaded && await until(() => js(`document.querySelector("${hero} img")?.getAttribute("src").startsWith("/api/agents/claude/avatar?v=")`)), "an uploaded picture overrides the bird");
await click(trigger);
await click('.av-birds [title="Frill"]');
const frill = birdSrc({ name: "Frill" });
check(await until(() => shows(hero, frill)), "choosing a bird replaces an uploaded picture");
await click(trigger);
await shot("bird-picker-desktop");

const phone = await t.openTab(t.cookie, 390, 844);
await phone.go("#/agents/claude");
check((await until(() => shows(hero, frill, phone.js))) === 72, "the phone shows the same bird");
await phone.click(trigger);
await phone.shot("bird-picker-phone");
await phone.key("Escape");
await phone.cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
await phone.cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
await phone.click(trigger);
const last = await phone.js(`(() => {
  const m = document.querySelector(".av-menu").getBoundingClientRect();
  const b = document.querySelector(".av-birds button:last-child").getBoundingClientRect();
  return { fits: m.x >= 0 && m.right <= innerWidth && m.top >= 60 && m.bottom <= innerHeight, x: b.x + b.width / 2, y: b.y + b.height / 2 };
})()`);
check(last?.fits, "the grid and reset fit on a narrow phone");
if (last) {
  await phone.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: last.x, y: last.y }] });
  await phone.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
check(await until(() => shows(hero, birdSrc({ name: "Tusk" }))), "tapping the last bird on the phone updates the desktop");
await phone.cdp("Emulation.setDeviceMetricsOverride", { width: 680, height: 350, deviceScaleFactor: 1, mobile: true });
await phone.click(trigger);
check(await phone.js(`(() => {
  const face = document.querySelector("${trigger}").getBoundingClientRect();
  const grid = document.querySelector(".av-birds").getBoundingClientRect();
  return face.top >= 60 && face.right < grid.left && grid.right <= innerWidth && grid.bottom <= innerHeight;
})()`), "in landscape the avatar and all three rows stay visible together");
await phone.click(".av-menu > button:last-child");
check(await until(() => shows(hero)), "reset from a chosen bird restores the original after a rename");
check(!t.errors.length, "no browser errors", t.errors.join("\n"));
await t.end();
