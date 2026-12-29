#!/usr/bin/env node
// Settings › Stats in a real browser (web/components/people/Stats.tsx), with threads that worked, a message and an
// answer: the totals, the range kept, a bar's and a cell's number by mouse and by arrow keys, the lists, the highlights,
// the width of a phone, and nothing of these for anyone else. And the thread map on its own page (views/people/ThreadMap.tsx):
// the way there and back, by mouse, by keys and by a tap. The numbers themselves are test/stats.ts's, and what's in the
// map test/rings.ts's.
// Run: node test/stats-ui.ts

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { check, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("stats-ui", 7995, 5);
try {
  // Two threads that say how long they worked, as Claude Code's transcripts do.
  const worked = async (name: string, title: string, model: string, ms: number, usage: object, { agent = "Claude", steps = 0, ...folder }: { agent?: string; steps?: number; root?: string; repo?: string } = {}) => {
    const transcript = path.join(t.HOME, `${name}.jsonl`);
    fs.writeFileSync(transcript, "");
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent, kind: "claude-code", session_id: `${name}-0001`, cwd: t.project, transcript, ...folder } });
    await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    fs.appendFileSync(transcript, [{ type: "assistant", timestamp: new Date().toISOString(), message: { id: `msg-${name}`, model, content: [{ type: "text", text: "On it." }, ...Array.from({ length: steps }, (_, i) => ({ type: "tool_use", id: `${name}-${i}`, name: "Bash", input: { command: `ls ${i}` } }))], usage } }, { type: "system", subtype: "turn_duration", durationMs: ms }].map((e) => `${JSON.stringify(e)}\n`).join(""));
    await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: "Done." } });
    return until(async () => ((await t.req("GET", `/api/sessions/${name}-0001`, { cookie: t.cookie })) as Json).stats?.worked_ms === ms);
  };
  check(await worked("tern", "Book the venue", "claude-opus-5-6", 90 * 60e3, { input_tokens: 1e6, output_tokens: 5e5 }, { steps: 12 }), "a thread worked for an hour and a half");
  check(await worked("wren", "Move the log sinks", "claude-fable-9-9", 30 * 60e3, { input_tokens: 45_000, output_tokens: 0 }, { agent: "Wren", root: t.project, repo: "harbour" }), "and another for half an hour");
  await t.req("POST", "/api/sessions/tern-0001/messages", { cookie: t.cookie, body: { text: "And the caterer?" } });

  // The server reads the threads every five minutes at most, so what they used has to be there before the first look.
  const tokensIn = async () => {
    const files = fs.readdirSync(t.HOME, { recursive: true }).map(String).filter((f) => /storage\.db$/.test(f));
    return files.some((f) => {
      const db = new DatabaseSync(path.join(t.HOME, f), { readOnly: true });
      const n = (db.prepare("select count(*) as n from work where key = 'spent' and post != '' and scope like 'device:%'").get() as { n: number }).n;
      db.close();
      return n === 2;
    });
  };
  check(await until(tokensIn), "the tokens both used reached the server");

  const said = (await t.req("GET", "/api/q/stats?range=7&tz=America/Sao_Paulo", { cookie: t.cookie })) as Json;
  check(said.status === 200 && said.now.worked === 120 * 60e3 && said.now.threads === 3 && said.now.said === 1, `the server's numbers (${JSON.stringify(said.now)})`);
  check(((await t.req("GET", "/api/q/stats")) as Json).status >= 400 && ((await t.req("GET", "/api/q/stats/rings")) as Json).status >= 400, "which someone not signed in doesn't get");
  check(((await t.req("GET", "/api/q/stats?range=9999&tz=Nowhere", { cookie: t.cookie })) as Json).range === "30", "a range there isn't is 30 days");

  const tab = await t.openTab(t.cookie, 1280, 1000);
  await tab.go("#/people/oscar/settings");
  check(!!(await until(() => tab.js(`!!document.querySelector('a[href$="/settings/stats"]')`))), "Stats is in Settings' menu");
  await tab.js(`document.querySelector('a[href$="/settings/stats"]').click()`);
  const tile = (label: string) => tab.js(`[...document.querySelectorAll(".st-tiles > div")].find((d) => d.querySelector("dt").textContent === ${JSON.stringify(label)})?.querySelector("b").textContent`);
  check(!!(await until(async () => (await tile("Agent time")) === "2 h")), `agent time, in hours (${await tile("Agent time")})`);
  check((await tile("Threads started")) === "3" && (await tile("Messages sent")) === "1", "threads and messages");
  check((await tile("Tokens")) === "1.55M" && (await tile("At API prices")) === "$14.00", `tokens, and what they come to (${await tile("Tokens")}, ${await tile("At API prices")})`);
  check((await tab.js(`[...document.querySelectorAll(".st-tiles small")].length`)) === 0, "for all the agent time, so nothing says how much");
  check((await tab.js("[...document.querySelectorAll('#set-by-tokens li')].map((r) => r.querySelector('.st-name').textContent + ' ' + r.querySelector('.st-value').textContent).join('; ')")) === "Opus 5.6 1.5M · $14.00; Fable 9.9 45K · No price", "each model's, and one with no price says so");
  const on = () => tab.js(`document.querySelector('.st-panel .seg [aria-pressed="true"]')?.textContent`);
  check((await on()) === "30 days" && (await tab.js("document.querySelectorAll('#set-agent-time .st-col').length")) === 30, "30 days to start with, a bar each");
  check((await tab.js("document.querySelectorAll('#set-tokens .st-col').length")) === 30 && (await tab.js("[...document.querySelectorAll('#set-tokens .st-y span')].map((x) => x.textContent).join()")) === "2M,1M,0", "and the tokens, a bar each, on a scale of their own");
  check((await tab.js("document.querySelectorAll('.st-cells > i').length")) === 168, "and a cell for each hour of a week");
  check((await tab.js("[...document.querySelectorAll('#set-by-model .st-name')].map((x) => x.textContent).join()")) === "Opus 5.6,Fable 9.9", "models by their names, the most used first");
  const row = (name: string) => tab.js(`[...document.querySelectorAll("#set-highlights li")].find((r) => r.textContent.includes(${JSON.stringify(name)}))?.textContent || ""`);
  check((await row("Longest thread")).includes("Book the venue") && (await tab.js(`!!document.querySelector('#set-highlights a[href*="tern-0001"]')`)), "the longest thread, which opens");

  // The thread map: a day, an agent and a project light their threads, and a thread says what it is.
  const MAP = "#/people/oscar/settings/stats/map";
  await tab.js(`document.querySelector('.st-panel a[href="${MAP}"]').click()`);
  check(!!(await until(() => tab.js(`location.hash === "${MAP}" && !!document.querySelector(".rg-page .rg-pic")`))), "Stats has the way to the thread map");
  check((await tab.js("document.querySelector('.rg-page .seg [aria-pressed=\"true\"]').textContent")) === "30 days", "which starts with the same range");
  const point = (at: { x: number; y: number }) => tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  const names = () => tab.js("[...document.querySelectorAll('.rg-page .rg-name')].map((x) => x.textContent.trim()).join('; ')");
  const spotOf = (name: string) => tab.js(`(() => { const e = [...document.querySelectorAll('.rg-page .rg-name')].find((x) => x.textContent.includes(${JSON.stringify(name)})); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const card = (on = tab) => on.js("document.querySelector('.rg-card')?.innerText.replace(/\\n+/g, ' | ') || ''");
  // Where the circle the card is about is: right under its middle, or over it.
  const circle = (on = tab) => on.js("(() => { const p = document.querySelector('.rg-pic').getBoundingClientRect(); const c = document.querySelector('.rg-card'); return { x: p.x + (parseFloat(c.style.left) / 100) * p.width, y: p.y + parseFloat(c.style.top) + (c.classList.contains('is-under') ? -2 : 2) }; })()");
  const lit = () => tab.js("document.querySelector('.rg-pic').className.includes('is-on')");
  const high = () => tab.js("document.querySelector('.rg-pic').getBoundingClientRect().top + scrollY");
  check(!!(await until(async () => (await names()) === "Claude 2; Wren 1; No workspace 2; harbour 1")), `every thread, by agent and by project (${await names()})`);
  check((await tab.js("document.querySelectorAll('.rg-page .st-col').length")) === 30 && (await tab.js("document.querySelector('.rg-of > span').textContent")) === "Anthropic", "under the days they began on, and who makes the agents");
  const before = await high();
  await point(await spotOf("Wren"));
  check(!!(await until(async () => (await names()) === "Claude 0; Wren 1; No workspace 0; harbour 1")) && (await lit()), `an agent pointed at lights what's of it (${await names()})`);
  check((await high()) === before, "and nothing moves under the pointer");
  await point({ x: 5, y: 5 });
  check(!!(await until(async () => !(await lit()))), "and no more after");
  const wren = await spotOf("Wren");
  await tab.clickAt(wren.x, wren.y);
  await point({ x: 5, y: 5 });
  check(!!(await until(() => tab.js("document.querySelector('.rg-name[aria-pressed=\"true\"]')?.textContent.includes('Wren')"))) && (await lit()), "a click keeps it lit");
  await tab.key("Escape");
  check(!!(await until(async () => !(await lit()))), "until Escape");
  await tab.js("document.querySelector('.rg-pic').focus()");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^Move the log sinks \| Wren · harbour \| \w+ \d+$/.test(await card()))), `the arrow keys go to the last thread (${await card()})`);
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^Book the venue \| Claude \| \w+ \d+ · 12 steps$|^Book the venue \| Claude · No workspace \| \w+ \d+ · 12 steps$/.test(await card()))), `and the one before, with its steps (${await card()})`);
  const venue = await circle();
  await tab.key("Escape");
  await point(venue);
  check(!!(await until(async () => /^Book the venue/.test(await card()))) && !/Open thread/.test(await card()), "so does pointing at its circle");
  await tab.clickAt(venue.x, venue.y);
  await point({ x: 5, y: 5 });
  check(!!(await until(async () => /Open thread$/.test(await card()))) && !!(await tab.js("document.querySelector('.rg-card a').getAttribute('href').includes('tern-0001')")), "a click keeps it, with the way to it");
  await tab.shot("thread-map");
  await tab.key("Escape");
  check(!!(await until(async () => !(await card()))), "until Escape");
  const site = await spotOf("harbour");
  await point(site);
  check(!!(await until(async () => (await names()) === "Claude 0; Wren 1; No workspace 0; harbour 1")), "a project's name lights its threads");
  await tab.clickAt(site.x, site.y);
  await point({ x: 5, y: 5 });
  check(!!(await until(() => tab.js("document.querySelector('.rg-name[aria-pressed=\"true\"]')?.textContent.includes('harbour')"))) && (await lit()), "and keeps them lit once clicked");
  await tab.js("document.querySelector('.rg-name[aria-pressed=\"true\"]').focus()");
  await tab.key("Enter");
  check(!!(await until(async () => !(await lit()))), "Enter on the name puts them out");
  check(await tab.js("(() => { const r = document.querySelector('.rg-page main').getBoundingClientRect(); return r.width > innerWidth - 60 && document.documentElement.scrollWidth <= innerWidth; })()"), "as wide as the window");
  const size = () => tab.js("(() => { const r = document.querySelector('.rg-pic').getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; })()");
  const was = await size();
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 1000, height: 1000, deviceScaleFactor: 1, mobile: false });
  check(!!(await until(async () => (await size()) !== was && (await tab.js("document.documentElement.scrollWidth <= innerWidth")))), `and drawn again for a narrower one (${was}, then ${await size()})`);
  // A scrollbar's width stays free whether there's one or not: else one that comes and goes would have it drawn forever.
  check((await tab.js("getComputedStyle(document.documentElement).scrollbarGutter")) === "stable", "with a scrollbar's width kept free");
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await tab.js(`[...document.querySelectorAll(".rg-page .seg button")].find((b) => b.textContent === "7 days").click()`);
  check(!!(await until(async () => (await tab.js("document.querySelectorAll('.rg-page .st-col').length")) === 7)), "7 days, a bar each");
  await tab.js(`document.querySelector('.rg-head a[href="#/people/oscar/settings/stats"]').click()`);
  check(!!(await until(async () => (await tab.js("location.hash")) === "#/people/oscar/settings/stats" && (await on()) === "7 days")), "back in Stats, that range is on too");
  await tab.js(`[...document.querySelectorAll(".st-panel .seg button")].find((b) => b.textContent === "30 days").click()`);
  await until(async () => (await tab.js("document.querySelectorAll('#set-agent-time .st-col').length")) === 30);

  // A bar's number, over the last one, and a step back with the arrow keys.
  const tip = () => tab.js("document.querySelector('.st-tip')?.textContent || ''");
  const spot = await tab.js("(() => { const p = document.querySelector('#set-agent-time .st-cols'); p.scrollIntoView({ block: 'center' }); const r = p.lastElementChild.previousElementSibling.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...spot });
  check(!!(await until(async () => /^2 h /.test(await tip()))), `a bar says its number when pointed at (${await tip()})`);
  await tab.shot("stats-tip");
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  check(!!(await until(async () => !(await tip()))), "and no more after");
  await tab.js("document.querySelector('#set-agent-time .st-cols').focus()");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^2 h /.test(await tip()))), "the arrow keys go to the last one");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^0 min /.test(await tip()))), `and the day before (${await tip()})`);
  await tab.key("Escape");
  check(!!(await until(async () => !(await tip()))), "Escape puts the number away");
  await tab.js("document.querySelector('#set-tokens .st-cols').focus()");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^1.55M · \$14.00 /.test(await tip()))), `a day's tokens, with what they come to (${await tip()})`);
  await tab.key("Escape");
  await tab.js("document.querySelector('.st-cells').focus()");
  await tab.key("ArrowUp");
  check(/^\d+ messages? Sunday 23:00$/.test(await tip()), `a cell says its hour (${await tip()})`);

  // The range, kept in this browser.
  await tab.js(`[...document.querySelectorAll(".st-panel .seg button")].find((b) => b.textContent === "7 days").click()`);
  check(!!(await until(async () => (await tab.js("document.querySelectorAll('#set-agent-time .st-col').length")) === 7)), "7 days, a bar each");
  await tab.go("#/people/oscar/settings/stats");
  check(!!(await until(async () => (await on()) === "7 days" && (await tile("Agent time")) === "2 h")), "still 7 days after a reload");
  await tab.shot("stats");

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/people/oscar/settings/stats");
  check(!!(await until(() => phone.js("!!document.querySelector('.st-cells')"))), "on a phone");
  check(await phone.js("[...document.querySelectorAll('.st-panel *')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })"), "nothing goes past its edge");
  check(await phone.js("(() => { const r = [...document.querySelectorAll('#set-agent-time .st-x em')].map((e) => e.getBoundingClientRect()).filter((r) => r.width); return r.length > 1 && r.every((x, i) => !i || x.left >= r[i - 1].right + 4); })()"), "the dates under the bars stand apart");
  await phone.js(`[...document.querySelectorAll(".st-panel .seg button")].find((b) => b.textContent === "30 days").click()`);
  check(!!(await until(async () => (await phone.js("document.querySelectorAll('#set-tokens .st-col').length")) === 30)) && (await phone.js("(() => { const r = [...document.querySelectorAll('#set-tokens .st-x em')].map((e) => e.getBoundingClientRect()).filter((r) => r.width); return r.length === 3 && r.every((x, i) => !i || x.left >= r[i - 1].right + 4); })()")), "30 days' dates too");
  await phone.shot("stats-phone");
  await phone.js(`document.querySelector('.st-panel a[href="${MAP}"]').click()`);
  check(!!(await until(() => phone.js("!!document.querySelector('.rg-page .rg-pic')"))), "and the thread map there");
  await phone.js("(document.querySelector('.rg-pic').scrollIntoView({ block: 'center' }), document.querySelector('.rg-pic').focus())");
  await phone.key("ArrowLeft");
  await until(() => card(phone));
  const sinks = await circle(phone);
  await phone.key("Escape");
  await until(async () => !(await card(phone)));
  await phone.cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [sinks] });
  await phone.cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  check(!!(await until(async () => /^Move the log sinks .*Open thread$/.test(await card(phone)))), `a tap on a circle says which thread, with the way to it (${await card(phone)})`);
  check(await phone.js("(() => { const r = document.querySelector('.rg-card').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; })()"), "inside the screen");
  await phone.shot("thread-map-phone");
  check((await phone.js("[...document.querySelectorAll('.rg-head a, .rg-head h1')].filter((e) => e.offsetWidth).map((e) => e.textContent).join()")) === "Thread map", "its name alone, as the bar has Back");
  await phone.js(`document.querySelector('.top-back').click()`);
  check(!!(await until(() => phone.js("location.hash === '#/people/oscar/settings/stats' && !!document.querySelector('.st-tiles')"))), "which goes to Stats");

  // Someone else, with no threads.
  const pia = ((await t.req("POST", "/api/auth/test-person", { body: { username: "pia", display_name: "Pia" } })) as Json).cookie as string;
  const other = (await t.req("GET", "/api/q/stats?range=all", { cookie: pia })) as Json;
  check(!((await t.req("GET", "/api/q/stats/rings?range=all", { cookie: pia })) as Json).threads?.length, "nor their map");
  const theirs = await t.openTab(pia, 1280, 1000);
  await theirs.go(MAP);
  check(!!(await until(() => theirs.js("!!document.querySelector('.prof-name')"))) && !(await theirs.js("!!document.querySelector('.rg-page')")), "and the address of this one is Oscar's profile to them");
  check(other.status !== 200 || other.now.threads === 0, `another person's stats have none of these threads (${other.status}, ${JSON.stringify(other.now)})`);
  check(!t.errors.length, `nothing broke on the page (${t.errors[0] || ""})`);
} catch (e) {
  check(false, "the test ran to its end", String((e as Error)?.stack || e));
}
await t.end();
