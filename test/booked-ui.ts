#!/usr/bin/env node
// A task's day and who it's for, on the page (web/components/tasks/Booked.tsx): picked in the boxes a task is written in,
// and said on its rows, its card and its page. What a thread with a goal booked (server/api/task-booking.ts), under Coming up
// and under its goal's bar, and off the feed's Tasks card where a thread starts it. And a task whose day is here, on Needs
// you, with a button that ticks it off. On a computer and on a phone.
// Run: node test/booked-ui.ts

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dayAfter, dayOf, dayShort, dayWords } from "../plugin/shared/days.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { claudeGoals } from "./harness-goals.ts";
import type { ClaudeGoal } from "./harness-goals.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(TEST, "..", "plugin");
const own = (home: string): NodeJS.ProcessEnv => ({
  FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0", AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_LOOK_MS: "500",
  // It's past the hour all day.
  AGENTBOOK_DAYS_AT: "0", AGENTBOOK_DAYS_SWEEP_MS: "300",
});
const app = await start("booked-ui", 7750, 10, (home) => {
  fs.mkdirSync(path.join(home, "fake-claude"));
  return own(home);
});
const { HOME, URL, project, cookie, req } = app;

try {
  const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_URL: URL, ...own(HOME) };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];
  const { launch } = claudeGoals({ env, home: HOME, fake: path.join(HOME, "fake-claude"), project, root: ROOT });
  const as = (who: string) => ({ get: (p: string) => req("GET", p, { cookie: who }), post: (p: string, body: object = {}) => req("POST", p, { cookie: who, body }) });
  const oscar = as(cookie);
  const anas = (await req("POST", "/api/auth/test-person", { body: { username: "ana", display_name: "Ana" } })).cookie as string;
  const ana = as(anas);
  await ana.post("/api/people/oscar/contact", { act: "ask" });
  await oscar.post("/api/people/ana/contact", { act: "yes" });
  const group = (await oscar.post("/api/groups", { name: "Launch 2.0", emoji: "🚀" })).id;
  await oscar.post(`/api/groups/${group}/members`, { user: "ana", role: "edit" });
  const task = async (words: string, who = oscar): Promise<Json> => ((await stateOf(who.get)).tasks || []).find((t: Json) => t.text === words) || {};
  const today = dayOf();
  const in2 = dayAfter(today, 2);

  const page = await app.openTab();
  await page.go("#/tasks");
  // (Without the letter that a person with no picture has for a face.)
  const said = (e: string) => `(${e}?.innerText || "").replace(/\\s+/g, " ").replace(/\\b[A-Z] (?=You\\b|@)/g, "").trim()`;
  const text = (sel: string) => page.js(said(`document.querySelector(${JSON.stringify(sel)})`)) as Promise<string>;
  // The row of a task, by its title, in a part of the page.
  const rowOf = (words: string) => page.js(said(`[...document.querySelectorAll(".task")].find((x) => x.querySelector(".task-t")?.textContent.trim() === ${JSON.stringify(words)})`)) as Promise<string>;
  const mark = (words: string) => page.js(`[...document.querySelectorAll(".task")].forEach((x) => x.toggleAttribute("data-it", x.querySelector(".task-t")?.textContent.trim() === ${JSON.stringify(words)}))`);
  // A day picked in a box's calendar, which is the browser's own window: no press gets in there.
  const picks = (sel: string, day: string) => page.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, ${JSON.stringify(day)}); e.dispatchEvent(new Event("input", { bubbles: true })); })()`);

  /* ---------- picked in the box of a new task ---------- */

  const BOX = ".compose--task-new";
  await page.js(`HTMLInputElement.prototype.showPicker = function () { window.opened = this.type; }`);
  await page.click(`${BOX} ab-box`);
  await page.type("Order the stickers");
  const day = `${BOX} .opt--day`;
  check((await text(day)) === "Date" && !(await page.js(`!!document.querySelector("${day} .opt-x")`)), "a new task's box has a chip for its date, with none", await text(day));
  await page.click(`${day} input`);
  check((await page.js("window.opened")) === "date", "a press on that opens the browser's calendar");
  await picks(`${day} input`, "0202-01-08");
  check((await text(day)) === "Date", "a year that's half typed is no day", await text(day));
  await picks(`${day} input`, in2);
  check((await until(async () => (await text(day)) === dayShort(in2))) && (await page.js(`!!document.querySelector("${day} .opt-x")`)), "picked, the chip says the day, and has a button to take that off", await text(day));
  await page.click(`${BOX} [data-pk$=":agent"] > button`);
  check(/^For Any agent/.test(await text(".run-menu [data-set=agent]")), "who it's for is in the settings, as For", await text(".run-menu [data-set=agent]"));
  await page.click(".run-menu [data-set=agent]");
  const who = (await page.js(`[...document.querySelectorAll(".who-list [data-pk-value]")].slice(0, 3).map((x) => x.dataset.pkValue + "=" + x.querySelector(".fb-nm")?.innerText.trim()).join()`)) as string;
  check(/^=Any agent,@oscar=You,claude/.test(who), "any agent, you, or one of your agents", who);
  await page.click('.who-list [data-pk-value="@oscar"]');
  check((await text(`${BOX} [data-pk$=":agent"] > button`)) === "You", "the chip says that it's you", await text(`${BOX} [data-pk$=":agent"] > button`));
  await page.key("Escape");
  await page.shot("task-box");
  await page.click(`${BOX} button[type=submit]`);
  await until(async () => (await rowOf("Order the stickers")) !== "");
  const mine = await task("Order the stickers");
  check(mine.for === "oscar" && mine.day === in2 && !mine.agent, "it's saved so", JSON.stringify(mine));
  check((await text(day)) === "Date" && (await text(`${BOX} [data-pk$=":agent"] > button`)) === "You", "the box is ready for the next one, which has no day yet", await text(BOX));
  check((await rowOf("Order the stickers")).startsWith(`Order the stickers`) && (await rowOf("Order the stickers")).includes(dayShort(in2)) && /for you/.test(await rowOf("Order the stickers")), "and its row says both", await rowOf("Order the stickers"));

  /* ---------- changed where it's edited ---------- */

  await mark("Order the stickers");
  await page.click("[data-it] [aria-label=Edit]");
  const FORM = ".task-edit";
  check((await until(async () => (await text(`${FORM} .opt--day`)) === dayShort(in2))) && (await text(`${FORM} [data-pk$=":agent"] > button`)) === "You", "its edit has them picked", await text(FORM));
  await page.click(`${FORM} .opt-x`);
  check((await text(`${FORM} .opt--day`)) === "Date", "the × takes the day off, and leaves the edit open", await text(FORM));
  // Into the group: then it can be for whoever is in there.
  await page.click(`${FORM} [data-pk$=":agent"] > button`);
  await page.click(".run-menu [data-set=page]");
  await page.click(`.run-menu ~ *, [data-pk-value="group:${group}"]`);
  if (!(await page.js(`!!document.querySelector(".run-menu [data-set=agent]")`))) await page.click(`${FORM} [data-pk$=":agent"] > button`);
  await page.click(".run-menu [data-set=agent]");
  check(await until(() => page.js(`!!document.querySelector('.who-list [data-pk-value="@ana"]')`), 4000), "in a group, it can be for someone in there");
  await page.click('.who-list [data-pk-value="@ana"]');
  await page.key("Escape");
  await picks(`${FORM} .opt--day input`, dayAfter(today, -1));
  check((await page.js(`!!document.querySelector("${FORM}")`)) && (await text(`${FORM} [data-pk$=":agent"] > button`)) === "@ana", "the edit is still open, with that person", await text(FORM));
  await page.shot("task-edit");
  await page.click(`${FORM} input:not([type=date])`);
  await page.key("Enter");
  const hers = await until(async () => ((t) => t.for === "ana" && t)(await task("Order the stickers")));
  check(hers && (hers as Json).day === dayAfter(today, -1) && (hers as Json).group === group, "saved, it's hers, in the group, on that day", JSON.stringify(await task("Order the stickers")));
  check(await until(() => page.js(`!!document.querySelector("[data-it] .task-day.is-late")`), 4000), "a day that's past is red");
  check((await page.js(`document.querySelectorAll("[data-it] .av").length`)) === 1, "whoever it's for is on its row once", await rowOf("Order the stickers"));

  /* ---------- what a lead books ---------- */

  const GOAL = "Version 2 is out, and the docs are right";
  const { s: lead } = (await launch("lead-0001", () => oscar.post("/api/launch", { agent: "claude", root: project, prompt: GOAL, goal: true, group, mode: "admin" }), GOAL)) as { s: ClaudeGoal };
  await until(async () => (await stateOf(oscar.get)).sessions?.find((s: Json) => s.id === lead.id)?.group === group);
  const booked = await req("POST", `/api/procs/${lead.proc()}/tasks/book`, {
    body: {
      book: [
        { text: "Read the first bug reports", on: "5d" },
        { text: "Check the download numbers", for: "Claude", on: "3d" },
        { text: "Approve the announcement", for: "@oscar", on: "today" },
        { text: "Write the post", for: "@ana", on: "3d" },
      ],
    },
  });
  check(booked.status === 200, "on Admin a lead books for its agents and for people", JSON.stringify(booked));
  await page.go("#/");
  const card = (name: string) => page.js(said(`[...document.querySelectorAll(".rail-card")].find((x) => x.querySelector(".rail-h")?.innerText.trim().startsWith(${JSON.stringify(name)}))`)) as Promise<string>;
  await until(async () => (await card("Coming up")) !== "");
  const ahead = await card("Coming up");
  check(new RegExp(`^Coming up Check the download numbers ${dayWords(dayAfter(today, 3))} · Claude( @ \\S+)? Read the first bug reports ${dayWords(dayAfter(today, 5))}$`).test(ahead), "what its threads do on a day ahead is under Coming up, the soonest first", ahead);
  const tasks = await card("Tasks");
  check(/Approve the announcement Today .*You/.test(tasks) && !/download numbers|bug reports/.test(tasks), "your Tasks beside that have yours, not those", tasks);
  await page.shot("feed-booked");
  const cards = ((await page.js(`[...document.querySelectorAll(".tk-post")].map((x) => x.querySelector(".tkf-title").innerText.trim() + ": " + x.querySelector(".post-who").innerText.split("\\n")[0].trim()).sort().join(" / ")`)) as string).replace(/Claude \S+/g, "Claude");
  check(cards === "Approve the announcement: Claude booked a task for you / Order the stickers: You gave @ana a task / Write the post: Claude booked a task for @ana", "the feed has a card for each that a person does, and says who gave it to whom", cards);

  /* ---------- on the day ---------- */

  const line = (sel: string) => text(`${sel} [data-invite=day]`);
  const due = await until(async () => (await line(".rail-need-list")) || null);
  check(/^Approve the announcement Due today, from Claude /.test(due || ""), "one that's yours today is on Needs you", due || (await card("Needs you")));
  await page.click(".rail-need-list [data-invite=day]");
  await until(async () => (await text(".tk-title")) === "Approve the announcement");
  const facts = await text(".tk-page .wip-facts");
  check(facts.startsWith(`${dayWords(today)} `) && /for you/.test(facts) && /from Claude/.test(facts), "that opens the task, whose page says the day, who it's for and who booked it", facts);
  check(/ booked the task for you/.test(await text(".tk-hist")), "its history too", await text(".tk-hist"));
  await page.shot("task-page");
  await page.go("#/");
  check(await until(async () => (await line(".rail-need-list")) !== "", 5000), "looked at, it's still on Needs you");

  /* ---------- under the goal's bar ---------- */

  await until(() => page.js(`!!document.querySelector(".goalbar-t")`));
  await page.click(".goalbar-t");
  const GOALS = ".goalbar-more";
  await until(() => page.js(`!!document.querySelector('${GOALS} .goal-tasks')`));
  const listed = ((await page.js(`[...document.querySelectorAll('${GOALS} .goal-tasks li')].map((x) => ${said("x")}).join(" / ")`)) as string).replace(/ @ (?!ana)\S+/, "");
  check(
    listed === `Approve the announcement Today You / Check the download numbers ${dayShort(dayAfter(today, 3))} Claude / Write the post ${dayShort(dayAfter(today, 3))} @ana / Read the first bug reports ${dayShort(dayAfter(today, 5))}`,
    "a press on the goal's bar unfolds what it booked, the soonest first, each with who it's for",
    listed,
  );
  check(/Tasks 0 of 4 done/.test(await text(GOALS)), "and how many are done", await text(GOALS));
  await page.shot("goal-tasks");
  await page.click(`${GOALS} .goal-tasks li:nth-child(2) .tick-box`);
  check((await until(async () => (await task("Check the download numbers")).done)) && (await until(async () => /Tasks 1 of 4 done/.test(await text(GOALS)), 4000)), "one is ticked off there, and stays in view", await text(GOALS));
  await page.click(`${GOALS} .goal-tasks li:nth-child(4) .task-t`);
  check((await until(async () => (await text(".tk-title")) === "Read the first bug reports")), "a title opens the task");

  /* ---------- ticked off from Needs you ---------- */

  await page.js(`localStorage.setItem("agentbook.feedView", "inbox")`);
  await page.go("#/");
  const DECK = ".inbox-card";
  await until(() => page.js(`!!document.querySelector('${DECK} [data-invite=day]')`));
  const deck = await text(DECK);
  check(/Approve the announcement Due today, from Claude/.test(deck) && /Done Dismiss$/.test(deck), "in the Inbox the card has Done and Dismiss", deck);
  await page.shot("inbox-day");
  await page.js(`[...document.querySelectorAll('${DECK} .inbox-rt-acts button')].find((b) => b.innerText.trim() === "Done")?.setAttribute("data-done", "")`);
  await page.click(`${DECK} [data-done]`);
  check((await until(async () => (await task("Approve the announcement")).done)) && (await until(async () => !((await stateOf(oscar.get)).added || []).some((x: Json) => x.kind === "day"), 4000)), "Done ticks the task off, and that's off Needs you");
  await page.js(`localStorage.setItem("agentbook.feedView", "cards")`);

  /* ---------- the person it was given to ---------- */

  const theirs = await app.openTab(anas);
  await theirs.go("#/tasks");
  const row = await until(async () => ((await theirs.js(`[...document.querySelectorAll(".task")].find((x) => x.innerText.includes("Write the post"))?.innerText.replace(/\\s+/g, " ").trim() || ""`)) as string) || null);
  check(!!row && row.includes(dayShort(dayAfter(today, 3))) && /for you/.test(row), "who it's given to has it on Tasks, for them, with its day", row || "");
  await theirs.js(`[...document.querySelectorAll(".task")].find((x) => x.innerText.includes("Write the post"))?.setAttribute("data-it", "")`);
  await theirs.click("[data-it] [aria-label=Edit]");
  const chips = await until(async () => ((await theirs.js(`document.querySelector(".task-edit .task-for")?.innerText.replace(/\\s+/g, " ").trim() || ""`)) as string) || null);
  check(chips === dayShort(dayAfter(today, 3)), "the day is theirs to move, not who does it", chips || "");

  /* ---------- on a phone ---------- */

  await oscar.post(`/api/tasks/${(await task("Read the first bug reports")).id}`, { day: today, for: "oscar" });
  await oscar.post("/api/tasks", { text: "Sort the pictures", agent: "claude", day: dayAfter(today, 2) });
  const phone = await app.openTab(cookie, 390, 844);
  await phone.cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const fits = () => phone.js("document.documentElement.scrollWidth <= innerWidth");
  await phone.go("#/tasks");
  await until(() => phone.js(`!!document.querySelector(".task--line .task-day")`));
  check(await fits(), "Tasks fits a phone, days and all");
  const sub = async (title: string) =>
    (await phone.js(`(() => { const s = [...document.querySelectorAll(".task--line")].find((x) => x.innerText.includes(${JSON.stringify(title)})).querySelector(".task-sub"); const end = s.getBoundingClientRect().right; return [...s.querySelectorAll(".task-day, .task-for-who")].map((x) => (x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= end ? x.innerText.trim() : "cut")).join(); })()`)) as string;
  const [yours, agents] = [await sub("Read the first bug reports"), await sub("Sort the pictures")];
  check(yours === "Today,for you" && agents === `${dayShort(dayAfter(today, 2))},for Claude`, "and says them there too, with the person or the agent each is for", `${yours} / ${agents}`);
  await phone.shot("tasks-phone");
  await phone.go(`#/tasks/${(await task("Write the post")).id}`);
  await until(() => phone.js(`!!document.querySelector(".tk-title")`));
  check(await fits(), "so does a task's page");
  await sleep(300);
  await phone.shot("task-page-phone");
  await phone.go("#/");
  await until(() => phone.js(`!!document.querySelector(".goalbar-t")`));
  await phone.click(".goalbar-t");
  await until(() => phone.js(`!!document.querySelector('${GOALS} .goal-tasks')`));
  check(await fits(), "and the goal, unfolded");
  await phone.shot("goal-tasks-phone");
  // Over a conversation that scrolls on its own, the goal leaves that its room, and scrolls too.
  await phone.js(`localStorage.setItem("agentbook.feedView", "chat")`);
  await phone.go(`#/?open=${lead.id}`);
  await until(() => phone.js(`!!document.querySelector(".cm-goal .goalbar-t")`));
  await phone.click(".cm-goal .goalbar-t");
  const room = JSON.parse(((await until(() => phone.js(`(() => { const m = document.querySelector('.cm-goal ${GOALS}'); if (!m?.querySelector(".goal-tasks")) return null; const [r, f] = [m, m.querySelector(".goal-f button")].map((e) => e.getBoundingClientRect()); return JSON.stringify({ high: r.height / innerHeight, edit: f.top >= r.top && f.bottom <= r.bottom }); })()`))) as string) || "{}");
  check(room.high <= 0.401 && room.edit && (await fits()), "in the chat view that takes 40% of the screen at most, with Edit goal in reach", room);

  check(!app.errors.length, "no errors on the page", app.errors.join("\n"));
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
}
await app.end();
