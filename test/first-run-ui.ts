#!/usr/bin/env node
// The first sign-in on a machine on nobody's account (plugin/cli/first-run.ts), in a real browser: the tab, or the app,
// whose Sign in put the machine on the account goes on signing in there by itself, also when another tab signed in
// first (the relay's page links to agentbook here), and stays signed out once its person signs out.
// (What the first run does without a browser: first-run-account.ts. The apps' sheet after it: add-mac-ui.ts.)
// Run: node test/first-run-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fakeRelay } from "./fake-relay.ts";
import { cliKey, poolPort, spawnTied, testPort } from "./harness.ts";
import { browserFor, hasChrome, sleep, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

if (!hasChrome) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}
const MAIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin", "cli", "main.mjs");
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-first-run-ui-")));
const PORT = testPort(7230, 20);
const CLI = poolPort();
// The app has the page at localhost, and the relay links to 127.0.0.1: two sites to a browser, with a sign-in each.
const APP = `http://localhost:${PORT}`;
const LINK = `http://127.0.0.1:${PORT}`;
const relay = await fakeRelay();
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_ROOT: ROOT, AGENTBOOK_PORT: String(CLI), AGENTBOOK_SERVER_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_RELAY_URL: relay.url, AGENTBOOK_MACHINE: "freshbox", AGENTBOOK_RELOAD: "0" };
for (const k of ["AGENTBOOK_HOME", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "CLAUDE_JOB_DIR", "AGENTBOOK_TEST_PEOPLE"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const pids = new Set<number>();
const chrome = await browserFor("first-run-ui", APP, "");
try {
  const daemon = spawnTied(process.execPath, [MAIN, "run", "--webui"], { env, stdio: "ignore", detached: true });
  pids.add(daemon.pid);
  await until(async () => (await fetch(APP + "/api/health")).ok, 30e3);

  const open = async (url: string) => {
    const tab = await chrome.openTab("");
    await tab.cdp("Page.navigate", { url });
    return tab;
  };
  type Tab = Awaited<ReturnType<typeof open>>;
  const me = (tab: Tab) => tab.js("fetch('/api/auth/me').then((r) => r.json()).then((a) => a.user?.id || '')");
  const signIn = "document.querySelector('[data-auth=login] button')";

  const app = await open(APP);
  check(await until(() => app.js("document.getElementById('go')?.textContent === 'Sign in'")), "a machine on nobody's account has one button, Sign in");
  await app.js("document.getElementById('go').click()");
  const code = await until(async () => relay.waiting());
  check(await until(() => app.js(`document.getElementById('say').textContent.includes(${JSON.stringify(code)})`)), "which shows the code to check on the relay's page");
  // Away while agentbook starts again, so the other tab is first for certain.
  await app.cdp("Page.navigate", { url: "about:blank" });
  relay.approve(code!);
  const up = await until(async () => {
    const h = (await (await fetch(LINK + "/api/health")).json()) as Json;
    return h.ok && !h.firstRun;
  }, 60e3);
  check(up, "after the yes, agentbook starts again on the account");

  const link = await open(LINK);
  check(await until(async () => (await me(link)) === relay.person.acct, 30e3), "the tab the relay's page opens signs in by itself", String(await me(link)));
  const other = await open(APP);
  check(await until(() => other.js(`!!${signIn}`)), "one opened by hand after that has a Sign in button");
  await sleep(1500);
  check((await me(other)) === "" && (await other.js(`!!${signIn}`)), "and waits for a press");
  await app.cdp("Page.navigate", { url: APP });
  check(await until(async () => (await me(app)) === relay.person.acct, 30e3), "the one that put the machine on the account still signs in by itself", String(await me(app)));

  await until(() => app.js("!document.querySelector('[data-auth]') && document.body.innerText.length > 20"));
  await app.js("fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => r.ok)");
  await app.cdp("Page.reload");
  check(await until(() => app.js(`!!${signIn}`)), "signed out there, the button is back");
  await sleep(1500);
  check((await me(app)) === "" && (await app.js(`!!${signIn}`)), "and nothing signs in again without a press");
} finally {
  const s = (await fetch(`http://127.0.0.1:${CLI}/api/status`, { headers: cliKey(path.join(ROOT, "accounts", relay.person.acct)) }).then((r) => r.json()).catch(() => null)) as Json | null;
  if (s?.pid) pids.add(s.pid);
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  await chrome.close();
  await sleep(500);
  await relay.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
