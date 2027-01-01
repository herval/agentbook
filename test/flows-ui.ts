#!/usr/bin/env node
// The actual Flows page with disposable agents, including a Code-only run
// waiting on its own approval. Nothing here uses a person's agentbook.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { reviewCheckout } from "./harness-pipelines.ts";
import { closeSql, sql } from "./harness-sql.ts";

const app = await start("flows", 7820, 20, (home) => {
  reviewCheckout(path.join(home, "dev", "app"));
  return { AGENTBOOK_MACHINE: "desk", AGENTBOOK_PIPELINES_TICK_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_ROUTINES_TICK_MS: "300" };
});
const { req, project, cookie, openTab } = app;
const get = (p: string) => req("GET", p, { cookie });
const post = (p: string, body: object) => req("POST", p, { cookie, body });
const tab = await openTab();
type Tab = typeof tab;
const inside = (t: Tab, css = "main") => t.js(`document.querySelector(${JSON.stringify(css)})?.innerText`);
const press = async (t: Tab, name: string, where = "main") => {
  const hit = await until(() => t.js(`(() => {
    document.querySelector("[data-press]")?.removeAttribute("data-press");
    const b = [...document.querySelectorAll(${JSON.stringify(where + " :is(button, a)")})].find((x) => [x.innerText.trim(),x.ariaLabel].includes(${JSON.stringify(name)}) && !x.disabled && !x.closest("[inert]"));
    b?.setAttribute("data-press", ""); return !!b;
  })()`), 3500);
  assert.ok(hit && await t.click("[data-press]"), name + " · " + await inside(t));
};
const fits = (t: Tab) => t.js("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.flow-edit, .flow-entry')].every(x=>x.scrollWidth<=x.clientWidth+1)");
const write = async (box: string, text: string) => {
  assert.ok(await tab.click(`.flow-edit [data-f="${box}"]`));
  await tab.js("document.activeElement.select()");
  await tab.type(text);
};
const branch = '.step-options [data-pk$=":branch"] button';
const choice = (t: Tab) => t.js(`document.querySelector(${JSON.stringify(branch)})?.innerText.trim()`);
const open = async (t: Tab) => {
  assert.ok(await t.click(branch), "Branch picker");
  await sleep(120);
  assert.deepEqual(await t.js('Array.from(document.querySelectorAll(".pk-menu [data-pk-value]"),x=>x.innerText.trim())'), ["Current folder", "Run’s worktree"]);
};
try {
  const ws = await post("/api/workspaces", { name: "Library", folder: { machine: "desk", path: project } });
  assert.equal(ws.status, 200, ws.error);
  const read = async () => (await get("/api/pipelines?flows")).workspaces?.find((w) => w.id === ws.id)?.checkouts[0];
  assert.ok(await until(async () => (await read())?.flows && (await read()).agents.length), "Connected workspace");
  const url = "#/flows/new?workspace=" + ws.id;
  await tab.go(url);
  assert.ok(await until(() => choice(tab), 7000), await inside(tab));
  await press(tab, "Template");
  await tab.shot("flow-templates");
  await press(tab, "Plan a feature", ".pk-menu");
  const plan = () => tab.js('[...document.querySelectorAll(".pw-line--edit [data-step] .pw-name")].map(x=>x.innerText).join(" > ")');
  assert.ok(await until(async () => (await plan()) === "Start > Read the code > Write the plan > Plan > Split the work"), await inside(tab));
  assert.match(await tab.js("location.hash"), /^#\/flows\/new\?template=plan/);
  await press(tab, "Apply", ".pw-ehead");
  assert.ok(await until(() => tab.js('location.hash.startsWith("#/flows/pipeline:")'), 8000), await inside(tab));
  const made = (await get("/api/pipelines?flows")).pipelines.find((p) => p.name === "Plan a feature");
  assert.ok(made && !made.last && made.steps[1].gates.includes("Plan"));
  check(await fits(tab), "A template keeps the workspace, all workers and approval without starting a run");
  await tab.go(url);
  assert.ok(await until(() => choice(tab), 7000), await inside(tab));
  await press(tab, "Describe");
  await press(tab, "Build triage");
  await press(tab, "Preview");
  await press(tab, "Approval", ".flow-describe");
  assert.equal(await inside(tab, ".flow-quote mark"), "Ask me for approval.");
  await tab.shot("flow-steps-preview");
  await press(tab, "Edit text");
  assert.ok(await until(() => tab.js('document.activeElement?.value?.slice(document.activeElement.selectionStart,document.activeElement.selectionEnd)==="Ask me for approval."')));
  await press(tab, "Preview");
  assert.ok(await until(() => tab.js("document.querySelectorAll('.flow-describe li').length===5")));
  await tab.js(`for (const a of document.querySelectorAll('.flow-describe select')) {
    a.selectedIndex=1;
    a.dispatchEvent(new Event("change", {bubbles:true}));
  }`);
  await press(tab, "Use steps");
  assert.equal(await tab.js('document.querySelector("[aria-label=Every]")?.value'), "30");
  assert.equal(await tab.js('document.querySelectorAll(".flow-steps .pill").length'), 4);
  assert.match(await tab.js("document.querySelector('.flow-code-fields textarea').value"), /gh/);
  await press(tab, "Undo");
  check(await tab.js('!document.querySelector(".flow-code-fields")'), "Use steps moves the proposal into the draft, with one undo and no start");
  assert.equal(await choice(tab), "Current folder");
  assert.ok(await tab.js('!!document.querySelector(".step-options .opt-v--strong")'));
  await open(tab);
  await tab.shot("flow-agent-picker");
  await press(tab, "Run’s worktree", ".pk-menu");
  assert.equal(await choice(tab), "Run’s worktree");
  await press(tab, "Undo");
  assert.equal(await choice(tab), "Current folder");
  await press(tab, "Code", ".flow-steps");
  await press(tab, "Ask an agent", ".flow-modules");
  assert.ok(await until(() => tab.js("!!document.querySelector('.flow-modules .pw-askbox')")));
  await press(tab, "Close", ".flow-modules");
  await write("flow", "Triage failures");
  await write("prompt", 'export default async function (ctx) {\n  return { summary: "2 checks failed", output: { failed: 2 } };\n}');
  await tab.click(".step-preview summary");
  await press(tab, "Run sample");
  assert.ok(await until(async () => (await inside(tab, ".step-preview pre"))?.includes('"failed": 2'), 6500), await inside(tab, ".step-preview"));
  await write("prompt", 'export default async ctx => { await ctx.sh("git",["status"]); return {summary:"unexpected"} }');
  await press(tab, "Run sample");
  assert.ok(await until(async () => (await inside(tab, ".step-preview"))?.includes("Access denied for sh git.")), await inside(tab));
  await write("prompt", 'export default async ctx => { await fetch("/api/health"); return {summary:"unexpected"} }');
  await press(tab, "Run sample");
  assert.ok(await until(async () => (await inside(tab, ".step-preview"))?.includes("Add a sample response for fetch /api/health.")), await inside(tab));
  // Run the public example as typed, including the sample command reply.
  const guide = fs.readFileSync(new URL("../docs/flows.md", import.meta.url), "utf8");
  const sample = /```js\n([\s\S]+?)\n```/.exec(guide)?.[1];
  const responses = /`(\{"sh git".*?\})`/.exec(guide)?.[1];
  assert.ok(sample && responses);
  await write("prompt", sample);
  const commands = '.flow-code-fields input[placeholder="git, gh"]';
  assert.ok(await tab.click(commands));
  await tab.type("git");
  assert.ok(await tab.click('.step-preview textarea[placeholder*="sh git"]'));
  await tab.type(responses);
  await press(tab, "Run sample");
  assert.ok(await until(async () => (await inside(tab, ".step-preview pre"))?.includes('"changed": 1'), 6500), await inside(tab, ".step-preview"));
  assert.ok(await tab.click(commands));
  await tab.js('document.activeElement.select(); document.execCommand("delete")');
  assert.equal(await tab.js(`document.querySelector(${JSON.stringify(commands)}).value`), "");
  console.log("PASS  the guide's module and sample Git response produce a changed-path count");
  await write("prompt", 'export default async function (ctx) {\n  return { summary: "2 checks failed", output: { failed: 2 } };\n}');
  await tab.click(".step-preview summary");
  assert.ok(!(await get("/api/routines")).routines.some((x) => x.name === "Triage failures"));
  console.log("PASS  sample Code validates output before saving and never creates a run");
  assert.equal(await tab.js('document.querySelectorAll(".step-options .pk").length'), 1);
  await open(tab);
  await tab.shot("flow-code-picker");
  await press(tab, "Run’s worktree", ".pk-menu");
  await press(tab, "Add step");
  await press(tab, "Approval", ".pk-menu");
  assert.equal(await tab.js('!!document.querySelector(".step-options")'), false);
  await write("prompt", "Send the report?");
  await press(tab, "Add step");
  await press(tab, "Code", ".pk-menu");
  await write("name", "Report");
  await write("prompt", 'export default async ctx => ({ summary: "Reported", output: ctx.input })');
  await press(tab, "Save draft");
  await tab.go(url);
  assert.ok(await until(async () => (await inside(tab, ".flow-steps"))?.includes("Report"), 4000), await inside(tab));
  await press(tab, "Code", ".flow-steps");
  assert.equal(await choice(tab), "Run’s worktree");
  check(await fits(tab), "Per-step post box controls, undo, saved draft and reload");
  await tab.shot("flow-edit");
  await press(tab, "Save", ".pw-ehead");
  const r = await until(async () => (await get("/api/routines")).routines?.find((x) => x.name === "Triage failures"), 6000);
  assert.ok(r, await inside(tab));
  assert.equal(r.steps.length, 3);
  assert.equal(r.feed, false);
  const detail = "#/flows/" + r.id;
  await tab.go(detail + "?view=edit");
  assert.ok(await until(async () => (await choice(tab)) === "Run’s worktree", 5000), await inside(tab));
  for (const feed of [true, false]) {
    assert.ok(await tab.click(".flow-where .switch"));
    await press(tab, "Apply");
    const edited = await until(async () => {
      const next = await get("/api/routines/" + r.id);
      return next.feed === feed && next;
    });
    assert.equal(edited.generation, r.generation);
    assert.equal(edited.live_v, r.live_v);
    assert.equal(edited.next, r.next);
    await tab.go(detail + "?view=edit");
    assert.ok(await until(() => choice(tab)));
  }
  console.log("PASS  changing feed visibility preserves the active generation, version and schedule");
  assert.ok(await until(() => tab.js(`(() => {
    const s = document.querySelector("select[aria-label='Existing module']");
    if (!s || s.options.length !== 3) return false;
    s.selectedIndex = [...s.options].findIndex((o) => o.text.endsWith("Report"));
    s.dispatchEvent(new Event("change", {bubbles:true}));
    return !!s.value;
  })()`)), await inside(tab));
  assert.ok(await until(async () => (await inside(tab, ".flow-compare"))?.includes("Reported")));
  await press(tab, "Use module");
  assert.match(await tab.js('document.querySelector(".flow-code-fields textarea").value'), /Reported/);
  assert.equal(await choice(tab), "Run’s worktree");
  await press(tab, "Undo");
  assert.match(await tab.js('document.querySelector(".flow-code-fields textarea").value'), /2 checks failed/);
  check(true, "Copy a module, compare and undo without changing the step’s checkout");
  const phone = await openTab(cookie, 390, 844);
  await phone.go(detail + "?view=edit");
  assert.ok(await until(() => choice(phone)));
  await open(phone);
  check(await fits(phone), "Code step and branch menu fit on a phone");
  await phone.shot("flow-edit-phone");
  await tab.cdp("Page.bringToFront");
  await tab.go("#/flows");
  assert.ok(await until(() => tab.js('document.querySelectorAll(".flow-entry").length===2')), await inside(tab));
  assert.equal(await tab.js('document.querySelectorAll(".flow-entry .flow-act button.icon-btn").length'), 2);
  await press(tab, "Run · Plan a feature", ".flow-entry");
  assert.ok(await until(() => tab.js("!!document.querySelector('dialog textarea')")));
  await press(tab, "Close", "dialog");
  await press(tab, "Run · Triage failures", ".flow-entry");
  assert.ok(await until(() => tab.js('document.querySelectorAll(".flow-nav li").length === 1 && document.querySelector(".fw-row--ask a.btn")?.innerText === "Answer"'), 10000), await inside(tab));
  const about = (id: string) => tab.js(`document.querySelector('.flow-entry[data-flow="${id}"] .fw-name').innerText`);
  assert.match(await about("rt:" + r.id), /3 steps/);
  assert.match(await about("pipeline:" + made.id), /Library · 3 steps/);
  assert.equal(await tab.js('document.querySelectorAll(".nav--machines a[href*=threads]").length'), 0);
  await tab.shot("flow-library");
  const link = await tab.js('document.querySelector(".flow-nav a").hash');
  assert.match(link, /threads/);
  assert.equal(await tab.js('document.querySelector(".fw-row--ask a.btn").hash'), link);
  await tab.go("#/flows?view=runs");
  assert.ok(await until(() => tab.js('document.querySelectorAll(".flow-run").length===1 && document.querySelector(".flow-run").innerText.includes("Needs you")'), 5000), await inside(tab));
  assert.equal(await tab.js('document.querySelector(".flow-run").hash'), link);
  assert.ok(await tab.click(".flow-sizes summary"));
  check(await until(() => tab.js(`document.querySelectorAll(".flow-sizes dd").length === 2 && [...document.querySelectorAll(".flow-sizes dd")].every(x=>/[1-9].*(KB|MB|bytes)/.test(x.innerText))`)),
    "Run data counts both the page's receipt and the machine's saved steps", await inside(tab, ".flow-sizes"));
  await tab.shot("flow-runs");
  assert.ok(await tab.click(".flow-nav a"));
  assert.ok(await until(async () => (await inside(tab, ".pw-evidence"))?.includes('"failed": 2')), await inside(tab));
  check(await tab.js('!document.querySelector(".pw-convo .pw-replies, .pw-convo form[data-comment]")'), "Code and approval steps have no agent to reply to");
  await tab.shot("flow-approval");
  check(await fits(tab), "A muted run waiting for approval appears once in Runs and the sidebar");
  assert.equal(await tab.js('document.querySelectorAll(".pw-ask").length'), 1);
  await press(tab, "Reject", ".pw-ask");
  assert.ok(await until(() => tab.js('!document.querySelector(".flow-nav li, .pw-ask")'), 6000), await inside(tab));
  check((await inside(tab)).toLowerCase().includes("rejected"), "The owner can review the bound result and reject once");
  await press(tab, "Why?", ".pw-convo");
  assert.ok(await until(async () => (await inside(tab, ".flow-paths"))?.includes("2 checks failed")), await inside(tab));
  await press(tab, "Share result", ".pw-convo");
  const output = await inside(tab, ".flow-share pre");
  assert.match(output, /Triage failures/);
  assert.match(output, /Rejected/);
  assert.doesNotMatch(output, /2 checks failed|ctx\.|failed|report|threads|https?:/);
  check(true, "Why reads the recorded steps while sharing offers only a redacted result");
  await tab.go("#/flows?view=runs");
  assert.ok(await until(() => tab.js('document.querySelector(".flow-run .flow-status")?.innerText === "Rejected"'), 5000), await inside(tab));
  assert.equal(await tab.js('document.querySelector(".flow-run").hash'), link);
  const go = async (title: string) => {
    const draft = { name: title, start: "first", steps: [
      { id: "first", name: "Check", harness: "code", script: { code: 'export default () => ({summary:"ready",output:true})', reach: { tools: [], commands: [] } }, to: [{ stage: "approve" }] },
      { id: "approve", name: "Review", harness: "approval", approval: true, prompt: "Proceed?", to: [{ stage: "end" }] },
    ] };
    const result = await post("/api/routines", { name: title, flows: true, schedule: "manual", feed: false, flow: { machine: "desk", draft } });
    assert.equal(result.status, 200, result.error);
    const url = "/api/routines/" + result.id;
    for (let i = 1; i <= (title === "Daily report" ? 5 : 2); i++) {
      const started = await post(url + "/run", {});
      assert.equal(started.status, 200, started.error);
      assert.ok(await until(async () => (await get(url)).runs.filter((r) => !!r.post).length === i, 8000), title + " start " + i);
    }
  };
  await go("Daily report");
  await go("Build review");
  assert.ok(await until(() => tab.js(`document.querySelectorAll('.flow-nav a[aria-label*="Needs you"]').length === 5 && document.querySelector('.flow-all')?.innerText === 'Show all 7'`), 14000), await inside(tab, ".flow-nav"));
  await press(tab, "Show all 7", ".flow-nav");
  assert.ok(await until(() => tab.js('document.querySelectorAll(".flow-run").length===7')), await inside(tab));
  const links: string[] = await tab.js("Array.from(document.querySelectorAll('.flow-run'),x=>x.hash)");
  assert.equal(new Set(links).size, 7);
  assert.equal(await tab.js(`new Set(Array.from(document.querySelectorAll(".flow-run small"),x=>x.innerText)).size`), 7);
  await tab.shot("flow-ongoing");
  const note = () => tab.js("document.querySelector('.pw-ask ab-box')?.value");
  for (const [n, body] of ["Review Monday", "Review Tuesday"].entries()) {
    await tab.go(links[n]);
    assert.ok(await until(() => tab.js("!!document.querySelector('.pw-ask ab-box')")));
    assert.equal(await note(), "");
    assert.ok(await tab.click(".pw-ask ab-box"));
    await tab.type(body);
    assert.ok(await until(async () => await note() === body));
  }
  await tab.go(links[0]);
  assert.ok(await until(async () => await note() === "Review Monday"));
  check(true, "Seven ongoing runs use five sidebar rows and keep each unfinished approval note through reload");

  // Seed cold history beside the real rejected run. After a foreground
  // refresh, yesterday's last visible row must move to the next page.
  const db = sql(path.join(app.HOME, "storage.db"));
  const scope = db.prepare("select scope from routine_runs where routine=? limit 1").get(r.id)?.scope;
  assert.ok(scope);
  const put = db.prepare("insert into routine_runs(scope,id,routine,ord,data) values (?,?,?,(select max(ord)+1 from routine_runs),?)");
  const seed = (i: number, at: number) => {
    const id = "older-" + i;
    put.run(scope, id, r.id, JSON.stringify({ id, routine: r.id, at: new Date(at).toISOString(), why: "manual", ok: true, ms: 1, v: 1, summary: "Sample " + i }));
  };
  const now = Date.now();
  for (let i = 1; i <= 102; i++) seed(i, now - (103 - i) * 60000);
  await tab.go("#/flows?view=runs&flow=rt:" + r.id);
  const page = () => tab.js('Array.from(document.querySelectorAll(".flow-run"),x=>x.hash)') as Promise<string[]>;
  const more = () => tab.js('[...document.querySelectorAll(".flow-library button")].find(b=>b.innerText==="Older runs"&&!b.disabled)?.click()');
  assert.ok(await until(async () => (await page()).length === 50), (await page()).length + " on page one");
  const boundary = (await page())[49];
  await more();
  assert.ok(await until(async () => (await page()).length === 100), (await page()).length + " after page two");
  seed(103, Date.now());
  await phone.cdp("Page.bringToFront");
  await tab.cdp("Page.bringToFront");
  assert.ok(await until(async () => (await page())[50] === boundary && (await page()).length === 100), (await page()).slice(48, 53).join(" "));
  await more();
  assert.ok(await until(async () => (await page()).length === 104), (await page()).length + " on refresh");
  assert.equal(new Set(await page()).size, 104);
  check(true, "Paging across a new arrival preserves all 104 distinct links including the old page boundary");

  await tab.go(detail);
  await press(tab, "Copy as flow", ".myrt-acts");
  assert.ok(await until(async () => (await choice(tab)) === "Run’s worktree"), await inside(tab));
  assert.equal(await tab.js('document.querySelector(".rtf-pills .is-on")?.innerText'), "Manually");
  assert.equal(await tab.js('document.querySelector(".flow-edit .pw-title")?.value'), "Copy of Triage failures");
  assert.equal(await tab.js('document.querySelectorAll(".flow-steps .pill").length'), 3);
  assert.ok(!(await get("/api/routines")).routines.some((x) => x.name === "Copy of Triage failures"));
  await press(tab, "Save", ".pw-ehead");
  const copied = await until(async () => (await get("/api/routines")).routines.find((x) => x.name === "Copy of Triage failures"));
  assert.ok(copied && copied.id !== r.id && !copied.last && !copied.next && copied.feed === r.feed, await inside(tab));
  const original = await get("/api/routines/" + r.id);
  const clone = await get("/api/routines/" + copied.id);
  const stepsOf = (v) => v.versions.find((x) => x.live).flow.definition.graph;
  assert.deepEqual(stepsOf(clone), stepsOf(original));
  assert.equal(clone.runs.length, 0);
  check(true, "Copy as flow keeps the steps and routes, leaving the clock, approvals and history with the original");

  const board = await req("POST", "/api/procs/box-1/pages", { body: {
    title: "Balances", widgets: [{ id: "sum", type: "metric", title: "Paid", data: { value: 4 } }],
  } });
  assert.equal(board.status, 200, board.error);
  const fromPage = "#/pages/" + board.id + "/routines";
  await tab.go(fromPage);
  await press(tab, "Ask for widget code", ".rt-side");
  assert.ok(await until(() => tab.js('!!document.querySelector(".rt-tab .rtf select[name=writer]")')), await inside(tab));
  await press(tab, "Cancel", ".rtf-foot");
  await press(tab, "New flow", ".rt-tab");
  assert.ok(await until(() => tab.js('document.querySelector(".flow-links")?.textContent.includes("Balances")')), await inside(tab));
  await press(tab, "Code", ".flow-steps");
  await write("flow", "Check balances");
  await write("prompt", 'export default () => ({ summary: "Checked" })');
  await press(tab, "Every…");
  await press(tab, "Review", ".pw-ehead");
  assert.ok(await until(async () => (await inside(tab, ".flow-review"))?.includes("Save and enable")), await inside(tab));
  const review = await inside(tab, ".flow-review");
  assert.match(review, /Now/);
  assert.match(review, /336 starts/);
  await tab.shot("flow-review-code");
  assert.ok(!(await get("/api/routines")).routines.some((x) => x.name === "Check balances"));
  assert.ok(await tab.click('.flow-review [aria-label="Close"]'));
  check(true, "Review shows the immediate start and seven days of starts before enabling a Code schedule");
  await press(tab, "Manually");
  await press(tab, "Save", ".pw-ehead");
  const linked = await until(async () => (await get("/api/routines")).routines?.find((x) => x.name === "Check balances"), 8000);
  assert.ok(linked?.links.some((l) => l.kind === "page" && l.id === board.id), await inside(tab));
  assert.equal(linked.kind, "code");
  assert.ok(!linked.last);
  await tab.go(fromPage);
  assert.ok(await until(() => tab.js('document.querySelector(".rt-tab .rl-list")?.innerText.includes("Check balances")')), await inside(tab));
  check(true, "A page keeps the shortcut for agent-written widget updates and opens the shared editor for linked Code flows");

  await tab.go(url);
  await press(tab, "Code", ".flow-steps");
  await write("flow", "Check every three days");
  await write("prompt", 'export default () => ({ summary: "Done" })');
  await press(tab, "Every…");
  const duration = async (n: string, unit: string) => {
    assert.ok(await tab.click("#flow-every"));
    await tab.js("document.activeElement.select()");
    await tab.type(n);
    await tab.js(`{
      const unit = document.querySelector('select[aria-label="Interval unit"]');
      unit.value = ${JSON.stringify(unit)};
      unit.dispatchEvent(new Event("change", {bubbles:true}));
    }`);
  };
  await duration("0", "m");
  assert.match(await inside(tab, ".flow-edit"), /at least one minute/);
  assert.ok(await tab.js('document.querySelector(".pw-ehead .btn--dark").disabled'));
  for (const [n, unit, expected] of [["45", "m", 224], ["3", "h", 56], ["3", "d", 3]] as const) {
    await duration(n, unit);
    await press(tab, "Review", ".pw-ehead");
    assert.ok(await until(async () => (await inside(tab, ".flow-review"))?.includes(expected + " starts")), await inside(tab));
    if (unit !== "d") assert.ok(await tab.click('.flow-review [aria-label="Close"]'));
  }
  await press(tab, "Save and enable", ".flow-review");
  const every = await until(async () => (await get("/api/routines")).routines.find((x) => x.name === "Check every three days"));
  assert.ok(every?.on, await inside(tab));
  assert.equal(every.every.everyMs, 3 * 864e5);
  await phone.go("#/flows/" + every.id + "?view=edit");
  assert.ok(await until(() => phone.js(`document.querySelector("#flow-every")?.value === "3" && document.querySelector('[aria-label="Interval unit"]')?.value === "d"`)));
  check(await fits(phone), "Custom minutes, hours and days preview the real clock. The saved interval reopens on a phone");
  await phone.shot("flow-interval-phone");
  check(!app.errors.length, "No browser exceptions", JSON.stringify(app.errors).slice(0, 900));
} catch (e) {
  await tab.shot("flow-failure");
  check(false, "Flows in Chrome", e.stack + "\n" + JSON.stringify(app.errors).slice(0, 800));
} finally {
  closeSql();
  await app.end();
}
