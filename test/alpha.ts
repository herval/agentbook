#!/usr/bin/env node
// Alpha releases (plugin/cli/alpha.ts): the agentbook one of agentbook's apps runs, going to main's newest commit by
// itself. What scripts/alpha.ts makes of this checkout, on a server standing in for GitHub's release, and a version put
// in as the app does (test/mac-runtime.ts), with its agentbook-cli running. On unless turned off: it takes the newest
// commit's build, with the Node and iroh it had, and says which commit it runs. One that doesn't load, one that doesn't
// start, one that isn't what alpha.json says, an older one and one that needs another iroh are each left, with the one
// before running. Off, from its page or with `update releases`, it takes nothing and stays where it is; on again, it
// goes on. The app asking to put its own in meanwhile waits. A version made from changes nobody committed follows nothing.
// Run: node test/alpha.ts

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Alpha } from "../plugin/cli/alpha.ts";
import { makeAlpha } from "../scripts/alpha.ts";
import { freePort, TEST_PEOPLE } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-alpha-")));
const RUNTIMES = path.join(BASE, "runtime");
const GITHUB = path.join(BASE, "github");
const CLI_PORT = await freePort(6900, 40);
const PAGE_PORT = await freePort(6950, 40);
const USER = path.join(BASE, "person");
fs.mkdirSync(USER, { recursive: true });
fs.mkdirSync(RUNTIMES);

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (fn: () => unknown, ms = 60e3) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await fn()) return true;
  return false;
};
const read = (file: string): Json => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// The release on GitHub: what's asked of it, and a file held back while `held` is a promise.
const asked: string[] = [];
let held: Promise<void> | null = null;
const github = http.createServer(async (req, res) => {
  const file = path.join(GITHUB, path.basename(req.url || ""));
  asked.push(path.basename(file));
  if (held && file.endsWith(".tar.gz")) await held;
  if (!fs.existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200).end(fs.readFileSync(file));
});
await new Promise<void>((r) => github.listen(0, "127.0.0.1", r));

const env = {
  PATH: process.env.PATH, HOME: USER, LANG: "en_US.UTF-8", CLAUDE_CONFIG_DIR: path.join(USER, ".claude"), AGENTBOOK_HOME: path.join(USER, "agentbook-data"),
  AGENTBOOK_RUNTIMES: RUNTIMES, AGENTBOOK_PORT: String(CLI_PORT), AGENTBOOK_SERVER_PORT: String(PAGE_PORT), AGENTBOOK_MACHINE: "laptop",
  AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_DESKTOP_DIRS: "",
  AGENTBOOK_RUNTIME_UP_MS: "8000", AGENTBOOK_ALPHA_URL: `http://127.0.0.1:${(github.address() as { port: number }).port}`, AGENTBOOK_MAIN_CHECK_MS: "1500", AGENTBOOK_UPDATE_CHECK_START_MS: "1000", AGENTBOOK_TEST_PEOPLE: TEST_PEOPLE,
  AGENTBOOK_IROH: "0", AGENTBOOK_CONTACTS: "0", AGENTBOOK_TAILSCALE: path.join(BASE, "no-tailscale"),
};
const HOME = env.AGENTBOOK_HOME;
// With this machine's key, which has it say which commit it runs.
const health = async (): Promise<Json> => {
  let key = "";
  try {
    key = fs.readFileSync(path.join(HOME, "cli", "local.key"), "utf8").trim();
  } catch {}
  return fetch(`http://127.0.0.1:${CLI_PORT}/api/health`, { headers: { "x-agentbook-key": key }, signal: AbortSignal.timeout(3000) }).then((r) => r.json(), () => null);
};
const runs = async () => (await health())?.commit?.slice(0, 7) || null;
const update = () => read(path.join(HOME, "cli", "update.json")) || {};
const link = (name: string) => {
  try {
    return fs.readlinkSync(path.join(RUNTIMES, name));
  } catch {
    return null;
  }
};
// Not waited for in place: it asks the stand-in for GitHub, which is this process.
const cliOf = (dir: string, words: string[]) =>
  new Promise<{ status: number | null; text: string }>((done) => {
    const child = spawn(path.join(dir, "node", "bin", "node"), [path.join(dir, "agentbook", "plugin", "agentbook.mjs"), ...words], { env, stdio: ["ignore", "pipe", "pipe"], timeout: 180e3 });
    let text = "";
    for (const out of [child.stdout, child.stderr]) out.on("data", (d) => (text += d));
    child.on("exit", (status) => done({ status, text: text.trim() }));
  });
