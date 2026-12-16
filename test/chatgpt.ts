#!/usr/bin/env node
// Import from ChatGPT, from the page's request to what's kept (server/api/chatgpt.ts, plugin/cli/chatgpt.ts): a server and
// its machine, with a stand-in for Codex that has a ChatGPT in it (fake-codex-cli.ts). The list; a page with what's in it
// and inside it, as docs; a site as an app, or why not; who may ask; and that nothing but reads was ever asked of ChatGPT.
// And a build's addresses made relative (plugin/shared/artifact-roots.ts). Run: node test/chatgpt.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unrooted } from "../plugin/shared/artifact-roots.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more, null, 1)}` : ""}`);
  if (!cond) failures++;
};

/* ---------- addresses from a site's root ---------- */

const has = (p: string) => ["index.html", "about.html", "docs/index.html", "assets/app.js", "assets/chunk.js", "assets/a b.css", "assets/bg.png"].includes(p);
const html = (s: string, at = "index.html") => unrooted(s, at, "text/html; charset=utf-8", has);
const js = (s: string, at = "assets/app.js") => unrooted(s, at, "text/javascript; charset=utf-8", has);
check(html('<script type="module" src="/assets/app.js?v=1"></script><a href="/">Home</a><a href="/about">About</a><a href="/docs/">Docs</a><a href="/api/x">x</a><a href="//cdn.example/x.js">c</a>') === '<script type="module" src="./assets/app.js?v=1"></script><a href="./index.html">Home</a><a href="./about.html">About</a><a href="./docs/index.html">Docs</a><a href="/api/x">x</a><a href="//cdn.example/x.js">c</a>', "a page's files and other pages are named from where it is, and nothing else is touched");
check(html('<img src="/assets/bg.png" srcset="/assets/bg.png 1x, /assets/no.png 2x"><style>a{background:url(/assets/bg.png)}</style>', "docs/index.html") === '<img src="../assets/bg.png" srcset="../assets/bg.png 1x, /assets/no.png 2x"><style>a{background:url(../assets/bg.png)}</style>', "from a page in a folder too, its styles and sets of pictures included");
check(js('import("/assets/chunk.js");import a from"/assets/chunk.js";const u="/assets/bg.png",r="/settings",s=`/assets/bg.png`;') === 'import("./chunk.js");import a from"./chunk.js";const u="./assets/bg.png",r="/settings",s=`./assets/bg.png`;', "code's imports are from its own file, its other addresses from the page", js('import("/assets/chunk.js");import a from"/assets/chunk.js";const u="/assets/bg.png",r="/settings",s=`/assets/bg.png`;'));
check(html('<script>push("[\\"link\\",{\\"href\\":\\"/assets/bg.png\\",\\"to\\":\\"/settings\\"}]")</script>') === '<script>push("[\\"link\\",{\\"href\\":\\"./assets/bg.png\\",\\"to\\":\\"/settings\\"}]")</script>', "and so are those in the data a server wrote into its page");
check(js('const b="modulepreload",c=function(e){return"/"+e}') === 'const b="modulepreload",c=function(e){return"./"+e}' && js('const c=function(e){return"/"+e}') === null, "what Vite makes loads its parts from where they are");
check(unrooted("@import '/assets/a%20b.css';b{background:url(\"/assets/bg.png\")}", "assets/app.css", "text/css; charset=utf-8", has) === "@import './a b.css';b{background:url(\"./bg.png\")}" && html("<p>1/2 and /assets/bg.png</p>") === null, "in a stylesheet too, and words aren't addresses");

