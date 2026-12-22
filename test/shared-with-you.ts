#!/usr/bin/env node
// A page and a doc shared with someone on another agentbook, from the Share button to them reading each:
//   - shared while their agentbook is off: the one who shares is told, at once and in Shared with, and the invite goes the
//     moment the other is back (the retry here is a minute away, so only being back can send it);
//   - at theirs, with a page already open: a count beside Artifacts, a row with Accept and Decline on top of Artifacts, and a row in
//     quick search; a copied link leads to those two, not to "Nothing here";
//   - Accept says yes and shows the page, whose tile stays in Artifacts, under Shared with you; Decline takes the row away;
//   - an agent of theirs isn't told of any of these;
//   - archived by alice, the doc's tile goes, and comes back with the doc; taken off the page, that tile goes.
// Two agentbooks and a real browser. Run: node test/shared-with-you.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { fakeRelay } from "./fake-relay.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
if (!irohModule()) {
  console.log("SKIP  iroh isn't installed here (npm install)");
  process.exit(0);
}

const ROOT = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shared-with-you-")));
const IROH_DIR = path.join(BASE, "iroh");
fs.mkdirSync(IROH_DIR);
const relay = await fakeRelay();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
};

interface Who {
  name: string;
  acct: string;
  base: string;
  env: NodeJS.ProcessEnv;
  proc: ReturnType<typeof spawnAgentbook> | null;
  cookie: string;
}
const HOME_DIR = path.join(BASE, "home");
const common: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_RELAY_URL: relay.url,
  HOME: HOME_DIR,
  CLAUDE_CONFIG_DIR: path.join(HOME_DIR, ".claude"),
  AGENTBOOK_HARNESS_ONE: "1",
  AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_DSH: "0",
  AGENTBOOK_NOTIFY: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_DESKTOP_DIRS: "",
  AGENTBOOK_IROH: "local",
  AGENTBOOK_IROH_DIR: IROH_DIR,
  AGENTBOOK_CONTACTS: "1",
  AGENTBOOK_CONTACTS_RETRY_MS: "60000",
  AGENTBOOK_FEED_MS: "300",
  AGENTBOOK_OPEN_WAIT_MS: "4000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];

