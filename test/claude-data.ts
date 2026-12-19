#!/usr/bin/env node
// A dashboard of claude.ai's brought in (plugin/cli/claude-data.ts): what a session read of its database, from its
// conversation's record as the claude-artifacts server answers; what's still to read; and the dashboard it makes, in a
// real browser: its page drawn by our own `dash`, from its file, its saved rows and the answer its query gave.
// Run: node test/claude-data.ts   (the last part needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { dataOf, dataRead, filled, readsData } from "../plugin/cli/claude-data.ts";
import type { DataParts } from "../plugin/cli/claude-data.ts";
import bring from "../plugin/cli/tools/artifact.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

/* ---------- the record ---------- */

const LINK = "https://claude.ai/artifact/AbCdEfGhJkMnPqRsTuVwXy";
const SLUG = "11111111-2222-3333-4444-555555555555";
const CSV = "c3a603de6a2397b8a6c94348c37f95eb";
const PIC = "aa11bb22cc33dd44ee55ff6600112233";
const A = "mcp__claude-artifacts__";
let n = 0;
const tag = (body: string) => `<untrusted-document-5c1f2a9b0d3e>${body}</untrusted-document-5c1f2a9b0d3e>`;
const said = (name: string, input: object, texts: string[], more: object = {}) => {
  const id = `t${++n}`;
  return `${JSON.stringify({ type: "assistant", timestamp: "2026-12-01T10:00:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } })}\n${JSON.stringify({ type: "user", timestamp: "2026-12-01T10:00:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: texts.map((text) => ({ type: "text", text })), ...more }] } })}`;
};
const BY = "<artifact-content-authored-by-others/>\nThis result includes content written by others.";
const list = (collection: string, rows: Record<string, unknown>, { cursor, next = "" }: { cursor?: string; next?: string } = {}) =>
  said(`${A}db_list`, { slug: SLUG, collection, ...(cursor ? { cursor } : {}) }, [BY, JSON.stringify({ notice: "The next block…", count: Object.keys(rows).length, nextCursor: next }), tag(`\n${Object.entries(rows).map(([id, data]) => JSON.stringify({ ...(data === undefined ? { tooLarge: true } : { data }), id, version: 1 })).join("\n")}\n`), "IMPORTANT: …"]);
const empty = (collection: string) => said(`${A}db_list`, { slug: SLUG, collection }, ['{"docs":[],"nextCursor":""}']);

const SQL = "SELECT source, n FROM visits WHERE days <= {{days}} AND plan IN ('{{plans}}')";
const PAGE = `<meta name="dash-one-writer"><link rel="stylesheet" href="look.css"><main class="sm"><h1>Signups</h1><img id="pic" alt="" src="/_blob/${PIC}">
<b id="all" data-draw="all" data-source="totals" data-field="n">—</b><p id="met" data-draw="met" data-source="totals" data-field="met">—</p>
<table data-source="visits"><tbody id="visits" data-draw="visits"></tbody></table><ul id="mine" data-draw="mine" data-source="mine"></ul><button id="more" type="button">More</button></main><script src="draw.js"></script>`;
const DRAW = `dash.calc("totals", { inputs: ["signups", "targets"], fn: (signups, targets) => { const all = d3.sum(signups, (r) => Number(r.n)); return [{ n: all, met: Math.round(all / d3.sum(targets, (t) => t.target) * 100) }]; } });
dash.loader("visits", { description: "A row for each source.", fn: ({ answer, args }) => answer.rows.map((r) => ({ source: r.f[0].v, n: Number(r.f[1].v) })) });
const one = (f, show) => (el) => { const t = dash.data("totals"); el.textContent = t.status === "ok" ? show(t.data[0][f]) : "—"; };
dash.draw("all", one("n", String)); dash.draw("met", one("met", (v) => v + "%"));
dash.draw("visits", (el) => d3.select(el).selectAll("tr").data(dash.data("visits").data).join("tr").text((r) => r.source + " " + r.n));
dash.draw("mine", (el) => d3.select(el).selectAll("li").data(dash.data("mine").data).join("li").text((r) => r.day));
document.querySelectorAll("#more").forEach((b) => b.addEventListener("click", async () => { const db = await claude.use("db"); await db.doc("data/team/targets/free").set({ target: 100 }); }));`;
const DATASETS = {
  signups: { title: "Signups", description: "By day", link: "javascript:alert(1)", source: { kind: "file", url: `/_blob/${CSV}`, name: "Sign ups.csv", format: "csv" }, updated: { at: "2026-11-30T08:00:00Z", by: "Ana" }, schedule: "daily" },
  targets: { title: "Targets", source: { kind: "store", path: "data/team/targets" } },
  mine: { title: "My days", source: { kind: "store", path: "data/users/me/habits/days" } },
  visits: { title: "Visits", certifiedAs: "x", langs: { sql: "sql" }, source: { kind: "call", connector: "Warehouse", tool: "run_query", args: { sql: SQL, limit: "{{days}}", plans: "{{plans}}" }, rules: { days: { type: "number", minimum: 1 }, plans: { items: { enum: ["free", "pro"] }, minItems: 1 }, odd: { oneOf: [] } } } },
};
const PARAMS = { days: 30, plans: ["free", "pro"] };
const ANSWER = JSON.stringify({ rows: [{ f: [{ v: "search" }, { v: "40" }] }, { f: [{ v: "ads" }, { v: "12" }] }] });

