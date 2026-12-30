#!/usr/bin/env node
// An artifact changed by hand, as the server has it (server/api/artifact-edit.ts): its texts in one answer, several files
// saved as one version, and a look at what isn't saved yet, whose bytes are kept nowhere. The editor that asks for them is
// in test/artifact-edit-ui.ts. Run: node test/artifact-edit.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-edit-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(7520, 15);
const URL = `http://127.0.0.1:${PORT}`;
const env: Record<string, string | undefined> = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_NOTIFY: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PREVIEW_URL", "CLAUDE_JOB_DIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const bytes = Buffer.from(await r.arrayBuffer());
  const text = bytes.toString("utf8");
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], headers: Object.fromEntries(r.headers), text, bytes, json: data, ...(Array.isArray(data) ? {} : data) };
}
const as = (cookie: string) => ({ get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: unknown = {}) => req("POST", p, { cookie, body }) });
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const sha = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
for (let i = 0; i < 80; i++) {
  if (await fetch(`${URL}/api/health`).then((r) => r.ok, () => false)) break;
  await sleep(100);
}
try {
  const person = async (username: string) => as((await req("POST", "/api/auth/test-person", { body: { username } })).cookie);
  const oscar = await person("oscar");
  const project = path.join(HOME, "dev", "app");
  fs.mkdirSync(project, { recursive: true });
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const alice = await person("alice");
  const bob = await person("bob");
  for (const [name, who] of [["alice", alice], ["bob", bob]] as const) {
    await who.post("/api/people/oscar/contact", { act: "ask" });
    await oscar.post(`/api/people/${name}/contact`, { act: "yes" });
  }
  const make = async (title: string, files: Record<string, string | Buffer>) => {
    const r = await req("POST", "/api/procs/box-1/artifacts", { body: { title, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])) } });
    if (r.status !== 200) throw new Error(`${title}: ${r.text}`);
    return r.id as string;
  };
  const page = async (id: string) => await oscar.get(`/api/pages/${id}`);
  const last = async (id: string) => (await page(id)).history?.[0];
  const texts = async (id: string, who = oscar) => await who.get(`/api/pages/${id}/texts`);
  const save = (id: string, base: number, files: unknown, more: object = {}, who = oscar) => who.post(`/api/pages/${id}/source`, { base, files, ...more });
  const look = (id: string, base: number, files: object, who = oscar) => who.post(`/api/pages/${id}/draft`, { base, files });
  // A file of a look, by its link.
  const at = async (r: Json, file = "index.html") => await req("GET", String(r.url).replace(/index\.html$/, file));
  const kept = (what: string | Buffer) => fs.readdirSync(HOME, { recursive: true }).some((f) => String(f).endsWith(sha(what)));

  // ---------- its texts ----------
  const HOME_HTML = `<!doctype html><link rel="stylesheet" href="css/site.css"><h1>Hello</h1><img src="img/dot.png"><script src="app.js"></script>\n`;
  const LATIN = Buffer.from("caf\xe9", "latin1");
  const site = await make("Site", { "index.html": HOME_HTML, "css/site.css": "h1 { color: teal }\n", "app.js": "document.title = 'Site';\n", "img/dot.png": DOT, "old.txt": LATIN, "big.csv": `a,b\n${"1,2\n".repeat(600_000)}`, "bom.txt": "\ufeffwith a mark" });
  const t = await texts(site);
  check(t.status === 200 && t.version === 1 && t.json.files["index.html"] === HOME_HTML && t.json.files["css/site.css"] === "h1 { color: teal }\n" && t.json.files["bom.txt"] === "\ufeffwith a mark" && Object.keys(t.json.files).length === 4, "its texts come in one answer, as they are, with the version they're of", t.text.slice(0, 300));
  check(Object.entries(t.others as Record<string, Json>).map(([path, { size }]) => `${path} ${size}`).sort().join() === `big.csv 2400004,img/dot.png ${DOT.length},old.txt 4` && t.others["img/dot.png"].sha === sha(DOT), "what isn't text, is over 2 MB or isn't UTF-8 is only named, with its size and its sha256", JSON.stringify(t.others));
  check((await at(t, "img/dot.png")).bytes.equals(DOT), "and is where the link says that comes with them");
  const LAYOUT = JSON.stringify({ title: "App", boards: { "home.html": { x: 0, y: 0, w: 400, h: 300 } }, order: ["home.html"] });
  const canvas = await make("App", { "canvas.json": LAYOUT, "home.html": "<h1>Home</h1>" });
  const tc = await texts(canvas);
  check(Object.keys(tc.json.files).sort().join() === "canvas.json,home.html" && Object.keys(tc.others).join() === "index.html", "the index.html agentbook writes for a canvas is only named: a change to it would be lost", tc.text.slice(0, 200));
  const deck = await make("Deck", { "deck.json": JSON.stringify({ title: "Deck", slides: ["one"] }), "slides/one.html": "<section><h1>One</h1></section>" });
  check(Object.keys((await texts(deck)).others).join() === "index.html", "and so is a deck's", (await texts(deck)).text.slice(0, 200));

  // ---------- who may ----------
  await oscar.post(`/api/pages/${site}/contributors`, { user: "alice", role: "view" });
  await oscar.post(`/api/pages/${site}/contributors`, { user: "bob", role: "edit" });
  check((await texts(site, alice)).status === 403 && (await save(site, 1, { "index.html": "x" }, {}, alice)).status === 403 && (await look(site, 1, {}, alice)).status === 403, "someone who only sees it gets none of that");
  check((await texts(canvas, bob)).status === 404 && (await look(canvas, 1, {}, bob)).status === 404, "and for someone who doesn't, there's no such page");
  check((await texts(site, bob)).status === 200, "someone who may edit it does");
  const grid = await req("POST", "/api/procs/box-1/pages", { body: { title: "Grid", widgets: [{ id: "a", type: "note", title: "A", data: { text: "x" } }] } });
  check((await texts(grid.id)).status === 400, "a dashboard of widgets has no files");

  // ---------- several files, one version ----------
  const PHOTO = crypto.randomBytes(40_000);
  const saved = await save(site, 1, { "index.html": HOME_HTML.replace("Hello", "Hi"), "about.html": "<h1>About</h1>", "img/photo.jpg": { b64: b64(PHOTO) }, "app.js": null });
  const now = await page(site);
  const v2 = await last(site);
  check(saved.status === 200 && saved.version === 2 && saved.changed && now.version === 2 && now.files["about.html"].type.startsWith("text/html") && now.files["img/photo.jpg"].size === 40_000 && !now.files["app.js"], "files changed, added and taken out are saved together, as one version", saved.text);
  check(v2.hand === true && v2.by.user === "oscar" && v2.summary === "Added about.html, img/photo.jpg, changed index.html, removed app.js" && v2.changes.length === 4, "which says what each of them was", JSON.stringify(v2));
  const link = await oscar.get(`/api/pages/${site}/artifact`);
  check((await at(link, "img/photo.jpg")).bytes.equals(PHOTO) && (await at(link)).text.includes("<h1>Hi</h1>"), "a picture's bytes are as they were sent");
  const none = await save(site, 2, { "about.html": "<h1>About</h1>" });
  check(none.status === 200 && none.changed === false && none.version === 2, "sent as they are, they're no new version", none.text);
  const named = await save(site, 2, { "about.html": "<h1>About us</h1>" }, { title: "Our site", emoji: "🥐", about: "What we bake." });
  const p3 = await page(site);
  check(named.version === 3 && p3.title === "Our site" && p3.emoji === "🥐" && p3.about === "What we bake." && (await last(site)).summary === "Changed about.html", "its title, its emoji and its description go in the same version", named.text);
  const only = await save(site, 3, {}, { title: "The site", emoji: "🥐", about: "What we bake." });
  check(only.version === 4 && (await page(site)).title === "The site" && (await last(site)).summary === "Changed the title", "or in one of their own, when that's all that changed", JSON.stringify(await last(site)));

  // ---------- what's refused ----------
  const stale = await save(site, 2, { "about.html": "mine" });
  check(stale.status === 409 && /v3/.test(stale.error), "files changed from an older version aren't written over what came since", stale.error);
  check((await save(site, 3, { "about.html": "<h1>About us</h1>\n" })).status === 200, "a version since that changed none of them is no reason to refuse");
  const v = (await page(site)).version;
  const refused = [
    await save(site, v, { "index.html": null }),
    await save(site, v, { "../x.js": "x" }),
    await save(site, v, { "img/dot.png": "text" }),
    await save(site, v, { "none.js": null }),
    await save(site, v, { "about.html": 3 }),
    await save(site, v, "about.html"),
    await save(canvas, 1, { "canvas.json": LAYOUT.replaceAll("home.html", "gone.html") }),
  ];
  check(refused.map((r) => r.status).join() === "400,400,400,404,400,400,400" && (await page(site)).version === v && (await page(canvas)).version === 1, "nothing is saved without its index.html, outside its folder, of a picture as text, of a file that isn't there, or of a canvas whose screen is missing", JSON.stringify(refused.map((r) => [r.status, r.error])));
  check(refused.every((r) => r.error) && refused.slice(0, -1).every((r) => !/\b(it|its|itself)\b/i.test(r.error)), "and each says what's wrong", JSON.stringify(refused.map((r) => r.error)));

  // ---------- a look at what isn't saved ----------
  const ABOUT = `<!doctype html><head></head><h1>Look at this</h1><img src="/img/dot.png">`;
  const NEW = crypto.randomBytes(30_000);
  const d = await look(site, v, { "about.html": ABOUT, "img/new.jpg": { b64: b64(NEW) }, "css/site.css": null });
  const shown = await at(d, "about.html");
  check(d.status === 200 && shown.status === 200 && shown.text.includes("<h1>Look at this</h1>") && (await at(d, "img/new.jpg")).bytes.equals(NEW) && (await at(d, "css/site.css")).status === 404 && (await at(d, "img/dot.png")).bytes.equals(DOT), "a look has the files that changed as they are now, and the others as they were", d.text);
  check((await page(site)).version === v && (await at(await oscar.get(`/api/pages/${site}/artifact`), "about.html")).text.includes("About us") && !kept(ABOUT) && !kept(NEW) && kept(PHOTO), "and nothing of it is saved, or kept on the disk");
  check(shown.text.includes(`<img src="./img/dot.png">`), "a file named from the site's root is found, as it will be once it's saved", shown.text.slice(-200));
  check(/^sandbox allow-scripts;/.test(shown.headers["content-security-policy"]) && shown.text.includes("const look = true;") && shown.text.includes('type: "scroll"'), "it's in the same sandbox as the real page, and says where it's scrolled to", shown.headers["content-security-policy"]);
  check(d.shas["about.html"] === sha(ABOUT) && d.shas["img/new.jpg"] === sha(NEW) && !("css/site.css" in d.shas), "the look says each file's sha256", JSON.stringify(d.shas));
  const again = await look(site, v, { "about.html": ABOUT.replace("this", "that"), "img/new.jpg": { sha: d.shas["img/new.jpg"] } });
  check(again.status === 200 && again.url !== d.url && (await at(again, "img/new.jpg")).bytes.equals(NEW) && (await at(again, "about.html")).text.includes("Look at that") && (await at(d, "about.html")).text.includes("Look at this"), "the next one names a picture by that, instead of sending it again");
  const his = await look(site, v, { "img/new.jpg": { sha: d.shas["img/new.jpg"] }, "x.html": "x" }, bob);
  check(his.status === 410 && his.gone.join() === "img/new.jpg", "but only for whoever sent it: anyone else hears that it's to be sent", his.text);
  const byName = await save(site, v, { "img/new.jpg": { sha: d.shas["img/new.jpg"] } });
  check(byName.status === 200 && (await at(await oscar.get(`/api/pages/${site}/artifact`), "img/new.jpg")).bytes.equals(NEW), "and it's saved by that too", byName.text);
  const broken = await look(canvas, 1, { "canvas.json": "{", "home.html": "<h1>New</h1>" });
  check(broken.status === 400 && /canvas\.json isn't JSON/.test(broken.error) && broken.shas["home.html"] === sha("<h1>New</h1>"), "what would keep it from being saved is said in its place", broken.text);
  const moved = await look(canvas, 1, { "canvas.json": LAYOUT.replace('"x":0', '"x":77') });
  const viewer = (await at(moved)).text;
  check(moved.status === 200 && /home\.html/.test((await at(moved, "canvas.json")).text) && (await at(moved, "canvas.json")).json.boards["home.html"].x === 77 && viewer.length > 1000, "a canvas's is its viewer, with the screens where they were moved to");
  const older = await look(site, 1, { "index.html": "<h1>From the first</h1>" });
  check((await at(older)).text.includes("From the first") && (await at(older, "app.js")).status === 200, "one is of the version it was changed from, whatever came since");
  const theirs = await look(site, (await page(site)).version, { "about.html": "<h1>Bob's</h1>" }, bob);
  check((await at(theirs, "about.html")).text.includes("Bob's"), "someone else who may edit it has looks of their own");
  await oscar.post(`/api/pages/${site}/contributors`, { user: "bob", remove: true });
  check((await at(theirs, "about.html")).status === 404, "which stop once they're off it");

  // ---------- an app in a look ----------
  const app = await make("Tasks", { "index.html": "<h1>Tasks</h1>", "relic.json": JSON.stringify({ relic: 1, type: "page", capabilities: { db: {} } }) });
  const use = (op: string, args: object) => oscar.post(`/api/pages/${app}/use`, { op, args });
  await use("db.set", { path: "tasks/one", data: { text: "Real" } });
  const trying = await look(app, 1, { "index.html": "<h1>My tasks</h1>" });
  const ask = async (op: string, args: object) => (await at(trying, `_use?q=${encodeURIComponent(JSON.stringify({ op, args }))}`)).json.value;
  check((await ask("db.get", { path: "tasks/one" }))?.data.text === "Real", "an app in a look has the rows it keeps");
  await ask("db.set", { path: "tasks/one", data: { text: "Tried" } });
  check((await ask("db.get", { path: "tasks/one" })).data.text === "Tried" && (await use("db.get", { path: "tasks/one" })).value.data.text === "Real", "and what's written there changes a copy of them");

  // ---------- a dashboard's queries in a look ----------
  const DASH = (text: string) => JSON.stringify({ params: { range: "7d" }, datasets: { slow: { title: "Slow", source: { kind: "query", source: "datadog", lang: "metrics", text } } } });
  const dash = await make("Numbers", { "index.html": "<h1>Numbers</h1>", "dashboard.json": DASH("avg:a{*}") });
  await oscar.post(`/api/pages/${dash}/contributors`, { user: "bob", role: "edit" });
  const numbers = async (r: Json) => (await at(r, `_use?q=${encodeURIComponent(JSON.stringify({ op: "dash.query", args: { id: "slow" } }))}`)).json.value;
  const [mine, bobs, plain] = [await numbers(await look(dash, 1, { "dashboard.json": DASH("avg:b{*}") })), await numbers(await look(dash, 1, { "dashboard.json": DASH("avg:b{*}") }, bob)), await numbers(await look(dash, 1, { "index.html": "<h1>Ours</h1>" }, bob))];
  check(mine.connect === "datadog" && plain.connect === "datadog", "its owner's connectors are asked what its dashboard.json says now", JSON.stringify([mine, plain]));
  check(/^Save to see/.test(bobs.error), "but a query someone else changed only once it's saved", JSON.stringify(bobs));

  await oscar.post(`/api/pages/${site}/archive`, { archived: true });
  check((await texts(site)).status === 400 && (await save(site, 1, {})).status === 400, "archived, it isn't changed");
} finally {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await gone;
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