function person(name: string, port: number): Who {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  return { name, acct: crypto.randomUUID(), base: `http://127.0.0.1:${port}`, env: { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` }, proc: null, cookie: "" };
}
function logIn(w: Who): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawnTied(process.execPath, [path.join(ROOT, "cli", "main.mjs"), "login", "--no-open", "--no-start"], { env: w.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let answered = false;
    const take = (b: Buffer) => {
      out += b;
      const code = /\b([B-Z]{4}-[B-Z]{4})\b/.exec(out)?.[1];
      if (code && !answered) {
        answered = true;
        setTimeout(() => relay.approve(code, w.acct), 50);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", (status) => resolve({ status, out }));
  });
}
function run(w: Who) {
  const fd = fs.openSync(path.join(BASE, `${w.name}.log`), "a");
  w.proc = spawnAgentbook({ env: w.env, stdio: ["ignore", fd, fd] });
}
async function stopIt(w: Who) {
  const p = w.proc;
  w.proc = null;
  if (!p || p.exitCode !== null) return;
  const gone = new Promise((r) => p.once("exit", r));
  p.kill("SIGTERM");
  await Promise.race([gone, sleep(8000)]);
}
const call = (w: Who, p: string, opts: RequestInit = {}) => fetch(w.base + p, { ...opts, headers: { ...(w.cookie ? { cookie: w.cookie } : {}), ...((opts.headers as Record<string, string>) || {}) }, signal: AbortSignal.timeout(40e3) });
const answer = async (r: Response | null): Promise<Json> => (r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 });
const get = async (w: Who, p: string) => answer(await call(w, p).catch(() => null));
const post = async (w: Who, p: string, body: unknown) => answer(await call(w, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null));
const healthy = (w: Who) => until(async () => (await fetch(w.base + "/api/health").catch(() => null))?.ok, 30e3);
async function signIn(w: Who, display: string) {
  const r = await fetch(w.base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: w.name, display_name: display }) });
  w.cookie = (r.headers.get("set-cookie") || "").split(";")[0];
}
const connectionUp = (w: Who) =>
  until(async () => {
    const d = (await get(w, "/api/contacts/connection")).connection;
    return d?.state === "up" && d.invite ? d : null;
  }, 25e3);

const [pA, pB] = await Promise.all([freePort(7500, 30), freePort(7540, 30)]);
const alice = person("alice", pA);
const bob = person("bob", pB);

try {
  for (const w of [alice, bob]) {
    const r = await logIn(w);
    if (r.status !== 0) throw new Error(`login failed for ${w.name}: ${r.out}`);
    run(w);
  }
  await Promise.all([healthy(alice), healthy(bob)]);
  await signIn(alice, "Alice");
  await signIn(bob, "Bob");
  const [dA, dB] = await Promise.all([connectionUp(alice), connectionUp(bob)]);
  if (!dA || !dB) throw new Error("contacts connections did not come up");
  await post(bob, "/api/people/find", { link: dA.invite });
  await post(bob, "/api/people/alice/contact", { act: "ask" });
  await until(async () => ((await get(alice, "/api/contacts")).asks || []).some((a: Json) => a.user === "bob"));
  await post(alice, "/api/people/bob/contact", { act: "yes" });
  check(await until(async () => ((await get(bob, "/api/contacts")).contacts || []).some((c: Json) => c.user === "alice")), "alice and bob are contacts");

  const pageId = (await post(alice, "/api/pages", { title: "How Muse works", about: "What Muse does, step by step." })).id as string;
  const docId = (await post(alice, "/api/notes", { title: "Launch plan", text: "We launch on Tuesday." })).id as string;
  const other = (await post(alice, "/api/notes", { title: "Old ideas", text: "None." })).id as string;
  const elsewhere = async (kind: string, id: string) => ((await get(alice, `/api/spaces/${kind}/${encodeURIComponent(id)}/elsewhere`)).people || []).find((p: Json) => p.username === "bob");

  // ---------- shared while bob's agentbook is off ----------
  await stopIt(bob);
  await sleep(500);
  const first = await post(alice, `/api/pages/${encodeURIComponent(pageId)}/contributors`, { user: "bob", role: "view" });
  check(first.asked === true, `the page is shared: bob is asked (${JSON.stringify(first).slice(0, 160)})`);
  const waits = await until(async () => {
    const p = await elsewhere("page", pageId);
    return p?.sent === false && p.off ? p : null;
  }, 15e3);
  check(!!waits && !Number.isNaN(Date.parse(waits.off)), `Shared with knows the invite wasn't delivered, and since when bob's agentbook is off (${JSON.stringify(waits)})`);
  const second = await post(alice, `/api/notes/${encodeURIComponent(docId)}/people`, { user: "bob", role: "view" });
  check(second.asked === true && !!second.off, `sharing with someone who's off says so at once (${JSON.stringify(second).slice(0, 160)})`);
  await post(alice, `/api/notes/${encodeURIComponent(other)}/people`, { user: "bob", role: "view" });

  const chrome = hasChrome ? await browserFor("shared-a", alice.base, alice.cookie) : null;
  const wizard = async (tab: { js: (s: string) => Promise<any> }) => {
    if (await tab.js("!!document.querySelector('[data-onboarding]')"))
      await until(() => tab.js(`(() => {
        if (!document.querySelector("[data-onboarding]")) return true;
        document.querySelector("[data-sw-open]:not(:disabled), [data-sw-skip], [data-sw-next]")?.click();
        return null;
      })()`));
  };
  const textOf = (sel: string) => `(document.querySelector(${JSON.stringify(sel)})?.innerText || "").replace(/\\s+/g, " ")`;
  if (chrome) {
    const tab = await chrome.openTab(alice.cookie);
    await tab.go("#/");
    await wizard(tab);
    await tab.go(`#/pages/${encodeURIComponent(pageId)}`);
    await until(() => tab.js(`[...document.querySelectorAll("button")].some((b) => /^Share/.test(b.innerText.trim()))`), 10e3);
    await tab.js(`[...document.querySelectorAll("button")].find((b) => /^Share/.test(b.innerText.trim())).click()`);
    const said = await until(() => tab.js(`(document.body.innerText.match(/Not delivered: agentbook offline, last online [^\\n]+/) || [])[0] || null`), 10e3);
    check(!!said, `the Share panel says so (${said})`);
    await tab.shot("sharer-not-delivered");
    check(!chrome.errors.length, `no errors on alice's page ${chrome.errors.join("\n")}`);
    await chrome.close();
  } else console.log("SKIP  no Chrome here (set CHROME to its path)");

  // ---------- bob is back ----------
  run(bob);
  const back = Date.now();
  await healthy(bob);
  await signIn(bob, "Bob");
  const asks = await until(async () => {
    const s = ((await get(bob, "/api/people/alice/spaces")).spaces || []).filter((x: Json) => x.state === "asked");
    return s.length === 3 ? s : null;
  }, 40e3);
  check(!!asks && Date.now() - back < 40e3, `the three invites arrive as bob is back, not at the next try a minute on (${Math.round((Date.now() - back) / 1000)} s)`);
  check(await until(async () => { const p = await elsewhere("page", pageId); return p?.state === "asked" && p.sent !== false; }), "and Shared with says invited, no longer undelivered");

  const link = await get(bob, `/api/open/page/${alice.acct}/${encodeURIComponent(pageId)}`);
  const there = `#/people/alice/things/${encodeURIComponent(pageId)}`;
  check(link.href === there, `a link to the page, opened before saying yes, leads there (${JSON.stringify(link)})`);
  const unknown = await get(bob, `/api/open/page/${alice.acct}/nothing-like-this`);
  check(unknown.status === 404, "one to a page bob was never asked into is still a 404");
  check(((await get(bob, "/api/people/alice/spaces")).spaces || []).every((x: Json) => x.state === "asked"), "and opening the link said yes to nothing");

  if (chrome) {
    const b = await browserFor("shared-b", bob.base, bob.cookie);
    try {
      const tab = await b.openTab(bob.cookie);
      await tab.go("#/");
      await wizard(tab);
      await tab.go("#/artifacts");
      check((await until(() => tab.js(`${textOf(".nav-unread-pill--blue")} || null`), 10e3)) === "3", "the sidebar counts three beside Artifacts");
      const rows = await until(() => tab.js(`document.querySelectorAll(".shared-asks .ctb").length === 3 ? ${textOf(".shared-asks")} : null`), 10e3);
      check(/How Muse works/.test(rows || "") && /Launch plan/.test(rows || "") && /@alice/.test(rows || ""), `Artifacts has the three on top (${rows})`);
      await tab.shot("artifacts-new");

      // One more, shared while the page is open.
      const late = (await post(alice, "/api/notes", { title: "Pricing", text: "Free." })).id as string;
      await post(alice, `/api/notes/${encodeURIComponent(late)}/people`, { user: "bob", role: "view" });
      check(await until(() => tab.js(`!!document.querySelector('[data-asked="${late}"]')`), 10e3), "one shared while the page is open shows with no reload");

      // Its link, before yes.
      await tab.go(`#/open/page/${alice.acct}/${encodeURIComponent(pageId)}`);
      const wait = await until(() => tab.js(`${textOf('.shared-wait[data-state="asked"]')} || null`), 10e3);
      check(/How Muse works/.test(wait || "") && /@alice/.test(wait || "") && /Accept/.test(wait || "") && /Decline/.test(wait || ""), `the link shows whose page, with Accept and Decline (${wait})`);
      await tab.shot("link-before-open");
      await tab.click(`.shared-wait [data-accept="${pageId}"]`);
      const body = await until(() => tab.js(`!document.querySelector(".shared-wait") && /How Muse works/.test(document.body.innerText) && /step by step/.test(document.body.innerText) ? true : null`), 15e3);
      check(body, "Accept shows the page");
      await tab.shot("page-open");

      // Accept from Artifacts; Decline.
      await tab.go("#/artifacts");
      await tab.click(`.shared-asks [data-accept="${docId}"]`);
      check(await until(() => tab.js(`location.hash === ${JSON.stringify(`#/people/alice/things/${encodeURIComponent(docId)}`)} && /We launch on Tuesday/.test(document.body.innerText)`), 15e3), "Accept in Artifacts shows the doc");
      await tab.go("#/artifacts");
      await until(() => tab.js(`!!document.querySelector('[data-asked="${other}"]')`), 10e3);
      await tab.js(`[...document.querySelector('[data-asked="${other}"]').querySelectorAll("button")].find((x) => x.innerText.trim() === "Decline").click()`);
      check(await until(() => tab.js(`!document.querySelector('[data-asked="${other}"]')`), 10e3), "Decline takes the row away");

      const tiles = await until(() => tab.js(`document.querySelectorAll(".pg-tile[data-shared]").length === 2 && !/on the way/.test(document.body.innerText) ? [...document.querySelectorAll(".pg-tile[data-shared]")].map((x) => x.innerText.replace(/\\s+/g, " ")).join(" | ") : null`), 15e3);
      check(/How Muse works/.test(tiles || "") && /Launch plan/.test(tiles || "") && /@alice's/.test(tiles || ""), `both stay in Artifacts (${tiles})`);
      await tab.shot("artifacts-after");
      await tab.click("[data-theirs]");
      check(await until(() => tab.js(`document.querySelector("[data-theirs]")?.getAttribute("aria-pressed") === "true" && [...document.querySelectorAll(".pg-tile")].every((x) => x.dataset.shared) && document.querySelectorAll(".pg-tile").length === 2`), 6000), "Shared with you shows those alone");
      await tab.shot("artifacts-shared-with-you");

      const phone = await b.openTab(bob.cookie, 390, 844);
      await phone.go("#/artifacts");
      await until(() => phone.js("!!document.querySelector('.shared-asks .ctb')"), 10e3);
      check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "a phone's Artifacts doesn't scroll sideways");
      await phone.shot("phone-artifacts");

      // Archived there, and back.
      await post(alice, `/api/notes/${encodeURIComponent(docId)}/archive`, { archived: true });
      check(await until(() => tab.js(`!document.querySelector('[data-shared="${docId}"]')`), 15e3), "archived by alice, the doc's tile goes, not left as on the way");
      await post(alice, `/api/notes/${encodeURIComponent(docId)}/archive`, { archived: false });
      check(await until(() => tab.js(`!!document.querySelector('[data-shared="${docId}"]')`), 15e3), "and is back once alice brings the doc back");

      // An agent of bob's, asking as agents do (/api/cli/ask), reads none of these: nobody put it on one.
      const hello = await post(bob, "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: BASE });
      const token = JSON.parse(fs.readFileSync(path.join(bob.env.AGENTBOOK_HOME!, "cli", "device.json"), "utf8")).token;
      const ask = async (what: string): Promise<Json> => answer(await fetch(`${bob.base}/api/cli/ask/${what}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ agent: "claude", post: "sess-a" }) }));
      const told = await until(async () => {
        const all = await Promise.all(["show", "pages/list", "notes/list"].map(ask));
        return all.every((r) => r.status === 200) ? all : null;
      }, 10e3);
      check(hello.status === 200 && !!told && !/How Muse works|Launch plan|Pricing/.test(JSON.stringify(told)), `an agent of bob's isn't told of any (${JSON.stringify(told).slice(0, 200)})`);

      // Taken off: gone.
      await post(alice, `/api/pages/${encodeURIComponent(pageId)}/contributors`, { user: "bob", remove: true });
      check(await until(() => tab.js(`!document.querySelector('[data-shared="${pageId}"]')`), 15e3), "taken off the page, the tile goes");
      check(!b.errors.length, `no errors on bob's page ${b.errors.join("\n")}`);
    } finally {
      await b.close();
    }
  }
} catch (e) {
  check(false, `ran to the end: ${(e as Error).stack}`);
} finally {
  await Promise.all([stopIt(alice), stopIt(bob)]);
  await relay.close();
  if (failures) for (const w of [alice, bob]) console.log(`--- ${w.name}'s log\n${fs.readFileSync(path.join(BASE, `${w.name}.log`), "utf8").split("\n").slice(-25).join("\n")}`);
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
