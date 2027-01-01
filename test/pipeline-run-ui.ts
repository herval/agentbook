#!/usr/bin/env node
// A pipeline's run, steered from its own thread and its card: Stop and Go on, an approval with a note or without, the work
// sent back, a step that failed or hasn't started given to another agent, what a step asks, and Claude Code's warning about
// Full access.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { PipelineRow } from "../plugin/shared/pipelines.ts";
import { atWork, importAll, reviewCheckout } from "./harness-pipelines.ts";

let fake: string, log: string;
const app = await start("pipeline-run-ui", 6860, 20, (home) => {
  fs.mkdirSync((fake = path.join(home, "fake-claude")));
  const sock = path.join(home, "codex.sock");
  log = path.join(home, "codex.log");
  const project = path.join(home, "dev", "app");
  // Each step's turn goes on until the test reports for that step.
  const git = reviewCheckout(project);
  const factory = path.join(project, ".agents/pipelines/review-change/factory.yaml");
  fs.writeFileSync(factory, fs.readFileSync(factory, "utf8").replaceAll("prompt: >\n", "prompt: >\n        Go slow.\n"));
  git("commit", "-qam", "Slower");
  spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, log, project], { stdio: "ignore" });
  return {
    AGENTBOOK_MACHINE: "work", AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock,
    AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
    FAKE_CODEX_CLI_LOG: path.join(home, "cli.log"), AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_PIPELINES_TICK_MS: "300",
    AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"),
  };
});
const { project, req, hello, cookie, openTab, errors, end } = app;
try {
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const list = () => req("GET", "/api/pipelines", { cookie });
  const source = await until(async () => (await list()).workspaces?.[0]?.checkouts.find((s) => s.online && s.agents.length > 1));
  assert.ok(source, "Machine registered, with Codex and Claude");
  const where = `machine=${source.machine}&folder=${source.folder}`;
  await importAll((p, body) => req(body ? "POST" : "GET", p, { cookie, body }), ws.id);
  const [pipeline]: PipelineRow[] = (await list()).pipelines;
  // Without who does each step, which the page says: what it starts isn't one of these sent twice in 10 seconds, which their
  // machine refuses.
  const { picks: _, ...by } = atWork(pipeline, source);
  const asRun = (id: string, input: string) => req("POST", endpoint, { cookie, body: { machine: source.machine, folder: source.folder, id, action: "run", version: 0, ...by, input } });
  const id = randomUUID();
  const begin = await asRun(id, "Is the focus kept?");
  assert.equal(begin.status, 200, JSON.stringify(begin));

  const mine = String(await until(async () => (await req("GET", `${endpoint}?view=run&${where}&id=${id}`, { cookie })).run?.thread));
  const run = async () => (await req("GET", `/api/sessions/${encodeURIComponent(mine)}`, { cookie })).pipeline;
  const visits = async () => (await run()).visits.map((v) => v.stage).join();
  const procOf = (post: string) => encodeURIComponent("codex:" + post.split("~").at(-1));
  // What the step at work says as it's done, once its thread is on it, and then that turn ends.
  const report = async (result: string, extra: object = {}) => {
    const at = await until(async () => {
      const { status, stage, version, visits } = await run();
      const thread = `/api/sessions/${encodeURIComponent(visits.at(-1).post || "")}`;
      return status === "running" && visits.at(-1).post && (await req("GET", thread, { cookie })).busy && { thread, stage, version, post: visits.at(-1).post };
    });
    assert.ok(at, `No thread at work · ${JSON.stringify((await run()).visits.at(-1))}`);
    const said = await req("POST", `/api/procs/${procOf(at.post)}/pipeline-step`, { body: { run: id, stage: at.stage, version: at.version, result, status: "done", ...extra } });
    assert.equal(said.status, 200, JSON.stringify(said));
    await req("POST", `${at.thread}/stop`, { cookie, body: {} });
    assert.ok(await until(async () => !(await req("GET", at.thread, { cookie })).busy), "The turn never ended");
  };
  const tab = await openTab();
  const text = (sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`) as Promise<string | null>;
  const all = (sel: string) => tab.js(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((n) => n.innerText.replace(/\\s+/g, " ").trim())`) as Promise<string[]>;
  const press = (sel: string, says: string) => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((n) => n.innerText.trim() === ${JSON.stringify(says)} && !n.disabled); b?.click(); return !!b; })()`);
  const pressed = async (sel: string, says: string) => assert.ok(await until(() => press(sel, says), 8000), `${says} · ${JSON.stringify(await all(sel))}`);
  const is = (f: () => Promise<unknown>, want: unknown) => until(async () => JSON.stringify(await f()) === JSON.stringify(want), 8000);
  const page = `#/threads/${encodeURIComponent(mine)}?page=1`;
  const stepAt = (stage: string) => `${page}&tab=${encodeURIComponent("step:" + stage)}`;

  // A step still to come: what it's told, and what it runs on, which its person changes for this run.
  await until(async () => (await run()).visits[0].post);
  await tab.go(stepAt("report"));
  check(await until(async () => /^Instructions .*Go slow\. Return a short review/.test(String(await text(".pw-how[open]")))), "a step that hasn't started shows its instructions", String(await text(".pw-how")));
  const chip = ".pw-chip .opt";
  check((await text(chip)) === "Codex GPT-6.1-Sol", "and what it runs on", String(await text(chip)));
  // Picks in the chip's panel: a list's row, or a switch.
  const settings = () => tab.js(`[...document.querySelectorAll(".run-menu .run-row")].map((r) => r.querySelector(".run-lbl").innerText + ": " + (r.querySelector(".seg .is-on") || r.querySelector(".run-val"))?.innerText.trim())`) as Promise<string[]>;
  const pick = async (key: string, says: string) => {
    if (!(await tab.js(`!!document.querySelector('.run-menu')`))) assert.ok(await tab.click(chip), "The chip");
    if (await tab.js(`!!document.querySelector('.run-menu .run-row[data-set="${key}"]')`)) {
      await tab.click(`.run-menu .run-row[data-set="${key}"]`);
      await pressed(".pk-menu.run-list .fb-row", says);
    } else await pressed(`.run-menu .seg[data-set="${key}"] button`, says);
  };
  assert.ok(await tab.click(chip), "The chip");
  check(await is(settings, ["Agent: Codex", "Model: GPT-6.1-Sol", "Effort: Med", "Access: Plan"]), "its chip sets the agent, model, effort and access", JSON.stringify(await settings()));
  await tab.shot("run-chip");
  await pick("agent", "Claude");
  check(await until(async () => (await run()).stages[2].agent.endsWith("claude"), 8000), "a pick goes to the run at once");
  await pick("model", "Opus");
  await pick("effort", "Max");
  await pick("mode", "Auto");
  check(await is(async () => { const { model, effort, mode } = (await run()).stages[2]; return [model, effort, mode]; }, ["opus", "max", "auto"]), "and so does each after that", JSON.stringify((await run()).stages[2]));
  await tab.key("Escape");
  check(await is(() => text(chip), "Claude Opus"), "the chip says so", String(await text(chip)));
  check((await tab.js(`[...document.querySelectorAll(".pw-band .pw-name")].at(-1).parentElement.innerText.replace(/\\s+/g, " ")`)).includes("Claude"), "and so does the row");
  await tab.shot("run-step-to-come");

  // A thread that's going can be brought into another one's conversation. A run is nobody to bring in.
  const { records } = await req("GET", "/api/q/side", { cookie });
  const beside = Object.keys(records).find((k) => k.startsWith("thread:") && records[k].title === "Fix the login bug");
  assert.ok(beside && records[`thread:${mine}`], "Both are going");
  await tab.go(`#/threads/${encodeURIComponent(beside.slice("thread:".length))}?page=1`);
  assert.ok(await tab.click(".reply ab-box, .cmt-form ab-box"), "The box of another thread");
  await tab.type("@");
  const guests = () => tab.js(`(() => { let part = ""; const rows = []; for (const x of document.querySelectorAll(".mention-pop .mp-h, .mention-pop .mp-row")) x.matches(".mp-h") ? (part = x.innerText) : rows.push(part + ": " + x.innerText.replace(/\\s+/g, " ")); return rows.filter((x) => /^Bring/.test(x)); })()`) as Promise<string[]>;
  check(await until(async () => (await guests()).length > 0) && !(await guests()).some((x) => x.includes("Is the focus kept?")), "a run isn't offered as a guest", JSON.stringify(await guests()));
  await tab.key("Escape");

  // Stop, and Go on from there.
  await tab.go(page);
  await pressed(".pw-band button", "Stop");
  check(await is(() => text(".pw-note"), "You stopped the run on Inspect the diff."), "Stop says where the run stopped", String(await text(".pw-note")));
  check(!(await all(".pw-band button")).includes("Stop"), "and Go on is where Stop was", JSON.stringify(await all(".pw-band button")));
  await tab.shot("run-stopped");
  await pressed(".pw-band button", "Go on");
  check(await until(async () => (await all(".pw-band button")).includes("Stop") && !(await text(".pw-note")), 8000), "Go on starts the step again");
  check((await visits()) === "inspect,inspect", "as another try of the same step", await visits());
  // The run's box writes to the step at work, whichever that is by the time you're done.
  const box = `form[data-words-box="${mine}"] ab-box, .pw-ask ab-box`;
  const written = () => tab.js(`document.querySelector(${JSON.stringify(box)})?.value ?? null`) as Promise<string | null>;
  assert.ok(await until(() => tab.click(box)), "The run's box");
  await tab.type("Try Firefox");
  await report("Lost focus in Search.", { edge: 1, reason: "Check that" });
  check(await until(async () => String(await text(".pw-live")).startsWith("Verify findings")) && (await written()) === "Try Firefox", "what you're writing is still there as the next step starts", `${await text(".pw-live")} · ${await written()}`);
  const actions = ".pw-convo .flow-result-actions > div button";
  await pressed(actions, "Why?");
  assert.ok(await until(() => text(".pw-convo .flow-paths li")), "Why while Verify is running");
  await report("Verified: the focus is lost after Escape.");

  // An approval: a note is up to its person, and only a button decides.
  check(await is(() => text(".pw-ask .ask-q"), "Review the evidence before the final report."), "an approval asks on the run's thread", String(await text(".pw-ask")));
  check((await written()) === "Try Firefox", "and then in the approval's note", String(await written()));
  // A reply to a finished step stays there, apart from the approval and its note.
  const stepBox = (post: string) => `.pw-replies[data-thread="${post}"] ab-box`;
  const draftAt = (post: string) => tab.js(`document.querySelector(${JSON.stringify(stepBox(post))})?.value`);
  const actionsAbove = (post: string) => tab.js(`document.querySelectorAll(".pw-convo .flow-result-actions").length === 1 &&
    !!document.querySelector('.pw-convo .flow-result-actions + .pw-replies[data-thread="${post}"]')`);
  const verify = (await run()).visits.at(-1).post;
  check(await until(() => actionsAbove(verify)), "the result actions precede the step discussion while approval is pending");
  check(await until(() => text(".pw-convo .flow-paths li"), 3000), "Why stays open as the last step reports");
  await pressed(actions, "Share result");
  assert.ok(await until(() => text(".pw-convo .flow-share pre")), "Share result while awaiting approval");
  assert.ok(await tab.click(stepBox(verify)), "Reply under Verify findings");
  await tab.type("Which browser version?");
  check((await written()) === "Try Firefox" && (await draftAt(verify)) === "Which browser version?", "the step reply and approval note have separate drafts");
  await tab.key("Enter");
  const under = (post: string) => text(`.pw-replies[data-thread="${post}"]`);
  check(await until(async () => (await under(verify))?.includes("Done: Which browser version?"), 8000), "the reply and answer appear under the step", String(await under(verify)));
  check((await run()).status === "waiting" && (await written()) === "Try Firefox", "a comment never decides the approval or clears the note");
  // The next visit can be requested before the agent answers a comment.
  const inspect = (await run()).visits.findLast((v) => v.stage === "inspect").post;
  const inspectThread = () => req("GET", `/api/sessions/${encodeURIComponent(inspect)}`, { cookie });
  assert.ok(await tab.click(stepBox(inspect)), "Reply to Inspect the diff");
  await tab.type("Check Tab too, hold across reconnect");
  await tab.key("Enter");
  assert.ok(await until(async () => (await inspectThread()).busy, 8000), "Agent is answering");
  assert.ok(await until(() => tab.click(`.pw-replies[data-thread="${inspect}"] form.is-queueing ab-box`), 5000));
  await tab.type("Check Shift too");
  await tab.key("Enter");
  assert.ok(await until(async () => (await inspectThread()).messages.some((m) => m.queued && m.text === "Check Shift too"), 5000), "Second question in the queue");
  assert.ok(await tab.click(".pw-ask ab-box"), "The note");
  await tab.type(" too");
  await tab.key("Enter");
  await sleep(500);
  check((await run()).status === "waiting" && /^Try Firefox too\n/.test(String(await tab.js(`document.querySelector(".pw-ask ab-box")?.value`))), "Enter starts a line and decides nothing");
  await pressed(".pw-ask .pw-ways button", "Send back");
  check(await is(() => all(".pk-menu.run-list .fb-row"), ["Verify findings", "Inspect the diff"]), "Send back goes to any step that ran, the latest first", JSON.stringify(await all(".pk-menu.run-list .fb-row")));
  await tab.shot("run-send-back");
  await pressed(".pk-menu.run-list .fb-row", "Inspect the diff");
  check(await until(async () => (await run()).stage === "inspect", 8000), "the run goes back to that step");
  const said = () => tab.js(`[...document.querySelectorAll(".pw-convo .cmt")].at(-1).innerText.replace(/\\s+/g, " ")`) as Promise<string>;
  check(await until(async () => (await said()).includes("You sent back to Inspect the diff Try Firefox too"), 8000), "with the note, which the conversation has", await said());
  check(!!(await text(".pw-convo .flow-share pre")), "Share result stays open when the next visit starts");
  await pressed(actions, "Share result");
  await tab.shot("run-sent-back");
  fs.writeFileSync(log + ".release", "");
  assert.ok(await until(async () => (await inspectThread()).messages.some((m) => !m.queued && m.text.startsWith("Sent back to Inspect")), 8000), "New visit after the reply");
  const earlierReport = `.pw-said:has(> .pw-past[data-thread="${inspect}"]) > .cmt .cmt-bub p`;
  assert.ok(await until(() => tab.js(`(() => {
    const p = document.querySelector('${earlierReport}');
    if (!p) return false;
    p.scrollIntoView({block:"center"});
    getSelection().selectAllChildren(p);
    return true;
  })()`), 5000), "Original report");
  check(await until(() => tab.js('!!document.querySelector("[data-comment-words]")'), 4000), "an earlier report can still be quoted while the agent runs again");
  await tab.js("getSelection().removeAllRanges()");
  await report("Firefox keeps the focus.", { edge: 1, reason: "Check that" });
  await report("Only Chrome loses the focus.");

  // The same approval in the compact feed, where another question could be skipped, and from the feed's card, where
  // Approve needs no more than a press.
  const compact = async (sel: string) => {
    await tab.go("#/?status=needs");
    await tab.js(`localStorage.setItem("agentbook.feedView", "compact")`);
    await tab.go("#/");
    await until(() => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`), 8000);
    await tab.js(`localStorage.removeItem("agentbook.feedView")`);
  };
  await compact(".row-box button");
  check((await all(".row-box button, .row-box a")).join() === "Approve,Send back to Verify findings", "an approval can't be skipped", JSON.stringify(await all(".row-box button, .row-box a")));
  await tab.shot("run-compact-ask");
  await tab.go("#/?status=needs");
  assert.ok(await until(() => tab.js("!!document.querySelector('.pw-card .pw-ask')")), "The run's card");
  const back = await tab.js(`document.querySelector(".pw-card .pw-ways a")?.getAttribute("href")`);
  check((await all(".pw-card .pw-ways > *")).join() === "Approve,Send back" && String(back).startsWith("#/threads/") && !(await text(".pw-card ab-box")), "a card has Approve, and Send back opens the run", JSON.stringify([await all(".pw-card .pw-ways > *"), back]));
  await tab.shot("run-card");
  const completed = `#/threads/${encodeURIComponent((await run()).visits.at(-1).post)}?page=1`;
  assert.ok(await tab.click('.pw-card [data-step="verify"]'));
  assert.ok(await until(() => tab.js(`location.hash === ${JSON.stringify(completed)} && !!document.querySelector('.thread-page:not(.pw-run) .pw-band')`)));
  await tab.go(page);
  assert.ok(await until(() => tab.js(`[...document.querySelectorAll('.pw-said a')].some(a => a.innerText.trim() === "Open" && a.getAttribute("href") === ${JSON.stringify(completed)})`)));
  check(true, "A finished step opens its thread directly from the feed card and from the result");
  await tab.go("#/?status=needs");
  fs.writeFileSync(path.join(fake, "next.txt"), "sess-report");
  await pressed(".pw-card .pw-ways button", "Approve");
  const begun = await until(async () => (fs.existsSync(path.join(fake, "calls.jsonl")) ? fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8") : "").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((c) => c.args.includes("--bg")));
  const flag = (name: string) => begun.args[begun.args.indexOf(name) + 1];
  check(begun && flag("--effort") === "max" && /opus/.test(flag("--model")) && flag("--permission-mode") !== "plan", "the changed step starts on what was picked", JSON.stringify(begun?.args.slice(1)));

  // A step that failed: again, on another agent.
  await hello({ proc: "box-report", label: "heron", session_id: "sess-report", launch: begun.env.AGENTBOOK_LAUNCH_ID });
  await req("POST", "/api/procs/box-report/status", { body: { state: "working", turn: "start" } });
  await until(async () => (await run()).visits.at(-1).post);
  assert.equal((await req("POST", "/api/procs/box-report/pipeline-step", { body: { run: id, stage: "report", version: (await run()).version, result: "Claude is out of usage until 21:00.", status: "failed" } })).status, 200);
  await req("POST", "/api/procs/box-report/status", { body: { state: "idle", turn: "end" } });
  await tab.go(page);
  check(await until(async () => /^Write the report failed Claude is out of usage until 21:00\. Retry Claude Opus Dismiss$/.test(String(await text(".pw-bad"))), 8000), "a failure says what happened, with Retry and the step's chip", String(await text(".pw-bad")));
  await tab.shot("run-failed");
  await compact(".row-box .pw-bad");
  check((await text(".row-box")) === "Write the report failed Claude is out of usage until 21:00. Retry Dismiss", "and so does the compact feed", String(await text(".row-box")));
  await tab.shot("run-compact-failed");
  await pressed(".row-box button", "Dismiss");
  check(await until(async () => !(await text(".row-box"))) && (await run()).status === "failed", "until you dismiss that", String(await text(".row-box")));
  await tab.go(page);
  check(await is(() => text(".pw-bad"), "Write the report failed Claude is out of usage until 21:00. Retry Claude Opus"), "the run's own page still has Retry", String(await text(".pw-bad")));
  await pick("agent", "Codex");
  await tab.key("Escape");
  check(await until(async () => (await run()).stages[2].agent.endsWith("codex"), 8000) && (await run()).status === "failed", "another agent waits for Retry");
  await pressed(".pw-bad button", "Retry");
  // Its agent says why at length, and asks: all of that shows, and an answer goes with Retry.
  await report(`${"The notes name **two** browsers. ".repeat(12)}Which one is this for?`, { status: "failed" });
  check(await until(async () => /^Write the report failed (The notes name two browsers\. ){12}Which one is this for\?/.test(String(await text(".pw-bad"))), 8000), "a long reason shows whole", String(await text(".pw-bad")));
  const failedStep = (await run()).visits.at(-1).post;
  check(await until(() => tab.js(`document.querySelector(".pw-bad ab-box")?.dataset.ph === "Note for retry" && document.querySelectorAll('${stepBox(failedStep)}').length === 1`)),
    "the retry note is distinct from the agent's reply box");
  check(await actionsAbove(failedStep), "the failed run's actions are above its step reply");
  assert.ok(await tab.click(stepBox(failedStep)));
  await tab.type("Draft question");
  assert.ok(await tab.click(".pw-bad ab-box"), "The note");
  await tab.type("Firefox");
  check((await draftAt(failedStep)) === "Draft question", "writing a retry note keeps the comment draft separate");
  await tab.shot("run-failed-note");
  await pressed(".pw-bad button", "Retry");
  check(await until(async () => (await said()).includes("You retried Write the report Firefox"), 8000), "an answer goes with Retry, and is in the conversation", await said());
  check(fs.readFileSync(log, "utf8").includes("Retry Write the report\\n\\nFirefox"), "and with the step");
  assert.ok(await until(() => tab.click(box)), "The run's box");
  await tab.type("And in Edge?");
  await report("One finding: Escape loses the focus in Chrome.");
  check(await until(async () => (await run()).status === "succeeded" && (await text(".pw-band .pw-state")) === "Completed", 8000), "which finishes the run", String(await text(".pw-band .pw-state")));
  check(await until(async () => (await written()) === "And in Edge?"), "what you were writing as the run ended can still go to the last step", String(await written()));
  await tab.click(box);
  await tab.js('document.execCommand("selectAll"); document.execCommand("delete")');
  await tab.type("And in Edge?");
  check((await written()) === "And in Edge?", "erasing and rewriting a leftover draft keeps the same box focused");
  await tab.key("Enter");
  check(await until(async () => /^Open thread .* You And in Edge\? .*Done: And in Edge\?/.test(String(await text(".pw-convo"))), 8000), "whose part opens then", String(await text(".pw-convo")));
  assert.ok(await tab.click('.pw-band [data-step=""]'), "Back to All");
  check(await until(async () => (await draftAt(failedStep)) === "Draft question", 5000), "the step draft returns after the retry and live message", String(await draftAt(failedStep)));
  await tab.go(page);
  await until(async () => (await text(".pw-band .pw-state")) === "Completed");
  check((await written()) === null, "the box that followed the live step is gone", String(await written()));
  check(!(await all(".pw-band button, .pw-convo button")).some((x) => /Stop|Go on|Retry|Approve|Send back/.test(x)), "a run that's over has nothing more to decide", JSON.stringify(await all(".pw-band button, .pw-convo button")));
  const completedRun = await run();
  assert.equal(completedRun.visits.findLast((v) => v.stage === "inspect").post, inspect);
  const reportPost = completedRun.visits.at(-1).post;
  const forms = () => tab.js(`[...document.querySelectorAll(".pw-replies form[data-comment]")].map(f => f.dataset.comment)`) as Promise<string[]>;
  check(await until(async () => (await forms()).includes(reportPost) && (await forms()).includes(inspect)), "a completed run still takes replies on each agent step");
  const ids = await forms();
  check(new Set(ids).size === ids.length && !ids.includes(mine) && ids.filter((post) => post === verify).length === 1, "a step revisited in one thread has one box, and the run has none", JSON.stringify(ids));
  const firstReview = `.pw-past[data-thread="${verify}"]`;
  await tab.js(`document.querySelector('${firstReview}')?.scrollIntoView({block:'center'})`);
  check(await until(async () => (await text(firstReview))?.includes("Done: Which browser version?"), 8000)
    && !(await under(verify))?.includes("Which browser version?"), "the earlier exchange stays under the first review after another visit");
  assert.ok(await tab.click(stepBox(inspect)));
  const oldInspect = `.pw-past[data-thread="${inspect}"]`;
  await tab.js(`document.querySelector('${oldInspect}')?.scrollIntoView({block:'center'})`);
  check(await until(async () => (await all(oldInspect)).some((x) => x.includes("Done: Check Tab too")), 8000)
    && !(await under(inspect))?.includes("Check Tab too"), "the answer sent after Send back stays under the earlier result", JSON.stringify(await all(oldInspect)));
  check(await until(async () => (await all(oldInspect)).some((x) => x.includes("Done: Check Shift too")), 4000),
    "a follow-up queued before Send back stays with the earlier discussion", JSON.stringify(await all(oldInspect)));
  await tab.type("Draft for inspect");
  assert.ok(await tab.click(stepBox(reportPost)));
  await tab.type("Summarize the fix");
  check(await actionsAbove(reportPost) && (await all(actions)).join() === "Why?,Share result", "one pair of actions between the final result and the replies");
  await pressed(actions, "Why?");
  check(await until(() => text(".pw-convo .flow-paths li"), 5000) && await actionsAbove(reportPost), "Why opens above the step's draft");
  await pressed(actions, "Share result");
  check(await until(() => text(".pw-convo .flow-share pre")) && !(await text(".pw-convo .flow-paths")), "Share result replaces the explanation");
  await pressed(actions, "Share result");
  check(await draftAt(reportPost) === "Summarize the fix" && await draftAt(inspect) === "Draft for inspect", "opening and closing the result actions leaves both drafts alone");
  assert.ok(await tab.click(stepBox(reportPost)));
  await tab.key("Enter");
  check(await until(async () => (await under(reportPost))?.includes("Done: Summarize the fix"), 8000), "a reply to the completed report stays under the report", String(await under(reportPost)));
  check((await draftAt(inspect)) === "Draft for inspect" && !(await under(inspect))?.includes("Summarize the fix"), "sending a comment leaves the other draft alone");
  const sentTo = async (post: string, text: string) => (await req("GET", `/api/sessions/${encodeURIComponent(post)}`, { cookie })).messages.filter((m) => m.from === "human" && m.text === text).length;
  const copies = await Promise.all([mine, inspect, verify, reportPost].map((post) => sentTo(post, "Summarize the fix")));
  check(copies.join() === "0,0,0,1" && (await run()).version === completedRun.version, "sent once to the right thread, leaving the run complete", JSON.stringify(copies));
  check(await actionsAbove(reportPost), "the answer stays below Why and Share result");
  await tab.shot("run-step-comments");
  // Comments on selected words must target the same agent as the box below.
  const reportLine = `.pw-said:has(> .pw-replies[data-thread="${reportPost}"]) > .cmt .cmt-bub p`;
  assert.ok(await tab.js(`(() => {
    const p = document.querySelector('${reportLine}');
    if (!p) return false;
    p.scrollIntoView({block:"center"});
    getSelection().selectAllChildren(p);
    return true;
  })()`));
  assert.ok(await until(() => tab.js('!!document.querySelector("[data-comment-words]")'), 4000), "Comment on the report's words");
  await tab.click("[data-comment-words]");
  assert.ok(await until(() => tab.js('!!document.querySelector(".word-pop ab-box")')));
  await tab.type("Which test covers Escape?");
  await tab.key("Enter");
  check(await until(async () => (await under(reportPost))?.includes("Which test covers Escape?"), 5000)
    && !(await under(inspect))?.includes("Which test covers Escape?"), "a quote waits over the right agent's box");
  await tab.click(`.pw-replies[data-thread="${reportPost}"] button[type=submit]`);
  check(await until(async () => (await req("GET", `/api/sessions/${encodeURIComponent(reportPost)}`, { cookie })).messages
    .some((m) => m.from === "human" && m.text.includes("One finding: Escape") && m.text.includes("Which test covers Escape?")), 8000),
    "the quote and comment reach the agent that wrote the report");
  // More than a first page of follow-ups must not bury an earlier exchange.
  const reviewed = `/api/sessions/${encodeURIComponent(verify)}`;
  for (let i = 1; i <= 8; i++) {
    const text = `Check shortcut ${i}`;
    await req("POST", reviewed + "/messages", { cookie, body: { text } });
    assert.ok(await until(async () => (await req("GET", reviewed, { cookie })).messages.some((m) => m.text === "Done: " + text), 8000), text);
  }
  await tab.go(page);
  assert.ok(await until(() => tab.js(`!!document.querySelector('${firstReview}')`)));
  await tab.js(`document.querySelector('${firstReview}').scrollIntoView({block:"center"})`);
  assert.ok(await until(() => tab.click(firstReview + " [data-sub-all]"), 8000), "Load the earlier conversation");
  check(await until(async () => (await text(firstReview))?.includes("Done: Which browser version?") && (await under(verify))?.includes("Done: Check shortcut 8"), 8000)
    && !(await text(firstReview))?.includes("Check shortcut"), "older replies open under their own result, separate from the latest conversation");
  await pressed(".pw-band button", "Run again");
  check(await until(async () => (await tab.js(`document.querySelector(".pipe-dialog textarea")?.value`)) === "Is the focus kept?") && (await text(".pipe-dialog")) === "Review a change Review · work Start", "Run again asks with what it was given", String(await text(".pipe-dialog")));
  await tab.shot("run-again");
  await pressed(".pipe-dialog button", "Start");
  check(await until(async () => { const now = String(await tab.js("location.hash")); return now.startsWith("#/threads/") && !now.includes(encodeURIComponent(mine)) && (await text(".pw-band .pw-state")) === "Running"; }, 8000), "and that's a run of its own", `${await tab.js("location.hash")} ${await text(".pipe-dialog")}`);
  await pressed(".pw-band button", "Stop");
  // Archived, that one and its step come back as it goes on.
  const second = decodeURIComponent(String(await tab.js("location.hash")).slice("#/threads/".length).split("?")[0]);
  const thread2 = async (post: string) => req("GET", `/api/sessions/${encodeURIComponent(post)}`, { cookie });
  await until(async () => (await thread2(second)).pipeline.status === "stopped");
  await req("POST", `/api/sessions/${encodeURIComponent(second)}/flag`, { cookie, body: { archived: true } });
  const step2 = (await thread2(second)).pipeline.visits[0].post;
  const away = async () => (await Promise.all([second, step2].map(thread2))).map((s) => !!s.archived).join();
  assert.equal(await away(), "true,true");
  await tab.go("#/?status=archived");
  await pressed(".post-acts button", "Go on");
  check(await until(async () => (await away()) === "false,false" && (await thread2(second)).pipeline.status === "running", 8000), "an archived run comes back with its step as you go on with that", await away());
  await tab.go(`#/threads/${encodeURIComponent(second)}?page=1`);
  await pressed(".pw-band button", "Stop");
  assert.ok(await until(async () => (await thread2(second)).pipeline.status === "stopped", 8000), "Stopped again");
  await tab.go(stepAt("report"));
  await tab.shot("run-done");

  // On a phone, with a thumb.
  const again = randomUUID();
  assert.equal((await asRun(again, "Does the menu open? Ask to approve the deploy.")).status, 200);
  const thread = String(await until(async () => (await req("GET", `${endpoint}?view=run&${where}&id=${again}`, { cookie })).run?.thread));
  const phone = await openTab(cookie, 390, 844);
  await phone.go(`#/threads/${encodeURIComponent(thread)}?page=1&tab=${encodeURIComponent("step:verify")}`);
  assert.ok(await until(() => phone.js(`!!document.querySelector(".pw-chip .opt")`)), "The chip on a phone");
  check(await phone.js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector(".pw-chip .opt").getBoundingClientRect().height >= 44`), "on a phone the chip is a thumb high, and nothing scrolls sideways");
  await phone.shot("run-phone");

  // What a step asks on its thread is asked on the run, and its card has that too.
  const at = (sel: string) => phone.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`) as Promise<string | null>;
  const other = async () => (await req("GET", `/api/sessions/${encodeURIComponent(thread)}`, { cookie })).pipeline;
  await phone.go(`#/threads/${encodeURIComponent(thread)}?page=1`);
  check(await until(async () => /^Inspect the diff .*make deploy.*Allow/.test(String(await at(".pw-convo .ask"))), 8000), "a step's question is on the run's thread, with the step's name", String(await at(".pw-convo .ask")));
  check((await at(".pw-convo .ask-acts")) === "Allow Deny", "beside its answers, no word of a terminal the step never had", String(await at(".pw-convo .ask-acts")));
  check((await at(".pw-band .pw-state")) === "Needs you" && (await at(".pw-band .pw-node.is-needs .pw-name")) === "Inspect the diff" && (await other()).status === "running", "the run says that it needs you, and which step", JSON.stringify([await at(".pw-band .pw-state"), await at(".pw-band .is-needs")]));
  await phone.shot("run-step-asks");
  // The Inbox: the run for all of its steps, there while one of them asks.
  const inbox = async (filter: string) => {
    const { list, records } = await req("GET", `/api/q/feed?feed=1&order=inbox&filter=${filter}`, { cookie });
    return list.filter((k: string) => k === `thread:${thread}` || records[k]?.started_from === thread || k.startsWith("launch:")).map((k: string) => [k === `thread:${thread}`, records[k].effective, !!records[k].unread, records[k].unread_reason]);
  };
  const asking = [[true, "needs", true, "permission"]];
  check(JSON.stringify(await Promise.all(["unread", "needs", "working", "idle"].map(inbox))) === JSON.stringify([asking, asking, [], []]), "the Inbox has the run for that, and none of its steps", JSON.stringify(await Promise.all(["unread", "needs", "working", "idle"].map(inbox))));
  check((await at(".top--phone .top-sub, .top--phone")).includes("Needs you"), "and so does the bar at the top", String(await at(".top--phone")));
  await phone.go("#/?status=needs");
  await phone.js(`localStorage.setItem("agentbook.feedView", "inbox")`);
  await phone.go("#/");
  check(await until(async () => /^Does the menu open\? .*Inspect the diff wants to use Shell .*make deploy Allow Deny$/.test(String(await at(".inbox-card--top"))), 8000), "whose card there has the question", String(await at(".inbox-card--top")));
  await phone.shot("run-inbox");
  await phone.js(`localStorage.removeItem("agentbook.feedView")`);
  await req("POST", `/api/threads/${encodeURIComponent(thread)}/read`, { cookie, body: {} });
  check(JSON.stringify([await inbox("unread"), (await inbox("needs")).length]) === "[[],1]", "and reading the run is reading that", JSON.stringify([await inbox("unread"), await inbox("needs")]));
  check(await until(async () => /Review a change needs you in Inspect the diff/.test(String(await at(".pw-card .post-head, .pw-card"))) && phone.js(`!!document.querySelector(".pw-card .ask .ask-acts")`), 8000), "and its card, with the question", String(await at(".pw-card")));
  await phone.shot("run-step-asks-card");
  // In Compact a run opens over the list, as any thread does. With a phone's keyboard up there's half a screen (409px of
  // an iPhone 17), which the box and the conversation get: the run's row is back once the keyboard is down.
  await phone.js(`localStorage.setItem("agentbook.feedView", "compact")`);
  await phone.go(`#/?open=${encodeURIComponent(thread)}`);
  const sheet = () =>
    phone.js(`(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect(), box = r(".tsheet .wb-reply > .wb-replycard ab-box") && r(".tsheet .wb-reply > .wb-replycard");
      return box ? { tall: r(".tsheet").height, row: r(".tsheet .pw-band").height > 0, under: Math.round(r(".tsheet").bottom - box.bottom), chat: Math.round(r(".tsheet .wb-chat").height) } : null;
    })()`);
  const keys = async (height: string) => {
    await phone.js(`(() => { Object.defineProperty(visualViewport, "height", { get: () => ${height}, configurable: true }); visualViewport.dispatchEvent(new Event("resize")); })()`);
    await sleep(150);
  };
  const typed = async (lines: number) => {
    await phone.js(`document.execCommand("selectAll"); document.execCommand(${lines ? `"insertText", false, ${JSON.stringify(Array.from({ length: lines }, (_, i) => `Line ${i + 1}`).join("\n"))}` : `"delete"`})`);
    await sleep(150);
    return sheet();
  };
  const down = await until(sheet, 8000);
  await phone.click(".tsheet .wb-reply > .wb-replycard ab-box");
  await keys("409");
  const long = await typed(14);
  await phone.shot("run-sheet-keyboard");
  await typed(0);
  await keys("innerHeight");
  const closed = await sheet();
  check(down?.row && long.tall === 409 && !long.row && long.under >= 0 && long.chat > 60 && closed.row && closed.tall === down.tall, "with a phone's keyboard up its row makes way for a long message, and is back after", JSON.stringify({ down, long, closed }));
  const worker = `#/threads/${encodeURIComponent((await other()).visits[0].post)}?page=1`;
  const sheetHash = await phone.js("location.hash");
  assert.ok(await phone.click('.tsheet .pw-band [data-step="inspect"]'), "Tap the running agent");
  check(await until(() => phone.js(`location.hash === ${JSON.stringify(worker)} && !!document.querySelector('.thread-page:not(.pw-run) .pw-band [data-step="inspect"]') && !document.querySelector(".pw-open")`), 8000), "one tap opens the step's own thread from a phone sheet", String(await phone.js("location.hash")));
  await phone.shot("run-agent-phone");
  await phone.js("history.back()");
  check(await until(async () => await phone.js("location.hash") === sheetHash && (await sheet())?.row, 8000), "Back returns to the same run sheet", String(await phone.js("location.hash")));
  await phone.go(`#/?open=${encodeURIComponent(mine)}`);
  const onPhone = `.tsheet .pw-replies[data-thread="${verify}"]`;
  assert.ok(await until(() => phone.js(`!!document.querySelector('${onPhone} ab-box')`), 8000), "Step reply in the phone sheet");
  check(await until(() => phone.js(`(() => {
    const card = document.querySelector('${onPhone} .wb-replycard');
    return card?.querySelector('form[data-comment="${verify}"] ab-box') && !!card.querySelector('.cmt-opts');
  })()`), 5000), "the phone sheet uses the thread reply card, including the model picker");
  check(await phone.js(`document.querySelector('${onPhone} ab-box').dataset.ph.startsWith("Reply to Verify findings")`), "the step box names the recipient");
  await phone.click(onPhone + " ab-box");
  await keys("409");
  const inView = () => phone.js(`(() => {
    const box = document.querySelector('${onPhone} ab-box').getBoundingClientRect();
    const send = document.querySelector('${onPhone} button[type=submit]').getBoundingClientRect();
    const chat = document.querySelector(".tsheet .wb-chat");
    const r = chat.getBoundingClientRect();
    return box.top >= r.top && box.bottom <= r.bottom && send.bottom <= r.bottom && chat.scrollWidth <= chat.clientWidth;
  })()`);
  await typed(14);
  check(await until(inView, 3000), "a growing reply keeps the box and Send above the keyboard");
  await typed(0);
  await phone.type("Check Safari too");
  check(await until(inView, 3000), "the step box stays above the phone keyboard and fits the sheet");
  await phone.shot("run-step-keyboard");
  await phone.click(onPhone + " button[type=submit]");
  await keys("innerHeight");
  check(await until(async () => (await at(onPhone))?.includes("Done: Check Safari too"), 8000) &&
    (await sentTo(verify, "Check Safari too")) === 1 && (await run()).status === "succeeded",
    "reply in the phone sheet reaches Verify without reopening the run", String(await at(onPhone)));
  await phone.shot("run-step-phone");
  await phone.js(`localStorage.removeItem("agentbook.feedView")`);
  // A step belongs to the parent run in Flows. No second row under the agent.
  const sidebar = async () => String(await text(".nav--top"));
  await tab.go("#/");
  check(await until(async () => /Flows 1 Review a change/.test(await sidebar()) && !/Inspect the diff/.test(await sidebar()), 8000), "the sidebar counts the run once under Flows", await sidebar());
  const hide = (hidden: boolean) => req("POST", `/api/sessions/${encodeURIComponent(thread)}/flag`, { cookie, body: { hidden } });
  await hide(true);
  check(await until(async () => !/Does the menu open|Inspect the diff|Review a change|Flows 1/.test(await sidebar()), 8000) && /Codex/.test(await sidebar()), "hiding the run removes both the row and count", await sidebar());
  await hide(false);
  await phone.go(`#/threads/${encodeURIComponent(thread)}?page=1`);
  await until(() => phone.js(`!!document.querySelector(".pw-convo .ask-acts")`), 8000);
  await phone.js(`[...document.querySelectorAll(".pw-convo .ask-acts button")].find((b) => b.innerText.trim() === "Allow").click()`);
  check(await until(async () => (await at(".pw-band .pw-state")) === "Running" && (await at(".pw-live")), 8000), "an answer there lets the step go on", String(await at(".pw-band .pw-state")));
  assert.equal(await phone.js("document.querySelector('.pw-live')?.getAttribute('href')"), worker);

  // Full access, which Claude Code refuses until its warning is accepted.
  const act = (body: object) => req("POST", `/api/sessions/${encodeURIComponent(thread)}/pipeline`, { cookie, body });
  const { version, visits: [{ post }] } = await other();
  assert.equal((await req("POST", `/api/procs/${procOf(post)}/pipeline-step`, { body: { run: again, stage: "inspect", version, result: "No access to the network.", status: "failed" } })).status, 200);
  await act({ action: "change", to: "inspect", version: (await other()).version, how: { agent: (await run()).agents?.claude ?? "claude", mode: "full" } });
  fs.writeFileSync(path.join(fake, "asks-full"), "");
  fs.writeFileSync(path.join(fake, "next.txt"), "sess-full");
  const starts = () => fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => c.args.includes("--bg"));
  const tap = (says: string) => until(() => phone.js(`(() => { const b = [...document.querySelectorAll(".pw-bad button")].find((n) => n.innerText.trim() === ${JSON.stringify(says)} && !n.disabled); b?.click(); return !!b; })()`), 8000);
  assert.ok(await until(async () => /Claude Dismiss$/.test(String(await at(".pw-bad"))), 8000), String(await at(".pw-bad")));
  assert.ok(await tap("Retry"), String(await at(".pw-bad")));
  check(await until(async () => /^Inspect the diff failed Full access isn't accepted yet Claude Code runs commands without asking you.* Covers every Claude thread in Full access on work\. Accept and retry/.test(String(await at(".pw-bad"))), 8000), "a step that Claude Code won't start in Full access shows its warning", String(await at(".pw-bad")));
  await phone.shot("run-full");
  // The feed, in its own order and in the Inbox's.
  const feeds = await Promise.all(["filter=all&feed=1", "filter=all&feed=1&order=inbox", "filter=needs&feed=1&sort=needs"].map(async (q) => (await req("GET", `/api/q/feed?${q}`, { cookie })).list as string[]));
  check(feeds.every((list) => list.includes(`thread:${thread}`) && !list.some((k) => k.startsWith("launch:"))), "a start that was refused is on the run's card, and no card of its own", JSON.stringify(feeds));
  const had = starts().length;
  assert.ok(await tap("Accept and retry"), String(await at(".pw-bad")));
  check(await until(async () => (await other()).status === "running" && starts().length > had, 8000), "Accept and retry accepts that, and starts the step", JSON.stringify((await other()).visits.at(-1)));

  const earlier = (page: typeof tab) => page.js(`[...document.querySelectorAll(".pw-said")].map((n) => n.innerText.replace(/\\s+/g, " ")).filter((x) => /2nd time · failed/.test(x)).join() || null`);
  check(await until(async () => /requires accepting the disclaimer first/.test(String(await earlier(phone))), 8000), "and says why the try before didn't start", String(await earlier(phone)));

  // Someone who sees the run steers nothing on it.
  const guest = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: guest, body: { act: "ask" } });
  await req("POST", "/api/people/alice/contact", { cookie, body: { act: "yes" } });
  await req("POST", `/api/threads/${encodeURIComponent(thread)}/people`, { cookie, body: { user: "alice" } });
  const theirs = await openTab(guest);
  await theirs.go(`#/threads/${encodeURIComponent(thread)}?page=1`);
  assert.ok(await until(() => theirs.js(`!!document.querySelector(".pw-band .pw-node")`)), "The run, for someone else");
  check(await theirs.js(`!document.querySelector(".pw-band button:is(.btn, .pw-stop), .pw-ways, .pw-how, .pw-chip, .pw-replies, form[data-comment]")`), "someone else's view of a run has no controls and no instructions");
  const live = String(await theirs.js(`document.querySelector(".pw-live")?.innerText.replace(/\\s+/g, " ").trim() ?? null`));
  check(/^Inspect the diff Working \d/.test(live), "nor what its step at work is doing, only that it's at work", live);
  const sent = JSON.stringify(await req("GET", `/api/sessions/${encodeURIComponent(thread)}`, { cookie: guest }));
  check(/Ended without a result\./.test(String(await earlier(theirs))) && sent.includes("No access to the network.") && !/disclaimer|claude --/.test(sent), "nor why its machine ended one, only what the step's agent said", String(await earlier(theirs)));
  await theirs.shot("run-theirs");
  const [ours, seen] = await Promise.all([cookie, guest].map(async (who) => JSON.stringify((await req("GET", `/api/sessions/${encodeURIComponent(thread)}`, { cookie: who })).pipeline)));
  const kept = ["run", "workspace", "pipeline", "v", "when", "post", "mode"].map((k) => `"${k}":`);
  check(kept.every((k) => ours.includes(k) && !seen.includes(k)) && seen.includes('"name":"Inspect the diff"'), "nor which pipeline that is, its steps' threads and what sends a step on to another", seen);
  for (const [method, body] of [["GET", undefined], ["POST", { action: "retry", version: 1 }]] as const)
    check((await req(method, `/api/sessions/${encodeURIComponent(thread)}/pipeline`, { cookie: guest, body })).status === 403, `and ${method} on the run's route is refused`);
  check(!errors.length, "no errors on the page", errors.join("\n"));
} catch (err) {
  check(false, String(err.message || err).slice(0, 600));
} finally {
  await end();
}
