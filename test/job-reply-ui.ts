#!/usr/bin/env node
// Writing on a thread that takes no messages (a Hermes scheduled job's run), in Chrome: its box starts a subthread with
// the thread's own agent, which hears what the run said, and what's written after that goes to the subthread. And
// replying under a post Hermes put on the feed, which takes replies without Hermes asking for them: the box there is the
// one of the thread that posted it, a job's run's included, and what's sent there shows under the post too, and what's
// answered (test/post-answers-ui.ts has the rest of that).
// Run: node test/job-reply-ui.ts
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { hermesHome } from "./harness-hermes.ts";
import { DatabaseSync } from "./harness-sql.ts";

const RUN = "cron_water09_20261006_080000";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CABzGMSjNgCRYAt8pjnQuW9k0AAAAASUVORK5CYII=";
let H: ReturnType<typeof hermesHome>;
let claudeDir = "";
const t = await start("job-reply", 7860, 25, (home) => {
  H = hermesHome(home, path.join(home, "dev", "app"));
  fs.mkdirSync((claudeDir = path.join(home, "fake-claude")));
  // 100 MB is the most you can attach here, rather than 2 GB, so one over it can be tried.
  return { AGENTBOOK_BLOB_MAX: String(100 * 1024 * 1024), AGENTBOOK_MACHINE: "tower", FAKE_CLAUDE_DIR: claudeDir, ...H.env };
});
const claudeCalls = () => (fs.existsSync(path.join(claudeDir, "calls.jsonl")) ? fs.readFileSync(path.join(claudeDir, "calls.jsonl"), "utf8").split("\n") : []);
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
  const card = `[data-thread="${RUN}"]`;
  check(await until(() => tab.js(`!!document.querySelector('${card} [data-sub-tab="${guest.id}"][aria-selected="true"]') && !!document.querySelector('${card} form[data-comment="${guest.id}"]')`)), "the feed's card opens on that thread's tab, with its box, as it has the latest message");
  await tab.click(`${card} [data-sub-tab=""]`);
  check(await until(() => tab.js(`/^Send to /.test(${send}?.getAttribute("aria-label") || "")`)), "and the run's own has the same box as its page", await words(tab));

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/");
  await until(() => phone.js(`!!${send}`));
  await phone.js(`${form}.scrollIntoView({ block: "center" })`);
  await phone.shot("box-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and fits a phone");
  // In front again: Chrome takes seconds to type in a tab that isn't.
  await tab.cdp("Page.bringToFront");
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

  // Posts on the feed (ab_feed_post), made as an agent makes one that says nothing of replies: each has the box of the
  // thread that posted it.
  const posted = async (thread: string, title: string, text = "") => {
    const r = await t.req("POST", `/api/procs/${encodeURIComponent(`hermes:${thread}`)}/fposts`, { body: { id: title.toLowerCase().replace(/ /g, "-"), title, text, state: "done" } });
    return { id: String(r.post), why: r.text };
  };
  const postForm = (id: string) => `form[data-fpost="${id}"]`;
  const postWords = (id: string) => `${postForm(id)} .text-box ab-box`;
  const there = (sel: string) => until(() => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`), 8e3);
  const saidUnder = (text: string) => until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt-bub p")].some((p) => p.textContent === ${JSON.stringify(text)})`), 15e3);
  const under = async (id: string, text: string) => {
    await tab.go(`#/feed/posts/${id}`);
    if (!(await there(postWords(id)))) return false;
    await tab.click(postWords(id));
    await tab.type(text);
    await tab.key("Enter");
    return !!(await saidUnder(text));
  };
  // What a box has: the words, Attach, what its button says, and the chips under it; not your picture.
  const parts = async (form: string) => {
    await there(form);
    return String(await tab.js(`(() => { const f = document.querySelector(${JSON.stringify(form)}); const o = f?.nextElementSibling; return f && JSON.stringify({ you: !!f.querySelector(".av.you"), words: !!f.querySelector(".text-box ab-box"), attach: !!f.querySelector('[aria-label="Attach files"]'), send: f.querySelector(".q-main, button[type=submit]")?.textContent.trim(), chips: o?.matches(".cmt-opts") ? [...o.querySelectorAll("button")].map((b) => b.textContent.trim()) : [] }); })()`));
  };
  const heardBy = async (id: string, text: string) => !!(await until(async () => ((await thread(id)).messages || []).some((m: { text: string }) => m.text === text)));

  const brief = await posted("cli_1", "Daily brief", "The Emu War, or the Pig War?");
  await tab.go("#/threads/cli_1");
  const own = await parts('form[data-comment="cli_1"]');
  await tab.go(`#/feed/posts/${brief.id}`);
  const onPost = await parts(postForm(brief.id));
  const has = JSON.parse(own);
  check(has && !has.you && has.words && has.attach && has.send && has.chips.some((x: string) => /^Hermes \S/.test(x)) && onPost === own, "a post Hermes made has its thread's own box: Attach, Send, and who it goes to and what they run on, and no picture of yours beside it", `${onPost}\n      not ${own}\n      ${brief.why}`);
  await tab.shot("post-page");
  await tab.go("#/");
  check((await parts(postForm(brief.id))) === (await parts('form[data-comment="cli_1"]')), "and so on the feed, as the thread's card there");
  // The rows of its card from the top: Archive's, what was said, the box.
  const rows = async (form: string) => String(await tab.js(`(() => { const f = document.querySelector(${JSON.stringify(form)}); const c = f.closest("article"); const all = [["Archive", c.querySelector(".post-acts")], ...[...c.querySelectorAll(".cmt")].map((e) => ["said", e]), ["box", f]]; const top = (e) => e[1].getBoundingClientRect().top; return all.sort((a, b) => top(a) - top(b)).map(([n]) => n).join(" "); })()`));
  const [ofPost, ofThread] = [await rows(postForm(brief.id)), await rows('form[data-comment="cli_1"]')];
  check(ofPost === "Archive box" && /^Archive( said)* box$/.test(ofThread), "in the same place: under Archive, at the card's end", JSON.stringify([ofPost, ofThread]));
  await tab.shot("post-feed");
  check(await under(brief.id, "Pick the Emu War"), "what's written there shows under the post");
  check(/^Archive( said)+ box$/.test(await rows(postForm(brief.id))), "between Archive and the box, as a thread's messages do", await rows(postForm(brief.id)));
  check(await heardBy("cli_1", "Pick the Emu War"), "and goes to the thread that posted it");
  check((await tab.js(`document.querySelector(${JSON.stringify(postWords(brief.id))}).value`)) === "", "leaving the box empty for the next");
  await tab.shot("post-reply");

  // What's being written under a post stays there, apart from what's being written in the thread.
  await tab.click(postWords(brief.id));
  await tab.type("Half a thought");
  await tab.js(`location.hash = "#/threads/cli_1"`);
  await there('form[data-comment="cli_1"] ab-box');
  check((await tab.js(`document.querySelector('form[data-comment="cli_1"] ab-box').value`)) === "", "a draft under a post isn't in the thread's box");
  await tab.js(`location.hash = "#/feed/posts/${brief.id}"`);
  check(await until(() => tab.js(`document.querySelector(${JSON.stringify(postWords(brief.id))})?.value === "Half a thought"`)), "and is still under the post");
  await tab.js(`(() => { const b = document.querySelector(${JSON.stringify(postWords(brief.id))}); b.focus(); document.execCommand("selectAll"); document.execCommand("delete"); })()`);

  // A picture pasted there goes to the thread, and shows under the post. (Chrome loads it once its tab is the one on top.)
  await tab.cdp("Page.bringToFront");
  await tab.js(`(() => { const b = document.querySelector(${JSON.stringify(postWords(brief.id))}); b.focus(); const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${JSON.stringify(PNG)}), (c) => c.charCodeAt(0))], "map.png", { type: "image/png" })); b.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await until(() => tab.js(`!!document.querySelector(${JSON.stringify(`${postForm(brief.id)} .staged`)})`), 5e3);
  await tab.type("Use this map");
  await tab.key("Enter");
  check((await saidUnder("Use this map")) && (await until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt")].some((c) => c.textContent.includes("Use this map") && [...c.querySelectorAll("img")].some((i) => i.src.includes("/api/files/") && i.naturalWidth > 0))`), 8e3)), "a picture pasted there shows under the post with the words", String(await tab.js(`[...document.querySelectorAll(".fp-said img")].map((i) => i.src.slice(0, 80)).join()`)));
  check(await until(async () => ((await thread("cli_1")).messages || []).some((m: { text: string; files?: { name: string }[] }) => m.text === "Use this map" && m.files?.[0]?.name === "map.png")), "and goes to the thread with them");

  // A video and a PDF picked with Attach. Safari's engine frees a file input nothing holds while its picker is open, and
  // what was chosen is lost: here the page's memory is cleared out while the picker is open, and the input must be there.
  await tab.js(`(() => { HTMLInputElement.prototype.click = function () { window.pickerFor = new WeakRef(this); }; document.querySelector(${JSON.stringify(`${postForm(brief.id)} [aria-label="Attach files"]`)}).click(); })()`);
  await tab.cdp("HeapProfiler.collectGarbage");
  check(await tab.js("!!window.pickerFor?.deref()"), "the file input is kept while its picker is open");
  // (The video is over what one request brings at once, 80 MB. With them, one over the limit, which the box refuses.)
  await tab.js(`(() => { const input = window.pickerFor?.deref(); if (!input) return; const d = new DataTransfer(); d.items.add(new File([new Uint8Array(101 * 1024 * 1024)], "film.mov", { type: "video/quicktime" })); d.items.add(new File([new Uint8Array(90 * 1024 * 1024)], "clip.mp4", { type: "video/mp4" })); d.items.add(new File(["%PDF-1.4"], "plan.pdf", { type: "application/pdf" })); input.files = d.files; input.dispatchEvent(new Event("change")); })()`);
  const chips = () => tab.js(`[...document.querySelectorAll(${JSON.stringify(`${postForm(brief.id)} .staged-file b`)})].map((b) => b.textContent).join()`);
  check(await until(async () => (await chips()) === "clip.mp4,plan.pdf", 5e3), "a video and a PDF picked there are on the box", String(await chips()));
  check(await tab.js(`document.body.innerText.includes("Couldn't attach film.mov (101.0 MB): the limit is 100 MB.")`), "and one too big to send isn't, with its size and the limit said");
  await tab.cdp("HeapProfiler.collectGarbage");
  check(await tab.js("!window.pickerFor?.deref()"), "and the input is let go");
  await tab.click(postWords(brief.id));
  await tab.type("Use these two");
  await tab.shot("post-picked");
  // On a slow line, 9 seconds of it: the box is empty at once, and how far the video has come is at the foot of the screen,
  // once the refusal there has gone.
  await tab.cdp("Network.enable");
  await tab.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 10 * 1024 * 1024 });
  await tab.key("Enter");
  const uploading = () => tab.js(`document.querySelector(".toast")?.textContent || ""`);
  check(await until(async () => /^Uploading clip\.mp4: [1-9]\d?%$/.test(String(await uploading())), 10e3), "while the video goes up, the page says how much of it has gone", String(await uploading()));
  await tab.shot("post-uploading");
  await tab.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check(await until(async () => ((await thread("cli_1")).messages || []).some((m: { text: string; files?: { name: string }[] }) => m.text === "Use these two" && m.files?.map((f) => f.name).join() === "clip.mp4,plan.pdf"), 30e3), "and go to the thread with the words");
  check(await until(async () => !/^Uploading/.test(String(await uploading()))), "and the page says no more of them", String(await uploading()));
  const clip = ((await thread("cli_1")).messages || []).flatMap((m: { files?: { name: string; size: number; url: string }[] }) => m.files || []).find((f: { name: string }) => f.name === "clip.mp4");
  check(clip?.size === 90 * 1024 * 1024, "the whole video", JSON.stringify(clip));
  check(await until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt")].some((c) => c.textContent.includes("Use these two") && c.textContent.includes("clip.mp4") && c.textContent.includes("plan.pdf"))`), 8e3), "and show under the post");
  await tab.shot("post-files");

  // Another agent named there gets it, with what the post says: it can't read the post.
  await tab.click(postWords(brief.id));
  await tab.type("@Claude which of them is older?");
  check(await until(() => tab.js(`/^Starts a subthread with Claude/m.test(document.querySelector(${JSON.stringify(postForm(brief.id))}).innerText)`)), "naming another agent there says what that starts", String(await tab.js(`document.querySelector(${JSON.stringify(postForm(brief.id))}).innerText`)));
  await tab.shot("post-named");
  await tab.key("Enter");
  check(await until(() => tab.js(`document.body.innerText.includes("Subthread started with Claude.")`)), "sent, a subthread starts with that agent", String(await tab.js("document.body.innerText.slice(-400)")));
  check(await until(() => tab.js(`[...document.querySelectorAll(".fp-said .cmt-bub")].some((c) => c.textContent.includes("which of them is older?"))`)), "and it shows under the post too");
  const asked = await until(async () => claudeCalls().find((x) => x.includes("which of them is older?")), 10e3);
  check(asked?.includes("The Emu War, or the Pig War?") && asked.includes("Daily brief"), "the agent hears which post it's about, and what that says", asked?.slice(0, 1200));

  // Its thread archived, the box is there as before: writing brings the thread back.
  await t.req("POST", "/api/sessions/cli_1/flag", { cookie: t.cookie, body: { archived: true } });
  check(await until(async () => (await thread("cli_1")).archived), "with its thread archived");
  await tab.go("#/");
  await there(".fp-post");
  check((await parts(postForm(brief.id))) === own && !(await tab.js(`!!document.querySelector('form[data-comment="cli_1"]')`)), "the post on the feed has the same box, though its thread isn't there", await parts(postForm(brief.id)));
  check((await under(brief.id, "And the date?")) && (await heardBy("cli_1", "And the date?")), "and what's written there still goes to it");

  const RUN3 = "cron_water09_20261006_100000";
  addRun(RUN3);
  await until(async () => /scheduled job/.test((await thread(RUN3)).rt?.blocked || ""));
  const news = await posted(RUN3, "Ferns watered");
  await tab.go(`#/feed/posts/${news.id}`);
  check(JSON.parse(await parts(postForm(news.id)))?.send === "New subthread", "a post a job's run made has the run's box, which starts a subthread", news.why);
  check(!(await tab.js(`/takes no messages/.test(document.querySelector(${JSON.stringify(postForm(news.id))}).innerText)`)), "with nothing over it about what the run doesn't take");
  await tab.shot("post-run");
  check(await under(news.id, "And the moss?"), "what's written there shows under the post");
  const sub = await until(async () => (await thread(RUN3)).guests?.find((g: { label?: string }) => g.label));
  check(sub?.agent === (await thread(RUN3)).agent, "and starts a subthread of the run, with Hermes", JSON.stringify(sub));
  const told = H.lines("calls.jsonl").map((x) => JSON.stringify(x)).find((x) => x.includes("And the moss?"));
  check(told?.includes("Water the ferns today.") && told.includes("Ferns watered"), "which hears what the run said, and which post it's about", told?.slice(0, 900));
  check(await until(() => tab.js(`/^Send to /.test(document.querySelector(${JSON.stringify(postForm(news.id))})?.querySelector(".q-main, button[type=submit]")?.getAttribute("aria-label") || "")`)), "the box then writes to that subthread, with the page left as it is");
  // Who answers there, by the thread their name opens.
  const answers = () => tab.js(`[...document.querySelectorAll(".fp-said .cmt-agent .cmt-bub b a")].map((a) => a.getAttribute("href"))`) as Promise<string[]>;
  check(await until(async () => (await answers()).join() === `#/threads/${sub.id}`), "whose answer shows under the post", String(await answers()));
  check(await under(news.id, "And the bamboo?"), "a second reply is taken too");
  check(sub && (await heardBy(sub.id, "And the bamboo?")), "and goes to that subthread");
  check(await until(async () => (await answers()).length === 2), "which answers there again", String(await answers()));
  check((await thread(RUN3)).guests?.length === 1, "starting no other");

  await phone.go("#/");
  await until(() => phone.js(`!!document.querySelector(${JSON.stringify(postForm(news.id))})`));
  await phone.js(`document.querySelector(${JSON.stringify(postForm(news.id))}).scrollIntoView({ block: "center" })`);
  await phone.shot("post-phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and a post's box fits a phone");

  // A reply written on another agentbook of yours comes here with its files' names alone.
  const db = new DatabaseSync(path.join(t.HOME, "storage.db"));
  const gone = db.prepare("delete from uploads where name = 'map.png'").run().changes;
  db.close();
  await tab.go(`#/feed/posts/${brief.id}`);
  await there(postForm(brief.id));
  const shown = await until(() => tab.js(`(() => { const c = [...document.querySelectorAll(".fp-said .cmt")].find((c) => c.textContent.includes("Use this map")); return c && JSON.stringify([c.querySelector(".msg-files .chip")?.innerText.trim() ?? null, c.querySelectorAll('img[src*="/api/files/"], a').length]); })()`));
  check(Number(gone) === 1 && shown === '["map.png",0]', "a picture that isn't on this agentbook is its name, not a broken picture", `${gone} ${shown}`);
  await tab.js(`document.querySelector(".fp-said").scrollIntoView({ block: "center" })`);
  await tab.shot("post-away");
  check(!t.errors.length, "no browser exceptions", t.errors.join("\n"));
} catch (e) {
  check(false, `it ran to the end (${e.stack})`);
} finally {
  await t.end();
}
