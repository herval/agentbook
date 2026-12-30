#!/usr/bin/env node
// Artifacts, phases 1 to 3 (design/artifacts.md): a page whose body is an HTML document of its own, with the files it
// loads. An agent writes one from a folder where it works (ab_artifact_write), changes it with edits, and reads it a
// file at a time (ab_page_read); every write that changes something is a version, which restores. Page tools, panels,
// routines and hand edits can't put widgets on one. It's seen as any page is (plugin/shared/visibility.ts): its
// owner and contributors, and its owner's contacts once it's public. Its files are served under a token, in a frame
// that belongs to no site and has no network but its own files, and only while the token's person still sees it.
// On the page, its Source, diffs, Download and uploads by hand; and its web pieces taken in as it's written (from a CDN
// here, allowed as a picture server is), its bridge in what's served, Source edited by hand, and a live routine.
// Run: node test/artifact-pages.ts

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isViewer } from "../plugin/shared/canvas-viewer.ts";
import { zipOf } from "./harness-zip.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, applyEdits, artifactPath, fileType, filesFrom, linesChanged } from "../plugin/shared/artifacts.ts";
import artifactWrite, { filesAt } from "../plugin/cli/tools/artifact-write.ts";
import artifactTool from "../plugin/cli/tools/artifact.ts";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { NO_RTC_JS } from "../server/frame-out.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";
import { idIn } from "./harness-ids.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifacts-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(4870);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie, headers = {} }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], headers: Object.fromEntries(r.headers), body: text, ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const agent = (proc: string) => ({ get: (p: string) => req("GET", `/api/procs/${proc}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${proc}${p}`, { body }) });
// A request with its path as written: fetch resolves "..", so the server never sees one.
const raw = (p: string, host = "") =>
  new Promise<number>((resolve, reject) => {
    const r = http.get({ host: "127.0.0.1", port: PORT, path: p, headers: host ? { host } : {} }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    r.on("error", reject);
  });
// A GET at the previews' name, as a browser sends it there: its headers, and what it answered.
const atPreview = (p: string, host: string) =>
  new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const r = http.get({ host: "127.0.0.1", port: PORT, path: p, headers: { host, "sec-fetch-dest": "iframe" } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body }));
    });
    r.on("error", reject);
  });
// A zip's files ({ path: bytes }), read from its central directory, each checked against its CRC; null when it isn't
// one this can read.
function unzipped(zip: Buffer): Record<string, Buffer> | null {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) return null;
  const n = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out: Record<string, Buffer> = {};
  for (let i = 0; i < n; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) return null;
    const crc = zip.readUInt32LE(at + 16);
    const size = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    if (zlib.crc32(body) !== crc) return null;
    out[name] = body;
    at += 46 + nameLen + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const say = (r: { content?: { type: string; text?: string }[] }) => r.content?.find((c) => c.type === "text")?.text || "";

// ---------- the parts that need no server ----------
{
  check(artifactPath("css/site.css") === "css/site.css" && artifactPath("./index.html") === "index.html" && artifactPath("a\\b.js") === "a/b.js", "a file's path is kept relative, with forward slashes");
  check(["../x.js", "/etc/passwd", "a/../b.js", ".env", "js/.secret", "a//b.js", "", "x/", "a/b\u0000.js", "C:/x.js", "a<b>.html"].every((p) => artifactPath(p) === null), "a path can't climb out, start at the root, be hidden or have odd characters");
  check(fileType("app.JS").startsWith("text/javascript") && fileType("logo.png") === "image/png" && fileType("data.json") === "application/json" && fileType("model.bin") === "application/octet-stream", "each file is served as what its extension says, and bytes when it says nothing");
  const sha = "a".repeat(64);
  const size = (n: number) => () => n;
  check("error" in filesFrom({ "app.js": { sha } }, size(10)) && /index\.html/.test((filesFrom({ "app.js": { sha } }, size(10)) as { error: string }).error), "an artifact needs an index.html");
  const many = Object.fromEntries(Array.from({ length: ARTIFACT_FILES + 1 }, (_, i) => [i ? `f${i}.js` : "index.html", { sha }]));
  check(/up to 512 files/.test((filesFrom(many, size(1)) as { error: string }).error || ""), `an artifact holds up to ${ARTIFACT_FILES} files`);
  check(/over the 48 MB/.test((filesFrom({ "index.html": { sha }, "big.bin": { sha: "b".repeat(64) } }, size(ARTIFACT_BYTES / 2 + 1)) as { error: string }).error || ""), "and up to 48 MB in all, counted from the bytes the server has, not what a write says");
  check(/doesn't have its bytes/.test((filesFrom({ "index.html": { sha } }, () => null) as { error: string }).error || "") && /isn't a sha256/.test((filesFrom({ "index.html": { sha: "nope" } }, size(1)) as { error: string }).error || ""), "a file whose bytes the server lacks, or with no sha256, is refused");
  const files = { "index.html": { sha: "1", size: 1, type: fileType("index.html") }, "app.js": { sha: "2", size: 1, type: fileType("app.js") }, "logo.png": { sha: "3", size: 1, type: "image/png" } };
  const texts: Record<string, string> = { "1": "<h1>Hello</h1><h2>Hello</h2>", "2": "let n = 1;\nlet m = 2;" };
  const read = (f: { sha: string }) => texts[f.sha] ?? null;
  const r = applyEdits([{ find: "<h1>Hello", replace: "<h1>Hi" }, { file: "app.js", find: "n = 1", replace: "n = 3" }, { file: "app.js", find: "n = 3", replace: "n = 4" }], files, read);
  check("texts" in r && r.texts["index.html"] === "<h1>Hi</h1><h2>Hello</h2>" && r.texts["app.js"] === "let n = 4;\nlet m = 2;", "edits apply in order, each to what the ones before it left (index.html unless one names a file)");
  check(/more than once/.test((applyEdits([{ find: "Hello", replace: "Hi" }], files, read) as { error: string }).error || ""), "an edit whose text is there twice is refused: it says to give more of it");
  check(/isn't in app\.js/.test((applyEdits([{ file: "app.js", find: "nope", replace: "x" }], files, read) as { error: string }).error || "") && /isn't text/.test((applyEdits([{ file: "logo.png", find: "x", replace: "y" }], files, read) as { error: string }).error || "") && /no file/.test((applyEdits([{ file: "x.js", find: "a", replace: "b" }], files, read) as { error: string }).error || ""), "one whose text isn't there, on a picture, or on a file it hasn't, is refused");
  const lc = linesChanged("a\nb\nc", "a\nB\nc\nd");
  check(lc.add === 2 && lc.del === 1, "a write says how many lines each text file gained and lost");
}

