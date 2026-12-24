#!/usr/bin/env node
// Design systems (plugin/shared/design-system.ts, server/design-frame.ts): one brought in from claude.ai, one an agent
// makes from a folder and changes, the tokens.css and AGENTS.md agentbook writes for it, what's refused and what's only
// said, how a page follows one, still does with new files and takes its next version, what's served of one, and a look at it.
// Its page in the app is test/design-systems-ui.ts's; its package in and out, test/relics.ts's.
// Run: node test/design-systems.ts   (the look needs Chrome: AGENTBOOK_CHROME=<path> if it isn't where it usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bringTool from "../plugin/cli/tools/artifact.ts";
import checkTool from "../plugin/cli/tools/artifact-check.ts";
import guideTool from "../plugin/cli/tools/artifact-guide.ts";
import writeTool from "../plugin/cli/tools/artifact-write.ts";
import readTool from "../plugin/cli/tools/page-read.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { chromePath } from "../plugin/cli/artifact-look.ts";
import { bringIn } from "../plugin/shared/canvas.ts";
import { designData, designWrite, followsIn } from "../plugin/shared/design-system.ts";
import { png } from "./board-sample.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { zipOf } from "./harness-zip.ts";
import type { Json } from "./harness-types.ts";
import { idIn } from "./harness-ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more.slice(0, 1500) : JSON.stringify(more)?.slice(0, 1500)}` : ""}`);
  if (!cond) failures++;
};
type Texts = Record<string, string>;
const HARBOR = path.join(import.meta.dirname, "relics", "design-system");
const harbor = (): Texts => Object.fromEntries((fs.readdirSync(HARBOR, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(HARBOR, p)).isFile()).map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(HARBOR, p), "utf8")]));
const reads = (files: Texts) => (p: string) => files[p] ?? null;
const written = (files: Texts, was: Texts | null = null, brought = false) => designWrite(Object.keys(files), reads(files), was && { paths: Object.keys(was), read: reads(was) }, brought);

