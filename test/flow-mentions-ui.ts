#!/usr/bin/env node
// Exercise the real picker, machine dispatch and run records on a disposable
// agentbook. A flow is a destination, never an additional message to an agent.
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { check, start, until } from "./harness-chrome.ts";
import { reviewCheckout } from "./harness-pipelines.ts";

const app = await start("flow-mentions", 7890, 20, (home) => {
  reviewCheckout(path.join(home, "dev", "app"));
  fs.mkdirSync(path.join(home, "dev", "other"));
  return { AGENTBOOK_MACHINE: "desk", AGENTBOOK_PIPELINES_TICK_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300" };
});
const { req, cookie, project, hello } = app;
const get = (p: string, as = cookie) => req("GET", p, { cookie: as });
const post = (p: string, body: object, as = cookie) => req("POST", p, { body, cookie: as });
let tab = await app.openTab();
const text = (css: string) => tab.js(`document.querySelector(${JSON.stringify(css)})?.innerText`);
const has = (css: string) => tab.js(`!!document.querySelector(${JSON.stringify(css)})`);
const names = () => tab.js(`[...document.querySelectorAll(".mention-pop .mp-name")].map((x) => x.textContent)`) as Promise<string[]>;
const click = async (css: string) => assert.ok(await tab.click(css), css + " · " + await text("main"));
const active = () => tab.js("document.activeElement?.value");
const select = async (box: string, query: string, name: string, mouse = false) => {
  await click(box);
  await tab.type("@" + query);
  assert.ok(await until(async () => (await names()).includes(name), 5000), "Missing " + name + " · " + await text(".mention-pop"));
  assert.match(await text(".mention-pop"), /Flows/);
  if (mouse) {
    await tab.js(`document.querySelectorAll(".mp-row").forEach(b => b.toggleAttribute("data-match", b.querySelector(".mp-name")?.textContent === ${JSON.stringify(name)}))`);
    await click(".mention-pop [data-match]");
  } else {
    assert.equal((await names())[0], name);
    await tab.key("Enter");
  }
  assert.ok(await until(() => has(".flow-to-name")));
  assert.equal(await text(".flow-to-name b"), "@" + name);
  assert.equal(await text(".flow-go"), "Run");
};
const base = "/api/routines/";
const make = async (name: string, extra = {}) => {
  const row = await post("/api/routines", {
    name, flows: true, target: "desk", root: project, kind: "code", schedule: "manual", feed: false,
    code: 'export default async ctx => ({summary: "Input " + ctx.input})', reach: { tools: [], commands: [] }, ...extra,
  });
  assert.equal(row.status, 200, row.error);
  return row.id;
};
const runs = async (rid: string) => (await get(base + rid)).runs;
const ran = async (rid: string, input: string, n = 1) => {
  assert.ok(await until(async () => (await runs(rid))[0]?.summary === "Input " + input, 8000), JSON.stringify(await runs(rid)).slice(0, 400));
  assert.equal((await runs(rid)).length, n);
};
const feed = "[data-launch] ab-box";
const reply = ".cmt-form[data-comment] ab-box";
try {
  const ws = await post("/api/workspaces", { name: "Library", folder: { machine: "desk", path: project } });
  assert.equal(ws.status, 200, ws.error);
  assert.ok(await until(async () => (await get("/api/pipelines?flows")).workspaces?.find((w) => w.id === ws.id)?.checkouts[0]?.flows));
  const host = (await hello({ proc: "box-host", session_id: "sess-host", label: "swallow", cwd: project, root: project })).post;
  await req("POST", "/api/procs/box-host/post", { body: { title: "Quarterly update" } });
  await req("POST", "/api/procs/box-host/messages", { body: { from: "agent", text: "Delivery costs fell by 12%." } });
  await req("POST", "/api/procs/box-host/status", { body: { state: "idle", turn: "end" } });
  const page = (await post("/api/pages", { title: "Reading list" })).id;
  const report = await make("Weekly report");
  const source = (await get("/api/pipelines?flows")).workspaces.find((w) => w.id === ws.id).checkouts[0];
  const summarize = await post("/api/routines", { name: "Summarize thread", flows: true, kind: "agent",
    agent: source.agents[0].page, target: "desk", root: project, schedule: "manual", prompt: "Read and summarize.", feed: false });
  assert.equal(summarize.status, 200, summarize.error);
  const refused = await make("Validate brief", { code: 'export default ctx => {if (ctx.input === "bad") throw Error("Missing title"); return {summary: "Input " + ctx.input}}' });
  const checkLinks = await make("Check links", { links: [{ kind: "page", id: page }] });
  const old = await make("Old review");
  await post(base + old + "/remove", {});
  await make("Elsewhere", { root: path.join(app.HOME, "dev", "other") });
  const draft = { name: "Review budget", start: "read", steps: [
    { id: "read", name: "Read", harness: "code", script: { code: 'export default ctx => ({summary: ctx.input, output: ctx.input})', reach: { tools: [], commands: [] } }, to: [{ stage: "ok" }] },
    { id: "ok", name: "Review", harness: "approval", approval: true, prompt: "Release the budget?", to: [{ stage: "end" }] },
  ] };
  const saved = await post("/api/pipelines", { workspace: ws.id, draft, flows: true });
  assert.equal(saved.status, 200, saved.error);
  const inThread = "/api/flow-mentions?thread=" + host;
  const list = (await get(inThread)).flows;
  assert.ok(list.some((x) => x.name === draft.name), JSON.stringify(list));
  assert.ok(!list.some((x) => ["Old review", "Elsewhere"].includes(x.name)));
  const other = (await req("POST", "/api/auth/test-person", { body: { username: "bob" } })).cookie;
  assert.deepEqual((await get(inThread, other)).flows, []);
  const item = list.find((x) => x.id === "rt:" + report);
  assert.ok(item);
  assert.equal((await post(inThread, { id: item.id, key: item.key, input: "Denied", request: crypto.randomUUID() }, other)).status, 403);
  check(true, "A thread offers current checkouts and hides archived and other owners’ flows");
  await tab.go("#/");
  assert.ok(await until(() => has(feed)));
  await click(feed);
  await tab.type("@");
  assert.ok(await until(async () => (await names()).includes("Weekly report")), await text(".mention-pop"));
  assert.ok(!(await names()).includes("Elsewhere"), await text(".mention-pop"));
  await tab.shot("flow-mention-list");
  await tab.type("week");
  assert.ok(await until(() => has(".mention-pop .mp-name")));
  await tab.key("Tab");
  assert.ok(await until(() => has(".flow-to-name")));
  assert.equal((await runs(report)).length, 0);
  assert.equal(await has("[data-launch] .compose-bar"), false);
  await tab.type("@");
  assert.ok(await until(() => has(".mention-pop .mp-name")));
  assert.doesNotMatch(await text(".mention-pop"), /Weekly report|Flows/);
  await tab.key("Escape");
  await tab.key("Backspace");
  assert.ok(await has(".flow-to-name"));
  await tab.type("January changes");
  await tab.shot("flow-mention-post");
  await click(".flow-to-name");
  assert.equal(await tab.js(`document.querySelector("${feed}").value`), "January changes");
  assert.ok(await has("[data-launch] .compose-bar"));
  await click(feed);
  await tab.js("document.execCommand('selectAll'); document.execCommand('delete')");
  await select(feed, "weekly", "Weekly report");
  await tab.type("January changes");
  await tab.key("Enter");
  await ran(report, "January changes");
  assert.ok(!(await has(".flow-go")));
  assert.equal(await tab.js(`document.querySelector("${feed}").value`), "");
  await click(".toast-act");
  assert.ok(await until(async () => (await tab.js("location.hash")).endsWith("?run=" + (await runs(report))[0].id) && (await text("body")).includes("January changes")));
  check(true, "A picker choice changes the destination, removal keeps the words and Enter starts one linked run");
  await tab.go("#/threads/" + host);
  assert.ok(await until(() => has(reply)), await text("main"));
  const quotation = await make("Check quotation");
  const mark = async () => {
    assert.ok(await until(() => tab.js(`(() => {
      const p = [...document.querySelectorAll("[data-msg] .cmt-bub p")].find((p) => p.textContent.includes("Delivery costs"));
      if (!p) return false;
      getSelection().selectAllChildren(p);
      return true;
    })()`)), await text("main"));
    assert.ok(await until(() => has("[data-comment-words]")));
    await click("[data-comment-words]");
    assert.ok(await until(() => has(".word-pop ab-box")));
  };
  // Hold the first receipt to check Clear while a quoted comment runs.
  await tab.js(`(() => {
    const send = window.fetch;
    const held = new Promise((resume) => { window.resumeQuote = resume; });
    window.fetch = async function (url, opts) {
      if (String(url).startsWith("/api/flow-mentions?") && opts?.body) {
        window.quoteAuthor = JSON.parse(opts.body).own;
        await held;
      }
      return send.call(this, url, opts);
    };
  })()`);
  await mark();
  await select(".word-pop ab-box", "check quot", "Check quotation", true);
  await tab.type("Verify the percentage");
  await click(".word-pop .cmt-x");
  assert.ok((await text("[data-word-chip]")).includes("@Check quotation"));
  await click("[data-word-chip]");
  assert.ok(await until(() => has(".word-pop .flow-go")));
  await tab.shot("flow-mention-quote");
  await click(".word-pop .flow-go");
  assert.ok(await until(() => has("[data-comments-clear]:disabled")));
  assert.equal(await tab.js("window.quoteAuthor"), "Verify the percentage");
  await tab.js("document.querySelector('[data-comments-clear]').click(); window.resumeQuote()");
  assert.ok(await until(async () => (await runs(quotation))[0]?.ok));
  const firstQuote = (await runs(quotation))[0].summary;
  assert.match(firstQuote, /Delivery costs fell by 12%/);
  assert.match(firstQuote, /Verify the percentage/);
  assert.ok(await until(async () => !(await has("[data-word-chip], .word-pop"))));
  await mark();
  await tab.type("Check again");
  await tab.key("Enter");
  assert.ok(await until(() => has("[data-word-chip]")));
  await select(reply, "check quot", "Check quotation");
  await tab.type("Compare last month");
  await click(".flow-go");
  assert.ok(await until(async () => (await runs(quotation)).filter((x) => x.ok).length === 2));
  assert.equal(await tab.js("window.quoteAuthor"), "Check again\n\nCompare last month");
  assert.match((await runs(quotation))[0].summary, /Delivery costs[\s\S]+Check again[\s\S]+Compare last month/);
  assert.ok(await until(async () => !(await has("[data-word-chip], .flow-go"))));
  assert.doesNotMatch(JSON.stringify((await get("/api/sessions/" + host)).messages), /Verify the percentage|Check again|Compare last month/);
  check(true, "A quoted comment keeps the selected flow across close, and staged comments can go with a reply");
  await click(reply);
  await tab.type("Ask @weekly");
  assert.ok(await until(async () => (await names()).includes("Weekly report")));
  assert.equal(await has(".flow-go"), false);
  await tab.key("Tab");
  assert.ok(await until(() => has(".flow-go")));
  assert.equal((await active()).trim(), "Ask");
  await tab.key("Escape");
  assert.equal(await has(".flow-go"), false);
  assert.equal((await runs(report)).length, 1);
  await tab.js("document.execCommand('selectAll'); document.execCommand('delete')");
  await select(reply, "summarize", "Summarize thread");
  assert.equal(await tab.js(`document.querySelector("${reply} .mchip--thread")?.dataset.ref`), "thread:" + host);
  await tab.js("document.execCommand('selectAll'); document.execCommand('delete')");
  await tab.key("Backspace");
  assert.equal(await has(".flow-go"), false);
  assert.equal((await runs(summarize.id)).length, 0);
  check(true, "An inline @ choice keeps the words and an agent can take a removable thread reference");
  await select(reply, "validate", "Validate brief");
  await tab.type("bad");
  await click(".flow-go");
  assert.ok(await until(() => tab.js(`!!document.querySelector(".flow-go:enabled") && document.body.innerText.includes("Missing title")`)), await text("body"));
  assert.equal(await tab.js(`document.querySelector("${reply}").value`), "bad");
  assert.equal((await runs(refused)).length, 1);
  await click(reply);
  await tab.js("document.execCommand('selectAll')");
  await tab.type("revised");
  await click(".flow-go");
  await ran(refused, "revised", 2);
  assert.ok(await until(async () => !(await has(".flow-to-name"))));
  check(true, "A machine refusal keeps the input and an edited draft can run");
  await select(reply, "review bud", draft.name, true);
  await tab.type("Q1 purchases");
  await tab.shot("flow-mention-reply");
  await click(".flow-go");
  const last = await until(async () => (await get("/api/pipelines")).pipelines.find((p) => p.id === saved.pipeline.id)?.last, 9000);
  assert.ok(last, JSON.stringify(await text("body")).slice(-600));
  assert.ok(await until(async () => (await get("/api/sessions/" + last.thread)).pipeline?.status === "waiting"));
  const run = await get("/api/workspaces/" + ws.id + "/pipelines?" + new URLSearchParams({ machine: last.machine, folder: last.folder, view: "run", id: last.id }));
  assert.equal(run.run.input, "Q1 purchases");
  assert.equal(run.run.visits[0].output, "Q1 purchases");
  assert.doesNotMatch(JSON.stringify((await get("/api/sessions/" + host)).messages), /Q1 purchases/);
  check(true, "A saved pipeline takes the comment once and leaves the original agent conversation alone");
  await tab.go("#/pages/" + page);
  assert.ok(await until(() => tab.js(`(() => {const b = [...document.querySelectorAll("button,a")].find(x=>/^Comments/.test(x.textContent.trim()) && x.checkVisibility()); b?.click(); return !!b;})()`)));
  await select(".talk-foot ab-box", "check links", "Check links");
  await tab.type("Broken URLs");
  await click(".flow-go");
  await ran(checkLinks, "Broken URLs");
  assert.equal((await get("/api/pages/" + page)).comments?.length || 0, 0);
  check(true, "A linked page flow takes text without publishing a second comment");

  const note = await post("/api/notes", { title: "Targets", text: "Increase the December target" });
  assert.equal(note.status, 200, note.error);
  const checkTarget = await make("Check target", { links: [{ kind: "note", id: note.id }] });
  assert.deepEqual((await get("/api/flow-mentions?note=" + note.id)).flows.map((x) => x.name), ["Check target"]);
  assert.deepEqual((await get("/api/flow-mentions?note=" + note.id, other)).flows, []);
  await tab.go("#/notes/" + note.id);
  assert.ok(await until(() => tab.js(`(() => {
    const editor = [...document.querySelectorAll("[contenteditable]")].find((x) => x.isContentEditable && x.textContent.includes("December target"));
    if (!editor) return false;
    editor.focus();
    const words = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let n; (n = words.nextNode()); ) {
      if (!n.data.includes("December target")) continue;
      getSelection().setBaseAndExtent(n, 0, n, n.length);
      return true;
    }
    return false;
  })()`)));
  assert.ok(await until(() => tab.js(`(() => {
    const comment = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Comment" && b.checkVisibility());
    comment?.click();
    return !!comment;
  })()`)));
  assert.ok(await until(() => has("[data-nbox] ab-box")));
  await select("[data-nbox] ab-box", "check tar", "Check target", true);
  await tab.type("Check forecast");
  await click(".flow-go");
  const checked = await until(async () => (await runs(checkTarget))[0]?.summary, 8000);
  assert.match(checked, /Check forecast[\s\S]*December target/);
  assert.equal((await get("/api/notes/" + note.id)).comments?.length || 0, 0);
  check(true, "A doc comment offers linked flows and passes the selected words once");

  const numbers = await make("Check numbers");
  const story = await req("POST", "/api/procs/box-host/fposts", { body: { id: "costs", title: "New figures", text: "Sales increased.", state: "done" } });
  assert.ok(story.post, story.error);
  await tab.go("#/");
  const card = `form[data-fpost="${story.post}"]`;
  assert.ok(await until(() => has(card + " ab-box")), await text("main"));
  await select(card + " ab-box", "check num", "Check numbers", true);
  await tab.type("Reconcile totals");
  await click(card + " .flow-go");
  await ran(numbers, "Reconcile totals");
  assert.ok(await until(async () => !(await has(card + " .flow-go"))));
  assert.doesNotMatch(JSON.stringify((await get("/api/sessions/" + host)).messages), /Reconcile totals/);
  check(true, "A flow selected under a feed post runs once without sending the post’s agent a message");

  const transcript = path.join(app.HOME, "numbers.jsonl");
  const file = path.join(project, "costs.ts");
  const content = "export const tax = 13;\n";
  const at = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
  fs.writeFileSync(transcript, [
    { type: "user", timestamp: at(35), message: { content: "Set tax" } },
    { type: "assistant", timestamp: at(30), message: { content: [{ type: "tool_use", id: "w1", name: "Write", input: { file_path: file, content } }] } },
    { type: "user", timestamp: at(29), message: { content: [{ type: "tool_result", tool_use_id: "w1", content: "ok" }] }, toolUseResult: { type: "create", filePath: file, content, structuredPatch: [], originalFile: null } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  const changed = (await hello({ proc: "box-tax", session_id: "sess-tax", label: "swift", cwd: project, root: project, transcript })).post;
  await req("POST", "/api/procs/box-tax/post", { body: { title: "Tax calculation" } });
  await req("POST", "/api/procs/box-tax/messages", { body: { from: "agent", text: "Added the tax rate." } });
  await tab.go("#/threads/" + changed);
  assert.ok(await until(() => has('[data-sec="changes"], [data-chg-file="costs.ts"]')), await text("main"));
  await tab.js(`document.querySelector('[data-sec="changes"][aria-expanded="false"]')?.click()`);
  assert.ok(await until(() => has('[data-chg-file="costs.ts"]')), await text("main"));
  await click('[data-chg-file="costs.ts"]');
  assert.ok(await until(() => has(".chg-body .dv-add .code")), await text("main"));
  await click(".chg-body .dv-add .code");
  await select("[data-dvc] ab-box", "check num", "Check numbers");
  await tab.type("Verify the rate");
  await click("[data-dvc] .flow-go");
  const diff = await until(async () => (await runs(numbers)).find((x) => x.summary?.includes("Verify the rate"))?.summary);
  assert.match(diff, /costs\.ts[\s\S]*line 1[\s\S]*tax = 13[\s\S]*Verify the rate/);
  assert.ok(await until(async () => !(await has("[data-dvc]"))));
  assert.equal((await runs(numbers)).length, 2);
  assert.doesNotMatch(JSON.stringify((await get("/api/sessions/" + changed)).messages), /Verify the rate/);
  check(true, "A diff comment sends the path, line number, code and question only to the flow");

  const talk = await post("/api/talks", { text: "Operating costs", workspace: ws.id });
  assert.equal(talk.status, 200, talk.error);
  assert.ok(!(await get("/api/flow-mentions?thread=" + talk.id)).flows.some((x) => x.name === "Elsewhere"));
  await tab.go("#/threads/" + talk.id);
  assert.ok(await until(() => has("[data-talk] ab-box")));
  await select("[data-talk] ab-box", "validate", "Validate brief");
  await tab.type("Annual budget");
  await click(".flow-go");
  await ran(refused, "Annual budget", 3);
  assert.deepEqual((await get("/api/q/thread/" + talk.id + "?n=50")).messages, []);
  check(true, "A person’s own thread uses the selected workspace without posting a reply");

  // A whole message can be inserted in one keystroke. Its first @ is
  // ordinary text unless a menu row was picked, even on a slow network.
  await tab.js(`(() => {
    const send = window.fetch;
    window.fetch = async function (url, opts) {
      if (String(url).startsWith("/api/flow-mentions?") && !opts?.body) {
        await new Promise((resume) => { window.finishSearch = resume; });
      }
      return send.call(this, url, opts);
    };
  })()`);
  const typed = "@gadwall which editor?";
  await click("[data-talk] ab-box");
  await tab.type(typed);
  assert.ok(await until(() => tab.js("!!window.finishSearch")));
  assert.equal(await has(".mention-pop"), false);
  await tab.key("Enter");
  assert.ok(await until(async () => {
    const q = await get("/api/q/thread/" + talk.id + "?n=50");
    return q.messages.length === 1 && q.records[q.messages[0]].text === typed;
  }), await text("main"));
  await tab.js("window.finishSearch()");
  assert.ok(!(await has(".flow-go")));
  check(true, "A slow flow lookup never swallows Enter on an ordinary @ reply");

  tab = await app.openTab(cookie, 390, 844);
  await tab.go("#/");
  assert.ok(await until(() => has("[data-compose-open], .compose-fab")));
  await click("[data-compose-open], .compose-fab");
  assert.ok(await until(() => has(".compose--sheet ab-box")));
  await select(".compose--sheet ab-box", "validate", "Validate brief", true);
  await tab.type("Budget summary");
  assert.ok(await tab.js("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.compose--sheet .flow-go').checkVisibility()"));
  assert.ok(await tab.js(`document.querySelector(".compose-sheet-close").getBoundingClientRect().x > innerWidth / 2 &&
    parseFloat(getComputedStyle(document.querySelector(".compose--sheet ab-box")).paddingLeft) >= 8`));
  await tab.shot("flow-mention-phone-post");
  await tab.js(`document.querySelector(".compose--sheet .flow-go").click(); document.querySelector(".compose--sheet .flow-go")?.click()`);
  await ran(refused, "Budget summary", 4);
  assert.ok(await until(async () => !(await has(".compose--sheet"))));
  check(true, "The phone post sheet closes on success and a double tap dispatches once");
  await tab.go("#/threads/" + host);
  assert.ok(await until(() => has(reply)));
  await select(reply, "week", "Weekly report", true);
  await tab.type("February changes");
  assert.ok(await tab.js("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.flow-go').getBoundingClientRect().right <= innerWidth"));
  await tab.shot("flow-mention-phone");
  await click(".flow-go");
  await ran(report, "February changes", 2);
  await select(reply, "week", "Weekly report", true);
  await tab.type("Keep this draft");
  await post(base + report + "/remove", {});
  await click(".flow-go");
  assert.ok(await until(async () => /unavailable or changed/.test(String(await text("body")))));
  assert.equal(await tab.js(`document.querySelector("${reply}").value`), "Keep this draft");
  assert.ok(await has(".flow-to-name"));
  await click(".flow-to-name");
  assert.ok(await has("form[data-comment] .reply-send, form[data-comment] .q-split"));
  check(true, "A phone can run a flow and a stale selection keeps the draft and never falls back to Send");
  assert.deepEqual(app.errors, []);
} catch (e) {
  await tab.shot("flow-mention-failure");
  check(false, "Flows in the @ menu", e.stack + "\n" + JSON.stringify(app.errors).slice(0, 600));
} finally {
  await app.end();
}
