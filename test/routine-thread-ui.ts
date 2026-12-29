#!/usr/bin/env node
// A routine that goes on in one thread, and what its runs post on the feed (ab_feed_post), in Chrome: the thread's card
// and each post have Unwatch routine, as a run that's a thread of its own does (test/routine-feed-ui.ts). Pressed on any,
// they all leave the feed. The thread is back once you write in it, until the routine's next run; a post shows while it
// asks something, and once you picked or wrote under it; and what the agent posts for you there is no run's.
// Run: node test/routine-thread-ui.ts
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("routine-thread-ui", 5700, 60);
try {
  const get = (p: string): Promise<Json> => t.req("GET", p, { cookie: t.cookie });
  const post = (p: string, body: object = {}): Promise<Json> => t.req("POST", p, { cookie: t.cookie, body });
  const enc = encodeURIComponent;
  const feed = async (q = "feed=1") => (await get(`/api/q/feed?${q}&n=100`)) as Json;
  const wide = await t.openTab(t.cookie, 1280, 950);
  const phone = await t.openTab(t.cookie, 390, 844);
  // The tab in front: Chrome holds back one that's behind another.
  const open = async (tab: typeof wide, hash: string) => {
    await tab.cdp("Page.bringToFront");
    await tab.go(hash);
  };
  const button = (words: string) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
  const box = `document.querySelector('.rtf-form input[name="feed"]')`;
  const watch = (id: string) => `document.querySelector('[data-watch-routine="${id}"]')`;
  const labels = (id: string) => `[...(${watch(id)}?.closest(".post-acts").querySelectorAll("button, a") || [])].map((x) => x.textContent.trim()).join()`;
  // How many lines the row of its buttons has, and one more when a button's words break.
  const lines = (id: string) => `(() => { const b = [...(${watch(id)}?.closest(".post-acts").querySelectorAll("button, a") || [])].map((x) => x.getBoundingClientRect()).filter((r) => r.width); return b.length ? new Set(b.map((r) => Math.round((r.top + r.bottom) / 2 / 8))).size + (Math.max(...b.map((r) => r.height)) > 44 ? 1 : 0) : 0; })()`;

  const ON = (await t.hello({ proc: "box-on", label: "plover", session_id: "sess-on" })).post as string;
  const onProc = (p: string, body: object) => t.req("POST", `/api/procs/box-on/${p}`, { body });
  await onProc("post", { title: "Numbers for the team" });
  await onProc("status", { state: "idle", text: "Done", turn: "end" });
  const goes = await post("/api/routines", { name: "Team numbers", prompt: "Post yesterday's numbers.", agent: "claude", thread: ON, schedule: "0 9 * * 1-5" });
  const one = () => get(`/api/sessions/${enc(ON)}`);
  check(goes.status === 200 && goes.feed === true && (await one()).runs_post === undefined, "a routine that continues a thread has the setting, and the thread has nothing to watch until a run", JSON.stringify(goes).slice(0, 300));
  let ran = 0;
  const runThere = async () => {
    await post(`/api/routines/${goes.id}/run`);
    ran++;
    const heard = await until(async () => ((await one()).messages || []).filter((m: Json) => m.routine?.id === goes.id).length === ran);
    await t.req("GET", "/api/procs/box-on/events?ack=1");
    await onProc("status", { state: "working", text: "Working", turn: "start" });
    return heard;
  };
  const endTurn = () => onProc("status", { state: "idle", text: "Done", turn: "end" });
  check(await runThere(), "it runs there");
  const puts = async (id: string, title: string, more: object = {}) => (await onProc("fposts", { id, title, ...more })).post as string;
  const P1 = await puts("numbers", "Yesterday: 41,200 visits", { text: "Up 4% on the day before." });
  await endTurn();
  const inFeed = async (key: string, q?: string) => ((await feed(q)).list || []).includes(key);
  const there = (key: string) => until(() => inFeed(key));
  const goneFrom = (key: string) => until(async () => !(await inFeed(key)));
  const row = async (id: string) => (await get(`/api/posts/${id}`)).post as Json;
  check((await one()).routine_in?.id === goes.id && (await one()).runs_post === true && !(await one()).routine, "and that thread says which routine goes on in it, and that its runs post", JSON.stringify([(await one()).routine_in, (await one()).routine]));
  check((await row(P1)).routine?.id === goes.id && (await row(P1)).runs_post === true, "and so does what the run posted");
  for (const [tab, name] of [[wide, "wide"], [phone, "phone"]] as const) {
    await open(tab, "#/");
    for (const id of [ON, P1]) {
      const is = await until(() => tab.js(`${watch(id)}?.textContent.trim() === "Unwatch routine" && !!${watch(id)}.closest("article, [data-thread]").querySelector('.post-head a[href="#/routines/${goes.id}"]')`));
      check(is, `${name}: ${id === ON ? "the thread's card" : "the post's"} has the button, and the routine's name`, String(await tab.js(`${watch(id)}?.closest("article, [data-thread]")?.innerText.slice(0, 400)`)));
      await tab.js(`${watch(id)}?.scrollIntoView({ block: "center" })`);
      await sleep(200);
      check((await tab.js(lines(id))) === 1 && (await tab.js("document.documentElement.scrollWidth <= innerWidth")), `${name}: on one line, and it fits`, String(await tab.js(lines(id))));
      await tab.shot(`goes-on-${id === ON ? "thread" : "post"}-${name}`);
    }
  }
  check((await phone.js(labels(P1))) === "Unwatch routine,Archive", "a post's buttons are that and Archive", String(await phone.js(labels(P1))));
  await phone.js(`${watch(P1)}.click()`);
  check((await until(() => phone.js(`!${watch(P1)} && !${watch(ON)}`))) && (await goneFrom(`fpost:${P1}`)) && !(await inFeed(`thread:${ON}`)), "pressed on the post, the post and the thread leave the feed");
  check(/Team numbers is off the feed\./.test(String(await phone.js(`[...document.querySelectorAll("[role=status], .toast")].map((x) => x.innerText).join(" ")`))), "and the toast names the routine");
  check((await get(`/api/routines/${goes.id}`)).feed === false && (await inFeed(`fpost:${P1}`, "feed=1&q=" + enc("41,200"))) && (await inFeed(`thread:${ON}`, "feed=1&q=" + enc("Numbers for the team"))), "they're in search still, and the routine's own switch is off");
  const states = (await feed()).counts.states;
  check(!states.posts, "and not in the feed's counts", JSON.stringify(states));

  // You write there: it's a conversation, until the routine's next run.
  await post(`/api/sessions/${enc(ON)}/messages`, { text: "Which page had the most?" });
  check((await there(`thread:${ON}`)) && !(await inFeed(`fpost:${P1}`)), "you write in the thread, and it's back, without the post");
  await onProc("status", { state: "working", text: "Working", turn: "start" });
  const P2 = await puts("pages", "The pages with the most visits");
  await endTurn();
  check((await there(`fpost:${P2}`)) && (await row(P2)).routine === undefined, "what's posted for you there is no run's, so it's on the feed with no button", JSON.stringify((await row(P2)).routine));
  await runThere();
  await endTurn();
  check((await goneFrom(`thread:${ON}`)) && (await inFeed(`fpost:${P2}`)), "the next run takes the thread off again, and leaves your post");

  // A post of a run shows all the same while it asks, and once you answered, picked or wrote under it.
  await runThere();
  const P3 = await puts("ask", "Two numbers don't add up", { buttons: [{ label: "Use the first" }, { label: "Use the second" }] });
  const P4 = await puts("plain", "Wednesday: 39,000 visits");
  await endTurn();
  check((await there(`fpost:${P3}`)) && !(await inFeed(`fpost:${P4}`)), "a run's post that asks you something is on the feed, and its other one isn't");
  await post(`/api/posts/${P3}/pick`, { value: "Use the first" });
  check((await row(P3)).picked && (await there(`fpost:${P3}`)), "and stays, once you picked");
  await onProc("status", { state: "working", text: "Working", turn: "start" });
  await endTurn();
  await post(`/api/sessions/${enc(ON)}/messages`, { text: "Why the drop?", fpost: P4, rid: "7b0f0d52-6f0b-7cc0-8f5e-0c4d4f1f2a10" });
  check(await there(`fpost:${P4}`), "one you write under is too");
  await endTurn();

  // Watched again, from the thread's page; and paused, there's nothing to watch once you wrote there.
  await open(phone, `#/threads/${enc(ON)}`);
  check(await until(() => phone.js(`${watch(ON)}?.textContent.trim() === "Watch routine"`)), "the thread's page has Watch routine");
  await phone.shot("goes-on-page-phone");
  await phone.js(`${watch(ON)}.click()`);
  check((await there(`fpost:${P1}`)) && (await there(`thread:${ON}`)), "which puts them all back");
  await post(`/api/routines/${goes.id}/on`, { on: false });
  check(await until(() => phone.js(`!${watch(ON)}`)), "a paused routine isn't going on in the thread you write in");

  // Its form has the switch too.
  await open(wide, `#/routines/${goes.id}`);
  await until(() => wide.js(`!!${button("Change")}`));
  await wide.js(`${button("Change")}.click()`);
  check(await until(() => wide.js(`document.querySelector('.rtf-form select[name="into"]')?.value === "${ON}" && ${box}?.checked === true`)), "the form of a routine that continues a thread has the switch", String(await wide.js(`document.querySelector(".rtf-form")?.innerText`)));
  await wide.js(`${box}.closest("label").click()`);
  await until(() => wide.js(`${box}?.checked === false`));
  await sleep(200);
  await wide.shot("goes-on-form");
  await wide.js(`document.querySelector(".rtf-form .rtf-foot .btn--dark")?.click()`);
  check(await until(async () => (await get(`/api/routines/${goes.id}`)).feed === false && (await get(`/api/routines/${goes.id}`)).thread === ON), "and saves it");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, `the test ran to its end: ${(e as Error).stack}`);
} finally {
  await t.end();
}
