#!/usr/bin/env node
// Change a workflow on its map in a desktop browser and on a phone, save it, and find the commit in the repository.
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
  const at = (name: string, more = "") => `${base}&path=${encodeURIComponent(file(name))}${more}`;
  const yaml = (name: string) => said("show", `HEAD:${file(name)}`);

  const text = (tab: Tab, sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText`) as Promise<string | undefined>;
  const nodes = (tab: Tab) => tab.js(`[...document.querySelectorAll("[data-point]")].map((n) => (n.querySelector("strong")?.innerText || n.childNodes[0].textContent) + (n.querySelector(".chip") ? " [" + n.querySelector(".chip").innerText + "]" : "")).join(" > ")`) as Promise<string>;
  const lines = (tab: Tab) => tab.js(`[...document.querySelectorAll(".pipe-node .pipe-line")].map((n) => n.innerText.replace(/\\s+/g, " ")).join(", ")`) as Promise<string>;
  const act = (tab: Tab, name: string) => tab.js(`(() => { const b = [...document.querySelectorAll(".pe-acts button")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)}); return b ? (b.disabled ? "off" : "on") : null; })()`) as Promise<string | null>;
  const press = async (tab: Tab, name: string, within = "body") => {
    const hit = await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(within)} + " :is(button, a)")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)} && !b.disabled); document.querySelectorAll("[data-hit]").forEach((x) => x.removeAttribute("data-hit")); b?.setAttribute("data-hit", ""); return !!b; })()`), 6000);
    assert.ok(hit && await tab.click("[data-hit]"), `${name} is there to press`);
  };
  // The + on the arrow between two boxes, by their place in the map's edges.
  const add = async (tab: Tab, n: number, kind?: string) => {
    assert.ok(await tab.click(`.pe-add:nth-of-type(1 of .pe-add) .menu-btn-x`.replace("nth-of-type(1 of .pe-add)", `nth-child(${n + 1} of .pe-add)`)), `+ number ${n}`);
    if (kind) await press(tab, kind, ".pe-plus .fb-menu");
  };
  const write = async (tab: Tab, box: string, words: string) => {
    assert.ok(await tab.click(`[data-f="${box}"]`), box);
    await tab.js(`document.activeElement.select()`);
    await tab.type(words);
  };
  const focus = (tab: Tab) => tab.js("document.activeElement?.dataset.f || null") as Promise<string | null>;
  // How far the arrows are from the boxes they leave: the map is measured again when a box moves.
  const adrift = (tab: Tab) => tab.js(`(() => { const start = document.querySelector('[data-point="start"]'); const [, x] = /^M([\\d.]+)/.exec(document.querySelector(".pipe-wires > path").getAttribute("d")); return Math.abs(start.offsetLeft + start.offsetWidth / 2 - x) + document.querySelector(".pipe-canvas").scrollWidth - document.querySelector(".pipe-canvas").clientWidth; })()`) as Promise<number>;
  const toast = (tab: Tab) => tab.js(`document.querySelector(".toast")?.innerText || ""`) as Promise<string>;

  /* ---------- the list and the workflow ---------- */
  const desktop = await openTab();
  await desktop.go(base);
  check(await until(() => desktop.js(`document.querySelectorAll(".pipe-row").length === 3 && !!document.querySelector(".pipe-list-head .btn--dark")`)), "the list has New workflow");
  const row = await desktop.js(`[...document.querySelectorAll(".pipe-row")].find((r) => r.innerText.includes("Second opinion")).querySelector(".pipe-meta").innerText.replace(/\\s+/g, " ")`);
  check(row === "Codex, Claude 2 steps", "a row says who does the steps, and how many there are", String(row));
  await desktop.shot("editor-list");
  await desktop.go(at("second-opinion"));
  check(await until(async () => /^Codex.*, Claude/.test(await lines(desktop))), "each step says who does it", await lines(desktop));
  await desktop.shot("editor-view");
  assert.ok(await desktop.click('[data-point="check"]'), "The second step");
  await press(desktop, "Edit");
  check(await until(async () => (await act(desktop, "Undo")) === "off" && (await act(desktop, "Save")) === "off"), "Edit opens with nothing to undo or save");
  check(await desktop.js(`document.querySelector('[data-point="check"]').ariaPressed === "true" && document.querySelector(".pe-title input").value === "Doubt" && document.querySelectorAll(".pe-add").length === 4`), "on the step that was picked, with a + on every arrow");
  await desktop.shot("editor-open");

  /* ---------- a step and an approval ---------- */
  await add(desktop, 1);
  check(await until(() => desktop.js(`document.querySelector(".pe-plus .fb-menu")?.innerText.replace(/\\s+/g, " ").trim() === "Step Approval"`)), "a + offers a step or an approval");
  await desktop.shot("editor-plus");
  await press(desktop, "Step", ".pe-plus .fb-menu");
  check((await nodes(desktop)) === "Start > Write > New step [New] > Doubt > End" && (await focus(desktop)) === "name", "the step is on the map, its name ready to be typed", await nodes(desktop));
  await desktop.type("Look for sources");
  check((await nodes(desktop)).includes("Look for sources [New]"), "which the map shows as it's typed", await nodes(desktop));
  await press(desktop, "Save");
  check((await text(desktop, ".pipe-issue"))?.trim() === "Look for sources has no instructions." && (await focus(desktop)) === "prompt", "Save goes to what's missing", String(await text(desktop, ".pipe-issue")));
  await desktop.shot("editor-missing");
  await desktop.type("Find where each claim comes from.");
  check(!(await text(desktop, ".pipe-issue")), "which is gone once it's there");
  await add(desktop, 2, "Approval");
  await desktop.type("Sources");
  check((await nodes(desktop)) === "Start > Write > Look for sources [New] > Sources [New] > Doubt > End", "an approval goes after it", await nodes(desktop));
  await press(desktop, "Undo");
  check((await nodes(desktop)).includes("Your OK [New]"), "Undo takes back a name that was typed at once", await nodes(desktop));
  await press(desktop, "Undo");
  check(!(await nodes(desktop)).includes("Your OK"), "and then the approval", await nodes(desktop));
  await desktop.shot("editor-step");

  /* ---------- who does it ---------- */
  assert.ok(await desktop.click('[data-point="step-1"]'), "The new step");
  assert.ok(await desktop.click(".launch-opts button.opt"), "Its agent");
  await desktop.shot("editor-agent");
  assert.ok(await desktop.click('.run-menu [data-set="agent"]') || await desktop.click(".fb-menu"), "Agent");
  await press(desktop, "Claude", ".pk-menu");
  await desktop.key("Escape");
  check(/^Codex.*, Claude.*, Claude/.test(await lines(desktop)), "another agent does the new step", await lines(desktop));

  /* ---------- routes ---------- */
  assert.ok(await desktop.click('[data-point="draft"]'), "The first step");
  const choose = (tab: Tab, n: number, value: string) => tab.js(`(() => { const s = document.querySelectorAll('.pe-route select')[${n}]; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await choose(desktop, 0, "check");
  check((await text(desktop, ".pipe-issue"))?.trim() === "Nothing leads to Look for sources." && (await act(desktop, "Save")) === "off", "a step nothing leads to keeps Save off, and says why", String(await text(desktop, ".pipe-issue")));
  await desktop.shot("editor-lost");
  await press(desktop, "Add route");
  await choose(desktop, 1, "step-1");
  check(!(await text(desktop, ".pipe-issue")) && (await focus(desktop)) === "when-1", "a second route leads there", String(await text(desktop, ".pipe-issue")));
  await press(desktop, "Save");
  check(/has a route with no condition/.test(String(await text(desktop, ".pipe-issue"))) && (await focus(desktop)) === "when-0", "each needs its condition", String(await text(desktop, ".pipe-issue")));
  await sleep(200);
  check((await adrift(desktop)) < 1, "the arrows meet their boxes, and nothing scrolls sideways", String(await adrift(desktop)));
  await desktop.type("The answer names its sources");
  await write(desktop, "when-1", "The answer names no source");
  await desktop.shot("editor-routes");

  /* ---------- Start ---------- */
  assert.ok(await desktop.click('[data-point="start"]'), "Start");
  await press(desktop, "Weekdays");
  await write(desktop, "input", "Every question since the last run.");
  check((await text(desktop, ".pipe-start .pipe-line")) === "Weekdays at 09:00" && /unattended/.test(String(await text(desktop, ".pipe-caution"))), "Start takes a schedule, and says what that allows", String(await text(desktop, ".pipe-start")));
  await desktop.shot("editor-start");

  /* ---------- left and come back to, and saved ---------- */
  await desktop.go(at("second-opinion"));
  check(await until(() => desktop.js(`[...document.querySelectorAll(".pe-acts button")].some((b) => b.innerText.trim() === "Keep editing")`)), "an edit that isn't finished is kept");
  await press(desktop, "Keep editing");
  check(await until(async () => (await nodes(desktop)) === "Start [Changed] > Write [Changed] > Look for sources [New] > Doubt > End"), "with what it changed", await nodes(desktop));
  const before = said("rev-parse", "HEAD");
  await press(desktop, "Save");
  check(await until(async () => (await toast(desktop)).startsWith("Committed ")), "Save says so", await toast(desktop) || String(await text(desktop, ".pipe-issue")));
  await desktop.shot("editor-saved");
  check(said("rev-parse", "HEAD~1") === before && (await toast(desktop)).trim() === `Committed ${said("rev-parse", "HEAD").slice(0, 8)} to ${branch}.`, "with the commit it made on the branch", await toast(desktop));
  check(said("log", "-1", "--format=%s") === "Edit pipeline: Second opinion" && /step-1:\n\s+displayName: Look for sources\n\s+worker: worker-1\n\s+prompt: Find where each claim comes from\./.test(yaml("second-opinion")) && said("status", "--porcelain") === "", "of the workflow's own files", said("show", "--stat") + yaml("second-opinion"));
  check(await until(async () => (await nodes(desktop)) === "Start > Write [2] > Look for sources > Doubt [2] > End" && (await act(desktop, "Edit")) === "on"), "the workflow is back, as it was saved", await nodes(desktop));
  const schedules = async (name: string) => (await req("GET", `${endpoint}?view=definition&machine=work&folder=${source.folder}&path=${encodeURIComponent(file(name))}`, { cookie })).schedules || {};
  check(Object.keys(await schedules("second-opinion")).join() === "schedule-1" && !/Off/.test(String(await text(desktop, ".pipe-start .pipe-line"))), "and its schedule is on", JSON.stringify(await schedules("second-opinion")));

  /* ---------- discarded ---------- */
  await press(desktop, "Edit");
  assert.ok(await desktop.click('[data-point="step-1"]'), "A step to remove");
  assert.ok(await desktop.click('.pe-title [aria-label="More"]'), "More");
  await desktop.shot("editor-more");
  await press(desktop, "Remove", ".pe-title .fb-menu");
  await write(desktop, "flow", "Third opinion");
  await press(desktop, "Close", ".pe-acts");
  check(await until(async () => (await text(desktop, ".pipe-dialog h2")) === "Discard 2 changes?"), "closing asks before two changes are lost", String(await text(desktop, ".pipe-dialog h2")));
  await desktop.shot("editor-discard");
  await press(desktop, "Discard", ".pipe-dialog");
  check(await until(async () => (await text(desktop, ".pipe-heading h2")) === "Second opinion" && (await act(desktop, "Edit")) === "on"), "and Discard leaves the workflow as it was");

  /* ---------- somebody else's commit ---------- */
  await press(desktop, "Edit");
  await write(desktop, "flow", "A second opinion");
  commitFactory(project, "second-opinion", { "factory.yaml": yaml("second-opinion").replace("Write the answer.", "Write a short answer.") });
  const theirs = said("rev-parse", "HEAD").slice(0, 8);
  await press(desktop, "Save");
  check(await until(async () => (await text(desktop, ".pipe-issue"))?.replace(/\s+/g, " ").trim() === `Commit ${theirs} changed Second opinion. Overwrite`), "a commit made meanwhile isn't written over unasked", String(await text(desktop, ".pipe-issue")));
  await desktop.shot("editor-stale");
  await press(desktop, "Overwrite");
  check(await until(async () => yaml("second-opinion").includes("name: A second opinion") && yaml("second-opinion").includes("prompt: Write the answer.")), "Overwrite does", yaml("second-opinion").slice(0, 700));

  /* ---------- a new one ---------- */
  await desktop.go(base);
  await press(desktop, "New workflow");
  check(await until(() => desktop.js(`document.querySelectorAll(".pe-tpls button").length === 6`)), "a new workflow starts from one of six");
  await sleep(500);
  await desktop.shot("editor-new");
  assert.ok(await desktop.js(`(() => { const b = [...document.querySelectorAll(".pe-tpls button")].find((b) => b.innerText.includes("Plan a feature")); b?.setAttribute("data-tpl", ""); return !!b; })()`) && await desktop.click("[data-tpl]"), "Plan a feature");
  check(await until(async () => (await nodes(desktop)) === "Start > Read the code > Write the plan > Plan > Split the work > End" && (await focus(desktop)) === "flow"), "its steps are on the map, its name ready to be typed", await nodes(desktop));
  await desktop.type("Plan it: twice!");
  await desktop.shot("editor-template");
  await press(desktop, "Save");
  check(await until(() => desktop.js(`location.hash.includes(encodeURIComponent(".agents/pipelines/plan-it-twice/factory.yaml"))`)) && said("log", "-1", "--format=%s") === "Add pipeline: Plan it: twice!", "saved, it has a folder of its own", String(await desktop.js("location.hash")) + said("log", "-1", "--format=%s"));
  check(await until(async () => (await act(desktop, "Run")) === "on"), "and can be run");
  await desktop.shot("editor-new-saved");

  /* ---------- asked of an agent ---------- */
  await desktop.go(at("digest", "&view=edit"));
  const whole = "Start > Gather > Publish > End";
  check(await until(async () => (await nodes(desktop)) === whole), "the digest is in its editor", await nodes(desktop));
  const asked = (words: string) => desktop.click(".pe-ask ab-box").then(() => desktop.type(words)).then(() => press(desktop, "Send", ".pe-ask"));
  const did = async () => (await text(desktop, ".pe-did"))?.replace(/\s+/g, " ").trim();
  const starts = () => (fs.existsSync(path.join(fake, "calls.jsonl")) ? fs.readFileSync(path.join(fake, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c) => c.args.includes("--bg"));
  fs.writeFileSync(path.join(fake, "next.txt"), "sess-edit");
  await asked("Check the facts before I publish");
  check(await until(async () => (await did()) === "Working Stop") && await desktop.js(`document.querySelector(".is-edit > .pipe-split").inert && !!document.querySelector(".pe-ask ab-box").closest("[inert]")`) && (await act(desktop, "Save")) === "off", "while an agent is at it, the map and the box wait", String(await did()));
  const begun = await until(async () => starts()[0]);
  assert.ok(begun, "Claude Code started");
  assert.ok(begun.args[0].startsWith("Edit Daily digest\n\nCheck the facts before I publish") && begun.args.includes("plan"), "The request, in Plan mode");
  const ask = /"ask": "([^"]+)"/.exec(begun.args[0])[1];
  await hello({ proc: "box-edit", label: "heron", session_id: "sess-edit", launch: begun.env.AGENTBOOK_LAUNCH_ID });
  await req("POST", "/api/procs/box-edit/status", { body: { state: "working", turn: "start" } });
  check(await until(() => desktop.js(`!!document.querySelector('.pe-did a[href*="#/threads/"]')`)), "Working opens the agent's thread");
  const post = String(await desktop.js(`decodeURIComponent(document.querySelector(".pe-did a").hash.split("/").pop())`));
  await desktop.shot("editor-asked");
  const handed = await req("POST", "/api/procs/box-edit/pipeline-edit", { body: { ask, workflow: { steps: [
    { id: "gather", gates: [], to: "facts" },
    { id: "facts", name: "Check the facts", harness: "claude-code", prompt: "Look each claim up.", gates: [{ id: "gather/publish" }], to: "end" },
  ] } } });
  assert.equal(handed.status, 200, handed.text);
  check(await until(async () => (await nodes(desktop)) === "Start > Gather > Check the facts [New] > Publish > End"), "what came back is on the map", await nodes(desktop));
  check((await did()) === "Added Check the facts after Gather Undo" && (await act(desktop, "Save")) === "on", "with what was done, to be saved or not", String(await did()));
  await desktop.shot("editor-answered");
  await press(desktop, "Undo", ".pe-did");
  check((await nodes(desktop)) === whole && !(await did()), "one Undo takes all of that back", `${await nodes(desktop)} ${await did()}`);
  await req("POST", "/api/procs/box-edit/status", { body: { state: "idle", turn: "end" } });
  await asked("Only on Mondays");
  await until(async () => (await did()) === "Working Stop");
  await press(desktop, "Stop", ".pe-did");
  check(await until(async () => !(await did())) && (await desktop.js(`document.querySelector(".pe-ask ab-box").value`)) === "Only on Mondays" && (await nodes(desktop)) === whole, "Stop leaves the map as it was, and the words to send again", String(await did()));
  check(starts().length === 1, "the next request goes to the same thread", String(starts().length));
  await press(desktop, "Close", ".pe-acts");
  check(await until(async () => (await act(desktop, "Edit")) === "on"), "with nothing changed, Close asks nothing");
  check(await until(async () => (await req("GET", `/api/sessions/${encodeURIComponent(post)}`, { cookie })).archived === true), "and the agent's thread is archived");

  /* ---------- on a phone ---------- */
  const phone = await openTab(cookie, 390, 844);
  const fits = () => phone.js("document.documentElement.scrollWidth <= innerWidth");
  await phone.go(base);
  await until(() => phone.js(`document.querySelectorAll(".pipe-row").length === 4`));
  check(await fits(), "the list fits a phone");
  await phone.shot("phone-list");
  await phone.go(at("review-change", "&view=edit"));
  check(await until(async () => (await nodes(phone)).startsWith("Start > Inspect the diff > Verify findings")) && await fits(), "an edit opens at its address", await nodes(phone));
  await phone.shot("phone-map");
  await add(phone, 3);
  await phone.shot("phone-plus");
  await press(phone, "Step", ".pe-plus .fb-menu");
  check(await phone.js(`getComputedStyle(document.querySelector(".pipe-map")).display === "none" && !!document.querySelector(".pipe-inspect.show")`) && (await focus(phone)) === "name" && await fits(), "a new step opens as a page of its own");
  await phone.type("Run the tests in your head");
  assert.ok(await phone.click(".pipe-inspect .pipe-switch"), "The switch");
  check(await phone.js(`document.querySelector('.pipe-inspect [data-f="edits"]').checked`) && await fits(), "a switch lets a step change files");
  await phone.shot("phone-step");
  await press(phone, "Map", ".pipe-inspect");
  check(await phone.js(`getComputedStyle(document.querySelector(".pipe-map")).display !== "none"`), "Map goes back");
  await phone.shot("phone-map-after");
  assert.ok(await phone.click('[data-point="start"]'), "Start");
  await press(phone, "Weekly");
  await phone.shot("phone-start");
  check(await fits(), "the schedule fits");
  const small = await phone.js(`[...document.querySelectorAll(".is-edit :is(input, textarea, select)")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.outerHTML.slice(0, 80)).join("\\n")`);
  check(!small, "no box is one Safari would zoom in on", String(small));
  await press(phone, "Close", ".pe-acts");
  await press(phone, "Discard", ".pipe-dialog");
  check(await until(async () => (await act(phone, "Edit")) === "on"), "and closes");
  await phone.go(base + "&view=new");
  await until(() => phone.js(`document.querySelectorAll(".pe-tpls button").length === 6`));
  await sleep(500);
  check(await fits(), "New fits a phone");
  await phone.shot("phone-new");
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 900));
} catch (e) {
  check(false, "Editing pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
