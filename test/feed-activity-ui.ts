#!/usr/bin/env node
// Latest activity on the Compact feed. The list stays mounted under the open thread on a phone, so a message
// must move the row there without another request for the feed. Run: node test/feed-activity-ui.ts
import { check, start, until } from "./harness-chrome.ts";

const t = await start("feed-activity-ui", 7620, 15);
const { req, cookie } = t;
try {
  const post = (route: string, body: object) => req("POST", `/api/${route}`, { cookie, body });
  const fresh = async () => (await req("GET", "/api/q/feed?feed=1&sort=activity", { cookie })).list.join();
  await post("procs/box-1/post", { title: "Release plan" });
  await post("pins", { post: "sess-a", pinned: true });
  for (const [name, title] of [["ibis", "Review the draft"], ["egret", "Fix the import"], ["robin", "Profile the import"], ["lark", "Check the queue"]]) {
    await t.hello({ proc: name, label: name, session_id: name });
    await post(`procs/${name}/post`, { title });
    if (name === "robin") await post("sessions/robin/from", { from: "egret" });
  }
  const phone = await t.openTab(cookie, 390, 844);
  await phone.go("#/");
  await phone.js(`localStorage.setItem("agentbook.feedView", "compact")`);
  await phone.go("#/?sort=activity");
  const rows = (tab = phone) => tab.js(`[...document.querySelectorAll('.feed-rows > [data-key^="thread:"]')].map(r => r.dataset.key).join()`);
  const order = (want: string, tab = phone) => until(async () => (await rows(tab)) === want, 5000);
  const requests = () => phone.js(`performance.getEntriesByType("resource").filter(e => e.name.includes("/api/q/feed")).length`);
  check(await order("thread:sess-a,thread:lark,thread:egret,thread:ibis"), "a pin, then threads by activity with the subthread under its parent", await rows());
  const before = await requests();
  await phone.shot("before-reply");
  await phone.click('[data-key="thread:ibis"] .act-row-t');
  await phone.click(".tsheet .wb-reply ab-box");
  await phone.type("Please proofread");
  await phone.click(".tsheet .wb-replycard [type=submit]");
  check(await until(() => phone.js(`document.querySelector(".tsheet .wb-chat")?.innerText.includes("Please proofread")`), 5000), "the message was sent from the open row");
  await phone.click('.tsheet [aria-label="Close"]');
  const replied = "thread:sess-a,thread:ibis,thread:lark,thread:egret";
  check(await until(async () => (await fresh()) === replied, 5000), "a fresh query puts the thread just below the pin", await fresh());
  check(await order(replied), "the feed under the sheet already has that order", await rows());
  await phone.shot("after-reply");
  await post("sessions/robin/messages", { text: "How long does the import take?" });
  const nested = "thread:sess-a,thread:egret,thread:ibis,thread:lark";
  check(await order(nested), "a message on the subthread moves its parent up too", `${await rows()} vs ${await fresh()}`);
  check(await requests() === before, "no reload of the feed to move the rows");

  // A move can reach a page before the request for the next rows returns. Hold that response after the
  // server has put the rows on the stream. The phone sees the same move with all the rows already there.
  const tab = await t.openTab();
  await tab.cdp("Page.enable");
  await tab.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{
    const get = window.fetch;
    window.fetch = async (url, opts) => {
      const u = new URL(url, location.href);
      if (u.pathname !== "/api/q/feed") return get(url, opts);
      if (!u.searchParams.has("after")) u.searchParams.set("n", "3");
      const reply = await get(u, opts);
      if (u.searchParams.has("after")) await new Promise(done => window.showMore = done);
      return reply;
    };
  }` });
  await tab.go("#/?sort=activity");
  check(await order("thread:sess-a,thread:egret,thread:ibis", tab), "the first three rows on their own", await rows(tab));
  await tab.click(".feed-more");
  check(await until(() => tab.js("!!window.showMore"), 5000), "the next page is on the way");
  await post("sessions/ibis/messages", { text: "Check the references too" });
  check(await order("thread:sess-a,thread:ibis,thread:egret", tab), "the rows already shown keep moving while the rest load", await rows(tab));
  await post("sessions/lark/messages", { text: "Check again" });
  const latest = "thread:sess-a,thread:lark,thread:ibis,thread:egret";
  check(await order(latest), "the phone gets the move while the next page is in flight", await rows());
  await tab.js("window.showMore()");
  check(await order(latest, tab), "the next rows and their new order reach the list together", await rows(tab));
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, String(e));
} finally {
  await t.end();
}