// The folder an agent writes it from.
const demo = path.join(project, "demo");
fs.mkdirSync(path.join(demo, "css"), { recursive: true });
fs.mkdirSync(path.join(demo, "node_modules", "lib"), { recursive: true });
fs.writeFileSync(path.join(demo, "index.html"), `<!doctype html><link rel="stylesheet" href="css/site.css"><h1 id="t">Hello</h1><script src="app.js"></script>`);
fs.writeFileSync(path.join(demo, "app.js"), `document.getElementById("t").textContent = "Hello from app.js";\nfetch("data.json");\n`);
fs.writeFileSync(path.join(demo, "css", "site.css"), "h1 { color: teal }\n");
fs.writeFileSync(path.join(demo, "data.json"), JSON.stringify({ rows: Array.from({ length: 12000 }, (_, i) => ({ i, name: `row ${i}` })) }));
fs.writeFileSync(path.join(demo, ".env"), "SECRET=1\n");
fs.writeFileSync(path.join(demo, "node_modules", "lib", "x.js"), "x");
{
  const r = await filesAt(localDisk, demo);
  check("files" in r && Object.keys(r.files).sort().join() === "app.js,css/site.css,data.json,index.html", "a folder's files go, its hidden files and node_modules don't", JSON.stringify("files" in r ? Object.keys(r.files) : r));
  const one = await filesAt(localDisk, path.join(demo, "index.html"));
  check("files" in one && Object.keys(one.files).join() === "index.html", "an HTML file alone is its index.html");
  check(/isn't an HTML file/.test((await filesAt(localDisk, path.join(demo, "app.js")) as { error: string }).error || "") && /Nothing at/.test((await filesAt(localDisk, path.join(demo, "nope")) as { error: string }).error || ""), "a file that isn't HTML, or nothing, is refused");
}

// ---------- a CDN, on this machine: pieces an artifact links on the web ----------
const LIB = "window.LIB = 42;";
const cdn = http.createServer((q, res) => {
  const u = new globalThis.URL(q.url || "/", "http://x");
  const send = (type: string, body: string | Buffer) => res.writeHead(200, { "content-type": type }).end(body);
  if (u.pathname === "/css2") return send("text/css; charset=utf-8", `@font-face { font-family: Inter; src: url(http://${q.headers.host}/font.woff2) format("woff2"); }`);
  if (u.pathname === "/font.woff2") return send("font/woff2", Buffer.alloc(300, 7));
  if (u.pathname === "/lib.js") return send("application/javascript", LIB);
  if (u.pathname === "/dot.png") return send("image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  res.writeHead(404).end("no");
});
await new Promise<void>((r) => cdn.listen(0, "127.0.0.1", r));
const CDN = `127.0.0.1:${(cdn.address() as { port: number }).port}`;

// ---------- the server ----------
const env: Record<string, string | undefined> = { AGENTBOOK_PICTURE_HOSTS: CDN, ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PREVIEW_URL", "CLAUDE_JOB_DIR"]) delete env[k];
let server;
async function start() {
  server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
  server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
async function stop() {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
}

await start();
try {
  const oscar = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const claude = agent("box-1");
  // The tool itself, as an agent calls it: its files read here, sent to agentbook-cli, then to the server.
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${p}`, { body });
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const tool = (args: Record<string, unknown>) => artifactWrite.run(args, { call, disk: localDisk, where: project } as never).catch((e) => ({ content: [{ type: "text", text: e.message }], isError: true }));
  let DEMO = "";
  const titled = async (title: string) => (await stateOf(oscar.get)).pages?.find((x) => x.title === title);
  const page = async (id = DEMO) => {
    const r = await oscar.get(`/api/pages/${id}`);
    return r.status === 200 ? r : null;
  };
  // Its versions, oldest first.
  const versions = async (id = DEMO) => [...((await oscar.get(`/api/pages/${id}`)).history || [])].reverse();

  // ---------- writes and edits ----------
  const made = await tool({ title: "Demo", path: "demo", about: "A page of its own." });
  DEMO = idIn(say(made));
  check(!made.isError && /Made the artifact "[0-9a-f-]{36}" \(v1, 4 files/.test(say(made)) && /private until/.test(say(made)), "an agent makes an artifact from a folder where it works", say(made));
  let p = await page();
  check(p?.kind === "artifact" && Object.keys(p.files || {}).sort().join() === "app.js,css/site.css,data.json,index.html" && !p.widgets?.length && p.visibility === "private" && p.emoji === "🧩", "it's a page of kind artifact: its files by path, no widgets, private", JSON.stringify(p && { kind: p.kind, files: Object.keys(p.files || {}), vis: p.visibility }));
  const v1 = p.files;
  check(v1["index.html"].type.startsWith("text/html") && v1["css/site.css"].size === 19 && /^[0-9a-f]{64}$/.test(v1["app.js"].sha), "each file is kept by its hash, with its size and what it's served as");

  // The sidebar's row and the feed's card: what its files make it and their size, not each of them.
  const rowed = async (id: string) => [(await oscar.get("/api/q/side")).records[`page:${id}`], (await oscar.get("/api/q/feed?filter=pages")).records[`page:${id}`]];
  const bytes = Object.values(v1 as Record<string, { size: number }>).reduce((n, f) => n + f.size, 0);
  const [inSide, onFeed] = await rowed(DEMO);
  check([inSide, onFeed].every((r) => r && !("files" in r) && r.type === "page" && r.size.files === 4 && r.size.bytes === bytes), "the sidebar and the feed get its type, how many files and their size, not the files", JSON.stringify([inSide, onFeed]));
  check(!inSide?.last.changes.length && inSide?.last.more === 4 && onFeed?.last.changes.length === 4 && !onFeed.last.more, "and only its card lists what changed", JSON.stringify([inSide?.last, onFeed?.last]));
  const many = await tool({ title: "Seven", html: "<p>seven</p>" });
  const SEVEN = idIn(say(many));
  await claude.post("/artifacts", { artifact: SEVEN, files: Object.fromEntries(["index.html", ...Array.from({ length: 7 }, (_, i) => `f${i}.txt`)].map((f) => [f, b64(`new ${f}`)])) });
  const [, seven] = await rowed(SEVEN);
  check(seven?.last.changes.length === 5 && seven.last.more === 3 && seven.last.changes.every((c: Json) => c.file), "five of them at most, and how many more", JSON.stringify(seven?.last));

  const edited = await tool({ artifact: DEMO, edits: [{ file: "app.js", find: "Hello from app.js", replace: "Hi from app.js" }], summary: "Said hi" });
  p = await page();
  check(!edited.isError && /Saved v2/.test(say(edited)) && /app\.js \+1 −1/.test(say(edited)) && p.version === 2 && p.files["app.js"].sha !== v1["app.js"].sha && p.files["index.html"].sha === v1["index.html"].sha, "an edit changes one file, makes v2, and says the lines it changed", say(edited));
  const vs = await versions();
  const v2 = vs.find((v) => v.v === 2);
  check(v2?.summary === "Said hi" && v2.changes?.length === 1 && v2.changes[0].file === "app.js" && v2.changes[0].kind === "changed", "its version says which file changed", JSON.stringify(v2?.changes));
  check(vs.find((v) => v.v === 1)?.changes?.length === 4 && vs.find((v) => v.v === 1)?.changes.every((c) => c.kind === "added" && c.file), "its first version lists its files as added");

  const missing = await tool({ artifact: DEMO, edits: [{ file: "app.js", find: "Nope", replace: "x" }] });
  const twice = await tool({ artifact: DEMO, edits: [{ find: "<", replace: "[" }] });
  check(missing.isError && /isn't in app\.js/.test(say(missing)) && twice.isError && /more than once/.test(say(twice)) && (await page()).version === 2, "an edit that can't apply saves nothing", `${say(missing)} | ${say(twice)}`);

  const same = await tool({ artifact: DEMO, path: "demo" });
  check(!same.isError && /Saved v3/.test(say(same)) && (await page()).files["app.js"].sha === v1["app.js"].sha, "its files whole again replace them (app.js back as it is on disk)", say(same));
  const again = await tool({ artifact: DEMO, path: "demo" });
  check(!again.isError && /Nothing changed/.test(say(again)) && (await page()).version === 3, "a write that changes nothing makes no version", say(again));

  const retitled = await tool({ artifact: DEMO, title: "Demo, renamed" });
  check(!retitled.isError && (await page()).title === "Demo, renamed" && (await page()).version === 4 && Object.keys((await page()).files).length === 4, "a title alone changes, and its files stay");

  const html = await tool({ title: "One file", html: "<!doctype html><p>Just me</p>" });
  const ONE = idIn(say(html));
  check(!html.isError && /Made the artifact "[0-9a-f-]{36}"/.test(say(html)) && Object.keys((await page(ONE)).files).join() === "index.html", "one document as html is an artifact of one file", say(html));
  check((await tool({ artifact: ONE, path: "demo", html: "<p>x</p>" })).isError && (await tool({ title: "No files" })).isError, "a write gives its files one way, and a new one needs them");

  // ---------- the limits, as the server holds them ----------
  const noIndex = await claude.post("/artifacts", { title: "Bare", files: { "app.js": b64("1") } });
  check(noIndex.status === 400 && /index\.html/.test(noIndex.error), "the server refuses one without an index.html", JSON.stringify(noIndex.error));
  const climbs = await claude.post("/artifacts", { title: "Climb", files: { "index.html": b64("<p>"), "../../etc/x.js": b64("1"), ".env": b64("S=1") } });
  check(climbs.status === 400 && /can't be a file's path/.test(climbs.error) && !(await titled("Climb")), "or with a path that climbs out or a hidden file", JSON.stringify(climbs.error));
  const tooMany = await claude.post("/artifacts", { title: "Many", files: Object.fromEntries(Array.from({ length: ARTIFACT_FILES + 1 }, (_, i) => [i ? `f${i}.txt` : "index.html", b64(`file ${i}`)])) });
  check(tooMany.status === 400 && /up to 512 files/.test(tooMany.error), "or with more than 512 files", JSON.stringify(tooMany.error));
  const big = await claude.post("/artifacts", { title: "Big", files: { "index.html": b64("<p>"), "a.bin": b64(Buffer.alloc(25 * 1024 * 1024, 1)), "b.bin": b64(Buffer.alloc(24 * 1024 * 1024, 2)) } });
  check(big.status === 400 && /over the 48 MB/.test(big.error) && !(await titled("Big")), "or past 48 MB in all", JSON.stringify(big.error));
  const growsPast = await claude.post("/artifacts", { artifact: DEMO, edits: [{ file: "css/site.css", find: "teal", replace: "x".repeat(ARTIFACT_BYTES + 1) }] });
  check(growsPast.status === 400 && /over the 48 MB/.test(growsPast.error) && (await page()).version === 4, "an edit can't take it past 48 MB either");

  // ---------- page tools, hand edits and routines don't put widgets on one ----------
  const pageWrite = await claude.post("/pages", { page: DEMO, widgets: [{ id: "n", type: "note", data: { text: "hi" } }] });
  check(pageWrite.status === 400 && /is an artifact/.test(pageWrite.error) && /ab_artifact_write/.test(pageWrite.error), "ab_page_write refuses an artifact and says which tool changes it", JSON.stringify(pageWrite.error));
  const dashWrite = await claude.post("/dashboards", { dashboard: DEMO, panels: [] });
  check(dashWrite.status === 400 && /is an artifact/.test(dashWrite.error), "so does ab_dashboard_write", JSON.stringify(dashWrite.error));
  const byHand = await oscar.post(`/api/pages/${DEMO}/write`, { widgets: [{ id: "n", type: "note", data: { text: "hi" } }] });
  const titleByHand = await oscar.post(`/api/pages/${DEMO}/write`, { title: "Demo" });
  check(byHand.status === 400 && titleByHand.status === 200 && (await page()).title === "Demo" && !(await page()).widgets.length, "by hand, its title changes but no widget goes on it", JSON.stringify(byHand.error));
  const routine = await claude.post(`/pages/${DEMO}/routines`, { name: "refresh", kind: "agent", schedule: "every day at 9", prompt: "x" });
  check(routine.status === 400 && /is an artifact/.test(routine.error || ""), "a routine can't be put on one", JSON.stringify(routine));
  const toArtifact = await claude.post("/artifacts", { artifact: ONE, files: { "index.html": b64("<p>again</p>") } });
  const onPage = await claude.post("/pages", { title: "Plain", widgets: [{ id: "n", type: "note", data: { text: "hi" } }] });
  const notAnArtifact = await claude.post("/artifacts", { artifact: onPage.id, files: { "index.html": b64("<p>") } });
  check(toArtifact.status === 200 && notAnArtifact.status === 400 && /ab_page_write/.test(notAnArtifact.error), "ab_artifact_write refuses a page of widgets", JSON.stringify(notAnArtifact));

  // ---------- read and list ----------
  const read = await claude.get(`/pages/${DEMO}`);
  check(read.kind === "artifact" && read.files?.length === 4 && read.file === "index.html" && /<h1 id="t">Hello<\/h1>/.test(read.text) && read.versions?.length >= 4, "ab_page_read reads an artifact: its files, its versions, and its index.html", JSON.stringify({ ...read, text: read.text?.slice(0, 80) }));
  const part1 = await claude.get(`/pages/${DEMO}?file=data.json`);
  const part2 = await claude.get(`/pages/${DEMO}?file=data.json&offset=${part1.next_offset}`);
  check(part1.text?.length === 100000 && part1.next_offset === 100000 && part1.total > 100000 && part2.offset === 100000 && part2.text === fs.readFileSync(path.join(demo, "data.json"), "utf8").slice(100000, 200000), "a big file reads a part at a time, from where the last part ended");
  check((await claude.get(`/pages/${DEMO}?file=nope.js`)).error_file && (await claude.get(`/pages/${DEMO}?file=app.js`)).text?.startsWith("document.getElementById"), "any file by its path, and one it hasn't says so");
  const listed = (await claude.get("/pages")).pages?.find((x) => x.id === DEMO);
  check(listed?.kind === "artifact" && listed.can_edit, "ab_page_list marks it as an artifact");

  // ---------- versions and restore ----------
  const restored = await oscar.post(`/api/pages/${DEMO}/restore`, { v: 2 });
  p = await page();
  check(restored.status === 200 && p.files["app.js"].sha !== v1["app.js"].sha && Object.keys(p.files).length === 4 && p.title === "Demo", "restoring v2 brings back its files as they were then (its title too)");
  const restored1 = await oscar.post(`/api/pages/${DEMO}/restore`, { v: 1 });
  check(restored1.status === 200 && (await page()).files["app.js"].sha === v1["app.js"].sha && (await page()).title === "Demo", "and v1, as it was made");
  const latest = (await versions()).at(-1);
  check(latest?.restored === 1 && latest.changes?.some((c) => c.file === "app.js"), "a restore is a version of its own, saying what it changed back");

  // ---------- its frame ----------
  const link = await oscar.get(`/api/pages/${DEMO}/artifact`);
  const token = link.url?.match(/^\/api\/artifact\/([0-9a-f]{32})\/index\.html$/)?.[1];
  check(link.status === 200 && token && link.version === (await page()).version, "its owner gets a link to its files, for the version it's at", JSON.stringify(link));
  const framed = await req("GET", link.url, { headers: { "sec-fetch-dest": "iframe" } });
  const csp = framed.headers["content-security-policy"] || "";
  check(framed.status === 200 && framed.body.includes('<h1 id="t">Hello</h1>') && framed.headers["content-type"]?.startsWith("text/html"), "the link serves its index.html, with no sign-in (the token is it)");
  const base = `http://127.0.0.1:${PORT}/api/artifact/${token}/ https://127.0.0.1:${PORT}/api/artifact/${token}/`;
  check(/(^|; )sandbox allow-scripts(;|$)/.test(csp) && !/allow-same-origin|allow-popups|allow-forms|allow-top-navigation/.test(csp), "it runs sandboxed: scripts, but no origin of its own (no cookies, no storage of agentbook's), forms, popups or navigation", csp);
  check(/default-src 'none'/.test(csp) && csp.includes(`connect-src blob: ${base}`) && (csp.match(/connect-src ([^;]*)/)?.[1] || "").split(" ").every((x) => x === "blob:" || x === `http://127.0.0.1:${PORT}/api/artifact/${token}/` || x === `https://127.0.0.1:${PORT}/api/artifact/${token}/`) && csp.includes(`script-src 'unsafe-inline' 'unsafe-eval' blob: ${base}`) && /form-action 'none'/.test(csp) && /base-uri 'none'/.test(csp), "it loads and fetches only its own files: nothing from elsewhere, nowhere to send anything", csp);
  check(framed.headers["x-content-type-options"] === "nosniff" && framed.headers["referrer-policy"] === "no-referrer", "nothing is sniffed, and no address goes on as a referrer");
  const js = await req("GET", `/api/artifact/${token}/app.js`);
  const css = await req("GET", `/api/artifact/${token}/css/site.css`);
  check(js.status === 200 && js.headers["content-type"]?.startsWith("text/javascript") && js.body.includes("Hello from app.js") && css.status === 200 && css.headers["content-type"]?.startsWith("text/css"), "its files load by their relative path, each as its type");
  check((await req("GET", `/api/artifact/${token}/.env`)).status === 404 && (await req("GET", `/api/artifact/${token}/nope.js`)).status === 404 && (await raw(`/api/artifact/${token}/../index.html`)) === 404 && (await raw(`/api/artifact/${token}/%2e%2e/index.html`)) === 404 && (await raw(`/api/artifact/${token}/css/..%2findex.html`)) === 404 && (await raw(`/api/artifact/${token}/index.html`)) === 200, "a file it hasn't, a hidden one or a path that climbs out isn't there");
  check((await req("GET", `/api/artifact/${"0".repeat(32)}/index.html`)).status === 404 && (await req("GET", "/api/artifact/x/index.html")).status === 404, "a token that isn't one serves nothing");
  const alone = await req("GET", link.url, { headers: { "sec-fetch-dest": "document", "user-agent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36" } });
  const inSafari = await req("GET", link.url, { headers: { "sec-fetch-dest": "document", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15" } });
  check(inSafari.status === 200 && inSafari.body.includes("Safari can&#39;t stop @oscar&#39;s page") && !inSafari.body.includes("<iframe"), "in a browser that can't hold its code, someone who isn't its owner is asked first, signed in or not", inSafari.body.slice(0, 200));
  const aloneCsp = alone.headers["content-security-policy"] || "";
  check(alone.status === 200 && /<iframe src="\/api\/artifact\/[0-9a-f]{32}\/index\.html\?alone=1" sandbox="allow-scripts"/.test(alone.body) && aloneCsp.includes(`frame-src ${base}`) && /default-src 'none'/.test(aloneCsp) && !/script-src/.test(aloneCsp), "opened alone in a tab, it's put in a frame of its own first, so its code can't take the tab elsewhere", alone.body.slice(0, 200));
  const old = await oscar.get(`/api/pages/${DEMO}/artifact?v=2`);
  const oldJs = await req("GET", old.url.replace("index.html", "app.js"));
  check(old.status === 200 && old.url !== link.url && oldJs.body.includes("Hi from app.js") && (await oscar.get(`/api/pages/${DEMO}/artifact?v=99`)).status === 404, "an older version has a link of its own, to its files as they were then");
  check((await oscar.get(`/api/pages/${DEMO}/artifact`)).url === link.url, "the same person asking again within the hour gets the same link");
  check((await oscar.get(`/api/pages/${onPage.id}/artifact`)).status === 404, "a page of widgets has no such link");

  // ---------- on the page: Source, its diffs, Download, and one made by hand ----------
  const src = await oscar.get(`/api/pages/${DEMO}/files`);
  check(src.status === 200 && src.files?.length === 4 && src.file?.path === "index.html" && src.file.text?.includes('<h1 id="t">Hello</h1>'), "Source lists its files and shows its index.html as text");
  const srcJs = await oscar.get(`/api/pages/${DEMO}/files?path=app.js&v=2`);
  check(srcJs.version === 2 && srcJs.file?.text?.includes("Hi from app.js"), "any of its files, at any version it keeps");
  const d2 = await oscar.get(`/api/pages/${DEMO}/diff?v=2&path=app.js`);
  const d2lines = (d2.hunks || []).flatMap((h) => h.lines);
  check(d2.status === 200 && d2.from === 1 && d2lines.includes('-document.getElementById("t").textContent = "Hello from app.js";') && d2lines.includes('+document.getElementById("t").textContent = "Hi from app.js";') && d2lines.includes(' fetch("data.json");'), "Versions shows what a version did to a file, line by line, against the version before it", JSON.stringify(d2));
  const d1 = await oscar.get(`/api/pages/${DEMO}/diff?v=1&path=css/site.css`);
  check(d1.added === true && d1.from === null && d1.hunks?.[0]?.lines?.[0] === "+h1 { color: teal }", "a file a version added is all new lines", JSON.stringify(d1));
  check((await oscar.get(`/api/pages/${DEMO}/diff?v=2&path=nope.js`)).status === 404 && (await oscar.get(`/api/pages/${onPage.id}/diff?v=1&path=index.html`)).status === 404, "a file it never had, or a page of widgets, has no diff");

  const dl = await fetch(`${URL}/api/pages/${DEMO}/download`, { headers: { cookie: oscar.cookie } });
  const zip = Buffer.from(await dl.arrayBuffer());
  const inZip = unzipped(zip);
  check(dl.status === 200 && /attachment; filename="Demo\.zip"/.test(dl.headers.get("content-disposition") || "") && inZip && Object.keys(inZip).sort().join() === "app.js,css/site.css,data.json,index.html" && inZip["app.js"].toString() === fs.readFileSync(path.join(demo, "app.js"), "utf8"), "Download gives its files as a zip, each as it is", JSON.stringify(inZip && Object.keys(inZip)));
  const zipFile = path.join(HOME, `${DEMO}.zip`);
  fs.writeFileSync(zipFile, zip);
  const unzipT = spawnSync("unzip", ["-t", zipFile], { encoding: "utf8" });
  check(unzipT.error ? true : unzipT.status === 0, "a zip that unzip reads", unzipT.stdout || String(unzipT.error));
  const one = await fetch(`${URL}/api/pages/${ONE}/download`, { headers: { cookie: oscar.cookie } });
  check(/filename="One file\.html"/.test(one.headers.get("content-disposition") || "") && (await one.text()) === "<p>again</p>" && one.headers.get("content-type") === "application/octet-stream" && /sandbox/.test(one.headers.get("content-security-policy") || ""), "one of a single file downloads as that .html, never shown here");

  const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const up = await oscar.post("/api/pages/artifact", { files: { "index.html": b64("<title>Hand made</title><img src=img/dot.png>"), "img/dot.png": b64(dot), ".DS_Store": b64("x") } });
  const HAND: string = up.id;
  const hand = await page(HAND);
  check(up.status === 200 && isUuid(HAND) && hand?.kind === "artifact" && Object.keys(hand.files).sort().join() === "img/dot.png,index.html" && hand.by?.user === "oscar" && hand.visibility === "private", "one uploaded by hand: titled from its <title>, its hidden files left out, its person's, private", JSON.stringify(up));
  check((await versions(HAND))[0]?.hand === true && (await versions(HAND))[0]?.summary === "Uploaded", "its first version says it was uploaded, by hand");
  check((await oscar.post("/api/pages/artifact", { files: { "app.js": b64("1") } })).status === 400 && (await oscar.post("/api/pages/artifact", { files: { "index.html": b64("<p>"), "big.bin": b64(Buffer.alloc(ARTIFACT_BYTES + 10240)) } })).status === 400 && (await oscar.post("/api/pages/artifact", { files: Object.fromEntries(Array.from({ length: ARTIFACT_FILES + 1 }, (_, i) => [i ? `${i}.txt` : "index.html", b64("x")])) })).status === 400, "by hand too: an index.html, up to 512 files and 48 MB");
  const replaced = await oscar.post(`/api/pages/${HAND}/files`, { files: { "index.html": b64("<p>v2</p>") } });
  const handV2 = (await versions(HAND)).at(-1);
  check(replaced.status === 200 && replaced.version === 2 && Object.keys((await page(HAND)).files).join() === "index.html" && handV2.changes.some((c) => c.file === "img/dot.png" && c.kind === "removed") && handV2.changes.some((c) => c.file === "index.html" && c.kind === "changed"), "new files uploaded are all of its files, as a version saying what went", JSON.stringify(handV2?.changes));
  check((await oscar.post(`/api/pages/${onPage.id}/files`, { files: { "index.html": b64("<p>") } })).status === 400, "a page of widgets takes no files");
  const bob = as((await req("POST", "/api/auth/test-person", { body: { username: "bob" } })).cookie);
  check((await bob.post(`/api/pages/${HAND}/files`, { files: { "index.html": b64("<p>mine</p>") } })).status === 404 && (await bob.get(`/api/pages/${HAND}/files`)).status === 404 && (await bob.get(`/api/pages/${HAND}/diff?v=2&path=index.html`)).status === 404 && (await fetch(`${URL}/api/pages/${HAND}/download`, { headers: { cookie: bob.cookie } })).status === 404, "someone who can't see it gets none of its files, its diffs or its download, and can't upload to it");

  // ab_artifact keep: a claude.ai artifact kept as one of the person's, with its link back.
  const kept = await artifactTool.run({ url: "https://claude.ai/artifact/abc123-def", path: path.join(demo, "index.html"), keep: true, title: "From Claude" }, { call, disk: localDisk, where: project } as never);
  const CLAUDES = idIn(say(kept));
  const fromClaude = await page(CLAUDES);
  check(!kept.isError && /Imported it as the page "[0-9a-f-]{36}"/.test(say(kept)) && fromClaude?.kind === "artifact" && fromClaude.from === "https://claude.ai/artifact/abc123-def" && (await versions(CLAUDES))[0]?.summary === "Imported from Claude", "ab_artifact keep makes a claude.ai artifact one of theirs, with its link back", say(kept));
  // One whose page keeps rows there is kept as an app without being asked to, and the answer says what's left to bring.
  fs.writeFileSync(path.join(project, "poll.html"), '<!doctype html><title>Poll</title><script>claude.use("db").then(() => claude.use("sample"));</script>');
  const poll = await artifactTool.run({ url: "https://claude.ai/artifact/poll-1", path: path.join(project, "poll.html") }, { call, disk: localDisk, where: project } as never);
  check(!poll.isError && idIn(say(poll)) && /as the page "[0-9a-f-]{36}"/.test(say(poll)) && /db_list/.test(say(poll)) && say(poll).includes(`ab_artifact_data with artifact "${idIn(say(poll))}"`) && /read_declaration/.test(say(poll)) && /uses sample, which agentbook doesn't have/.test(say(poll)), "one that keeps rows comes in as a page, and its agent is told to bring its rows and rules too", say(poll));
  const notClaude = await claude.post("/artifacts", { title: "Elsewhere", from: "https://example.com/artifact/abc123", files: { "index.html": b64("<p>") } });
  check(notClaude.status === 200 && !(await page(notClaude.id)).from, "a link that isn't a claude.ai artifact's isn't kept as where it came from");

  // ---------- canvases (design/unified-artifacts.md): screens laid out by a canvas.json, in agentbook's viewer ----------
  const flow = path.join(project, "flow");
  fs.mkdirSync(path.join(flow, "pay"), { recursive: true });
  const layout = { title: "Checkout flow", boards: { "cart.html": { x: 0, y: 0, w: 800, h: 600, title: "Cart" }, "pay/card.html": { w: 400, h: 600 } }, order: ["cart.html", "pay/card.html"], notes: { n1: { x: 0, y: 700, w: 300, text: "Guests skip sign-in" } } };
  fs.writeFileSync(path.join(flow, "canvas.json"), JSON.stringify(layout));
  fs.writeFileSync(path.join(flow, "cart.html"), '<!doctype html><title>Cart</title><a href="pay/card.html">Pay</a>');
  // (The tool's refusal, as whoever runs it says it: mcp.ts catches what the server answered.)
  const short = await artifactWrite.run({ title: "Checkout flow", path: flow }, { call, disk: localDisk, where: project } as never).catch((e: Error) => ({ isError: true, content: [{ type: "text", text: e.message }] }));
  check(short.isError && /names pay\/card\.html, which isn't in its files/.test(say(short)) && !(await titled("Checkout flow")), "a canvas whose canvas.json names a screen that isn't there is refused, saying which", say(short));
  fs.writeFileSync(path.join(flow, "pay", "card.html"), "<!doctype html><title>Card</title><p>Card");
  const canvas = await artifactWrite.run({ title: "Checkout flow", path: flow }, { call, disk: localDisk, where: project } as never);
  const FLOW = idIn(say(canvas));
  const cv = await page(FLOW);
  const viewer = async (id: string) => String((await oscar.get(`/api/pages/${id}/files?path=index.html`)).file?.text || "");
  check(!canvas.isError && Object.keys(cv.files).sort().join() === "canvas.json,cart.html,index.html,pay/card.html" && isViewer(await viewer(FLOW)) && cv.emoji === "🎨", "a canvas is written as its canvas.json and its screens: agentbook adds the viewer", say(canvas));
  check((await artifactWrite.run({ artifact: FLOW, path: flow }, { call, disk: localDisk, where: project } as never)).isError !== true && (await page(FLOW)).version === 1, "the same folder again is the same canvas: no new version");
  const broke = await claude.post("/artifacts", { artifact: FLOW, edits: [{ file: "canvas.json", find: '"order"', replace: "order" }] });
  check(broke.status === 400 && /canvas\.json isn't JSON/.test(broke.error), "an edit that breaks its canvas.json is refused", JSON.stringify(broke));
  const ownIndex = await claude.post("/artifacts", { title: "Own viewer", files: { "index.html": b64("<p>mine</p>"), "canvas.json": b64(JSON.stringify({ boards: { "a.html": {} } })), "a.html": b64("<p>a") } });
  check(ownIndex.status === 200 && (await viewer(ownIndex.id)) === "<p>mine</p>", "an index.html of its own stays");
  const oldIndex = "<!-- agentbook's canvas viewer -->\n<p>from before";
  const oldViewer = await claude.post("/artifacts", { title: "Old viewer", files: { "index.html": b64(oldIndex), "canvas.json": b64(JSON.stringify({ title: "Old", boards: { "a.html": {} } })), "a.html": b64("<p>a") } });
  check(oldViewer.status === 200 && /<title>Old<\/title>/.test(await viewer(oldViewer.id)), "and an older viewer of ours is replaced by the newest, titled as the canvas is");
  // Simulate a canvas saved before the viewer changed. Opening one must be enough, even without another write.
  fs.writeFileSync(path.join(HOME, "server", "blobs", (await page(oldViewer.id)).files["index.html"].sha), oldIndex);
  const shownIndex = async (id: string) => (await req("GET", (await oscar.get(`/api/pages/${id}/artifact`)).url)).body;
  const shownCanvas = await shownIndex(oldViewer.id);
  check(shownCanvas.includes('fetch("canvas.json")') && !shownCanvas.includes("from before") && (await viewer(oldViewer.id)) === oldIndex && (await page(oldViewer.id)).version === 1, "a saved canvas runs the current viewer without changing its source or version");
  check((await shownIndex(ownIndex.id)).includes("<p>mine</p>"), "a custom canvas viewer runs as written");
  const screenCsp = await fetch(`${URL}${new globalThis.URL((await oscar.get(`/api/pages/${FLOW}/artifact`)).url, URL).pathname.replace("index.html", "pay/card.html")}`);
  const rules = screenCsp.headers.get("content-security-policy") || "";
  check(/frame-src http:\/\/[^ ]+\/api\/artifact\/[0-9a-f]{32}\/ /.test(rules) && rules.startsWith("sandbox allow-scripts;") && /default-src 'none'/.test(rules), "an artifact may frame its own files, and each has the same rules: sandboxed, no network", rules);

  // ab_artifact: one of Claude's, from the folder its tools saved, or its .zip.
  const DESIGN = "https://claude.ai/artifact/6SDMd2XYgiHNi5sTqK52FY";
  const live = path.join(project, "design");
  const put = (rel: string, data: string | Buffer) => (fs.mkdirSync(path.dirname(path.join(live, rel)), { recursive: true }), fs.writeFileSync(path.join(live, rel), data));
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  put("index.html", "<title>Claude's viewer</title>");
  put("SKILL.md", "# Design");
  put("project/canvas.json", JSON.stringify({ v: 3, title: "Storefront", boards: { "Main.dc.html": { x: 0, y: 0, w: 900, h: 600 }, "sub/Cart.dc.html": { x: 980, y: 0, w: 900, h: 600 } }, order: ["Main.dc.html", "sub/Cart.dc.html"] }));
  put("project/Main.dc.html", '<!doctype html><script src="./support.js"></script><img src="/_blob/0123456789abcdef0123456789abcdef"><img src="/_blob/ffffffffffffffffffffffffffffffff">');
  const need = await artifactTool.run({ url: DESIGN, path: live }, { call, disk: localDisk, where: project } as never);
  check(need.isError && /project\/sub\/Cart\.dc\.html/.test(say(need)) && /artifact-type\/dc-runtime\.js/.test(say(need)) && /read_file/.test(say(need)), "ab_artifact says which files of a canvas to read first, for either of Claude's tools", say(need));
  put("project/sub/Cart.dc.html", '<!doctype html><script src="./support.js"></script><a href="/Main.dc.html">Back</a>');
  put("artifact-type/dc-runtime.js", "window.booted = 1;");
  put("assets/0123456789abcdef0123456789abcdef", PNG);
  const design = await artifactTool.run({ url: DESIGN, path: live }, { call, disk: localDisk, where: project } as never);
  const STORE = idIn(say(design));
  const sf = await page(STORE);
  const fileOf = async (id: string, f: string) => String((await oscar.get(`/api/pages/${id}/files?path=${encodeURIComponent(f)}`)).file?.text || "");
  check(!design.isError && /Imported it as the canvas "[0-9a-f-]{36}"/.test(say(design)) && sf?.from === DESIGN && Object.keys(sf.files).sort().join() === "Main.dc.html,_blob/0123456789abcdef0123456789abcdef.png,canvas.json,index.html,sub/Cart.dc.html,sub/support.js,support.js", "it brings in the whole canvas: every screen with its runtime beside it, in our viewer, linked back to claude.ai", `${say(design)} ${Object.keys(sf?.files || {}).join()}`);
  check((await fileOf(STORE, "Main.dc.html")).includes('src="_blob/0123456789abcdef0123456789abcdef.png"') && (await fileOf(STORE, "sub/Cart.dc.html")).includes('href="../Main.dc.html"') && /1 of its pictures or fonts is an upload/.test(say(design)), "an upload that was read shows from its files, one that wasn't is named, and a link from the canvas's root goes to its screen", say(design));
  const zipAt = path.join(project, "Storefront-project.zip");
  fs.writeFileSync(zipAt, zipOf({ "canvas.json": JSON.stringify({ artboards: [{ file: "Main.dc.html", x: 0, y: 0, w: 800, h: 600, title: "Home" }], annotations: [] }), "Main.dc.html": '<!doctype html><script src="./_runtime/support.js"></script><p>Home', "_runtime/support.js": "1;".repeat(500), "__MACOSX/._Main.dc.html": "junk" }));
  const zipped = await artifactTool.run({ path: zipAt, title: "From a zip" }, { call, disk: localDisk, where: project } as never);
  check(!zipped.isError && Object.keys((await page(idIn(say(zipped)))).files).sort().join() === "Main.dc.html,_runtime/support.js,canvas.json,index.html" && !(await page(idIn(say(zipped)))).from, "and from the .zip claude.ai gives, with no link", say(zipped));

  // One the person attached to a thread is in agentbook's own folder, which is secrets otherwise.
  const attached = path.join(HOME, ".agentbook", "accounts", "a1", "cli", "files");
  fs.mkdirSync(attached, { recursive: true });
  fs.copyFileSync(zipAt, path.join(attached, "x1-project.zip"));
  fs.writeFileSync(path.join(attached, "key.pem"), "secret");
  fs.copyFileSync(zipAt, path.join(HOME, ".agentbook", "accounts", "a1", "loose.zip"));
  const { filesFromDisk } = await import("../plugin/cli/artifact-files.ts");
  const reads = await Promise.all([path.join(attached, "x1-project.zip"), path.join(attached, "key.pem"), path.join(attached, "..", "..", "loose.zip"), path.join(attached, "..", "files", "..", "..", "loose.zip")].map(async (p) => ((r) => ("error" in r ? r.error : "read"))(await filesFromDisk(localDisk, p))));
  check(reads[0] === "read" && reads.slice(1).every((r) => /holds? secrets/.test(r)), "a .zip they attached to a thread can be imported, and nothing else of agentbook's folder", reads.join(" | "));

  // ---------- phase 3: its web pieces taken in, its bridge, Source by hand, a live routine ----------
  const sri = `sha384-${crypto.createHash("sha384").update(LIB).digest("base64")}`;
  const gadgetHtml = `<!doctype html><html><head><title>Gadget</title><link rel="stylesheet" href="http://${CDN}/css2?family=Inter&amp;display=swap"><link rel="preconnect" href="http://${CDN}"><script src="http://${CDN}/lib.js" integrity="${sri}" crossorigin="anonymous"></script><script src="http://${CDN}/gone.js"></script><script src="http://10.1.2.3/private.js"></script><script src="http://${CDN}/lib.js?bad" integrity="sha384-AAAA"></script></head><body><img src="http://${CDN}/dot.png"><a href="https://example.com/">out</a></body></html>`;
  const gw = await claude.post("/artifacts", { title: "Gadget", files: { "index.html": b64(gadgetHtml) } });
  const gadget = await page(gw.id);
  const webFiles = Object.keys(gadget?.files || {}).filter((x) => x.startsWith("_web/"));
  check(gw.status === 200 && gw.web?.taken === 4 && webFiles.length === 4 && webFiles.every((x) => x.startsWith(`_web/${CDN.replace(":", "_")}/`)), "the pieces it links on the web are taken in as it's written, each one of its files: a script, a stylesheet and the font it names, a picture", JSON.stringify(gw.web) + " " + webFiles);
  const why = Object.fromEntries((gw.web?.missed || []).map((m) => [m.url.replace(/^https?:\/\/[^/]+/, ""), m.why]));
  check(/404/.test(why["/gone.js"]) && /public internet/.test(why["/private.js"]) && /integrity/.test(why["/lib.js?bad"]) && gw.web.missed.length === 3, "what it couldn't take in is named, with why: not there, not on the public internet, not the bytes its integrity says", JSON.stringify(gw.web?.missed));
  const gsrc = (await oscar.get(`/api/pages/${gw.id}/files`)).file?.text || "";
  check(new RegExp(`<script src="_web/${CDN.replace(/[.:]/g, (c) => (c === ":" ? "_" : "\\."))}/[0-9a-f]{8}-lib\\.js"></script>`).test(gsrc) && gsrc.includes(`<link rel="stylesheet" href="_web/`) && gsrc.includes(`<img src="_web/`) && gsrc.includes(`http://${CDN}/gone.js`) && gsrc.includes('integrity="sha384-AAAA"') && gsrc.includes(`<link rel="preconnect" href="http://${CDN}">`), "its document points at the copies (their integrity checked, so dropped), and still at the web where it couldn't", gsrc);
  const css2 = webFiles.find((x) => x.endsWith("-css2.css"));
  const cssText = (await oscar.get(`/api/pages/${gw.id}/files?path=${encodeURIComponent(css2 || "")}`)).file?.text || "";
  check(/src: url\("[0-9a-f]{8}-font\.woff2"\) format\("woff2"\)/.test(cssText) && gadget.files[css2]?.type.startsWith("text/css"), "a stylesheet taken in points at its own pieces, by a path from where it is", cssText);
  check((await claude.post("/artifacts", { artifact: gw.id, files: { "index.html": b64(gadgetHtml) } })).changed === false, "the same document written again is the same artifact: no new version");
  const glink = await oscar.get(`/api/pages/${gw.id}/artifact`);
  const gserved = await atPreview(glink.url, `127.0.0.1:${PORT}`);
  const libAt = gsrc.match(/src="(_web\/[^"]+-lib\.js)"/)?.[1];
  const libServed = await atPreview(glink.url.replace("index.html", libAt || "x"), `127.0.0.1:${PORT}`);
  check(gserved.body.startsWith(`<!doctype html><html><head><script>${NO_RTC_JS} (() => {`) && gserved.body.includes("window.agentbook = Object.freeze(") && !gsrc.includes("window.agentbook") && libServed.body === LIB, "served, its HTML has agentbook's bridge first (Source and Download have it as it is), and its pieces come from its own files", gserved.body.slice(0, 120));

  // Source, by hand: a text file changed, added or removed, as a version; refused when it changed since it was opened.
  const gv = (await page(gw.id)).version;
  const stale = await oscar.post(`/api/pages/${gw.id}/source`, { base: gv - 1, path: "index.html", text: "<p>mine" });
  check(stale.status === 409 && new RegExp(`v${gv}`).test(stale.error), "a change by hand to a version that isn't its newest is refused, saying where it is", stale.error);
  const added = await oscar.post(`/api/pages/${gw.id}/source`, { base: gv, path: "app.js", text: "agentbook.on((d) => (document.title = String(d.n)));\n" });
  const vAdded = (await versions(gw.id)).at(-1);
  check(added.status === 200 && added.version === gv + 1 && (await page(gw.id)).files["app.js"]?.type.startsWith("text/javascript") && vAdded.summary === "Added app.js by hand" && vAdded.hand === true && vAdded.by?.user === "oscar", "a file added by hand is a version, said to be by hand", JSON.stringify(vAdded));
  const changedJs = await oscar.post(`/api/pages/${gw.id}/source`, { base: gv + 1, path: "app.js", text: "// changed\n" });
  check(changedJs.version === gv + 2 && (await versions(gw.id)).at(-1).summary === "Changed app.js by hand" && (await versions(gw.id)).at(-1).changes.some((c) => c.file === "app.js" && c.kind === "changed"), "and so is a change to one");
  const extra = await oscar.post(`/api/pages/${gw.id}/source`, { base: gv + 2, path: "extra.css", text: `@import url("http://${CDN}/css2?family=Inter&display=swap");\nbody { margin: 0 }\n` });
  const extraText = (await oscar.get(`/api/pages/${gw.id}/files?path=extra.css`)).file?.text || "";
  check(extra.status === 200 && /^@import url\("_web\/[^"]+-css2\.css"\);/.test(extraText), "what's written by hand has its web pieces taken in too", extraText);
  const gone = await oscar.post(`/api/pages/${gw.id}/source`, { base: gv + 3, path: "app.js", remove: true });
  check(gone.status === 200 && !(await page(gw.id)).files["app.js"] && (await versions(gw.id)).at(-1).summary === "Removed app.js by hand", "a file removed by hand is a version too");
  const gv2 = (await page(gw.id)).version;
  check((await oscar.post(`/api/pages/${gw.id}/source`, { base: gv2, path: "index.html", remove: true })).status === 400 && (await oscar.post(`/api/pages/${gw.id}/source`, { base: gv2, path: "pic.png", text: "x" })).status === 400 && (await oscar.post(`/api/pages/${gw.id}/source`, { base: gv2, path: "../x.js", text: "x" })).status === 400 && (await oscar.post(`/api/pages/${onPage.id}/source`, { base: 1, path: "index.html", text: "x" })).status === 400, "not its index.html taken out, a picture written as text, a path outside it, or a page of widgets");

  // A live routine: code that runs while it's open, and gives its frame data (agentbook.data, agentbook.query).
  check((await claude.post(`/pages/${gw.id}/routines`, { name: "Hourly", schedule: "1h", code: "export default async () => ({ data: 1 })" })).status === 400 && (await claude.post(`/pages/${gw.id}/routines`, { kind: "agent", name: "Agent", schedule: "1h", prompt: "x" })).status === 400 && (await claude.post(`/pages/${gw.id}/routines`, { name: "Wide", schedule: "live 10s", keeps: ["w1"], code: "export default async () => ({ data: 1 })" })).status === 400, "an artifact's routine is a live one, and keeps its data, not widgets");
  const lr = await claude.post(`/pages/${gw.id}/routines`, { name: "Gadget data", schedule: "live 10s", code: "export default async (ctx) => ({ data: { n: 7, q: ctx.params.q || null, live: ctx.live } })" });
  check(lr.status === 200 && lr.waiting === null && lr.live_v === 1 && /worked/.test(lr.test_words || ""), "a live routine on it is tested as it's written, and reaching nothing, is on with no OK", JSON.stringify(lr));
  const gvLive = (await page(gw.id)).version;
  const opened = await oscar.post(`/api/pages/${gw.id}/live`, {});
  const said = opened.routines?.[0]?.widgets?.[0];
  check(said?.id === "artifact" && said.data?.n === 7 && said.data.live === true, "open, it runs, and what it returns is the artifact's data", JSON.stringify(opened));
  const queried = await oscar.post(`/api/pages/${gw.id}/live`, { widget: "artifact", params: { q: "hi" } });
  check(queried.routines?.[0]?.widgets?.[0]?.data?.q === "hi" && (await page(gw.id)).version === gvLive, "agentbook.query(params) reaches it as ctx.params, and what it returns is never a version");

  // ---------- who sees it (plugin/shared/visibility.ts) ----------
  const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);
  check((await alice.get(`/api/pages/${DEMO}/artifact`)).status === 404 && !(await stateOf(alice.get)).pages?.some((x) => x.id === DEMO), "an artifact isn't someone else's to see");
  check((await oscar.post(`/api/pages/${DEMO}/contributors`, { user: "alice", role: "view" })).status === 409, "only a contact goes on it, and she isn't one yet");
  await alice.post("/api/people/oscar/contact", { act: "ask" });
  await oscar.post("/api/people/alice/contact", { act: "yes" });
  check((await alice.get(`/api/pages/${DEMO}/artifact`)).status === 404, "being contacts shows her none of it");
  await oscar.post(`/api/pages/${DEMO}/contributors`, { user: "alice", role: "view" });
  const hers = await alice.get(`/api/pages/${DEMO}/artifact`);
  check(hers.status === 200 && hers.url !== link.url && (await req("GET", hers.url)).status === 200 && (await stateOf(alice.get)).pages?.some((x) => x.id === DEMO), "shared with her, she sees it, under a link of her own");
  check((await alice.post(`/api/pages/${DEMO}/write`, { title: "Mine now" })).status === 403 && (await alice.post(`/api/pages/${DEMO}/restore`, { v: 1 })).status === 403, "seeing it isn't changing it");
  await oscar.post(`/api/pages/${DEMO}/contributors`, { user: "alice", remove: true });
  check((await req("GET", hers.url)).status === 404 && (await req("GET", link.url)).status === 200, "taken off it, her link stops at once, and his still works");
  await oscar.post(`/api/pages/${DEMO}/contributors`, { user: "alice", role: "edit" });
  const asContributor = await alice.get(`/api/pages/${DEMO}/artifact`);
  check(asContributor.status === 200 && (await req("GET", asContributor.url)).status === 200 && (await alice.post(`/api/pages/${DEMO}/write`, { title: "Demo, by Alice" })).status === 200, "an Editor sees it, and changes it");
  await oscar.post(`/api/pages/${DEMO}/archive`, { archived: true });
  check((await req("GET", link.url)).status === 200 && (await claude.post("/artifacts", { artifact: DEMO, html: "<p>" })).status === 400, "archived, its owner still opens it, and agents can't write it");

  // ---------- after a restart ----------
  await stop();
  await start();
  const back = await oscar.get(`/api/pages/${ONE}/artifact`);
  const served = await req("GET", back.url || "/");
  check(served.status === 200 && served.body.includes("again") && (await page()).kind === "artifact", "after a restart it's kept, its files and all (a link is made again)");

  // ---------- with a previews' name (AGENTBOOK_PREVIEW_URL) ----------
  await stop();
  const PREVIEW_HOST = `preview.localhost:${PORT}`;
  env.AGENTBOOK_PREVIEW_URL = `http://${PREVIEW_HOST}`;
  await start();
  const there = await oscar.get(`/api/pages/${ONE}/artifact`);
  const at = there.url?.replace(`http://${PREVIEW_HOST}`, "") || "/";
  const shown = await atPreview(at, PREVIEW_HOST);
  check(there.url?.startsWith(`http://${PREVIEW_HOST}/api/artifact/`) && shown.status === 200 && shown.body.includes("again") && String(shown.headers["content-security-policy"]).includes(`connect-src blob: http://${PREVIEW_HOST}/api/artifact/`), "with a previews' name, its link is there, and its files only fetch from there", JSON.stringify({ url: there.url, status: shown.status }));
  check((await raw(at)) === 404, "the page's own name serves no artifact, so one never runs next to agentbook's page");
  check((await atPreview(`/api/pages/${ONE}/artifact`, PREVIEW_HOST)).status === 404, "and the previews' name serves nothing else of agentbook's");
} finally {
  cdn.close();
  await stop().catch(() => {});
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
