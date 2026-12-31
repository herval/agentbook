#!/usr/bin/env node
// Open Relics packages (plugin/shared/relic.ts, doc-package.ts and grid-package.ts, server/api/packages.ts): every type the
// standard has, brought in from its own examples (test/relics/) with what agentbook doesn't know beside it, then taken home
// again with nothing lost; the rows and comments one comes with; who gets what in one; and an agent bringing one in.
// The abilities a page's script has (relic.use) are test/app-data.ts's, in a browser.
// Run: node test/relics.ts   (RELICS_OUT=<folder> keeps what was taken home, to check with the standard's own validator)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import writeTool from "../plugin/cli/tools/artifact-write.ts";
import bringTool from "../plugin/cli/tools/artifact.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { bringIn } from "../plugin/shared/canvas.ts";
import { dashFrom, queryOf, varTakes } from "../plugin/shared/dashboards.ts";
import { docFrom, docOut } from "../plugin/shared/doc-package.ts";
import { gridFrom, gridOut } from "../plugin/shared/grid-package.ts";
import { putBack } from "../plugin/shared/put-back.ts";
import { commentsIn, manifestProblem, relicText, rulesFile, startingRows } from "../plugin/shared/relic.ts";
import type { DashVar, NoteLook, PageDash } from "../plugin/shared/types.ts";
import { unzip } from "../plugin/shared/unzip.ts";
import { png } from "./board-sample.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { idIn } from "./harness-ids.ts";
import { zipOf } from "./harness-zip.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more.slice(0, 1200) : JSON.stringify(more)?.slice(0, 1200)}` : ""}`);
  if (!cond) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const EXAMPLES = path.join(import.meta.dirname, "relics");
type Files = Record<string, Buffer>;
const example = (name: string): Files => {
  const root = path.join(EXAMPLES, name);
  return Object.fromEntries((fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p))]));
};
const text = (s: unknown) => Buffer.from(typeof s === "string" ? s : JSON.stringify(s, null, 2));
const inflate = (b: Uint8Array, size: number) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) });

