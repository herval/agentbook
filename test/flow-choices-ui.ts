#!/usr/bin/env node
// An imported-style "Choose" gate. The routes are not the choices. Run on a
// separate agentbook with a Codex stand-in and the same row as the phone sheet.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PIPELINE_AGENT } from "../plugin/shared/pipelines.ts";
import { spawnTied } from "./harness.ts";
import { check, start, until } from "./harness-chrome.ts";
import { atWork, reviewCheckout } from "./harness-pipelines.ts";

const app = await start("flow-choices", 7848, 20, (home) => {
  const project = path.join(home, "dev", "app");
  reviewCheckout(project);
  const sock = path.join(home, "codex.sock");
  spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, path.join(home, "codex.log"), project], { stdio: "ignore" });
  return {
    AGENTBOOK_MACHINE: "desk", AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock,
    AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts"),
    AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_PIPELINES_TICK_MS: "300",
  };
});
const { req, cookie, project } = app;
const get = (p: string) => req("GET", p, { cookie });
const post = async (p: string, body: object, expected = 200) => {
  const x = await req("POST", p, { cookie, body });
  assert.equal(x.status, expected, p + " · " + JSON.stringify(x).slice(0, 400));
  return x;
};
const tab = await app.openTab(cookie, 390, 844);
const words = (sel = ".pw-ask") => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText || ""`);
const picks = () => tab.js(`[...document.querySelectorAll(".pw-ask .ask-pick b")].map(b => b.innerText.trim())`);
const fits = () => tab.js("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.pw-ask button')].every(b => b.getBoundingClientRect().right <= innerWidth)");
try {
  const ws = await post("/api/workspaces", { name: "Studio", folder: { machine: "desk", path: project } });
  const source = await until(async () => (await get("/api/pipelines")).workspaces?.find((w) => w.id === ws.id)?.checkouts.find((c) => c.agents.some((a) => a.harness === "codex")));
  assert.ok(source);
  const draft = { name: "Make a video", start: "package", steps: [
    { id: "package", name: "Pick the topic", harness: "codex", prompt: "Go slow. Offer three topics.",
      gates: [{ name: "Choose", prompt: "Which topic, and which editorial styles?", outputs: "Topic number, changes and styles." }],
      to: [{ stage: "research", when: "One topic and its styles are chosen" }, { stage: "package", when: "None of these, offer three more" }] },
    { id: "research", name: "Check the facts", harness: "codex", prompt: "Go slow. Check the selected topic.", to: [{ stage: "end" }] },
  ] };
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  async function startRun(draft: object, separate = false) {
    const { pipeline } = await post("/api/pipelines", { workspace: ws.id, draft, feed: true, flows: separate });
    const id = randomUUID();
    const agents = atWork(pipeline, source);
    if (separate) agents.picks.choose = PIPELINE_AGENT;
    const { thread } = await post(endpoint, { machine: source.machine, folder: source.folder, action: "run", version: 0, id, ...agents });
    return { id, thread, url: "/api/sessions/" + encodeURIComponent(thread), page: `#/threads/${encodeURIComponent(thread)}?page=1` };
  }
  let { id, thread, url, page } = await startRun(draft);
  const run = async () => (await get(url)).pipeline;
  async function report(result: string, fields?: object[]) {
    const v = await until(async () => {
      const r = await run();
      const worker = r.visits.at(-1).post;
      return worker && r.status === "running" && (await get("/api/sessions/" + encodeURIComponent(worker))).busy && { worker, stage: r.stage, version: r.version };
    });
    assert.ok(v, JSON.stringify(await run()));
    const proc = encodeURIComponent("codex:" + v.worker.split("~").at(-1));
    await post(`/api/procs/${proc}/pipeline-step`, { run: id, stage: v.stage, version: v.version, status: "done", result, fields });
    await post("/api/sessions/" + encodeURIComponent(v.worker) + "/stop", {});
    assert.ok(await until(async () => !(await get("/api/sessions/" + encodeURIComponent(v.worker))).busy));
  }

  await report("My favorite is the winter garden.\n\n**1. Winter garden (pick)**\n- Under glass.\n\n**2. Hay box cooker**\n- Stored heat.\n\n**3. Planting pits**\n- Dry ground.\n\n**Suggested styles:** story first, loop.");
  const version = (await run()).version;
  await post(url + "/pipeline", { action: "approve", edge: 1, version, answer: "I chose a topic" }, 409);
  await post(url + "/pipeline", { action: "approve", edge: 1, version, answers: ["Made up"] }, 409);
  assert.equal((await run()).status, "waiting");
  await tab.go(page);
  assert.ok(await until(() => tab.click('.pw-band [data-step="package/0"]')));
  assert.ok(await until(async () => (await picks()).length === 3), await words());
  assert.deepEqual(await picks(), ["1. Winter garden (pick)", "2. Hay box cooker", "3. Planting pits"]);
  assert.ok(await tab.js("document.querySelector('.pw-ask .btn--dark').disabled && !document.querySelector('.pw-ask .ask-pick.is-on')"));
  assert.doesNotMatch(await words(), /One topic and its styles are chosen/);
  assert.ok(await fits());
  await tab.js(`document.querySelector(".pw-ask").scrollIntoView({block:"center"})`);
  await tab.shot("flow-topic-list");
  assert.ok(await tab.click(".pw-report summary"));
  assert.match(await words(".pw-convo"), /Stored heat/);
  assert.ok(await tab.click(".pw-ask .pw-ways .btn--line"));
  assert.ok(await until(async () => (await run()).visits.length === 2));
  check(true, "Numbered proposals, no implicit favorite and another round without choosing");

  await report("Three fresh topics. The second uses waste heat.", [
    { label: "Topic", kind: "choice", options: ["1. Cold frame|Plant before the last frost", "2. Thermal battery|Keep a greenhouse warm after sunset", "3. Clay pot|Cool food without electricity"] },
    { label: "Editorial styles", kind: "several", options: ["Story first", "Open question", "Loop"] },
  ]);
  await post(url + "/pipeline", { action: "approve", edge: 1, version, answers: ["2. Hay box cooker"] }, 409);
  await tab.js('localStorage.setItem("agentbook.feedView", "compact")');
  await tab.go("#/?status=needs");
  assert.ok(await until(async () => (await picks()).length === 6), await words(".row-box"));
  assert.ok(await tab.click('.row-box [data-field="Topic"] .ask-pick:nth-child(2)'));
  assert.ok(await tab.js("document.querySelector('.row-box .pw-ask .btn--dark').disabled"));
  assert.ok(await tab.click(".row-box .pw-ask ab-box"));
  await tab.type("Use a winter setting.");
  await tab.js("document.activeElement.blur()");
  await tab.go(`#/?open=${encodeURIComponent(thread)}`);
  const sheet = ".tsheet .pw-ask";
  assert.ok(await until(() => tab.js("!!document.querySelector('.tsheet .pw-ask .ask-pick.is-on')")), await words(".tsheet"));
  assert.ok(await tab.click('.tsheet .pw-band [data-step="package/0"]'));
  assert.ok(await until(() => tab.js("!!document.querySelector('.tsheet .pw-report:not([open])')")));
  assert.ok(await tab.click(sheet + ' [data-field="Editorial styles"] .ask-pick:nth-child(1)'));
  assert.ok(await tab.click(sheet + ' [data-field="Editorial styles"] .ask-pick:nth-child(3)'));
  assert.equal(await words(sheet + " ab-box"), "Use a winter setting.");
  assert.ok(await fits());
  await tab.js('document.querySelector(".tsheet .pw-ask").scrollIntoView({block:"center"})');
  await tab.shot("flow-topic-choice-phone");
  assert.ok(await tab.click(sheet + " .btn--dark"));
  const worker = await until(async () => {
    const r = await run();
    return r.stage === "research" && r.visits.at(-1).post;
  }, 8000);
  assert.ok(worker, JSON.stringify(await run()));
  const text = "Topic: 2. Thermal battery\nEditorial styles: Story first, Loop\n\nUse a winter setting.";
  assert.ok((await get(url)).messages.some((m) => m.from === "human" && m.text === text));
  const next = await get("/api/sessions/" + encodeURIComponent(worker));
  assert.ok(JSON.stringify(next).includes(JSON.stringify(text).slice(1, -1)), "The worker receives the owner's exact selections and note");
  check(true, "The compact feed and sheet share one form, and the run and next step both have the answer");
  assert.ok(await until(() => tab.click('.tsheet .pw-band [data-step="research"]')));
  assert.ok(await until(() => tab.js(`location.hash === "#/threads/${encodeURIComponent(worker)}?page=1" && !!document.querySelector('.thread-page:not(.pw-run) .pw-band')`)));
  assert.ok(await until(async () => (await words(".thread-page")).includes("Thermal battery")));
  assert.equal((await words(".thread-page")).split("Thermal battery").length, 2, "The chosen topic appears once in the conversation");
  await tab.js('window.scrollBy(0, document.querySelector(".thread-page .pw-band").getBoundingClientRect().top - 148)');
  await tab.shot("flow-topic-thread-phone");
  assert.ok(await tab.click('.pw-band [data-step="package/0"]'));
  assert.ok(await until(async () => (await words(".pw-convo")).includes("Thermal battery")));
  check(true, "One tap opens the actual worker and the previous decision is reachable from there");
  await report("Checked the selected topic.");

  // A separate Approval reviews the agent's output. Returning to the agent
  // discards a tentative choice even if another way forward is available.
  ({ id, thread, url, page } = await startRun({ name: "Review topics", start: "package", steps: [
    { ...draft.steps[0], gates: [], to: [{ stage: "choose" }] },
    { id: "choose", name: "Your pick", harness: "approval", approval: true, prompt: "Which topic?",
      to: [...draft.steps[0].to, { stage: "end", when: "Save for later" }] },
    draft.steps[1],
  ] }, true));
  await report("Two more ideas.", [{ label: "Topic", kind: "choice", options: ["Garden", "Pot"] }]);
  assert.ok(await until(async () => (await run()).status === "waiting"));
  await tab.go(page);
  const enabled = () => tab.js(`[...document.querySelectorAll(".pw-ask .poll-opt")].map(b => !b.disabled)`);
  assert.ok(await until(async () => (await enabled())[1]), await words());
  assert.deepEqual(await enabled(), [false, true, false]);
  assert.ok(await tab.js('document.querySelectorAll(".pw-ask .pw-report").length === 1'));
  assert.ok(await tab.click(".pw-ask .ask-pick"));
  assert.deepEqual(await enabled(), [true, true, true]);
  assert.ok(await tab.click(".pw-ask .poll-opt:nth-child(2)"));
  const more = await until(async () => {
    const r = await run();
    if (r.visits.length !== 3 || !r.visits.at(-1).post) return;
    const own = await get("/api/sessions/" + encodeURIComponent(r.visits.at(-1).post));
    return own.messages.find((m) => m.text?.includes("None of these"));
  });
  assert.ok(more);
  assert.doesNotMatch(more.text, /Garden/);
  assert.equal((await run()).visits[1].decisions[0].to, "package");
  check(true, "A separate approval can ask for more proposals with no pick and never carries a discarded choice");
  check(!app.errors.length, "No browser exceptions", JSON.stringify(app.errors).slice(0, 600));
} catch (e) {
  await tab.shot("flow-choices-error");
  check(false, "Choosing in Chrome", e.stack + "\n" + (await words("body")).slice(-800) + "\n" + JSON.stringify(app.errors).slice(0, 600));
} finally {
  await app.end();
}
