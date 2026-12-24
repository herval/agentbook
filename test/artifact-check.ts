#!/usr/bin/env node
// Artifacts, phase 5 (design/artifacts-quality.md): as good as Claude's.
//   - ab_artifact_guide: the brief an agent reads first (the frame's rules, design, editorial, diagrams, check), and
//     ab_artifact_write's description sends it there, then to ab_artifact_check.
//   - ab_artifact_check: agentbook's server opens an artifact in headless Chrome, as its frame shows it, wide and on a
//     phone, light and dark; it says what went wrong (a script error, a file that didn't load, what the frame refused,
//     a page wider than the screen, an empty first screen, a dark theme that stays light) and gives pictures.
//   - Its theme (data-theme from ?theme= and a message, opened alone too), its #name told to its page, and the words
//     its index.html gives search (<meta name="agentbook:search">).
// Run: node test/artifact-check.ts   (the look needs Chrome: AGENTBOOK_CHROME=<path> if it isn't where it usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canvasProblem } from "../plugin/shared/canvas.ts";
import artifactGuide from "../plugin/cli/tools/artifact-guide.ts";
import artifactCheck from "../plugin/cli/tools/artifact-check.ts";
import artifactWrite from "../plugin/cli/tools/artifact-write.ts";
import { TOOLS } from "../plugin/cli/tools/index.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { chromePath, lightness } from "../plugin/cli/artifact-look.ts";
import type { Seen } from "../plugin/cli/artifact-look.ts";
import { isUuid } from "../plugin/shared/ids.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { idIn } from "./harness-ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Out = { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean };
const textOf = (r: Out) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const imagesOf = (r: Out) => r.content.filter((c) => c.type === "image");

// ---------- the parts that need no server ----------
{
  const all = textOf((await artifactGuide.run({}, {} as never)) as Out);
  check(/no site and no network/.test(all) && /data-theme/.test(all) && /agentbook:search/.test(all) && /390px/.test(all) && /ab_artifact_check/.test(all), "the guide, read whole: the frame's rules (no network, the theme, search's meta, a phone's width, then a look)");
  check(/first second/.test(all) && /Instrument panel/.test(all) && /Field notebook/.test(all) && /Transit map/.test(all) && /light-dark\(/.test(all) && !/Editorial/.test(all.split("More:")[0]), "and how to design it: what the first screen holds, three looks to take as written, and a starting stylesheet; the other topics are named");
  for (const topic of ["editorial", "diagrams", "check", "frame", "design"]) {
    const t = textOf((await artifactGuide.run({ topic }, {} as never)) as Out);
    check(t.length > 300 && t.startsWith(`# ${topic === "frame" ? "agentbook's frame" : topic[0].toUpperCase() + topic.slice(1)}`), `topic ${topic}, alone`, t.slice(0, 80));
  }
  check(/frontend-design/.test(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "plugin", "cli", "tools", "artifact-guide.ts"), "utf8")), "what it draws on is credited (frontend-design, Apache-2.0)");
  const canvasTopic = String(((await artifactGuide.run({ topic: "canvas" }, {} as never)).content[0] as { text: string }).text);
  check(/canvas\.json/.test(canvasTopic) && canvasProblem(canvasTopic.slice(canvasTopic.indexOf("{ \"title\""), canvasTopic.indexOf("\n\n- boards")), ["cart.html", "pay.html"]) === null, "its canvas topic's canvas.json is one agentbook takes as it's written");
  check(/Read ab_artifact_guide first/.test(artifactWrite.description) && /ab_artifact_check/.test(artifactWrite.description), "ab_artifact_write sends an agent to the guide first, and to a look after");
  const names = TOOLS.map((t) => t.name);
  check(names.indexOf("ab_artifact_guide") === names.indexOf("ab_artifact_write") + 1 && names.includes("ab_artifact_check"), "both are agentbook's tools, beside ab_artifact_write");
  check(lightness("rgb(255, 255, 255)")! > 0.99 && lightness("rgb(13, 15, 18)")! < 0.1 && lightness(null) === null, "how light a colour is");
}

