#!/usr/bin/env node
// 3D models (plugin/shared/model.ts, server/model-frame.ts): what counts as one, what's refused in a model.json, a .glb by
// itself, one an agent makes from a folder and reads, what's served of one, an Open Relics package's own page around one,
// search, and one taken home as a package and as one HTML file. Its page in the app is test/models-ui.ts's.
// Run: node test/models.ts   (the look needs Chrome: AGENTBOOK_CHROME=<path> if it isn't where it usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import checkTool from "../plugin/cli/tools/artifact-check.ts";
import guideTool from "../plugin/cli/tools/artifact-guide.ts";
import writeTool from "../plugin/cli/tools/artifact-write.ts";
import readTool from "../plugin/cli/tools/page-read.ts";
import { chromePath } from "../plugin/cli/artifact-look.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { typeOfFiles } from "../plugin/shared/artifact-type.ts";
import { bringIn } from "../plugin/shared/canvas.ts";
import { MODEL_MARK, modelFromGlb, modelSays } from "../plugin/shared/model.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { idIn } from "./harness-ids.ts";
import type { Json } from "./harness-types.ts";
import { PENCIL_BOX, glb, modelFiles } from "./model-sample.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more.slice(0, 1500) : JSON.stringify(more)?.slice(0, 1500)}` : ""}`);
  if (!cond) failures++;
};
const OPEN_RELICS = `<!doctype html><title>Pencil box</title><div id="m"></div>\n<!-- What a reader without 3D models opens: model.json, drawn by the viewer beside it. -->\n<script type="module">import("./viewer/viewer.js")</script>`;