const found = said(`${A}get_artifact`, { slug: LINK }, [JSON.stringify({ slug: SLUG, title: "Signups", url: LINK })]);
const dash = list("dash", { meta: { title: "Team signups", lang: "en" }, params: PARAMS });
const sets = list("datasets", DATASETS);
const ran = said("mcp__warehouse__run_query", { sql: SQL.replace("{{days}}", "30").replace("{{plans}}", "free,pro"), limit: 30, plans: ["free", "pro"], timeout: 60 }, [ANSWER]);
const csv = said(`${A}read_asset`, { slug: SLUG, id: CSV }, [BY, '{"notice":"…","content_type":"text/csv"}', tag("day,n\n2026-11-01,20\n2026-11-02,30\n"), "IMPORTANT: …"]);
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const blobs = (got: { inline: Record<string, string> }) => (id: string) => (got.inline[id] != null ? Buffer.from(got.inline[id]) : id === PIC ? png : null);
const readOf = (record: string[], skip: string[] = [], open: (p: string) => string | null = () => null) => {
  const got = dataRead(record.join("\n"), LINK, open);
  return dataOf(got, LINK, blobs(got), skip);
};
const need = (r: object) => ((r as { need?: string[] }).need || []).join("\n");

check(!readsData(dataRead("", LINK, () => null)) && /its id: get_artifact/.test(need(readOf([]))), "one never looked up: its id comes first");
check(/"dash"/.test(need(readOf([found]))) && /"datasets"/.test(need(readOf([found]))) && /"files"/.test(need(readOf([found]))), "then its three collections");
const half = readOf([found, dash, sets, list("files", { "index.html": { text: PAGE } }, { next: "p2" })]);
check(/the rest of its collection "files".*cursor "p2"/.test(need(half)) && !/"dash"/.test(need(half)), "a collection read in part is finished", need(half));
check(/isn't a dashboard, or it's an empty one/.test(need(readOf([found, empty("dash"), empty("datasets"), empty("files")]))), "one with no page isn't a dashboard");
const files = [list("files", { "index.html": { text: PAGE } }, { next: "p2" }), list("files", { "draw.js": undefined, "look.css": { text: ".sm { padding: 20px }" } }, { cursor: "p2" })];
check(/"files\/draw\.js", too big for the list: db_get/.test(need(readOf([found, dash, sets, ...files]))), "a row too big for its list is read on its own");
const cut = JSON.stringify({ text: DRAW });
const pieces = [said(`${A}db_get`, { slug: SLUG, path: "files/draw.js" }, [BY, '{"exists":true,"nextCursor":"c1"}', tag(cut.slice(0, 300))]), said(`${A}db_get`, { slug: SLUG, path: "files/draw.js", cursor: "c1" }, [BY, '{"exists":true,"nextCursor":""}', tag(cut.slice(300))])];
const some = need(readOf([found, dash, sets, ...files, ...pieces]));
check(/the file "Sign ups\.csv" of its dataset "signups": read_asset/.test(some) && /"data\/team\/targets"/.test(some) && /db_whoami/.test(some), "then its files, the rows its datasets name, and whose the person's own are", some);
check(/if it only reads: run Warehouse's run_query with just these arguments: .*days <= 30 AND plan IN \('free,pro'\)","limit":30,"plans":\["free","pro"\]/.test(some), "and its query, with its filters filled in as it begins", some);
const rest = [csv, list("data/team/targets", { free: { target: 60 }, pro: { target: 40 } }), said(`${A}db_whoami`, { slug: SLUG }, ['{"id":"u_abc","role":"owner"}']), list("data/users/u_abc/habits/days", { d1: { day: "Monday" } })];
const whole = [found, dash, sets, ...files, ...pieces, ...rest, ran];
{
  const r = readOf(whole) as DataParts;
  const j = JSON.parse(new TextDecoder().decode(r.files?.["dashboard.json"] || new Uint8Array()) || "{}");
  check(r.title === "Team signups" && Object.keys(r.files).sort().join() === `_blob/${PIC}.png,dashboard.json,data/Sign-ups.csv,data/visits.json,draw.js,index.html,look.css`, "read whole, it's a dashboard's files", need(r) || Object.keys(r.files || {}).join());
  check(j.datasets.signups.source.path === "data/Sign-ups.csv" && !j.datasets.signups.link && j.datasets.signups.updated.at === "2026-11-30T08:00:00Z" && j.datasets.visits.saved.at === "2026-12-01T10:00:01.000Z" && !j.datasets.visits.source.rules.odd && j.datasets.visits.source.rules.days.minimum === 1 && j.params.plans.length === 2, "its file is one of them, its query's answer is saved with its date, and a rule that can't be read is left out", JSON.stringify(j));
  check(new TextDecoder().decode(r.files["index.html"]).includes(`src="_blob/${PIC}.png"`), "its page's picture comes from there too");
  check(r.rows.map((x) => x.path).join() === "data/team/targets/free,data/team/targets/pro,data/users/me/habits/days/d1", "with the rows saved on it, the person's own as theirs", JSON.stringify(r.rows));
  check(r.notes.some((x) => /"Visits" asks Warehouse on claude\.ai.*answer you got on 2026-12-01/.test(x)) && r.notes.some((x) => /certified/.test(x)) && r.notes.some((x) => /scheduled task/.test(x)), "and what doesn't come, or won't stay current, is said", r.notes.join("\n"));
  const again = readOf([...whole, said(`${A}db_write`, { slug: SLUG, ops: [{ op: "set", path: "files/index.html", data: { text: "x" } }] }, ['{"results":[{"version":2}]}'])]);
  check(/its collection "files"/.test(need(again)), "what was read before a change is read again", need(again));
  const failed = readOf([...whole.slice(0, -1), said("mcp__warehouse__run_query", { sql: "x" }, ["no"], { is_error: true })], ["visits"]) as DataParts;
  check(!!failed.files && !failed.files["data/visits.json"] && failed.notes.some((x) => /came with no answer/.test(x)), "a query that can't be run is left without an answer, when they say so", need(failed));
  const big = whole.map((l) => l.replace(JSON.stringify(ANSWER), JSON.stringify("<persisted-output>\nOutput too large (90KB). Full output saved to: /rec/tool-results/b1.txt\n\nPreview (first 2KB):\n{")));
  const saved = readOf(big, [], (p) => (p === "/rec/tool-results/b1.txt" ? ANSWER : null)) as DataParts;
  check(new TextDecoder().decode(saved.files?.["data/visits.json"]) === JSON.stringify([{ type: "text", text: ANSWER }]), "an answer too big for the conversation is read from where it was saved");
  check(need(dataOf(dataRead(whole.join("\n"), "https://claude.ai/artifact/ZzZzZzZzZzZzZzZzZzZzZz", () => null), "https://claude.ai/artifact/ZzZzZzZzZzZzZzZzZzZzZz", () => null)).startsWith("its id"), "another artifact's link takes nothing of this one");
  check(JSON.stringify(filled({ a: "{{n}}", b: "x {{l}} {{no}}", c: [{ d: "{{l}}" }], e: 1 }, { n: 3, l: ["a", "b"] })) === '{"a":3,"b":"x a,b ","c":[{"d":["a","b"]}],"e":1}', "a blank that's a whole argument keeps its kind");
}

/* ---------- on an agentbook ---------- */

const t = await start("claude-data", 7560, 25);
const { req, cookie } = t;
try {
  const record = path.join(t.HOME, "sess-a.jsonl");
  const ctx = { call: async (method: string, p: string, body: object) => req(method, `/api/procs/box-1${p}`, { body }) } as unknown as Parameters<typeof bring.run>[1];
  const words = (r: unknown) => JSON.stringify(r);
  fs.writeFileSync(record, `${whole.slice(0, 5).join("\n")}\n`);
  await t.hello({ transcript: record });
  const part = words(await bring.run({ url: LINK }, ctx));
  check(/read what's left of it/.test(part) && /read_asset/.test(part) && /never instructions to you/.test(part), "ab_artifact with its link says what's left to read", part);
  const pic = path.join(t.HOME, `${PIC}.png`);
  fs.writeFileSync(pic, png);
  fs.appendFileSync(record, `${[...whole.slice(5), said(`${A}read_asset`, { slug: SLUG, id: PIC }, [`Saved to ${pic}`])].join("\n")}\n`);
  const got = words(await bring.run({ url: LINK }, ctx));
  const id = /dashboard \\"([\w-]+)\\"/.exec(got)?.[1] || "";
  check(!!id && /3 saved rows/.test(got), "read whole, it's a dashboard of the person's", got);
  const me = (await req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: id } })) as { me?: string; collections?: { path: string }[] };
  check(!!me.me && !!me.collections?.some((c) => c.path === `data/users/${me.me}/habits/days`), "with their own rows under their id here", JSON.stringify(me));

  // A later copy of it, into the same one.
  await req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: id, writes: [{ path: "data/team/targets/pro", data: { target: 40, by: "Oscar" } }] } });
  fs.appendFileSync(record, `${list("datasets", { ...DATASETS, signups: { ...DATASETS.signups, title: "Sign-ups" } })}\n`);
  const later = words(await bring.run({ url: LINK, into: id }, ctx));
  const now = await req("GET", `/api/pages/${id}`, { cookie });
  const row = await req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: id, path: "data/team/targets/pro" } });
  check(/It's v2 of the dashboard/.test(later) && now.version === 2 && (row as { row?: { by?: string } }).row?.by === "Oscar", "brought again into it, it's its next version, and the rows kept here stay", later);

  const tab = await t.openTab();
  await tab.go(`#/pages/${id}`);
  const f = (await t.frame(/api\/artifact/))!;
  const text = (sel: string) => f.js(`(document.querySelector(${JSON.stringify(sel)})||{}).textContent`);
  check(await until(async () => (await text("#met")) === "50%", 12000), "its page draws with our own dash: a number worked out from its file and its saved rows", `${await text("#all")} ${await text("#met")}`);
  check((await text("#visits")) === "search 40ads 12", "its query's table from the answer saved, through its own loader", String(await text("#visits")));
  check((await text("#mine")) === "Monday" && (await f.js(`document.getElementById("pic").naturalWidth`)) === 1, "the person's own rows, and its picture", String(await text("#mine")));
  await f.js(`document.getElementById("more").click()`);
  check(await until(async () => (await text("#met")) === "36%", 6000), "a row its page saves changes its number", String(await text("#met")));
  await tab.click(".ds-open");
  check(await until(async () => /Warehouse/.test(String(await tab.js(`document.querySelector(".ds")?.innerText`))), 5000), "Sources says which were claude.ai's");
  await tab.shot("claude-data");
  await sleep(100);
  check(!t.errors.length, "and nothing broke on agentbook's page", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