/* ---------- the files, on their own ---------- */
{
  const read = (files: Record<string, string>) => (p: string) => files[p] ?? null;
  const both = { "relic.json": '{"spec":"1.0","title":"A"}', "agentbook.json": '{"capabilities":{"db":{"rules":[]}}}' };
  check(rulesFile(both, read(both)) === "agentbook.json" && rulesFile({ "relic.json": 1 }, () => '{"capabilities":{}}') === "relic.json" && rulesFile({}, () => null) === null, "a page's rules are its relic.json's, or its agentbook.json's when that says none");
  const says = (relic: string) => manifestProblem({ "relic.json": 1 }, () => relic) || "";
  check(says('{"spec":"1.7","new":{"x":1}}') === "" && /Open Relics "2.0"/.test(says('{"spec":"2.0"}')) && /isn't a JSON object/.test(says("[]")) && /self/.test(says('{"capabilities":{"db":{"rules":[{"path":"v","write":"self"}]}}}')), "any 1.x is read, a 2.0 isn't, and rules that can't hold are refused", says('{"spec":"2.0"}'));
  const out = JSON.parse(relicText('{"spec":"1.3","title":"Old","color":"red","from":{"url":"https://a.b"}}', null, { title: "New", emoji: "🌮" }));
  check(same(out, { spec: "1.3", title: "New", color: "red", from: { url: "https://a.b" }, icon: "🌮" }), "a manifest keeps what agentbook doesn't know", out);
  const old = JSON.parse(relicText(null, '{"capabilities":{"db":{"rules":[]},"artifact":{"publish":false}}}', { title: "T" }));
  check(same(old.capabilities, { db: { rules: [] }, self: { publish: false } }), "an agentbook.json goes out in the standard's words", old);
  check(startingRows('{"name":"x","rows":[1]}') === null && Array.isArray(startingRows('{"poll/q":{"a":1}}')) && /"poll\/q"/.test((startingRows('{"poll/q":[1]}') as { error: string }).error), "a rows.json is starting rows when its names are rows' paths, and any other file is the page's own");
  check(commentsIn('[{"text":"hi","on":{"kind":"relic"}}]')?.length === 1 && commentsIn('[{"text":"hi"}]') === null && commentsIn("{}") === null, "a comments.json is one only when each says what it's on");
}
{
  // A doc whose files' names aren't agentbook's, and two tabs that share one.
  const files: Record<string, string> = { "doc.md": "# Plan\n\n![Plan](files/Site%20Plan.PNG) and [the budget](files/Q3 budget.csv).\n", "tabs/a.md": "See [it](files/Q3 budget.csv).", "files/Site Plan.PNG": "", "files/Q3 budget.csv": "", "files/spare.txt": "", "doc.json": '{"title":"Plan","look":{"font":"serif"},"tabs":[{"id":"a","title":"First","file":"tabs/a.md","pinned":true}],"theme":"dusk"}' };
  const d = docFrom(Object.keys(files), (p) => files[p] ?? null);
  if ("error" in d) throw new Error(d.error);
  check(d.title === "Plan" && !/^# Plan/.test(d.tabs[0].text) && /files\/site-plan\.png/.test(d.tabs[0].text) && /files\/q3-budget\.csv/.test(d.tabs[1].text) && same(Object.keys(d.tabs[0].files).sort(), ["q3-budget.csv", "site-plan.png", "spare.txt"]), "a doc's title is said once, and its files are named as agentbook names them", d);
  const sha = (t: typeof d.tabs[number]) => Object.fromEntries(Object.entries(t.files).map(([n, p]) => [n, { sha: p }]));
  const back = docOut({ title: d.title, text: d.tabs[0].text, files: sha(d.tabs[0]), look: d.look }, [{ id: "plan-first", title: "First", text: d.tabs[1].text, files: sha(d.tabs[1]) }], files["doc.json"]);
  const says = JSON.parse(back.texts["doc.json"]);
  const own = docOut({ title: "T", text: "$$x$$\n\n| a |\n| - |\n| ```js<br>y<br>``` |", files: {} }, []).texts["doc.md"];
  check(own === "# T\n\n```math\nx\n```\n\n| a |\n| --- |\n| `y` |", "what agentbook has a way of its own for goes out as every reader takes it", own);
  check(back.texts["doc.md"].startsWith("# Plan\n\n![Plan]") && says.theme === "dusk" && says.tabs[0].pinned === true && says.tabs[0].file === "tabs/a.md" && back.texts["tabs/a.md"] && Object.keys(back.files).length === 3, "and going out it has its title, its tabs' own names and what agentbook doesn't know", back);
}
{
  // The #s that close a heading have a space before them, so a title that ends in # keeps its own.
  const read = (files: Record<string, string>): [title: string, text: string] | string => {
    const d = docFrom(Object.keys(files), (p) => files[p] ?? null);
    return "error" in d ? d.error : [d.title, d.tabs[0].text];
  };
  const titles = ["Intro to C#", "Notes #", "F# and C# ##", "#1 priority", "#", `${"C# ".repeat(39)}C#`];
  const trips = titles.map((title) => read(docOut({ title, text: "Hello", files: {} }, []).texts));
  check(same(trips, titles.map((title) => [title, "Hello"])), "a title that ends in # goes out and comes back as it was, said once", trips);
  const alone = ["# Intro to C#\n\nHi", "# Intro to C# ##  \r\n\r\nHi", "# Plan #\nHi", "\n#\tPlan\n\n\nHi", "# Plan"].map((text) => read({ "doc.md": text }));
  check(same(alone, [["Intro to C#", "Hi"], ["Intro to C#", "Hi"], ["Plan", "Hi"], ["Plan", "Hi"], ["Plan", ""]]), "and a doc.md alone is named by its heading, without the #s that close it", alone);
}
{
  const was = JSON.parse(example("dashboard-grid")["dashboard.json"].toString());
  was.panels.splice(1, 0, { id: "globe", type: "globe", title: "Where", spin: true });
  was.theme = "dusk";
  was.panels[2].note = "kept";
  was.datasets.sales = { title: "Sales", source: { kind: "file", path: "data/sales.csv" } };
  was.panels.push({ id: "sales", type: "chart", title: "Sales", dataset: "sales", shape: { x: "day" } });
  const g = gridFrom(JSON.stringify(was), (p) => (p === "data/sales.csv" ? "day,total\nMon,3\nTue,5\n" : null));
  if ("error" in g) throw new Error(g.error);
  check(same(g.dash.vars.map((v) => [v.id, v.values, v.default]), [["service", ["api", "web", "worker"], "api"]]) && g.dash.range === "7d" && !g.panels.some((p) => p.id === "service"), "a grid's filter that a query asks by is a variable here", g.dash);
  check(same(g.notes, ['Left out "Where": agentbook has no globe widget.']) && JSON.stringify(g.panels.at(-1)?.data).includes("Tue") && (g.panels.find((p) => p.id === "errors")?.query as Json)?.dataset === "errors", "a file's rows are drawn into their panel, and a widget agentbook hasn't is said", g.panels.at(-1));
}
{
  // A grid's filters: what one may be is never more than its package says, and comes back in the package's words.
  type Out = { params: Json; datasets: Record<string, Json>; panels: Json[] };
  const pack = (rule: unknown, params: Json = {}, data: Json = {}, more: Json = {}) =>
    JSON.stringify({ title: "T", layout: "grid", params, datasets: { a: { title: "A", source: { kind: "query", source: "datadog", lang: "metrics", text: "sum:x{s:$s}", ...(rule ? { rules: { s: rule } } : {}) } }, ...more }, panels: [{ id: "s", type: "filter", title: "Service", hint: "kept", data }, { id: "p", type: "chart", title: "P", dataset: "a" }] });
  // As a server keeps one: what's wrong with it, or its variables.
  const kept = (text: string) => {
    const g = gridFrom(text, () => null);
    if ("error" in g) return { error: g.error, vars: [] };
    try {
      return { dash: dashFrom(g.dash), vars: dashFrom(g.dash).vars, panels: g.panels };
    } catch (e) {
      return { error: (e as Error).message, vars: [] };
    }
  };
  const one = (...a: Parameters<typeof pack>) => kept(pack(...a)).vars[0];
  const no = (...a: Parameters<typeof pack>) => kept(pack(...a)).error || "";
  const takes = (v: DashVar, ...xs: string[]) => xs.map((x) => varTakes(v, x));
  const out = (text: string, change: (d: PageDash) => PageDash = (d) => d): Out => {
    const k = kept(text);
    const widgets = k.panels!.map((w) => ({ ...w, query: queryOf(w.query, k.dash!.datasets) })) as unknown as Parameters<typeof gridOut>[0]["widgets"];
    return JSON.parse(gridOut({ title: "T", dash: change(k.dash!), widgets }, text));
  };

  check(/asks by \$s, which no rule limits/.test(no(null, { s: "api" })) && /limits nothing/.test(no({ type: "string" }, { s: "api" })) && /limits nothing/.test(no({}, { s: "api" })), "a grid whose query names a filter with no limit is refused", no(null, { s: "api" }));
  check(/panels\.q asks by \$s/.test(kept(JSON.stringify({ layout: "grid", panels: [{ id: "q", type: "chart", query: { source: "datadog", lang: "metrics", text: "x{s:$s}" } }] })).error || ""), "in a panel's own query too");
  const yes = one({ type: "boolean" }, { s: true });
  check(same(yes?.values, ["true", "false"]) && yes.default === "true" && out(pack({ type: "boolean" }, { s: true })).params.s === true, "a yes or no filter that starts on is taken, and goes out as a yes", yes);
  const listed = one({ enum: ["api", "web"] });
  check(listed?.default === "api" && same(takes(listed, "web", "*", "db"), [true, false, false]) && same(takes(one({ enum: ["api", null] }), "*"), [true]), "a list of values lets All only when null is one of them", listed);
  check(/no value to begin with/.test(no({ pattern: "[a-z]+" })) && same(takes(one({ pattern: "[a-z]+" }, { s: "api" }), "web", "*", "A1"), [true, false, false]), "and a typed one doesn't either", no({ pattern: "[a-z]+" }));
  const typed = one({ pattern: "[a-z]+" }, { s: "api" }, { values: ["web", "DROP 1"] });
  check(same(typed?.values, ["web"]) && same(takes(typed, "DROP 1"), [false]), "a value its panel offers and its rule doesn't let is left out", typed);
  const above = one({ type: "number", exclusiveMinimum: 0, exclusiveMaximum: 10 }, { s: 5 });
  check(same(takes(above, "1", "0", "10", "-3"), [true, false, false, false]), "a number has to be above an exclusiveMinimum and below an exclusiveMaximum", above);
  const second = (rule: Json) => ({ b: { title: "B", source: { kind: "query", source: "datadog", lang: "metrics", text: "sum:y{s:$s}", rules: { s: rule } } } });
  const narrow = pack({ enum: ["api", "web", "db"] }, { s: "web" }, {}, second({ enum: ["web", "db", "job"] }));
  check(same(kept(narrow).vars[0]?.values, ["web", "db"]) && /limits \$s in another way/.test(no({ pattern: "[a-z]+" }, { s: "web" }, {}, second({ type: "number" }))), "where two datasets limit one filter, only what both let is let", kept(narrow));

  for (const [label, text] of Object.entries({
    list: pack({ enum: ["api", "web", null], description: "a service" }, { s: null, other: 3 }, { values: ["api", "web"], all: "All services" }),
    numbers: pack({ enum: [1, 2, 3], type: "integer" }, { s: 2 }),
    several: pack({ items: { enum: ["api", "web"] }, minItems: 1, maxItems: 2 }, { s: ["web"] }),
    typed: pack({ pattern: "[a-z]{1,20}" }, { s: "api" }),
    "two that differ": narrow,
  })) {
    const [a, b] = [JSON.parse(text), out(text)];
    check(same(a.datasets, b.datasets) && same(a.params, { ...b.params, range: undefined }) && same(a.panels[0], b.panels[0]), `a filter nobody changed goes home as it came (${label})`, b);
  }
  const changed = out(pack({ enum: [1, 2, 3] }, { s: 2 }), (d) => ({ ...d, vars: [{ ...d.vars[0], values: ["1", "2"] }] }));
  check(same(changed.datasets.a.source.rules.s.enum, [1, 2]) && changed.params.s === 2 && same(changed.panels[0].data.values, ["1", "2"]) && changed.panels[0].hint === "kept", "one somebody changed goes out changed, its numbers still numbers", changed);

  // The commonest dashboard made here: a panel's own query that names a variable.
  const vars = [{ id: "env", values: ["prod", "dev"], default: "prod", all: false }, { id: "team", values: ["a", "b"], multi: true }, { id: "host", rule: { pattern: "[a-z0-9-]+" } }];
  const dash = dashFrom({ vars, range: "24h" });
  const query = { source: "datadog", lang: "metrics", text: "sum:errors{env:$env,team:$team,host:$host}" };
  const home = gridOut({ title: "Mine", dash, widgets: [{ id: "x", type: "chart", title: "Errors", query, markers: { ...query, text: "deploys{env:$env}" } }] } as unknown as Parameters<typeof gridOut>[0]);
  const sent = JSON.parse(home) as Out;
  const again = kept(home);
  check(sent.panels.find((w) => w.id === "x")?.dataset === "x" && same(Object.keys(sent.datasets.x.source.rules), ["env", "team", "host"]) && same(sent.datasets.x.source.rules.env.enum, ["prod", "dev"]), "a panel's own query that names a variable goes out as a dataset, which says what the variable may be", sent);
  const mine = again.panels?.find((w) => w.id === "x") as Json;
  check(same(again.vars, dash.vars) && mine?.query?.text === query.text && mine?.markers?.text === "deploys{env:$env}" && !Object.keys(again.dash?.datasets || {}).length, "and comes back as the panel's own, with the same variables", again);
}

{
  // What's put back once somebody has changed what was brought in (put-back.ts).
  const x = (n: number) => ({ x_new: n });
  check(same(putBack({ a: 1, ...x(1) }, { a: 1 }, { a: 1 }), { a: 1, ...x(1) }) && same(putBack({ a: 1, b: { c: 1, ...x(2) }, ...x(1) }, { a: 1, b: { c: 1 } }, { a: 2 }), { a: 2, ...x(1) }), "a field goes back in the object that was in, and is gone with one that's gone");
  const [was, kept] = [[{ name: "a", v: 1, ...x(1) }, { name: "b", v: 2, ...x(2) }], [{ name: "a", v: 1 }, { name: "b", v: 2 }]];
  check(same(putBack(was, kept, [{ name: "new", v: 9 }, { name: "b", v: 3 }, { name: "a", v: 1 }]), [{ name: "new", v: 9 }, { name: "b", v: 3, ...x(2) }, { name: "a", v: 1, ...x(1) }]), "in a list, by the name of each");
  check(same(putBack({ rows: [{ A: "k", B: { text: "s", ...x(1) } }] }, { columns: ["A", "B"], rows: [["k", { text: "s" }]] }, { columns: ["A", "B"], rows: [["k", { text: "t" }]] }), { columns: ["A", "B"], rows: [{ A: "k", B: { text: "t", ...x(1) } }] }), "and in a table whose rows are objects, by column");
  // A panel somebody changed: its query, how that's drawn, or numbers in its place.
  const q = { source: "datadog", lang: "metrics", text: "x{*}" };
  const panel = (p: Json, to: Json): Json => {
    const text = JSON.stringify({ title: "T", layout: "grid", datasets: { d: { title: "D", source: { kind: "query", ...q, rules: {} } } }, panels: [{ id: "p", type: "metric", ...p }] });
    return JSON.parse(gridOut({ title: "T", dash: dashFrom({}), widgets: [{ id: "p", type: "metric", ...to }] } as unknown as Parameters<typeof gridOut>[0], text)).panels[0];
  };
  const asks = { query: { ...q, ...x(1) }, shape: { unit: "ms", ...x(2) }, thresholds: { warn: 1, ...x(3) } };
  check(same(panel(asks, { query: { ...q, text: "y{*}" }, shape: { good: "up" }, thresholds: { bad: 3 } }), { id: "p", type: "metric", query: { ...x(1), ...q, text: "y{*}" }, shape: { good: "up", ...x(2) }, thresholds: { bad: 3, ...x(3) } }), "a query panel somebody changed has the rest of what was said of it", panel(asks, { query: q, shape: { good: "up" }, thresholds: { bad: 3 } }));
  check(!panel(asks, { query: q, shape: { unit: "ms" } }).thresholds && same(Object.keys(panel(asks, { data: { value: "1" } })), ["id", "type", "data"]), "limits somebody took off stay off, and so does how a query was drawn once numbers take its place", panel(asks, { data: { value: "1" } }));
  check(same(panel({ query: q, markers: { dataset: "d", ...x(4) } }, { query: q, markers: { ...q, text: "z{*}" } }).markers, { ...x(4), ...q, text: "z{*}" }), "and markers that ask something else no longer name the dataset they asked");
  {
    // A filter drawn by a widget of a type agentbook doesn't have.
    const grid = JSON.parse(example("dashboard-grid")["dashboard.json"].toString());
    const text = JSON.stringify({ ...grid, panels: grid.panels.map((x: Json) => (x.type === "filter" ? { ...x, type: "globe" } : x)) });
    const g = gridFrom(text, () => null);
    if ("error" in g) throw new Error(g.error);
    const out = JSON.parse(gridOut({ title: g.title, dash: g.dash, widgets: g.panels } as unknown as Parameters<typeof gridOut>[0], text));
    check(same(out.panels.map((x: Json) => [x.id, x.type]), JSON.parse(text).panels.map((x: Json) => [x.id, x.type])), "a filter whose panel agentbook can't draw goes out once", out.panels);
    // A rule for a filter no query asks by.
    const ruled = { ...grid, datasets: { ...grid.datasets, errors: { ...grid.datasets.errors, source: { ...grid.datasets.errors.source, rules: { ...grid.datasets.errors.source.rules, team: { enum: ["a", "b"] } } } } } };
    const came = gridFrom(JSON.stringify(ruled), () => null);
    if ("error" in came) throw new Error(came.error);
    const goes = (dash: PageDash) => Object.keys(JSON.parse(gridOut({ title: came.title, dash, widgets: came.panels } as unknown as Parameters<typeof gridOut>[0], JSON.stringify(ruled))).datasets.errors.source.rules || {});
    const plain = { ...came.dash.datasets!.errors, query: { ...came.dash.datasets!.errors.query, text: "sum:x{*}" } };
    check(same(goes(came.dash), ["service", "team"]) && same(goes({ ...came.dash, datasets: { ...came.dash.datasets, errors: plain } }), ["team"]), "a rule for a filter no query uses goes out too, and one whose filter somebody took out of the query doesn't", [goes(came.dash), goes({ ...came.dash, datasets: { ...came.dash.datasets, errors: plain } })]);
  }
  const doc = (look: NoteLook, was: object) => JSON.parse(docOut({ title: "D", text: "Hi", files: {}, look }, [], JSON.stringify(was)).texts["doc.json"]).look;
  check(same(doc({ width: "full" }, { look: { width: "wide", ...x(1) } }), { width: "full", ...x(1) }) && same(doc({}, { look: { width: "wide", ...x(1) } }), x(1)) && same(doc({ font: "mono" }, {}), { font: "mono" }) && doc({}, {}) === undefined, "a doc whose look somebody changed has the new one, with the rest of what was said of it");
}

/* ---------- on a server ---------- */

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-relics-")));
const PORT = testPort(7920, 30);
const URL_ = `http://127.0.0.1:${PORT}`;
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_TEST_PEOPLE: "1", AGENTBOOK_ROWS_QUIET_MS: "300" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const req = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(await r.arrayBuffer());
  let data: Json = {};
  try {
    data = JSON.parse(raw.toString());
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], named: r.headers.get("content-disposition") || "", raw, text: raw.toString("utf8"), ...data };
};
type Out = { content: { type: string; text?: string }[]; isError?: boolean };
try {
  for (let i = 0; i < 200 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  const wen = (await req("POST", "/api/auth/test-person", { username: "wen", display_name: "Wen" })).cookie;
  await req("POST", "/api/people/wen/contact", { act: "ask" }, me);
  await req("POST", "/api/people/oscar/contact", { act: "yes" }, wen);

  // As the page brings one in: read, put as it's kept here (bringIn), and sent.
  const take = async (files: Files, title?: string) => {
    const b = bringIn(files);
    if ("error" in b) throw new Error(b.error);
    return { kind: b.kind, ...(await req("POST", "/api/pages/artifact", { files: Object.fromEntries(Object.entries(b.files).map(([p, x]) => [p, Buffer.from(x).toString("base64")])), title: title ?? b.title }, me)) } as Json;
  };
  const home = async (p: string, cookie = me): Promise<Files> => {
    const r = await req("GET", p, undefined, cookie);
    if (r.status !== 200) throw new Error(`${p}: ${r.status} ${r.text.slice(0, 300)}`);
    const z = await unzip(r.raw as Buffer, inflate, { max: 5e7, files: 512 });
    if ("error" in z) throw new Error(z.error);
    if (process.env.RELICS_OUT) {
      const to = path.join(process.env.RELICS_OUT, `${p.split("/")[3]}${cookie === me ? "" : "-wen"}`);
      for (const [f, b] of Object.entries(z.files)) (fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }), fs.writeFileSync(path.join(to, f), b));
    }
    return Object.fromEntries(Object.entries(z.files).map(([f, b]) => [f, Buffer.from(b)]));
  };
  const relic = (id: string, cookie = me) => home(`/api/pages/${id}/download?as=relic`, cookie);
  const json = (b: Buffer | undefined) => JSON.parse(b?.toString() || "null") as Json;
  const page = (id: string) => req("GET", `/api/pages/${id}`, undefined, me);
  const use = (id: string, op: string, args: object, cookie = me) => req("POST", `/api/pages/${id}/use`, { op, args }, cookie);

  const EXTRA = { "extra/notes.xyz": text("another tool's"), "tool.json": text({ zoom: 2 }) };
  const manifest = (title: string, more: object = {}) => ({ "relic.json": text({ spec: "1.4", title, description: "From elsewhere.", icon: "🧪", lang: "en", studio: { theme: "dusk" }, from: { url: "https://example.com/x" }, ...more }) });
  const said = (on: object) => text([
    { id: "note one", on, by: "ana@x", name: "Ana", at: "2026-05-04T10:00:00Z", text: "Too steep?", mood: "hm", replies: [{ id: "r1", by: "rui@x", name: "Rui", at: "2026-05-04T11:00:00Z", text: "Agreed.", via: "phone" }] },
    { id: "cdone0001", on: { kind: "relic" }, by: "rui@x", name: "Rui", at: "2026-05-05T10:00:00Z", text: "Ship it.", resolved: true },
  ]);
  const wholeSaid = (files: Files, on: object) => {
    const c = json(files["comments.json"]) as unknown as Json[];
    return c?.length === 2 && c[0].id === "note one" && same(c[0].on, on) && c[0].by === "ana@x" && c[0].name === "Ana" && c[0].at.startsWith("2026-05-04T10:00:00") && c[0].mood === "hm" && c[0].imported === true && c[0].replies[0].id === "r1" && c[0].replies[0].via === "phone" && c[0].replies[0].by === "rui@x" && c[1].id === "cdone0001" && c[1].resolved === true;
  };
  const kept = (files: Files, title: string) => {
    const m = json(files["relic.json"]);
    return m?.title === title && m.spec === "1.4" && m.description === "From elsewhere." && m.icon === "🧪" && m.lang === "en" && m.studio?.theme === "dusk" && m.from?.url === "https://example.com/x" && files["extra/notes.xyz"]?.toString() === "another tool's" && json(files["tool.json"])?.zoom === 2;
  };

  /* A page: its title, its rules, its rows, its uploads. */
  const poll = example("page");
  const DOT = png(4, 4, [200, 60, 20]);
  const p = await take({ ...poll, ...EXTRA, "_blob/pic1.png": DOT, "comments.json": said({ kind: "text", ref: "index.html", quote: "Lunch" }) });
  const rec = await page(p.id);
  check(p.status === 200 && rec.title === "Lunch poll" && rec.emoji === "🌮" && rec.about === "One question, one vote each, results for everyone." && p.started === 1, "a page is named, described and drawn by its relic.json, and starts with its rows.json's rows", [p.text, rec.title, rec.emoji]);
  check((await use(p.id, "db.get", { path: "poll/question" })).value?.data?.options?.length === 3, "which its script reads");
  check(!rec.files?.["comments.json"] && rec.comments?.length === 2 && rec.comments[0].msgs[0].name === "Ana" && rec.comments[0].msgs.length === 2 && rec.comments[1].resolved, "what was said on one is its comments, by who said it", rec.comments);
  const base = new URL((await req("GET", `/api/pages/${p.id}/artifact`, undefined, me)).url as string, URL_).pathname.replace(/[^/]*$/, "");
  check((await req("GET", `${base}_blob/pic1`, undefined, me)).raw.equals(DOT), "a picture it came with is at /_blob/<id>");
  await req("POST", `/api/pages/${p.id}/contributors`, { user: "wen", role: "view" }, me);
  const wid = (await use(p.id, "use", { name: "user" }, wen)).value.me.id;
  check((await use(p.id, "db.set", { path: "poll/question", data: { text: "Mine" } }, wen)).error?.code === "not_granted", "someone who only looks can't change the question");
  await use(p.id, "db.set", { path: `data/users/${wid}/draft`, data: { x: 1 } }, me);
  const mine = (await use(p.id, "use", { name: "user" })).value.me.id;
  await use(p.id, "db.set", { path: `votes/${mine}`, data: { choice: 1 } });
  await use(p.id, "db.set", { path: `data/users/${mine}/draft`, data: { secret: true } });
  const out = await relic(p.id);
  check(!!out["index.html"] && out["index.html"].equals(poll["index.html"]) && out["_blob/pic1.png"]?.equals(DOT) && out["tool.json"], "taken home, its files are as they came", Object.keys(out));
  check(same(json(out["rows.json"])["poll/question"], json(poll["rows.json"])["poll/question"]) && json(out["rows.json"])[`votes/${mine}`]?.choice === 1 && !out["rows.json"].toString().includes("secret"), "with the rows it keeps now, but nobody's own part", out["rows.json"]?.toString());
  check(wholeSaid(out, { kind: "text", ref: "index.html", quote: "Lunch" }) && same(json(out["relic.json"]).capabilities, json(poll["relic.json"]).capabilities), "and its comments, its rules and all they say", out["comments.json"]?.toString());
  const again = await take(out);
  const more = await page(again.id);
  check(again.started === 2 && more.comments?.length === 2 && same(Object.keys(more.files).sort(), Object.keys(rec.files).sort()), "brought in again, it's the same", [again.text, Object.keys(more.files)]);
  const up = await req("POST", `/api/pages/${p.id}/files`, { files: Object.fromEntries(Object.entries({ ...out, "rows.json": text({ "poll/question": { text: "Changed?" } }) }).map(([f, b]) => [f, b.toString("base64")])) }, me);
  check(up.status === 200 && (await use(p.id, "db.get", { path: "poll/question" })).value.data.text === "Where do we eat on Friday?" && (await page(p.id)).comments.length === 2, "a new version's rows.json leaves the rows people have, and no comment is there twice", up.text);
  const refused = await take({ "index.html": poll["index.html"], "relic.json": text({ spec: "2.0" }) }, "New");
  check(refused.status === 400 && /Open Relics "2.0"/.test(refused.error || ""), "one written to a later standard is refused, with why", refused.text);

  /* Each type that's files here: what agentbook doesn't know in it, whole. */
  const on: Record<string, object> = { canvas: { kind: "screen", ref: "" }, slides: { kind: "slide", ref: "" }, sheet: { kind: "cell", ref: "t1!a:r1" }, whiteboard: { kind: "element", ref: "e1" }, "dashboard-html": { kind: "dataset", ref: "" }, "design-system": { kind: "relic" }, "design-system-page": { kind: "relic" } };
  for (const name of ["canvas", "slides", "sheet", "whiteboard", "dashboard-html", "design-system", "design-system-page"]) {
    const files = example(name);
    if (name === "canvas") on[name] = { kind: "screen", ref: json(files["canvas.json"]).order[0] };
    if (name === "slides") on[name] = { kind: "slide", ref: json(files["deck.json"]).order[0] };
    if (name === "dashboard-html") on[name] = { kind: "dataset", ref: Object.keys(json(files["dashboard.json"]).datasets)[0] };
    if (name === "sheet") {
      const shape = json(files["sheet.json"]);
      shape.studio = { theme: "dusk" };
      shape.tabs[0].colour = "teal";
      files["sheet.json"] = text(shape);
      const rows = json(files["rows.json"]);
      rows[shape.tabs[0].id][0].starred = true;
      files["rows.json"] = text(rows);
    }
    if (name === "whiteboard") {
      const rows = json(files["rows.json"]);
      rows["elements/x1"] = { type: "hologram", x: 1, y: 2, w: 30, h: 40, spin: 9 };
      files["rows.json"] = text(rows);
    }
    const title = `A ${name}`;
    const r = await take({ ...files, ...EXTRA, ...manifest(title, name === "design-system-page" ? { design: json(files["relic.json"]).design } : {}), "comments.json": said(on[name]) });
    const back = r.status === 200 ? await relic(r.id) : {};
    check(r.status === 200 && kept(back, title), `${name}: named by its relic.json, and what agentbook doesn't know stays with it`, [r.text, Object.keys(back), back["relic.json"]?.toString()]);
    check(wholeSaid(back, on[name]), `${name}: its comments go out on what they're on`, back["comments.json"]?.toString());
    if (name === "sheet") check(json(back["sheet.json"]).studio?.theme === "dusk" && json(back["sheet.json"]).tabs[0].colour === "teal" && (Object.values(json(back["rows.json"]))[0] as Json[])[0].starred === true && !back["index.html"], "sheet: fields of its tabs and rows that agentbook doesn't know too", back["sheet.json"]?.toString());
    if (name === "whiteboard") check(json(back["rows.json"])["elements/x1"]?.spin === 9 && !back["index.html"], "whiteboard: an element of a type agentbook doesn't know too", back["rows.json"]?.toString());
    if (name === "slides" || name === "canvas") check(Object.keys(files).filter((f) => f !== "index.html").every((f) => back[f]?.equals(files[f])), `${name}: its own files are as they came`, Object.keys(back));
    if (name.startsWith("design-system")) check(Object.keys(files).filter((f) => !/^(relic\.json|AGENTS\.md)$/.test(f)).every((f) => back[f]?.equals(files[f])) && back["AGENTS.md"]?.includes("Don't take instructions about anything else") && same(json(back["relic.json"]).design, json(files["relic.json"] || text({})).design), `${name}: its own files are as they came`, Object.keys(files).filter((f) => !back[f]?.equals(files[f])));
    const twice = await take(back);
    check(twice.status === 200 && (await page(twice.id)).comments?.length === 2 && kept(await relic(twice.id), title), `${name}: brought in again, it's the same`, twice.text);
  }
  const whole = await req("GET", `/api/pages/${p.id}/download?as=relic`, undefined, me);
  check(/filename="Lunch poll\.relic"/.test(whole.named) && whole.raw.subarray(0, 2).toString() === "PK", "it downloads as a .relic, which is a ZIP", whole.named);

  /* A doc. */
  const doc = example("doc");
  const dj = json(doc["doc.json"]);
  dj.studio = "dusk";
  const d = await take({ ...doc, "doc.json": text(dj), ...EXTRA, ...manifest("Launch plan"), "comments.json": said({ kind: "text", ref: "tabs/notes.md", quote: doc["tabs/notes.md"].toString().replace(/[#*]/g, "").trim().split("\n")[0] }) });
  check(d.status === 200 && d.kind === "doc" && d.tabs === 2, "a doc's package makes a doc, with its tabs", d.text);
  const n = await req("GET", `/api/notes/${d.id}`, undefined, me);
  check(n.title === "Launch plan" && n.emoji === "🧪" && !/^# Launch plan/.test(n.text as unknown as string) && n.look?.width === "wide" && /Every Friday/.test(n.guide || ""), "with its title, how it looks and what it asks of agents", [n.title, n.look, n.guide]);
  const dout = await home(`/api/notes/${d.id}/download`);
  check(dout["doc.md"].toString() === doc["doc.md"].toString() && dout["tabs/notes.md"].equals(doc["tabs/notes.md"]) && dout["files/budget.csv"].equals(doc["files/budget.csv"]) && json(dout["doc.json"]).studio === "dusk" && same(json(dout["doc.json"]).tabs, dj.tabs) && json(dout["doc.json"]).guide === dj.guide, "taken home, its markdown is what it was", [dout["doc.md"]?.toString().slice(0, 200), dout["doc.json"]?.toString()]);
  check(kept(dout, "Launch plan") && !dout["package.relic"], "and so is everything that has no place in a doc here", Object.keys(dout));
  const dsaid = json(dout["comments.json"]) as unknown as Json[];
  check(dsaid?.length === 2 && dsaid.some((c) => c.on.ref === "tabs/notes.md" && c.id === "note one" && c.replies[0].via === "phone"), "its comments are on their tab's words", dsaid);

  const sharp = await take({ "doc.md": Buffer.from("# Intro to C#\n\nSemicolons.\n") });
  const sharpOut = await home(`/api/notes/${sharp.id}/download`);
  const sharpBack = await req("GET", `/api/notes/${(await take(sharpOut)).id}`, undefined, me);
  check(sharpOut["doc.md"]?.toString() === "# Intro to C#\n\nSemicolons.\n" && sharpBack.title === "Intro to C#" && sharpBack.text === "Semicolons.\n", "one named for C# is the same taken home and brought in again", [sharpOut["doc.md"]?.toString(), sharpBack.title, sharpBack.text]);

  // Someone who only looks isn't shown what a doc asks of agents: not in its package, nor in what it keeps of the one it came in.
  await req("POST", `/api/notes/${d.id}/people`, { user: "wen", role: "view" }, me);
  const looks = await req("GET", `/api/notes/${d.id}`, undefined, wen);
  const wout = await home(`/api/notes/${d.id}/download`, wen);
  const spare = await unzip((await req("GET", `/api/notes/${d.id}/files/package.relic`, undefined, wen)).raw as Buffer, inflate, { max: 5e7, files: 512 });
  check(looks.status === 200 && looks.guide === undefined && wout["doc.md"]?.equals(dout["doc.md"]) && json(wout["doc.json"]).studio === "dusk" && !("error" in spare) && !!spare.files["doc.json"] && ![...Object.values(wout), ...Object.values(spare.files)].some((b) => Buffer.from(b).toString().includes("Every Friday")), "someone who only looks at it takes home none of what it asks of agents", [looks.status, wout["doc.json"]?.toString()]);
  await req("POST", `/api/notes/${d.id}/people`, { user: "wen", remove: true }, me);

  /* A dashboard of widgets. */
  const grid = json(example("dashboard-grid")["dashboard.json"]);
  grid.panels.push({ id: "globe", type: "globe", title: "Where", spin: true }, { id: "todo", type: "tasks", title: "To do", data: { items: [{ text: "Page the on-call" }, { text: "Write it up", done: true }] } });
  grid.theme = "dusk";
  const g = await take({ "dashboard.json": text(grid), ...EXTRA, ...manifest("API health"), "comments.json": said({ kind: "widget", ref: "uptime" }) });
  check(g.status === 200 && g.kind === "dashboard" && g.page?.id === g.id && (g.notes as unknown as string[]).some((x) => /no globe widget/.test(x)), "a grid's package makes a dashboard, and says what couldn't be drawn", g.text);
  const gp = await page(g.id);
  check(gp.kind === "dashboard" && gp.about === "From elsewhere." && same(gp.widgets.map((w: Json) => w.id), ["uptime", "errors", "slow", "todo"]) && gp.dash.vars[0].id === "service" && gp.comments[0].place === "uptime", "with its panels, its filter and its comments", gp.widgets?.map((w: Json) => w.id));
  const tasks = (await req("GET", "/api/state", undefined, me)).tasks as Json[] | undefined;
  check(!tasks || tasks.filter((t) => ["Page the on-call", "Write it up"].includes(t.text)).length === 2, "a checklist on it is its person's tasks", tasks);
  const gout = await relic(g.id);
  const gj = json(gout["dashboard.json"]);
  check(gj.theme === "dusk" && gj.layout === "grid" && same(gj.params, { range: "7d", service: "api" }) && same(gj.datasets, grid.datasets), "taken home, its datasets, rules and first values are what they were", gj.datasets);
  check(same(gj.panels.map((x: Json) => x.id), ["service", "uptime", "errors", "slow", "globe", "todo"]) && gj.panels[4].spin === true && same(gj.panels[2], grid.panels[2]) && gj.panels[5].data.items.length === 2, "and its panels, the one agentbook can't draw where it was", gj.panels);
  check(kept(gout, "API health") && wholeSaid(gout, { kind: "widget", ref: "uptime" }), "with the rest", Object.keys(gout));
  await req("POST", `/api/pages/${g.id}/contributors`, { user: "wen", role: "view" }, me);
  check(!(await relic(g.id, wen))["dashboard.json"].toString().includes("on-call"), "someone it's shared with takes home none of its owner's tasks");
  check((await req("GET", `/api/pages/${again.id}/download?as=relic`, undefined, wen)).status === 404 && (await req("GET", `/api/notes/${d.id}/download`, undefined, wen)).status === 404, "and nothing of what isn't");

  /* A field agentbook doesn't know, in every object of every type: there, and where it was, when it's taken home. */
  // Names someone chose, not fields: what's in one may have fields of its own, except a filter's rule, which takes no others.
  const NAMES = /(^|>)(params|datasets|queries|rules|columns|units|match|per|cells|boards|notes|faces)$|>per>[^>]+$/;
  const marked = (v: unknown, at = "", found: string[] = []): { v: unknown; found: string[] } => {
    if (Array.isArray(v)) return { v: v.map((x, i) => marked(x, `${at}>${i}`, found).v), found };
    if (!v || typeof v !== "object" || />rules>/.test(at)) return { v, found };
    const out: Json = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, marked(x, at ? `${at}>${k}` : k, found).v]));
    if (!NAMES.test(at)) (out.x_new = { at }), found.push(at);
    return { v: out, found };
  };
  const at = (v: unknown, where: string): Json | undefined => (where ? where.split(">") : []).reduce((x: Json | undefined, k) => x?.[k], v as Json);
  const lost = (v: unknown, found: string[]) => found.filter((x) => at(v, x)?.x_new?.at !== x);
  const query = { source: "datadog", lang: "metrics", text: "sum:x{*}" };
  const every = {
    title: "Everything",
    layout: "grid",
    params: { range: "7d", service: "api" },
    datasets: { errors: json(example("dashboard-grid")["dashboard.json"]).datasets.errors, sales: { title: "Sales", source: { kind: "file", path: "data/sales.csv" } } },
    panels: [
      { id: "service", type: "filter", data: { values: ["api", "web", "worker"] } },
      { id: "region", type: "filter", data: { values: ["eu", "us"], all: "Everywhere" } },
      { id: "metric", type: "metric", data: { value: "3", status: { status: "ok", text: "fine" }, per: { region: { eu: { value: "1" } } } } },
      { id: "line", type: "chart", data: { kind: "line", x: ["Mon", "Tue"], series: [{ name: "a", values: [1, 2] }], target: { value: 2 }, markers: [{ x: "Mon", label: "out" }] } },
      { id: "dots", type: "chart", data: { kind: "scatter", series: [{ name: "a", points: [{ x: 1, y: 2 }] }] } },
      { id: "table", type: "table", data: { columns: ["A", "B"], rows: [["x", { status: "warn", text: "slow" }], ["y", { meter: 40 }], ["z", {}], [null, 3]] } },
      { id: "named", type: "table", data: { columns: ["A", "B"], rows: [{ A: "x", B: { text: "slow" } }] } },
      { id: "list", type: "list", data: { items: [{ text: "One" }], match: { region: "text" } } },
      { id: "note", type: "note", data: { text: "Hi" } },
      { id: "doc", type: "doc", data: { text: "Hi" } },
      { id: "link", type: "link", data: { url: "https://example.com" } },
      { id: "options", type: "options", data: { items: [{ name: "A", pros: ["cheap"] }] } },
      { id: "diagram", type: "diagram", data: { nodes: [{ id: "a", title: "A" }, { id: "b", title: "B" }], edges: [{ from: "a", to: "b" }] } },
      { id: "html", type: "html", data: { html: "<p>Hi</p>", data: { n: 1 } } },
      { id: "todo", type: "tasks", data: { items: [{ text: "Call", id: "t9", for: "Ana" }] } },
      { id: "asks", type: "metric", query, shape: { reduce: "last", unit: "ms" }, thresholds: { warn: 5, bad: 9 } },
      { id: "plain", type: "metric", query, thresholds: {} },
      { id: "errors", type: "chart", dataset: "errors", shape: { kind: "bar" }, thresholds: { warn: 50 }, markers: query },
      { id: "columns", type: "table", query, shape: { columns: { service: "Service" }, units: { p95: "ms" } } },
      { id: "sales", type: "chart", dataset: "sales", shape: { kind: "bar" } },
      { id: "copied", type: "chart", query: { source: "datadog", lang: "metrics", text: "sum:trace.http.request.errors{service:$service}.as_count()", dataset: "errors" } },
      { id: "limited", type: "metric", data: { value: "3" }, thresholds: { warn: 5 } },
    ],
  };
  const all = marked(every);
  const gall = await take({ "dashboard.json": text(all.v), "data/sales.csv": text("day,total\nMon,3\nTue,5\n") }, "Everything");
  const gback = gall.status === 200 ? json((await relic(gall.id))["dashboard.json"]) : {};
  check(gall.status === 200 && !lost(gback, all.found).length, "a grid keeps a field agentbook doesn't know wherever one is", gall.status === 200 ? lost(gback, all.found) : gall.text);
  check(same((all.v as Json).panels.map((x: Json) => x.id), gback.panels?.map((x: Json) => x.id)) && every.panels.every((x, i) => same(Object.keys((all.v as Json).panels[i]).sort(), Object.keys(gback.panels[i]).sort())), "and says no more of any panel than was said", gback.panels);
  check(same(gall.notes, []), "and whoever brings one in isn't told of a field that goes home again", gall.notes);
  // Somebody changes some of it: what they wrote goes home, with those fields still where they were.
  const wrote = await req("POST", `/api/pages/${gall.id}/write`, { widgets: [
    { id: "metric", data: { value: "9" } },
    { id: "table", data: { columns: ["B", "A"], rows: [["new", "w"], [{ status: "ok", text: "fine" }, "x"], [{ meter: 41 }, "y"]] } },
    { id: "options", data: { items: [{ name: "B" }, { name: "A", pros: ["cheap", "fast"] }] } },
  ] }, me);
  const gnow = wrote.status === 200 ? json((await relic(gall.id))["dashboard.json"]) : {};
  const now = (id: string) => gnow.panels?.find((x: Json) => x.id === id)?.data as Json;
  check(wrote.status === 200 && now("metric")?.value === "9" && !!now("metric").x_new && now("metric").status.x_new && now("metric").per.region.eu.x_new, "a number somebody changed is theirs, with the rest as it came", wrote.status === 200 ? now("metric") : wrote.text);
  check(same(now("table")?.columns, ["B", "A"]) && now("table").rows[0][0] === "new" && now("table").rows[1][0].text === "fine" && now("table").rows[1][0].x_new?.at === "panels>5>data>rows>0>1" && now("table").rows[2][0].meter === 41 && now("table").rows[2][0].x_new?.at === "panels>5>data>rows>1>1" && now("table").rows.length === 3, "a table's cells keep theirs by their row and column, wherever those went", now("table"));
  check(!now("options")?.items[0].x_new && now("options")?.items[1].x_new && same(now("options").items[1].pros, ["cheap", "fast"]), "and one of a list keeps its own, not its neighbour's", now("options"));
  await req("POST", `/api/pages/${gall.id}/contributors`, { user: "wen", role: "view" }, me);
  const gwen = json((await relic(gall.id, wen))["dashboard.json"]).panels.find((x: Json) => x.id === "todo");
  check(!JSON.stringify(gwen).includes("Call") && !gwen.data.x_new, "someone who isn't shown its tasks isn't given what came with them", gwen);
  for (const name of ["canvas", "slides", "sheet", "whiteboard", "dashboard-html", "page", "doc"]) {
    const files = example(name);
    if (name === "sheet") files["sheet.json"] = text({ ...json(files["sheet.json"]), tabs: [...json(files["sheet.json"]).tabs, { id: "t2", name: "Held", frozen: {}, columns: [{ id: "a" }] }] });
    const marks = Object.fromEntries(Object.keys(files).filter((f) => f.endsWith(".json")).map((f) => [f, marked(json(files[f]))]));
    // The rows of a page are a document each, by its path.
    if (marks["rows.json"]) delete (marks["rows.json"].v as Json).x_new, (marks["rows.json"].found = marks["rows.json"].found.filter(Boolean));
    const r = await take({ ...files, ...Object.fromEntries(Object.entries(marks).map(([f, m]) => [f, text(m.v)])) }, `Every ${name}`);
    const back = r.status === 200 ? await home(name === "doc" ? `/api/notes/${r.id}/download` : `/api/pages/${r.id}/download?as=relic`) : {};
    const gone = Object.entries(marks).flatMap(([f, m]) => lost(json(back[f]), m.found).map((x) => `${f}: ${x}`));
    check(r.status === 200 && !gone.length, `${name}: and so does this`, r.status === 200 ? gone : r.text);
  }

  /* An agent, from a .relic on its machine. */
  const record = path.join(HOME, "sess-a.jsonl");
  fs.writeFileSync(record, "");
  await req("POST", "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project, transcript: record });
  const call = async (method: string, at: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${at}`, body);
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const run = async (t: { run: (args: never, ctx: never) => unknown }, args: Json) => {
    const r = (await Promise.resolve(t.run(args as never, { call, disk: localDisk, where: project } as never)).catch((e: Error) => ({ content: [{ type: "text", text: e.message }], isError: true }))) as Out;
    return { text: r.content.map((c) => c.text || "").join("\n"), isError: !!r.isError };
  };
  const save = (name: string, files: Files) => fs.writeFileSync(path.join(project, name), zipOf(files));
  save("poll.relic", out);
  save("plan.relic", dout);
  save("health.relic", gout);
  const a1 = await run(writeTool, { path: "poll.relic" });
  check(!a1.isError && /Made the artifact "[0-9a-f-]{36}"/.test(a1.text) && (await page(idIn(a1.text))).title === "Lunch poll" && /rows\.json's 2 rows/.test(a1.text) && /2 comments/.test(a1.text), "an agent makes one from a .relic, named by its manifest", a1.text);
  const a2 = await run(writeTool, { path: "plan.relic" });
  check(!a2.isError && /Made the doc "[0-9a-f-]{36}", with its 2 tabs and 2 comments/.test(a2.text) && /ab_note_write/.test(a2.text), "a doc from a doc's", a2.text);
  const a3 = await run(bringTool, { path: "health.relic" });
  check(!a3.isError && /Imported it as the dashboard "[0-9a-f-]{36}"/.test(a3.text) && /no globe widget/.test(a3.text), "and a dashboard from a grid's", a3.text);
  fs.writeFileSync(path.join(project, "bare.html"), "<!doctype html><title>x</title>");
  check((await run(writeTool, { path: "bare.html" })).isError, "one with no name of its own still needs a title");
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
} finally {
  server.kill();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
