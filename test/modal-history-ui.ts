#!/usr/bin/env node
// Modals the address shows (?open=, ?machine=, the board's &open=<thread>), shut in a real browser: shutting one takes
// Back past the steps it made, so Back doesn't show it again (lib/route.ts closeTo). Add machine and a machine's panel
// (people/MachinesTab.tsx), Add agent (agents/AddAgentDialog.tsx) and a thread over the board (feed/Board.tsx).
// Run: node test/modal-history-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("modal-history-ui", 7480, 10);
const { req } = t;
try {
  await req("POST", "/api/procs/box-1/post", { body: { title: "Rotate the keys" } });
  await req("POST", "/api/procs/box-1/status", { body: { state: "idle", turn: "end" } });
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "kite", agent: "Claude", session_id: "sess-b", cwd: t.project } });
  await req("POST", "/api/procs/box-2/post", { body: { title: "Book the venue" } });
  await req("POST", "/api/procs/box-2/status", { body: { state: "idle", turn: "end" } });
  const tab = await t.openTab();
  const MACHINES = "#/people/oscar/machines";
  const AGENTS = "#/people/oscar/agents";
  const hash = () => tab.js("location.hash") as Promise<string>;
  const modal = () => tab.js(`document.querySelector("dialog[open]")?.getAttribute("aria-label") || ""`) as Promise<string>;
  const steps = () => tab.js("history.length") as Promise<number>;
  // Somewhere in the app, as a link or ⌘K takes you: a new step.
  const to = async (href: string) => {
    await tab.js(`location.hash = ${JSON.stringify(href)}`);
    await until(async () => (await hash()) === href, 8000);
  };
  const back = async () => {
    const was = await hash();
    await tab.js("history.back()");
    await until(async () => (await hash()) !== was, 4000);
    await sleep(300);
  };
  const shut = async (how: "esc" | "x") => {
    if (how === "esc") await tab.key("Escape");
    else await tab.click(`dialog[open] [aria-label="Close"]`);
    await until(async () => !(await modal()), 4000);
    await sleep(300);
  };
  const opened = (label: RegExp) => until(async () => label.test(await modal()), 8000);

  // ---------- Add machine ----------
  for (const how of ["esc", "x"] as const) {
    await tab.go("#/people/oscar");
    await to(MACHINES);
    await tab.click(`#set-machines a[href="${MACHINES}?open=machine"]`);
    const up = await opened(/^Add machine$/);
    await shut(how);
    const after = await hash();
    await back();
    const then = { hash: await hash(), modal: await modal() };
    check(!!up && after === MACHINES && then.hash === "#/people/oscar" && !then.modal, `Add machine, opened from Machines and shut with ${how === "esc" ? "Esc" : "its ✕"}: Back leaves Machines, without showing it again (${JSON.stringify({ after, then })})`);
  }
  await tab.go(`${MACHINES}?open=machine`);
  await opened(/^Add machine$/);
  const before = await steps();
  await shut("esc");
  check((await hash()) === MACHINES && (await steps()) === before, `Add machine, opened from a link to it: shutting it adds no step to Back (${await hash()}, ${before} → ${await steps()})`);

  // ---------- A machine's panel, and a step of it ----------
  await tab.go("#/people/oscar");
  await to(MACHINES);
  const row = `#set-machines .set-rows button[aria-haspopup="dialog"]`;
  await until(() => tab.js(`!!document.querySelector(${JSON.stringify(row)})`), 10e3);
  await tab.click(row);
  const name = await until(() => modal(), 8000);
  const access = `dialog[open] button[aria-haspopup="dialog"]`;
  const stepped = !!(await until(() => tab.js(`[...document.querySelectorAll(${JSON.stringify(access)})].some((b) => b.textContent.trim() === "Access")`), 10e3));
  await tab.js(`[...document.querySelectorAll(${JSON.stringify(access)})].find((b) => b.textContent.trim() === "Access").click()`);
  await until(async () => (await hash()).includes("open=access"), 4000);
  await back();
  const inside = { hash: await hash(), modal: await modal() };
  check(stepped && inside.hash.includes("machine=") && !inside.hash.includes("open=access") && inside.modal === name, `Back from a step of a machine's panel goes to the panel, as it did (${JSON.stringify(inside)})`);
  await tab.js(`[...document.querySelectorAll(${JSON.stringify(access)})].find((b) => b.textContent.trim() === "Access").click()`);
  await until(async () => (await hash()).includes("open=access"), 4000);
  await shut("x");
  const shutAt = await hash();
  await back();
  const left = { hash: await hash(), modal: await modal() };
  check(shutAt === MACHINES && left.hash === "#/people/oscar" && !left.modal, `a machine's panel shut from one of its steps: Back leaves Machines, without the panel or the step (${JSON.stringify({ shutAt, left })})`);

  // ---------- Add agent, from the address (⌘K's Add agents) ----------
  await tab.go("#/people/oscar");
  await to(AGENTS);
  await to(`${AGENTS}?open=add`);
  const agentUp = await opened(/^Add agent/);
  await shut("esc");
  const agentAt = await hash();
  await back();
  check(!!agentUp && agentAt === AGENTS && (await hash()) === "#/people/oscar" && !(await modal()), `Add agent, opened over Agents and shut: Back leaves Agents in one step (${agentAt} → ${await hash()})`);

  // ---------- A machine's panel opened from a link to it, on another screen ----------
  await tab.go("#/people/oscar");
  await to(`${MACHINES}?machine=${encodeURIComponent(String(name))}`);
  await opened(new RegExp(`^${String(name)}$`));
  await until(() => tab.js(`[...document.querySelectorAll(${JSON.stringify(access)})].some((b) => b.textContent.trim() === "Access")`), 10e3);
  await tab.js(`[...document.querySelectorAll(${JSON.stringify(access)})].find((b) => b.textContent.trim() === "Access").click()`);
  await until(async () => (await hash()).includes("open=access"), 4000);
  await shut("x");
  const linkShut = await hash();
  await back();
  check(linkShut === MACHINES && (await hash()) === "#/people/oscar" && !(await modal()), `a machine's panel opened from a link on another screen, then a step: shut, Back leaves Machines without the panel (${linkShut} → ${await hash()})`);

  // ---------- A thread over the board ----------
  await tab.js(`localStorage.setItem("agentbook.feedView", "board")`);
  const card = (id: string) => `.fcard[data-thread="${id}"]`;
  const overBoard = async (id: string) => {
    await until(() => tab.js(`!!document.querySelector(${JSON.stringify(card(id))})`), 10e3);
    await tab.click(card(id));
    return until(async () => (await hash()).includes(`open=${id}`), 8000);
  };
  const shutThread = async () => {
    await tab.key("Escape");
    await until(async () => !(await hash()).includes("open="), 4000);
    await sleep(300);
  };
  await tab.go("#/people/oscar");
  await to("#/");
  const threadUp = await overBoard("sess-a");
  await shutThread();
  await back();
  check(!!threadUp && (await hash()) === "#/people/oscar", `a thread opened over the board and shut with Esc: Back leaves the board, without the thread (${await hash()})`);

  await tab.go("#/people/oscar");
  await to("#/");
  await to("#/?status=idle");
  await overBoard("sess-a");
  await shutThread();
  const filtered = await hash();
  await back();
  check(filtered === "#/?status=idle" && (await hash()) === "#/", `over a filtered board: shut, Back goes to the board before the filter, in one step (${filtered} → ${await hash()})`);

  await tab.go("#/people/oscar");
  await to("#/");
  await to("#/?status=idle");
  await to("#/");
  await overBoard("sess-a");
  await shutThread();
  await back();
  check((await hash()) === "#/?status=idle", `after a filter and back to all: shut, Back goes to the filter, and not further (${await hash()})`);

  await tab.go("#/people/oscar");
  await to("#/?open=sess-a");
  await to("#/?open=sess-b");
  await until(async () => /^#\/\?open=sess-b/.test(await hash()) && !!(await tab.js("!!document.querySelector('[data-view]')")), 8000);
  await shutThread();
  const twoShut = await hash();
  await back();
  check(twoShut === "#/" && (await hash()) === "#/people/oscar", `a thread opened over the board from a link, then another: shut, Back leaves the board, without either (${twoShut} → ${await hash()})`);

  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
