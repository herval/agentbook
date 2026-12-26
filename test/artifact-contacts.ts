#!/usr/bin/env node
// Artifacts, phase 4 (design/artifacts.md, "Other agentbooks"): a page's html widgets, and artifacts, go to contacts'
// agentbooks, to run there in a frame with no site and no network, as here. alice and bob are contacts, each with a
// page and a contacts connection (as test/people.ts runs them: test/fake-relay.ts, AGENTBOOK_IROH=local).
//   - An html widget on a page alice shares with bob: its record carries its data and its code's sha256, not its code;
//     bob's page asks for the code when he opens it (want_file), her connection sends it in pieces (file_piece), and his
//     page makes the frame's document itself, sandboxed with no network. Fetched once for two versions that didn't
//     change it. A private page's widget never reaches him.
//   - An artifact of alice's: its record lists its files; opened, they come in pieces (a 3 MB picture is 18), checked
//     against their sha256, and his page frames them under a token on its own, with the artifact's CSP.
//   - A whiteboard of hers: its elements, which are rows, go with its files, so he sees the board.
//   - In Safari, which can't keep her code from sending out what he types, his page asks before it opens either, and asks
//     her connection for nothing till he says (web/lib/open-theirs.ts).
//   - Bytes that aren't the sha256 they were asked by are refused; a file of a page that didn't go to bob isn't sent
//     him, whatever he asks; and once she takes the artifact back, its files go from his page.
// Run: node test/artifact-contacts.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnAgentbook, spawnTied } from "./harness.ts";
import { fakeRelay } from "./fake-relay.ts";
import { boardFiles, png } from "./board-sample.ts";
import { sql } from "./harness-sql.ts";
import type { Json } from "./harness-types.ts";
import { irohModule } from "../plugin/contacts-connection/spawn.ts";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { askWords } from "../plugin/shared/holds-code.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(path.resolve(TEST, ".."), "plugin");
if (!irohModule()) {
  console.log("SKIP  iroh isn't installed here (npm install)");
  process.exit(0);
}
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-contacts-")));
const IROH_DIR = path.join(BASE, "iroh");
fs.mkdirSync(IROH_DIR);
const relay = await fakeRelay();

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 20e3): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(200);
  }
};
const sha = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64");

