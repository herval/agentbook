#!/usr/bin/env node
// Follow a workflow in a desktop browser and answer from a separate phone tab.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { reviewCheckout } from "./harness-pipelines.ts";

let agent: ChildProcess;
const app = await start("pipes", 7711, 20, (home) => {
  const sock = path.join(home, "codex.sock");
  const log = path.join(home, "codex.log");
  const project = path.join(home, "dev", "app");
  reviewCheckout(project, "review + #1 & notes");
  agent = spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, log, project], { stdio: "ignore" });
  return {
    AGENTBOOK_MACHINE: "work", AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock,
    AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
    FAKE_CODEX_CLI_LOG: path.join(home, "cli.log"), AGENTBOOK_CODEX_SYNC_MS: "500",
  };
});
const { project, req, cookie, openTab, errors, end } = app;
try {
  const pipelines = "#/people/oscar/pipelines";
  const oldSettings = "#/people/oscar/settings/pipelines";
  const tab = 'nav[aria-label=Profile] a[href="#/people/oscar/routines"] + a[href="#/people/oscar/pipelines"]';
  const desktop = await openTab();
  await desktop.go(pipelines);
  check(await until(() => desktop.js(`!!document.querySelector('.pipes a[href="#/workspaces/new"]')`)), "empty Pipelines links to Add workspace");
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const source = await until(async () => (await req("GET", endpoint, { cookie })).checkouts?.find((s) => s.online && s.agents.some((a) => a.id === "codex")));
  assert.ok(source, "Machine registered");
  const other = path.join(app.HOME, "dev", "second");
  reviewCheckout(other, "review + #1 & notes");
  const second = await req("POST", "/api/workspaces", { cookie, body: { name: "Website", repo: "fixture/website", folder: { machine: "work", path: other } } });
  assert.ok(second.id && second.id !== ws.id);
  await desktop.go(`#/workspaces/${ws.id}`);
  assert.ok(await until(() => desktop.js("!!document.querySelector('nav[aria-label=Workspace]')")));
  check(await desktop.js("!document.querySelector('nav[aria-label=Workspace]').innerText.includes('Pipelines')"), "Pipelines left the workspace tabs");
  await desktop.js('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true }))');
  assert.ok(await desktop.click("dialog.goto[open] input"));
  await desktop.type("Pipelines");
  assert.ok(await desktop.click(`.goto-row[href="${pipelines}"]`));
  check(await until(() => desktop.js(`location.hash === "${pipelines}" && !!document.querySelector(".pipes")`)), "quick search opens the Pipelines profile tab");
  await desktop.go("#/people/oscar/settings");
  check(await until(() => desktop.js(`!!document.querySelector(".set-nav") && !document.querySelector(".set-nav").innerText.includes("Pipelines")`)), "no Pipelines entry inside Settings");
  assert.ok(await desktop.click(tab), "Pipelines immediately follows Routines on the profile");
  check(await until(() => desktop.js(`location.hash === "${pipelines}" && !!document.querySelector('${tab}.is-on') && !document.querySelector('.set-nav') && document.querySelectorAll(".pipe-row a.pipe-select").length === 2`)), "the profile tab lists both workspaces without a Settings panel");
  await desktop.shot("profile-pipelines");
  const choose = (id: string) => desktop.js(`(() => {
    const picker = document.querySelector('.pipes select[aria-label=Workspace]');
    picker.value = ${JSON.stringify(id)};
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await choose(second.id);
  check(await until(() => desktop.js(`document.querySelectorAll(".pipe-row a.pipe-select").length === 1 && document.querySelector(".pipe-row a.pipe-select")?.href.includes("workspace=${second.id}")`)), "workspace filter keeps same-named workflows distinct");
  await choose(ws.id);
  assert.ok(await until(() => desktop.js(`document.querySelector(".pipe-row a.pipe-select")?.href.includes("workspace=${ws.id}")`)));
  assert.ok(await desktop.click(".pipe-row a.pipe-select"), "Factory");
  assert.ok(await until(() => desktop.js(`document.querySelectorAll('.pipe-node').length === 4 && document.querySelectorAll('.pipe-wires > path').length === 6`)), "Workflow map");
  await desktop.shot("profile-workflow");
  assert.ok(await desktop.click('[data-point="verify"]'), "Select the second step");
  check(await until(() => desktop.js(`document.querySelector('.pipe-info').innerText.includes('Trace a reproducible example')`)), "the inspector follows the selection in a factory with a +, # and & in the path");
  assert.ok(await desktop.click(".pipe-heading button"), "Run");
  assert.ok(await desktop.click(".pipe-form textarea"), "Input");
  check(await desktop.js("document.querySelector('.pipe-caution').innerText.includes('uncommitted changes')"), "launch distinguishes the saved workflow from local edits");
  await desktop.type("slow review of keyboard focus");
  await desktop.click('.pipe-form button[type="submit"]');
  const hash = await until(() => desktop.js("location.hash.includes('run=') && location.hash"));
  assert.ok(hash, "Run opens");
  const query = new URLSearchParams(hash.split("?")[1]);
  assert.ok(hash.startsWith(pipelines + "?") && query.get("workspace") === ws.id && query.get("folder") === source.folder, "Run link preserves the selected checkout on the profile");
  const id = query.get("run");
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
  check(await until(() => desktop.js("!!document.querySelector('.pipe-decision')")), "the running map updates without a reload");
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
  assert.ok(await phone.click('.drawer--left [data-nav="routines"] + [data-nav="pipelines"] a'), "Pipelines immediately follows Routines on the phone menu");
  check(await until(() => phone.js(`location.hash === "${pipelines}" && !!document.querySelector('${tab}.is-on') && document.querySelectorAll(".pipe-row a.pipe-select").length === 2`)), "the phone menu opens the same tab");
  await phone.shot("profile-pipelines-phone");
  await phone.go(hash.replace(pipelines, oldSettings));
  check(await until(() => phone.js(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector('.pipe-decision')`)), "old Settings links preserve the exact approval");
  query.delete("workspace");
  await phone.go(`#/workspaces/${ws.id}/pipelines?${query}`);
  assert.ok(await phone.click(".pipe-decision ab-box"), "Pending decision on a phone");
  check(await phone.js(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector('${tab}.is-on')`), "old workspace links open the same approval on the profile");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.pipe-decision [type=submit]').disabled"), "evidence fits the phone and approval needs an answer");
  const two = (await phone.js(`[...document.querySelectorAll(".pipe-decision .text-acts .btn")].map((b) => { const r = b.getBoundingClientRect(); return [b.innerText.trim(), Math.round(r.top), Math.round(r.width)]; })`)) as [string, number, number][];
  check(two.length === 2 && two[0][0] === "Reject" && two[1][0] === "Approve" && two[0][1] === two[1][1] && Math.abs(two[0][2] - two[1][2]) <= 1 && two[0][2] > 130, "Reject and Approve take half the line each", JSON.stringify(two));
  await phone.shot("profile-approval-phone");
  await phone.type("Do not proceed");
  await phone.click(".pipe-decision .btn--line");
  check(await until(() => phone.js("!!document.querySelector('.pipe-state.is-rejected')")), "reject closes the workflow");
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
  const catalog = await req("GET", `${endpoint}?view=catalog&${folder}`, { cookie });
  const next = crypto.randomUUID();
  assert.equal((await req("POST", endpoint, { cookie, body: { machine: "work", folder: source.folder, action: "run", id: next, agent: "codex", version: 0, input: "slow second look", revision: catalog.revision, path: catalog.pipelines[0].path } })).status, 200);
  const nextRun = () => req("GET", `${endpoint}?view=run&${folder}&id=${next}`, { cookie }).then((r) => r.run);
  const nextThread = await until(async () => (await nextRun())?.post);
  assert.ok(nextThread, "Second thread assigned");
  assert.equal((await reportOn(nextThread, next, "inspect", 1, { edge: 1, reason: "Verify focus" })).status, 200);
  assert.equal((await reportOn(nextThread, next, "verify", 2)).status, 200);
  query.set("run", next);
  await phone.go(`${pipelines}?workspace=${ws.id}&${query}`);
  assert.ok(await phone.click(".pipe-decision ab-box"), "Second decision");
  await phone.type("Include both findings");
  assert.ok(await phone.click(".pipe-decision [type=submit]"), "Approve");
  check(await until(async () => (await nextRun())?.visits.some((v) => v.decisions.some((d) => d.answer === "Include both findings" && !d.rejected))) && await until(() => phone.js("!document.querySelector('.pipe-decision') && !document.querySelector('.pipe-state.is-rejected')")), "Approve takes what you wrote and the workflow goes on", JSON.stringify((await nextRun())?.visits.at(-1)));
  await phone.shot("profile-runs-phone");
  await phone.go(pipelines + "?workspace=missing");
  check(await until(() => phone.js(`document.querySelector(".pipes")?.innerText.includes("Workspace unavailable") && !document.querySelector(".pipe-row")`)), "a missing workspace never falls back to another checkout");

  const untracked = await req("POST", "/api/workspaces", { cookie, body: { repo: "fixture/website", folder: { machine: "work", path: app.HOME } } });
  assert.equal(untracked.id, second.id);
  await phone.go(pipelines + "?workspace=" + second.id);
  check(await until(() => phone.js(`document.querySelectorAll('.pipes select[aria-label=Checkout] option').length === 3 &&
    document.querySelector(".pipe-issue")?.innerText.includes("No Git commit") && document.querySelector(".pipe-row .pipe-source")?.innerText.includes("/second") &&
    document.documentElement.scrollWidth <= innerWidth`)), "a non-Git folder leaves the other checkout accessible");
  await phone.shot("profile-checkouts-phone");
  await phone.go(pipelines + "?workspace=" + second.id + "&machine=work&folder=gone&path=factory.yaml");
  check(await until(() => phone.js(`document.querySelector(".pipes")?.innerText.includes("Checkout unavailable") && !document.querySelector(".pipe-workflow")`)), "a removed checkout never opens a different copy of a workflow");
  await desktop.cdp("Page.bringToFront");
  await desktop.go(`#/threads/${encodeURIComponent(run)}`);
  check(await until(() => desktop.js(`[...document.querySelectorAll('a')].some(a => a.textContent === "View run" && a.hash === ${JSON.stringify(hash)})`)), "a new notification links directly to the same run on the Pipelines tab");
  const otherCookie = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  const visitor = await openTab(otherCookie);
  await visitor.go(hash);
  check(await until(() => visitor.js(`!!document.querySelector("nav[aria-label=Profile]") &&
    !document.querySelector('nav[aria-label=Profile] a[href$="/pipelines"], .pipes') &&
    !performance.getEntriesByType("resource").some(r => r.name.includes("${endpoint}"))`)), "opening someone else's profile never shows or fetches private pipelines");
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 400));
} catch (e) {
  check(false, "Pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
