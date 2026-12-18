#!/usr/bin/env node
// Follow a workflow in a desktop browser and answer from a separate phone tab.
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { spawnTied } from "./harness.ts";
import { check, start, until } from "./harness-chrome.ts";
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
  const ws = await req("POST", "/api/workspaces", { cookie, body: { name: "Review", folder: { machine: "work", path: project } } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const source = await until(async () => (await req("GET", endpoint, { cookie })).checkouts?.find((s) => s.online && s.agents.some((a) => a.id === "codex")));
  assert.ok(source, "Machine registered");
  const desktop = await openTab();
  await desktop.go(`#/workspaces/${ws.id}`);
  assert.ok(await desktop.click(`a[href="#/workspaces/${ws.id}/pipelines"]`), "Pipelines tab");
  assert.ok(await desktop.click(".pipe-row a.pipe-select"), "Factory");
  assert.ok(await until(() => desktop.js(`document.querySelectorAll('.pipe-node').length === 4 && document.querySelectorAll('.pipe-wires > path').length === 6`)), "Workflow map");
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
  const id = query.get("run");
  const run = await until(async () => (await req("GET", `${endpoint}?view=run&machine=work&folder=${source.folder}&id=${id}`, { cookie })).run?.post);
  assert.ok(run, "Thread assigned");
  const report = (stage: string, version: number, extra = {}) => req("POST", `/api/procs/${encodeURIComponent("codex:" + run.split("~").at(-1))}/pipeline-step`, {
    body: { run: id, stage, version, result: "Keyboard focus issue", status: "done", ...extra },
  });
  assert.equal((await report("inspect", 1, { edge: 1, reason: "Verify focus" })).status, 200);
  assert.equal((await report("verify", 2)).status, 200);
  check(await until(() => desktop.js("!!document.querySelector('.pipe-decision')")), "the running map updates without a reload");

  const phone = await openTab(cookie, 390, 844);
  await phone.go(hash);
  assert.ok(await phone.click(".pipe-decision textarea"), "Pending decision on a phone");
  check(await phone.js("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.pipe-decision button').disabled"), "evidence fits the phone and approval needs an answer");
  await phone.type("Do not proceed");
  await phone.click(".pipe-decision .btn--line");
  check(await until(() => phone.js("!!document.querySelector('.pipe-state.is-rejected')")), "reject closes the workflow");
  // A background tab stops polling and refreshes as soon as you return.
  await desktop.cdp("Page.bringToFront");
  check(await until(() => desktop.js("!!document.querySelector('.pipe-state.is-rejected')")), "the desktop shows the phone's decision on return");
  await phone.cdp("Page.bringToFront");
  assert.ok(await phone.click(".pipe-bar button:last-child"));
  assert.ok(await phone.click(".pipe-log button"));
  check(await phone.js("document.querySelector('.pipe-inspect.show')?.innerText.includes('Verify focus')"), "the earlier attempt still shows the branch reason");
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 400));
} catch (e) {
  check(false, "Pipelines in the browser", e.stack || e.message);
} finally {
  agent.kill();
  await end();
}