// ---------- the server ----------
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-check-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(4890);
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
async function req(method: string, p: string, { body, cookie, headers = {} }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], headers: Object.fromEntries(r.headers), body: text, ...data };
}
const env: Record<string, string | undefined> = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PREVIEW_URL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
try {
  for (let i = 0; i < 100; i++) {
    if ((await fetch(URL + "/api/health").catch(() => null))?.ok) break;
    await sleep(100);
  }
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie as string;
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${p}`, { body });
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const ctx = { call, disk: localDisk, where: project } as never;
  const run = (t: typeof artifactCheck, args: Record<string, unknown>) => t.run(args, ctx).catch((e) => ({ content: [{ type: "text", text: e.message }], isError: true })) as Promise<Out>;

  // ---------- its theme, its #name, and search ----------
  const GOOD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tide tables</title>
<meta name="agentbook:search" content="A tide planner for the harbour: drag the day, see high and low water as a curve, light and dark.">
<style>:root{color-scheme:light dark;--bg:light-dark(#fff,#0d0f12);--ink:light-dark(#14161a,#e9ebee)}:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif;overflow-x:clip}main{padding:24px;max-width:1100px;margin:auto}svg{width:100%;height:auto;display:block}</style></head>
<body><main><h1>High water at 14:20, 4.1 m</h1><p id="out">The next low is at 20:35, 0.6 m. Spring tides peak on Thursday, so the slip is dry at 9.</p>
<svg viewBox="0 0 600 200" role="img" aria-label="Today's tide"><path d="M0 150 C100 20 200 20 300 150 S500 280 600 150" fill="none" stroke="currentColor" stroke-width="4"/></svg></main>
<script>{ const o = document.getElementById("out"); o.dataset.ok = "1"; }</script></body></html>`;
  fs.writeFileSync(path.join(project, "good.html"), GOOD);
  const made = await run(artifactWrite as never, { title: "Tide tables", path: "good.html" });
  const TIDES = idIn(textOf(made));
  check(isUuid(TIDES) && /ab_artifact_check/.test(textOf(made)), "an agent writes a good one, and is pointed to a look", textOf(made));
  const link = await req("GET", `/api/pages/${TIDES}/artifact`, { cookie });
  const framed = await req("GET", link.url, { headers: { "sec-fetch-dest": "iframe" } });
  check(/dataset\.theme = t/.test(framed.body) && /URLSearchParams\(location\.search\)\.get\("theme"\)/.test(framed.body) && /m\.type === "theme"/.test(framed.body) && framed.body.split("\n").length === GOOD.split("\n").length, "its bridge sets data-theme from ?theme= as it opens, and from a message after");
  check(/type: "hash", hash: location\.hash\.slice\(1\)/.test(framed.body) && /type: "ready", hash:/.test(framed.body), "and tells its page its #name, as it opens and as it changes");
  // In a Chrome that keeps its code from sending out what's typed in it: elsewhere, someone else's app is asked about first.
  const CHROME = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
  const alone = await req("GET", `${link.url}?theme=dark`, { headers: { "sec-fetch-dest": "document", "user-agent": CHROME } });
  check(new RegExp(`<iframe src="${link.url.replace(/[.?]/g, "\\$&")}\\?alone=1&amp;theme=dark"`).test(alone.body), "opened alone in a tab, its frame there gets the theme too", alone.body.slice(0, 400));
  const odd = await req("GET", `${link.url}?theme=%22onload%3D`, { headers: { "sec-fetch-dest": "document", "user-agent": CHROME } });
  check(!/theme=/.test(odd.body.split("<iframe")[1] || ""), "a theme that isn't light or dark isn't passed on");
  let hit: Json | null = null;
  for (let i = 0; i < 30 && !hit; i++) {
    hit = ((await req("GET", "/api/q/search?q=harbour%20curve", { cookie })).hits || []).find((h: Json) => String(h.id || h.parent || "").includes(TIDES)) || null;
    if (!hit) await sleep(200);
  }
  check(!!hit, "search finds it by the words its index.html gives search, not only its title", JSON.stringify(hit));

  // ---------- a look ----------
  if (!chromePath()) {
    console.log("SKIP  the look: no Chrome here (AGENTBOOK_CHROME names one)");
  } else {
    const t0 = Date.now();
    const good = await run(artifactCheck, { artifact: TIDES });
    const said = textOf(good);
    check(!good.isError && /Looked at "Tide tables" \(v1\)/.test(said) && /Nothing went wrong in any of the four/.test(said), "a look at the good one: nothing went wrong, wide or on a phone, light or dark", said);
    const pics = imagesOf(good);
    // AGENTBOOK_SHOT_DIR=<folder>: the pictures, kept there for a look.
    const keep = (name: string, r: Out) => {
      if (!process.env.AGENTBOOK_SHOT_DIR) return;
      fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true });
      imagesOf(r).forEach((p, i) => fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR!, `${name}-${i}.jpg`), Buffer.from(p.data!, "base64")));
    };
    check(pics.length === 2 && pics.every((p) => p.mimeType === "image/jpeg" && Buffer.from(p.data!, "base64").subarray(0, 2).equals(Buffer.from([0xff, 0xd8])) && Buffer.from(p.data!, "base64").length > 3000), "with two pictures of its first screen, wide in light and on a phone in dark", `${pics.length} ${Date.now() - t0}ms`);
    const four = await run(artifactCheck, { artifact: TIDES, all: true });
    check(imagesOf(four).length === 4 && /wide \(1280 px\), dark/.test(textOf(four)), "all: true, all four");
    keep("good", four);

    // One that goes wrong every way it can.
    const BAD = `<!doctype html><html><head><title>Broken</title><style>body{margin:0;background:#fff;color:#111}.strip{width:2000px;height:20px;background:#c00}</style><script src="missing.js"></script><link rel="stylesheet" href="https://example.com/look.css"></head>
<body><div class="strip"></div><script>fetch("https://example.com/data.json").catch(() => {}); const x = undefined; x.boom();</script></body></html>`;
    fs.writeFileSync(path.join(project, "bad.html"), BAD);
    const broken = await run(artifactWrite as never, { title: "Broken", path: "bad.html" });
    const bad = await run(artifactCheck, { artifact: idIn(textOf(broken)) });
    const b = textOf(bad);
    keep("bad", bad);
    check(/Script errors/.test(b) && /reading 'boom'\) \(index\.html:2\)/.test(b) && /in all four/.test(b), "a script error, said once for all four views, at its line in the file as written", b);
    check(/Didn't load/.test(b) && /missing\.js \(404\)/.test(b), "a file it doesn't have: named by its path, without the link's token", b);
    check(/refused/.test(b) && /- https:\/\/example\.com\/data\.json \(a fetch\) \(in all four\)/.test(b) && (b.match(/example\.com\/data\.json/g) || []).length === 1, "a fetch elsewhere: refused by its frame, said once, plainly", b);
    check(/- https:\/\/example\.com\/look\.css \(a stylesheet\) \(in all four\)/.test(b), "and a stylesheet on the web it couldn't take in, the same way", b);
    check(/Wider than the screen on a phone: 2000 px in 390/.test(b) && /div\.strip/.test(b) && /Wider than the screen wide: 2000 px in 1280/.test(b), "wider than the screen, wide and on a phone, with what's past its edge", b);
    check(/first screen wide shows next to nothing/.test(b), "an empty first screen", b);
    check(/In dark \(wide\), it stays light \(its background is rgb\(255, 255, 255\)\)/.test(b), "a dark theme that stays light", b);
    check(!/[0-9a-f]{32}/.test(b), "and no link's token in what it says");

    // A deck: each of its slides, in one picture, and what's wrong with which.
    const deck = path.join(project, "deck");
    fs.mkdirSync(path.join(deck, "slides"), { recursive: true });
    const slides = (o: Record<string, string>) => {
      for (const [id, html] of Object.entries(o)) fs.writeFileSync(path.join(deck, "slides", `${id}.html`), `<section id="${id}" style="padding:128px;background:#f6efe4;color:#132a33">${html}</section>`);
      fs.writeFileSync(path.join(deck, "deck.json"), JSON.stringify({ title: "Harbour", order: Object.keys(o) }));
    };
    slides({ one: '<h1>Harbour ferry</h1><p style="font-size:40px">Three routes</p>', two: '<h2>Where they go</h2><p style="font-size:32px">The quay, the island and back</p>' });
    const wrote = await run(artifactWrite as never, { title: "Harbour", path: "deck" });
    const fine = await run(artifactCheck, { artifact: idIn(textOf(wrote)) });
    const f = textOf(fine);
    keep("deck", fine);
    check(/Looked at each slide of "Harbour" \(v1\), 2 of them/.test(f) && /Nothing went wrong: every word is inside its slide/.test(f) && imagesOf(fine).length === 1, "a deck: each of its slides looked at, in one picture", `${textOf(wrote)}\n${f}`);
    slides({ one: '<h1>Harbour ferry</h1><p style="font-size:16px">Too small to read from a chair</p>', two: `<h2>Where they go</h2>${'<p style="font-size:60px">The quay, the island and back</p>'.repeat(14)}`, three: '<h2>The boat</h2><img src="boat.png" alt="" style="width:400px;height:300px">' });
    await run(artifactWrite as never, { artifact: idIn(textOf(wrote)), path: "deck" });
    const off = textOf(await run(artifactCheck, { artifact: idIn(textOf(wrote)) }));
    const line = (id: string) => off.split("\n").find((l) => l.includes(`(slides/${id}.html)`)) || "";
    check(/16 px/.test(line("one")) && /past|below|out/.test(line("two")) && /boat\.png|picture/.test(line("three")), "and words too small, words past a slide's edge and a picture it doesn't have, each by its slide", off);

    // Not one it may see; not an artifact.
    const none = await run(artifactCheck, { artifact: "no-such" });
    check(none.isError && /No artifact "no-such"/.test(textOf(none)), "one that isn't there", textOf(none));
  }
} catch (e) {
  check(false, `no error: ${(e as Error).stack}`);
} finally {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await Promise.race([gone, sleep(8000)]);
  if (!failures || !process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