/* ---------- the files, on their own ---------- */
{
  const files = modelFiles();
  const paths = Object.keys(files);
  check(typeOfFiles(files) === "3D model" && typeOfFiles(paths.map((p) => ({ path: p }))) === "3D model", "a model.json with a mesh or a scene beside it is a 3D model");
  check(typeOfFiles({ "index.html": 1, "model.json": 1, "weights.bin": 1 }) === "page", "one of another tool's, with neither, is a page's");
  const says = modelSays(JSON.stringify(PENCIL_BOX), paths);
  check(!("error" in says) && says.title === "Pencil box" && says.about === "2 parts, 2 build steps, a scene with 2 views" && /Put the lid on/.test(says.words), "it says what's in it", says);
  const wrong = (change: (m: Json) => void, there = paths) => {
    const m = structuredClone(PENCIL_BOX) as Json;
    change(m);
    const r = modelSays(JSON.stringify(m), there);
    return "error" in r ? r.error : "";
  };
  const said = {
    title: wrong((m) => delete m.title),
    empty: wrong((m) => (delete m.parts, delete m.scene)),
    places: wrong((m) => delete m.places),
    mesh: wrong((m) => delete m.parts[0].mesh),
    lost: wrong((m) => (m.places[1].part = "top")),
    twice: wrong((m) => (m.places[1].id = "box")),
    file: wrong((m) => (m.scene.file = "scene.gltf")),
    missing: wrong(() => {}, paths.filter((p) => p !== "parts/lid.stl")),
    tab: wrong((m) => (m.tabs[0].file = "tabs/gone.html")),
    json: ((r) => ("error" in r ? r.error : ""))(modelSays("{ oops", paths)),
  };
  check(said.title === "model.json: no title." && said.empty === "model.json: neither parts nor a scene." && /parts, but no places/.test(said.places) && /the part "box" has no mesh/.test(said.mesh) && /the place "lid" is for the part "top", which isn't there/.test(said.lost) && /two places have one id/.test(said.twice) && /the scene has no file, a \.glb/.test(said.file) && said.missing === `model.json: the part "lid" names parts/lid.stl, which isn't among the files.` && /the tab "Fit" names tabs\/gone\.html/.test(said.tab) && said.json === "model.json isn't JSON.", "and what would leave its page empty is said", said);

  // The guide's own examples are what works.
  const guide = String(((await guideTool.run({ topic: "3d" }, {} as never)).content[0] as { text: string }).text);
  const parts = JSON.parse(guide.split("\n\n").find((x) => x.startsWith('{ "title": "Folding phone stand"'))!) as Json;
  parts.parts.push({ ...parts.parts[0], id: "arm", mesh: "parts/arm.stl" });
  const scene = JSON.parse(`{ "title": "Stand", ${guide.split("\n\n").find((x) => x.startsWith('"scene": {'))!} }`) as Json;
  const [p, s] = [modelSays(JSON.stringify(parts), ["parts/base.stl", "parts/arm.stl"]), modelSays(JSON.stringify(scene), ["scene.glb"])];
  check(!("error" in p) && !("error" in s) && s.about === "a scene with 2 views", "the guide's own examples are 3D models with nothing wrong", [p, s]);
}
{
  const m = modelFromGlb(glb(), "pencil_box.glb");
  const says = "error" in m ? null : (JSON.parse(Buffer.from(m.files["model.json"]).toString()) as Json);
  check(says?.title === "pencil box" && says.scene.views.map((v: Json) => v.camera).join() === "Front,Side" && says.scene.play[0].clip === "Open" && says.scene.play[0].start === true && !says.scene.environment, "a .glb by itself is a 3D model: its cameras are views, and its animation plays", says || m);
  check(!("error" in m) && Buffer.from(m.files["scene.glb"]).equals(glb()), "with its bytes as they came");
  const dark = modelFromGlb(glb({ lights: false }), "box.glb");
  check(!("error" in dark) && !!(JSON.parse(Buffer.from(dark.files["model.json"]).toString()) as Json).scene.environment, "one with no lights is lit from all around");
  // Blender's own export, with its lights in lumens.
  const lumens = glb({ more: { asset: { version: "2.0", generator: "Khronos glTF Blender I/O v5.1" }, extensions: { KHR_lights_punctual: { lights: [{ type: "point", intensity: 54351 }] } }, cameras: [{ type: "perspective", perspective: { yfov: 0.7, znear: 0.01 } }] } });
  const dimmed = modelFromGlb(lumens, "film.glb");
  const inside = "error" in dimmed ? null : ((b) => JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as Json)(Buffer.from(dimmed.files["scene.glb"]));
  check(Math.round(inside?.extensions.KHR_lights_punctual.lights[0].intensity) === 80 && !("error" in dimmed) && Buffer.from(dimmed.files["scene.glb"]).readUInt32LE(8) === dimmed.files["scene.glb"].length, "one of Blender's is as bright as Blender shows it", inside || dimmed);
  const errors = [glb({ more: { extensionsRequired: ["KHR_draco_mesh_compression"] } }), glb({ more: { images: [{ uri: "wood.png" }] } }), Buffer.from("nope")].map((b) => ((r) => ("error" in r ? r.error : ""))(modelFromGlb(b, "x.glb")));
  check(/KHR_draco_mesh_compression, which agentbook can't read\. Export the file again without Draco/.test(errors[0]) && /keeps wood\.png beside/.test(errors[1]) && errors[2] === "x.glb isn't a glTF 2.0 .glb file.", "and one that can't be drawn says why", errors);
}
{
  const kind = (files: Record<string, Buffer | string>) => ((r) => ("error" in r ? r.error : `${r.kind}: ${r.title} (${Object.keys(r.files).length})`))(bringIn(Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b)]))));
  const deep = Object.fromEntries(Object.entries(modelFiles()).map(([p, b]) => [`pencil-box/${p}`, b]));
  check(kind(modelFiles()) === "3D model: Pencil box (5)" && kind(deep) === "3D model: Pencil box (5)" && kind({ ...modelFiles(), "index.html": OPEN_RELICS }) === "3D model: Pencil box (6)", "one brought in is found, in a folder of its own and with a package's page around it", [kind(deep), kind({ ...modelFiles(), "index.html": OPEN_RELICS })]);
  check(kind({ "scene/box.glb": glb() }) === "3D model: box (2)", "and so is a .glb alone", kind({ "scene/box.glb": glb() }));
  check(/^page: Mine/.test(kind({ ...modelFiles(), "index.html": "<!doctype html><title>Mine</title>" })), "one with a page of its own is that page");
  check(/names parts\/lid\.stl, which isn't among the files/.test(kind(Object.fromEntries(Object.entries(modelFiles()).filter(([p]) => p !== "parts/lid.stl")))), "and one with a mesh missing says which");
}

/* ---------- on a server ---------- */
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-models-")));
const PORT = testPort(7845, 12);
const URL_ = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_TEST_PEOPLE: "1" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const req = async (method: string, at: string, body?: unknown, cookie = "", more: Record<string, string> = {}): Promise<Json> => {
  const r = await fetch(`${URL_}${at}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...more }, body: body ? JSON.stringify(body) : undefined });
  const bytes = Buffer.from(await r.arrayBuffer());
  let data: Json = {};
  try {
    data = JSON.parse(bytes.toString("utf8"));
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], body: bytes.toString("utf8"), bytes, type: r.headers.get("content-type") || "", ...data };
};
type Out = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
try {
  for (let i = 0; i < 200 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  await req("POST", "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project });
  const call = async (method: string, at: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${at}`, body);
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const run = async (t: { run: (args: never, ctx: never) => unknown }, args: Json) => {
    const r = (await Promise.resolve(t.run(args as never, { call, disk: localDisk, where: project } as never)).catch((e: Error) => ({ content: [{ type: "text", text: e.message }], isError: true }))) as Out;
    return { text: r.content.map((c) => c.text || "").join("\n"), pictures: r.content.filter((c) => c.type === "image").map((c) => c.data!), isError: !!r.isError };
  };
  const folder = (name: string, files: Record<string, string | Buffer>) => {
    fs.rmSync(path.join(project, name), { recursive: true, force: true });
    for (const [p, x] of Object.entries(files)) (fs.mkdirSync(path.dirname(path.join(project, name, p)), { recursive: true }), fs.writeFileSync(path.join(project, name, p), x));
    return name;
  };
  const page = (id: string) => req("GET", `/api/pages/${id}`, undefined, me);
  const served = async (id: string) => {
    const at = new URL((await req("GET", `/api/pages/${id}/artifact`, undefined, me)).url as string, URL_).pathname.replace(/[^/]*$/, "");
    return { at, html: (await req("GET", `${at}index.html`, undefined, me, { "sec-fetch-dest": "iframe" })).body as string };
  };

  const made = await run(writeTool, { path: folder("pencil-box", modelFiles()) });
  const BOX = idIn(made.text);
  const p = await page(BOX);
  check(!made.isError && p.title === "Pencil box" && p.emoji === "🧊" && Object.keys(p.files).sort().join() === "index.html,model.json,parts/box.stl,parts/lid.stl,scene.glb,tabs/fit.html", "an agent makes one from a folder, named by its model.json", [made.text, p.title, p.emoji]);
  const read = await run(readTool, { page: BOX });
  check(/"type": "3D model"/.test(read.text) && /"model": "2 parts, 2 build steps, a scene with 2 views"/.test(read.text) && /--- model\.json ---/.test(read.text), "read, it says what's in it, and starts with its model.json", read.text.slice(0, 1200));
  const lost = await run(writeTool, { path: folder("lost", Object.fromEntries(Object.entries(modelFiles()).filter(([x]) => x !== "scene.glb"))) });
  check(lost.isError && /Nothing was saved: model\.json: the scene names scene\.glb, which isn't among the files/.test(lost.text), "one that names a file that isn't there is refused", lost.text);
  const none = await run(writeTool, { path: folder("none", { "model.json": '{"title":"None"}' }) });
  check(none.isError && /has a model\.json, but none of its shapes/.test(none.text), "and so is one with no shapes", none.text);
  const bad = await run(writeTool, { artifact: BOX, edits: [{ file: "model.json", find: '"part":"lid"', replace: '"part":"top"' }] });
  check(bad.isError && /for the part "top", which isn't there/.test(bad.text) && (await page(BOX)).version === 1, "a change that breaks it isn't saved", bad.text);
  const orange = await run(writeTool, { artifact: BOX, edits: [{ file: "model.json", find: '"color":"#2c6e75"', replace: '"color":"#305c9a"' }] });
  check(!orange.isError && /Saved v2/.test(orange.text), "and one that doesn't is", orange.text);

  fs.writeFileSync(path.join(project, "pencil_box.glb"), glb());
  const bare = await run(writeTool, { path: "pencil_box.glb" });
  check(!bare.isError && (await page(idIn(bare.text))).title === "pencil box" && Object.keys((await page(idIn(bare.text))).files).sort().join() === "index.html,model.json,scene.glb", "a .glb by itself as path makes one", bare.text);
  fs.writeFileSync(path.join(project, "film.blend"), "BLENDER");
  check(/only Blender reads\. Export a \.glb/.test((await run(writeTool, { path: "film.blend" })).text), "and a .blend says what to export");

  /* What's served of it. */
  const s = await served(BOX);
  check(s.html.startsWith(MODEL_MARK) && /_model\/model\.js/.test(s.html) && /_model\/model\.css/.test(s.html) && /<title>Pencil box<\/title>/.test(s.html), "its page is agentbook's viewer", s.html.slice(0, 600));
  const got = await Promise.all(["_model/model.js", "_model/model.css", "_model/manifold.wasm", "_model/other.js", "scene.glb"].map((x) => req("GET", s.at + x, undefined, me)));
  check(got.map((x) => x.status).join() === "200,200,200,404,200" && got[2].type === "application/wasm" && got[2].bytes.length > 500_000 && got[4].bytes.equals(glb()), "with its script, its styles and Manifold beside its files", got.map((x) => [x.status, x.type]));
  const relics = await run(writeTool, { title: "From a package", path: folder("package", { ...modelFiles(), "index.html": OPEN_RELICS, "viewer/viewer.js": "export {}" }) });
  const r = await served(idIn(relics.text));
  check(/_model\/model\.js/.test(r.html), "one with an Open Relics package's own page is drawn by agentbook's too", r.html.slice(0, 400));
  const mine = await run(writeTool, { title: "Mine", path: folder("mine", { "index.html": "<!doctype html><title>Mine</title><p>My own viewer</p>", "model.json": '{"modelTopology":{}}', "chair.glb": glb() }) });
  check(!mine.isError && /My own viewer/.test((await served(idIn(mine.text))).html), "and a page of its own is left alone, whatever its model.json is", mine.text);

  let found = "";
  for (let i = 0; i < 40 && !found.includes(BOX); i++, await sleep(100)) found = (await req("GET", `/api/q/search?q=${encodeURIComponent("Print both")}`, undefined, me)).body;
  check(found.includes(BOX), "search finds it by what its steps say", found.slice(0, 600));

  /* Taken home. */
  const relic = await req("GET", `/api/pages/${BOX}/download?as=relic`, undefined, me);
  const names = [...relic.bytes.toString("latin1").matchAll(/PK\x01\x02[^]{42}/g)].length;
  check(relic.status === 200 && names === 6 && !relic.bytes.includes("agentbook 3D model"), "a .relic of it has its files and a relic.json, and not agentbook's page", names);
  fs.writeFileSync(path.join(project, "back.relic"), relic.bytes);
  const back = await run(writeTool, { path: "back.relic" });
  check(!back.isError && (await page(idIn(back.text))).title === "Pencil box" && /_model\/model\.js/.test((await served(idIn(back.text))).html), "which comes back as one", back.text);
  const html = await req("GET", `/api/pages/${BOX}/download?as=html`, undefined, me);
  check(html.status === 200 && /"scene\.glb"/.test(html.body) && /"_model\/manifold\.wasm"/.test(html.body) && !/src="_model\/model\.js"/.test(html.body), "as one HTML file it has its shapes, its viewer and what changes its sizes in it", html.body.length);
  const flat = await req("GET", `/api/pages/${idIn(bare.text)}/download?as=html`, undefined, me);
  check(flat.status === 200 && !/manifold\.wasm":/.test(flat.body), "and one with no sizes to change leaves that out", flat.body.length);

  /* A look. */
  if (!chromePath()) console.log("SKIP  the look: no Chrome here (AGENTBOOK_CHROME names one)");
  else {
    const look = await run(checkTool, { artifact: BOX });
    check(!look.isError && /Nothing went wrong/.test(look.text) && look.pictures.length >= 1, "a look at it finds nothing wrong", look.text);
    if (process.env.AGENTBOOK_SHOT_DIR) (fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true }), look.pictures.forEach((x, i) => fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR!, `model-look-${i}.jpg`), Buffer.from(x, "base64"))));
  }
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
} finally {
  server.kill();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
