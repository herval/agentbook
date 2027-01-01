#!/usr/bin/env node
// Your pipelines in a desktop browser and on a phone: the list, a run started from there, what schedules did, and the page
// of a run from before runs had a thread.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { atWork, commitFactory, digest, earlier, importAll, opinion, reviewCheckout } from "./harness-pipelines.ts";
import { sql } from "./harness-sql.ts";
import { whenText } from "../web/components/pipelines/when.ts";

let agent: ChildProcess;
let fake: string;
const app = await start("pipes", 7711, 20, (home) => {
  fs.mkdirSync((fake = path.join(home, "fake-claude")));
  const sock = path.join(home, "codex.sock");
  const log = path.join(home, "codex.log");
  const project = path.join(home, "dev", "app");
  reviewCheckout(project, "review + #1 & notes");
  agent = spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, log, project], { stdio: "ignore" });
  return {
    AGENTBOOK_MACHINE: "work", AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock,
    AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
    FAKE_CODEX_CLI_LOG: path.join(home, "cli.log"), AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_PIPELINES_TICK_MS: "300",
    AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: path.join(home, "claude"),
  };
});
const { project, req, hello, cookie, openTab, errors, end } = app;
type Tab = Awaited<ReturnType<typeof openTab>>;
try {
  const text = (tab: Tab, sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim()`) as Promise<string | undefined>;
  // The faces on a row, by name, and what's under one of them.
  const row = (tab: Tab, at: string) => tab.js(`[...document.querySelectorAll(${JSON.stringify(at)} + " .pw-name")].map((n) => n.innerText).join(" > ")`) as Promise<string>;
  const under = (tab: Tab, step: string) => tab.js(`[...document.querySelectorAll('.pw-line--edit [data-step=${JSON.stringify(step)}] small')].map((n) => n.innerText.trim()).join(", ")`) as Promise<string>;
  const press = async (tab: Tab, name: string, within = "body") => {
    const hit = await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(within)} + " :is(button, a)")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)} && !b.disabled); document.querySelectorAll("[data-hit]").forEach((x) => x.removeAttribute("data-hit")); b?.setAttribute("data-hit", ""); return !!b; })()`), 6000);
    assert.ok(hit && await tab.click("[data-hit]"), `${name} is there to press`);
  };
  // One on the list, by its name.
  const item = (name: string) => `.pw-item:has([title-is="${name}"])`;
  const named = (tab: Tab) => tab.js(`document.querySelectorAll(".pw-item h2 a").forEach((a) => a.setAttribute("title-is", a.innerText.trim()))`);
  // Its Run, with what's typed there.
  const begin = async (tab: Tab, within: string, input: string) => {
    await press(tab, "Run", within);
    await until(() => tab.js(`!!document.activeElement?.matches(".pipe-dialog textarea")`));
    await tab.type(input);
  };
  const pipelines = "#/people/oscar/pipelines";
  const oldSettings = "#/people/oscar/settings/pipelines";
  const tab = 'nav[aria-label=Profile] a[href="#/flows"]';
  const desktop = await openTab();
  await desktop.go(pipelines);
  check(await until(() => desktop.js(`!!document.querySelector('.pipes a[href="#/workspaces/new"]')`)), "empty Pipelines links to Add workspace");
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const source = await until(async () => (await req("GET", "/api/pipelines", { cookie })).workspaces?.find((w) => w.id === ws.id).checkouts.find((s) => s.online && s.agents.some((a) => a.id === "codex")));
  assert.ok(source, "Machine registered");
  const other = path.join(app.HOME, "dev", "second");
  reviewCheckout(other, "review + #1 & notes");
  const second = await req("POST", "/api/workspaces", { cookie, body: { name: "Website", repo: "fixture/website", folder: { machine: "work", path: other } } });
  assert.ok(second.id && second.id !== ws.id);
  const bring = (workspace: string) => importAll((p, body) => req(body ? "POST" : "GET", p, { cookie, body }), workspace);
  const [mine] = Object.values(await bring(ws.id));
  const [theirs] = Object.values(await bring(second.id));
  assert.ok(mine.id && theirs.id && mine.id !== theirs.id, "One of each workspace's own");
  await desktop.go(`#/workspaces/${ws.id}`);
  assert.ok(await until(() => desktop.js("!!document.querySelector('nav[aria-label=Workspace]')")));
  check(await desktop.js("!document.querySelector('nav[aria-label=Workspace]').innerText.includes('Pipelines')"), "Pipelines left the workspace tabs");
  await desktop.js('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }))');
  assert.ok(await desktop.click("dialog.goto[open] input"));
  await desktop.type("Pipelines");
  assert.ok(await desktop.click('.goto-row[href="#/flows"]'));
  check(await until(() => desktop.js(`location.hash === "#/flows" && !!document.querySelector(".flow-list")`)), "quick search for Pipelines opens Flows");
  await desktop.go("#/people/oscar/settings");
  check(await until(() => desktop.js(`!!document.querySelector(".set-nav") && !document.querySelector(".set-nav").innerText.includes("Pipelines")`)), "no Pipelines entry inside Settings");
  assert.ok(await desktop.click(tab), "One Flows link on the profile");
  check(await until(() => desktop.js(`location.hash === "#/flows" && !document.querySelector('.set-nav') && document.querySelectorAll(".flow-entry").length === 2`)), "Flows lists both workspaces");
  await desktop.go(pipelines);
  assert.ok(await until(() => desktop.js('document.querySelectorAll(".pw-item").length === 2')), "An old Pipelines link still opens both imports");
  check((await desktop.js(`[...document.querySelectorAll(".pw-item .pw-where-at")].map((x) => x.innerText).sort().join()`)) === "Review,Website", "each says which workspace it's in", String(await text(desktop, ".pw-item .pw-where-at")));
  await desktop.shot("profile-pipelines");
  const choose = (id: string) => desktop.js(`(() => {
    const picker = document.querySelector('.pipes select[aria-label=Workspace]');
    picker.value = ${JSON.stringify(id)};
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await choose(second.id);
  check(await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 1 && document.querySelector(".pw-item h2 a")?.href.endsWith("pipeline:${theirs.id}")`)), "workspace filter keeps same-named pipelines distinct");
  await choose(ws.id);
  assert.ok(await until(() => desktop.js(`document.querySelector(".pw-item h2 a")?.href.endsWith("pipeline:${mine.id}")`)));
  check((await row(desktop, ".pw-item")) === "Start > Inspect the diff > Verify findings > Review > Write the report" && !(await text(desktop, ".pw-last")), "a pipeline on the list has its row, and nothing about a run yet", await row(desktop, ".pw-item"));
  assert.ok(await desktop.click(".pw-item h2 a"), "Pipeline");
  check(await until(async () => (await row(desktop, ".pw-line--edit")) === "Start > Inspect the diff > Verify findings > Review > Write the report"), "and opens on it", await row(desktop, ".pw-line--edit"));
  check((await text(desktop, ".crumbs")) === "Flows / Review" && !(await desktop.js(`!!document.querySelector('nav[aria-label=Profile]')`)), "on a page of its own", String(await text(desktop, ".crumbs")));
  await desktop.shot("profile-pipeline");
  assert.ok(await desktop.click('[data-step="verify"]'), "Select the second step");
  check(await until(() => desktop.js(`document.querySelector('[data-f="prompt"]').value.includes('Trace a reproducible example')`)), "the form follows the selection");
  await begin(desktop, ".pw-ehead", "slow review of keyboard focus");
  check((await text(desktop, ".pipe-dialog")) === "Review a change Review · work Start", "Run says where it runs", String(await text(desktop, ".pipe-dialog")));
  await desktop.shot("profile-run");
  await press(desktop, "Start", ".pipe-dialog");
  // Run opens the run's thread. What's below is about the page a run had before that, so each run here is made one from then.
  const opened = async () => String(await until(() => desktop.js(`/^#\\/threads\\/[^?]+$/.test(location.hash) && location.hash.split("/").pop()`)));
  const query = new URLSearchParams({ workspace: ws.id, machine: "work", folder: source.folder });
  const pageOf = (id: string) => `${pipelines}?${query}&run=${id}`;
  const id = await opened();
  check(await until(() => desktop.js(`[...document.querySelectorAll(".pw-band .pw-name")].map((n) => n.innerText).join() === "All,Inspect the diff,Verify findings,Review,Write the report"`)), "Run opens the run's thread, with its steps", String(await desktop.js(`document.querySelector(".pw-band")?.innerText`)));
  await desktop.go(pageOf(id));
  check((await opened()) === id, "which its address under Pipelines goes to as well");
  const db = sql(path.join(app.HOME, "storage.db"));
  earlier(db, id);
  const hash = pageOf(id);
  await desktop.go(hash);
  const run = await until(async () => (await req("GET", `${endpoint}?view=run&machine=work&folder=${source.folder}&id=${id}`, { cookie })).run?.post);
  assert.ok(run, "Thread assigned");
  const reportOn = (run: string, id: string, stage: string, version: number, extra = {}) => req("POST", `/api/procs/${encodeURIComponent("codex:" + run.split("~").at(-1))}/pipeline-step`, {
    body: { run: id, stage, version, result: "Keyboard focus issue", status: "done", ...extra },
  });
  const report = (stage: string, version: number, extra = {}) => reportOn(run, id, stage, version, extra);
  assert.equal((await report("inspect", 1, { edge: 1, reason: "Verify focus" })).status, 200);
  const pending = await report("verify", 2);
  assert.equal(pending.status, 200);
  assert.match(pending.instruction, /profile under Pipelines → Runs/);
  check(await until(() => desktop.js("!!document.querySelector('.pipe-decision')")), "the running map updates without a reload", String(await text(desktop, ".pipes")));
  // The box a message is written in, where only the two buttons decide.
  const words = () => desktop.js("document.querySelector('.pipe-decision ab-box')?.value ?? null") as Promise<string | null>;
  const status = async () => (await req("GET", `${endpoint}?view=run&machine=work&folder=${source.folder}&id=${id}`, { cookie })).run?.status;
  assert.ok(await desktop.click(".pipe-decision ab-box"), "Decision box");
  await desktop.type("Keep the focus ring");
  await desktop.key("Enter");
  await sleep(600);
  check((await status()) === "waiting" && /^Keep the focus ring\n/.test(String(await words())), "Enter starts a line and decides nothing", JSON.stringify([await status(), await words()]));
  await desktop.js(`location.hash = ${JSON.stringify(pipelines + "?view=runs")}`);
  await until(async () => (await words()) === null);
  await desktop.js(`location.hash = ${JSON.stringify(hash)}`);
  check(await until(async () => /^Keep the focus ring/.test(String(await words()))), "what you wrote is there when you come back", String(await words()));

  const phone = await openTab(cookie, 390, 844);
  await phone.go("#/people/oscar/routines");
  assert.ok(await phone.click(".top-you"));
  assert.ok(await phone.click('.drawer--left [data-nav="flows"] a'), "Flows on the phone menu");
  check(await until(() => phone.js(`location.hash === "#/flows" && document.querySelectorAll(".flow-entry").length === 2`)), "the phone menu opens the same library", String(await phone.js("location.hash")));
  await phone.shot("profile-pipelines-phone");
  await phone.go(hash.replace(pipelines, oldSettings));
  check(await until(() => phone.js(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector('.pipe-decision')`)), "old Settings links preserve the exact approval");
  await phone.go(`#/workspaces/${ws.id}/pipelines?machine=work&folder=${source.folder}&run=${id}`);
  assert.ok(await phone.click(".pipe-decision ab-box"), "Pending decision on a phone");
  check(await phone.js(`location.hash === ${JSON.stringify(hash)}`), "old workspace links open the same approval");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.pipe-decision [type=submit]').disabled"), "evidence fits the phone and approval needs an answer");
  const two = (await phone.js(`[...document.querySelectorAll(".pipe-decision .text-acts .btn")].map((b) => { const r = b.getBoundingClientRect(); return [b.innerText.trim(), Math.round(r.top), Math.round(r.width)]; })`)) as [string, number, number][];
  check(two.length === 2 && two[0][0] === "Reject" && two[1][0] === "Approve" && two[0][1] === two[1][1] && Math.abs(two[0][2] - two[1][2]) <= 1 && two[0][2] > 130, "Reject and Approve take half the line each", JSON.stringify(two));
  await phone.shot("profile-approval-phone");
  await phone.type("Do not proceed");
  await phone.click(".pipe-decision .btn--line");
  check(await until(() => phone.js("!!document.querySelector('.pipe-state.is-rejected')")), "reject closes the run");
  check((await req("GET", `${endpoint}?view=run&machine=work&folder=${source.folder}&id=${id}`, { cookie })).run?.visits.at(-1).decisions.at(-1)?.answer === "Do not proceed", "with what you wrote");
  // A background tab stops polling and refreshes as soon as you return.
  await desktop.cdp("Page.bringToFront");
  check(await until(() => desktop.js("!!document.querySelector('.pipe-state.is-rejected')")), "the desktop shows the phone's decision on return");
  await phone.cdp("Page.bringToFront");
  assert.ok(await phone.click(".pipe-bar button:last-child"));
  assert.ok(await phone.click(".pipe-log button"));
  check(await phone.js("document.querySelector('.pipe-inspect.show')?.innerText.includes('Verify focus')"), "the earlier attempt still shows the branch reason");
  await phone.go(pipelines + "?view=runs");
  check(await until(() => phone.js(`document.querySelector(".pipe-list .pipe-select")?.hash === ${JSON.stringify(hash)} && document.documentElement.scrollWidth <= innerWidth`)), "All workspaces shows the run with the right target on a phone");
  // Another run, approved: what you wrote goes with the click, and the box empties.
  const folder = `machine=work&folder=${source.folder}`;
  const next = crypto.randomUUID();
  assert.equal((await req("POST", endpoint, { cookie, body: { machine: "work", folder: source.folder, action: "run", id: next, version: 0, input: "slow second look", ...atWork(mine, source) } })).status, 200);
  earlier(db, next);
  const nextRun = () => req("GET", `${endpoint}?view=run&${folder}&id=${next}`, { cookie }).then((r) => r.run);
  const nextThread = await until(async () => (await nextRun())?.post);
  assert.ok(nextThread, "Second thread assigned");
  assert.equal((await reportOn(nextThread, next, "inspect", 1, { edge: 1, reason: "Verify focus" })).status, 200);
  assert.equal((await reportOn(nextThread, next, "verify", 2)).status, 200);
  await phone.go(pageOf(next));
  assert.ok(await phone.click(".pipe-decision ab-box"), "Second decision");
  await phone.type("Include both findings");
  assert.ok(await phone.click(".pipe-decision [type=submit]"), "Approve");
  check(await until(async () => (await nextRun())?.visits.some((v) => v.decisions.some((d) => d.answer === "Include both findings" && !d.rejected))) && await until(() => phone.js("!document.querySelector('.pipe-decision') && !document.querySelector('.pipe-state.is-rejected')")), "Approve takes what you wrote and the run goes on", JSON.stringify((await nextRun())?.visits.at(-1)));
  await phone.shot("profile-runs-phone");
  await phone.go(pipelines + "?workspace=missing");
  check(await until(() => phone.js(`document.querySelector(".pipes")?.innerText.includes("Workspace unavailable") && !document.querySelector(".pw-item")`)), "a missing workspace never falls back to another checkout");

  const untracked = await req("POST", "/api/workspaces", { cookie, body: { repo: "fixture/website", folder: { machine: "work", path: app.HOME } } });
  assert.equal(untracked.id, second.id);
  await phone.go(pipelines + "?workspace=" + second.id);
  await press(phone, "Import", ".pipes");
  check(await until(() => phone.js(`document.querySelectorAll(".pw-item").length === 1 && document.querySelectorAll(".pipe-dialog .pv-row").length === 1 &&
    document.querySelector(".pipe-unread")?.textContent.includes("No Git commit") && document.documentElement.scrollWidth <= innerWidth`)), "a folder that's no repository leaves what the other has to import", String(await text(phone, ".pipe-dialog")));
  await phone.shot("profile-checkouts-phone");
  await phone.go(pipelines + "?workspace=" + second.id + "&machine=work&folder=gone&run=" + id);
  check(await until(() => phone.js(`document.querySelector(".pipes")?.innerText.includes("Checkout unavailable") && !document.querySelector(".pipe-workflow")`)), "a removed checkout never opens a run of another");
  // Links from before agentbook kept pipelines say which file it is, here one with a +, # and & in its path.
  const byPath = (file: string, at: string) => phone.go(`${pipelines}?workspace=${second.id}&machine=work&folder=${at}&path=${encodeURIComponent(file)}`);
  await byPath(theirs.path, "gone");
  check(await until(() => phone.js(`location.hash.includes("pipeline:${theirs.id}") && !!document.querySelector(".pw-editor")`)), "an old link opens what was imported from that file", String(await phone.js("location.hash")));
  await byPath("factory.yaml", "gone");
  check(await until(async () => (await text(phone, ".pipe-blank")) === "Not imported yet. factory.yaml"), "or says that nothing was", String(await text(phone, ".pipe-blank")));
  await desktop.cdp("Page.bringToFront");
  await desktop.go(`#/threads/${encodeURIComponent(run)}`);
  check(await until(() => desktop.js(`[...document.querySelectorAll('a')].some(a => a.textContent === "View run" && a.hash === ${JSON.stringify(hash)})`)), "a new notification links directly to the same run on the Pipelines tab");
  // One with two agents, run from the list. Its old page says who has each step, and opens that one's thread.
  commitFactory(project, "second-opinion", opinion("herval", "agentbook"));
  assert.deepEqual(Object.keys(await bring(ws.id)), ["Review a change", "Second opinion"]);
  const wide = `${pipelines}?workspace=${ws.id}`;
  await desktop.go(wide);
  const lines = (tab: typeof desktop) => tab.js(`[...document.querySelectorAll(".pipe-node .pipe-line")].map((n) => n.innerText.replace(/\\s+/g, " "))`) as Promise<string[]>;
  await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 2`));
  await named(desktop);
  check(/^(Running|Needs you) \S+/.test(String(await text(desktop, `${item("Review a change")} .pw-last`))) && !(await text(desktop, `${item("Second opinion")} .pw-last`)), "the list says how each one's last run went", String(await text(desktop, `${item("Review a change")} .pw-last`)));
  await desktop.shot("pipeline-list-two");
  await begin(desktop, item("Second opinion"), "Go slow: why is the sky blue?");
  fs.writeFileSync(path.join(fake, "next.txt"), "sess-doubt");
  await press(desktop, "Start", ".pipe-dialog");
  const pairId = await opened();
  earlier(db, pairId);
  const pairHash = pageOf(pairId);
  await desktop.go(pairHash);
  const pair = () => req("GET", `${endpoint}?view=run&${folder}&id=${pairId}`, { cookie }).then((r) => r.run);
  const writer = String(await until(async () => (await pair())?.post));
  assert.equal((await reportOn(writer, pairId, "draft", 1)).status, 200);
  const calls = () => fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((c) => c.args.includes("--bg"));
  const begun = await until(async () => calls()[0]);
  assert.ok(begun, "Claude Code started");
  await hello({ proc: "box-doubt", label: "heron", session_id: "sess-doubt", launch: begun.env.AGENTBOOK_LAUNCH_ID });
  await req("POST", "/api/procs/box-doubt/status", { body: { state: "working", turn: "start" } });
  check(await until(async () => JSON.stringify(await lines(desktop)) === '["Codex Completed","Claude Running"]'), "a run's steps say who had each and who has the one it's on", JSON.stringify(await lines(desktop)));
  const thread = (tab: typeof desktop) => tab.js(`decodeURIComponent(document.querySelector(".pipe-info .pe-thread")?.hash || "") + " " + document.querySelectorAll(".pipe-heading a").length`);
  const checker = (await pair()).visits[1].post;
  check(checker !== writer && await until(async () => (await thread(desktop)) === `#/threads/${checker} 0`), "the step it's on opens that agent's thread", String(await thread(desktop)));
  await desktop.shot("pipeline-two-map");
  assert.ok(await desktop.click('[data-point="draft"]'), "The first step");
  check(await until(async () => (await thread(desktop)) === `#/threads/${writer} 0`), "and the one before, the other's", String(await thread(desktop)));
  assert.equal((await req("POST", "/api/procs/box-doubt/pipeline-step", { body: { run: pairId, stage: "check", version: 2, result: "Ozone is missing. Go slow.", status: "done", edge: 1, reason: "Incomplete" } })).status, 200);
  await phone.cdp("Page.bringToFront");
  await phone.go(pairHash);
  check(await until(async () => JSON.stringify(await lines(phone)) === '["Codex Running · 2 visits","Claude Completed"]') && await phone.js("document.documentElement.scrollWidth <= innerWidth"), "back to the first agent for a second visit, on a phone", JSON.stringify(await lines(phone)));
  await phone.shot("pipeline-two-map-phone");
  assert.ok(await phone.click(".pipe-bar button:last-child"), "Timeline");
  check((await phone.js(`[...document.querySelectorAll(".pipe-log button")].map((b) => b.lastElementChild.innerText).join(", ")`)) === "Completed · Codex, Completed · Claude, Running · Codex", "the timeline names them too");
  await phone.shot("pipeline-two-timeline-phone");
  assert.ok(await phone.click(".pipe-log button:nth-child(2)"), "The second visit");
  await phone.shot("pipeline-two-step-phone");
  // One that has a schedule, off until that's turned on for this machine.
  commitFactory(project, "digest", digest("0 9 * * 1-5", "herval", "agentbook"));
  const { "Daily digest": daily } = await bring(ws.id);
  const digestHash = `${pipelines}?pipeline=${daily.id}`;
  const words9 = whenText(["0 9 * * 1-5"]);
  await desktop.cdp("Page.bringToFront");
  await desktop.go(digestHash);
  const panel = async (tab: Tab) => (await text(tab, ".pw-starts")) || "";
  check(await until(async () => (await under(desktop, "")) === `${words9} · Off`), "Start says when the pipeline would start, and that it's off", await under(desktop, ""));
  assert.ok(await desktop.click('.pw-line--edit [data-step=""]'), "Start");
  check((await desktop.js(`document.querySelector('[data-f="input"]').value`)) === "What changed since yesterday? Go slow." && /Runs on work$/.test(await panel(desktop)), "under the row: what the schedule starts it with, and its switch", await panel(desktop));
  await desktop.shot("pipeline-schedule-off");
  await desktop.go(wide);
  await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 3`));
  await named(desktop);
  check(!(await text(desktop, `${item("Daily digest")} .pw-last`)), "the list says nothing of a schedule that's off", String(await text(desktop, `${item("Daily digest")} .pw-last`)));
  await desktop.go(digestHash);
  assert.ok(await desktop.click('.pw-line--edit [data-step=""]'), "Start again");
  assert.ok(await desktop.click(".pw-starts .pipe-switch"), "Turn on");
  check(await until(async () => (await under(desktop, "")) === words9 && /Runs on work Next \S/.test(await panel(desktop))), "on, it says when it runs next", await panel(desktop));
  await desktop.shot("pipeline-schedule-on");
  await desktop.go(wide);
  await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 3`));
  await named(desktop);
  check((await text(desktop, `${item("Daily digest")} .pw-last`)) === words9, "the list says which pipeline starts by itself, and when", String(await text(desktop, `${item("Daily digest")} .pw-last`)));
  await desktop.shot("pipeline-schedule-list");
  // The machine's own record of the schedule, as something else that happened there would have left that.
  const schedule = async (change: object) => {
    const { data } = db.prepare("select data from pipeline_schedules").get();
    db.prepare("update pipeline_schedules set data = ?").run(JSON.stringify({ ...JSON.parse(String(data)), ...change }));
    await app.restart("agentbook-cli");
  };
  const last = async (at: string) => assert.ok(await until(async () => (await req("GET", `/api/pipelines/${daily.id}`, { cookie })).pipeline?.on[0]?.last?.at === at), "The machine looked at what was due");
  const overdue = (next: string) => schedule({ next }).then(() => last(next));
  await overdue("2026-01-05T09:00:00.000Z");
  const byItself = await until(async () => (await req("GET", "/api/pipeline-runs?machine=work", { cookie })).runs?.find((r) => r.automation && r.post));
  assert.ok(byItself, "A scheduled run");
  assert.equal((await reportOn(byItself.post, byItself.id, "gather", 1)).status, 200);
  // A due start supersedes a waiting approval, even with the feed off.
  assert.equal((await req("POST", `/api/pipelines/${daily.id}/feed`, { cookie, body: { on: false } })).status, 200);
  await overdue("2026-01-06T09:00:00.000Z");
  const scheduled = async () => (await req("GET", "/api/pipeline-runs?machine=work", { cookie })).runs.filter((r) => r.automation);
  const successor = await until(async () => (await scheduled()).find((r) => r.id !== byItself.id && r.post));
  assert.ok(successor, "A waiting approval is replaced");
  const alerts = async () => ((await req("GET", "/api/q/side", { cookie })).data?.added || []).filter((x) => x.kind === "news" && x.id === successor.thread && x.text.includes("replaced"));
  check(await until(async () => (await alerts()).length === 1, 5000), "one alert before the replacement asks, even when muted");
  await phone.go("#/threads/" + byItself.thread);
  check(await until(() => phone.js(`document.querySelector('.pw-note a')?.hash.split("?")[0] === "#/threads/${successor.thread}" && !document.querySelector(".pw-ask")`), 5000), "a replaced run links to the next one with no old approval", String(await phone.js("document.querySelector('.pw-convo')?.innerText")));
  // Still working at the next tick. Skip until the worker finishes.
  await overdue("2026-01-06T09:30:00.000Z");
  check((await scheduled()).length === 2, "a running step is never replaced");
  assert.equal((await reportOn(successor.post, successor.id, "gather", 1)).status, 200);
  check(await until(async () => (await alerts()).some((x) => x.text.includes("Needs you")), 5000), "the same alert gains the approval state");
  await phone.cdp("Page.bringToFront");
  await phone.go(digestHash);
  assert.ok(await phone.click('.pw-line--edit [data-step=""]'), "Start on a phone");
  check(await until(async () => /Skipped .+\. The run before was still open\./.test(await panel(phone))) && await phone.js("document.documentElement.scrollWidth <= innerWidth"), "a skipped start says so", await panel(phone));
  await phone.shot("pipeline-schedule-skipped-phone");
  assert.ok(await phone.click(".pw-starts a.btn"), "The run it waited for");
  check(await until(() => phone.js(`location.hash.startsWith("#/threads/") && document.querySelector(".post")?.innerText.includes("Publish the digest?")`)), "with a link to the run it waited for", String(await phone.js("location.hash")));
  // Its old page.
  earlier(db, successor.id);
  await phone.go(wide + "&view=runs");
  check(await until(() => phone.js(`[...document.querySelectorAll(".pipe-row")].filter((r) => r.innerText.includes("Scheduled")).map((r) => r.querySelector("strong").innerText).join() === "Daily digest,Daily digest"`)), "Runs says which one a schedule started");
  await phone.shot("pipeline-schedule-runs-phone");
  assert.ok(await phone.click(".pipe-row"), "The scheduled run");
  check(await until(() => phone.js(`document.querySelector(".pipe-heading .pipe-meta")?.innerText.includes("Scheduled") && document.querySelector(".pipe-decision")?.innerText.includes("Publish the digest?") && !document.querySelector(".pipe-start")`)), "and so does the run, which waits on your OK as any other");
  await phone.shot("pipeline-schedule-run-phone");
  assert.ok(await phone.click(".pipe-decision ab-box"));
  await phone.type("Publish");
  assert.ok(await phone.click(".pipe-decision [type=submit]"));
  assert.ok(await until(() => phone.js(`!!document.querySelector(".pipe-state.is-succeeded")`)), "The scheduled run ends");
  // The machine goes off in the middle of a start.
  const broken = "The start was interrupted.";
  await schedule({ last: { at: "2026-01-07T09:00:00.000Z", run: "none" } });
  await last("2026-01-07T09:00:00.000Z");
  await phone.go(digestHash);
  assert.ok(await phone.click('.pw-line--edit [data-step=""]'), "Start again on a phone");
  check(await until(async () => new RegExp(`Didn't start .+\\. ${broken} Next `).test(await panel(phone)) && await phone.js(`!!document.querySelector(".pw-starts .pipe-switch input:checked")`)), "a start that came to nothing says why, and the schedule stays on", await panel(phone));
  await phone.shot("pipeline-schedule-broken-phone");
  const missed = `${pipelines}?${query}&pipeline=${daily.id}`;
  await desktop.cdp("Page.bringToFront");
  await desktop.go("#/");
  const need = `[...document.querySelectorAll(".rail-need-row")].find((r) => r.innerText.includes("Flow didn’t start"))`;
  check(await until(() => desktop.js(`${need}?.innerText.includes("Daily digest") && ${need}.innerText.includes(${JSON.stringify(broken)}) && ${need}.hash === ${JSON.stringify(missed)}`)), "Needs you has the start that didn't happen, with a link to the pipeline", String(await desktop.js(`document.querySelector(".rail-need-row")?.outerHTML.slice(0, 900)`)));
  await desktop.shot("pipeline-schedule-needs");
  await overdue("2026-01-08T09:00:00.000Z");
  check(await until(() => desktop.js(`!${need}`)), "the next start takes it off Needs you");
  // One that was turned on before agentbook kept pipelines starts nothing: it had no version signed.
  db.prepare("update pipeline_schedules set pipeline = ?").run(daily.path);
  await schedule({ definition: undefined, last: undefined });
  const again = "Import the pipeline, then turn the schedule on again.";
  const from = `${missed.split("&pipeline=")[0]}&path=${encodeURIComponent(daily.path)}`;
  check(await until(() => desktop.js(`${need}?.innerText.includes("Daily digest") && ${need}.innerText.includes(${JSON.stringify(again)}) && ${need}.hash === ${JSON.stringify(from)}`)), "Needs you has a schedule from before that, and what to do", String(await desktop.js(`document.querySelector(".rail-need-row")?.outerHTML.slice(0, 900)`)));
  await desktop.js(`${need}.click()`);
  check(await until(() => desktop.js(`location.hash.includes("pipeline:${daily.id}") && !!document.querySelector(".pw-editor")`)), "which opens the pipeline that was imported from that file", String(await desktop.js("location.hash")));
  assert.ok(await desktop.click('.pw-line--edit [data-step=""]'), "Start once more");
  assert.ok(await desktop.click(".pw-starts .pipe-switch"), "On again");
  check(await until(async () => (await under(desktop, "")) === words9), "where the schedule is turned on again", await panel(desktop));
  await desktop.go("#/");
  check(await until(() => desktop.js(`!!document.querySelector(".rail-need-row") && !${need}`)), "and needs you no more", String(await desktop.js(`${need}?.innerText`)));
  // earlier() detached the successor from its thread. Publishing on the legacy page
  // leaves that thread asking, ahead of the missed start in the Inbox.
  assert.equal((await req("POST", `/api/threads/${encodeURIComponent(successor.thread)}/read`, { cookie, body: {} })).status, 200);
  await schedule({ last: { at: "2026-01-09T09:00:00.000Z", run: "none" } });
  assert.ok(await until(() => desktop.js(`(() => { const all = ${need} && [...document.querySelectorAll("button, a")].find((b) => b.innerText.trim() === "Open Inbox"); all?.click(); return !!all; })()`)), "Open Inbox");
  check(await until(() => desktop.js(`(() => { const card = document.querySelector(".inbox-card--top"); return card?.innerText.includes("Flow didn’t start") && card.innerText.includes(${JSON.stringify(broken)}) && card.querySelector(".inbox-card-dock a")?.innerText.trim() === "Open flow" && card.querySelector(".inbox-card-dock a").hash === ${JSON.stringify(missed)}; })()`)), "the Inbox has a start that didn't happen too", String(await desktop.js("location.hash + ' ' + (document.querySelector('.inbox-card--top')?.innerText || document.body.innerText).slice(0, 600)")));
  await desktop.shot("pipeline-schedule-inbox");
  // Deleted, and no machine starts any more.
  await phone.cdp("Page.bringToFront");
  await phone.go(digestHash);
  await press(phone, "More", ".pipe-machine");
  await press(phone, "Delete", ".pw-more");
  check((await text(phone, ".pipe-dialog")) === "Daily digest Deletes 1 version and 1 schedule. No undo. Delete" && await phone.js("document.documentElement.scrollWidth <= innerWidth"), "Delete says what goes with the pipeline", String(await text(phone, ".pipe-dialog")));
  await phone.shot("pipeline-delete-phone");
  await press(phone, "Delete", ".pipe-dialog");
  check(await until(() => phone.js(`location.hash === "${pipelines}" && document.querySelectorAll(".pw-item").length === 3 && !document.querySelector(".pipes").innerText.includes("Daily digest")`)) && await until(async () => !db.prepare("select 1 from pipeline_schedules").all().length), "and then the list is without that, and its machine has no schedule", String(await text(phone, ".pipes")));
  // One with a step in Full access: Run says which, and on a run's old page what the step made is shown where you approve.
  const drawn = digest("0 9 * * *", "herval", "agentbook");
  commitFactory(project, "drawn", { ...drawn, "workers/writer/worker.md": "---\nworkerRole: foreman\nx-agentbook-mode: full\n---\nYou draw." });
  const drawnHash = `${pipelines}?pipeline=${(await bring(ws.id))["Daily digest"].id}`;
  await desktop.cdp("Page.bringToFront");
  await desktop.go(drawnHash);
  await begin(desktop, ".pw-ehead", "slow drawing");
  check((await text(desktop, ".pipe-dialog .pw-full")) === "Full access Gather", "Run says which step has Full access", String(await text(desktop, ".pipe-dialog")));
  await desktop.shot("pipeline-full-run");
  await press(desktop, "Start", ".pipe-dialog");
  const drawnId = await opened();
  earlier(db, drawnId);
  const drawnRun = pageOf(drawnId);
  await desktop.go(drawnRun);
  const drawnThread = String(await until(async () => (await req("GET", `${endpoint}?view=run&${folder}&id=${drawnId}`, { cookie })).run?.post));
  const at = (name: string) => path.join(project, name);
  const svg = (w: number, h: number, fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/></svg>`;
  fs.writeFileSync(at("board.svg"), svg(1600, 900, "#999"));
  fs.writeFileSync(at("still.svg"), svg(540, 960, "#444"));
  fs.writeFileSync(at("cut.mp4"), "not really a video");
  fs.writeFileSync(at("notes.pdf"), "%PDF-1.4");
  const missing = await reportOn(drawnThread, drawnId, "gather", 1, { files: [at("board.svg"), at("gone.png")] });
  check(missing.status === 404 && /No file at .*gone\.png/.test(missing.error), "a file that isn't there is told of, and the step stays open", JSON.stringify(missing));
  const early = await reportOn(drawnThread, drawnId, "gather", 7, { files: [at("board.svg")] });
  check(early.status === 409, "nothing is kept of a report that isn't the step's", JSON.stringify(early));
  assert.equal((await reportOn(drawnThread, drawnId, "gather", 1, { files: ["cut.mp4", "board.svg", "still.svg", "notes.pdf"].map(at) })).status, 200);
  const shownFiles = (tab: typeof desktop) => tab.js(`(() => { const d = document.querySelector(".pipe-decision"); return d && [...d.querySelectorAll(".pipe-pics img")].map((i) => i.complete && i.naturalWidth).join() + " " + d.querySelectorAll("video[controls]").length + " " + [...d.querySelectorAll(".file b")].map((b) => b.innerText).join(); })()`);
  check(await until(async () => (await shownFiles(desktop)) === "1600,540 1 notes.pdf"), "the approval shows the pictures, the video and the rest", String(await shownFiles(desktop)));
  await desktop.shot("pipeline-files-approval");
  assert.ok(await desktop.click(".pipe-pics a:nth-child(2)"), "A picture");
  check(await until(() => desktop.js(`[...document.querySelectorAll("dialog[open] img")].some((i) => i.naturalWidth === 540)`)), "a picture opens in the viewer", String(await desktop.js(`document.querySelector("dialog[open]")?.outerHTML.slice(0, 400)`)));
  await phone.cdp("Page.bringToFront");
  await phone.go(drawnRun);
  check(await until(async () => (await shownFiles(phone)) === "1600,540 1 notes.pdf") && await phone.js("document.documentElement.scrollWidth <= innerWidth"), "and on a phone", String(await shownFiles(phone)));
  await phone.shot("pipeline-files-approval-phone");
  const otherCookie = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  const visitor = await openTab(otherCookie);
  await visitor.go(hash);
  check(await until(() => visitor.js(`!!document.querySelector("nav[aria-label=Profile]") &&
    !document.querySelector('nav[aria-label=Profile] a[href$="/pipelines"], .pipes') &&
    !performance.getEntriesByType("resource").some(r => /\\/api\\/(.+\\/)?pipelines/.test(r.name))`)), "opening someone else's profile never shows or fetches private pipelines");
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 400));
} catch (e) {
  check(false, "Pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
