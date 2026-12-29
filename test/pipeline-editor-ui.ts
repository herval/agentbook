#!/usr/bin/env node
// Change a pipeline on its row in a desktop browser and on a phone, save it, run it, and find the commit in the repository.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { commitFactory, digest, opinion, reviewCheckout } from "./harness-pipelines.ts";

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
  const branch = said("symbolic-ref", "--short", "HEAD");
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const source = await until(async () => (await req("GET", endpoint, { cookie })).checkouts?.find((s) => s.online && ["codex", "claude"].every((id) => s.agents.some((a) => a.id === id))));
  assert.ok(source, "Machine registered with both agents");
  const base = `#/people/oscar/pipelines?workspace=${ws.id}&machine=work&folder=${source.folder}`;
  const file = (name: string) => `.agents/pipelines/${name}/factory.yaml`;
  const at = (name: string) => `${base}&path=${encodeURIComponent(file(name))}`;
  const yaml = (name: string) => said("show", `HEAD:${file(name)}`);
  const read = async (view: string, more = "") => req("GET", `${endpoint}?view=${view}&machine=work&folder=${source.folder}${more}`, { cookie });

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
  const reads = (tab: Tab) => tab.js(`performance.getEntriesByType("resource").filter((r) => r.name.includes("view=definition")).length`) as Promise<number>;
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
  check((await act(desktop, "Undo")) === null && (await act(desktop, "Save")) === "off" && (await act(desktop, "Run")) === "on", "with nothing to undo or save, ready to run");
  check(await desktop.js(`document.querySelectorAll("[data-add]").length`) === 3 && (await desktop.js(`document.querySelector('[data-f="name"]').value`)) === "Write", "a + on every way, and the first step's form under it");
  check(await desktop.js(`document.querySelector(".pw-when")?.innerText`) === "Something is wrong", "the loop says when it's taken");
  await desktop.shot("editor-open");

  /* ---------- a step and an approval ---------- */
  await add(desktop, "check>");
  check(!(await text(desktop, ".pw-addmenu")) && (await row(desktop)) === "Start > Write > Doubt > New step", "a way that's one of several takes only a step", await row(desktop));
  await press(desktop, "Undo");
  await add(desktop, "draft>check");
  check(await until(async () => (await text(desktop, ".pw-addmenu")) === "Step Approval"), "one that's always taken, a step or an approval", String(await text(desktop, ".pw-addmenu")));
  await desktop.shot("editor-plus");
  await press(desktop, "Step", ".pw-addmenu");
  check((await row(desktop)) === "Start > Write > New step > Doubt" && (await focus(desktop)) === "name", "the step is on the row, its name ready to be typed", await row(desktop));
  await desktop.type("Look for sources");
  check((await row(desktop)).includes("Look for sources"), "which the row shows as it's typed", await row(desktop));
  await press(desktop, "Save");
  check((await issue(desktop)) === "Look for sources has no instructions." && (await focus(desktop)) === "prompt", "Save goes to what's missing", String(await issue(desktop)));
  await desktop.shot("editor-missing");
  await desktop.type("Find where each claim comes from.");
  check(!(await issue(desktop)), "which is gone once it's there");
  await add(desktop, "step-1>check", "Approval");
  await desktop.type("Are the sources any good?");
  check((await row(desktop)) === "Start > Write > Look for sources > Approval > Doubt" && (await under(desktop, "step-1/0")) === "You", "an approval goes after it", await row(desktop));
  await press(desktop, "Undo");
  check((await row(desktop)).includes("Approval") && !(await desktop.js(`document.querySelector('[data-f="prompt"]').value`)), "Undo takes back a question that was typed at once", await row(desktop));
  await press(desktop, "Undo");
  check(!(await row(desktop)).includes("Approval"), "and then the approval", await row(desktop));

  /* ---------- who does it ---------- */
  await pick(desktop, "step-1");
  await press(desktop, "Claude", ".pw-agents");
  await press(desktop, "High", ".pw-side");
  await press(desktop, "Full", ".pw-side");
  check(/^Claude, /.test(await under(desktop, "step-1")) && await desktop.js(`!!document.querySelector('[data-step="step-1"] .meter') && !!document.querySelector('[data-step="step-1"] .pw-lock')`), "another agent does the new step, with its effort and Full access on the row", await under(desktop, "step-1"));
  await desktop.shot("editor-agent");
  await press(desktop, "Undo");
  check(await desktop.js(`!document.querySelector('[data-step="step-1"] .pw-lock')`), "each of them can be taken back");

  /* ---------- routes ---------- */
  await pick(desktop, "draft");
  await goes(desktop, 0, "Doubt");
  check((await issue(desktop)) === "Nothing leads to Look for sources." && (await act(desktop, "Save")) === "off" && (await act(desktop, "Run")) === null, "a step nothing leads to keeps Save off, and says why", String(await issue(desktop)));
  await desktop.shot("editor-lost");
  await press(desktop, "Add route");
  check((await focus(desktop)) === "when-1", "a second route asks when");
  await goes(desktop, 1, "Look for sources");
  check(!(await issue(desktop)), "and leads there", String(await issue(desktop)));
  await press(desktop, "Save");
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
  check(await until(async () => (await row(desktop)) === four) && (await act(desktop, "Save")) === "on", "an edit that isn't finished is kept, with what it changed", await row(desktop));
  await press(desktop, "Undo");
  check((await row(desktop)) === "Start > Write > Doubt" && (await act(desktop, "Save")) === "off", "one Undo takes all of it back", await row(desktop));
  await desktop.go(base);
  await until(() => desktop.js(`document.querySelectorAll(".pw-item").length === 3`));
  check(!(await desktop.js(`[...document.querySelectorAll(".pw-item a")].some((a) => a.innerText.trim() === "Keep editing")`)), "and nothing is kept of it then");
  await desktop.go(at("second-opinion"));
  await until(async () => (await row(desktop)) === "Start > Write > Doubt");
  await add(desktop, "draft>check", "Step");
  await desktop.type("Look for sources");
  await write(desktop, "prompt", "Find where each claim comes from.");
  await press(desktop, "Claude", ".pw-agents");
  await press(desktop, "High", ".pw-side");
  await press(desktop, "Auto", ".pw-side");
  await pick(desktop, "");
  await press(desktop, "Weekdays");
  await write(desktop, "inputs", "A question");
  const before = said("rev-parse", "HEAD");
  await press(desktop, "Save");
  check(await until(async () => (await toast(desktop)).startsWith("Committed ")), "Save says so", await toast(desktop) || String(await issue(desktop)));
  await desktop.shot("editor-saved");
  check(said("rev-parse", "HEAD~1") === before && (await toast(desktop)) === `Committed ${said("rev-parse", "HEAD").slice(0, 8)} to ${branch}.`, "with the commit it made on the branch", await toast(desktop));
  const kept = yaml("second-opinion");
  check(said("log", "-1", "--format=%s") === "Edit pipeline: Second opinion" && /step-1:\n\s+displayName: Look for sources\n\s+worker: worker-1\n\s+prompt: Find where each claim comes from\./.test(kept) && /inputs: A question/.test(kept) && said("status", "--porcelain") === "", "of the pipeline's own files", said("show", "--stat") + kept);
  const worker = said("show", "HEAD:.agents/pipelines/second-opinion/workers/worker-1/worker.md");
  check(/type: claude-code/.test(worker) && /reasoningLevel: high/.test(worker) && /x-agentbook-mode: auto/.test(worker), "which say who does the new step, with what effort and access", worker);
  check(await until(async () => (await act(desktop, "Save")) === "off" && (await act(desktop, "Undo")) === null) && (await row(desktop)) === four, "the editor stays where it was, with nothing left to save", await row(desktop));
  const schedules = async (name: string) => (await read("definition", `&path=${encodeURIComponent(file(name))}`)).schedules || {};
  check(Object.keys(await schedules("second-opinion")).join() === "schedule-1" && await until(async () => /Runs on work Next /.test(String(await text(desktop, ".pw-starts"))) && await desktop.js(`document.querySelector(".pw-starts input[role=switch]").checked`)), "and its schedule is on", `${JSON.stringify(await schedules("second-opinion"))} ${await text(desktop, ".pw-starts")}`);
  assert.ok(await desktop.click(".pw-starts .switch"), "Its switch");
  check(await until(async () => !Object.keys(await schedules("second-opinion")).length) && (await act(desktop, "Save")) === "off", "until its switch turns it off, with nothing to save for that");

  /* ---------- taken out ---------- */
  await pick(desktop, "step-1");
  await press(desktop, "Duplicate");
  check((await row(desktop)) === "Start > Write > Look for sources > Look for sources copy > Doubt", "a copy goes right after", await row(desktop));
  await press(desktop, "Remove", ".pw-form");
  await pick(desktop, "step-1");
  await press(desktop, "Remove", ".pw-form");
  check((await row(desktop)) === "Start > Write > Doubt", "a step that goes leaves the way through it", await row(desktop));
  for (let i = 0; i < 3; i++) await press(desktop, "Undo");
  check((await row(desktop)) === four && (await act(desktop, "Save")) === "off", "and comes back", await row(desktop));

  /* ---------- somebody else's commit ---------- */
  const conflict = async (from: string, to: string) => {
    await write(desktop, "flow", "A second opinion");
    commitFactory(project, "second-opinion", { "factory.yaml": yaml("second-opinion").replace(from, to) });
    await press(desktop, "Save");
    return until(async () => (await issue(desktop)) === `Commit ${said("rev-parse", "HEAD").slice(0, 8)} changed Second opinion. Overwrite`);
  };
  check(await conflict("Write the answer.", "Write a short answer."), "a commit made meanwhile isn't written over unasked", String(await issue(desktop)));
  await desktop.shot("editor-stale");
  await press(desktop, "Undo");
  await pick(desktop, "draft");
  check(await until(async () => (await value(desktop, "prompt")) === "Write a short answer.") && !(await issue(desktop)) && (await act(desktop, "Save")) === "off", "with this edit undone, that one shows", `${await value(desktop, "prompt")} ${await issue(desktop)}`);
  assert.ok(await conflict("Write a short answer.", "Write a long answer."), String(await issue(desktop)));
  await press(desktop, "Overwrite");
  check(await until(async () => yaml("second-opinion").includes("name: A second opinion") && yaml("second-opinion").includes("prompt: Write a short answer.")), "Overwrite does", yaml("second-opinion").slice(0, 700));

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
  check(said("log", "-1", "--format=%s") === "Add pipeline: Plan it: twice!" && yaml("plan-it-twice").includes('name: "Plan it: twice!"'), "of the pipeline as it was saved, in a folder of its own", said("log", "-1", "--format=%s"));
  await desktop.shot("editor-started");
  await press(desktop, "Stop", ".pw-top");
  await until(() => desktop.js(`!!document.querySelector(".pw-top .is-stopped")`));
  await press(desktop, "Edit", ".pw-top");
  check(await until(async () => (await desktop.js(`document.querySelector('[data-f="flow"]')?.value`)) === "Plan it: twice!" && (await act(desktop, "Save")) === "off"), "Edit on the thread opens its pipeline");

  /* ---------- asked of an agent ---------- */
  await desktop.go(at("digest"));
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
  // Somebody commits another version of the pipeline meanwhile, and a look back at the tab reads that one.
  commitFactory(project, "digest", { "factory.yaml": yaml("digest").replace("Gather the news.", "Gather today's news.") });
  const meanwhile = said("rev-parse", "HEAD").slice(0, 8);
  const had = await back(desktop);
  assert.ok(await until(async () => (await reads(desktop)) > had), "The pipeline is read again");
  await sleep(100);
  const handed = await req("POST", "/api/procs/box-edit/pipeline-edit", { body: { ask, workflow: { steps: [
    { id: "gather", gates: [], to: "facts" },
    { id: "facts", name: "Check the facts", harness: "claude-code", prompt: "Look each claim up.", gates: [{ id: "gather/publish" }], to: "end" },
  ] } } });
  assert.equal(handed.status, 200, handed.text);
  check(await until(async () => (await row(desktop)) === "Start > Gather > Check the facts > Publish"), "what came back is on the row", await row(desktop));
  check((await did()) === "Added Check the facts after Gather Undo" && (await act(desktop, "Save")) === "on", "with what was done, to be saved or not", String(await did()));
  await desktop.shot("editor-answered");
  await press(desktop, "Save");
  check(await until(async () => (await issue(desktop)) === `Commit ${meanwhile} changed Daily digest. Overwrite`) && yaml("digest").includes("Gather today's news."), "which doesn't undo what somebody committed meanwhile", String(await issue(desktop)));
  await press(desktop, "Undo", ".pw-did");
  check((await row(desktop)) === whole && !(await did()), "one Undo takes all of that back", `${await row(desktop)} ${await did()}`);
  check(await until(async () => (await value(desktop, "prompt")) === "Gather today's news.") && !(await issue(desktop)) && (await act(desktop, "Save")) === "off", "and shows what was committed", `${await value(desktop, "prompt")} ${await issue(desktop)}`);
  await req("POST", "/api/procs/box-edit/status", { body: { state: "idle", turn: "end" } });
  await asked("Only on Mondays");
  await until(async () => (await did()) === "Working Stop");
  await press(desktop, "Stop", ".pw-did");
  check(await until(async () => !(await did())) && (await desktop.js(`document.querySelector(".pw-askbox ab-box").value`)) === "Only on Mondays" && (await row(desktop)) === whole, "Stop leaves the row as it was, and the words to send again", String(await did()));
  check(starts().length === 1, "the next request goes to the same thread", String(starts().length));
  await press(desktop, "Review · work", ".crumbs");
  check(await until(async () => (await req("GET", `/api/sessions/${encodeURIComponent(post)}`, { cookie })).archived === true), "left with nothing changed, the agent's thread is archived");

  /* ---------- on a machine with an older agentbook-cli ---------- */
  const old = await openTab();
  // The server says which one is; the page then sends what that one knows.
  await old.cdp("Page.enable");
  await old.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const real = window.fetch;
    window.sent = [];
    window.fetch = async (url, opts) => {
      if (!String(url).includes("/pipelines")) return real(url, opts);
      if (opts?.method === "POST") { window.sent.push(JSON.parse(opts.body)); return new Response(JSON.stringify({ error: "Heard." }), { status: 500 }); }
      const r = await real(url, opts);
      const v = await r.json();
      for (const s of v.checkouts || []) s.older = true;
      for (const p of v.pipelines || []) for (const k of ["start", "steps", "asks", "missing", "last"]) delete p[k];
      delete v.agents; delete v.picks; delete v.missing;
      return new Response(JSON.stringify(v), { status: r.status });
    };
  })()` });
  await old.go(base);
  check(await until(() => old.js(`document.querySelectorAll(".pw-item").length === 4 && !document.querySelector(".pw-item .pw-band") && ![...document.querySelectorAll(".pw-item button")].some((b) => b.innerText.trim() === "Run")`)), "the list has what that one says");
  await old.shot("older-list");
  await old.go(at("second-opinion"));
  check(await until(async () => (await row(old)) === four) && await old.js(`[...document.querySelectorAll(".pw-side .run-lbl")].map((x) => x.innerText).join()`) === "Model,Access,Next" && await old.js(`[...document.querySelectorAll('.pw-set [role=radio], .pw-set .seg button')].map((x) => x.innerText.trim()).join()`) === "Auto,Plan", "its editor has two kinds of access, and no effort", String(await old.js(`[...document.querySelectorAll(".pw-side .run-lbl, .pw-set .seg button")].map((x) => x.innerText).join()`)));
  await press(old, "Auto", ".pw-side");
  await press(old, "Save");
  const wrote = await until(() => old.js(`window.sent[0] || null`)) as { draft: { steps: { id: string; edits: boolean }[] }; picks?: object };
  check(wrote?.draft.steps.map((s) => `${s.id}:${s.edits}`).join() === "draft:true,step-1:true,check:false" && !wrote.picks, "and what's saved says which steps change files", JSON.stringify(wrote).slice(0, 400));
  await press(old, "Undo");
  await press(old, "Run", ".pw-ehead");
  await press(old, "Start", ".pipe-dialog");
  const ran = await until(() => old.js(`window.sent[1] || null`)) as { agent: string; agents: Record<string, string>; picks?: object };
  check(ran?.agent === "codex" && JSON.stringify(ran.agents) === JSON.stringify({ writer: "codex", "worker-1": "claude", checker: "claude" }) && !ran.picks && await until(async () => (await text(old, ".pipe-dialog .pipe-error")) === "Heard."), "a run names an agent for each worker", JSON.stringify(ran));

  /* ---------- on a phone ---------- */
  const phone = await openTab(cookie, 390, 844);
  await phone.go(base);
  await until(() => phone.js(`document.querySelectorAll(".pw-item").length === 4`));
  check(await fits(phone), "the list fits a phone");
  await phone.shot("phone-list");
  await phone.go(at("review-change"));
  check(await until(async () => (await row(phone)).startsWith("Start > Inspect the diff > Verify findings")) && await fits(phone), "and so does the editor", await row(phone));
  await phone.shot("phone-editor");
  await add(phone, "verify>verify/0");
  await phone.shot("phone-plus");
  await press(phone, "Step", ".pw-addmenu");
  check((await focus(phone)) === "name" && await fits(phone), "a new step's name is ready to be typed");
  await phone.type("Run the tests in your head");
  await press(phone, "Full", ".pw-side");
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
  assert.ok(await until(async () => (await req("GET", endpoint, { cookie })).checkouts?.find((s) => s.agents.some((a) => a.name === "Claude Work"))), "Another Claude");
  const far = await openTab();
  // How late the page hears each answer, and how many it waits for.
  await far.cdp("Page.enable");
  await far.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const real = window.fetch;
    window.late = { read: 0, save: 0, open: 0 };
    window.fetch = async (url, opts) => {
      const mine = String(url).includes("/pipelines");
      const ms = !mine ? 0 : opts?.method !== "POST" ? window.late.read : JSON.parse(opts.body).action === "save" ? window.late.save : 0;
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
  const saved = async (tab: Tab, words: string) => until(async () => yaml("second-opinion").includes(words) && (await toast(tab)) === `Committed ${said("rev-parse", "HEAD").slice(0, 8)} to ${branch}.`, 8000);
  await far.go(at("second-opinion"));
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
    await press(far, "Save");
    assert.ok(await saved(far, words), await toast(far));
    await heard();
    await sleep(100);
    const shown = await far.js("clearInterval(window.look), [...window.shown].join(' | ')");
    check(shown === words && (await act(far, "Save")) === "off" && (await act(far, "Undo")) === null, "a read from before a Save doesn't bring back what was there", String(shown));
  }

  await late({ read: 0, save: 900 });
  await write(far, "flow", "Two opinions");
  await press(far, "Save");
  await press(far, "Review · work", ".crumbs");
  assert.ok(await until(() => far.js(`document.querySelectorAll(".pw-item").length === 4`)), "The list");
  check(await saved(far, "name: Two opinions"), "a Save goes on once its page is left", await toast(far));
  const listed = () => far.js(`[...document.querySelectorAll(".pw-item")].map((x) => x.querySelector("h2").innerText + ": " + x.querySelector(".pw-acts a").innerText.trim()).filter((x) => /opinion/.test(x)).join()`) as Promise<string>;
  check(await until(async () => (await listed()) === "Two opinions: Edit"), "and the list has what was saved, with nothing left to go on with", await listed());
  await press(far, "Two opinions");
  await until(async () => (await row(far)) === four);
  await late({ save: 0 });
  await write(far, "flow", "Three opinions");
  await press(far, "Save");
  check(await saved(far, "name: Three opinions") && !(await issue(far)), "nor is the next one in the way of that", String(await issue(far)));

  await far.go(base + "&view=new");
  await until(() => far.js(`document.querySelectorAll(".pe-tpls button").length === 6`));
  assert.ok(await far.js(`(() => { const b = [...document.querySelectorAll(".pe-tpls button")].find((b) => b.innerText.includes("Plan a feature")); b?.setAttribute("data-tpl", ""); return !!b; })()`) && await far.click("[data-tpl]"), "Plan a feature");
  assert.ok(await until(async () => (await focus(far)) === "flow"), "Its name");
  await far.js("document.activeElement.select()");
  await far.type("Plan ahead");
  await late({ save: 900 });
  await press(far, "Save");
  await press(far, "Review · work", ".crumbs");
  await until(async () => /^Committed/.test(await toast(far)) && fs.existsSync(path.join(project, file("plan-ahead"))), 8000);
  await heard();
  await sleep(200);
  check(await far.js(`document.querySelectorAll(".pw-item").length === 5 && !location.hash.includes("path=")`), "a new one that's saved doesn't take you back to its page", String(await far.js("location.hash")));

  // A schedule starts the version that's saved, on the agents that one has.
  await far.go(at("digest"));
  await until(async () => (await row(far)) === whole);
  await pick(far, "gather");
  await press(far, "Claude", ".pw-agents");
  await pick(far, "");
  assert.ok(await far.click(".pw-starts .switch"), "Its switch");
  check(await until(async () => (await schedules("digest")).morning?.agents?.gather === "codex"), "a schedule turns on with an edit that isn't saved", JSON.stringify(await schedules("digest")));

  // Which Claude does a step isn't in the file, so there's nothing to commit, whatever was committed last.
  await far.go(at("second-opinion"));
  await until(async () => (await row(far)) === four);
  await pick(far, "check");
  fs.writeFileSync(path.join(project, "notes.txt"), "Notes\n");
  said("add", "notes.txt");
  said("commit", "-qm", "Notes");
  const last = said("rev-parse", "HEAD");
  await press(far, "Claude Work", ".pw-agents");
  await press(far, "Save");
  check(await until(async () => (await toast(far)) === "Saved.") && said("rev-parse", "HEAD") === last, "another Claude for a step is saved without a commit", await toast(far));
  const { picks } = await read("definition", `&path=${encodeURIComponent(file("second-opinion"))}`);
  check(/^claude-code-/.test(picks?.check || ""), "and kept on the machine", JSON.stringify(picks));
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 900));
} catch (e) {
  check(false, "Editing pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
