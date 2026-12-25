#!/usr/bin/env node
// Settings › Stats in a real browser (web/components/people/Stats.tsx), with threads that worked, a message and an
// answer: the totals, the range kept, a bar's and a cell's number by mouse and by arrow keys, the lists, the
// highlights, the width of a phone, and nothing of these for anyone else. The numbers themselves are test/stats.ts's.
// Run: node test/stats-ui.ts

import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("stats-ui", 7995, 5);
try {
  // Two threads that say how long they worked, as Claude Code's transcripts do.
  const worked = async (name: string, title: string, model: string, ms: number) => {
    const transcript = path.join(t.HOME, `${name}.jsonl`);
    fs.writeFileSync(transcript, "");
    await t.req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: t.project, transcript } });
    await t.req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    fs.appendFileSync(transcript, [{ type: "assistant", message: { model, content: [{ type: "text", text: "On it." }] } }, { type: "system", subtype: "turn_duration", durationMs: ms }].map((e) => `${JSON.stringify(e)}\n`).join(""));
    await t.req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: "Done." } });
    return until(async () => ((await t.req("GET", `/api/sessions/${name}-0001`, { cookie: t.cookie })) as Json).stats?.worked_ms === ms);
  };
  check(await worked("tern", "Book the venue", "claude-opus-5-6", 90 * 60e3), "a thread worked for an hour and a half");
  check(await worked("wren", "Move the log sinks", "claude-fable-5-2", 30 * 60e3), "and another for half an hour");
  await t.req("POST", "/api/sessions/tern-0001/messages", { cookie: t.cookie, body: { text: "And the caterer?" } });

  const said = (await t.req("GET", "/api/q/stats?range=7&tz=America/Sao_Paulo", { cookie: t.cookie })) as Json;
  check(said.status === 200 && said.now.worked === 120 * 60e3 && said.now.threads === 3 && said.now.said === 1, `the server's numbers (${JSON.stringify(said.now)})`);
  check(((await t.req("GET", "/api/q/stats")) as Json).status >= 400, "which someone not signed in doesn't get");
  check(((await t.req("GET", "/api/q/stats?range=9999&tz=Nowhere", { cookie: t.cookie })) as Json).range === "30", "a range there isn't is 30 days");

  const tab = await t.openTab(t.cookie, 1280, 1000);
  await tab.go("#/people/oscar/settings");
  check(!!(await until(() => tab.js(`!!document.querySelector('a[href$="/settings/stats"]')`))), "Stats is in Settings' menu");
  await tab.js(`document.querySelector('a[href$="/settings/stats"]').click()`);
  const tile = (label: string) => tab.js(`[...document.querySelectorAll(".st-tiles > div")].find((d) => d.querySelector("dt").textContent === ${JSON.stringify(label)})?.querySelector("b").textContent`);
  check(!!(await until(async () => (await tile("Agent time")) === "2 h")), `agent time, in hours (${await tile("Agent time")})`);
  check((await tile("Threads started")) === "3" && (await tile("Messages sent")) === "1", "threads and messages");
  const on = () => tab.js(`document.querySelector('.st-panel .seg [aria-pressed="true"]')?.textContent`);
  check((await on()) === "30 days" && (await tab.js("document.querySelectorAll('.st-col').length")) === 30, "30 days to start with, a bar each");
  check((await tab.js("document.querySelectorAll('.st-cells > i').length")) === 168, "and a cell for each hour of a week");
  check((await tab.js("[...document.querySelectorAll('#set-by-model .st-name')].map((x) => x.textContent).join()")) === "Opus 5.6,Fable 5.2", "models by their names, the most used first");
  const row = (name: string) => tab.js(`[...document.querySelectorAll("#set-highlights li")].find((r) => r.textContent.includes(${JSON.stringify(name)}))?.textContent || ""`);
  check((await row("Longest thread")).includes("Book the venue") && (await tab.js(`!!document.querySelector('#set-highlights a[href*="tern-0001"]')`)), "the longest thread, which opens");

  // A bar's number, over the last one, and a step back with the arrow keys.
  const tip = () => tab.js("document.querySelector('.st-tip')?.textContent || ''");
  const spot = await tab.js("(() => { const p = document.querySelector('.st-cols'); p.scrollIntoView({ block: 'center' }); const r = p.lastElementChild.previousElementSibling.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...spot });
  check(!!(await until(async () => /^2 h /.test(await tip()))), `a bar says its number when pointed at (${await tip()})`);
  await tab.shot("stats-tip");
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  check(!!(await until(async () => !(await tip()))), "and no more after");
  await tab.js("document.querySelector('.st-cols').focus()");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^2 h /.test(await tip()))), "the arrow keys go to the last one");
  await tab.key("ArrowLeft");
  check(!!(await until(async () => /^0 min /.test(await tip()))), `and the day before (${await tip()})`);
  await tab.key("Escape");
  check(!!(await until(async () => !(await tip()))), "Escape puts the number away");
  await tab.js("document.querySelector('.st-cells').focus()");
  await tab.key("ArrowUp");
  check(/^\d+ messages? Sunday 23:00$/.test(await tip()), `a cell says its hour (${await tip()})`);

  // The range, kept in this browser.
  await tab.js(`[...document.querySelectorAll(".st-panel .seg button")].find((b) => b.textContent === "7 days").click()`);
  check(!!(await until(async () => (await tab.js("document.querySelectorAll('.st-col').length")) === 7)), "7 days, a bar each");
  await tab.go("#/people/oscar/settings/stats");
  check(!!(await until(async () => (await on()) === "7 days" && (await tile("Agent time")) === "2 h")), "still 7 days after a reload");
  await tab.shot("stats");

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/people/oscar/settings/stats");
  check(!!(await until(() => phone.js("!!document.querySelector('.st-cells')"))), "on a phone");
  check(await phone.js("[...document.querySelectorAll('.st-panel *')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })"), "nothing goes past its edge");
  await phone.shot("stats-phone");

  // Someone else, with no threads.
  const pia = ((await t.req("POST", "/api/auth/test-person", { body: { username: "pia", display_name: "Pia" } })) as Json).cookie as string;
  const other = (await t.req("GET", "/api/q/stats?range=all", { cookie: pia })) as Json;
  check(other.status !== 200 || other.now.threads === 0, `another person's stats have none of these threads (${other.status}, ${JSON.stringify(other.now)})`);
  check(!t.errors.length, `nothing broke on the page (${t.errors[0] || ""})`);
} catch (e) {
  check(false, "the test ran to its end", String((e as Error)?.stack || e));
}
await t.end();
