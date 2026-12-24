#!/usr/bin/env node
// Writing on a thread that takes no messages (a Hermes scheduled job's run), in Chrome: its box starts a subthread with
// the thread's own agent, which hears what the run said, and what's written after that goes to the subthread. And
// replying under a post Hermes put on the feed, which takes replies without Hermes asking for them: it goes to the
// thread that posted it, or, where that's a job's run, to a subthread of it.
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
  const addRun = (id: string) => {
    const now = Date.now() / 1000;
    H.db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES (?, 'cron', 'Water the plants', ?, ?, ?)").run(id, now, now, t.project);
    for (const [role, content] of [["user", "Remind me to water the plants"], ["assistant", "Water the ferns today."]]) H.db.prepare("INSERT INTO messages (session_id, role, content, timestamp, finish_reason) VALUES (?, ?, ?, ?, 'stop')").run(id, role, content, now);
  };
  addRun(RUN);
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

  // Another agent named there, that isn't in the thread yet: the message is for that agent, not for the run.
  const RUN2 = "cron_water09_20261006_090000";
  addRun(RUN2);
  await until(async () => /scheduled job/.test((await thread(RUN2)).rt?.blocked || ""));
  const form2 = `document.querySelector('form[data-comment="${RUN2}"]')`;
  const send2 = `${form2}?.querySelector(".q-main, button[type=submit]")`;
  const words2 = async () => String(await tab.js(`(${form2}?.parentElement || document.body).innerText.slice(0, 500)`));
  await tab.go(`#/threads/${RUN2}`);
  await until(() => tab.js(`!!${send2}`));
  await tab.click(`form[data-comment="${RUN2}"] .text-box [contenteditable], form[data-comment="${RUN2}"] .text-box textarea`);
  await tab.type("@Claude which ferns are these?");
  check(await until(() => tab.js(`/^Claude joins /m.test(${form2}?.innerText || "")`)), "naming another agent there says that agent joins", await words2());
  check(await until(() => tab.js(`!!${send2} && !${send2}.disabled`), 5e3), "and Send is on", await words2());
  check(!/takes no messages/.test(await words2()), "with nothing about what the run takes", await words2());
  await tab.shot("box-named");
  await tab.js(`${send2}.click()`);
  const claude = await until(async () => (await thread(RUN2)).guests?.[0], 10e3);
  check(claude && claude.agent !== (await thread(RUN2)).agent, "sending brings in the agent named", JSON.stringify(claude));

  // Posts on the feed (ab_feed_post), made as an agent makes one that says nothing of replies.
  const posted = async (thread: string, title: string) => {
    const r = await t.req("POST", `/api/procs/${encodeURIComponent(`hermes:${thread}`)}/fposts`, { body: { id: title.toLowerCase().replace(/ /g, "-"), title, state: "done" } });
    return { id: String(r.post), why: r.text };
  };
  const box = ".fp-reply input";
  const under = async (id: string, text: string) => {
    await tab.go(`#/feed/posts/${id}`);
    if (!(await until(() => tab.js(`!!document.querySelector(${JSON.stringify(box)})`), 5e3))) return false;
    await tab.click(box);
    await tab.type(text);
    await tab.key("Enter");
    return !!(await until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt-bub p")].some((p) => p.textContent === ${JSON.stringify(text)})`), 15e3));
  };
  const brief = await posted("cli_1", "Daily brief");
  check(await under(brief.id, "Pick the Emu War"), "a post Hermes made takes a reply, which shows under it", brief.why);
  await tab.shot("post-reply");
  check(await until(async () => ((await thread("cli_1")).messages || []).some((m: { text: string }) => m.text === "Pick the Emu War")), "and goes to the thread that posted it");
  const RUN3 = "cron_water09_20261006_100000";
  addRun(RUN3);
  await until(async () => /scheduled job/.test((await thread(RUN3)).rt?.blocked || ""));
  const news = await posted(RUN3, "Ferns watered");
  check(await under(news.id, "And the moss?"), "so does a post a job's run made", news.why);
  const sub = await until(async () => (await thread(RUN3)).guests?.find((g: { label?: string }) => g.label));
  check(sub?.agent === (await thread(RUN3)).agent, "the reply starts a subthread of the run, with Hermes", JSON.stringify(sub));
  const told = H.lines("calls.jsonl").map((x) => JSON.stringify(x)).find((x) => x.includes("And the moss?"));
  check(told?.includes("Water the ferns today.") && told.includes("Ferns watered"), "which hears what the run said, and which post it's about", told?.slice(0, 900));
  check(await under(news.id, "And the bamboo?"), "a second reply is taken too");
  check(sub && (await until(async () => ((await thread(sub.id)).messages || []).some((m: { text: string }) => m.text === "And the bamboo?"))), "and goes to that subthread");
  check((await thread(RUN3)).guests?.length === 1, "starting no other");
  check(!t.errors.length, "no browser exceptions", t.errors.join("\n"));
} catch (e) {
  check(false, `it ran to the end (${e.stack})`);
} finally {
  await t.end();
}
