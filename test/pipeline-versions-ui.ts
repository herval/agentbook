#!/usr/bin/env node
// Pipelines that two machines have in the same repository, in a desktop browser and on a phone: Import has each once, the
// list says which has a newer version there, and its page takes that one, or goes on with an older one. A schedule goes
// along with the version in use, on each machine that has it on and isn't off.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { spawnAgentbook } from "./harness.ts";
import { check, start, until } from "./harness-chrome.ts";
import type { PipelineList, PipelineWhole } from "../plugin/shared/pipelines.ts";
import { commitFactory, digest } from "./harness-pipelines.ts";
import { closeSql, sql } from "./harness-sql.ts";

const TEST = import.meta.dirname;
const claude = (home: string) => {
  fs.mkdirSync(path.join(home, "fake-claude"), { recursive: true });
  return { AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(home, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_PIPELINES_TICK_MS: "300" };
};
// The digest, for the agent both machines have. `says`: the step's prompt, and `subject` the commit's.
function write(at: string, says = "Gather the news.", subject = "digest", name = "digest", repo = "sample") {
  const files = digest("0 9 * * 1-5", "example", repo, { "workers/writer/worker.md": '---\nworkerRole: foreman\nharness: { type: claude-code, model: "" }\n---\nYou write.' });
  const git = commitFactory(at, name, { ...files, "factory.yaml": files["factory.yaml"].replace("Gather the news.", says).replace("Daily digest", name === "digest" ? "Daily digest" : name) }, `https://github.com/example/${repo}.git`);
  git("commit", "-q", "--amend", "-m", subject);
}
// One repository on both machines, and on the first another one, and a folder that's none yet.
const places = (home: string) => {
  const dev = (...at: string[]) => path.join(home, ...at);
  return { project: dev("dev", "app"), site: dev("dev", "site"), notes: dev("dev", "notes"), lap: dev("laptop"), there: dev("laptop", "dev", "app") };
};
const app = await start("pipe-versions", 5310, 20, (home) => {
  const { project, site, notes, there } = places(home);
  write(project);
  // One that asks for what agentbook has no place for.
  commitFactory(project, "walled", { ...digest(), "factory.yaml": digest()["factory.yaml"].replace("name: Daily digest", "name: Digest behind a wall\nnetworkPolicy: {}") });
  write(site, "Read every page.", "site", "Check the site", "site");
  fs.mkdirSync(notes);
  fs.mkdirSync(path.dirname(there), { recursive: true });
  execFileSync("git", ["clone", "-q", project, there]);
  execFileSync("git", ["-C", there, "remote", "set-url", "origin", "https://github.com/example/sample.git"]);
  return { AGENTBOOK_MACHINE: "work", ...claude(home) };
});
const { req, cookie, openTab, errors, end, URL: url } = app;
const { project, site, notes, lap, there } = places(app.HOME);
type Tab = Awaited<ReturnType<typeof openTab>>;
let laptop: ReturnType<typeof spawnAgentbook> | null = null;
try {
  const asked = await req("POST", "/api/devices/start", { body: { name: "laptop" } });
  await req("POST", "/api/devices/approve", { cookie, body: { code: asked.code } });
  const token: string = (await req("GET", `/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`)).token;
  const port = Number(new URL(url).port) + 100;
  const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: lap, AGENTBOOK_MACHINE: "laptop", AGENTBOOK_PORT: String(port), AGENTBOOK_HUB: url, AGENTBOOK_HUB_TOKEN: token, AGENTBOOK_TERMINAL: "0", ...claude(lap) };
  for (const k of ["CODEX", "OPENCLAW", "HERMES", "DSH", "AGY", "GROK"]) env[`AGENTBOOK_${k}`] = "0";
  laptop = spawnAgentbook({ env, stdio: "ignore" });
  await until(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok);
  execFileSync(path.join(TEST, "../bin/agentbook-cli"), ["allow", there], { env, stdio: "ignore" });
  const add = (name: string, machine: string, at: string) => req("POST", "/api/workspaces", { cookie, body: { name, folder: { machine, path: at } } });
  const ws = await add("App", "work", project);
  await add("On the laptop", "laptop", there);
  await add("Site", "work", site);
  await add("Notes", "work", notes);
  const all = async (): Promise<PipelineList> => req("GET", "/api/pipelines", { cookie });
  const ready = await until(async () => { const one = (await all()).workspaces.find((w) => w.id === ws.id); return one.checkouts.length === 2 && one.checkouts.every((c) => c.online && c.agents.some((a) => a.harness === "claude-code")); }, 30e3);
  assert.ok(ready, `Both machines have the repository, and Claude · ${JSON.stringify((await all()).workspaces)}`);
  const look = () => req("GET", `/api/workspaces/${ws.id}/pipelines/found?again=1`, { cookie });

  const page = "#/people/oscar/pipelines";
  const words = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((n) => n.innerText.replace(/\\s+/g, " ").trim())`;
  const texts = (tab: Tab, sel: string) => tab.js(words(sel)) as Promise<string[]>;
  const text = async (tab: Tab, sel: string) => (await texts(tab, sel))[0];
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth") as Promise<boolean>;
  const press = async (tab: Tab, name: string, within = "body") => {
    const hit = await until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(within)} + " :is(button, a)")].find((b) => (b.innerText.trim() || b.ariaLabel) === ${JSON.stringify(name)} && !b.disabled && !b.closest("[inert]") && b.getClientRects().length); document.querySelectorAll("[data-hit]").forEach((x) => x.removeAttribute("data-hit")); b?.setAttribute("data-hit", ""); return !!b; })()`), 8000);
    assert.ok(hit && await tab.click("[data-hit]"), `${name} is there to press · ${await text(tab, "body")}`.slice(0, 900));
  };
  // Marks the row of a dialog or the list that has these words, to press in.
  const inRow = async (tab: Tab, sel: string, says: string) => {
    assert.ok(await until(() => tab.js(`(() => { const r = [...document.querySelectorAll(${JSON.stringify(sel)})].find((r) => r.innerText.includes(${JSON.stringify(says)})); document.querySelectorAll("[data-row]").forEach((x) => x.removeAttribute("data-row")); r?.setAttribute("data-row", ""); return !!r; })()`)), `The row of ${says}`);
    return "[data-row]";
  };
  const prompt = (tab: Tab) => tab.js(`document.querySelector('[data-f="prompt"]')?.value`) as Promise<string>;
  const dialog = ".pipe-dialog .pv-row";
  // How long ago something was, in a row's words.
  const plain = (says: string[]) => says.map((x) => x.replace(/\b(just now|\d+ ?\w+ ago)\b/g, "AGO").replace(/\b[0-9a-f]{8}\b/g, "COMMIT"));

  /* ---------- Import ---------- */
  const desktop = await openTab(), phone = await openTab(cookie, 390, 844);
  for (const [tab, at] of [[phone, "phone"], [desktop, "desktop"]] as const) {
    await tab.cdp("Page.bringToFront");
    await tab.go(page);
    check(await until(async () => (await text(tab, ".pipe-blank")) === "No pipelines yet. Import New pipeline"), `nothing's there until that's imported, ${at}`, await text(tab, ".pipes"));
    await press(tab, "Import", ".pipe-blank");
    check(await until(async () => JSON.stringify(plain(await texts(tab, dialog))) === JSON.stringify([
      "Daily digest .agents/pipelines/digest 1 step · AGO Import",
      "Digest behind a wall .agents/pipelines/walled Needs Network policy.",
      "Check the site .agents/pipelines/Check the site 1 step · AGO Import",
    ])), `Import has each once, by workspace, and why one can't be, ${at}`, JSON.stringify(plain(await texts(tab, dialog))));
    check((await texts(tab, ".pipe-dialog h4")).join() === "App,Site" && (await text(tab, ".pipe-dialog summary")) === "1 checkout unavailable" && await fits(tab), `and which checkout has none to read, ${at}`, JSON.stringify([await texts(tab, ".pipe-dialog h4"), await text(tab, ".pipe-dialog summary")]));
    await tab.shot(`pipeline-import-${at}`);
  }
  for (const name of ["Daily digest", "Check the site"]) {
    await press(desktop, "Import", await inRow(desktop, dialog, name));
    assert.ok(await until(async () => (await text(desktop, "[data-row]"))?.endsWith("Open")), `${name} is imported · ${await text(desktop, "[data-row]")}`);
  }
  check((await all()).pipelines.map((p) => `${p.name} v${p.v}`).sort().join() === "Check the site v1,Daily digest v1" && (await texts(desktop, ".pw-item h2")).length === 2, "each opens from there once that's here, with the list behind", JSON.stringify(await texts(desktop, ".pw-item")));
  await press(desktop, "Open", await inRow(desktop, dialog, "Daily digest"));
  assert.ok(await until(async () => (await prompt(desktop)) === "Gather the news."), "Its page");
  const [{ id }] = (await all()).pipelines.filter((p) => p.name === "Daily digest");
  const at = `${page}?pipeline=${id}`;
  const kept = async (): Promise<PipelineWhole> => req("GET", `/api/pipelines/${id}`, { cookie });
  const version = (tab: Tab) => text(tab, '.pipe-machine [title="Versions"]');
  check((await version(desktop)) === "v1" && !(await text(desktop, ".pw-news")), "at its first version, with nothing newer", String(await version(desktop)));

  /* ---------- a newer one ---------- */
  write(there, "Gather the news, from every team.", "Every team's news");
  await look();
  for (const [tab, on] of [[phone, "phone"], [desktop, "desktop"]] as const) {
    await tab.cdp("Page.bringToFront");
    await tab.go(page);
    check(await until(async () => (await texts(tab, ".pw-item:has(.pw-newer) h2")).join() === "Daily digest") && await fits(tab), `the list says which has a newer version, ${on}`, JSON.stringify(await texts(tab, ".pw-item")));
    await tab.shot(`pipeline-newer-list-${on}`);
    await press(tab, "Newer version", ".pw-item");
    check(await until(async () => plain([await text(tab, ".pw-news") || ""])[0] === "Newer version Every team's news · AGO Update") && (await version(tab)) === "v1" && (await prompt(tab)) === "Gather the news." && await fits(tab), `and the page what that is, with the one that's here as it was, ${on}`, `${await text(tab, ".pw-news")} · ${await version(tab)} · ${await prompt(tab)}`);
    await tab.shot(`pipeline-newer-${on}`);
  }
  await press(desktop, "Update", ".pw-news");
  check(await until(async () => (await version(desktop)) === "v2" && (await prompt(desktop)) === "Gather the news, from every team." && !(await text(desktop, ".pw-news"))), "Update takes that one", `${await version(desktop)} · ${await prompt(desktop)} · ${await text(desktop, ".pw-news")}`);

  /* ---------- an older one ---------- */
  const versions = async (tab: Tab) => {
    await tab.click('.pipe-machine [title="Versions"]');
    await until(async () => (await texts(tab, dialog)).length > 0);
  };
  await versions(desktop);
  check(JSON.stringify(plain(await texts(desktop, dialog))) === JSON.stringify(["v2 Changed Gather AGO · COMMIT · Every team's news In use", "v1 Imported AGO · COMMIT · digest Use"]), "Versions has what each changed, and the commit", JSON.stringify(plain(await texts(desktop, dialog))));
  await press(desktop, "Use", dialog);
  check(await until(async () => plain(await texts(desktop, dialog)).map((x) => x.split(" ").slice(-2).join(" ")).join() === "news Use,In use"), "Use goes back to one", JSON.stringify(await texts(desktop, dialog)));
  await desktop.shot("pipeline-versions-desktop");
  await press(desktop, "Close", ".pipe-dialog");
  await look();
  await desktop.go(page);
  await until(async () => (await texts(desktop, ".pw-item")).length === 2);
  await desktop.go(at);
  check(await until(async () => (await version(desktop)) === "v1" && (await prompt(desktop)) === "Gather the news.") && !(await text(desktop, ".pw-news")), "which stays, with the newer one no news any more", `${await version(desktop)} · ${await text(desktop, ".pw-news")}`);

  /* ---------- on both machines ---------- */
  const where = (tab: Tab) => tab.js(`(() => { const s = document.querySelector('.pipe-machine select'); return [...s.options].map((o) => (o.selected ? "*" : "") + o.text).join(); })()`) as Promise<string>;
  const move = (tab: Tab, n: number) => tab.js(`(() => { const s = document.querySelector('.pipe-machine select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "${n}"); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const on = async () => (await kept()).pipeline.on.map((s) => `${s.machine} v${s.v}`).sort().join();
  check((await where(desktop)) === "*work,laptop", "a pipeline is for either machine", await where(desktop));
  assert.ok(await desktop.click('.pw-line--edit [data-step=""]'), "Start");
  for (const [n, name] of [[0, "work"], [1, "laptop"]] as const) {
    if (n) await move(desktop, n);
    assert.ok(await until(async () => (await texts(desktop, ".pw-starts .switch"))[0] === `Runs on ${name}`), `${name}'s switch · ${await text(desktop, ".pw-starts")}`);
    assert.ok(await desktop.click(".pw-starts .switch"), "On");
    assert.ok(await until(async () => (await on()).includes(`${name} v1`)), `On at ${name} · ${await on()}`);
  }
  check(await until(async () => (await texts(desktop, ".pw-starts .switch")).join() === "Runs on laptop,Runs on work") && await desktop.js(`[...document.querySelectorAll(".pw-starts .switch input")].every((x) => x.checked)`), "a schedule is on at each by itself, and shows wherever that is", JSON.stringify(await texts(desktop, ".pw-starts .switch")));
  await desktop.shot("pipeline-both-machines");
  assert.ok(await desktop.click('.pw-line--edit [data-step="gather"]'), "Gather");
  assert.ok(await desktop.click('[data-f="prompt"]'), "What Gather does");
  await desktop.js("document.activeElement.select()");
  await desktop.type("Gather the news, in three lines.");
  await move(desktop, 0);
  check(await until(async () => (await where(desktop)) === "*work,laptop") && (await prompt(desktop)) === "Gather the news, in three lines.", "an edit goes along to the other machine", `${await where(desktop)} · ${await prompt(desktop)}`);
  await press(desktop, "Apply", ".pw-ehead");
  check(await until(async () => (await version(desktop)) === "v3" && (await on()) === "laptop v3,work v3"), "Save is the next version, and both machines start that one", `${await version(desktop)} · ${await on()}`);

  /* ---------- who does a step, at each ---------- */
  const second: Record<string, { gather: string }> = {};
  for (const [machine, home] of [["work", app.HOME], ["laptop", lap]] as const) {
    fs.mkdirSync(path.join(home, "claude-two"));
    const { status, error } = await req("POST", "/api/agents", { cookie, body: { machine, kind: "claude-code", name: `Second on ${machine}`, config_dir: path.join(home, "claude-two") } });
    assert.equal(status, 200, error);
    const is = async () => (await kept()).checkouts.find((c) => c.machine === machine).agents.find((a) => a.name === `Second on ${machine}`)?.id;
    assert.ok(await until(async () => !!(await is())), `Another Claude on ${machine}`);
    second[machine] = { gather: await is() };
  }
  await desktop.go(page);
  await until(async () => (await texts(desktop, ".pw-item")).length === 2);
  await desktop.go(at);
  await until(async () => (await version(desktop)) === "v3");
  assert.ok(await desktop.click('.pw-line--edit [data-step="gather"]'), "Gather");
  const has = async (name: string) => until(async () => (await text(desktop, '.step-options .opt-v--strong')) === name);
  for (const [n, machine] of [[0, "work"], [1, "laptop"]] as const) {
    await move(desktop, n);
    assert.ok(await desktop.click(".step-options [data-pk] button"));
    assert.ok(await desktop.click('.run-menu [data-set="agent"]'));
    await press(desktop, `Second on ${machine}`, ".pk-menu");
    await desktop.key("Escape");
    assert.ok(await has(`Second on ${machine}`), `Picked on ${machine} · ${await texts(desktop, ".step-options")}`);
  }
  await move(desktop, 0);
  check(await has("Second on work"), "who does a step on one machine is still picked after a look at the other", String(await texts(desktop, '.step-options .opt-v--strong')));
  // As after a reload, too.
  await desktop.go(page);
  await until(async () => (await texts(desktop, ".pw-item")).length === 2);
  await desktop.go(at);
  assert.ok(await desktop.click('.pw-line--edit [data-step="gather"]'), "Gather, gone on with");
  check(await has("Second on work"), "and once the edit is gone on with", String(await texts(desktop, '.step-options .opt-v--strong')));
  await press(desktop, "Apply", ".pw-ehead");
  const picked = (all: PipelineWhole["pipeline"]["picks"]) => Object.entries(all || {}).map(([machine, by]) => `${machine} ${by.gather}`).sort().join();
  check(await until(async () => picked((await kept()).pipeline.picks) === picked(second)) && (await version(desktop)) === "v3", "one Save keeps both, and makes no version", JSON.stringify([(await kept()).pipeline.picks, second]));
  const starts = (home: string) => JSON.parse(String(sql(path.join(home, "storage.db")).prepare("select data from pipeline_schedules").get()?.data)).agents.gather;
  check(await until(async () => starts(app.HOME) === second.work.gather && starts(lap) === second.laptop.gather), "and each machine's schedule goes by its own", JSON.stringify([starts(app.HOME), starts(lap), second]));
  closeSql();

  /* ---------- with one of them off ---------- */
  laptop.kill();
  assert.ok(await until(async () => (await kept()).checkouts.some((c) => c.machine === "laptop" && !c.online), 40e3), "The laptop is off");
  await phone.cdp("Page.bringToFront");
  await phone.go(at);
  assert.ok(await until(async () => (await version(phone)) === "v3"), "On the phone");
  await versions(phone);
  check(plain(await texts(phone, dialog))[0] === "v3 Changed Gather AGO In use" && await fits(phone), "Versions fits a phone", JSON.stringify(plain(await texts(phone, dialog))));
  await phone.shot("pipeline-versions-phone");
  await press(phone, "Use", await inRow(phone, dialog, "v2"));
  const late = "The schedule on laptop still starts v3: laptop is offline.";
  check(await until(async () => (await text(phone, ".toast")) === late) && (await on()) === "laptop v3,work v2", "the machine that's on goes along, and a toast says which doesn't", `${await text(phone, ".toast")} · ${await on()}`);
  await press(phone, "Close", ".pipe-dialog");
  assert.ok(await phone.click('.pw-line--edit [data-step=""]'), "Start on the phone");
  const laptops = async () => (await texts(phone, ".pw-starts")).join(" ").split("Runs on laptop")[1] || "";
  check(/^ laptop is offline\. Next .+, on v3 Use v2$/.test(await laptops()) && await phone.js(`[...document.querySelectorAll(".pw-starts button")].find((b) => b.innerText.trim() === "Use v2").disabled`) && await fits(phone), "and so does Start, until that's back", await laptops());
  await phone.shot("pipeline-laptop-off-phone");
  await press(phone, "Run", ".pw-ehead");
  check(await until(async () => (await text(phone, ".pipe-dialog .pw-foot")) === "App · work Start"), "Run has only the machine that can", await text(phone, ".pipe-dialog"));
  check(!errors.length, "no page errors", JSON.stringify(errors).slice(0, 900));
} catch (e) {
  check(false, "Versions of a pipeline in the browser", e.stack || e.message);
} finally {
  laptop?.kill();
  await end();
}
