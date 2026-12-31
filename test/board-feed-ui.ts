#!/usr/bin/env node
// What the board gets of the feed, in a real browser: threads and starts alone, each thread with a line of what it last said
// in place of its messages, the same as its whole card would say; what changes on them while the board shows; and the other
// modes with everything still there, from the board and back.
// Run: node test/board-feed-ui.ts   (needs Chrome: CHROME=<path>)

import { lastSaid } from "../plugin/shared/last-said.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("board-feed-ui", 7605, 15);
const { req, cookie } = t;
try {
  const thread = async (n: string, title: string, says: string[], line = "") => {
    await req("POST", "/api/hello", { body: { proc: `box-${n}`, label: `bird${n}`, agent: "Claude", session_id: `sess-${n}`, cwd: t.project } });
    await req("POST", `/api/procs/box-${n}/post`, { body: { title } });
    await req("POST", `/api/procs/box-${n}/status`, { body: { state: "working", turn: "start" } });
    if (line) await req("POST", `/api/procs/box-${n}/shape`, { body: { verdict: "done", line, stage: "idle" } });
    for (const text of says) await req("POST", `/api/procs/box-${n}/messages`, { body: { from: "agent", text } });
    await req("POST", `/api/procs/box-${n}/status`, { body: { state: "idle", turn: "end" } });
  };
  const LONG = `${"A long reply about the importer. ".repeat(300)}`.trim();
  await thread("b", "Faster importer", ["Reading it.", "## The **slow** query is [here](https://example.com/q)\n\nThe second paragraph, which no card on the board shows."]);
  await thread("c", "Release notes", ["Both paragraphs.\n\nOf the release notes."], "Release notes written.");
  await thread("d", "An essay", [LONG]);
  await thread("e", "On a line", ["On src/a.ts, line 3:\n```diff\n+const a = 1;\n```\nThis one is the slow part."]);
  for (const n of [1, 2]) await req("POST", "/api/sessions/sess-b/prs", { cookie, body: { url: `https://github.com/acme/importer/pull/${n}` } });
  await req("POST", "/api/procs/box-b/updates", { body: { text: "Found the slow query" } });
  const page = (await req("POST", "/api/pages", { cookie, body: { title: "Importer numbers" } })).id as string;
  const task = (await req("POST", "/api/tasks", { cookie, body: { text: "Order toner" } })).id as string;
  const group = (await req("POST", "/api/groups", { cookie, body: { name: "Billing", brief: "Invoices." } })) as Json;
  const gid = group.id || group.group?.id;
  await req("POST", `/api/groups/${gid}/threads`, { cookie, body: { post: "sess-b" } });

  // ---------- what's sent ----------
  const feed = (more = "") => req("GET", `/api/q/feed?feed=1&n=100${more}`, { cookie });
  const whole = await feed();
  const board = await feed("&cards=board");
  const kinds = (q: Json) => [...new Set((q.list as string[]).map((k) => k.split(":")[0]))].sort().join();
  check(kinds(whole) === "page,task,thread" && kinds(board) === "thread", "the board's feed has the threads alone", `${kinds(whole)} / ${kinds(board)}`);
  const threads = (whole.list as string[]).filter((k) => k.startsWith("thread:"));
  check(same(board.list, threads) && same(board.counts, whole.counts) && same(board.menus, whole.menus), "in the same order, and counts everything as the feed does", JSON.stringify([board.list, threads, board.counts, whole.counts]));
  const b = board.records as Record<string, Json>;
  const w = whole.records as Record<string, Json>;
  check(threads.every((k) => b[k].said === lastSaid(w[k]).slice(0, 400)), "each with what it last said, as its whole card has it", JSON.stringify(threads.map((k) => [b[k].said, lastSaid(w[k])])));
  check(b["thread:sess-b"].said === "The slow query is here" && b["thread:sess-c"].said === "Release notes written." && b["thread:sess-d"].said.length === 400 && b["thread:sess-e"].said === "src/a.ts, line 3: This one is the slow part.", "a reply's first paragraph, or its verdict's line, and no more than a card has room for", JSON.stringify(Object.values(b).map((r) => r.said)));
  check(threads.every((k) => !["last_messages", "updates", "last_files", "last_pictures", "attachments", "life", "prompt"].some((f) => f in b[k])), "without its messages, results, files and steps");
  check(Object.keys(w["thread:sess-b"].prs).length === 2 && same(Object.keys(b["thread:sess-b"].prs), Object.keys(w["thread:sess-b"].prs).slice(0, 1)), "and the one pull request the card shows", JSON.stringify(b["thread:sess-b"].prs));
  check(JSON.stringify(board.records).length < JSON.stringify(whole.records).length / 2, "less than half of the feed", `${JSON.stringify(board.records).length} of ${JSON.stringify(whole.records).length}`);

  // ---------- on the page ----------
  const tab = await t.openTab();
  const asks = () => tab.js(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/q/feed')).map((e) => (e.name.includes('cards=board') ? 'board' : 'feed')).join()`).then(String);
  const cards = () => tab.js(`[...document.querySelectorAll('.fcard[data-thread]')].map((c) => c.querySelector('.bcard-t').textContent + ': ' + (c.querySelector('.fcard-say')?.textContent || '')).sort().join('|')`).then(String);
  const main = () => tab.js(`(document.querySelector('main') || document.body).innerText`).then(String);
  await tab.go("#/");
  await tab.js(`localStorage.setItem('agentbook.feedView', 'board')`);
  await tab.js("location.reload()");
  await sleep(500);
  const want = [`An essay: ${LONG.slice(0, 400)}`, "Faster importer: The slow query is here", "On a line: src/a.ts, line 3: This one is the slow part.", "Release notes: Release notes written."];
  const drawn = (list: string[]) => until(async () => { const has = await cards(); return list.every((x) => `|${has}|`.includes(`|${x}|`)); });
  check(await drawn(want), "every thread is on the board with its line", await cards());
  check((await asks()) === "board", "from the board's feed, asked for once", await asks());
  check(await tab.js(`/#1/.test(document.querySelector('.fcard[data-thread="sess-b"] .fcard-pr').textContent)`), "with its pull request");
  await tab.shot("board");

  // What changes while it shows.
  await req("POST", "/api/procs/box-b/messages", { body: { from: "agent", text: "The query is fast now." } });
  check(await drawn(["Faster importer: The query is fast now."]), "a new reply takes the old one's place", await cards());
  await req("POST", `/api/pages/${page}/widgets`, { cookie, body: { type: "note", title: "Numbers", data: { text: "12" } } });
  await req("POST", "/api/pages", { cookie, body: { title: "Another page" } });
  await thread("f", "Come in late", ["Here I am."]);
  await until(async () => /1 new/.test(await main()) || /Come in late/.test(await cards()));
  check(!/[2-9] new/.test(await main()), "a page made meanwhile isn't said to be new there", (await main()).slice(0, 300));

  // The other modes, from the board and back.
  const pick = async (name: string) => {
    await tab.js(`document.querySelector('.list-head .mp-now').click()`);
    return until(() => tab.js(`(() => { const r = document.querySelector('.list-head .mp-list [data-mode="${name}"]'); r?.click(); return !!r; })()`), 5000);
  };
  check(await pick("cards"), "Cards is a click away");
  check(await until(async () => { const x = await main(); return /Importer numbers/.test(x) && /The second paragraph, which no card/.test(x) && /Order toner/.test(x); }), "Cards has the pages, the tasks and whole replies", (await main()).slice(0, 600));
  await tab.shot("cards");
  // On a page that has only shown Cards: each frame, how many threads show, as cards of either kind.
  await tab.js("location.reload()");
  await sleep(500);
  check(await until(async () => /The second paragraph, which no card/.test(await main())), "loaded again, Cards is still the mode", (await main()).slice(0, 300));
  await tab.js(`(() => { window.__least = 99; const see = () => { window.__least = Math.min(window.__least, document.querySelectorAll('.fcard[data-thread], .post').length); if (!window.__stop) requestAnimationFrame(see); }; see(); return 1; })()`);
  await pick("board");
  check(await drawn(["Faster importer: The query is fast now.", "Release notes: Release notes written."]), "and the board has its cards again", await cards());
  await sleep(500);
  const least = Number(await tab.js("(window.__stop = 1, window.__least)"));
  check(least >= 5, "at once, from what Cards showed", String(least));

  // A group's board, whose bar counts its threads.
  await tab.go(`#/groups/${gid}`);
  check(await until(async () => (await cards()) === "Faster importer: The query is fast now."), "a group's page has its board", await cards());
  check(/1 thread\b/.test(await main()), "and says how many threads", (await main()).slice(0, 400));
  await tab.shot("group");

  // With no threads left, the board's columns stay while the feed has something else.
  for (const n of ["a", "b", "c", "d", "e", "f"]) await req("POST", `/api/sessions/sess-${n}/flag`, { cookie, body: { archived: true } });
  await req("POST", `/api/tasks/${task}`, { cookie, body: { done: true } });
  await tab.go("#/");
  check(await until(async () => (await tab.js(`document.querySelectorAll('.fboard .board-col').length`)) === 5 && (await cards()) === ""), "with no threads and a page on the feed, the board is empty columns", (await main()).slice(0, 300));
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
await t.end();

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
