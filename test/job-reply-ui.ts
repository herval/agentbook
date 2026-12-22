#!/usr/bin/env node
// Writing on a thread that takes no messages (a Hermes scheduled job's run), in Chrome: its box starts a subthread with
// the thread's own agent, which hears what the run said, and what's written after that goes to the subthread.
// Run: node test/job-reply-ui.ts
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { hermesHome } from "./harness-hermes.ts";

const RUN = "cron_water09_20261006_080000";
let H: ReturnType<typeof hermesHome>;
const t = await start("job-reply", 7860, 25, (home) => {
  H = hermesHome(home, path.join(home, "dev", "app"));
  return { AGENTBOOK_MACHINE: "tower", ...H.env };
});
try {
  const thread = async (id: string) => t.req("GET", `/api/sessions/${encodeURIComponent(id)}`, { cookie: t.cookie });
  const now = Date.now() / 1000;
  H.db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES (?, 'cron', 'Water the plants', ?, ?, ?)").run(RUN, now, now, t.project);
  for (const [role, content] of [["user", "Remind me to water the plants"], ["assistant", "Water the ferns today."]]) H.db.prepare("INSERT INTO messages (session_id, role, content, timestamp, finish_reason) VALUES (?, ?, ?, ?, 'stop')").run(RUN, role, content, now);
  check(await until(async () => /scheduled job/.test((await thread(RUN)).rt?.blocked || "")), "a job's run is a thread that takes no messages");

  const form = `document.querySelector('form[data-comment="${RUN}"]')`;
  const send = `${form}?.querySelector(".q-main, button[type=submit]")`;
  const words = async (tab: Awaited<ReturnType<typeof t.openTab>>) => String(await tab.js(`(${form}?.parentElement || document.body).innerText.slice(0, 500)`));
  const tab = await t.openTab();
  await tab.go(`#/threads/${RUN}`);
  check(await until(() => tab.js(`${send}?.textContent.trim() === "New subthread"`)), "the thread has a box, which starts a subthread", await words(tab));
  check(await tab.js(`!${form}.querySelector("[data-send-menu]")`), "with nobody else to send to");
  await tab.shot("box");
  const say = async (text: string) => {
    await tab.click(`form[data-comment="${RUN}"] .text-box [contenteditable], form[data-comment="${RUN}"] .text-box textarea`);
    await tab.type(text);
    await until(() => tab.js(`${send} && !${send}.disabled`));
    await tab.js(`${send}.click()`);
  };
  await say("Which ferns?");
  const guest = await until(async () => (await thread(RUN)).guests?.find((g: { label?: string }) => g.label));
  check(guest?.agent === (await thread(RUN)).agent, "sending brings in the same agent, in a thread of its own", JSON.stringify(guest));
  const heard = H.lines("calls.jsonl").map((x) => JSON.stringify(x)).find((x) => x.includes("Which ferns?"));
  check(heard?.includes("Water the ferns today."), "which hears what the run said", heard?.slice(0, 600));
  check(await until(() => tab.js(`/^Send to /.test(${send}?.getAttribute("aria-label") || "")`)), "the box then writes to that thread", await words(tab));
  await tab.shot("box-guest");
  await say("And the cactus?");
  check(await until(async () => ((await thread(guest.id)).messages || []).some((m: { text: string }) => m.text === "And the cactus?")), "and what's written next goes there");
  check((await thread(RUN)).guests.length === 1, "starting no other");
  await tab.go("#/");
  check(await until(() => tab.js(`/^Send to /.test(${send}?.getAttribute("aria-label") || "")`)), "the feed's card has the same box", await words(tab));

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/");
  await until(() => phone.js(`!!${send}`));
  await phone.js(`${form}.scrollIntoView({ block: "center" })`);
  await phone.shot("box-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and fits a phone");
  await tab.go("#/threads/cli_1");
  check(await until(() => tab.js(`!!document.querySelector('form[data-comment="cli_1"]') && !document.querySelector('form[data-comment="cli_1"]').textContent.includes("New subthread")`)), "a thread that takes messages has the box it had");
  check(!t.errors.length, "no browser exceptions", t.errors.join("\n"));
} catch (e) {
  check(false, `it ran to the end (${e.stack})`);
} finally {
  await t.end();
}
