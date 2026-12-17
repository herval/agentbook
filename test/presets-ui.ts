#!/usr/bin/env node
// Save presets in the group and page composers, then use each in the other. Chrome posts to a real test server
// with a stand-in for Claude. Run: node test/presets-ui.ts
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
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
  const pick = async (key: string, value: string) => {
    await tab.click(chip(key));
    await tab.click(`.pk-menu [data-pk-value="${value}"]`);
  };
  const saved = (where: string) => until(async () => (await get("/api/auth/me")).presets.list.find((p: Json) => p.where === where), 5000);
  const open = async (hash: string) => {
    await tab.go(hash);
    const first = '[data-launch] .launch-opts > :is([data-save-preset], [data-pk$=":preset"]):first-child';
    check(await until(() => tab.js(`document.querySelector('${first}')?.offsetWidth > 0 && !document.querySelector('${chip("page")}')`), 5000), `${hash} shows the bookmark before typing and keeps the destination fixed`);
  };
  const draft = async (prompt: string, bird: string) => {
    await tab.click("[data-launch] ab-box");
    await tab.type(prompt);
    await pick("preset", `preset:${bird}`);
    check(await tab.js(`document.querySelector('${chip("preset")}.is-on')?.textContent === '${bird}'`), `the bookmark shows ${bird}`);
  };
  const send = async (prompt: string, bird: string) => {
    await tab.click("[data-launch] [data-start]");
    const launch = await until(async () => (await stateOf(get)).launches.find((l: Json) => l.prompt === prompt && (l.session || l.error)), 8000);
    if (launch?.session) {
      const thread = await t.hello({ proc: `box-${launch.id}`, named: false, session_id: launch.session, launch: launch.id, cwd: launch.root });
      check(thread.label === `${bird} 1`, `the new thread takes the preset's name (${thread.label})`);
    }
    return launch;
  };

  await open(`#/groups/${group}`);
  await pick("ws", "~group");
  await tab.click("[data-launch] [data-save-preset]");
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
  check(await until(() => tab.js(`document.querySelector('${chip("preset")}.is-on')?.textContent === '${fromGroup?.bird}'`), 3000), "the sidebar keeps the selected preset after resizing");
  const onPage = await send(pagePrompt, fromGroup?.bird);
  check(onPage?.session && !onPage.error && onPage.page === page && !onPage.group && onPage.root === path.join(t.HOME, "cli", "pages", page), "the group preset keeps the draft on the page and uses the page's folder", JSON.stringify(onPage));

  await open(`#/pages/${page}/threads`);
  await pick("mode", "plan");
  await pick("ws", ws);
  await pick("preset", "~save");
  const fromPage = await saved(page);
  check(fromPage?.ws === ws && fromPage.mode === "plan", "the page bookmark saves the page, workspace and mode");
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
  await until(() => tab.js(`!!document.querySelector('.pg-bar ${chip("preset")}')`), 4000);
  await pick("preset", `preset:${fromPage?.bird}`);
  check(await tab.js(`document.querySelector('.pg-bar ${chip("preset")}.is-on')?.textContent === '${fromPage?.bird}'`), "the page switched presets");
  await tab.js('location.hash = "#/"');
  check(await until(inCheckout, 4000), "a choice on the page leaves the feed's destination alone");
  check(!t.errors.length, "no browser errors", t.errors.join("\n"));
} catch (e) {
  check(false, "presets in Chrome", String(e.stack || e));
} finally {
  await t.end();
}
