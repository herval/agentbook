#!/usr/bin/env node
// Two people with one doc open, and an agent writing it (web/components/notes/editor.tsx), in real browsers: what each
// types comes into the other's page as they go on typing, the cursor staying in its words; the same words typed by both are
// kept beside; what can't be sent yet goes later; and its versions are read and put back. Run: node test/typing-ui.ts
// (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import type { Json } from "./harness-types.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("typing-ui", 5280, 10);
const { req, cookie } = t;
type Tab = Awaited<ReturnType<typeof t.openTab>>;
try {
  const ben = (await req("POST", "/api/auth/test-person", { body: { username: "ben", display_name: "Ben" } })).cookie as string;
  await req("POST", "/api/people/ben/contact", { cookie, body: { act: "ask" } });
  await req("POST", "/api/people/oscar/contact", { cookie: ben, body: { act: "yes" } });
  const T = "We open on Tuesday.\n\nTwo hundred people are on the list.\n\n1. Write to them\n2. Open the doors\n\n| What | Cost |\n| --- | --- |\n| Hosting | 10 |\n\nThen we wait.\n";
  const make = async (text = T, title = "Launch") => {
    const { id } = await req("POST", "/api/notes", { cookie, body: { title, text } });
    await req("POST", `/api/notes/${id}/people`, { cookie, body: { user: "ben", role: "edit" } });
    return id as string;
  };
  const doc = (id: string) => req("GET", `/api/notes/${id}`, { cookie });
  const write = async (id: string, change: (s: string) => string, who = ben) => {
    const n = await doc(id);
    return req("POST", `/api/notes/${id}/write`, { cookie: who, body: { text: change(n.text), base: n.base } });
  };
  const saved = (id: string, re: RegExp) => until(async () => re.test((await doc(id)).text), 9000);
  const shows = (tab: Tab, s: string) => until(() => tab.js(`document.querySelector("[data-note-doc]").innerText.includes(${JSON.stringify(s)})`), 9000);
  // The cursor, after some words of the doc's; and where it is: the words of its block, up to it.
  const put = (tab: Tab, after: string) => tab.js(`(() => { const el = [...document.querySelectorAll("[data-note-doc] .bt, [data-note-doc] .tc")].find((x) => x.textContent.includes(${JSON.stringify(after)})); el.focus(); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const to = el.textContent.indexOf(${JSON.stringify(after)}) + ${after.length}; let at = 0; for (let n; (n = w.nextNode()); at += n.length) if (to <= at + n.length) { getSelection().collapse(n, to - at); break; } return document.activeElement === el; })()`);
  const at = (tab: Tab) => tab.js(`(() => { const el = document.activeElement.closest(".bt, .tc"); if (!el) return document.activeElement.tagName; const s = getSelection(), r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.anchorNode, s.anchorOffset); return r.toString(); })()`);
  const typeOn = async (tab: Tab, text: string, gap = 90) => {
    for (const ch of text) {
      await tab.type(ch);
      await sleep(gap);
    }
  };

  /* ---------- two people ---------- */

  const a = await t.openTab();
  const b = await t.openTab(ben);
  let id = await make();
  await a.go(`#/notes/${id}`);
  await b.go(`#/notes/${id}`);
  await Promise.all([a, b].map((x) => until(() => x.js(`document.querySelectorAll("[data-note-doc] .blk").length === 6`))));
  await put(a, "We open on Tuesday");
  await put(b, "Then we wait");
  await Promise.all([typeOn(a, ", at nine in the morning, rain or shine"), typeOn(b, " for the first of them to come in through it")]);
  const A = "We open on Tuesday, at nine in the morning, rain or shine.";
  const B = "Then we wait for the first of them to come in through it.";
  check((await saved(id, /rain or shine\./)) && (await saved(id, /come in through it\./)), "two people typing at once: both have all their words in it", (await doc(id)).text);
  check((await shows(a, B)) && (await shows(b, A)), "and each sees the other's");
  check((await at(a)) === A.slice(0, -1) && (await at(b)) === B.slice(0, -1), "their cursors where they were typing", JSON.stringify([await at(a), await at(b)]));

  // Someone's words arrive while the other is mid-sentence, before they stop.
  await put(a, "rain or shine");
  let seen = false;
  const going = typeOn(a, " and whatever else the day may bring to us, as we said we would do it back in May", 110);
  await write(id, (s) => s.replace("Two hundred", "Three hundred"));
  for (let i = 0; i < 40 && !seen; i++) {
    seen = !!(await a.js(`document.querySelector("[data-note-doc]").innerText.includes("Three hundred")`));
    if (!seen) await sleep(120);
  }
  const half = String(await at(a));
  await going;
  check(seen && !half.endsWith("in May"), "what someone changes comes in while you're still typing", half);
  check((await saved(id, /back in May\./)) && (await doc(id)).text.includes("Three hundred"), "and nothing you typed meanwhile is lost", (await doc(id)).text);
  const mid = await a.js(`(() => { window.held = document.activeElement; return document.activeElement.textContent })()`);
  await write(id, (s) => `Read this first.\n\n${s}`);
  await shows(a, "Read this first.");
  check(await a.js(`window.held === document.activeElement && window.held.isConnected`), "a block added above leaves the one you're in as it was", mid);

  // A change in the very paragraph you're in, before your cursor.
  await put(a, "rain or shine");
  const before = String(await at(a));
  await write(id, (s) => s.replace("We open on Tuesday", "We shall open on Tuesday"));
  await shows(a, "We shall open");
  check((await at(a)) === before.replace("We open", "We shall open"), "words put in before your cursor move it along with yours", String(await at(a)));

  // A new, empty line isn't anyone's words yet, and stays.
  await put(a, "Read this first.");
  await a.key("Enter");
  await write(id, (s) => s.replace("Three hundred", "Four hundred"));
  await shows(a, "Four hundred");
  const empty = await a.js(`(() => { const el = document.activeElement; return [el.className, el.textContent, [...document.querySelectorAll("[data-note-doc] .blk")].indexOf(el.closest(".blk"))] })()`);
  await typeOn(a, "Here");
  check(empty?.[0] === "bt" && empty[1] === "" && empty[2] === 1 && (await saved(id, /Read this first\.\n\nHere\n\nWe shall/)), "an empty line you've just made stays, with the cursor in it", JSON.stringify([empty, (await doc(id)).text.slice(0, 80)]));

  // In a table's cell.
  await put(a, "Hosting");
  await typeOn(a, " it");
  await write(id, (s) => s.replace("| What | Cost |", "| What | Cost, a month |"));
  await shows(a, "Cost, a month");
  await typeOn(a, " all");
  check(await saved(id, /\| What \| Cost, a month \|\n[^\n]*\n\| Hosting it all \| 10 \|/), "in a table's cell too", (await doc(id)).text);

  // Two windows of one person's.
  const a2 = await t.openTab();
  await a2.go(`#/notes/${id}`);
  await until(() => a2.js(`!!document.querySelector("[data-note-doc] .blk")`));
  await put(a, "Write to them");
  await put(a2, "Open the doors");
  await Promise.all([typeOn(a, " by hand"), typeOn(a2, " wide")]);
  check((await saved(id, /1\. Write to them by hand\n2\. Open the doors wide/)) && (await shows(a, "Open the doors wide")) && (await shows(a2, "Write to them by hand")), "and your own two windows", (await doc(id)).text);

  /* ---------- the same words ---------- */

  id = await make();
  await a.go(`#/notes/${id}`);
  await until(() => a.js(`document.querySelectorAll("[data-note-doc] .blk").length === 6`));
  await a.js(`(() => { const el = document.querySelector("[data-note-doc] .bt"); el.focus(); const n = el.firstChild; const at = n.data.indexOf("Tuesday"); getSelection().setBaseAndExtent(n, at, n, at + 7); })()`);
  await a.type("Monday");
  await write(id, (s) => s.replace("Tuesday", "Friday"));
  check((await shows(a, "Friday")) && (await saved(id, /on Friday\./)), "two people who change one word: the one that was in first stays");
  const card = await until(() => a.js(`(() => { const c = document.querySelector(".note-rail .cc .cc-sg"); const i = document.querySelector("[data-note-doc] ins"); return c && i ? [c.innerText, i.textContent, document.querySelector(".nb-met")?.innerText, document.querySelector(".toast, [class*=toast]")?.innerText] : null })()`), 8000);
  check(card && card[1] === "Monday" && /Changed at the same time/.test(card.join(" ")) && !/Two changes met here/.test(card.join(" ")), "the other is a suggestion beside it, and the page says so", JSON.stringify(card));
  await a.shot("same-word");
  await a.click(".cc-sg .btn--dark");
  check((await saved(id, /on Monday\./)) && (await until(() => a.js(`!document.querySelector(".nb-met") && !document.querySelector("[data-note-doc] ins")`), 6000)), "accepting it puts it in");

  /* ---------- an agent ---------- */

  const r = await req("POST", "/api/procs/box-1/notes", { body: { title: "Report", text: T } });
  await a.go(`#/notes/${r.id}`);
  await until(() => a.js(`document.querySelectorAll("[data-note-doc] .blk").length === 6`));
  await put(a, "Then we wait");
  const on = typeOn(a, " and see what comes of all of it in the end", 100);
  await sleep(900);
  const wrote = await req("POST", "/api/procs/box-1/notes", { body: { note: r.id, text: `${T.replace("Two hundred", "Nine hundred")}\n## After\n\nMore of the agent's.\n` } });
  await on;
  check((await saved(r.id, /Then we wait and see what comes of all of it in the end\./)) && /Nine hundred[^]*## After/.test((await doc(r.id)).text) && (await shows(a, "More of the agent's.")), "an agent writing the whole doc as you type in it: all of both", JSON.stringify([wrote, (await doc(r.id)).text]));
  check((await at(a)) === "Then we wait and see what comes of all of it in the end", "your cursor where it was", String(await at(a)));

  /* ---------- Markdown, and what can't go yet ---------- */

  await a.js(`[...document.querySelectorAll(".nh-tools button")].find((x) => x.textContent.includes("Markdown")).click()`);
  await until(() => a.js(`!!document.querySelector("[data-note-src]")`));
  await a.js(`(() => { const x = document.querySelector("[data-note-src]"); x.focus(); const i = x.value.indexOf("We open") + 7; x.setSelectionRange(i, i); })()`);
  await typeOn(a, " up");
  await write(r.id, (s) => `A line above.\n\n${s}`, cookie);
  await until(() => a.js(`document.querySelector("[data-note-src]").value.includes("A line above.")`), 8000);
  await typeOn(a, " early");
  const src = await a.js(`(() => { const x = document.querySelector("[data-note-src]"); return x.value.slice(0, x.selectionStart) })()`);
  check((await saved(r.id, /A line above\.\n\nWe open up early on/)) && src === "A line above.\n\nWe open up early", "in Markdown too, saved as you type", JSON.stringify([src, (await doc(r.id)).text.slice(0, 80)]));
  await a.js(`[...document.querySelectorAll(".nh-tools button")].find((x) => x.textContent.includes("Markdown")).click()`);

  await put(a, "More of the agent's.");
  await a.cdp("Network.enable");
  await a.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await typeOn(a, " Typed offline.");
  await sleep(1500);
  await a.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check(await until(async () => (await doc(r.id)).text.includes("Typed offline."), 15000), "what's typed while the server isn't there goes once it is", (await doc(r.id)).text);
  await put(a, "Typed offline.");
  await a.type(" Gone.");
  await a.js(`(location.hash = "#/artifacts")`);
  check(await saved(r.id, /Typed offline\. Gone\./), "and what's typed just before leaving");

  /* ---------- its versions ---------- */

  const COSTS = "Costs so far.\n\n| What | Cost |\n| --- | --- |\n| Hosting | 10 |\n";
  id = await make(COSTS, "Costs");
  const n = await doc(id);
  await req("POST", `/api/notes/${id}/write`, { cookie: ben, body: { text: COSTS.replace("| 10 |", "| 30 |"), base: n.base } });
  await req("POST", `/api/notes/${id}/write`, { cookie, body: { text: COSTS.replace("| 10 |", "| 25 |").replace("so far", "to date"), base: n.base } });
  await a.go(`#/notes/${id}`);
  await until(() => a.js(`!!document.querySelector("[data-nb-left]")`));
  await a.click("[data-nb-left]");
  const ver = await until(() => a.js(`(() => { const v = document.querySelector(".nt-ver-b"); return v && { gone: v.querySelector(".is-gone")?.innerText, rows: [...document.querySelectorAll(".nt-vers li > button")].map((x) => x.innerText.replace(/\\s+/g, " ")) } })()`), 8000);
  check(ver && /25/.test(ver.gone) && ver.rows.length === 4 && ver.rows.filter((x: string) => /Left out/.test(x)).length === 1 && /Latest/.test(ver.rows[0]), "what was left out of a table opens from where the two met, what isn't in the doc marked", JSON.stringify(ver));
  await sleep(700);
  await a.shot("versions");
  if (process.env.AGENTBOOK_SHOT_DIR) {
    const media = (value: "light" | "dark") => a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
    await media("dark");
    await sleep(400);
    await a.shot("versions-dark");
    await media("light");
  }
  await a.js(`document.querySelector(".nt-vers li:last-child > button").click()`);
  await until(() => a.js(`!!document.querySelector(".nt-vers li:last-child .nt-ver .btn--dark")`));
  await a.click(".nt-vers li:last-child .nt-ver .btn--dark");
  check((await saved(id, /so far\.[^]*\| 10 \|/)) && (await shows(a, "so far")) && (await until(() => a.js(`/v1 again/.test(document.querySelector(".nt-vers li")?.innerText)`), 6000)), "Put back makes the first one the doc's again, as a new version", (await doc(id)).text);

  const p = await t.openTab(ben, 390, 800);
  await p.go(`#/notes/${id}`);
  await until(() => p.js(`!!document.querySelector("[data-note-doc] .blk")`));
  await p.js(`[...document.querySelectorAll(".nh-tools button")].find((x) => /Versions/.test(x.title)).click()`);
  await until(() => p.js(`document.querySelectorAll(".nt-vers li").length > 3`));
  await p.js(`document.querySelector(".nt-vers li:nth-child(3) > button").click()`);
  await sleep(700);
  const wide = await p.js("({ page: document.documentElement.scrollWidth, screen: innerWidth })");
  check(wide && wide.page <= wide.screen, "on a phone it isn't wider than the screen", JSON.stringify(wide));
  await p.shot("versions-phone");
  const errors = t.errors.filter((x: Json) => !/Failed to fetch/.test(String(x)));
  check(!errors.length, "no error on the page", errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