/* ---------- a ChatGPT, and an agentbook beside it ---------- */

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-chatgpt-"));
const WORLD = path.join(HOME, "chatgpt.json");
const LOG = path.join(HOME, "codex-calls.jsonl");
const dir = (p: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(HOME, p, f)), { recursive: true });
    fs.writeFileSync(path.join(HOME, p, f), text);
  }
  return path.join(HOME, p);
};
const id = (n: number) => `page_${String(n).padStart(32, "0")}`;
const link = (n: number) => `https://chatgpt.com/space/${id(n)}`;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const md = (markdown: string, metadata: object = {}, kind = "markdown") => ({ id: `b${markdown.length}-${markdown.slice(0, 12)}`, kind, markdown, metadata });
const sites = dir("work/sites", {
  "flat/.openai/hosting.json": JSON.stringify({ project_id: "site_flat", static: { directory: "dist" } }),
  "flat/dist/index.html": '<!doctype html><title>x</title><link rel="stylesheet" href="/assets/s.css"><script type="module" src="/assets/app.js"></script><h1>Flat</h1>',
  "flat/dist/assets/app.js": "document.body.dataset.ran = 1;",
  "flat/dist/assets/s.css": "h1{color:red}",
  "flat/dist/.env": "SECRET=1",
  "flat/package.json": "{}",
  "server/.openai/hosting.json": JSON.stringify({ project_id: "site_server" }),
  "escape/.openai/hosting.json": JSON.stringify({ project_id: "site_escape", static: { directory: "../.." } }),
});
// The web, for a figure that loads a library from it.
const web = http.createServer((q, s) => {
  const say = (type: string, body: string) => void s.writeHead(200, { "content-type": type }).end(body);
  if (q.url === "/lib.js") say("text/javascript", "window.lib = () => '</script>';");
  else if (q.url === "/look.css") say("text/css", "@import 'more.css';.a{background:url(dot.png)}");
  else if (q.url === "/more.css") say("text/css", ".b{color:red}");
  else if (q.url === "/dot.png") s.writeHead(200, { "content-type": "image/png" }).end(Buffer.from(PNG, "base64"));
  else s.writeHead(404).end();
});
await new Promise<void>((ok) => web.listen(0, "127.0.0.1", ok));
const WEB = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
const world: Json = {
  page_size: 2,
  flaky: true,
  spaces: [{ id: "space_1", name: "Team", root_page_id: id(50) }],
  pages: [
    {
      id: id(1),
      title: "Launch plan",
      symbol: { kind: "emoji", value: "🚀" },
      updated: "2026-12-10T10:00:00Z",
      blocks: [
        md("## When"),
        md("> [!CALLOUT] ⚠️\n>\n> **Not decided**"),
        md("We open on *Tuesday*, as [the prices](https://chatgpt.com/space/" + id(2) + ") say."),
        md("![Savings](visualize:file_fig)", { visualization_state: { file_id: "file_fig", state: { years: 12 } } }),
        md("![Harbour](library-file:fde1_pic)"),
        md('![](file:library-file:fde1_csv "list.csv")'),
        md('![](video:library-file:fde1_vid "Demo.mp4")'),
        md("Keep the dates first.", {}, "agent_instructions"),
      ],
      refs: {
        "visualize:file_fig": { type: "text/html", text: "<div id=\"a\">0</div><script>document.getElementById('a').textContent = window.openai.widgetState?.years || 0</script>", parts: true },
        "library-file:fde1_pic": { type: "image/png", image: PNG },
        "library-file:fde1_csv": { type: "text/csv", text: "a,b\n1,2\n" },
      },
      threads: [{ id: "t", state: "open", createdAt: "2026-12-09T10:00:00Z", target: { kind: "selection" }, selectionContext: { status: "attached", text: "*Tuesday*" }, messages: [{ id: "m1", author: { displayName: "Maya" }, body: "Sure?", createdAt: "2026-12-09T10:00:00Z" }, { id: "m2", authorType: "agent", author: { displayName: "ChatGPT" }, body: "Yes", createdAt: "2026-12-09T10:01:00Z" }] }],
    },
    { id: id(2), parent: id(1), title: "Prices", blocks: [md("Ten.")], quiet: true },
    { id: id(3), parent: id(1), title: "Dates", big: true, blocks: [md("June.")] },
    { id: id(4), parent: id(3), title: "Holidays", blocks: [md("None.")] },
    { id: id(5), parent: id(1), title: "Deck inside", type: "granola_presentation" },
    { id: id(6), title: "Q3 deck", type: "granola_presentation" },
    { id: id(7), title: "Notes", updated: "2026-11-01T10:00:00Z", blocks: [] },
    { id: id(8), title: "Team page", space: "space_1", updated: "2026-12-11T10:00:00Z", blocks: [md("![Chart](visualize:file_web)")], refs: { "visualize:file_web": { type: "text/html", text: `<link rel="stylesheet" href="${WEB}/look.css"><script src="${WEB}/lib.js"></script><div class="a"></div><script type="module">import x from "https://esm.sh/d3@7";</script>` } } },
    { id: id(9), title: "Shared with you", shared: true, blocks: [md("Only by its link.")] },
  ],
  sites: [
    { id: "site_flat", title: "Flat site", description: "Only files", slug: "flat", status: "active", current_live_url: "https://flat.maya.chatgpt.site", updated_at: "2026-12-05T10:00:00Z", latest_edit_context: { codex_thread_id: "th-1" } },
    { id: "site_server", title: "With a server", slug: "srv", status: "active", current_live_url: "https://srv.maya.chatgpt.site", updated_at: "2026-12-04T10:00:00Z", latest_edit_context: null },
    { id: "site_escape", title: "Odd", slug: "odd", status: "active", current_live_url: null, updated_at: "2026-12-03T10:00:00Z" },
    { id: "site_gone", title: "Elsewhere", slug: "gone", status: "active", current_live_url: "https://gone.maya.chatgpt.site", updated_at: "2026-12-02T10:00:00Z" },
  ],
  threads: { "th-1": path.dirname(sites) },
};
const put = (more: object = {}) => fs.writeFileSync(WORLD, JSON.stringify({ ...world, ...more }));
put();
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5300, 10);
const URL_ = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), AGENTBOOK_CODEX_HOME: path.join(HOME, "codex"), AGENTBOOK_CODEX_SOCK: path.join(HOME, "codex.sock"), FAKE_CHATGPT: WORLD, AGENTBOOK_PICTURE_HOSTS: new URL(WEB).host, FAKE_CODEX_CLI_LOG: LOG, AGENTBOOK_CHATGPT_IDLE_MS: "1500", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER"]) delete env[k];
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
}
const calls = (): Json[] => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const server = spawnAgentbook({ env, stdio: process.env.VERBOSE ? "inherit" : "ignore" });
try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const person = async (username: string) => {
    const { cookie } = await req("POST", "/api/auth/test-person", { body: { username, display_name: username } });
    return { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: object = {}) => req("POST", p, { cookie, body }) };
  };
  const olga = await person("olga");
  const ben = await person("ben");
  const state = () => stateOf(olga.get) as Promise<Json>;
  for (let i = 0; i < 100 && !(await state()).machines?.length; i++) await new Promise((r) => setTimeout(r, 100));
  const machine = (await state()).machines[0].name;

  /* ---------- the list ---------- */

  const l = await olga.post("/api/chatgpt", { machine });
  const titles = (l.items || []).map((i: Json) => i.title);
  check(titles.join() === "Team page,Launch plan,Flat site,With a server,Odd,Elsewhere,Q3 deck,Notes", "the pages, slides and sites there are, newest first, though ChatGPT gives two at a time and its first answer failed", [titles, l.why]);
  const item = (t: string) => l.items.find((i: Json) => i.title === t) || {};
  check(item("Launch plan").emoji === "🚀" && item("Team page").space === "Team" && item("Q3 deck").kind === "slides" && !l.others, "with each one's icon and its Space, and slides among them", l);
  check(item("Flat site").ready && item("Flat site").folder === path.join(sites, "flat") && item("With a server").folder === path.join(sites, "server") && !item("With a server").ready && !item("Odd").ready && !item("Elsewhere").folder, "a site says where its code is, and whether it's only files", l.items.filter((i: Json) => i.kind === "site"));
  check((await ben.post("/api/chatgpt", { machine })).status === 403 && (await ben.post("/api/chatgpt/import", { machine, page: id(1) })).status === 403 && (await req("POST", "/api/chatgpt", { body: { machine } })).status >= 400, "nobody but the machine's owner may ask");

  /* ---------- a page ---------- */

  const r = await olga.post("/api/chatgpt/import", { machine, page: id(1) });
  const doc = await olga.get(`/api/notes/${String(r.href).split("/").pop()}`);
  check(r.status === 200 && r.docs === 4 && doc.title === "Launch plan" && doc.emoji === "🚀" && doc.from === link(1) && doc.visibility === "private" && doc.mine && doc.guide === "Keep the dates first.", "a page is a doc of theirs, private, with its icon, where it's from and what it told its agent", [r, doc.title, doc.emoji, doc.from, doc.guide]);
  const notes = (await state()).notes || [];
  const by = (t: string) => notes.find((n: Json) => n.title === t) || {};
  check(by("Prices").parent === doc.id && by("Dates").parent === doc.id && by("Holidays").parent === by("Dates").id, "the pages inside it are docs inside it, as deep as they were", notes.map((n: Json) => [n.id, n.parent]));
  check(doc.text === `## When\n\n> ⚠️ **Not decided**\n\nWe open on *Tuesday*, as [Prices](#/notes/${by("Prices").id}) say.\n\n![Savings](files/savings.html)\n\n![Harbour](files/harbour.png)\n\n[list.csv](files/list.csv)\n\n[Demo.mp4](${link(1)}) (a video on ChatGPT)\n\n[Dates](#/notes/${by("Dates").id})\n`, "its words, its figure, its picture and its file are there, and its links go to the docs here", doc.text);
  const fig = await olga.get(`/api/notes/${doc.id}/files/savings.html`);
  check(/getElementById\('a'\)/.test(fig.raw) && doc.states?.["savings.html"]?.v?.years === 12, "a figure comes whole, though it was read in two parts, with what was set in it", [fig.status, doc.states]);
  const c = doc.comments?.[0];
  check(doc.comments.length === 1 && c.quote === "Tuesday" && c.msgs.map((m: Json) => `${m.name}: ${m.text}`).join(" | ") === "Maya: Sure? | ChatGPT: Yes" && c.msgs[0].at === "2026-12-09T10:00:00.000Z", "and what was said on it, by whom and when", doc.comments);
  check(r.notes.some((n: string) => /Demo\.mp4.*left in ChatGPT/.test(n)) && r.notes.some((n: string) => /Deck inside.*slides/.test(n)) && r.notes.some((n: string) => /comments/.test(n)) && r.notes.length === 3, "it says what didn't come", r.notes);

  const libs = await olga.post("/api/chatgpt/import", { machine, page: id(8) });
  const drawn = await olga.get(`/api/notes/${String(libs.href).split("/").pop()}/files/chart.html`);
  check(/window\.lib = \(\) => '<\\\/script>';<\/script>/.test(drawn.raw) && /<style>\.b\{color:red\}\.a\{background:url\("data:image\/png;base64,/.test(drawn.raw) && !drawn.raw.includes(WEB), "a figure's library and styles from the web are in the figure, whose frame loads nothing", drawn.raw.slice(-900));
  check(libs.notes.length === 1 && /chart\.html loads esm\.sh from the web/.test(libs.notes[0]), "and what its code would load as it runs is said", libs.notes);

  const s = await olga.post("/api/chatgpt/import", { machine, page: `${link(9)}?ref=1` });
  check(s.status === 200 && s.docs === 1 && !s.notes.length, "one that's shared comes by its link", s);
  const none = await olga.post("/api/chatgpt/import", { machine, page: link(77) });
  const deck = await olga.post("/api/chatgpt/import", { machine, page: id(6) });
  const odd = await olga.post("/api/chatgpt/import", { machine, page: "https://example.com/page_1" });
  check(none.status === 502 && /Page not found/.test(none.error) && deck.status === 502 && /slide deck\. Download the deck as PowerPoint/.test(deck.error) && /isn't the link/.test(odd.error), "one that isn't there, a deck, or another link says why", [none.error, deck.error, odd.error]);
  const before = ((await state()).notes || []).length;
  const [x, y] = await Promise.all([olga.post("/api/chatgpt/import", { machine, page: id(7) }), olga.post("/api/chatgpt/import", { machine, page: id(7) })]);
  check(x.href && x.href === y.href && ((await state()).notes || []).length === before + 1, "two clicks on one bring it once");

  /* ---------- a site ---------- */

  const w = await olga.post("/api/chatgpt/import", { machine, site: "site_flat" });
  const app = await olga.get(`/api/pages/${String(w.href).split("/").pop()}`);
  check(w.status === 200 && app.kind === "artifact" && app.title === "Flat site" && app.about === "Only files" && app.from === "https://flat.maya.chatgpt.site" && Object.keys(app.files || {}).sort().join() === "assets/app.js,assets/s.css,index.html" && /\.env/.test(w.notes.join()), "a site that's only files is an app, without the files that look like secrets", [w, app.files]);
  const shown = await olga.get(`/api/pages/${app.id}/artifact`);
  const index = shown.url ? await (await fetch(new URL(shown.url, URL_))).text() : "";
  check(/href="\.\/assets\/s\.css"/.test(index) && /src="\.\/assets\/app\.js"/.test(index), "whose page finds its files where they are", [shown, index.slice(-400)]);
  const why = await Promise.all(["site_server", "site_gone", "site_none", "site_escape"].map((site) => olga.post("/api/chatgpt/import", { machine, site })));
  check(why.every((z) => z.status === 502) && /built first/.test(why[0].error) && /isn't on/.test(why[1].error) && /any more/.test(why[2].error) && /built first/.test(why[3].error), "one with a server, or whose code isn't here, says so", why.map((z) => z.error));

  /* ---------- an agent ---------- */

  const project = path.join(HOME, "dev", "app");
  fs.mkdirSync(project, { recursive: true });
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  dir("dev/gone", { ".openai/hosting.json": JSON.stringify({ project_id: "site_gone" }) });
  const now = await olga.post("/api/chatgpt", { machine });
  check(now.items.find((i: Json) => i.title === "Elsewhere")?.folder === path.join(path.dirname(project), "gone"), "a site whose code is beside a folder a thread works in is found there", now.items);
  const made = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Built", from: "https://srv.maya.chatgpt.site", files: { "index.html": Buffer.from('<script src="/a.js"></script>').toString("base64"), "a.js": Buffer.from("1").toString("base64") } } });
  const built = await olga.get(`/api/pages/${made.id}`);
  check(built.from === "https://srv.maya.chatgpt.site", "what an agent builds of one says where it's from too", [made, built.from]);

  /* ---------- what was asked of ChatGPT ---------- */

  const asked = calls();
  const tools = new Set(asked.filter((z) => z.tool).map((z) => z.tool));
  check([...tools].every((z) => /\.(list|read)_/.test(z)) && asked.filter((z) => z.tool).every((z) => z.server === "codex_apps"), "nothing but reads was asked of ChatGPT", [...tools]);
  check(asked.filter((z) => z.thread).every((z) => z.thread.ephemeral === true && z.thread.sandbox === "read-only" && z.thread.approvalPolicy === "never") && asked.some((z) => z.thread), "in a thread that's kept nowhere and may change nothing");

  // It goes when it isn't used, and reads the world again when it's asked.
  await new Promise((ok) => setTimeout(ok, 2200));
  put({ writes: ["chatgpt_space.list_pages"], flaky: false });
  const off = await olga.post("/api/chatgpt", { machine });
  check(!off.items.some((z: Json) => z.kind === "page") && off.items.some((z: Json) => z.kind === "site") && calls().filter((z) => z.tool === "chatgpt_space.list_pages").length === asked.filter((z) => z.tool === "chatgpt_space.list_pages").length, "a tool Codex no longer says only reads isn't called", off);
  await new Promise((ok) => setTimeout(ok, 2200));
  put({ account: { type: "apiKey" } });
  const key = await olga.post("/api/chatgpt", { machine });
  check(key.status === 200 && !key.items.length && /isn't signed in with ChatGPT/.test(key.why), "Codex signed in another way says what to do", key);
} finally {
  web.close();
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
  else console.log(HOME);
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
