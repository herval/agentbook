#!/usr/bin/env node
// A dashboard with a layout of its own (plugin/shared/dash-page.ts): what its dashboard.json may say, and what a
// filter may be; its queries asked of a stand-in Datadog as its owner's, for whoever sees it; and its page in a real
// browser (web/dash/main.ts): drawn from a query, a CSV, rows kept on it and an answer saved from claude.ai, with a
// value worked out from them, filters kept in the address, Sources beside it, and a query that fails.
// Run: node test/dash-page.ts   (needs Chrome: CHROME=<path>)

import { dashPageProblem, dashSays, datasetAsk, rangeParam, rowsFrom } from "../plugin/shared/dash-page.ts";
import type { DashSays } from "../plugin/shared/dash-page.ts";
import { paramFrom, ruleAllows, ruleProblem } from "../plugin/shared/filter-rules.ts";
import { read } from "../web/dash/read.ts";
import { csvFrom, rowsIn } from "../web/dash/rows.ts";
import guide from "../plugin/cli/tools/artifact-guide.ts";
import { startDatadog } from "./fake-datadog.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { isUuid } from "../plugin/shared/ids.ts";

/* ---------- what it may say, on its own ---------- */

const says = (d: object) => dashSays(JSON.stringify(d));
const wrong = (d: object) => (says(d) as { error?: string }).error || "";
const QUERY = { kind: "query", source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{env:$env, service:$service} by {service}", rules: { env: { enum: ["prod", "staging"] }, service: { items: { pattern: "[a-z-]{1,40}" }, maxItems: 4 } } };
const P = { env: "prod", service: [] as string[], range: "7d" };
check(!wrong({ params: P, datasets: { slow: { title: "Slow", source: QUERY } } }), "a query whose filters have rules and values to begin with is fine", wrong({ params: P, datasets: { slow: { title: "Slow", source: QUERY } } }));
check(/source\.rules\.service says what it may be/.test(wrong({ params: P, datasets: { slow: { source: { ...QUERY, rules: { env: QUERY.rules.env } } } } })) && /source\.rules\.env says/.test(wrong({ params: P, datasets: { slow: { source: { ...QUERY, rules: { ...QUERY.rules, env: { description: "any" } } } } } })), "a filter in a query with no rule, or a rule that limits nothing, isn't");
check(/params\.service gives/.test(wrong({ params: { env: "prod" }, datasets: { slow: { source: QUERY } } })) && /doesn't allow/.test(wrong({ params: { ...P, env: "dev" }, datasets: { slow: { source: QUERY } } })), "nor is one with no value to begin with, or one its rule doesn't allow");
check(/page id and a widget id/.test(wrong({ datasets: { bad: { source: { kind: "widget", page: "tracker" } } } })), "a maintained dataset must identify one page and widget");
check(/isn't JSON/.test((dashSays("{") as { error: string }).error) && /kind is query, widget, file, store or call/.test(wrong({ datasets: { x: { source: { kind: "sql" } } } })) && /can't be a dataset's name/.test(wrong({ datasets: { "a b": { source: QUERY } } })) && /params\.range is a time range/.test(wrong({ params: { ...P, range: "soon" }, datasets: { slow: { source: QUERY } } })), "what can't be read says where and why");
check(/names data\/x\.csv, which isn't in its files/.test(dashPageProblem(JSON.stringify({ datasets: { x: { source: { kind: "file", path: "data/x.csv" } } } }), ["index.html"]) || "") && /has an index\.html/.test(dashPageProblem('{"datasets":{}}', ["dashboard.json"]) || ""), "its files have to be there");
check(ruleAllows({ pattern: "[a-z]+" }, "ab") && !ruleAllows({ pattern: "[a-z]+" }, "ab1") && !ruleAllows({ pattern: "a|b" }, "ax") && ruleAllows({ type: "integer", minimum: 1, maximum: 30 }, 7) && !ruleAllows({ type: "integer", minimum: 1 }, 1.5) && !ruleAllows({ type: "number", maximum: 9 }, "3") && !ruleAllows({ enum: ["a"] }, ["a"]) && ruleAllows({ items: { enum: ["a", "b"] } }, ["a"]) && !ruleAllows({ items: { enum: ["a"] }, minItems: 1 }, []), "a rule's pattern is the whole value's, its numbers are numbers, and a list is one only where it says");
check(/can't be read/.test(ruleProblem({ pattern: "(" }) || "") && /has no "max"/.test(ruleProblem({ max: 3 }) || "") && /repeats/.test(ruleProblem({ pattern: "(a+)+b" }) || ""), "a rule that can't be one says so");
check(paramFrom("a\nb") === undefined && paramFrom({}) === undefined && JSON.stringify(paramFrom(["a", 1])) === '["a",1]' && rangeParam("7d")?.range === "7d" && rangeParam("2026-01-01/2026-02-01")?.to === "2026-02-01" && !rangeParam("x/y"), "a filter is a line of text, a number, yes or no, or a list of those");
{
  const s = says({ params: P, datasets: { slow: { source: QUERY } } }) as DashSays;
  const a = datasetAsk(s, "slow", { service: ["core-api"], env: "staging", range: "24h", other: 1 });
  check(JSON.stringify(a.vars) === '{"env":"staging","service":["core-api"]}' && a.view.range === "24h" && !("rules" in a.query), "a dataset is asked with its own filters and the range", JSON.stringify(a));
  check(datasetAsk(s, "slow").vars.service === "*", "a filter with nothing picked is all of them");
  let threw = "";
  try {
    datasetAsk(s, "slow", { service: ["core-api} OR env:*"] });
  } catch (e) {
    threw = (e as Error).message;
  }
  check(/isn't allowed for service/.test(threw), "a value its rule doesn't allow never reaches the query", threw);
  const r = rowsFrom([{ name: "core-api", labels: { service: "core-api" }, unit: "ms", time: [0, 60e3], values: [1, null] }]);
  check(JSON.stringify(r) === '{"columns":["time","name","service","value"],"rows":[{"time":"1970-01-01T00:00:00.000Z","name":"core-api","service":"core-api","value":1},{"time":"1970-01-01T00:01:00.000Z","name":"core-api","service":"core-api","value":null}],"units":{"value":"ms"}}', "a series is a row for each time, with its labels", JSON.stringify(r));
}
const csv = csvFrom('\ufeffregion,"who, where",n\r\nEU,"Ana ""A""",3\r\nUS,,4\r\n');
check(JSON.stringify(csv) === '{"columns":["region","who, where","n"],"rows":[{"region":"EU","who, where":"Ana \\"A\\"","n":"3"},{"region":"US","who, where":null,"n":"4"}]}' && csvFrom("a;b\n1;2").rows[0].b === "2", "a CSV's quotes, empty cells and separator are read", JSON.stringify(csv));
check(rowsIn({ rows: [[1, 2]], columns: [{ name: "a" }, { name: "b" }] })?.rows[0].b === 2 && rowsIn({ results: [{ a: { x: 1 } }] })?.rows[0].a === '{"x":1}' && rowsIn({ hello: 1 }) === null && rowsIn("x") === null && rowsIn([])?.rows.length === 0, "an answer is rows where it holds some, and something else where it doesn't");
{
  const bq = await read.bigquery({ schema: { fields: [{ name: "day", type: "DATE" }, { name: "n", type: "INTEGER" }, { name: "big", type: "INTEGER" }] }, rows: [{ f: [{ v: "2026-11-01" }, { v: "12" }, { v: "9007199254740993" }] }], pageToken: "x" });
  const sn = await read.snowflake({ resultSetMetaData: { numRows: 1, rowType: [{ name: "N", type: "fixed" }, { name: "OK", type: "boolean" }] }, data: [["3.5", "true"]] });
  const db = await read.databricks({ manifest: { schema: { columns: [{ name: "n", type_name: "BIGINT" }] } }, result: { data_array: [["7"]] } });
  const sh = await read.sheet({ values: [["Report"], ["who", "n"], ["Ana", 3], ["", ""]] }, { columns: ["n", "who"] });
  check(bq.rows[0].n === 12 && bq.rows[0].big === "9007199254740993" && bq.truncated === true && sn.rows[0].N === 3.5 && sn.rows[0].OK === true && db.data[0].n === 7 && JSON.stringify(sh.rows) === '[{"n":3,"who":"Ana"}]', "a warehouse's answer is typed rows, a number that would lose digits kept as text", JSON.stringify([bq, sn, db, sh]));
}

// What agents are told to write is something it takes.
{
  const told = String(((await guide.run({ topic: "dashboard" }, {} as never)) as { content: { text: string }[] }).content[0].text);
  const json = /dashboard\.json:\n(\{[\s\S]*?\n\} \}|\{[\s\S]*?\} \} \} \})\n\n/.exec(told)?.[1] || "";
  check(json.length > 200 && dashPageProblem(json, ["index.html", "data/targets.csv"]) === null, "the guide's own example is a dashboard", dashPageProblem(json, ["index.html", "data/targets.csv"]) || json.slice(0, 80));
}

/* ---------- on an agentbook, with a Datadog ---------- */

const dd = await startDatadog();
process.env.AGENTBOOK_DATADOG_URL = dd.url;
process.env.AGENTBOOK_CONNECTOR_TICK_MS = "60000";
const t = await start("dash-page", 7530, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const DASH = {
  title: "Checkout",
  params: { env: "prod", service: [], range: "24h", region: "" },
  datasets: {
    slow: { title: "Response time", description: "p95 by service", source: QUERY },
    broken: { title: "Queue depth", source: { kind: "query", source: "datadog", lang: "metrics", text: "avg:no.such.metric{*}" } },
    other: { title: "Product analytics", source: { kind: "query", source: "posthog", lang: "hogql", text: "select 1" } },
    regions: { title: "Signups by region", source: { kind: "file", path: "data/regions.csv" }, fixed: true },
    stars: { title: "Stars", source: { kind: "widget", page: "tracker", widget: "stars" } },
    notes: { title: "Notes", source: { kind: "store", path: "notes" } },
    funnel: { title: "Funnel", source: { kind: "call", connector: "Warehouse", tool: "execute_sql", args: { query: "select 1" } }, saved: { path: "data/funnel.json", at: "2026-11-20T10:00:00.000Z" } },
    gone: { title: "Not saved", source: { kind: "call", connector: "Warehouse", tool: "execute_sql", args: {} } },
  },
};
const PAGE = `<h1 id="title">Checkout</h1>
<select class="dash-select" id="env"><option>prod</option><option>staging</option></select>
<p><b id="total" data-draw="total" data-source="total">—</b> signups</p>
<figure id="slow" data-draw="slow" data-source="slow"><div class="dash-skeleton" style="height:120px"></div></figure>
<p id="off" data-draw="off" data-source="broken"></p>
<p id="none" data-draw="none" data-source="other"></p>
<table data-draw="regions" data-source="regions" id="regions"><thead></thead></table>
<p id="stars" data-draw="stars" data-source="stars"></p>
<ul id="notes" data-draw="notes" data-source="notes"></ul>
<p id="funnel" data-draw="funnel" data-source="funnel"></p>
<p id="gone" data-draw="gone" data-source="gone"></p>
<div id="later" hidden><p id="hid" data-draw="hid" data-source="regions"></p></div>
<script>
const $ = (id) => document.getElementById(id);
window.runs = { slow: 0, data: 0 };
dash.loader("funnel", { description: "Steps in order", fn: async ({ answer, read, args }) => (await read.bigquery(answer)).rows.map((r) => ({ ...r, asked: args.query })) });
dash.calc("total", { title: "All signups", inputs: ["regions"], fn: (rows) => { const r = dash.params().region; return rows.filter((x) => !r || x.region === r).reduce((n, x) => n + Number(x.signups), 0); } });
dash.draw("stars", el => { const r = dash.data("stars"); el.textContent = r.status === "ok" ? r.data.value + " / " + r.data.series.join(",") : r.status; });
dash.draw("total", (el) => { const r = dash.data("total"); el.textContent = r.status === "ok" ? String(r.data) : r.message || "—"; });
dash.draw("slow", (el) => {
  runs.slow++;
  const { status, data } = dash.data("slow");
  if (status !== "ok") return;
  const width = el.clientWidth, height = 160;
  const by = d3.group(data, (d) => d.service);
  const x = d3.scaleTime(d3.extent(data, (d) => new Date(d.time)), [0, width]);
  const y = d3.scaleLinear([0, d3.max(data, (d) => d.value)], [height, 0]);
  el.replaceChildren();
  const svg = d3.select(el).append("svg").attr("width", width).attr("height", height);
  let i = 0;
  for (const [name, rows] of by) svg.append("path").attr("data-name", name).attr("fill", "none").attr("stroke", dash.colors[i++ % 8]).attr("d", d3.line((d) => x(new Date(d.time)), (d) => y(d.value))(rows));
});
</script>
<script src="app.js"></script>`;
const APP = `const $ = (id) => document.getElementById(id);
const say = (id) => (el) => { const r = dash.data(id); el.textContent = r.status + ":" + (r.message || JSON.stringify(r.data)); };
dash.draw("off", say("broken")); dash.draw("none", say("other")); dash.draw("funnel", say("funnel")); dash.draw("gone", say("gone")); dash.draw("hid", say("regions"));
dash.draw("regions", (el) => { const { data } = dash.data("regions"); el.innerHTML = "<thead><tr><th>Region</th><th data-source='total'>Signups</th></tr></thead><tbody>" + data.map((r) => "<tr data-row-key='" + r.region + "'><td>" + r.region + "</td><td class='n'>" + r.signups + "</td></tr>").join("") + "</tbody>"; });
dash.draw("notes", (el) => { el.replaceChildren(...dash.data("notes").data.map((r) => { const li = document.createElement("li"); li.textContent = r.id + ": " + r.text; return li; })); });
$("env").onchange = (e) => dash.setParams({ env: e.target.value });
dash.onData(() => { runs.data++; $("env").value = dash.params().env; });`;
const FILES = { "index.html": b64(PAGE), "app.js": b64(APP), "dashboard.json": b64(JSON.stringify(DASH)), "data/regions.csv": b64("region,signups\nEU,120\nUS,80\n"), "data/funnel.json": b64(JSON.stringify([{ type: "text", text: JSON.stringify({ result: { schema: { fields: [{ name: "step", type: "STRING" }, { name: "n", type: "INTEGER" }] }, rows: [{ f: [{ v: "cart" }, { v: "40" }] }] } }) }])) };
try {
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: alice, body: { act: "ask" } });
  await req("POST", "/api/people/alice/contact", { cookie, body: { act: "yes" } });
  const on = await req("POST", "/api/connectors", { cookie, body: { kind: "datadog", api_key: dd.apiKey, app_key: dd.appKey, settings: { site: "us5.datadoghq.com" } } });
  check(on.status === 200, "its owner has Datadog", on.text);

  const bad = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Wrong", files: { ...FILES, "dashboard.json": b64('{"datasets":{"x":{"source":{"kind":"query","source":"datadog","lang":"metrics","text":"x{env:$env}"}}}}') } } });
  check(bad.status === 400 && /dashboard\.json: datasets\.x: its query uses \$env/.test(bad.text), "a dashboard.json that can't run isn't saved, and says why", bad.text);
  const tracker = await req("POST", "/api/procs/box-1/pages", { body: { title: "Tracker", widgets: [
    { id: "stars", type: "metric", data: { value: 52, series: [48, 50, 52] } },
    { id: "secret", type: "note", data: { text: "Unbound text" } },
  ] } });
  check(isUuid(tracker.id), "an existing grid is available as a data source");
  DASH.datasets.stars.source.page = tracker.id;
  FILES["dashboard.json"] = b64(JSON.stringify(DASH));
  const made = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Checkout", files: FILES } });
  const id = made.id as string;
  check(made.status === 200 && !!id, "an agent makes a dashboard with a layout of its own", made.text);
  const use = async (args: object, as = cookie) => (await req("POST", `/api/pages/${id}/use`, { cookie: as, body: { op: "dash.query", args } })).value;
  const bound = await use({ id: "stars", page: "other", widget: "secret", params: { widget: "secret" } });
  check(bound.data?.value === 52 && bound.data.series.join() === "48,50,52" && !JSON.stringify(bound).includes("Unbound"), "only the widget named in the saved manifest is read, regardless of frame arguments", JSON.stringify(bound));
  const one = await use({ id: "slow", params: { service: ["core-api"] } });
  check(one.rows.length > 20 && one.rows.every((r: { service: string }) => r.service === "core-api") && one.source === "Datadog" && one.fresh_ms > 0 && /datadoghq/.test(one.link || ""), "its query is asked of Datadog, for the filters given", JSON.stringify(one).slice(0, 400));
  const before = dd.calls.length;
  check(/isn't allowed for env/.test((await use({ id: "slow", params: { env: "x} by {host" } })).error) && /no query called/.test((await use({ id: "regions" })).error) && /no query called/.test((await use({ id: "constructor" })).error) && dd.calls.length === before, "a filter outside its rule, and anything that isn't one of its queries, never reaches Datadog");
  check((await req("POST", `/api/pages/${id}/use`, { cookie: alice, body: { op: "dash.query", args: { id: "slow" } } })).status === 404, "someone who can't see it asks nothing");
  await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  const denied = await use({ id: "stars" }, alice);
  check(!denied.data && /unavailable/.test(denied.error), "sharing a layout grants no access to a private source");
  await req("POST", `/api/pages/${tracker.id}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  check((await use({ id: "stars" }, alice)).data?.value === 52, "a viewer who can read both dashboards can see the saved value");
  await req("POST", `/api/pages/${tracker.id}/contributors`, { cookie, body: { user: "alice", remove: true } });
  check(!(await use({ id: "stars" }, alice)).data, "revoking source access takes effect on the next request");
  const theirs = await use({ id: "slow", params: { service: ["core-api"] } }, alice);
  check(theirs.at === one.at && dd.calls.length === before, "someone who can gets the same answer, without asking again");
  check((await use({ id: "other" })).connect === "posthog", "a source its owner hasn't connected is said");
  await req("POST", `/api/pages/${id}/use`, { cookie, body: { op: "db.set", args: { path: "notes/n1", data: { text: "Deploy on Friday" } } } });

  /* ---------- in the browser ---------- */
  const tab = await t.openTab();
  await tab.go(`#/pages/${id}`);
  const f = (await t.frame(/api\/artifact/))!;
  const text = (sel: string) => f.js(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent`);
  check(await until(async () => Number(await f.js(`document.querySelectorAll("#slow path").length`)) === 4, 12000), "a chart is drawn from the query's rows, a line for each service", String(await f.js(`JSON.stringify([dash.data("slow"), document.getElementById("slow").outerHTML]).slice(0, 900)`)));
  check(await until(async () => (await text("#stars")) === "52 / 48,50,52", 5000), "the layout draws the saved metric and sparkline data");
  const radius = () => f.js('getComputedStyle(document.documentElement).getPropertyValue("--cds-radius").trim()');
  await req("POST", "/api/me/prefs", { cookie, body: { theme: "getaway" } });
  check(await until(async () => await radius() === "24px") && await text("#stars") === "52 / 48,50,52", "dashboard panels follow the theme while the chart stays open");
  await req("POST", "/api/me/prefs", { cookie, body: { theme: "original" } });
  check(await until(async () => await radius() === "10px"), "Original restores the dashboard defaults");
  await req("POST", "/api/procs/box-1/pages", { body: { page: tracker.id, widgets: [{ id: "stars", data: { value: 55, series: [50, 52, 55] } }] } });
  await f.js('dash.refresh("stars")');
  check(await until(async () => (await text("#stars")) === "55 / 50,52,55", 5000), "a layout follows the agent's update without rewriting the artifact");
  // A new editor can change the layout code. That must not let the editor read the
  // owner's private source through an already open layout, even in the owner's browser.
  const editor = await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "alice", role: "edit" } });
  await f.js('dash.refresh("stars")');
  check(editor.status === 200 && (await until(async () => (await text("#stars")) === "error" && await f.js('dash.data("stars").data.value === undefined'), 5000)), "adding a layout editor without source access clears the previous value even for the owner", editor.text);
  await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  await f.js('dash.refresh("stars")');
  check(await until(async () => (await text("#stars")) === "55 / 50,52,55", 5000), "the layout can draw the widget again once all editors can read the source");
  check((await text("#total")) === "200" && (await text("#regions tbody")) === "EU120US80", "a table from its CSV, and a number worked out from it", `${await text("#total")} ${await text("#regions")}`);
  check(await until(async () => (await text("#notes")) === "n1: Deploy on Friday", 6000), "rows kept on it", String(await text("#notes")));
  check((await text("#funnel")) === 'ok:[{"step":"cart","n":40,"asked":"select 1"}]', "an answer saved from claude.ai, read by the page's own loader", String(await text("#funnel")));
  check(/^error:.*no\.such\.metric/.test(String(await text("#off"))) && (await f.js(`document.getElementById("off").dataset.dashSourceState`)) === "error", "a query that fails says why where its number would be", String(await text("#off")));
  check(/^connect:.*posthog/.test(String(await text("#none"))) && /^connect:.*Warehouse on claude\.ai/.test(String(await text("#gone"))), "so do one whose source isn't connected, and a claude.ai call with no answer saved", `${await text("#none")} ${await text("#gone")}`);
  check((await text("#hid")) === "" && (await f.js(`document.getElementById("later").hidden = false; new Promise((r) => setTimeout(() => r(document.getElementById("hid").textContent.slice(0, 3)), 300))`)) === "ok:", "what's hidden is drawn once it shows");
  check((await f.js(`document.querySelector("#slow .dash-skeleton") === null && getComputedStyle(document.body).fontFamily.includes("Geist")`)) === true, "in agentbook's type, its placeholders gone");

  await f.js(`(() => { const s = document.getElementById("env"); s.value = "staging"; s.dispatchEvent(new Event("change")); })()`);
  check(await until(async () => dd.calls.some((c) => /env:staging/.test(JSON.stringify(c.body))), 6000), "a filter picked on the page asks again with it");
  check(await until(async () => String(await tab.js("location.hash")).includes("env=staging"), 4000), "and goes in the address", String(await tab.js("location.hash")));
  await f.js(`dash.setParams({ region: "EU", service: ["ledger"] })`);
  check(await until(async () => (await text("#total")) === "120", 4000), "a value that reads a filter is worked out again");
  check(await until(async () => Number(await f.js(`document.querySelectorAll("#slow path").length`)) === 1, 6000), "and the chart is of what's picked");
  const at = String(await tab.js("location.hash"));
  check(/region=EU/.test(at) && decodeURIComponent(at).includes('service=["ledger"]'), "each in the address", at);
  await tab.shot("dash-page");

  // Sources: opened over the dashboard, each with what it's asked and its rows.
  await tab.click(".ds-open");
  check(await until(async () => Number(await tab.js(`document.querySelectorAll(".ds-one").length`)) === 9, 4000), "Sources lists its datasets and what's worked out from them", String(await tab.js(`document.querySelector(".ds")?.innerText`)));
  check((await f.js(`document.documentElement.hasAttribute("data-dash-marks")`)) === true, "what they feed is outlined in it");
  await f.js(`document.querySelector("#slow path").dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  check(await until(async () => /avg:trace\.http\.request\.duration/.test(String(await tab.js(`document.querySelector(".ds-one.is-on .ds-code")?.textContent`))) && Number(await tab.js(`document.querySelectorAll(".ds-one.is-on .ds-rows tbody tr").length`)) > 5, 4000), "a click there opens the query behind it, with its rows", String(await tab.js(`document.querySelector(".ds-panel")?.innerText`)));
  await tab.shot("dash-page-sources");
  await f.js(`document.querySelector("#regions tbody td.n").dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  check(await until(async () => (await tab.js(`document.querySelector(".ds-one.is-on b")?.textContent`)) === "All signups", 4000), "in a table, the one its column is worked out by", String(await tab.js(`document.querySelector(".ds-one.is-on")?.innerText`)));
  await tab.click(".ds-panel h3 button");
  check((await f.js(`document.documentElement.hasAttribute("data-dash-marks")`)) === false, "closed, it's as it was");

  // A link with filters opens it at them; clearing them goes back.
  const tab2 = await t.openTab(alice, 390, 800);
  await tab2.go(at);
  const f2 = (await t.frame(/api\/artifact/, [f.id]))!;
  const text2 = (sel: string) => f2.js(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent`);
  check(await until(async () => (await text2("#total")) === "120" && Number(await f2.js(`document.querySelectorAll("#slow path").length`)) === 1, 12000), "a link with filters opens it at them, for someone else too", `${await text2("#total")} ${f2.url}`);
  check(await until(async () => (await text2("#notes")) === "n1: Deploy on Friday", 6000), "with the rows everyone reads", String(await text2("#notes")));
  await tab2.shot("dash-page-phone");
  await tab2.js(`[...document.querySelectorAll(".ds-strip button")].find((b) => /Clear filters/.test(b.textContent)).click()`);
  check((await until(async () => (await text2("#total")) === "200", 4000)) && !String(await tab2.js("location.hash")).includes("region"), "Clear filters puts them back");

  // A row changed shows, with no reload; a query asked again fails and keeps what it had.
  await req("POST", `/api/pages/${id}/use`, { cookie, body: { op: "db.set", args: { path: "notes/n2", data: { text: "And tell sales" } } } });
  check(await until(async () => (await text2("#notes")) === "n1: Deploy on Fridayn2: And tell sales", 6000), "a row added shows where it's open", String(await text2("#notes")));
  dd.set({ fail: "timeseries" });
  await f.js(`dash.setParams({ env: "prod", service: ["core-api"], range: "2d" })`);
  check(await until(async () => (await f.js(`document.getElementById("slow").dataset.dashSourceState`)) === "stale", 6000), "a query that fails when asked again keeps what it showed, marked as from before", String(await f.js(`JSON.stringify(dash.data("slow")).slice(-200)`)));
  dd.set({ fail: null });

  // It's a dashboard everywhere, and an older version of it asks what it asked then.
  await tab.go("#/artifacts?type=dashboard");
  check(await until(async () => String(await tab.js(`document.querySelector("main")?.innerText`)).includes("Checkout"), 6000), "Artifacts lists it under Dashboards");
  const next = { ...DASH, datasets: { ...DASH.datasets, slow: { ...DASH.datasets.slow, source: { ...QUERY, text: QUERY.text.replace("duration", "hits") } } } };
  const wrote = await req("POST", "/api/procs/box-1/artifacts", { body: { artifact: id, files: { ...FILES, "dashboard.json": b64(JSON.stringify(next)) } } });
  check(wrote.version === 2, "a change to a query is a version", wrote.text);
  const hits = await req("POST", `/api/pages/${id}/use`, { cookie, body: { op: "dash.query", args: { id: "slow" } } });
  const old = await req("POST", `/api/pages/${id}/use`, { cookie, body: { op: "dash.query", args: { id: "slow" }, v: 1 } });
  check(hits.value.rows[0].value !== old.value.rows[0].value, "each version asks its own");

  // A comment on one of its datasets, and a look at it.
  const said = await req("POST", `/api/pages/${id}/comments`, { cookie, body: { text: "Why the bump?", place: "slow" } });
  check(said.status === 200 && (await req("GET", `/api/pages/${id}`, { cookie })).comments?.[0]?.quote === "Response time", "a comment can be on one of its datasets", said.text);
  const look = await req("POST", "/api/procs/box-1/artifacts/check", { body: { artifact: id } });
  check(look.status === 200 && /dataset "broken" failed: .*no\.such\.metric/.test(look.text) && !/"slow" failed/.test(look.text), "an agent's look at it draws its numbers, and says which of its queries fail", String(look.text).slice(0, 900));

  // A grid of panels: a filter that's typed, by its rule, and a query two panels share.
  dd.set({ samples: (values) => values.map((v, i) => i === Math.floor(values.length / 2) ? null : v) });
  const grid = await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Grid", vars: [{ id: "service", label: "Service", rule: { pattern: "[a-z-]{2,30}", description: "a service's name" } }, { id: "floor", label: "Floor", rule: { type: "integer", minimum: 0, maximum: 500 }, default: "10", all: false }], datasets: { slow: { title: "Response times", query: { source: "datadog", lang: "metrics", text: "avg:trace.http.request.duration{service:$service} by {service}" } } }, panels: [
    { id: "service", type: "filter", title: "Site", data: { values: ["Docs", "Blog"] } },
    { id: "count", type: "metric", title: "Visits", data: { value: 60, series: [55, 60], per: { service: { Docs: { value: 17 } } } } },
    { id: "summary", type: "note", data: { text: "Today's highlights" } },
    { id: "a", type: "chart", title: "By service", query: { dataset: "slow" } },
    { id: "b", type: "metric", title: "Average", query: { dataset: "slow" }, thresholds: { warn: 100, bad: 800 } }] } });
  check(grid.created === true, "a grid of panels that share a query", grid.text);
  await tab.go(`#/pages/${grid.id}`);
  await until(() => tab.js(`document.querySelectorAll(".db-box").length === 2`));
  const type = async (i: number, value: string) => {
    await tab.js(`(() => { const e = document.querySelectorAll(".db-box")[${i}]; e.focus(); e.select(); })()`);
    await tab.type(value);
    await tab.key("Enter");
  };
  await type(0, "ledger");
  check((await until(async () => dd.calls.some((c) => /avg:trace\.http\.request\.duration\{service:ledger\}/.test(JSON.stringify(c.body))), 6000)) && /service=ledger/.test(String(await tab.js("location.hash"))), "what's typed in its filter is asked, and goes in the address", String(await tab.js("location.hash")));
  check(await tab.js(`!!document.querySelector('.pg-edit') && !!document.querySelector('a[href$="/routines"]') && !!document.querySelector('[data-wid=count] .or-spark') && !document.querySelector('[data-wid=count] .wg-tag')`), "edit, routines and saved sparklines are available without query filters tagging the cards");
  check(await until(() => tab.js(`(() => {
    const panel = document.querySelector('[data-wid=b]:not(.is-loading)');
    const metric = panel?.querySelector('.or-metric');
    const line = metric?.querySelector('.or-spark path')?.getAttribute('d');
    return metric?.querySelector('.or-unit')?.textContent === 'ms' && line?.match(/M/g)?.length === 2
      && metric.querySelector('.or-status[data-status=warn]')?.textContent.includes('over 100 ms')
      && panel.querySelector('h3')?.textContent === 'Average' && !metric.querySelector('.or-label')
      && document.querySelectorAll('[data-wid=count] .or-metric').length === 1;
  })()`), 5000), "saved and query metrics use Open Relics with one title, unit, threshold and gaps for missing data");
  await tab.click("[data-wid=service] .or-filter button:nth-child(2)");
  check(await until(() => tab.js(`location.hash.includes('service=ledger') && location.hash.includes('filter.service=Docs') && document.querySelector('[data-wid=count]').innerText.includes("17")`), 5000), "a local filter can share a name with a query variable without overriding either choice", String(await tab.js("location.hash")));
  const calls = () => tab.js("performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/panels')).length");
  const callsBefore = await calls();
  await req("POST", "/api/procs/box-1/dashboards", { body: { dashboard: grid.id, panels: [{ id: "summary", data: { text: "Updated highlights" } }] } });
  const refreshed = await until(() => tab.js(`document.querySelector('[data-wid=summary]')?.innerText.includes('Updated highlights')`), 5000);
  await sleep(1200);
  check(refreshed && callsBefore > 0 && (await calls()) === callsBefore, "updating a saved note doesn't refetch queries or reset the view");
  await tab.shot("dash-grid-typed");
  const plot = await tab.js(`(() => {
    const plot = document.querySelector('[data-wid=a] .or-chart-area[data-zoom]');
    if (!plot) return null;
    plot.scrollIntoView({ block: "center" });
    const r = plot.getBoundingClientRect();
    return { x: r.left, y: r.top + r.height / 2, width: r.width };
  })()`);
  check(!!plot, "the connector chart has a selectable time axis");
  if (plot) {
    const move = (type: string, fraction: number) => tab.cdp("Input.dispatchMouseEvent", {
      type, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1,
      x: plot.x + plot.width * fraction, y: plot.y,
    });
    await move("mousePressed", 0.25);
    await move("mouseMoved", 0.65);
    await move("mouseReleased", 0.65);
    check(await until(() => tab.js(`(() => {
      const params = new URLSearchParams(location.hash.split("?")[1]);
      return Number(params.get("to")) - Number(params.get("from")) >= 60000
        && params.get("service") === "ledger" && params.get("filter.service") === "Docs";
    })()`), 5000), "dragging a range updates the time window and preserves both kinds of filters", String(await tab.js("location.hash")));
  }
  await type(1, "900");
  check((await until(async () => /Floor is a whole number from 0 to 500, not .900/.test(String(await tab.js("document.body.innerText"))), 4000)) && !/floor/.test(String(await tab.js("location.hash"))), "what its rule doesn't let isn't, and says why", String(await tab.js("location.hash")));
  await tab.click(".pg-edit");
  check(await until(() => tab.js(`!!document.querySelector('.or-dash [data-p=summary] [aria-label^="Edit "]') && !!document.querySelector('.or-dash [data-p=a] .or-grip')`), 10000), "saved notes and query panels can be edited side by side");
  check(await until(() => tab.js(`document.querySelectorAll('[data-p=b] .or-metric .or-figure').length === 1`), 5000), "editing keeps a single Open Relics metric");
  await tab.click('.or-dash [data-p=a] .or-grip');
  await until(() => tab.js(`!!document.querySelector(".or-ui-pop")`), 3000);
  await tab.js(`[...document.querySelectorAll(".or-ui-pop button")].find((b) => b.textContent.trim() === "Move earlier")?.click()`);
  await tab.js(`[...document.querySelectorAll(".pg-head button")].find(b => b.textContent.includes("Save as v"))?.click()`);
  const moved = await until(async () => {
    const page = await req("GET", `/api/pages/${grid.id}`, { cookie });
    return page.widgets[2]?.id === "a" ? page : null;
  }, 4000);
  check(moved?.widgets[2].query?.dataset === "slow" && moved.widgets[3].data.text === "Updated highlights", "saving a move across a note keeps the query and the latest text");
  const brief = await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Daily brief", panels: [
    { id: "intro", type: "note", data: { text: "A long report. ".repeat(100) } },
    { id: "stars", type: "metric", title: "Stars", data: { value: 52, series: [47, 50, 52] } },
  ] } });
  const phone = await t.openTab(cookie, 390, 844);
  await phone.go(`#/pages/${brief.id}?full=1`);
  check(await until(() => phone.js(`!!document.querySelector('.or-expand[aria-expanded="false"]') && document.querySelector('[data-wid=stars] .or-spark')?.getBoundingClientRect().bottom < innerHeight`), 5000), "the first sparkline fits below a long briefing on a phone");
  const height = () => phone.js("document.querySelector('[data-wid=intro]').offsetHeight");
  const folded = await height();
  await phone.click(".or-expand");
  check(await until(async () => (await height()) > folded, 2500), "Read more reveals the whole briefing");
  await phone.click(".or-expand");
  check(await until(async () => (await height()) === folded, 2500), "Show less folds the note again");
  check(await phone.js(`!document.querySelector('.db-bar') && !performance.getEntriesByType('resource').some(e => e.name.endsWith('/panels'))`), "a dashboard with saved widgets alone needs no connector controls or requests");
  await phone.cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 780, deviceScaleFactor: 1, mobile: true });
  await phone.go(`#/pages/${grid.id}?full=1&service=ledger`);
  await until(() => phone.js(`!!document.querySelector('[data-wid=b] .or-spark')`), 5000);
  await phone.click('[data-wid=b] .pn-more');
  check(await phone.js(`(() => {
    const panel = document.querySelector('[data-wid=b]');
    const menu = panel?.querySelector('.pn-menu')?.getBoundingClientRect();
    const card = panel?.getBoundingClientRect();
    return !!menu && menu.left >= card.left && menu.right <= card.right && panel.scrollWidth <= panel.clientWidth + 1;
  })()`), "the live metric and menu fit a narrow phone card");
  check(!t.errors.length, "and nothing broke on agentbook's page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await dd.close();
  await sleep(100);
  await t.end();
}
