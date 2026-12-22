#!/usr/bin/env node
// The one button on a thread's row in the sidebar (web/components/LeftNav.tsx), in a real browser: Dismiss on one that
// needs you, Stop on one that runs, Archive on the rest, under Machines and under Agents. None where that can't be done.
// Run: node test/sidebar-actions-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures of each)

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin");
const BG = "bg-runs";
let env: NodeJS.ProcessEnv = {};
const t = await start("sidebar-actions-ui", 5180, 20, (home) => {
  const FAKE = path.join(home, "fake-claude");
  fs.mkdirSync(FAKE);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: BG, sessionId: BG, kind: "background", state: "working", status: "busy", cwd: path.join(home, "dev", "app"), pid: 5000, name: BG }]));
  env = { FAKE_CLAUDE_DIR: FAKE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0" };
  return env;
});
const { req, cookie, HOME, URL, project } = t;
const hook = (event: string, input: object) =>
  new Promise<void>((done, fail) => {
    const mine: NodeJS.ProcessEnv = { ...process.env, ...env, AGENTBOOK_HOME: HOME, AGENTBOOK_URL: URL, AGENTBOOK_PORT: new globalThis.URL(URL).port, AGENTBOOK_PID: "7000" };
    for (const k of ["AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete mine[k];
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: mine, stdio: ["pipe", "ignore", "ignore"], timeout: 15000 });
    child.on("error", fail).on("exit", () => done());
    child.stdin.end(JSON.stringify({ session_id: BG, cwd: project, ...input }));
  });