// ---------- the people and their pages ----------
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
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_RELAY_URL: relay.url, HOME: HOME_DIR, CLAUDE_CONFIG_DIR: path.join(HOME_DIR, ".claude"), AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_IROH: "local", AGENTBOOK_IROH_DIR: IROH_DIR, AGENTBOOK_CONTACTS: "1", AGENTBOOK_CONTACTS_RETRY_MS: "500", AGENTBOOK_FEED_MS: "300" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_SERVER", "AGENTBOOK_SERVER_URL", "AGENTBOOK_SERVER_HOME", "AGENTBOOK_PREVIEW_URL", "CLAUDE_JOB_DIR"]) delete common[k];
async function person(name: string, port: number): Promise<Who> {
  const home = path.join(BASE, name);
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  const env = { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: home, AGENTBOOK_MACHINE: `${name}-mbp`, AGENTBOOK_CLONE_DIR: path.join(home, "clones"), AGENTBOOK_URL: `http://localhost:${port}` };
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
const logFile = (w: Who) => path.join(BASE, `${w.name}.log`);
function run(w: Who) {
  const fd = fs.openSync(logFile(w), "a");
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
const raw = async (w: Who, p: string, headers: Record<string, string> = {}) => {
  const r = await call(w, p, { headers }).catch(() => null);
  return r ? { status: r.status, headers: Object.fromEntries(r.headers), bytes: Buffer.from(await r.arrayBuffer()) } : { status: 0, headers: {} as Record<string, string>, bytes: Buffer.alloc(0) };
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
const connectionOf = async (w: Who) => (await get(w, "/api/contacts/connection")).connection || {};
const connectionDb = (w: Who) => sql(path.join(w.home, "door", "door.db"));
const relOf = (w: Who, acct: string) => String(connectionDb(w).prepare("select rel from people where acct = ?").get(acct)?.rel || "");
// What came in at w's connection from `from`, of a kind.
const came = (w: Who, from: Who, kind: string): Json[] => (connectionDb(w).prepare("select body from inbox where kind = ? and from_acct = ?").all(kind, from.acct) as { body: string }[]).map((r) => JSON.parse(r.body));
// What w's connection sent `to`, of a kind.
const went = (w: Who, to: Who, kind: string): Json[] => (connectionDb(w).prepare("select body from outbox where kind = ? and to_acct = ?").all(kind, to.acct) as { body: string }[]).map((r) => JSON.parse(r.body));
const theirFilesOf = (w: Who) => {
  try {
    return fs.readdirSync(path.join(w.home, "server", "their-files"));
  } catch {
    return [];
  }
};
const thing = async (w: Who, from: string, id: string) => (await get(w, `/api/people/${from}/things/${encodeURIComponent(id)}`)).thing || null;

const alice = await person("alice", await freePort(6900, 40));
const bob = await person("bob", await freePort(6940, 40));
for (const w of [alice, bob]) {
  const r = await logIn(w);
  if (r.status !== 0) throw new Error(`agentbook login for ${w.name}: ${r.out}`);
}
run(alice);
run(bob);
try {
  check((await healthy(alice)) && (await healthy(bob)) && (await signIn(alice, "Alice Liddell")) && (await signIn(bob, "Bob Builder")), "alice's and bob's pages run, and each signs in");
  const aConnection = await until(async () => ((await connectionOf(alice)).state === "up" ? connectionOf(alice) : null), 30e3);
  const bConnection = await until(async () => ((await connectionOf(bob)).state === "up" ? connectionOf(bob) : null), 30e3);
  await post(alice, "/api/people/find", { link: bConnection.invite });
  await post(bob, "/api/people/find", { link: aConnection.invite });
  await post(alice, "/api/people/bob/contact", { act: "ask" });
  await until(async () => ((await get(bob, "/api/contacts")).asks || []).some((a: Json) => a.user === "alice"));
  await post(bob, "/api/people/alice/contact", { act: "yes" });
  check(await until(() => relOf(bob, alice.acct) === "contact" && relOf(alice, bob.acct) === "contact", 30e3), "they're contacts, and each connection knows it");

  // alice puts bob on a page of hers to view it, and he says yes.
  const share = async (id: string) => {
    const r = await post(alice, `/api/pages/${id}/contributors`, { user: "bob", role: "view" });
    if (r.status !== 200) return r;
    await until(async () => (await get(bob, "/api/people/alice/spaces")).spaces?.some((x: Json) => x.space === `page:${id}`), 30e3);
    return post(bob, `/api/people/alice/spaces/page/${id}`, { yes: true });
  };

  // ---------- an html widget ----------
  const JS = "document.getElementById('n').textContent = String(agentbook.data.n); document.getElementById('go').onclick = () => agentbook.open('https://example.com/');";
  const made = await post(alice, "/api/pages", { title: "Gauges" });
  const pid = made.id;
  const widget = { id: "dial", type: "html", title: "A dial", data: { html: '<p id="n">…</p><button id="go">Docs</button>', css: "p { font-size: 40px }", js: JS, data: { n: 42 }, height: 120 } };
  await post(alice, `/api/pages/${pid}/write`, { widgets: [widget] });
  await share(pid);
  const rec = await until(async () => {
    const t = await thing(bob, "alice", pid);
    return t?.body?.widgets?.some((w: Json) => w.id === "dial") ? t : null;
  }, 30e3);
  const dial = rec?.body?.widgets?.find((w: Json) => w.id === "dial");
  const code = Buffer.from(JSON.stringify({ html: widget.data.html, css: widget.data.css, js: widget.data.js }));
  check(dial?.code?.sha === sha(code) && dial.code.size === code.length && dial.data?.data?.n === 42 && !JSON.stringify(rec).includes("getElementById"), "a shared page's html widget reaches bob: its data and its code's sha256, not its code", JSON.stringify(dial));
  check(theirFilesOf(bob).length === 0 && came(alice, bob, "want_file").length === 0, "and nothing of its code comes until he opens it");
  const frameAt = `/api/people/alice/pages/${pid}/frame/dial`;
  const framed = await until(async () => {
    const r = await raw(bob, frameAt);
    return r.bytes.toString().includes('<p id="n">') ? r : null;
  }, 30e3);
  const doc = framed?.bytes.toString() || "";
  check(doc.includes(JS) && doc.includes("p { font-size: 40px }") && /"n":\s*42/.test(doc) && doc.includes("window.agentbook"), "opened, its code comes from her connection and bob's page makes it a document, with her data and his agentbook's bridge", doc.slice(0, 300));
  const csp = String(framed?.headers["content-security-policy"] || "");
  check(/sandbox allow-scripts/.test(csp) && /default-src 'none'/.test(csp) && !/connect-src/.test(csp), "served sandboxed, with no network, as a widget of his own is", csp);
  check(came(alice, bob, "want_file").length === 1 && went(alice, bob, "file_piece").length === 1 && theirFilesOf(bob).includes(sha(code)), "one want_file, one piece: kept by his page by its sha256, apart from his own files");
  // A new version that doesn't change its code: the frame needs nothing more from her.
  await post(alice, `/api/pages/${pid}/write`, { widgets: [{ id: "n1", type: "note", title: "Notes", data: { text: "v2" } }] });
  await until(async () => (await thing(bob, "alice", pid))?.body?.widgets?.some((w: Json) => w.id === "n1"), 30e3);
  const again = await raw(bob, frameAt);
  check(again.bytes.toString().includes(JS) && came(alice, bob, "want_file").length === 1, "a version that didn't change its code: its frame opens with nothing fetched again");
  // A private page's never goes.
  const priv = (await post(alice, "/api/pages", { title: "Secret gauges" })).id;
  await post(alice, `/api/pages/${priv}/write`, { widgets: [{ ...widget, id: "hush", data: { ...widget.data, html: "<p>hush</p>" } }] });
  await sleep(1500);
  check(!(await thing(bob, "alice", priv)) && (await raw(bob, `/api/people/alice/pages/${priv}/frame/hush`)).status === 404, "a private page's html widget doesn't reach bob");

  // ---------- an artifact ----------
  const BIG = crypto.randomBytes(3 * 1024 * 1024);
  const INDEX = '<!doctype html><html><head><title>Orbit</title><link rel="stylesheet" href="style.css"></head><body><h1>Orbit</h1><img src="sky.png"><script src="app.js"></script></body></html>';
  const art = await post(alice, "/api/pages/artifact", { title: "Orbit", files: { "index.html": b64(INDEX), "style.css": b64("h1 { color: teal }"), "app.js": b64("document.title = 'Orbit, running';"), "sky.png": b64(BIG) } });
  check(art.status === 200 && !!art.id, "alice uploads an artifact: 4 files, one of 3 MB", JSON.stringify(art));
  const aid = art.id;
  check((await until(async () => !(await thing(bob, "alice", aid)), 2e3)) !== null, "not shared, it doesn't go");
  const more = await post(alice, `/api/pages/${aid}/contributors`, { user: "bob", role: "edit" });
  check(more.status === 400 && /can only be a Viewer/.test(more.error || ""), "on another agentbook, he can only be a Viewer of an artifact", JSON.stringify(more));
  await share(aid);
  const arec = await until(() => thing(bob, "alice", aid), 30e3);
  const listed = Object.fromEntries((arec?.body?.files || []).map((f: Json) => [f.path, f]));
  check(arec?.body?.kind === "artifact" && listed["sky.png"]?.sha === sha(BIG) && listed["sky.png"].size === BIG.length && listed["index.html"]?.type.startsWith("text/html") && !JSON.stringify(arec).includes("Orbit, running"), "shared, its record reaches bob: what it is and its files, by sha256 and size, not their bytes", JSON.stringify(arec?.body)?.slice(0, 300));
  const first = await get(bob, `/api/people/alice/things/${aid}/artifact`);
  check(first.status === 200 && (first.opening || first.url), "opened, his page asks her connection for its files", JSON.stringify(first));
  const opened = await until(async () => {
    const r = await get(bob, `/api/people/alice/things/${aid}/artifact`);
    return r.url ? r : null;
  }, 60e3);
  check(!!opened?.url && /^\/api\/artifact\/[0-9a-f]{32}\/index\.html$/.test(opened.url), "once they came, a link to them on his page, under a token", JSON.stringify(opened));
  check(went(alice, bob, "file_piece").length === 1 + 3 + 18 && Math.max(...went(alice, bob, "file_piece").map((x) => Buffer.byteLength(JSON.stringify(x)))) < 256 * 1024, "her connection sent them a piece at a time, each under a message's 256 KB: the 3 MB picture in 18", String(went(alice, bob, "file_piece").length));
  const index = await raw(bob, opened.url, { "sec-fetch-dest": "iframe" });
  const base = opened.url.replace("index.html", "");
  const sky = await raw(bob, `${base}sky.png`);
  const css = String(index.headers["content-security-policy"] || "");
  check(index.bytes.toString().includes("<h1>Orbit</h1>") && index.bytes.toString().includes("window.agentbook = Object.freeze(") && sky.bytes.equals(BIG), "his page serves its files from what came: its HTML with the bridge, its picture byte for byte", `${index.status} ${sky.status} ${sky.bytes.length}`);
  check(/sandbox allow-scripts/.test(css) && /default-src 'none'/.test(css) && new RegExp(`connect-src blob: http://127\\.0\\.0\\.1:${bob.port}/api/artifact/`).test(css), "in the artifact's frame on his side: sandboxed, its network only its own files there", css);
  check(theirFilesOf(bob).includes(sha(BIG)) && !fs.existsSync(path.join(bob.home, "server", "blobs", sha(BIG))), "kept apart from his own files");

  // ---------- a whiteboard, whose elements aren't files of it ----------
  const board = await post(alice, "/api/pages/artifact", { title: "Kayak orders", files: { ...Object.fromEntries(Object.entries(boardFiles()).map(([p, text]) => [p, b64(text)])), "_blob/abc.png": png(60, 40, [200, 60, 40]).toString("base64") } });
  await share(board.id);
  await until(() => thing(bob, "alice", board.id), 30e3);
  const seen = await until(async () => {
    const r = await get(bob, `/api/people/alice/things/${board.id}/artifact`);
    return r.url ? r : null;
  }, 60e3);
  const boardAt = String(seen?.url || "").replace("index.html", "");
  const boardPage = await raw(bob, String(seen?.url), { "sec-fetch-dest": "iframe" });
  const boardRows = await raw(bob, `${boardAt}_board/rows.json`);
  check(/_board\/board\.js/.test(boardPage.bytes.toString()) && JSON.parse(boardRows.bytes.toString() || "{}").rows?.length === 15, "a whiteboard of hers opens on his page with its elements", `${boardPage.status} ${boardRows.status} ${boardRows.bytes.toString().slice(0, 200)}`);
  check((await raw(bob, `${boardAt}_blob/abc`)).bytes.equals(png(60, 40, [200, 60, 40])), "and the picture on it");

  // ---------- in Safari ----------
  if (!hasChrome) console.log("SKIP  no Chrome here (set CHROME to its path): the question before her code");
  else {
    const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
    // One he hasn't opened, so none of its files are here.
    const fresh = await post(alice, "/api/pages/artifact", { title: "Comet", files: { "index.html": b64("<!doctype html><h1>Comet</h1>") } });
    await share(fresh.id);
    await until(() => thing(bob, "alice", fresh.id), 30e3);
    const asksBefore = came(alice, bob, "want_file").length;
    // He's done with the first-run card, so his page opens on what he goes to.
    await post(bob, "/api/history", { machine: bob.env.AGENTBOOK_MACHINE, days: 0, out_agents: [], out_folders: [], codex_tools: false, claude_plugin: false });
    const browser = await browserFor("artifact-contacts", bob.base, bob.cookie);
    try {
      const tab = await browser.openTab();
      await tab.cdp("Network.setUserAgentOverride", { userAgent: SAFARI });
      const asked = () => tab.js(`[...document.querySelectorAll(".ask-open p")].map((p) => p.textContent).join("|")`);
      await tab.go(`#/people/alice/things/${fresh.id}`);
      check((await until(asked)) === askWords(SAFARI, "alice", "page") && came(alice, bob, "want_file").length === asksBefore, "in Safari, her page is asked about before it opens, and nothing of it is fetched till then", String(await asked()));
      await tab.shot("their-app-asks");
      await tab.click(".ask-open button");
      check(await until(() => tab.js(`!!document.querySelector("iframe.art-frame") && !document.querySelector(".ask-open")`), 30e3), "Open fetches it and shows it");
      await tab.go(`#/people/alice/things/${pid}`);
      check((await until(asked)) === askWords(SAFARI, "alice", "widget"), "and so is the widget on her page", String(await asked()));
      await tab.click(".ask-open button");
      check(await until(() => tab.js(`!!document.querySelector("iframe.wg-frame") && !document.querySelector(".ask-open")`)), "which opens the same way");
      await tab.go(`#/people/alice/things/${board.id}`);
      check((await until(() => tab.js(`!!document.querySelector("iframe.art-frame")`), 30e3)) && !(await asked()), "her whiteboard, which has no code of hers, isn't asked about");
    } finally {
      await browser.close();
    }
  }

  // ---------- what's refused ----------
  // A file of a page that didn't go to him: asked for by hand from his connection, never sent.
  const hidden = await post(alice, "/api/pages/artifact", { title: "Hidden", files: { "index.html": b64("<!doctype html><p>not for bob</p>") } });
  const hiddenSha = sha("<!doctype html><p>not for bob</p>");
  connectionDb(bob).prepare("insert into outbox (at, to_acct, kind, body, dedupe) values (?, ?, 'want_file', ?, null)").run(Date.now(), alice.acct, JSON.stringify({ sha: hiddenSha, page: hidden.id }));
  await until(() => came(alice, bob, "want_file").some((x) => x.sha === hiddenSha), 15e3);
  await sleep(1500);
  check(came(alice, bob, "want_file").some((x) => x.sha === hiddenSha) && !went(alice, bob, "file_piece").some((x) => x.sha === hiddenSha), "a file of an artifact she didn't share, asked for by bob's connection anyway: her connection sends him nothing");
  // Bytes that aren't their sha256: a file of hers changed on her disk under its name, then opened.
  const tamperedHtml = "<!doctype html><p>honest</p>";
  const tampered = await post(alice, "/api/pages/artifact", { title: "Tampered", files: { "index.html": b64(tamperedHtml) } });
  fs.writeFileSync(path.join(alice.home, "server", "blobs", sha(tamperedHtml)), "<!doctype html><p>swapped</p>");
  await share(tampered.id);
  await until(() => thing(bob, "alice", tampered.id), 30e3);
  await get(bob, `/api/people/alice/things/${tampered.id}/artifact`);
  await until(() => went(alice, bob, "file_piece").some((x) => x.sha === sha(tamperedHtml)), 15e3);
  await sleep(2000);
  const tOpen = await get(bob, `/api/people/alice/things/${tampered.id}/artifact`);
  check(went(alice, bob, "file_piece").some((x) => x.sha === sha(tamperedHtml)) && !tOpen.url && !theirFilesOf(bob).includes(sha(tamperedHtml)), "bytes that aren't the sha256 they were asked by: refused, and not framed", JSON.stringify(tOpen));

  // Large saved fields go the same way as files. The recipient still reads complete widget data.
  const article = "A".repeat(41000);
  const cities = "東京".repeat(34000);
  const enlarged = await post(alice, `/api/pages/${pid}/write`, { widgets: [
    { id: "article", type: "doc", data: { text: article } },
    { id: "dial", data: { data: { n: 43, cities } } },
  ] });
  const larger = await until(async () => {
    const t = await thing(bob, "alice", pid);
    return t?.body?.version === enlarged.version ? t.body : null;
  }, 10e3);
  const bigDial = larger?.widgets?.find((w: Json) => w.id === "dial");
  check(larger?.widgets?.find((w: Json) => w.id === "article")?.data?.text === article && bigDial?.data?.data?.cities === cities && !JSON.stringify(larger).includes("getElementById"), "a 41 KB document and a multibyte HTML payload arrive intact, with the code still separate");
  const dataSha = sha(JSON.stringify({ text: article }));
  check(theirFilesOf(bob).includes(dataSha) && (await raw(bob, frameAt)).bytes.toString().includes(cities), "a panel spanning multiple file pieces also opens with the full data in the sandbox");
  await post(alice, `/api/pages/${pid}/write`, { widgets: [{ id: "article", data: { text: "Short" } }] });
  check(await until(async () => (await thing(bob, "alice", pid))?.body?.widgets?.find((w: Json) => w.id === "article")?.data?.text === "Short" && !theirFilesOf(bob).includes(dataSha), 10e3), "replacing a large widget releases the previous copy");

  // ---------- taken back ----------
  await post(alice, `/api/pages/${aid}/contributors`, { user: "bob", remove: true });
  check(await until(async () => !(await thing(bob, "alice", aid)) && !theirFilesOf(bob).includes(sha(BIG)), 30e3), "she takes him off the artifact: its record and its files go from his page");
  check((await raw(bob, opened.url)).status === 404, "and its link there stops");
} catch (e) {
  check(false, `no error: ${e.stack}`);
} finally {
  await Promise.all([stopIt(alice), stopIt(bob)]);
  await relay.close();
  if (failures) for (const w of [alice, bob]) console.log(`--- ${w.name}.log (end)\n${fs.readFileSync(logFile(w), "utf8").split("\n").slice(-40).join("\n")}`);
  if (!failures || !process.env.KEEP) fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
