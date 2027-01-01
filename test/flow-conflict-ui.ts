#!/usr/bin/env node
// Exercise the owner-only decision through Chrome and the disposable CLI.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { reviewCheckout } from "./harness-pipelines.ts";

const app = await start("flow-conflict", 7847, 20, (home) => {
  reviewCheckout(path.join(home, "dev", "app"));
  return { AGENTBOOK_MACHINE: "desk", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_ROUTINES_TICK_MS: "300" };
});
const { req, project, cookie } = app;
const get = (p: string) => req("GET", p, { cookie });
async function post(p: string, body: object, agent = false) {
  const x = await req("POST", (agent ? "/api/procs/box-1" : "") + p, { ...(!agent && { cookie }), body });
  assert.equal(x.status, 200, p + " · " + (x.error || x.text?.slice(0, 300)));
  return x;
}
const tab = await app.openTab();
const words = () => tab.js('document.querySelector(".pw-bad")?.innerText || ""');
try {
  const name = "Check balance";
  const ws = await post("/api/workspaces", { name: "Reports", folder: { machine: "desk", path: project } });
  const checkout = await until(async () => (await get("/api/pipelines?flows")).workspaces?.find((w) => w.id === ws.id)?.checkouts.find((l) => l.flows));
  assert.ok(checkout);
  const board = await post("/pages", { title: "Balance", widgets: [{ id: "count", type: "metric", title: "Count", data: { value: 1 } }] }, true);
  const page = "/api/pages/" + board.id;
  const made = await post("/pages/" + board.id + "/routines", {
    name, keeps: ["count"], schedule: "manual", code: "export default () => ({widgets:[{id:'count',data:{value:2}}]})",
  }, true);
  const url = "/api/routines/" + made.id;
  let row = await get(url);
  if (!row.live_v) {
    await post(url + "/ok", { v: 1, use: true });
    row = await get(url);
  }
  const base = { v: row.code_v, live: row.live_v, generation: row.generation || 0, revision: row.revision };
  const script = {
    code: `export default async ctx => {
      await ctx.sh("sh", ["-c","echo yes >> called"]);
      await new Promise(r => setTimeout(r,2500));
      ctx.memo.total=42;
      return {summary:"Read balance",output:42,widgets:[{id:"count",data:{value:42}}]};
    }`,
    dashboard: { page: board.id, keeps: ["count"] }, reach: { commands: ["sh"], tools: [] },
  };
  const draft = { name, start: "first", steps: [
    { id: "first", name: "Count", harness: "code", script, to: [{ stage: "finish" }] },
    { id: "finish", name: "Report", harness: "code", script: { code: 'export default ctx => ({summary:"Balance "+ctx.input})', reach: { commands: [], tools: [] } }, to: [{ stage: "end" }] },
  ] };
  await post(url, { name, base, flows: true, schedule: "manual", flow: { workspace: ws.id, machine: "desk", folder: checkout.folder, draft } });
  let run = await post(url + "/run", {});
  const evidence = () => get("/api/flow-runs?routine=" + made.id + "&id=" + run.id).then((p) => p.runs?.[0]);
  const file = path.join(project, "called");
  if (!await until(async () => fs.existsSync(file), 12000)) throw Error("Script did not start. " + JSON.stringify(await evidence()));
  const change = (value: number) => post(page + "/write", { widgets: [{ id: "count", data: { value } }] });
  await change(17);
  const result = await until(async () => {
    const x = await evidence();
    return x?.status === "failed" && x;
  }, 11000);
  if (!result) throw Error("Conflict missing. " + JSON.stringify(await evidence()));
  assert.equal((await get(page)).widgets[0].data.value, 17);
  await tab.go("#/threads/" + result.post + "?page=1");
  const ready = () => until(async () => (await words()).includes("Use saved result"), 9000);
  assert.ok(await ready(), await words());
  assert.match(await words(), /Current[\s\S]*Saved[\s\S]*Count[\s\S]*17[\s\S]*42/);
  assert.doesNotMatch(await words(), /Retry delivery|echo yes/);
  assert.ok(await tab.click(".pw-bad details summary"));
  assert.match(await words(), /"value": 17[\s\S]*"value": 42/);
  assert.ok(await tab.click(".pw-bad details summary"));
  await tab.js('document.querySelector(".pw-compare").scrollIntoView({block:"center"})');
  await tab.shot("flow-conflict");
  const phone = await app.openTab(cookie, 390, 844);
  await phone.go("#/threads/" + result.post + "?page=1");
  assert.ok(await until(() => phone.js('!!document.querySelector(".pw-compare")'), 9000));
  await phone.js('document.querySelector(".pw-compare").scrollIntoView({block:"center"})');
  check(await phone.js('document.documentElement.scrollWidth <= innerWidth && document.querySelector(".pw-compare").getBoundingClientRect().right <= innerWidth'),
    "Both values fit side by side on a phone");
  await phone.shot("flow-conflict-phone");
  await tab.cdp("Page.bringToFront");
  const version = (await get("/api/sessions/" + result.post)).pipeline.version;
  await change(18);
  assert.ok(await tab.click(".pw-bad .pw-ways .btn--dark"));
  assert.ok(await until(async () => (await get("/api/sessions/" + result.post)).pipeline.version > version && (await words()).includes("18"), 10000), await words());
  assert.equal((await get(page)).widgets[0].data.value, 18);
  check(true, "A second edit invalidates the comparison and shows the new value");
  assert.ok(await ready(), await words());
  assert.ok(await tab.click(".pw-bad .pw-ways .btn--dark"));
  assert.ok(await until(async () => (await evidence())?.status === "succeeded", 10000), JSON.stringify(await evidence()));
  assert.equal((await get(page)).widgets[0].data.value, 42);
  assert.equal(fs.readFileSync(file, "utf8").trim(), "yes");
  assert.equal((await get("/api/sessions/" + result.post)).pipeline.visits.length, 2);
  check(true, "Use saved result writes once, advances to Report and never reruns the command");

  // Removing the widget during a new visit also conflicts, but accepting that
  // result cannot write to the missing widget. The owner needs a way to retry.
  run = await post(url + "/run", {});
  const commands = () => fs.readFileSync(file, "utf8").trim().split("\n").length;
  assert.ok(await until(async () => commands() === 2, 12000));
  await post(page + "/write", { remove: ["count"] });
  const removed = await until(async () => {
    const x = await evidence();
    return x?.status === "failed" && x;
  }, 11000);
  assert.ok(removed, JSON.stringify(await evidence()));
  await tab.go("#/threads/" + removed.post + "?page=1");
  assert.ok(await ready(), await words());
  assert.ok(await tab.click(".pw-bad .pw-ways .btn--dark"));
  assert.ok(await until(async () => (await words()).split("\n").includes("Retry"), 10000), await words());
  assert.doesNotMatch(await words(), /Retry delivery|Use saved result/);
  assert.equal(commands(), 2);
  assert.equal((await get(page)).widgets.length, 0);
  check(true, "Removing a widget leaves Retry available without rerunning the command or restoring the widget");
  check(!app.errors.length, "No browser exceptions", JSON.stringify(app.errors).slice(0, 800));
} catch (e) {
  await tab.shot("flow-conflict-error");
  check(false, "Conflict in Chrome", e.stack + "\n" + await words() + "\n" + JSON.stringify(app.errors).slice(0, 600));
} finally {
  await app.end();
}
