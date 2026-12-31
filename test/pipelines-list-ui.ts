#!/usr/bin/env node
// The list of pipelines and their runs, in wide and narrow windows and on a phone: the box that finds one fits in with
// what's beside it. Whoever comes back to either sees what was there at once, while that's read again, but never what they just
// changed as it was, nor anyone else's. Every workspace's runs on a machine are one request.
import assert from "node:assert/strict";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import type { PipelineList, PipelineRuns, PipelineWhole } from "../plugin/shared/pipelines.ts";
import { atWork, commitFactory, digest, importAll } from "./harness-pipelines.ts";

const TEST = import.meta.dirname;
const REPOS = { app: ["Nightly digest", "Release notes"], docs: ["Check the docs", "Weekly numbers"], site: ["Clean up branches", "Triage new issues"] };
const NAMES = Object.values(REPOS).flat().sort();
const app = await start("pipe-list", 7740, 15, (home) => {
  for (const [repo, names] of Object.entries(REPOS)) for (const name of names) {
    const files = digest("0 9 * * 1-5", "example", repo, { "workers/writer/worker.md": '---\nworkerRole: foreman\nharness: { type: claude-code, model: "" }\n---\nYou write.' });
    commitFactory(path.join(home, "dev", repo), name, { ...files, "factory.yaml": files["factory.yaml"].replace("Daily digest", name) }, `https://github.com/example/${repo}.git`);
  }
  return { AGENTBOOK_MACHINE: "work", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_PIPELINES_TICK_MS: "300" };
});
const { req, cookie, openTab, errors, end, URL: url } = app;
type Tab = Awaited<ReturnType<typeof openTab>>;
const page = "#/people/oscar/pipelines", away = "#/people/oscar/routines";
const texts = (tab: Tab, sel: string) => tab.js(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((n) => n.innerText.replace(/\\s+/g, " ").trim())`) as Promise<string[]>;
const listed = async (tab: Tab) => (await texts(tab, ".pw-item h2")).join();
const loads = (tab: Tab) => tab.js("!!document.querySelector('.pipes .loading-scene')") as Promise<boolean>;
const to = (tab: Tab, hash: string) => tab.js(`location.hash = ${JSON.stringify(hash)}`);
const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth") as Promise<boolean>;

// What a tab asks about pipelines, with the answers to `hold`'s kept from it until `go`.
async function watch(tab: Tab) {
  const asked: string[] = [], waiting: string[] = [];
  let holds = (_: string) => false;
  const go = (requestId: string) => tab.cdp("Fetch.continueRequest", { requestId });
  tab.on("Fetch.requestPaused", ({ requestId, request }) => {
    const at = request.url.replace(url, "");
    asked.push(at);
    if (holds(at)) waiting.push(requestId);
    else void go(requestId);
  });
  await tab.cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/pipeline*" }] });
  return { asked, hold: (what = (_: string) => true) => void (holds = what), go: () => ((holds = () => false), Promise.all(waiting.splice(0).map(go))) };
}

try {
  for (const repo of Object.keys(REPOS)) {
    const w = await req("POST", "/api/workspaces", { cookie, body: { name: repo, folder: { machine: "work", path: path.join(app.HOME, "dev", repo) } } });
    await importAll((at, body) => req(body ? "POST" : "GET", at, { cookie, body }), w.id);
  }
  const all = async (): Promise<PipelineList> => req("GET", "/api/pipelines", { cookie });
  assert.ok(await until(async () => (await all()).workspaces.every((w) => w.checkouts[0]?.agents.some((a) => a.harness === "claude-code"))), "Claude is on the machine");
  const { pipelines, workspaces } = await all();
  assert.equal(pipelines.map((p) => p.name).join(), NAMES.join());

  /* ---------- the box that finds one ---------- */
  const desktop = await openTab(), narrow = await openTab(cookie, 700, 800), phone = await openTab(cookie, 390, 844);
  for (const [tab, at] of [[phone, "phone"], [narrow, "narrow"], [desktop, "desktop"]] as const) {
    await tab.cdp("Page.bringToFront");
    await tab.go(page);
    assert.ok(await until(async () => (await listed(tab)) === NAMES.join()), `Every pipeline, ${at} · ${await listed(tab)}`);
    const { bar, box, input, beside } = await tab.js(`(() => {
      const at = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, right: r.right, y: r.y, w: r.width, h: r.height, mid: Math.round(r.y + r.height / 2) }; };
      const bar = document.querySelector(".pipe-tools"), input = bar.querySelector("input[type=search]"), look = getComputedStyle(input);
      return { bar: at(bar), box: at(input.parentElement), input: { font: parseFloat(look.fontSize), border: look.borderTopWidth }, beside: [...bar.querySelectorAll("select, .btn")].map(at) };
    })()`);
    check(beside.length === 3 && beside.every((x) => Math.abs(x.h - box.h) <= 1) && input.border === "0px", `the box is as tall as what's beside it, ${at}`, JSON.stringify({ box, input, beside }));
    if (at === "desktop") check(beside.every((x) => Math.abs(x.mid - box.mid) <= 1) && box.w >= 160 && box.w <= 260, "and on the same line", JSON.stringify({ box, beside }));
    // Under 16px, a phone zooms in on a box as it's gone into.
    else check(Math.abs(box.w - bar.w) <= 1 && beside.every((x) => x.y < box.y) && input.font >= 16, `and on a line of its own under the rest, with letters a phone doesn't zoom in on, ${at}`, JSON.stringify({ bar, box, input, beside }));
    assert.ok(await tab.click(".pipe-tools input"));
    await tab.type("notes");
    check((await until(async () => (await listed(tab)) === "Release notes")) && await fits(tab), `a word finds the one with that name, ${at}`, await listed(tab));
    await tab.shot(`pipelines-find-${at}`);
  }

  /* ---------- the runs, and coming back ---------- */
  const [first] = pipelines;
  const w = workspaces.find((x) => x.id === first.workspace);
  const { pipeline } = await req("GET", `/api/pipelines/${first.id}`, { cookie }) as PipelineWhole;
  const [{ machine, folder }] = w.checkouts;
  const run = (input: string) => req("POST", `/api/workspaces/${w.id}/pipelines`, { cookie, body: { machine, folder, action: "run", id: crypto.randomUUID(), version: 0, input, ...atWork(pipeline, w.checkouts[0]) } });
  assert.equal((await run("The first one")).status, 200);
  const runs = async (more = "") => (await req("GET", `/api/pipeline-runs?machine=work${more}`, { cookie }) as PipelineRuns).runs;
  assert.ok(await until(async () => (await runs())[0]?.input === "The first one"), "It ran");
  check((await runs()).map((r) => [r.workspace, r.machine, r.folder].join()).join() === [w.id, machine, folder].join() && (await runs(`&workspace=${w.id}`)).length === 1 && !(await runs(`&workspace=${workspaces.find((x) => x.id !== w.id).id}`)).length,
    "a machine's runs say where each was, or are one workspace's", JSON.stringify(await runs()));

  const net = await watch(desktop);
  const lines = async () => (await texts(desktop, ".pipe-row .pipe-line")).join();
  await to(desktop, `${page}?view=runs`);
  check(!!(await until(async () => (await lines()) === "The first one")) && net.asked.filter((x) => x.startsWith("/api/pipeline-runs")).length === 1, "Runs asks a machine once, for the runs of its three workspaces", net.asked.join(" "));
  await to(desktop, away);
  assert.ok(await until(async () => !(await desktop.js("!!document.querySelector('.pipes')"))));
  assert.equal((await run("The second one")).status, 200);
  assert.ok(await until(async () => (await runs()).length === 2));
  net.hold();
  await to(desktop, `${page}?view=runs`);
  check(!!(await until(async () => (await lines()) === "The first one", 5000)) && !(await loads(desktop)), "back in Runs, what was there shows before anything's read", `${await lines()} · ${await loads(desktop)}`);
  await to(desktop, page);
  check(!!(await until(async () => (await listed(desktop)) === NAMES.join(), 5000)) && !(await loads(desktop)), "and so does the list", `${await listed(desktop)} · ${await loads(desktop)}`);
  await to(desktop, `${page}?view=runs`);
  await net.go();
  check(!!(await until(async () => (await lines()) === "The second one,The first one", 8000)), "then what's there now", await lines());

  /* ---------- after a change ---------- */
  const press = async (sel: string, name: string) => {
    const there = await until(() => desktop.js(`(() => {
      const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)});
      document.querySelectorAll("[data-hit]").forEach((x) => delete x.dataset.hit);
      if (b) b.dataset.hit = "";
      return !!b;
    })()`));
    assert.ok(there && await desktop.click("[data-hit]"), `${name} is there to press`);
  };
  await to(desktop, `${page}?pipeline=${first.id}`);
  await press(".pipe-group button", "More");
  await press(".pw-more button", "Delete");
  net.hold((at) => at === "/api/pipelines");
  await press(".pipe-dialog button", "Delete");
  check(!!(await until(async () => (await loads(desktop)) || (await listed(desktop)))) && (await loads(desktop)) && (await desktop.js("location.hash")) === page, "after a delete, the list from before that isn't shown again", await listed(desktop));
  await net.go();
  check(!!(await until(async () => (await listed(desktop)) === NAMES.filter((n) => n !== first.name).join())), "only the one that's read then", await listed(desktop));

  /* ---------- someone else ---------- */
  await desktop.js(`fetch("/api/auth/logout", { method: "POST" })`);
  await to(desktop, away);
  await to(desktop, page);
  assert.ok(await until(() => desktop.js("document.body.classList.contains('signed-out')")), "Signed out");
  net.hold();
  // As another tab would tell this one that somebody signed in there.
  await desktop.js(`fetch("/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alice" }) })
    .then(() => window.dispatchEvent(new StorageEvent("storage", { key: "agentbook.signed-out", newValue: "false" })))`);
  assert.ok(await until(() => desktop.js("!document.body.classList.contains('signed-out')")), "Signed in as Alice");
  await to(desktop, page.replace("oscar", "alice"));
  check(!!(await until(async () => (await loads(desktop)) || (await listed(desktop)))) && (await loads(desktop)) && !(await listed(desktop)), "whoever signs in next sees none of it", await listed(desktop));
  await net.go();
  check(!!(await until(async () => (await texts(desktop, ".pipe-blank h3")).join() === "No workspaces yet.")), "but what's theirs", (await texts(desktop, ".pipes")).join());

  if (errors.length) check(false, "no errors in the page", errors.join("\n").slice(0, 1500));
} finally {
  await end();
}
