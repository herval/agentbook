#!/usr/bin/env node
// Save presets in the group and page composers, then use each in the other; then one on a task, which its thread starts
// from; then by their names: @ in the composer, @ in a thread's box, and the panel under that box. Chrome posts to a real
// test server with a stand-in for Claude.
// Run: node test/presets-ui.ts
import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const t = await start("presets-ui", 7570, 15, (home) => {
  const fake = path.join(home, "fake-claude");
  const config = path.join(home, "claude");
  fs.mkdirSync(fake);
  fs.mkdirSync(config);
  return { FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: config };
});
try {
  const get = (p: string) => t.req("GET", p, { cookie: t.cookie });
  const make = async (p: string, body: object) => (await t.req("POST", p, { body, cookie: t.cookie })).id as string;
  const group = await make("/api/groups", { name: "Checkout" });
  const page = await make("/api/pages", { title: "Release notes" });
  const ws = await make("/api/workspaces", { folder: { path: t.project } });
  const tab = await t.openTab(t.cookie, 1440, 900);
  const chip = (key: string) => `[data-launch] [data-pk$=":${key}"] > button`;
  // The settings chip's panel has the access and Save as preset, and the presets in its Agent list; the workspace has a
  // chip of its own.
  const pick = async (key: "ws" | "preset" | "mode", value: string) => {
    await tab.click(chip(key === "ws" ? "ws" : "agent"));
    if (value.startsWith("preset:")) await tab.click('.run-menu [data-set="agent"]');
    await tab.click(`${key === "mode" ? '.run-menu [data-set="mode"]' : ".pk-menu"} [data-pk-value="${value}"]`);
    await tab.js("document.querySelector('.run-menu') && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    await until(() => tab.js("!document.querySelector('.pk-menu')"), 2000);
  };
  const says = (bird: string, within = "") => `!!document.querySelector('${within}${chip("agent")}')?.getAttribute('aria-label').startsWith('${bird}: ')`;
  const saved = (where: string) => until(async () => (await get("/api/auth/me")).presets.list.find((p: Json) => p.where === where), 5000);
  const open = async (hash: string) => {
    await tab.go(hash);
    const first = '[data-launch] .launch-opts > [data-pk$=":agent"]:first-child';
    check(await until(() => tab.js(`document.querySelector('${first}')?.offsetWidth > 0 && !document.querySelector('${chip("page")}')`), 5000), `${hash} shows the settings chip before typing and keeps the destination fixed`);
  };
  const draft = async (prompt: string, bird: string) => {
    await tab.click("[data-launch] ab-box");
    await tab.type(prompt);
    await pick("preset", `preset:${bird}`);
    check(await tab.js(says(bird)), `the chip says ${bird}`);
  };
  const send = async (prompt: string, bird: string, n = 1) => {
    await tab.click("[data-launch] [data-start]");
    const launch = await until(async () => (await stateOf(get)).launches.find((l: Json) => l.prompt === prompt && (l.session || l.error)), 8000);
    if (launch?.session) {
      const thread = await t.hello({ proc: `box-${launch.id}`, named: false, session_id: launch.session, launch: launch.id, cwd: launch.root });
      check(thread.label === `${bird} ${n}`, `the new thread takes the preset's name (${thread.label})`);
    }
    return launch;
  };

  await open(`#/groups/${group}`);
  await pick("ws", "~group");
  await pick("preset", "~save");
  const fromGroup = await saved(`group:${group}`);
  check(fromGroup?.ws === "~group", "the first preset saves the group and the group's folder");
  await open(`#/pages/${page}/threads`);
  const pagePrompt = "List the changes";
  await draft(pagePrompt, fromGroup?.bird);
  // The page swaps the sidebar for a sheet when the viewport narrows, then rebuilds the sidebar.
  const resize = (width: number) => tab.cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await resize(390);
  check(await until(() => tab.js(`document.querySelector('[data-compose-open]')?.textContent.includes('${pagePrompt}')`), 3000), "the phone sheet keeps the draft");
  await resize(1440);
  check(await until(() => tab.js(says(fromGroup?.bird)), 3000), "the sidebar keeps the selected preset after resizing");
  const onPage = await send(pagePrompt, fromGroup?.bird);
  check(onPage?.session && !onPage.error && onPage.page === page && !onPage.group && onPage.root === path.join(t.HOME, "cli", "pages", page), "the group preset keeps the draft on the page and uses the page's folder", JSON.stringify(onPage));

  await open(`#/pages/${page}/threads`);
  await pick("mode", "plan");
  await pick("ws", ws);
  await pick("preset", "~save");
  const fromPage = await saved(page);
  check(fromPage?.ws === ws && fromPage.mode === "plan", "a preset saved on a page keeps the page, workspace and mode");
  await open(`#/groups/${group}`);
  await pick("preset", `preset:${fromGroup?.bird}`);
  const groupPrompt = "Plan the release";
  await draft(groupPrompt, fromPage?.bird);
  const inGroup = await send(groupPrompt, fromPage?.bird);
  check(inGroup?.session && !inGroup.error && inGroup.group === group && !inGroup.page && inGroup.root === t.project && inGroup.mode === "plan", "the page preset starts in the open group with the saved workspace and mode", JSON.stringify(inGroup));

  // Keep the same tab. The feed's destination lasts until a reload.
  await tab.go("#/");
  await pick("preset", `preset:${fromGroup?.bird}`);
  const inCheckout = () => tab.js(`document.querySelector('${chip("page")}')?.textContent.includes('Checkout')`);
  check(await inCheckout(), "on the feed a preset sets the destination too");
  await tab.js(`location.hash = "#/pages/${page}/threads"`);
  await until(() => tab.js(`!!document.querySelector('.pg-bar ${chip("agent")}')`), 4000);
  await pick("preset", `preset:${fromPage?.bird}`);
  check(await tab.js(says(fromPage?.bird, ".pg-bar ")), "the page switched presets");
  await tab.js('location.hash = "#/"');
  check(await until(inCheckout, 4000), "a choice on the page leaves the feed's destination alone");

  // ---------- on a task ----------
  // The box a task is written in has the same chips, and keeps what's picked there to itself. All of it goes on the task,
  // and the post box has it once the task is sent.
  const has = (root: string) => tab.js(`[...document.querySelectorAll('${root} .chips .opt')].map((x) => x.textContent).join('|')`) as Promise<string>;
  const label = (box: string) => tab.js(`document.querySelector('[data-pk="${box}:agent"] > button')?.getAttribute('aria-label') || ''`) as Promise<string>;
  const feedHad = await has("[data-launch]");
  await tab.js('location.hash = "#/tasks"');
  const inTask = async (line: string, value: string) => {
    await tab.click('[data-pk="task-compose:agent"] > button');
    await tab.click(`.run-menu [data-set="${line}"]`);
    await tab.click(`.pk-menu:not(.run-menu) [data-pk-value="${value}"]`);
    await tab.key("Escape");
    await until(() => tab.js("!document.querySelector('.pk-menu')"), 2000);
  };
  await inTask("agent", `preset:${fromPage?.bird}`);
  const onTask = [await label("task-compose"), await has(".compose--task-new")];
  check(onTask[0].startsWith(`${fromPage?.bird}: `) && onTask[1].includes("Release notes"), `a preset picked for a task sets the box, and puts the task on the preset's page (${onTask.join(" / ")})`);
  await inTask("page", `group:${group}`);
  const taskText = "Plan the next release";
  await tab.click(".compose--task-new ab-box");
  await tab.type(taskText);
  await tab.click(".compose--task-new button[type=submit]");
  const task = await until(async () => (await stateOf(get)).tasks.find((x: Json) => x.text === taskText), 5000);
  check(task?.agent === "claude" && task.workspace === ws && JSON.stringify(task.run) === '{"mode":"plan"}' && task.group === group && !task.pages.length, "the task keeps all that was picked: its agent, how that starts, its workspace and its group", JSON.stringify(task));
  await tab.js('location.hash = "#/"');
  check(await until(async () => (await has("[data-launch]")) === feedHad, 3000), "and the feed's post box has its own picks still", `${await has("[data-launch]")}, not ${feedHad}`);
  await tab.js(`location.hash = "#/tasks/${task?.id}"`);
  check(await until(async () => (await label(`task:${task?.id}`)).startsWith(`${fromPage?.bird}: `), 4000), "the post box on its page has them, under the preset's name", await label(`task:${task?.id}`));
  await tab.js('location.hash = "#/tasks"');
  await tab.click('.task button[aria-label="Assign agent"]');
  check(await until(async () => (await tab.js("location.hash")) === `#/groups/${group}` && (await tab.js(says(fromPage?.bird))), 5000), "and so has its group's, once the task is sent", await tab.js("location.hash + ' ' + document.querySelector('[data-launch]')?.innerText"));
  const forTask = await send(taskText, fromPage?.bird, 2);
  check(forTask?.session && !forTask.error && forTask.group === group && forTask.root === t.project && forTask.mode === "plan", "which starts its thread that way", JSON.stringify(forTask));
  // Back to the feed as it was, for what comes next.
  await tab.go("#/");
  await pick("preset", `preset:${fromGroup?.bird}`);

  // ---------- by name: @ in the composer ----------
  const [g, p] = [fromGroup?.bird as string, fromPage?.bird as string];
  const list = () => tab.js(`(() => { const x = document.querySelector('#mention-pop'); return x ? [...x.querySelectorAll('.mp-rows > *')].map((e) => e.classList.contains('mp-h') ? '# ' + e.textContent : e.querySelector('.mp-name')?.textContent) : []; })()`) as Promise<string[]>;
  const named = async (q: string) => (await until(async () => ((await list()).length ? await list() : null), 3000)) || [q];
  const under = (rows: string[], head: string) => rows.slice(rows.indexOf(head) + 1).slice(0, 2);
  const empty = () => tab.js("document.execCommand('selectAll'); document.execCommand('delete')");
  await tab.click("[data-launch] ab-box");
  await tab.type("@");
  let rows = await named("@");
  check(rows[0] === "# Presets" && under(rows, "# Presets").sort().join() === [g, p].sort().join(), "@ in the composer lists your presets first", rows.join(" | "));
  await tab.type(p.slice(0, 4));
  await named(p);
  await tab.key("Enter");
  check(await until(() => tab.js(`${says(p)} && !document.querySelector('[data-launch] ab-box').textContent.trim()`), 3000), "one picked at the start sets the composer to the preset, and leaves nothing in the words", await tab.js("document.querySelector('[data-launch]').innerText"));
  await tab.type(`Ask @${g}`);
  rows = await named(g);
  check(rows[0] === "# Presets" && rows[1] === g, "further on it names one", rows.join(" | "));
  await tab.key("Enter");
  check(await until(() => tab.js(`${says(p)} && document.querySelector('[data-launch] ab-box').textContent.includes('@${g}')`), 3000), "which stays in the words, and leaves the composer as set", await tab.js("document.querySelector('[data-launch]').innerText"));
  await empty();

  // ---------- and in a thread's box ----------
  await t.hello({ proc: "box-host", label: "swallow", agent: "Claude", session_id: "sess-host", cwd: t.project });
  await tab.go("#/threads/sess-host");
  const box = ".cmt-form ab-box";
  await until(() => tab.js(`!!document.querySelector('${box}')`), 5000);
  await tab.click(box);
  await tab.type("ask @");
  rows = await named("@");
  check(rows[0] === "# Presets" && under(rows, "# Presets").sort().join() === [g, p].sort().join() && rows.includes("# Agents (as context)"), "@ further on in a reply lists your presets, then the agents", rows.join(" | "));
  await tab.key("Escape");
  await empty();
  const agentChip = '.launch-opts [data-pk="thread:sess-host:agent"] > button';
  const menu = () => tab.js(`[...document.querySelectorAll('.pk-menu .fb-list > *')].map((e) => e.classList.contains('pk-div') ? '# ' + e.textContent : (e.querySelector('.fb-nm-t') || e.querySelector('.fb-nm'))?.textContent)`) as Promise<string[]>;
  const openAgents = async () => {
    await tab.click(agentChip);
    await tab.click('.run-menu [data-set="agent"]');
  };
  await openAgents();
  const choices = await menu();
  const mine = choices.indexOf("# Presets");
  check(choices[0] === "# In this thread" && mine > 1 && under(choices, "# Presets").sort().join() === [g, p].sort().join() && choices[mine + 3]?.startsWith("# New subthread on "), "the reply box's Agent list has who's in the thread, then your presets, then the agents", choices.join(" | "));
  await tab.click(`.who-list [data-pk-value="preset:${p}"]`);
  // What the chip, the box and its button say of the one picked.
  const pickedNow = () => tab.js(`[document.querySelector('${agentChip} .opt-v--strong').textContent, document.querySelector('${box}').dataset.ph || document.querySelector('${box}').getAttribute('aria-placeholder'), document.querySelector('.cmt-form button[type=submit]').innerText.trim()].join(' | ')`) as Promise<string>;
  const on = (name: string) => until(async () => (await pickedNow()) === `${name} | What should ${name} do? | New subthread`, 3000);
  check(await on(p), "one picked there starts a subthread with your next message", await pickedNow());
  // Under another name it's still the one picked. × leaves the agent it had, and Undo puts it back.
  const planner = "Release planner";
  const row = (name: string, more = "") => `.who-list [data-pk-value="preset:${name}"]${more}`;
  await tab.click(agentChip);
  const agentLine = () => tab.js(`document.querySelector('.run-menu [data-set="agent"] .run-val').innerText.replace(/\\s+/g, ' ').trim()`) as Promise<string>;
  const line = await agentLine();
  await tab.click('.run-menu [data-set="agent"]');
  const ticked = await tab.js("[...document.querySelectorAll('.who-list [aria-checked=true]')].map((x) => x.dataset.pkValue).join()") as string;
  check(ticked === `preset:${p}` && line.startsWith(`${p} Claude @ `) && line.endsWith(" · new subthread"), "and is ticked in the list, alone, with its agent beside its name in the panel", `${ticked}; ${line}`);
  await tab.click(row(p, " [data-pk-rename]"));
  await tab.type(planner);
  await tab.key("Enter");
  check((await on(planner)) && (await tab.js(`!!document.querySelector('${row(planner)}')`)), "the pencil there renames it, still picked", await pickedNow());
  await tab.click(row(planner, " [data-pk-remove]"));
  check(await on("Claude"), "× there takes it out, and leaves the agent it had", await pickedNow());
  await tab.js("[...document.querySelectorAll('.toast button')].find((b) => b.textContent === 'Undo').click()");
  check(await on(planner), "Undo puts it back, picked as it was", await pickedNow());
  await tab.key("Escape");
  await tab.click(box);
  await tab.type("Plan the parser");
  await tab.click(".cmt-form button[type=submit]");
  const sub = await until(async () => (await stateOf(get)).launches.find((l: Json) => l.prompt === "Plan the parser" && (l.session || l.error)), 8000);
  check(sub?.session && sub.mode === "plan" && sub.root === t.project, "which starts as the preset has it, in its workspace", JSON.stringify(sub));
  if (sub?.session) {
    const guest = await t.hello({ proc: "box-sub", named: false, session_id: sub.session, launch: sub.id, cwd: sub.root });
    check(guest.label.startsWith(`${planner} `) && (await get("/api/sessions/sess-host")).guests?.length === 1, `a guest of the thread, under the preset's name (${guest.label})`);
  }

  // ---------- the list stays where you scroll it ----------
  for (let i = 0; i < 8; i++) await t.hello({ proc: `box-f${i}`, label: `finch${i}`, session_id: `sess-f${i}`, cwd: t.project });
  await tab.click(box);
  await tab.type("@");
  await named("@");
  const scrolled = () => tab.js("document.querySelector('#mention-pop .mp-rows')?.scrollTop") as Promise<number>;
  const [x, y] = await tab.js("(() => { const r = document.querySelector('#mention-pop .mp-rows').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()") as number[];
  await tab.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 200 });
  check(await until(async () => (await scrolled()) === 200, 3000), "the @ list scrolls", String(await scrolled()));
  await tab.js("window.draws = 0; new MutationObserver(() => window.draws++).observe(document.querySelector('#app') || document.body, { subtree: true, childList: true, characterData: true })");
  await t.hello({ proc: "box-late", label: "wren", session_id: "sess-late", cwd: t.project });
  check(await until(() => tab.js("window.draws > 0"), 5000), "a thread that starts meanwhile reaches the page");
  await sleep(300);
  check((await scrolled()) === 200, "and leaves the @ list where it was scrolled", String(await scrolled()));
  await tab.key("ArrowDown");
  check(await until(() => tab.js("(() => { const l = document.querySelector('#mention-pop .mp-rows').getBoundingClientRect(); const r = document.querySelector('#mention-pop .is-on').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; })()"), 3000), "an arrow key brings the picked row back into view");
  await tab.key("Escape");

  // ---------- and on an iPhone with its keyboard up ----------
  // Safari there shows only part of the window, and draws a fixed box higher than its numbers by as much as the keyboard
  // panned the page (web/lib/screen.ts), which put the list off the top of the screen: nothing showed for an @.
  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/threads/sess-host");
  await until(() => phone.js(`!!document.querySelector('${box}')`), 5000);
  // A tap first, as anyone's: until then the page keeps a thread just opened at its end (web/lib/scroll.ts), and would undo
  // the scroll below.
  await phone.click(box);
  await phone.js(`(() => {
    const shown = { width: innerWidth, height: 420, pageLeft: 0, get pageTop() { return scrollY; }, scale: 1, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, "visualViewport", { value: shown, configurable: true });
    document.head.appendChild(document.createElement("style")).textContent = ".mention-pop, .cmd-pop { margin-top: -320px; } body { padding-bottom: 900px; }";
    const b = document.querySelector('${box}');
    b.focus({ preventScroll: true });
    scrollBy(0, b.getBoundingClientRect().top - 300);
  })()`);
  for (const [typed, pop] of [["@", ".mention-pop"], ["/", ".cmd-pop"]]) {
    await phone.type(typed);
    const at = await until(() => phone.js(`(() => { const p = document.querySelector('${pop}'); if (!p) return null; const r = p.getBoundingClientRect(); const b = document.querySelector('.cmt-form .text-box').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), box: [Math.round(b.top), Math.round(b.bottom)] }; })()`), 4000) as { top: number; bottom: number; box: number[] } | null;
    check(at && at.top >= 0 && at.bottom <= 420 && (at.bottom <= at.box[0] || at.top >= at.box[1]), `on an iPhone with its keyboard up, the ${typed} list is on screen, clear of the box`, JSON.stringify(at));
    await phone.js("document.execCommand('selectAll'); document.execCommand('delete')");
  }

  // ---------- the settings chip's long list, on a phone ----------
  // Its find box takes the focus as the list opens, so the keyboard comes up with it: it did so over the rows.
  const { list: had } = (await get("/api/auth/me")).presets;
  for (const bird of ["crane", "dipper", "egret", "fulmar", "gannet", "hoopoe", "jackdaw", "kestrel", "linnet", "merlin"]) await t.req("POST", "/api/me/presets", { body: { save: { agent: had[0].agent, branch: `in:${bird}`, ws, bird } }, cookie: t.cookie });
  const touch = await t.openTab(t.cookie, 390, 844);
  await touch.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await touch.go("#/threads/sess-host");
  await until(() => touch.js(`!!document.querySelector('${box}')`), 5000);
  await touch.js(`(() => {
    const vv = new EventTarget();
    let height = innerHeight;
    Object.defineProperties(vv, { width: { value: innerWidth }, scale: { value: 1 }, height: { get: () => height }, pageLeft: { value: 0 }, pageTop: { get: () => scrollY } });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    window.keyboard = (up) => (height = up ? innerHeight - 400 : innerHeight, vv.dispatchEvent(new Event("resize")));
  })()`);
  const listAt = () => touch.js(`(() => { const m = document.querySelector('.pk-menu'); if (!m) return null; const r = m.getBoundingClientRect(); const q = m.querySelector('[data-pk-q]'); const f = q?.getBoundingClientRect(); return { find: !!q, typing: !!document.activeElement?.matches('input, textarea, ab-box'), top: Math.round(r.top), bottom: Math.round(r.bottom), q: f && Math.round(f.bottom), rows: Math.round(m.querySelector('.fb-list').getBoundingClientRect().height), left: visualViewport.height }; })()`) as Promise<{ find: boolean; typing: boolean; top: number; bottom: number; q: number; rows: number; left: number } | null>;
  await touch.click('[data-sub-tab=""]');
  await touch.click(box);
  await touch.click(agentChip);
  await touch.click('.run-menu [data-set="agent"]');
  const opened = await listAt();
  await touch.shot("phone-list");
  check(opened?.find && (await touch.js("!!document.activeElement?.matches('.pk-menu [data-pk-q]')")), "on a phone the Agent list, with every preset, opens with its find box focused, ready to type in", JSON.stringify(opened));
  await touch.js("keyboard(true)");
  const over = await listAt();
  await touch.shot("phone-list-keyboard");
  check(over?.typing && over.top >= 0 && over.bottom <= over.left && over.q < over.bottom && over.rows >= 100, "the keyboard comes up with it, and the list moves over that", JSON.stringify(over));
  await touch.type("kest");
  const found = () => touch.js("[...document.querySelectorAll('.pk-menu [data-pk-value]')].filter((r) => !r.hidden).map((r) => (r.querySelector('.fb-nm-t') || r.querySelector('.fb-nm')).textContent).join()");
  check(await until(async () => (await found()) === "kestrel", 3000), "what you type there finds one", String(await found()));
  await touch.js("document.activeElement.blur(); keyboard(false)");
  const down = await listAt();
  check(down && down.top >= 0 && down.bottom <= down.left, "and the list stays on screen as the keyboard goes", JSON.stringify(down));
  await touch.click('.pk-menu [data-pk-value="preset:kestrel"]');
  check(await until(() => touch.js(`document.querySelector('${agentChip}').textContent.includes('kestrel')`), 3000), "one tapped there is picked");

  // ---------- an agent your presets use, as it is, in another agent's thread ----------
  // Its plain name was only under "Agents (as context)", so the message went to the thread's own agent (out of its
  // usage) and no subthread started.
  await t.hello({ proc: "box-other", label: "heron", agent: "Codex", session_id: "sess-other", cwd: t.project });
  await tab.go("#/threads/sess-other");
  await until(() => tab.js(`!!document.querySelector('[data-comment="sess-other"] ab-box, ${box}')`), 5000);
  const saidThere = async () => ((await get("/api/sessions/sess-other")).messages || []).filter((m: Json) => m.from === "human" && !m.guest).map((m: Json) => m.text);
  const hint = () => tab.js("document.querySelector('.cmt-form .to-hint')?.textContent || ''") as Promise<string>;
  await tab.click(box);
  await tab.type("@claude");
  rows = await named("@claude");
  check(rows.includes("# Agents") && rows[rows.indexOf("# Agents") + 1] === "Claude" && rows.filter((r) => r === "Claude").length === 1, "@claude lists plain Claude to bring in, once, though presets use it", rows.join(" | "));
  await tab.js("[...document.querySelectorAll('#mention-pop .mp-row')].find((e) => e.querySelector('.mp-name').textContent === 'Claude').click()");
  await tab.type("make the 3 videos");
  check(/^Claude joins this thread/.test(await hint()), "the line under the box says Claude joins", await hint());
  await tab.click(".cmt-form button[type=submit]");
  const plain = await until(async () => (await stateOf(get)).launches.find((l: Json) => /make the 3 videos$/.test(l.prompt) && (l.session || l.error)), 8000);
  check(plain?.session && plain.agent === "claude" && plain.guest_of === "sess-other", "sent, Claude starts as a guest in a thread of its own", JSON.stringify(plain));
  check(!(await saidThere()).length, "and the thread's own agent isn't sent the message", JSON.stringify(await saidThere()));
  // By its id, as the box writes an agent whose name another of yours has too.
  await tab.click(box);
  await tab.type("ask @agent:claude for a review");
  check(!/joins|only/.test(await hint()), "an agent's id further on still brings nothing in", await hint());
  await empty();
  if (plain?.session) await t.hello({ proc: "box-plain", named: false, session_id: plain.session, launch: plain.id, cwd: plain.root });
  await t.hello({ proc: "box-third", label: "plover", agent: "Codex", session_id: "sess-third", cwd: t.project });
  await tab.go("#/threads/sess-third");
  await until(() => tab.js("!!document.querySelector('.cmt-form ab-box')"), 5000);
  await tab.click(box);
  await tab.type("@agent:claude cut the intro");
  check(/^Claude joins this thread/.test(await hint()), "a message that starts with an agent's id is to that agent", await hint());
  await tab.click(".cmt-form button[type=submit]");
  const byId = await until(async () => (await stateOf(get)).launches.find((l: Json) => /cut the intro$/.test(l.prompt) && (l.session || l.error)), 8000);
  check(byId?.session && byId.guest_of === "sess-third", "which starts as a guest, not a message to the thread's agent", JSON.stringify(byId));
  check(!t.errors.length, "no browser errors", t.errors.join("\n"));
} catch (e) {
  check(false, "presets in Chrome", String(e.stack || e));
} finally {
  await t.end();
}
