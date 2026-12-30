#!/usr/bin/env node
// Stable shareable content links across per-user servers:
//   - plugin/shared/links.ts grammar, encoding, allowlisted sub-queries, and relay-origin checks;
//   - GET /api/open/:kind/:acct/:id for own items, threads/pages/groups contacts share, passed-on group threads
//     for non-contacts, targeted connection `want` pull-on-miss, and uniform 404 for unshared, revoked, non-contact, or
//     nonexistent items;
//   - the links the server gives out (server/core/links.ts): the relay's, never its own address, and they open here;
//   - in a real browser, where there is one: Copy link, and a link clicked in the page opens there, not in a new tab,
//     nor on the relay when it's cmd- or middle-clicked, or an agent wrote it without its account.
// Run: node test/open-links.ts

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contentLink, parseContentHash, parseContentLink, placeOf, placeWithoutAcct } from "../plugin/shared/links.ts";
import { inviteLink, readInvite } from "../server/contacts-connection.ts";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { fakeRelay } from "./fake-relay.ts";
import { closeSql, sql } from "./harness-sql.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

// ---------- 1. pure link codec (plugin/shared/links.ts) ----------
{
  const relay = "https://relay.useagentbook.com";
  const legacyRelay = "https://agentbook-relay.fly.dev";
  const acct = "acct_01JABC";
  const pageUrl = contentLink(relay, { kind: "page", acct, id: "roadmap", w: "latency" });
  check(pageUrl === "https://relay.useagentbook.com/open#page/acct_01JABC/roadmap?w=latency", "page link encodes kind, acct, id, and widget");
  const parsedPage = parseContentLink(pageUrl, relay);
  check(parsedPage && !("error" in parsedPage) && parsedPage.kind === "page" && parsedPage.acct === acct && parsedPage.id === "roadmap" && parsedPage.w === "latency", "page link round-trips cleanly");

  // Legacy fly.dev relay canonicalizes emitted links to relay.useagentbook.com, and both origins parse interchangeably.
  check(contentLink(legacyRelay, { kind: "page", acct, id: "roadmap" }) === "https://relay.useagentbook.com/open#page/acct_01JABC/roadmap", "legacy fly.dev relay emits official relay.useagentbook.com link");
  const fromLegacy = parseContentLink("https://agentbook-relay.fly.dev/open#page/acct_01JABC/roadmap", relay);
  check(fromLegacy && !("error" in fromLegacy) && fromLegacy.id === "roadmap", "relay.useagentbook.com accepts legacy fly.dev links");
  const toLegacy = parseContentLink("https://relay.useagentbook.com/open#page/acct_01JABC/roadmap", legacyRelay);
  check(toLegacy && !("error" in toLegacy) && toLegacy.id === "roadmap", "legacy fly.dev client accepts relay.useagentbook.com links");
  check(contentLink("https://relay.acme.example", { kind: "group", acct, id: "eng" }) === "https://relay.acme.example/open#group/acct_01JABC/eng", "self-hosted relay keeps its own origin");

  // Invite links follow the same canonical origin and accept official + legacy .fly.dev interchangeably.
  const sampleKey = "A".repeat(43);
  const inv = inviteLink(legacyRelay, { acct, key: sampleKey, handle: "alice" });
  check(inv.startsWith("https://relay.useagentbook.com/invite#v1."), "inviteLink canonicalizes legacy fly.dev relay to relay.useagentbook.com");
  const legacyInvUrl = inv.replace("https://relay.useagentbook.com", legacyRelay);
  const parsedLegacyInv = readInvite(legacyInvUrl, relay);
  check(!("error" in parsedLegacyInv) && parsedLegacyInv.acct === acct && parsedLegacyInv.handle === "alice", "readInvite on relay.useagentbook.com accepts legacy fly.dev invite link");
  const parsedCanonicalInv = readInvite(inv, legacyRelay);
  check(!("error" in parsedCanonicalInv) && parsedCanonicalInv.acct === acct && parsedCanonicalInv.handle === "alice", "readInvite on legacy fly.dev accepts relay.useagentbook.com invite link");
  const wrongInv = readInvite(inv.replace("https://relay.useagentbook.com", "https://other.example"), relay);
  check("error" in wrongInv && /another relay/i.test(wrongInv.error), "readInvite still rejects unrelated relays");

  // Colons and slashes in thread ids survive encoding/decoding.
  const oddId = "agent:main/sub:42";
  const threadUrl = contentLink(relay, { kind: "thread", acct, id: oddId, msg: "m1", changes: "3" });
  const parsedThread = parseContentLink(threadUrl, relay);
  check(parsedThread && !("error" in parsedThread) && parsedThread.id === oddId && parsedThread.msg === "m1" && parsedThread.changes === "3", "encoded special chars and thread sub-queries round-trip");

  // #/open/... alias parses identically to #kind/...
  const alias = parseContentHash("#/open/group/acct_01JABC/release-0-5");
  check(alias?.kind === "group" && alias.acct === acct && alias.id === "release-0-5", "#/open/<kind>/<acct>/<id> alias parses");

  // Different relay returns a clear error instead of silently opening.
  const wrongRelay = parseContentLink("https://other.example/open#page/acct_01JABC/roadmap", relay);
  check(wrongRelay && "error" in wrongRelay && /another relay/i.test(wrongRelay.error), "relay origin mismatch returns an error");

  // Disallowed sub-queries are stripped; malformed hashes return null.
  const stripped = parseContentHash("#page/acct_01JABC/roadmap?w=ok&evil=1&msg=m1");
  check(stripped?.w === "ok" && !stripped?.msg, "only allowlisted sub-queries for that kind are kept");
  for (const bad of ["", "#/pages/roadmap", "#unknown/acct_01JABC/id", "#page/bad acct/id", "#page/acct_01JABC/%E0%A4%A", "https://relay.useagentbook.com/invite#page/acct/id"]) {
    check(parseContentLink(bad, relay) === null, `rejects invalid link: ${JSON.stringify(bad)}`);
  }

  // Written without its account, an address goes to the thing on the agentbook that reads it.
  check(placeWithoutAcct("#page/roadmap?w=ok&evil=1") === `${placeOf("page", "roadmap")}?w=ok` && placeWithoutAcct(`#thread/${encodeURIComponent(oddId)}`) === placeOf("thread", oddId), "an address with no account goes to the thing here");
  for (const bad of ["", "#/pages/roadmap", "#unknown/id", "#page/", "#page/acct_01JABC/roadmap", "#page/%E0%A4%A"]) {
    check(placeWithoutAcct(bad) === null, `which this isn't: ${JSON.stringify(bad)}`);
  }
}