/* ---------- the files, on their own ---------- */
{
  const all = harbor();
  const { "tokens.css": css, "AGENTS.md": agents, "index.html": _, ...own } = all;
  const r = written(own);
  check(!("error" in r) && r.write["tokens.css"] === css && r.write["AGENTS.md"] === agents && !r.drop.length, "the standard's own example gets the tokens.css and AGENTS.md the standard's scripts wrote for it", r);
  // What the guide shows an agent is what works: its tokens, its second theme and its preview, as written there.
  const guide = String(((await guideTool.run({ topic: "design-system" }, {} as never)).content[0] as { text: string }).text);
  const blocks = guide.split("\n\n").filter((x) => x.startsWith("{") || x.startsWith("<!-- @dsCard"));
  const [tokens, resolver, preview] = [blocks.find((x) => x.includes('"radius"'))!, blocks.find((x) => x.includes("resolutionOrder"))!, blocks.find((x) => x.startsWith("<!-- @dsCard"))!];
  const marker = JSON.parse(/design-system\.json: (\{.*\})\. Only title/.exec(guide)![1]);
  const made = { "design-system.json": JSON.stringify({ title: marker.title, components: ["Button"] }), "design.tokens.json": tokens, "design.resolver.json": resolver, "README.md": "# Harbor\n", "components/Button/preview.html": preview };
  const g = written(made);
  const d = "error" in g ? g : designData([...Object.keys(made), ...Object.keys(g.write)], reads({ ...made, ...g.write }));
  check(!("error" in g) && !("error" in d) && !d.wrong.length && d.themes.join() === "light,dark" && d.components[0].height === 76, "the guide's own examples make a design system with nothing wrong", [g, "error" in d ? d : d.wrong]);
  check(!("error" in g) && !g.notes.length, "and nothing an agent has to hear", "error" in g ? g : g.notes);
}
{
  // As Claude's tools save one: under project/, its tokens in claude.ai's own shape, its logo an upload.
  const id = "0a1b2c3d4e5f60718293a4b5c6d7e8f9";
  const gone = "ffffffffffffffffffffffffffffffff";
  const odd = "abababababababababababababababab";
  const enc = (s: string) => new TextEncoder().encode(s);
  const given = {
    "index.html": enc("<title>Claude's viewer</title>"),
    "SKILL.md": enc("x"),
    "artifact-type/viewer.js": enc("x"),
    "project/design-system.json": enc(JSON.stringify({ title: "Kiln", components: ["Tag"], assetGroups: { Logo: { name: "Logo", tile: "l", files: { "kiln.png": { name: "kiln.png", blob: id }, "old.png": { name: "old.png", blob: gone }, "Kiln (1).png": { name: "Kiln (1).png", blob: odd } } } } })),
    "project/README.md": enc("# Kiln\n\n![mark](/_blob/" + id + ")\n"),
    "project/components/Tag/preview.html": enc(`<!-- @dsCard group="Labels" height=40 -->\n<img src="/_blob/${id}">`),
    [`${id}.png`]: png(8, 8, [200, 60, 20]),
    [`project/${odd}.png`]: png(8, 8, [20, 60, 200]),
  };
  const b = bringIn(given);
  if ("error" in b) throw new Error(b.error);
  const text = (p: string) => new TextDecoder().decode(b.files[p]);
  check(b.kind === "design system" && b.title === "Kiln" && !b.files["index.html"] && !b.files["SKILL.md"] && Buffer.from(b.files["assets/Logo/kiln.png"]).equals(Buffer.from(given[`${id}.png`])), "one from claude.ai is brought in without claude.ai's viewer, its logo by its own name", Object.keys(b.files));
  check(text("components/Tag/preview.html").includes('src="../../assets/Logo/kiln.png"') && text("README.md").includes("(assets/Logo/kiln.png)"), "and what named the upload names that file", text("components/Tag/preview.html"));
  check(!!b.files[`_blob/${odd}.png`] && !b.files[`${odd}.png`] && JSON.parse(text("design-system.json")).assetGroups.Logo.files["Kiln (1).png"].blob === odd, "one whose name a file here can't have is kept by its id", Object.keys(b.files));
  check(b.uploads.join() === gone && JSON.parse(text("design-system.json")).assetGroups.Logo.files["old.png"].blob === gone && !JSON.parse(text("design-system.json")).assetGroups.Logo.files["kiln.png"], "an upload that wasn't read is said, and still named", [b.uploads, text("design-system.json")]);
  check(bringIn({ "x/design-system.json": enc('{"title":"A"}'), "x/README.md": enc("# A") }) && (bringIn({ "x/design-system.json": enc('{"title":"A"}'), "x/README.md": enc("# A") }) as Json).kind === "design system" && (bringIn({ "index.html": enc("<title>P</title>"), "ds/a/design-system.json": enc("{}") }) as Json).kind === "page", "a folder of one is one, and a page that carries one is a page");
}

