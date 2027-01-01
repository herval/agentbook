#!/usr/bin/env node
// Change a pipeline on its row in a desktop browser and on a phone, save that as the next version, and run it. The
// repository it was imported from stays as it is.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { draftOf, type Draft } from "../plugin/shared/pipeline-draft.ts";
import type { PipelineRow, PipelineWhole } from "../plugin/shared/pipelines.ts";
import { commitFactory, digest, importAll, opinion, reviewCheckout } from "./harness-pipelines.ts";
import { sql } from "./harness-sql.ts";

let agent: ChildProcess;
let fake: string;
const app = await start("pipe-edit", 7732, 20, (home) => {
  fake = path.join(home, "fake-claude");
  fs.mkdirSync(fake);
  const sock = path.join(home, "codex.sock");
  const project = path.join(home, "dev", "app");
  reviewCheckout(project);
  commitFactory(project, "second-opinion", opinion("herval", "agentbook"));
  agent = spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, path.join(home, "codex.log"), project], { stdio: "ignore" });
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
  const git = commitFactory(project, "digest", digest("0 9 * * 1-5", "herval", "agentbook"));
  const said = (...args: string[]) => git(...args).toString().trim();
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const all = () => req("GET", "/api/pipelines", { cookie });
  const has = (f: (agents: { id: string; name: string }[]) => boolean) => until(async () => (await all()).workspaces?.[0].checkouts.some((s) => s.online && f(s.agents)));
  assert.ok(await has((agents) => ["codex", "claude"].every((id) => agents.some((a) => a.id === id))), "Machine registered with both agents");
  const ids = Object.fromEntries(Object.entries(await importAll((p, body) => req(body ? "POST" : "GET", p, { cookie, body }), ws.id)).map(([name, p]) => [name, p.id]));
  const base = `#/people/oscar/pipelines?workspace=${ws.id}`;
  const at = (name: string) => `#/people/oscar/pipelines?pipeline=${ids[name]}`;
  // As it's kept, whatever it's called since it was imported.
  const kept = async (name: string): Promise<PipelineWhole["pipeline"]> => (await req("GET", `/api/pipelines/${ids[name]}`, { cookie })).pipeline;
  const told = ({ definition: { graph } }: PipelineWhole["pipeline"], step: string) => graph.stages.find((s) => s.id === step)?.prompt;
  // Saved elsewhere, as from another tab.
  const elsewhere = async (name: string, prompt: string): Promise<PipelineWhole["pipeline"]> => {
    const { id, live, definition } = await kept(name);
    const draft: Draft = draftOf(definition);
    draft.steps[0].prompt = prompt;
    return (await req("POST", `/api/pipelines/${id}`, { cookie, body: { draft, was: live } })).pipeline;
  };

  const text = (tab: Tab, sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim()`) as Promise<string | undefined>;
  // The faces on the row, by name, and what's under each.
  const row = (tab: Tab, at = ".pw-line--edit") => tab.js(`[...document.querySelectorAll(${JSON.stringify(at)} + " [data-step]")].map((n) => n.querySelector(".pw-name").innerText).join(" > ")`) as Promise<string>;
  const under = (tab: Tab, step: string) => tab.js(`[...document.querySelectorAll('.pw-line--edit [data-step=${JSON.stringify(step)}] small')].map((n) => n.innerText.trim()).join(", ")`) as Promise<string>;
  const act = (tab: Tab, name: string) => tab.js(`(() => { const b = [...document.querySelectorAll(".pw-ehead .pw-acts button")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)}); return b ? (b.disabled ? "off" : "on") : null; })()`) as Promise<string | null>;
  // Nothing in the editor can be pressed while that saves.
  const press = async (tab: Tab, name: string, within = "body") => {
    const hit = await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(within)} + " :is(button, a)")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)} && !b.disabled && !b.closest("[inert]")); document.querySelectorAll("[data-hit]").forEach((x) => x.removeAttribute("data-hit")); b?.setAttribute("data-hit", ""); return !!b; })()`), 6000);
    assert.ok(hit && await tab.click("[data-hit]"), `${name} is there to press`);
  };
  const settings = async (tab: Tab, change: { agent?: string; effort?: string; mode?: string }) => {
    assert.ok(await tab.click(".step-options [data-pk] button"), "Settings chip");
    if (change.agent) {
      assert.ok(await tab.click('.run-menu [data-set="agent"]'), "Agent list");
      await press(tab, change.agent, ".pk-menu");
    }
    if (change.effort) await press(tab, change.effort, '.run-menu [data-set="effort"]');
    if (change.mode) await press(tab, change.mode, '.run-menu [data-set="mode"]');
    await tab.key("Escape");
  };
  const pick = async (tab: Tab, step: string) => assert.ok(await tab.click(`.pw-line--edit [data-step="${step}"]`), `The face ${step || "Start"}`);
  // The + on the way from one face to another, or after one that goes to the end ("check>").
  const add = async (tab: Tab, way: string, kind?: string) => {
    assert.ok(await tab.click(`[data-add="${way}"] .pw-add`), `+ on ${way}`);
    if (kind) await press(tab, kind, ".pw-addmenu");
  };
  const write = async (tab: Tab, box: string, words: string) => {
    assert.ok(await tab.click(`[data-f="${box}"]`), box);
    await tab.js(`document.activeElement.select()`);
    await tab.type(words);
  };
  // Where one of the step's routes goes, in its picker.
  const goes = async (tab: Tab, n: number, step: string) => {
    assert.ok(await tab.click(`[data-pk="to-${n}"] .pw-model`), `Route ${n}`);
    await press(tab, step, ".pk-menu");
  };
  const issue = (tab: Tab) => text(tab, ".pw-editor > .pipe-issue");
  const value = (tab: Tab, box: string) => tab.js(`document.querySelector('[data-f="${box}"]')?.value`) as Promise<string | undefined>;
  // The tab is looked at again, which reads its pipeline once more: how many reads there were.
  const reads = (tab: Tab) => tab.js(`performance.getEntriesByType("resource").filter((r) => /\\/api\\/pipelines\\/[^/]+$/.test(r.name)).length`) as Promise<number>;
  const back = async (tab: Tab) => {
    const had = await reads(tab);
    await tab.js(`Object.defineProperty(document, "hidden", { value: false, configurable: true }); document.dispatchEvent(new Event("visibilitychange"))`);
    return had;
  };
  const focus = (tab: Tab) => tab.js("document.activeElement?.dataset.f || null") as Promise<string | null>;
  const toast = (tab: Tab) => tab.js(`document.querySelector(".toast")?.innerText.trim() || ""`) as Promise<string>;
  const card = (name: string) => `document.querySelector('.pw-item:has([data-card="${name}"])')`;
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth") as Promise<boolean>;

  /* ---------- the list and one of them ---------- */
  const desktop = await openTab();
  await desktop.go(base);
  check(await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 3 && [...document.querySelectorAll(".pipe-tools a")].some((a) => a.innerText.trim() === "New pipeline")`)), "the list has each pipeline, and New pipeline");
  await desktop.js(`document.querySelectorAll(".pw-item h2 a").forEach((a) => (a.dataset.card = a.innerText.trim()))`);
  check(await desktop.js(`[...${card("Second opinion")}.querySelectorAll(".pw-name")].map((n) => n.innerText).join(" > ")`) === "Start > Write > Doubt" && await desktop.js(`!!${card("Second opinion")}.querySelector(".is-over")`), "each with its row of faces, the loop in it too");
  await desktop.shot("editor-list");
  await press(desktop, "Second opinion");
  check(await until(async () => (await row(desktop)) === "Start > Write > Doubt"), "one opens on its row", await row(desktop));
  check((await under(desktop, "draft")).startsWith("Codex") && /^Claude, Opus 5\.6/.test(await under(desktop, "check")), "which says who does each step, and on what", `${await under(desktop, "draft")} / ${await under(desktop, "check")}`);
  check((await act(desktop, "Undo")) === null && (await act(desktop, "Apply")) === "off" && (await act(desktop, "Run")) === "on", "with nothing to undo or save, ready to run");
  check(await desktop.js(`document.querySelectorAll("[data-add]").length`) === 3 && (await desktop.js(`document.querySelector('[data-f="name"]').value`)) === "Write", "a + on every way, and the first step's form under it");
  check(await desktop.js(`document.querySelector(".pw-when")?.innerText`) === "Something is wrong", "the loop says when it's taken");
  await desktop.shot("editor-open");

  /* ---------- a step and an approval ---------- */
  await add(desktop, "check>", "Agent");
  check(!(await text(desktop, ".pw-addmenu")) && (await row(desktop)) === "Start > Write > Doubt > New step", "an agent step can follow a conditional route", await row(desktop));
  await press(desktop, "Undo");
  await add(desktop, "draft>check");
  check(await until(async () => (await text(desktop, ".pw-addmenu")) === "Agent Code Approval"), "agent, Code or approval on any path", String(await text(desktop, ".pw-addmenu")));
  await desktop.shot("editor-plus");
  await press(desktop, "Agent", ".pw-addmenu");
  check((await row(desktop)) === "Start > Write > New step > Doubt" && (await focus(desktop)) === "name", "the step is on the row, its name ready to be typed", await row(desktop));
  await desktop.type("Look for sources");
  check((await row(desktop)).includes("Look for sources"), "which the row shows as it's typed", await row(desktop));
  await press(desktop, "Apply");
  check((await issue(desktop)) === "Look for sources has no instructions." && (await focus(desktop)) === "prompt", "Save goes to what's missing", String(await issue(desktop)));
  await desktop.shot("editor-missing");
  await desktop.type("Find where each claim comes from.");
  check(!(await issue(desktop)), "which is gone once it's there");
  await add(desktop, "step-1>check", "Approval");
  await write(desktop, "prompt", "Are the sources any good?");
  check((await row(desktop)) === "Start > Write > Look for sources > Approval > Doubt" && (await under(desktop, "step-2")) === "You", "an approval goes after it", await row(desktop));
  await press(desktop, "Undo");
  check((await row(desktop)).includes("Approval") && (await value(desktop, "prompt")) === "Continue?", "Undo takes back a question that was typed at once", await row(desktop));
  await press(desktop, "Undo");
  check(!(await row(desktop)).includes("Approval"), "and then the approval", await row(desktop));

  /* ---------- who does it ---------- */
  await pick(desktop, "step-1");
  await settings(desktop, { agent: "Claude", effort: "High", mode: "Full" });
  check(/^Claude, /.test(await under(desktop, "step-1")) && await desktop.js(`!!document.querySelector('[data-step="step-1"] .meter') && !!document.querySelector('[data-step="step-1"] .pw-lock')`), "another agent does the new step, with its effort and Full access on the row", await under(desktop, "step-1"));
  await desktop.shot("editor-agent");
  await press(desktop, "Undo");
  check(await desktop.js(`!document.querySelector('[data-step="step-1"] .pw-lock')`), "each of them can be taken back");

  /* ---------- routes ---------- */
  await pick(desktop, "draft");
  await goes(desktop, 0, "Doubt");
  check((await issue(desktop)) === "Nothing leads to Look for sources." && (await act(desktop, "Apply")) === "off" && (await act(desktop, "Run")) === null, "a step nothing leads to keeps Save off, and says why", String(await issue(desktop)));
  await desktop.shot("editor-lost");
  await press(desktop, "Add route");
  check((await focus(desktop)) === "when-1", "a second route asks when");
  await goes(desktop, 1, "Look for sources");
  check(!(await issue(desktop)), "and leads there", String(await issue(desktop)));
  await press(desktop, "Apply");
  check(/has a route with no condition/.test(String(await issue(desktop))) && (await focus(desktop)) === "when-0", "each needs its condition", String(await issue(desktop)));
  await desktop.type("The answer names its sources");
  await write(desktop, "when-1", "The answer names no source");
  check((await desktop.js(`[...document.querySelectorAll(".pw-when")].map((x) => x.title).sort().join()`)) === "Something is wrong,The answer names its sources", "which the row says on the way that leaves the line", String(await desktop.js(`[...document.querySelectorAll(".pw-when")].map((x) => x.title).join()`)));
  await pick(desktop, "check");
  assert.ok(await desktop.click('.pw-when[title="The answer names its sources"]'), "A condition");
  check((await focus(desktop)) === "when-0" && await fits(desktop), "and goes to its box");
  await desktop.shot("editor-routes");

  /* ---------- Start ---------- */
  await pick(desktop, "");
  await press(desktop, "Weekdays");
  await write(desktop, "input", "Every question since the last run.");
  await write(desktop, "inputs", "A question");
  check((await under(desktop, "")) === "Weekdays at 09:00" && await desktop.js(`document.querySelector(".pw-on-here input").checked`), "Start takes a schedule, which is on once it's saved", await under(desktop, ""));
  await desktop.shot("editor-start");

  /* ---------- left and come back to, and saved ---------- */
  await desktop.go(base);
  await press(desktop, "Keep editing");
  const four = "Start > Write > Look for sources > Doubt";
  check(await until(async () => (await row(desktop)) === four) && (await act(desktop, "Apply")) === "on", "an edit that isn't finished is kept, with what it changed", await row(desktop));
  await press(desktop, "Undo");
  check((await row(desktop)) === "Start > Write > Doubt" && (await act(desktop, "Apply")) === "off", "one Undo takes all of it back", await row(desktop));
  await desktop.go(base);
  await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 3`));
  check(!(await desktop.js(`[...document.querySelectorAll(".pw-item a")].some((a) => a.innerText.trim() === "Keep editing")`)), "and nothing is kept of it then");
  await desktop.go(at("Second opinion"));
  await until(async () => (await row(desktop)) === "Start > Write > Doubt");
  await add(desktop, "draft>check", "Agent");
  await desktop.type("Look for sources");
  await write(desktop, "prompt", "Find where each claim comes from.");
  await settings(desktop, { agent: "Claude", effort: "High", mode: "Auto" });
  await pick(desktop, "");
  await press(desktop, "Weekdays");
  await write(desktop, "inputs", "A question");
  const before = said("rev-parse", "HEAD");
  await press(desktop, "Apply");
  check(await until(async () => (await toast(desktop)) === "Saved as v2."), "Save says which version that made", await toast(desktop) || String(await issue(desktop)));
  await desktop.shot("editor-saved");
  const made = await kept("Second opinion");
  const added = made.definition.graph.stages.find((x) => x.id === "step-1");
  const worker = made.definition.team.find((w) => w.id === added?.worker);
  check(made.v === 2 && made.versions === 2 && added?.name === "Look for sources" && added.prompt === "Find where each claim comes from." && made.asks === "A question", "with what was changed", JSON.stringify(made.definition.graph));
  check(worker?.harness === "claude-code" && worker.effort === "high" && worker.mode === "auto", "and who does the new step, with what effort and access", JSON.stringify(worker));
  check(said("rev-parse", "HEAD") === before && said("status", "--porcelain") === "", "and the repository stays as it is");
  check(await until(async () => (await act(desktop, "Apply")) === "off" && (await act(desktop, "Undo")) === null) && (await row(desktop)) === four, "the editor stays where it was, with nothing left to save", await row(desktop));
  const on = async (name: string) => (await kept(name)).on.map((x) => `${x.automation} v${x.v}`).join();
  check(await until(async () => (await on("Second opinion")) === "schedule-1 v2") && await until(async () => /Runs on work Next /.test(String(await text(desktop, ".pw-starts"))) && await desktop.js(`document.querySelector(".pw-starts input[role=switch]").checked`)), "and its schedule is on, with that version", `${await on("Second opinion")} ${await text(desktop, ".pw-starts")}`);
  assert.ok(await desktop.click(".pw-starts .switch"), "Its switch");
  check(await until(async () => !(await on("Second opinion"))) && (await act(desktop, "Apply")) === "off", "until its switch turns it off, with nothing to save for that");

  /* ---------- taken out ---------- */
  await pick(desktop, "step-1");
  await press(desktop, "Duplicate");
  check((await row(desktop)) === "Start > Write > Look for sources > Look for sources copy > Doubt", "a copy goes right after", await row(desktop));
  await press(desktop, "Remove", ".pw-form");
  await pick(desktop, "step-1");
  await press(desktop, "Remove", ".pw-form");
  check((await row(desktop)) === "Start > Write > Doubt", "a step that goes leaves the way through it", await row(desktop));
  for (let i = 0; i < 3; i++) await press(desktop, "Undo");
  check((await row(desktop)) === four && (await act(desktop, "Apply")) === "off", "and comes back", await row(desktop));

  /* ---------- a version saved elsewhere ---------- */
  const conflict = async (prompt: string) => {
    await write(desktop, "flow", "A second opinion");
    const { v } = await elsewhere("Second opinion", prompt);
    await press(desktop, "Apply");
    return until(async () => (await issue(desktop)) === `v${v} changed Second opinion. Save anyway`);
  };
  check(await conflict("Write a short answer."), "a version saved meanwhile isn't gone over unasked", String(await issue(desktop)));
  await desktop.shot("editor-stale");
  await press(desktop, "Undo");
  await pick(desktop, "draft");
  check(await until(async () => (await value(desktop, "prompt")) === "Write a short answer.") && !(await issue(desktop)) && (await act(desktop, "Apply")) === "off", "with this edit undone, that one shows", `${await value(desktop, "prompt")} ${await issue(desktop)}`);
  assert.ok(await conflict("Write a long answer."), String(await issue(desktop)));
  await press(desktop, "Save anyway");
  const over = await until(async () => { const x = await kept("Second opinion"); return x.name === "A second opinion" && x; });
  check(over && told(over, "draft") === "Write a short answer." && over.versions === 5, "Save anyway does, and that one is still among the versions", JSON.stringify(over).slice(0, 700));

  /* ---------- a new one, run as it's saved ---------- */
  await desktop.go(base);
  await press(desktop, "New pipeline");
  check(await until(() => desktop.js(`document.querySelectorAll(".pe-tpls button").length === 6`)), "a new pipeline starts from one of six");
  await sleep(300);
  await desktop.shot("editor-new");
  assert.ok(await desktop.js(`(() => { const b = [...document.querySelectorAll(".pe-tpls button")].find((b) => b.innerText.includes("Plan a feature")); b?.setAttribute("data-tpl", ""); return !!b; })()`) && await desktop.click("[data-tpl]"), "Plan a feature");
  check(await until(async () => (await row(desktop)) === "Start > Read the code > Write the plan > Plan > Split the work" && (await focus(desktop)) === "flow"), "its steps are on the row, its name ready to be typed", await row(desktop));
  await desktop.js(`document.activeElement.select()`);
  await desktop.type("Plan it: twice!");
  await press(desktop, "Run", ".pw-ehead");
  check(await until(() => desktop.js(`document.activeElement?.closest("dialog") && document.activeElement.matches("textarea")`)) && await desktop.js(`document.querySelector(".pipe-dialog .pw-foot .btn").innerText.trim()`) === "Save and start", "Run says that it saves first");
  await desktop.type("A darker dark mode. Go slow.");
  await desktop.shot("editor-run");
  await press(desktop, "Save and start", ".pipe-dialog");
  check(await until(() => desktop.js(`location.hash.startsWith("#/threads/") && document.querySelector(".post-title")?.innerText === "A darker dark mode. Go slow."`)), "and then the run's thread is there", String(await desktop.js("location.hash")));
  const listed: PipelineRow[] = (await all()).pipelines;
  check(listed.some((x) => x.name === "Plan it: twice!" && x.v === 1 && !x.path && x.last), "of the pipeline as it was saved", JSON.stringify(listed.map((x) => [x.name, x.v])));
  await desktop.shot("editor-started");
  await press(desktop, "Stop", ".pw-top");
  await until(() => desktop.js(`!!document.querySelector(".pw-top .is-stopped")`));
  await press(desktop, "Edit", ".pw-top");
  check(await until(async () => (await desktop.js(`document.querySelector('[data-f="flow"]')?.value`)) === "Plan it: twice!" && (await act(desktop, "Apply")) === "off"), "Edit on the thread opens its pipeline");

  /* ---------- asked of an agent ---------- */
  await desktop.go(at("Daily digest"));
  const whole = "Start > Gather > Publish";
  check(await until(async () => (await row(desktop)) === whole), "the digest is in its editor", await row(desktop));
  const asked = (words: string) => desktop.click(".pw-askbox ab-box").then(() => desktop.type(words)).then(() => press(desktop, "Send", ".pw-askbox"));
  const did = () => text(desktop, ".pw-did");
  const starts = () => (fs.existsSync(path.join(fake, "calls.jsonl")) ? fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c) => c.args.includes("--bg") && c.args[0].startsWith("Edit "));
  fs.writeFileSync(path.join(fake, "next.txt"), "sess-edit");
  await asked("Check the facts before I publish");
  check(await until(async () => (await did()) === "Working Stop") && await desktop.js(`!!document.querySelector(".pw-band--edit").closest("[inert]") && !!document.querySelector(".pw-askbox ab-box").closest("[inert]")`), "while an agent is at it, the row and the box wait", String(await did()));
  const begun = await until(async () => starts()[0]);
  assert.ok(begun, "Claude Code started");
  assert.ok(begun.args[0].startsWith("Edit Daily digest\n\nCheck the facts before I publish") && begun.args.includes("plan"), "The request, in Plan mode");
  const ask = /"ask": "([^"]+)"/.exec(begun.args[0])[1];
  await hello({ proc: "box-edit", label: "heron", session_id: "sess-edit", launch: begun.env.AGENTBOOK_LAUNCH_ID });
  await req("POST", "/api/procs/box-edit/status", { body: { state: "working", turn: "start" } });
  check(await until(() => desktop.js(`!!document.querySelector('.pw-did a[href*="#/threads/"]')`)), "Working opens the agent's thread");
  const post = String(await desktop.js(`decodeURIComponent(document.querySelector(".pw-did a").hash.split("/").pop())`));
  await desktop.shot("editor-asked");
  // Another version is saved elsewhere meanwhile, and a look back at the tab reads that one.
  const meanwhile = await elsewhere("Daily digest", "Gather today's news.");
  const had = await back(desktop);
  assert.ok(await until(async () => (await reads(desktop)) > had), "The pipeline is read again");
  await sleep(100);
  const handed = await req("POST", "/api/procs/box-edit/pipeline-edit", { body: { ask, workflow: { steps: [
    { id: "gather", gates: [], to: "facts" },
    { id: "facts", name: "Check the facts", harness: "claude-code", prompt: "Look each claim up.", gates: [{ id: "gather/Publish" }], to: "end" },
  ] } } });
  assert.equal(handed.status, 200, handed.text);
  check(await until(async () => (await row(desktop)) === "Start > Gather > Check the facts > Publish"), "what came back is on the row", await row(desktop));
  check((await did()) === "Added Check the facts after Gather Undo" && (await act(desktop, "Apply")) === "on", "with what was done, to be saved or not", String(await did()));
  await desktop.shot("editor-answered");
  await press(desktop, "Apply");
  check(await until(async () => (await issue(desktop)) === `v${meanwhile.v} changed Daily digest. Save anyway`) && (await kept("Daily digest")).v === meanwhile.v, "which doesn't undo what was saved meanwhile", String(await issue(desktop)));
  await press(desktop, "Undo", ".pw-did");
  check((await row(desktop)) === whole && !(await did()), "one Undo takes all of that back", `${await row(desktop)} ${await did()}`);
  check(await until(async () => (await value(desktop, "prompt")) === "Gather today's news.") && !(await issue(desktop)) && (await act(desktop, "Apply")) === "off", "and shows what was saved", `${await value(desktop, "prompt")} ${await issue(desktop)}`);
  await req("POST", "/api/procs/box-edit/status", { body: { state: "idle", turn: "end" } });
  await asked("Only on Mondays");
  await until(async () => (await did()) === "Working Stop");
  await press(desktop, "Stop", ".pw-did");
  check(await until(async () => !(await did())) && (await desktop.js(`document.querySelector(".pw-askbox ab-box").value`)) === "Only on Mondays" && (await row(desktop)) === whole, "Stop leaves the row as it was, and the words to send again", String(await did()));
  check(starts().length === 1, "the next request goes to the same thread", String(starts().length));
  await press(desktop, "Flows", ".crumbs");
  check(await until(async () => (await req("GET", `/api/sessions/${encodeURIComponent(post)}`, { cookie })).archived === true), "left with nothing changed, the agent's thread is archived");

  /* ---------- on a machine with an older agentbook-cli ---------- */
  const old = await openTab();
  // The server says which one is.
  await old.cdp("Page.enable");
  await old.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const real = window.fetch;
    window.fetch = async (url, opts) => {
      const r = await real(url, opts);
      if (!String(url).includes("/api/pipelines")) return r;
      const v = await r.json();
      for (const x of [v, ...(v.workspaces || [])]) for (const s of x.checkouts || []) s.older = true;
      return new Response(JSON.stringify(v), { status: r.status });
    };
  })()` });
  const update = "Update agentbook-cli on work.";
  await old.go(at("Second opinion"));
  await until(async () => (await row(old)) === four);
  await press(old, "Run", ".pw-ehead");
  check(await until(async () => (await text(old, ".pipe-dialog .pipe-error")) === update) && await old.js(`document.querySelector(".pipe-dialog [type=submit]").disabled`), "nothing runs there, and Run says what to update", String(await text(old, ".pipe-dialog")));
  await old.shot("older-run");
  await press(old, "Close", ".pipe-dialog");
  await pick(old, "");
  check((await text(old, ".pw-starts"))?.includes(update) && await old.js(`document.querySelector(".pw-starts .pipe-switch input").disabled`), "nor by a schedule", String(await text(old, ".pw-starts")));
  await pick(old, "draft");
  await write(old, "prompt", "Write the answer in English.");
  await press(old, "Apply");
  check(await until(async () => told(await kept("Second opinion"), "draft") === "Write the answer in English.") && await until(async () => (await toast(old)) === "Saved as v6."), "but a change is saved as anywhere", await toast(old));

  /* ---------- on a phone ---------- */
  const phone = await openTab(cookie, 390, 844);
  await phone.go(base);
  await until(() => phone.js(`document.querySelectorAll(".pw-item").length === 4`));
  check(await fits(phone), "the list fits a phone");
  await phone.shot("phone-list");
  await phone.go(at("Review a change"));
  check(await until(async () => (await row(phone)).startsWith("Start > Inspect the diff > Verify findings")) && await fits(phone), "and so does the editor", await row(phone));
  await phone.shot("phone-editor");
  await add(phone, "verify>verify/0");
  await phone.shot("phone-plus");
  await press(phone, "Agent", ".pw-addmenu");
  check((await focus(phone)) === "name" && await fits(phone), "a new step's name is ready to be typed");
  await phone.type("Run the tests in your head");
  await settings(phone, { mode: "Full" });
  check(await phone.js(`!!document.querySelector('[data-step="step-1"] .pw-lock')`) && await fits(phone), "its access is a tap away");
  await phone.shot("phone-step");
  await pick(phone, "");
  await press(phone, "Weekly");
  await phone.shot("phone-start");
  check(await fits(phone), "the schedule fits");
  const small = `[...document.querySelectorAll(".pw-editor :is(input, textarea, select, ab-box), .pipe-dialog textarea")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.outerHTML.slice(0, 80)).join("\\n")`;
  check(!(await phone.js(small)), "no box is one Safari would zoom in on", String(await phone.js(small)));
  await press(phone, "Back");
  check(await until(() => phone.js(`document.querySelectorAll(".pw-item").length === 4`)), "Back goes to the list");
  await phone.go(base + "&view=new");
  await until(() => phone.js(`document.querySelectorAll(".pe-tpls button").length === 6`));
  await sleep(300);
  check(await fits(phone), "New fits a phone");
  await phone.shot("phone-new");

  /* ---------- a machine that takes its time, with two Claudes ---------- */
  fs.mkdirSync(path.join(app.HOME, "claude-work"));
  assert.equal((await req("POST", "/api/agents", { cookie, body: { machine: "work", kind: "claude-code", name: "Claude Work", config_dir: path.join(app.HOME, "claude-work") } })).status, 200);
  assert.ok(await has((agents) => agents.some((a) => a.name === "Claude Work")), "Another Claude");
  const far = await openTab();
  // How late the page hears each answer, and how many it waits for.
  await far.cdp("Page.enable");
  await far.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const real = window.fetch;
    window.late = { read: 0, save: 0, open: 0 };
    window.fetch = async (url, opts) => {
      const mine = String(url).includes("/pipelines");
      const ms = !mine ? 0 : opts?.method !== "POST" ? window.late.read : /\\/api\\/pipelines(\\/[^/]+)?$/.test(String(url)) ? window.late.save : 0;
      window.late.open += Number(mine);
      try {
        const r = await real(url, opts);
        if (ms) await new Promise((done) => setTimeout(done, ms));
        return r;
      } finally {
        window.late.open -= Number(mine);
      }
    };
  })()` });
  const late = (more: object) => far.js(`Object.assign(window.late, ${JSON.stringify(more)})`);
  const heard = () => until(() => far.js("window.late.open === 0"), 8000);
  const saved = async (tab: Tab, words: string) => until(async () => {
    const p = await kept("Second opinion");
    return [p.name, told(p, "draft")].includes(words) && (await toast(tab)) === `Saved as v${p.v}.`;
  }, 8000);
  await far.go(at("Second opinion"));
  await until(async () => (await row(far)) === four);
  // A look back at the tab reads the pipeline once more. That's heard before what a Save then reads, or long after.
  for (const [words, before, after] of [["Answer in two lines.", 700, 700], ["Answer in three lines.", 1500, 0]] as const) {
    await write(far, "prompt", words);
    // All that its box shows from here on.
    await far.js(`window.shown = new Set(); window.look = setInterval(() => window.shown.add(document.querySelector('[data-f="prompt"]')?.value), 10)`);
    await late({ read: before });
    await back(far);
    await sleep(200);
    await late({ read: after });
    await press(far, "Apply");
    assert.ok(await saved(far, words), await toast(far));
    await heard();
    await sleep(100);
    const shown = await far.js("clearInterval(window.look), [...window.shown].join(' | ')");
    check(shown === words && (await act(far, "Apply")) === "off" && (await act(far, "Undo")) === null, "a read from before a Save doesn't bring back what was there", String(shown));
  }

  await late({ read: 0, save: 900 });
  await write(far, "flow", "Two opinions");
  await press(far, "Apply");
  await press(far, "Flows", ".crumbs");
  assert.ok(await until(() => far.js(`document.querySelectorAll(".flow-entry").length === 4`)), "The list");
  check(await saved(far, "Two opinions"), "a Save goes on once its page is left", await toast(far));
  const opinions = () => far.js(`[...document.querySelectorAll(".flow-title strong")].map((x) => x.innerText).filter((x) => /opinion/.test(x)).join()`) as Promise<string>;
  check(await until(async () => (await opinions()) === "Two opinions"), "the Flows list has the saved name", await opinions());
  assert.ok(await far.click(`.flow-entry[data-flow="pipeline:${ids["Second opinion"]}"] a.flow-title`));
  await until(async () => (await row(far)) === four);
  await late({ save: 0 });
  await write(far, "flow", "Three opinions");
  await press(far, "Apply");
  check(await saved(far, "Three opinions") && !(await issue(far)), "nor is the next one in the way of that", String(await issue(far)));

  await far.go(base + "&view=new");
  await until(() => far.js(`document.querySelectorAll(".pe-tpls button").length === 6`));
  assert.ok(await far.js(`(() => { const b = [...document.querySelectorAll(".pe-tpls button")].find((b) => b.innerText.includes("Plan a feature")); b?.setAttribute("data-tpl", ""); return !!b; })()`) && await far.click("[data-tpl]"), "Plan a feature");
  assert.ok(await until(async () => (await focus(far)) === "flow"), "Its name");
  await far.js("document.activeElement.select()");
  await far.type("Plan ahead");
  await late({ save: 900 });
  await press(far, "Apply");
  await press(far, "Flows", ".crumbs");
  await until(async () => (await toast(far)) === "Saved." && (await all()).pipelines.some((x) => x.name === "Plan ahead"), 8000);
  await heard();
  await sleep(200);
  check(await far.js(`document.querySelectorAll(".flow-entry").length === 5 && !location.hash.includes("pipeline=")`), "a new one that's saved doesn't take you back to its page", String(await far.js("location.hash")));

  // A schedule starts the version that's saved, on the agents that one has.
  const db = sql(path.join(app.HOME, "storage.db"));
  const signed = () => JSON.parse(String(db.prepare("select data from pipeline_schedules where automation = 'morning'").get()?.data || "null"));
  await far.go(at("Daily digest"));
  await until(async () => (await row(far)) === whole);
  await pick(far, "gather");
  await settings(far, { agent: "Claude" });
  await pick(far, "");
  assert.ok(await far.click(".pw-starts .switch"), "Its switch");
  check(await until(async () => signed()?.agents.gather === "codex" && signed().v === meanwhile.v), "a schedule turned on with an edit that isn't saved goes by what is", JSON.stringify(signed()));

  // Which Claude does a step is the machine's own, and makes no version.
  await far.go(at("Second opinion"));
  await until(async () => (await row(far)) === four);
  await pick(far, "check");
  const { v: last } = await kept("Second opinion");
  await settings(far, { agent: "Claude Work" });
  await press(far, "Apply");
  check(await until(async () => (await toast(far)) === "Saved.") && (await kept("Second opinion")).v === last, "another Claude for a step is saved without a version", await toast(far));
  const { picks } = await kept("Second opinion");
  check(/^claude-code-/.test(picks?.work?.check || ""), "and kept for the machine", JSON.stringify(picks));
  // The step is Codex's in the next version, where that pick has no say.
  const { id: opinionId, live, definition, generation } = await kept("Second opinion");
  const others: Draft = draftOf(definition);
  Object.assign(others.steps.find((s) => s.id === "check"), { harness: "codex", model: "", effort: "" });
  if (generation) assert.equal((await req("POST", `/api/pipelines/${opinionId}`, { cookie, body: { draft: others, was: live } })).status, 409);
  const switched = await req("POST", `/api/pipelines/${opinionId}`, { cookie, body: { flows: true, generation, draft: others, was: live } });
  assert.equal(switched.pipeline?.v, last + 1, switched.error);
  await far.go(base);
  await until(() => far.js(`document.querySelectorAll(".pw-item").length === 5`));
  await far.go(at("Second opinion"));
  await until(async () => (await under(far, "check")).startsWith("Codex"));
  await press(far, "Run", ".pw-ehead");
  check(await until(() => far.js(`document.querySelector(".pipe-dialog [type=submit]")?.disabled === false`)) && !(await text(far, ".pipe-dialog .pipe-error")), "a Claude that was picked isn't in the way once Codex does the step", await text(far, ".pipe-dialog"));
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 900));
} catch (e) {
  check(false, "Editing pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