// ---------- 2. end-to-end multi-server connection resolution ----------
if (!irohModule()) {
  console.log("SKIP  iroh isn't installed here (npm install)");
  process.exit(failures ? 1 : 0);
}

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-open-links-")));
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
  port: number;
  base: string;
  env: NodeJS.ProcessEnv;
  home: string;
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
  AGENTBOOK_CONTACTS_RETRY_MS: "500",
  AGENTBOOK_FEED_MS: "300",
  AGENTBOOK_OPEN_WAIT_MS: "4000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "CLAUDE_JOB_DIR"]) delete common[k];

async function person(name: string, port: number, extraEnv: Record<string, string> = {}): Promise<Who> {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  const env = { ...common, ...extraEnv, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
  return { name, acct: crypto.randomUUID(), port, base: `http://127.0.0.1:${port}`, env, home, proc: null, cookie: "" };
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

const call = (w: Who, p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(w.base + p, { ...opts, headers: { ...(w.cookie ? { cookie: w.cookie } : {}), ...(opts.headers || {}) }, signal: AbortSignal.timeout(40e3) });
const get = async (w: Who, p: string): Promise<Json> => {
  const r = await call(w, p).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const post = async (w: Who, p: string, body: unknown): Promise<Json> => {
  const r = await call(w, p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return r ? { status: r.status, ...((await r.json().catch(() => ({}))) as Json) } : { status: 0 };
};
const healthy = (w: Who) => until(async () => (await fetch(w.base + "/api/health").catch(() => null))?.ok, 30e3);
async function signIn(w: Who, display: string) {
  const r = await fetch(w.base + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: w.name, display_name: display }) });
  w.cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  return r.ok;
}
const connectionUp = (w: Who) => until(async () => { const d = (await get(w, "/api/contacts/connection")).connection; return d?.state === "up" && d.invite ? d : null; }, 25e3);
const openUrl = (w: Who, kind: string, acct: string, id: string) => get(w, `/api/open/${kind}/${encodeURIComponent(acct)}/${encodeURIComponent(id)}`);

const [pA, pB, pC] = await Promise.all([freePort(6910, 30), freePort(6950, 30), freePort(6990, 30)]);
const alice = await person("alice", pA);
const bob = await person("bob", pB);
const carol = await person("carol", pC);

try {
  for (const w of [alice, bob, carol]) {
    const r = await logIn(w);
    if (r.status !== 0) throw new Error(`login failed for ${w.name}: ${r.out}`);
    run(w);
  }
  await Promise.all([healthy(alice), healthy(bob), healthy(carol)]);

  // Signed-out /api/auth/me omits acct; signed-in exposes it.
  const signedOutMe = (await (await fetch(`${alice.base}/api/auth/me`)).json()) as Json;
  check(signedOutMe.acct === undefined, "signed-out /api/auth/me never leaks acct");
  check((await fetch(`${alice.base}/api/open/page/${alice.acct}/x`)).status === 401, "signed-out /api/open returns 401");

  await signIn(alice, "Alice");
  await signIn(bob, "Bob");
  await signIn(carol, "Carol");

  const signedInMe = await get(alice, "/api/auth/me");
  check(signedInMe.acct === alice.acct, "signed-in /api/auth/me exposes own acct for canonical links");

  const [dA, dB, dC] = await Promise.all([connectionUp(alice), connectionUp(bob), connectionUp(carol)]);
  if (!dA || !dB || !dC) throw new Error("contacts connections did not come up");

  // Connect alice <-> bob and alice <-> carol (bob and carol are NOT contacts).
  for (const [from, to, inv] of [
    [bob, alice, dA.invite],
    [carol, alice, dA.invite],
  ] as [Who, Who, string][]) {
    const f = await post(from, "/api/people/find", { link: inv });
    if (f.status !== 200) throw new Error(`find failed: ${JSON.stringify(f)}`);
    await post(from, `/api/people/${f.user.username}/contact`, { act: "ask" });
    await until(async () => ((await get(to, "/api/contacts")).asks || []).some((a: Json) => a.user === from.name));
    await post(to, `/api/people/${from.name}/contact`, { act: "yes" });
    await until(async () => ((await get(from, "/api/contacts")).contacts || []).some((c: Json) => c.user === to.name));
  }

  // Alice creates talks (threads), pages and groups: one of each shared with bob, one hers alone.
  const sharedThread = (await post(alice, "/api/talks", { text: "Shared thread text", title: "Shared thread" })).id as string;
  const privThread = (await post(alice, "/api/talks", { text: "Private thread text", title: "Private thread" })).id as string;
  const sharedPage = (await post(alice, "/api/pages", { title: "Shared Roadmap" })).id as string;
  const privPage = (await post(alice, "/api/pages", { title: "Secret Notes" })).id as string;
  const sharedGroup = (await post(alice, "/api/groups", { name: "Shared Crew", brief: "Open brief" })).id as string;
  const privGroup = (await post(alice, "/api/groups", { name: "Private Crew", brief: "Closed brief" })).id as string;
  const roleOnBob = async (space: string) => ((await get(bob, "/api/people/alice/spaces")).spaces || []).find((s: Json) => s.space === space)?.state;
  await post(alice, `/api/threads/${encodeURIComponent(sharedThread)}/people`, { user: "bob" });
  await post(alice, `/api/pages/${encodeURIComponent(sharedPage)}/contributors`, { user: "bob", role: "view" });
  await post(alice, `/api/groups/${encodeURIComponent(sharedGroup)}/members`, { user: "bob", role: "view" });
  for (const [kind, id] of [["page", sharedPage], ["group", sharedGroup]]) {
    await until(() => roleOnBob(`${kind}:${id}`));
    if ((await roleOnBob(`${kind}:${id}`)) === "asked") await post(bob, `/api/people/alice/spaces/${kind}/${encodeURIComponent(id)}`, { yes: true });
  }

  // Owner resolves what's theirs, shared or not, and gets 404 on missing ids.
  check((await openUrl(alice, "thread", alice.acct, sharedThread)).href === `#/threads/${encodeURIComponent(sharedThread)}`, "owner resolves own shared thread link");
  check((await openUrl(alice, "thread", alice.acct, privThread)).href === `#/threads/${encodeURIComponent(privThread)}`, "owner resolves own private thread link");
  check((await openUrl(alice, "page", alice.acct, sharedPage)).href === `#/pages/${encodeURIComponent(sharedPage)}`, "owner resolves own page link");
  check((await openUrl(alice, "group", alice.acct, privGroup)).href === `#/groups/${encodeURIComponent(privGroup)}`, "owner resolves own private group link");
  check((await openUrl(alice, "page", alice.acct, "no-such-page")).status === 404, "owner gets 404 on unknown id");

  // The links the server gives out are the relay's: what a talk's and a feed post's answers carry, and they open here.
  const source = await post(alice, "/api/sources", { name: "Deploys" });
  const said = (await (await fetch(`${alice.base}/api/source/posts`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${source.key}` }, body: JSON.stringify({ id: "v2", title: "v2 is out" }) })).json()) as Json;
  const talk = await post(alice, "/api/talks", { text: "Where links go", title: "Links" });
  check(said.url === `${relay.url}/open#post/${alice.acct}/${said.post}`, `a feed post's link is the relay's (${said.url})`);
  check(talk.link === `${relay.url}/open#thread/${alice.acct}/${encodeURIComponent(talk.id)}`, `a thread's link is the relay's (${talk.link})`);
  const doc = (await post(alice, "/api/notes", { title: "Plan", text: "The plan." })).id as string;
  const task = (await post(alice, "/api/tasks", { text: "Ship the links", note: `Read ${talk.link} first.` })).id as string;
  const routine = await post(alice, "/api/routines", { name: "Digest", prompt: "Post a digest.", schedule: "manual" });
  const routineId = (routine.id || routine.routine?.id) as string;
  for (const [kind, id] of [["post", said.post], ["thread", talk.id], ["note", doc], ["task", task], ...(routineId ? [["routine", routineId]] : [])] as ["post" | "thread" | "note" | "task" | "routine", string][]) {
    const opened = await openUrl(alice, kind, alice.acct, id);
    check(opened.href === placeOf(kind, id), `owner resolves own ${kind} link (${opened.href || opened.error})`);
  }
  check(!!routineId, `a routine to open (${JSON.stringify(routine).slice(0, 160)})`);
  const bobPost = await openUrl(bob, "post", alice.acct, said.post);
  const bobRoutine = await openUrl(bob, "routine", alice.acct, routineId || "x");
  const bobNone = await openUrl(bob, "page", alice.acct, "does-not-exist");
  check(bobPost.status === 404 && bobRoutine.status === 404 && bobPost.error === bobNone.error && bobRoutine.error === bobNone.error, "a contact gets the same 404 for a feed post and a routine, which stay home");

  // In the page: Copy link gives the relay's, and one clicked opens there.
  if (hasChrome) {
    const browser = await browserFor("open-links", alice.base, alice.cookie);
    try {
      const tab = await browser.openTab(alice.cookie);
      await tab.go("#/");
      // A new account's first run, when there's a machine to bring threads from: the setup wizard, through each step,
      // leaving the past where it is, and open.
      if (await tab.js("!!document.querySelector('[data-onboarding]')")) {
        await until(() => tab.js(`(() => {
          if (!document.querySelector("[data-onboarding]")) return true;
          document.querySelector("[data-sw-open]:not(:disabled), [data-sw-skip], [data-sw-next]")?.click();
          return null;
        })()`));
      }
      const copies = async (hash: string, want: string, what: string) => {
        await tab.js(`(window.copied = [], navigator.clipboard.writeText = async (t) => void window.copied.push(t), location.hash = ${JSON.stringify(hash)})`);
        await until(() => tab.js(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector('[aria-label="Copy link"]')`), 10e3);
        await tab.js(`document.querySelector('[aria-label="Copy link"]').click()`);
        const got = await until(() => tab.js("window.copied[0] || null"), 3000);
        check(got === want, `Copy link on ${what} (${got})`);
      };
      await copies(placeOf("note", doc), `${relay.url}/open#note/${alice.acct}/${doc}`, "a doc");
      await copies(placeOf("page", sharedPage), `${relay.url}/open#page/${alice.acct}/${sharedPage}`, "a page");
      await copies(placeOf("thread", talk.id), talk.link, "a thread");
      await copies(placeOf("task", task), `${relay.url}/open#task/${alice.acct}/${task}`, "a task");
      const link = `[...document.querySelectorAll("a[href]")].find((a) => a.textContent.includes("/open#thread/") || a.getAttribute("href").includes("/open#thread/"))`;
      check(await until(() => tab.js(`!!(${link})`), 5000), "a task's text shows the link");
      await tab.js(`(window.opened = 0, window.open = () => (window.opened++, null), ${link}.click())`);
      check(await until(() => tab.js(`location.hash === ${JSON.stringify(placeOf("thread", talk.id))}`), 5000), "clicked, the link opens the thread in the same tab");
      const tabs = (await tab.cdp("Target.getTargets")).result?.targetInfos?.filter((x: Json) => x.type === "page" && /\/open/.test(x.url));
      check(!tabs?.length && (await tab.js("window.opened")) === 0, "and no tab opens on the relay");

      // Cmd-, ctrl- and middle-clicked, the browser (or the app around the page) opens the tab: at this page's address, not
      // the relay's, and the link is the relay's again after, for Copy Link.
      await tab.js(`location.hash = ${JSON.stringify(placeOf("task", task))}`);
      check(await until(() => tab.js(`!!(${link})`), 5000), "the task's link again");
      const goes = (type: string, how: object) => tab.js(`(async () => {
        const a = ${link}, was = [a.getAttribute("href"), a.getAttribute("target")];
        let went = null;
        addEventListener(${JSON.stringify(type)}, (e) => { went = [a.getAttribute("href"), a.getAttribute("target"), e.defaultPrevented]; e.preventDefault(); }, { once: true });
        a.dispatchEvent(new MouseEvent(${JSON.stringify(type)}, { bubbles: true, cancelable: true, composed: true, ...${JSON.stringify(how)} }));
        await new Promise((r) => setTimeout(r, 20));
        return JSON.stringify({ went, back: a.getAttribute("href") === was[0] && a.getAttribute("target") === was[1], relay: was[0].includes("/open#") });
      })()`);
      const newTab = JSON.stringify({ went: [placeOf("thread", talk.id), null, false], back: true, relay: true });
      for (const [what, type, how] of [["cmd-click", "click", { metaKey: true }], ["ctrl-click", "click", { ctrlKey: true }], ["middle-click", "auxclick", { button: 1 }]] as const) {
        const got = await goes(type, how);
        check(got === newTab, `a ${what} on the link opens its tab here (${got})`);
      }
      // An agent that writes the link from memory drops the account: clicked, or sent on here by the relay, it still opens.
      const short = `${relay.url}/open#thread/${talk.id}`;
      const shortTask = (await post(alice, "/api/tasks", { text: "Read this", note: `Read ${short}.` })).id as string;
      await tab.js(`(window.opened = 0, location.hash = ${JSON.stringify(placeOf("task", shortTask))})`);
      const shortLink = `[...document.querySelectorAll("a[href]")].find((a) => a.getAttribute("href") === ${JSON.stringify(short)})`;
      check(await until(() => tab.js(`!!(${shortLink})`), 5000), "a link with no account in it");
      await tab.js(`${shortLink}.click()`);
      check(await until(() => tab.js(`location.hash === ${JSON.stringify(placeOf("thread", talk.id))} && document.body.textContent.includes("Where links go")`), 5000), "clicked, it opens the thread here");
      check((await tab.js("window.opened")) === 0, "and no tab opens");
      await tab.go("#/");
      await tab.js(`location.hash = ${JSON.stringify(new URL(short).hash)}`);
      check(await until(() => tab.js(`!!document.querySelector('[aria-label="Copy link"]') && document.body.textContent.includes("Where links go")`), 5000), "and its address from the relay opens the thread too");
      await tab.shot("open-links");
      check(!browser.errors.length, `no errors on the page ${browser.errors.join("\n")}`);
    } finally {
      await browser.close();
    }
  } else console.log("SKIP  no Chrome here (set CHROME to its path)");

  // Pasted in a message, a share link to a thread of its person's lets the agent read it, and one for another account's
  // agentbook names nothing.
  await post(alice, "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-osprey", cwd: BASE });
  const heard = async () => ((await get(alice, "/api/procs/box-1/events?ack=1&news=1")).events || []).map((e: Json) => e.event.text || "").join("\n") as string;
  const reads = (thread: string) => get(alice, `/api/procs/box-1/thread?thread=${encodeURIComponent(thread)}`);
  await heard();
  check((await reads(talk.id)).status === 404, "before it's linked, the agent can't read the thread");
  await post(alice, "/api/sessions/sess-osprey/messages", { text: `Whose is ${contentLink(relay.url, { kind: "thread", acct: bob.acct, id: talk.id })}?` });
  check(!(await heard()).includes("Named:") && (await reads(talk.id)).status === 404, "a link for another account's agentbook names nothing");
  await post(alice, "/api/sessions/sess-osprey/messages", { text: `Go on from ${talk.link}.` });
  const told = await heard();
  check(told.includes(`- ${talk.link}: the thread "Links"`) || told.includes(`- ${talk.link}: the thread "Where links go"`), `a share link tells the agent of the thread (${told.slice(0, 300)})`);
  check(/Where links go/.test((await reads(talk.id)).text || "") && /Where links go/.test((await reads(talk.link)).text || ""), "and lets the agent read it, by its id or the link");

  // Bob resolves the thread, the page and the group alice shares with him.
  const bobThread = await until(async () => { const r = await openUrl(bob, "thread", alice.acct, sharedThread); return r.status === 200 ? r : null; });
  check(bobThread?.href === `#/people/alice/things/${encodeURIComponent(sharedThread)}`, "contact resolves shared thread link");
  const bobPage = await until(async () => { const r = await openUrl(bob, "page", alice.acct, sharedPage); return r.status === 200 ? r : null; });
  check(bobPage?.href === `#/people/alice/things/${encodeURIComponent(sharedPage)}`, "contact resolves shared page link");
  const bobGroup = await until(async () => { const r = await openUrl(bob, "group", alice.acct, sharedGroup); return r.status === 200 ? r : null; });
  check(bobGroup?.href === `#/people/alice/things/${encodeURIComponent(sharedGroup)}`, "contact resolves shared group link");

  // Remote thing detail carries owner_acct + orig_id so Copy Link matches canonical format.
  const remotePageDetail = await get(bob, `/api/people/alice/things/${encodeURIComponent(sharedPage)}`);
  check(remotePageDetail.thing?.owner_acct === alice.acct && remotePageDetail.thing?.orig_id === sharedPage, "remote thing exposes owner_acct and orig_id");

  // Bob gets uniform 404 for private items, missing ids, and unknown accounts (never leaking existence).
  const bobPrivThread = await openUrl(bob, "thread", alice.acct, privThread);
  const bobPrivPage = await openUrl(bob, "page", alice.acct, privPage);
  const bobPrivGroup = await openUrl(bob, "group", alice.acct, privGroup);
  const bobMissing = await openUrl(bob, "page", alice.acct, "does-not-exist");
  const bobUnknownAcct = await openUrl(bob, "page", carol.acct, "anything");
  check(
    bobPrivThread.status === 404 &&
      bobPrivPage.status === 404 &&
      bobPrivGroup.status === 404 &&
      bobMissing.status === 404 &&
      bobUnknownAcct.status === 404 &&
      bobPrivPage.error === bobMissing.error &&
      bobMissing.error === bobUnknownAcct.error,
    "unauthorized, private, missing, and non-contact links all return identical 404",
  );

  // Targeted `want` pull-on-miss: delete bob's cached copy of sharedPage so only an on-demand connection `want` can fetch
  // it.
  sql(path.join(bob.home, "storage.db")).prepare("delete from remote_records where rid = ?").run(sharedPage);
  const bobPulled = await openUrl(bob, "page", alice.acct, sharedPage);
  check(bobPulled.status === 200 && bobPulled.href === `#/people/alice/things/${encodeURIComponent(sharedPage)}`, "cache miss on a known contact pulls the allowed item on demand via connection want");

  // Taken off it, the same link returns 404.
  await post(alice, `/api/pages/${encodeURIComponent(sharedPage)}/contributors`, { user: "bob", remove: true });
  check(await until(async () => (await openUrl(bob, "page", alice.acct, sharedPage)).status === 404), "taken off it, a link that worked is a 404");

  // Shared group: alice invites bob and carol into privGroup; bob puts his private thread in it;
  // carol (NOT bob's contact) resolves bob's canonical thread link via alice's passed-on record.
  await post(alice, `/api/groups/${encodeURIComponent(privGroup)}/members`, { user: "bob" });
  await post(alice, `/api/groups/${encodeURIComponent(privGroup)}/members`, { user: "carol" });
  for (const member of [bob, carol]) {
    await until(async () => ((await get(member, "/api/people/alice/spaces")).spaces || []).some((s: Json) => s.space === `group:${privGroup}` && s.state === "asked"));
    await post(member, `/api/people/alice/spaces/group/${encodeURIComponent(privGroup)}`, { yes: true });
  }
  const carolGroup = await until(async () => { const r = await openUrl(carol, "group", alice.acct, privGroup); return r.status === 200 ? r : null; });
  check(carolGroup?.href === `#/people/alice/things/${encodeURIComponent(privGroup)}`, "group member resolves private group link after joining");

  // Bob puts an agent thread into alice's private group and carol resolves it with bob's canonical acct + tid.
  const project = path.join(BASE, "bob-project");
  fs.mkdirSync(project, { recursive: true });
  const hook = (env: NodeJS.ProcessEnv, event: string, input: Json, pid: string) =>
    spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], {
      input: JSON.stringify(input),
      env: { ...env, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_URL: `http://127.0.0.1:${env.AGENTBOOK_PORT}`, AGENTBOOK_PID: pid, AGENTBOOK_LABEL: "wren" },
      encoding: "utf8",
      timeout: 30e3,
    });
  const transcript = path.join(BASE, "bob-1.jsonl");
  const at = new Date().toISOString();
  fs.writeFileSync(
    transcript,
    [
      { type: "user", timestamp: at, message: { role: "user", content: "Bob's group thread" } },
      { type: "assistant", timestamp: at, message: { role: "assistant", content: [{ type: "text", text: "Totals match." }] } },
    ]
      .map((l) => JSON.stringify(l))
      .join("\n") + "\n",
  );
  hook(bob.env, "SessionStart", { session_id: "bob-1", cwd: project, source: "startup", transcript_path: transcript }, "970101");
  hook(bob.env, "UserPromptSubmit", { session_id: "bob-1", prompt: "Bob's group thread", cwd: project, transcript_path: transcript }, "970101");
  hook(bob.env, "Stop", { session_id: "bob-1", cwd: project, transcript_path: transcript, last_assistant_message: "Totals match." }, "970101");
  const bobSession = await until(async () => ((await stateOf((p) => get(bob, p))).sessions || []).find((s: Json) => s.id === "bob-1" || s.session_id === "bob-1"));
  const bobTid = String(bobSession?.id || "");
  const putRes = await post(bob, `/api/people/alice/spaces/group/${encodeURIComponent(privGroup)}/threads`, { post: bobTid });
  check(putRes.status === 200, `bob puts a thread into alice's group (${putRes.status})`);
  const carolPassed = await until(async () => { const r = await openUrl(carol, "thread", bob.acct, bobTid); return r.status === 200 ? r : null; }, 25e3);
  check(carolPassed?.href === `#/people/alice/things/${encodeURIComponent(`group:${privGroup}/${bobTid}`)}`, "non-contact group member resolves passed-on thread by author's canonical acct + id");

  // Remote passed-on thread detail carries author_acct (bob) + orig_id (bobTid) so carol copies bob's canonical link.
  const carolPassedDetail = await get(carol, `/api/people/alice/things/${encodeURIComponent(`group:${privGroup}/${bobTid}`)}`);
  check(carolPassedDetail.thing?.author_acct === bob.acct && carolPassedDetail.thing?.orig_id === bobTid, "passed-on thread exposes author_acct and orig_id for canonical Copy Link");

  // Once bob removes the thread from the group, carol gets 404 again.
  await post(bob, `/api/people/alice/spaces/group/${encodeURIComponent(privGroup)}/threads`, { post: bobTid, remove: true });
  check(await until(async () => (await openUrl(carol, "thread", bob.acct, bobTid)).status === 404, 25e3), "removing a passed-on thread from the group returns 404 for non-contacts");
} finally {
  closeSql();
  await Promise.all([stopIt(alice), stopIt(bob), stopIt(carol)]);
  await relay.close();
  fs.rmSync(BASE, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nAll open-links checks passed");