/* ---------- on a server ---------- */

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-design-")));
const PORT = testPort(7600, 25);
const URL_ = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_TEST_PEOPLE: "1" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const req = async (method: string, p: string, body?: unknown, cookie = "", headers: Record<string, string> = {}): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], body: text, type: r.headers.get("content-type") || "", ...data };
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
  // One of its files, as an agent reads it.
  const file = async (id: string, p: string) => (await call("GET", `/pages/${id}?file=${encodeURIComponent(p)}`)).text as string | null;

  /* Made from a folder, and changed. */
  const { "tokens.css": css, "AGENTS.md": agents, "index.html": _, ...own } = harbor();
  const made = await run(writeTool, { path: folder("harbor", own) });
  check(!made.isError && /Made the artifact "[0-9a-f-]{36}"/.test(made.text) && /It's a design system: 9 colors, 5 type styles, 9 other tokens, 2 themes \(light, dark\), 2 components, 2 pictures/.test(made.text) && /as design/.test(made.text), "an agent makes one from a folder, named by itself, and hears what's in it", made.text);
  const HARBOR_ID = idIn(made.text);
  const DS = `ds/${HARBOR_ID}`;
  const p = await page(HARBOR_ID);
  check(p.title === "Harbor" && p.emoji === "🖌️" && (await file(HARBOR_ID, "tokens.css")) === css && (await file(HARBOR_ID, "AGENTS.md")) === agents, "with the tokens.css and AGENTS.md agentbook writes", [p.title, p.emoji]);
  const seen = await run(readTool, { page: HARBOR_ID });
  check(/"type": "design system"/.test(seen.text) && /"design": "9 colors/.test(seen.text) && /--- README\.md ---\n# Harbor/.test(seen.text), "read, it says what it is, and starts with its README.md", seen.text.slice(0, 1500));
  const amber = await run(writeTool, { artifact: HARBOR_ID, edits: [{ file: "design.tokens.json", find: '"components": [1, 0.7216, 0.1098], "hex": "#ffb81c"', replace: '"components": [1, 0.6, 0], "hex": "#ff9900"' }], summary: "Deeper buoy" });
  check(!amber.isError && /Saved v2/.test(amber.text) && /--color-buoy:\s*#ff9900/i.test((await file(HARBOR_ID, "tokens.css"))!), "a value changed in its tokens is changed in tokens.css", [amber.text, await file(HARBOR_ID, "tokens.css")]);
  const direct = await run(writeTool, { artifact: HARBOR_ID, edits: [{ file: "tokens.css", find: "#ff9900", replace: "#112233" }] });
  check(direct.isError && /is written from design\.tokens\.json, so change the value there/.test(direct.text) && (await page(HARBOR_ID)).version === 2, "one changed in tokens.css is refused, with where it goes", direct.text);
  const bad = await run(writeTool, { artifact: HARBOR_ID, edits: [{ file: "design.tokens.json", find: '"$value": "{color.ink}"', replace: '"$value": "{color.inkk}"' }] });
  check(bad.isError && /color\.inkk/.test(bad.text) && /Nothing was saved/.test(bad.text), "a name that isn't there is refused", bad.text);
  const none = await run(writeTool, { path: folder("empty", { "design-system.json": '{"title":"Empty"}' }) });
  check(none.isError && /has a design\.tokens\.json, a README\.md or both/.test(none.text), "and so is one with nothing in it", none.text);

  /* From claude.ai: its tokens become the standard's, and what's wrong in it is said, not refused. */
  const claude = await run(bringTool, { url: "https://claude.ai/artifact/kiln-0a1b2c3d", path: folder("kiln", {
    "project/design-system.json": JSON.stringify({ title: "Kiln", components: ["Tag", "Gone"] }),
    "project/tokens.json": JSON.stringify({ version: 1, color: { themes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }], tokens: [{ name: "clay", value: { light: "#b3532e", dark: "#e08a63" }, usage: "What's fired." }] } }),
    "project/README.md": "# Kiln\n\nClay for what's fired.\n",
    "project/components/Tag/preview.html": '<!-- @dsCard group="Labels" height=40 -->\n<link rel="stylesheet" href="../../tokens.css"><b>Fired</b>',
  }) });
  check(!claude.isError && /Imported it as the design system "[0-9a-f-]{36}"/.test(claude.text) && /names the component Gone/.test(claude.text), "one from claude.ai comes in with what's wrong in it said", claude.text);
  const kiln = await page(idIn(claude.text));
  check(!!kiln.files["design.tokens.json"] && !!kiln.files["design.resolver.json"] && !kiln.files["tokens.json"] && /--clay:\s*#b3532e/.test((await file(kiln.id, "tokens.css"))!) && kiln.from === "https://claude.ai/artifact/kiln-0a1b2c3d", "its tokens in the standard's format, and where it came from", Object.keys(kiln.files || {}));

  const other = await run(writeTool, { title: "Other", path: folder("other", { "design-system.json": '{"title":"Other"}', "README.md": "# Other\n", "tokens.json": '{"brand":{"red":"#f00"}}' }) });
  check(!other.isError && /tokens\.json has no tokens agentbook can read, so nothing is drawn from the file/.test(other.text) && !!(await page(idIn(other.text))).files["tokens.json"], "a tokens.json in another shape is kept, and said", other.text);

  /* A page that follows it. */
  const HTML = (head: string, color: string) => `<!doctype html><html><head><meta charset="utf-8"><title>Today</title>${head}<style>body{margin:0;background:var(--color-deck);color:${color}}</style></head><body><h1 class="type-title">Sailings today, from pier 2</h1></body></html>`;
  const LINK = `<link rel="stylesheet" href="${DS}/tokens.css">`;
  const today = await run(writeTool, { title: "Today", html: HTML("", "#0f2a2e"), design: HARBOR_ID });
  check(!today.isError && today.text.includes(`It follows "Harbor" (v2), whose files are its ${DS}/`) && today.text.includes(`index.html doesn't load ${DS}/tokens.css`) && /A color is written out in the artifact's own files \(#0f2a2e\)/.test(today.text), "an agent draws a page with it, and hears what of the page isn't drawn with it", today.text);
  const TODAY = idIn(today.text);
  const t1 = await page(TODAY);
  const copy = Object.keys(t1.files).filter((f) => f.startsWith(`${DS}/`));
  check(copy.includes(`${DS}/tokens.css`) && copy.includes(`${DS}/components/Button/preview.html`) && copy.includes(`${DS}/assets/Logo/mark.svg`) && !copy.includes(`${DS}/index.html`) && t1.files[`${DS}/tokens.css`].sha === (await page(HARBOR_ID)).files["tokens.css"].sha, "the page has a copy of it", copy);
  const relic = followsIn(await file(TODAY, "relic.json"));
  check(relic?.files === `${DS}` && relic.title === "Harbor" && Number(relic.version) === 2 && relic.url.includes(HARBOR_ID) && (await file(TODAY, "AGENTS.md"))!.includes(`${DS}/`), "named by its relic.json, and by an AGENTS.md at its top", relic);
  const fixed = await run(writeTool, { artifact: TODAY, html: HTML(LINK, "var(--color-ink)") });
  check(!fixed.isError && /Saved v2/.test(fixed.text) && !/doesn't load|written out/.test(fixed.text) && Object.keys((await page(TODAY)).files).some((f) => f.startsWith(`${DS}/`)), "written again whole, it still follows, and there's nothing to say", fixed.text);
  const inside = await run(writeTool, { artifact: TODAY, edits: [{ file: `${DS}/README.md`, find: "# Harbor", replace: "# Mine" }] });
  check(inside.isError && /is a copy of the design system "Harbor"/.test(inside.text), "the copy isn't changed by hand", inside.text);
  const sheet = await run(writeTool, { title: "Rows", path: (fs.writeFileSync(path.join(project, "rows.csv"), "a,b\n1,2\n"), "rows.csv"), design: HARBOR_ID });
  check(sheet.isError && /a sheet doesn't follow a design system/.test(sheet.text), "a Sheet doesn't follow one", sheet.text);
  check((await run(writeTool, { artifact: TODAY, design: TODAY })).text.includes("is a page, not a design system") && (await run(writeTool, { artifact: TODAY, design: "nowhere" })).isError, "nor does anything follow what isn't one");

  /* New files for a page that follows it, uploaded by hand. */
  {
    const upload = (id: string, files: Texts) => req("POST", `/api/pages/${id}/files`, { files: Object.fromEntries(Object.entries(files).map(([p, x]) => [p, Buffer.from(x).toString("base64")])) }, me);
    const ownOf = async (id: string) => Object.keys((await page(id)).files).filter((f) => !f.startsWith("ds/")).sort();
    const copyOf = async (id: string) => JSON.stringify(Object.entries((await page(id)).files).filter(([f]) => f.startsWith("ds/")));
    const follower = async (title: string, files: Texts = {}) => idIn((await run(writeTool, { title, path: folder("follower", { "index.html": HTML(LINK, "var(--color-ink)"), ...files }), design: HARBOR_ID })).text);
    const LATER = HTML(LINK, "var(--color-ink)").replace("pier 2", "pier 3");
    const UP = await follower("Timetable");
    const [upCopy, upRelic] = [await copyOf(UP), await file(UP, "relic.json")];
    const up = await upload(UP, { "index.html": LATER });
    check(up.status === 200 && (await file(UP, "index.html")) === LATER && (await copyOf(UP)) === upCopy && followsIn((await file(UP, "relic.json")) || null)?.title === "Harbor" && (await file(UP, "relic.json")) === upRelic && !!(await file(UP, "AGENTS.md"))?.includes(`${DS}/`), "new files uploaded to a page that follows one, and it still does", [up.error, await ownOf(UP)]);
    await upload(UP, { "index.html": LATER, "relic.json": '{"title":"Night boats"}', "AGENTS.md": "# Ours\n" });
    const named = await file(UP, "relic.json");
    check((await copyOf(UP)) === upCopy && followsIn(named)?.title === "Harbor" && JSON.parse(named!).title === "Night boats" && (await file(UP, "AGENTS.md")) === "# Ours\n", "with what theirs says kept, and an AGENTS.md of their own", [named, await file(UP, "AGENTS.md")]);
    const PACK = await follower("Packed");
    fs.writeFileSync(path.join(project, "packed.zip"), zipOf({ "index.html": LATER, "AGENTS.md": "# Ours\n" }));
    const packed = await run(writeTool, { artifact: PACK, path: "packed.zip" });
    check(!packed.isError && (await file(PACK, "AGENTS.md")) === "# Ours\n" && followsIn(await file(PACK, "relic.json"))?.title === "Harbor", "and so with an agent's .zip", packed.text);
    // Only some of the copy, and nothing that names it: what a page needs to open by itself on somebody's disk.
    const PART = await follower("Part");
    const red = (await file(PART, `${DS}/tokens.css`))!.replace("--color-deck: #e8efe9", "--color-deck: #ff0000");
    await upload(PART, { "index.html": LATER, [`${DS}/tokens.css`]: red });
    check((await file(PART, `${DS}/tokens.css`)) === red && red.includes("#ff0000") && !!(await page(PART)).files[`${DS}/README.md`] && followsIn(await file(PART, "relic.json"))?.title === "Harbor", "ones with only some of the copy get the rest", Object.keys((await page(PART)).files));
    await upload(PART, { "index.html": LATER, [`${DS}/tokens.css`]: red, "relic.json": '{"title":"Part"}' });
    check((await copyOf(PART)).match(/ds\//g)?.length === 1 && !followsIn(await file(PART, "relic.json")), "and with a relic.json that doesn't name the copy they follow none", await file(PART, "relic.json"));
    // Files that have a copy already, as the page's own download does: they're kept as they came.
    const textsOf = async (id: string) => Object.fromEntries((await Promise.all(Object.keys((await page(id)).files).map(async (f) => [f, await file(id, f)] as const))).filter((x): x is [string, string] => x[1] != null));
    const { [`${DS}/README.md`]: _, ...theirs } = await textsOf(UP);
    await upload(UP, theirs);
    check((await page(UP)).files[`${DS}/tokens.css`] && !(await page(UP)).files[`${DS}/README.md`] && followsIn(await file(UP, "relic.json"))?.title === "Harbor", "ones with a copy of their own are kept as they came", Object.keys((await page(UP)).files));
    const OTHER = idIn(other.text);
    await upload(UP, await textsOf(idIn((await run(writeTool, { title: "In another", html: LATER, design: OTHER })).text)));
    check(followsIn(await file(UP, "relic.json"))?.title === "Other" && Object.keys((await page(UP)).files).every((f) => !f.startsWith("ds/") || f.startsWith(`ds/${OTHER}/`)), "and ones that follow another design system follow that one", Object.keys((await page(UP)).files));
    // What was wrong before is still said, and what follows none still doesn't.
    const RULED = await follower("Ideas", { "relic.json": '{"capabilities":{"db":{"rules":[{"path":"ideas","read":"view"}]}}}' });
    const [was, wasCopy] = [(await page(RULED)).version, await copyOf(RULED)];
    const bad = await upload(RULED, { "index.html": LATER, "relic.json": "{ oops" });
    const badToo = await run(writeTool, { artifact: RULED, path: folder("bad", { "index.html": LATER, "relic.json": "{ oops" }) });
    check(bad.status === 400 && /relic\.json isn't a JSON object/.test(bad.error) && badToo.isError && /relic\.json isn't a JSON object/.test(badToo.text) && (await page(RULED)).version === was, "a relic.json that can't be read is refused, uploaded or an agent's, not written over", [bad.error || bad.status, badToo.text]);
    const ruled = await upload(RULED, { "index.html": LATER, "agentbook.json": '{"capabilities":{"db":{"rules":[{"path":"ideas","read":"owner","write":"owner"}]}}}' });
    const rules = (await call("POST", "/artifacts/data", { artifact: RULED })).rules;
    check(ruled.status === 200 && rules.length === 1 && rules[0].read === "owner" && (await copyOf(RULED)) === wasCopy, "rules that come in an agentbook.json are the ones that count", [ruled.error, rules]);
    const CSV = { "sheet.json": JSON.stringify({ tabs: [{ id: "s1", name: "Boats", columns: [{ id: "a" }] }] }), "rows.json": "{}" };
    const [asSheet, asSheetToo] = [await follower("Boats"), await follower("More boats")];
    const sheetUp = await upload(asSheet, CSV);
    const sheetToo = await run(writeTool, { artifact: asSheetToo, path: "rows.csv" });
    check(sheetUp.status === 200 && !sheetToo.isError && [await ownOf(asSheet), await ownOf(asSheetToo)].every((f) => f.join() === "index.html,sheet.json") && [await copyOf(asSheet), await copyOf(asSheetToo)].every((c) => c === "[]"), "a page that becomes a Sheet follows none any more, and has no copy", [sheetUp.error, sheetToo.text, await ownOf(asSheet), await ownOf(asSheetToo)]);
    // And when the copy can't come along, that's said, and nothing is saved.
    const many = await upload(RULED, { "index.html": LATER, ...Object.fromEntries(Array.from({ length: 505 }, (_, i) => [`notes/${i}.txt`, String(i)])) });
    check(many.status === 400 && /^"Harbor" doesn't fit beside these files: an artifact holds up to 512 files/.test(many.error), "one with too many files for the copy says which design system doesn't fit", many.error || many.status);
    // A page's file, not on this machine while its new files are uploaded.
    const uploadWithout = async (id: string, gone: string) => {
      const blob = path.join(HOME, "server", "blobs", (await page(id)).files[gone].sha);
      const bytes = fs.readFileSync(blob);
      fs.rmSync(blob);
      const r = await upload(id, { "index.html": LATER });
      fs.writeFileSync(blob, bytes);
      return r;
    };
    const GONE = [await follower("Lost"), await follower("Lost too")];
    const without = [await uploadWithout(GONE[0], "relic.json"), await uploadWithout(GONE[1], `${DS}/tokens.css`)];
    check(without.every((r) => r.status === 400 && /^Couldn't read the design system's files: a file is missing/.test(r.error)) && (await page(GONE[0])).version === 1 && (await page(GONE[1])).version === 1, "and one whose copy isn't on this machine says so", without.map((r) => r.error || r.status));
    const PLAIN = idIn((await run(writeTool, { title: "Plain", path: folder("plain", { "index.html": LATER, "relic.json": '{"title":"Plain"}' }) })).text);
    const plain = await uploadWithout(PLAIN, "relic.json");
    check(plain.status === 200 && (await ownOf(PLAIN)).join() === "index.html" && (await copyOf(PLAIN)) === "[]", "while one that follows none is saved as ever", plain.error || (await ownOf(PLAIN)));
  }

  /* Its next version: said, and taken when somebody says so. */
  await run(writeTool, { artifact: HARBOR_ID, edits: [{ file: "design.tokens.json", find: '"components": [0.9098, 0.9373, 0.9137], "hex": "#e8efe9"', replace: '"components": [1, 1, 1], "hex": "#ffffff"' }] });
  const deck = async () => /--color-deck:\s*([^;]+);/.exec((await file(TODAY, `${DS}/tokens.css`))!)?.[1];
  const waits = await run(readTool, { page: TODAY });
  check(/"newer": 3/.test(waits.text) && (await deck()) === "#e8efe9", "a newer version of it is said, and changes nothing on the page by itself", [await deck(), waits.text.slice(0, 1500)]);
  const took = await run(writeTool, { artifact: TODAY, design: HARBOR_ID });
  check(!took.isError && /Saved v3/.test(took.text) && (await deck()) === "#ffffff" && !/"newer"/.test((await run(readTool, { page: TODAY })).text), "taken, the page is drawn with that", took.text);
  const left = await run(writeTool, { artifact: TODAY, design: "none" });
  const after = Object.keys((await page(TODAY)).files);
  check(!left.isError && !after.some((f) => f.startsWith("ds/")) && !after.includes("AGENTS.md") && !followsIn((await file(TODAY, "relic.json")) || null), "and with none, the copy goes", after);

  /* What's served of it. */
  const link = (await req("GET", `/api/pages/${HARBOR_ID}/artifact`, undefined, me)).url as string;
  const at = new URL(link, URL_).pathname.replace(/[^/]*$/, "");
  const frame = (await req("GET", `${at}index.html`, undefined, me, { "sec-fetch-dest": "iframe" })).body as string;
  check(/_design\/design\.js/.test(frame) && /_design\/design\.css/.test(frame) && /"title":"Harbor"/.test(frame.replace(/\\u0022/g, '"')), "its page is agentbook's viewer, with what's in it", frame.slice(0, 600));
  const ownPage = await run(writeTool, { title: "Own page", path: folder("ownpage", harbor()) });
  const link2 = (await req("GET", `/api/pages/${idIn(ownPage.text)}/artifact`, undefined, me)).url as string;
  const theirs = (await req("GET", new URL(link2, URL_).pathname, undefined, me, { "sec-fetch-dest": "iframe" })).body as string;
  check(/What a 1\.0 reader opens/.test(theirs) && !/_design\/design\.js/.test(theirs), "one with a page of its own is served that page", theirs.slice(0, 600));
  const js = await req("GET", `${at}_design/design.js`, undefined, me);
  check(js.status === 200 && /javascript/.test(js.type) && (await req("GET", `${at}_design/other.js`, undefined, me)).status === 404, "whose script is served beside its files");
  const preview = (await req("GET", `${at}components/Button/preview.html`, undefined, me, { "sec-fetch-dest": "iframe" })).body as string;
  check(/Buy ticket/.test(preview) && /dataset\.theme/.test(preview), "a component's preview hears which theme the page is in", preview.slice(0, 400));

  /* A comment on one of its components. */
  const said = await req("POST", `/api/pages/${HARBOR_ID}/comments`, { text: "Rounder?", place: "Button" }, me);
  check(said.status === 200 && (await page(HARBOR_ID)).comments?.[0]?.quote === "Button" && (await req("POST", `/api/pages/${HARBOR_ID}/comments`, { text: "x", place: "Nope" }, me)).status === 404, "a comment can be on one of its components", said.body);

  /* A look. */
  if (!chromePath()) console.log("SKIP  the look: no Chrome here (AGENTBOOK_CHROME names one)");
  else {
    const good = await run(checkTool, { artifact: HARBOR_ID });
    check(!good.isError && /with its 2 component previews, light and dark/.test(good.text) && /Nothing went wrong/.test(good.text) && good.pictures.length >= 2, "a look opens each component, light and dark, and gives pictures of its page", good.text);
    if (process.env.AGENTBOOK_SHOT_DIR) fs.mkdirSync(process.env.AGENTBOOK_SHOT_DIR, { recursive: true });
    if (process.env.AGENTBOOK_SHOT_DIR) good.pictures.forEach((x, i) => fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR!, `design-look-${i}.jpg`), Buffer.from(x, "base64")));
    const theirOwn = await run(checkTool, { artifact: idIn(ownPage.text), all: true });
    check(!theirOwn.isError && !/component previews/.test(theirOwn.text) && theirOwn.pictures.length > 2, "one with a page of its own is looked at as any page is, on a phone too", theirOwn.text);
    const broken = await run(writeTool, { title: "Broken", path: folder("broken", { ...own,
      "components/Blank/preview.html": '<!-- @dsCard group="Actions" height=60 -->\n<!doctype html><title>Blank</title><script src="gone.js"></script>',
      "components/Tall/preview.html": '<!-- @dsCard group="Actions" height=40 -->\n<!doctype html><title>Tall</title><p style="height:200px;margin:0">Tall</p>',
      "components/Wide/preview.html": '<!-- @dsCard group="Actions" width=300 -->\n<!doctype html><title>Wide</title><p style="width:700px;margin:0">Wide</p>' }) });
    const off = await run(checkTool, { artifact: idIn(broken.text) });
    check(/Blank draws nothing/.test(off.text) && /Tall is 216 px tall, and its first line says height=40/.test(off.text) && /Wide needs 708 px across, and its first line says width=300/.test(off.text) && /gone\.js \(404\)/.test(off.text) && !/- (Button|Sailing) /.test(off.text), "and says which draw nothing, are cut off or name what isn't there", off.text);
  }
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
} finally {
  server.kill();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
