#!/usr/bin/env node
// The owner's Agents tab in Chrome. An app can be removed while the page is
// closed, or installed again between opening the confirmation and accepting.
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("agent-removal", 7810, 25, (home) => {
  const root = path.join(home, "hermes-home");
  const profile = path.join(root, "profiles", "work");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, "profile.yaml"), "name: work\n");
  return {
    AGENTBOOK_MACHINE: "tower", HERMES_HOME: root, AGENTBOOK_HERMES: "1",
    AGENTBOOK_HERMES_BIN: path.join(home, "hermes"), AGENTBOOK_HERMES_SYNC_MS: "100",
  };
});
try {
  const profile = await until(async () => ((await t.req("GET", "/api/q/side", { cookie: t.cookie })).agents || []).find((a: { name: string }) => a.name === "Hermes work")?.id);
  const endpoint = "/api/agents/" + profile + "/remove";
  const agents = "#/people/oscar/agents";
  const remove = 'button[aria-label="Remove Hermes work from tower"]';
  const confirm = 'dialog[open][aria-label="Remove agent"] .btn--dark';
  const binary = path.join(t.HOME, "hermes");
  const cached = await t.openTab();
  await cached.cdp("Page.enable");
  await cached.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{
    const fetch = window.fetch;
    window.fetch = async (url, opts) => {
      const response = await fetch(url, opts);
      if (!String(url).startsWith("/api/runtimes?")) return response;
      const data = await response.json();
      window.cachedMissing = data.runtimes.some(r => r.kind === "hermes" && r.uninstalled);
      return Response.json({ ...data, offline: true });
    };
  }` });
  await cached.go(agents);
  check(await until(() => cached.js(`window.cachedMissing && !!document.querySelector('button[aria-label="Disable Hermes work @ tower"]')`)) &&
    !(await cached.js(`!!document.querySelector('${remove}')`)), "a cached report from an offline machine never offers removal", String(await cached.js("document.body.innerText.slice(0,700)")));
  const mobile = await t.openTab(t.cookie, 390, 844);
  await mobile.go(agents);
  const found = await until(() => mobile.js(`!!document.querySelector('${remove}')`));
  check(found, "the missing app has a Remove button", String(await mobile.js("document.body.innerText.slice(0,700)")));
  if (!found) throw new Error("Missing button");
  check(await mobile.js(`document.querySelectorAll('button[aria-label^="Remove "][aria-label$=" from tower"]').length === 1 && document.documentElement.scrollWidth <= innerWidth`), "the installed agent has no Remove button and rows fit on a phone");
  await mobile.js(`document.querySelector('${remove}').scrollIntoView({ block: "center" })`);
  await mobile.shot("agents-mobile");
  await mobile.click(remove);
  check(await mobile.js(`document.querySelector('dialog[open]')?.textContent.includes("Past threads stay")`), "confirmation explains that threads stay");
  await mobile.shot("agents-confirm");
  await mobile.key("Escape");
  check(await mobile.js(`!document.querySelector('dialog[open]') && !!document.querySelector('${remove}')`), "closing the dialog keeps the agent");

  const other = await t.req("POST", "/api/auth/test-person", { body: { username: "bob" } });
  const denied = await t.req("POST", endpoint, { cookie: other.cookie as string, body: {} });
  check(denied.status === 403 || denied.status === 404, "another account cannot remove the agent");
  await mobile.click(remove);
  fs.writeFileSync(binary, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  await mobile.click(confirm);
  check(await until(() => mobile.js(`!document.querySelector('${remove}') && !!document.querySelector('button[aria-label="Disable Hermes work @ tower"]')`)), "a reinstall while confirming keeps the agent and refreshes the row");
  fs.unlinkSync(binary);
  const desktop = await t.openTab();
  await desktop.go(agents);
  check(await until(() => desktop.js(`!!document.querySelector('${remove}')`)), "a fresh visit detects another uninstall");
  await desktop.shot("agents-desktop");
  await desktop.click('button[aria-label="Disable Hermes work @ tower"]');
  await desktop.click(".machine-off-toggle");
  check(await desktop.click(remove) && await desktop.click(confirm), "the disabled list offers removal too");
  const removed = `!document.querySelector('.machine-agents-table')?.textContent.includes("Hermes work") && !document.querySelector('.machine-off-toggle')`;
  check(await until(() => desktop.js(removed)), "the agent disappears from both lists");
  await desktop.go(agents);
  check(await until(() => desktop.js(`!!document.querySelector('.machine-agents-table') && ${removed}`)), "removal survives reload");
  check(fs.existsSync(path.join(t.HOME, "hermes-home", "profiles", "work", "profile.yaml")), "removal doesn't delete configuration files");
  check(!t.errors.length, "no browser exceptions", t.errors.join("\n"));
} catch (e) {
  check(false, String(e));
} finally {
  await t.end();
}