try {
  const hello = async (name: string, title: string) => {
    await req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: project } });
    await req("POST", `/api/procs/p-${name}/post`, { body: { title } });
  };
  const status = (name: string, body: object) => req("POST", `/api/procs/p-${name}/status`, { body });
  // The harness's own thread would take one of an agent's five rows.
  await req("POST", "/api/sessions/sess-a/flag", { body: { archived: true }, cookie });
  await hello("kite", "Clean the build");
  await status("kite", { state: "idle", turn: "end" });
  await hello("tern", "Book the venue");
  await req("POST", "/api/procs/p-tern/shape", { body: { verdict: "needs_you", line: "Three things to check first" } });
  await req("POST", "/api/procs/p-tern/messages", { body: { from: "agent", text: "The build is up." } });
  await status("tern", { state: "idle", turn: "end" });
  await hello("heron", "Ship the queue");
  await req("POST", "/api/procs/p-heron/questions", { body: { title: "Merge the queue change now?", options: ["Merge now", "Not yet"] } });
  await hello("mule", "Run it by hand");
  await status("mule", { state: "working", turn: "start" });
  await hook("SessionStart", { source: "startup" });
  await hook("UserPromptSubmit", { prompt: "Speed up the importer" });

  const thread = async (id: string) => (await req("GET", `/api/sessions/${id}`, { cookie })) as Json;
  check(!!(await until(async () => (await thread(BG)).rt?.kind === "background" && (await thread(BG)).busy)), "one runs in the background, which can be stopped");

  check((await thread("tern-0001")).effective === "needs", "one needs you");

  const tab = await t.openTab(cookie, 1500, 1000);
  await tab.go("#/");
  const row = (section: string, id: string) => `.nav--${section} .wip-nav li:has(> a[href*="${id}"])`;
  const button = (section: string, id: string) => `${row(section, id)} > .side-act`;
  const has = (sel: string) => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`);
  const named = (sel: string) => tab.js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); return b ? [b.title, b.getAttribute("aria-label"), b.querySelector("use")?.getAttribute("href")].join(" ") : ""; })()`);
  const style = (sel: string) => tab.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e && { o: getComputedStyle(e).opacity, v: getComputedStyle(e).visibility, w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }; })()`) as Promise<Json>;
  const point = async (sel: string) => {
    const at = (await tab.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`)) as Json;
    await tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  };

  for (const section of ["machines", "agents"]) {
    check(!!(await until(async () => (await named(button(section, "tern-0001"))) === "Dismiss Dismiss #i-x")), `${section}: needs you has Dismiss (${await named(button(section, "tern-0001"))})`);
    check(!!(await until(async () => (await named(button(section, BG))) === "Stop Stop #i-stop")), `${section}: running has Stop (${await named(button(section, BG))})`);
    check((await has(row(section, "heron-0001"))) && !(await has(button(section, "heron-0001"))), `${section}: an open question has no button`);
    check((await has(row(section, "mule-0001"))) && !(await has(button(section, "mule-0001"))), `${section}: one in a terminal, which can't be stopped, has none`);
  }
  check((await named(button("agents", "kite-0001"))) === "Archive Archive #i-archive", `an idle one has Archive (${await named(button("agents", "kite-0001"))})`);

  const before = await style(button("agents", "tern-0001"));
  await point(row("agents", "tern-0001"));
  const after = await style(button("agents", "tern-0001"));
  const note = await style(`${row("agents", "tern-0001")} .m`);
  check(before?.o === "0" && after?.o === "1" && after.w >= 24 && after.w <= 26 && note?.v === "hidden", `shown only on the row you point at, in its status's place (${JSON.stringify({ before, after, note })})`);
  await tab.shot("sidebar-hover-needs");
  await point(row("machines", "tern-0001"));
  await tab.shot("sidebar-hover-needs-machine");

  const hash = () => tab.js("location.hash");
  await tab.click(button("machines", "tern-0001"));
  check(!!(await until(async () => (await thread("tern-0001")).effective === "idle")), "Dismiss takes it off what needs you");
  check(!!(await until(async () => !(await has(row("machines", "tern-0001"))))), "and off the machine's rows");
  check((await hash()) === "#/", `without opening the thread (${await hash()})`);
  await tab.shot("sidebar-dismissed");

  await point(row("agents", BG));
  await tab.shot("sidebar-hover-running");
  await tab.click(button("agents", BG));
  check(!!(await until(async () => !(await thread(BG)).busy)), "Stop stops it");
  check((await hash()) === "#/", `without opening the thread (${await hash()})`);

  await point(row("agents", "kite-0001"));
  await tab.shot("sidebar-hover-idle");
  await tab.click(button("agents", "kite-0001"));
  check(!!(await until(async () => (await thread("kite-0001")).archived)), "Archive archives it");
  check(!!(await until(async () => !(await has(row("agents", "kite-0001"))))), "and its row goes");
  check((await hash()) === "#/", `without opening the thread (${await hash()})`);

  // A machine lists an idle thread only while you're on it.
  await tab.go("#/threads/tern-0001");
  check(!!(await until(async () => (await named(button("machines", "tern-0001"))) === "Archive Archive #i-archive")), "so does an idle one under its machine");
  await point(row("machines", "tern-0001"));
  await tab.shot("sidebar-hover-idle-machine");

  const phone = await t.openTab(cookie, 390, 844);
  await phone.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await phone.go("#/");
  await phone.click(".top-you");
  // Clicked by script: the drawer slides in, and a click by position on the way lands on the row's link.
  await until(() => phone.js(`(() => { const b = document.querySelector('.drawer--left [data-nav="agents"] .row-fold'); b?.click(); return !!b; })()`));
  const touch = (await until(() => phone.js(`(() => { const b = document.querySelector('.drawer--left li > a[href*="heron-0001"]') && document.querySelector('.drawer--left .side-act'); const r = b?.getBoundingClientRect(); return r && { w: r.width, h: r.height, o: getComputedStyle(b).opacity, row: b.parentElement.getBoundingClientRect().height }; })()`))) as Json;
  check(!!touch && touch.o === "1" && Math.round(touch.w) >= 44 && Math.round(touch.h) >= 44 && Math.round(touch.row) >= 44, `on a phone the button is always there, big enough for a finger, on a row as tall (${JSON.stringify(touch)})`);
  await phone.shot("sidebar-phone");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