const cli = (...words: string[]) => cliOf(path.join(RUNTIMES, "current"), words);
const commit = (c: string) => c.repeat(40);

try {
  // ---------- what GitHub's machines make ----------
  const VERSION = read(path.join(REPO, "plugin", ".claude-plugin", "plugin.json")).version as string;
  const made = await makeAlpha({ dist: GITHUB, as: { version: VERSION, commit: commit("b"), build: 101 } });
  const good = fs.readFileSync(path.join(GITHUB, made.file));
  const tree = path.join(GITHUB, `${VERSION}-bbbbbbb`);
  check(made.file === `agentbook-${VERSION}-bbbbbbb.tar.gz` && made.size === good.length && made.iroh === read(path.join(REPO, "node_modules", "@number0", "iroh", "package.json")).version, `scripts/alpha.ts makes the archive and says what it is (${(made.size / 1048576).toFixed(0)} MB)`);
  check(!fs.existsSync(path.join(tree, "node")) && !fs.existsSync(path.join(tree, "agentbook", "node_modules")), "with neither Node nor iroh in it");

  // ---------- the version the app came with ----------
  const APP = `${VERSION}-aaaaaaa`;
  const app = path.join(RUNTIMES, APP);
  const putIn = (name: string, runtime: Json) => {
    const dir = path.join(RUNTIMES, name);
    fs.cpSync(tree, dir, { recursive: true });
    fs.mkdirSync(path.join(dir, "node", "bin"), { recursive: true });
    // A program in the place of its own Node, which on a Mac would be a copy of whatever runs this test.
    fs.writeFileSync(path.join(dir, "node", "bin", "node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
    fs.cpSync(path.join(REPO, "node_modules", "@number0"), path.join(dir, "agentbook", "node_modules", "@number0"), { recursive: true, dereference: true });
    fs.writeFileSync(path.join(dir, "runtime.json"), JSON.stringify({ name, version: VERSION, node: "v24", ...runtime }));
    return dir;
  };
  putIn(APP, { commit: commit("a"), build: 100 });
  // An alpha release: alpha.json, with the archive it names.
  const release = (a: Partial<Alpha>, archive: Buffer = good) => {
    const file = `agentbook-${VERSION}-${(a.commit || made.commit).slice(0, 7)}.tar.gz`;
    fs.writeFileSync(path.join(GITHUB, file), archive);
    fs.writeFileSync(path.join(GITHUB, "alpha.json"), JSON.stringify({ ...made, file, size: archive.length, sha256: crypto.createHash("sha256").update(archive).digest("hex"), ...a }));
  };
  // The archive with one of its files changed.
  const changed = (file: string, text: (was: string) => string) => {
    const dir = path.join(BASE, "changed");
    fs.cpSync(tree, dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), text(fs.readFileSync(path.join(dir, file), "utf8")));
    const out = path.join(BASE, "changed.tar.gz");
    spawnSync("tar", ["-czf", out, "-C", dir, "."]);
    fs.rmSync(dir, { recursive: true });
    return fs.readFileSync(out);
  };

  // ---------- by itself ----------
  // Held back at first, so the app's own version is seen to run.
  let go = () => {};
  held = new Promise((r) => (go = r));
  const first = await cliOf(app, ["runtime", "use", "--json"]);
  check(first.status === 0 && /"started"/.test(first.text) && (await until(async () => (await runs()) === "aaaaaaa")), `the version the app came with starts, and says its commit (${first.text.slice(-200)})`);
  // It looks for updates once it has a person.
  const PAGE = `http://127.0.0.1:${PAGE_PORT}`;
  const person = await fetch(`${PAGE}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar", display_name: "Oscar", test: TEST_PEOPLE }) });
  const cookie = (person.headers.get("set-cookie") || "").split(";")[0];
  const page = async (method: string, url: string, body?: Json) => {
    const x = await fetch(PAGE + url, { method, headers: { cookie, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: x.status, ...((await x.json().catch(() => ({}))) as Json) };
  };
  // What the page shows of this machine.
  const row = async () => (await page("GET", "/api/q/side")).records?.["machine:laptop"];
  check(person.ok && !!cookie, `it gets its person (${person.status})`);
  check(await until(() => asked.includes(made.file)), `nobody told it to, and it's downloading main's newest commit (asked for ${asked.join(", ") || "nothing"})`);
  check(!!update().running && update().running.commit === made.commit, `which is under way (${JSON.stringify(update().running)})`);
  // The app, opened again meanwhile.
  const meanwhile = await cliOf(app, ["runtime", "use", "--json", "--wait", "0"]);
  check(/"busy"/.test(meanwhile.text), `the app asking to put its own version in is told to wait (${meanwhile.text.slice(-200)})`);
  held = null;
  go();
  check(await until(async () => (await runs()) === "bbbbbbb"), `it goes to that commit by itself (${await runs()})`);
  check(await until(() => !update().running && update().last?.commit === made.commit && update().last.from_commit === commit("a")), `and remembers from which to which (${JSON.stringify(update().last)})`);
  const alpha = path.join(RUNTIMES, `${VERSION}-bbbbbbb`);
  check(link("current") === `${VERSION}-bbbbbbb` && link("previous") === APP, `it's the current one, and the app's is the one before (${link("current")}, ${link("previous")})`);
  const r = read(path.join(alpha, "runtime.json"));
  check(r?.alpha === true && r.build === 101 && r.commit === made.commit && r.node === "v24", `its runtime.json says where it's from (${JSON.stringify(r)})`);
  const same = (f: string) => fs.statSync(path.join(alpha, f)).ino === fs.statSync(path.join(app, f)).ino;
  check(same("node/bin/node") && same("agentbook/node_modules/@number0/iroh/package.json"), "its Node and iroh are the app's own files, not copies");
  check(fs.readdirSync(RUNTIMES).every((d) => !d.startsWith(".")), `nothing's left of the download (${fs.readdirSync(RUNTIMES).join(", ")})`);
  check(!!(await health())?.page, "it serves the page, as the one before did");
  const st = await cli("update", "status");
  check(st.status === 0 && /to main's newest commit once no agent is mid-turn/.test(st.text) && new RegExp(`It runs ${VERSION.replaceAll(".", "\\.")} \\(bbbbbbb\\)`).test(st.text), `update status says so (${st.text.replaceAll("\n", " / ").slice(0, 400)})`);
  const again = await cli("update");
  check(again.status === 0 && /runs main's newest commit \(bbbbbbb\) already/.test(again.text), `with nothing newer there's nothing to do (${again.text.slice(-200)})`);

  // ---------- ones it doesn't take ----------
  await cli("update", "ask");
  release({ commit: commit("c"), build: 102 }, changed("agentbook/plugin/agentbook.mjs", () => 'throw new Error("planted: this commit cannot load");\n'));
  const noLoad = await cli("update");
  check(noLoad.status !== 0 && /main's ccccccc doesn't start on this machine: .*planted/.test(noLoad.text) && (await runs()) === "bbbbbbb" && update().bad?.commit === commit("c"), `one that doesn't load changes nothing, and is marked bad (${noLoad.text.slice(-300)})`);
  check(!fs.existsSync(path.join(RUNTIMES, `${VERSION}-ccccccc`)), "and its folder goes");
  release({ commit: commit("d"), build: 103 }, changed("agentbook/plugin/cli/main.mjs", () => "process.exit(3);\n"));
  const noStart = await cli("update");
  check(noStart.status !== 0 && /\(ddddddd\) didn't answer within .* won't be tried again/.test(noStart.text) && (await until(async () => (await runs()) === "bbbbbbb")), `one that doesn't start gives way to the one before (${noStart.text.slice(-300)})`);
  check(update().bad?.commit === commit("d") && link("current") === `${VERSION}-bbbbbbb`, "and is marked bad, the one before still the current one");
  release({ commit: commit("e"), build: 104, sha256: "0".repeat(64) });
  const wrong = await cli("update");
  check(wrong.status !== 0 && /isn't what alpha\.json says/.test(wrong.text) && (await runs()) === "bbbbbbb" && update().failed?.commit === commit("e") && update().bad?.commit !== commit("e"), `one that isn't what alpha.json says is left, to be tried again (${wrong.text.slice(-200)})`);
  release({ commit: commit("f"), build: 99 });
  const older = await cli("update");
  check(older.status === 0 && /is older than the one this runs/.test(older.text) && (await runs()) === "bbbbbbb", `an older commit isn't taken (${older.text.slice(-200)})`);
  release({ commit: commit("f"), build: 105, iroh: "99.0.0" });
  const iroh = await cli("update");
  check(iroh.status !== 0 && /needs iroh 99\.0\.0, which comes with the app's next release/.test(iroh.text) && (await runs()) === "bbbbbbb", `one that needs another iroh waits for the app (${iroh.text.slice(-200)})`);

  // ---------- off and on ----------
  const off = await cli("update", "releases");
  check(off.status === 0 && /updates agentbook here/.test(off.text), `update releases turns alpha releases off (${off.text.slice(-300)})`);
  await cli("update", "auto");
  release({ commit: commit("1"), build: 106 });
  await sleep(4000);
  check((await runs()) === "bbbbbbb", "then a newer commit isn't taken, and what runs stays");
  const byHand = await cli("update");
  check(byHand.status !== 0 && /updates agentbook here/.test(byHand.text), `nor by hand (${byHand.text.slice(-200)})`);
  const off2 = await row();
  check(off2?.update?.alpha === false && off2.update.mode === "none", `the page has the switch off (${JSON.stringify(off2?.update)})`);
  const before = asked.length;
  const on = await cli("update", "main");
  check(asked.length > before, "update main has the running one ask at once");
  check(on.status === 0 && (await until(async () => (await runs()) === "1111111")), `update main turns them on, and it goes on to that commit (${await runs()}: ${on.text.slice(-300)})`);
  check(await until(() => link("previous") === `${VERSION}-bbbbbbb` && !fs.existsSync(app)), "with the one before kept to go back to, and the app's own gone");
  check(await until(async () => (await row())?.update?.alpha === true && (await row()).update.commit === commit("1")), `the page has it on, with the commit (${JSON.stringify((await row())?.update)})`);
  // From the page: off, then on, each as this machine's own rules have it (signed, once it's told to ask for that).
  const page1 = await page("POST", "/api/machines/laptop/alpha", { on: false });
  check(page1.status === 200 && (await until(async () => (await row())?.update?.alpha === false)), `the page's switch turns it off (${page1.status} ${page1.error || ""})`);
  release({ commit: commit("2"), build: 107 });
  await sleep(4000);
  check((await runs()) === "1111111", "and a newer commit isn't taken");
  const page2 = await page("POST", "/api/machines/laptop/alpha", { on: true });
  check(page2.status === 200 && (await until(async () => (await runs()) === "2222222")), `and on again, it goes to that one (${page2.status}, ${await runs()})`);
  check((await page("POST", "/api/machines/laptop/alpha", { on: "yes" })).status === 400, "on or off is all it takes");
  check(await until(() => !update().bad && !update().failed), "and nothing said of the ones that didn't work");

  // ---------- one nobody committed ----------
  const dev = putIn(`${VERSION}-aaaaaaa-dev1`, { commit: commit("a") });
  const d = await cliOf(dev, ["update", "status"]);
  check(/isn't updated from here: .* updates agentbook here\.(\n|$)/.test(d.text), `a version from changes nobody committed follows nothing (${d.text.slice(-200)})`);
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  for (let i = 0; i < 3; i++) {
    const h = await health();
    if (!h?.pid) break;
    process.kill(h.pid, "SIGTERM");
    await sleep(500);
  }
  if (failures) console.log(`\nIts log:\n${(() => { try { return fs.readFileSync(path.join(HOME, "cli", "cli.log"), "utf8").split("\n").slice(-40).join("\n"); } catch { return "(none)"; } })()}`);
  github.close();
  github.closeAllConnections();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
