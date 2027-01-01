#!/usr/bin/env node
// What each flow's runs came to, in words (plugin/shared/run-words.ts, server/api/flow-results.ts), and the Flows list that
// shows them: the last thing a flow found and when, the runs since with nothing new, why one failed, and an open flow's
// runs a day at a time, in Chrome. Nothing here uses a person's agentbook.
import assert from "node:assert/strict";
import path from "node:path";
import { daysOf } from "../web/views/flows/words.ts";
import { saysNothing, sentence, whyFailed, without, withoutName, type RunKind, type RunLine } from "../plugin/shared/run-words.ts";
import { check, start, until } from "./harness-chrome.ts";
import { closeSql, sql } from "./harness-sql.ts";

const same = (got: unknown, want: unknown, label: string) => {
  let ok = true;
  try { assert.deepEqual(got, want); } catch { ok = false; }
  check(ok, label, JSON.stringify(got));
};

same([
  whyFailed("claude: You've hit your monthly spend limit · raise it at claude.ai/settings/usage").text,
  whyFailed("You've hit your limit · resets 4pm").text,
  whyFailed("Error: usage limit reached", "Codex").text,
  whyFailed("OAuth session expired and could not be refreshed").text,
  whyFailed("brick-3 is off, so it didn't run."),
  whyFailed("It took longer than 60 s.").text,
  whyFailed("TypeError: x is not a function\n    at run (code.js:3)").text,
  whyFailed("").text,
], [
  "Claude reached the monthly spend limit", "Claude reached the usage limit", "Codex reached the usage limit", "Claude’s sign-in expired",
  { text: "brick-3 was off", missed: true }, "Took longer than 60 s", "TypeError: x is not a function", "No reason given",
], "an error reads as why, and a machine that was off is a missed run");
same([
  without("21 stars, 3 listings (1 source failed)", "partial: Reddit: HTTP 429 | retried twice"), without("21 stars (2 sources failed)"), without("21 stars", "done"),
  withoutName("AI answers, week of Dec 28: 3 of 16 mention agentbook", "AI answers"), withoutName("Shipped: the new list", "AI answers"),
  sentence("The list is live on both Macs. I also tidied the tests."), saysNothing("Nothing to do on this run."), saysNothing("Nothing beats a good list"),
], [
  { text: "21 stars, 3 listings", missing: "Reddit (429)" }, { text: "21 stars", missing: "2 sources failed" }, { text: "21 stars" },
  "3 of 16 mention agentbook", "Shipped: the new list", "The list is live on both Macs.", true, false,
], "a result keeps what was found: what's missing, the flow's name and the rest of a long reply come off");

const noon = new Date();
noon.setHours(12, 0, 0, 0);
// `days` before today, at an hour of that day.
const when = (days: number, hour: number) => {
  const d = new Date(noon);
  d.setDate(d.getDate() - days);
  d.setHours(hour);
  return d.toISOString();
};
{
  const run = (kind: RunKind, days: number, hour: number, text?: string): RunLine => ({ id: `${days}-${hour}`, at: when(days, hour), kind, ...(text ? { text } : {}) });
  const { days, left } = daysOf([
    run("quiet", 0, 9), run("quiet", 0, 7), run("new", 0, 6, "e"),
    run("new", 1, 20, "d"), run("new", 1, 18, "d"), run("new", 1, 16, "c"), run("new", 1, 14, "b"), run("new", 1, 12, "a"), run("new", 1, 10, "z"), run("failed", 1, 8, "Down"), run("failed", 1, 7, "Down"), run("missed", 1, 6, "desk was off"),
    run("quiet", 2, 9),
  ], "0-6", 2);
  same(days.map((d) => d.items.map((i) => [i.run.kind, i.run.text, i.n, i.times?.map((t) => t.id), i.also])), [
    [["quiet", undefined, 2, ["0-7", "0-9"], undefined]],
    [["new", "d", 2, ["1-18", "1-20"], undefined], ["new", "c", 1, ["1-16"], undefined], ["new", "b", 1, ["1-14"], undefined], ["new", "a", 2, ["1-10", "1-12"], true], ["failed", "Down", 2, undefined, undefined], ["missed", "desk was off", 1, undefined, undefined]],
  ], "a day has what was found, the rest of a busy day by time, what failed once with how often, and the quiet runs by time, without the one its row shows");
  check(left === 1, "and says how many runs are on earlier days", String(left));
}

const app = await start("flow-results", 7100, 20, () => ({ AGENTBOOK_MACHINE: "desk", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_ROUTINES_TICK_MS: "300" }));
const { req, cookie, openTab } = app;
const get = (p: string) => req("GET", p, { cookie });
const post = (p: string, body: object) => req("POST", p, { cookie, body });
try {
  const make = async (name: string, code: string) => {
    const r = await post("/api/routines", { kind: "code", name, code, schedule: "manual", flows: true, target: "desk" });
    assert.ok(r.id, JSON.stringify(r).slice(0, 400));
    return String(r.id);
  };
  const run = async (id: string) => {
    await post(`/api/routines/${id}/run`, {});
    assert.ok(await until(async () => (await get(`/api/routines/${id}`)).runs?.length), "a run");
  };
  const stars = await make("Star count", 'export default () => ({ summary: "21 stars" })');
  const feed = await make("Release feed", 'export default () => { throw new Error("The feed is down") }');
  const links = await make("Link check", 'export default () => ({ summary: "No broken links" })');
  await run(stars);
  await run(feed);

  // Older runs of the first, beside the real one.
  const db = sql(path.join(app.HOME, "storage.db"));
  const scope = (await until(async () => db.prepare("select scope from routine_runs where routine=? limit 1").get(stars)?.scope)) as string;
  const put = db.prepare("insert into routine_runs(scope,id,routine,ord,data) values (?,?,?,(select max(ord)+1 from routine_runs),?)");
  const limit = { ok: false, error: "claude: You've hit your monthly spend limit" };
  const older: [number, number, object][] = [
    [3, 9, { summary: "19 stars" }], [2, 7, { summary: "20 stars" }], [2, 8, limit], [2, 9, limit], [2, 11, { summary: "20 stars" }],
    [1, 10, { summary: "21 stars", log: "partial: Reddit: HTTP 404 | skipped" }], [1, 11, { summary: "21 stars" }], [1, 12, { summary: "21 stars" }],
  ];
  for (const [days, hour, more] of older) {
    const id = `old-${days}-${hour}`;
    put.run(scope, id, stars, JSON.stringify({ id, routine: stars, at: when(days, hour), why: "manual", ok: true, ms: 1, v: 1, ...more }));
  }
  const res = (await get("/api/flow-results")).flows;
  const s = res[`rt:${stars}`];
  same([s.result.text, s.result.missing, s.result.id, s.last.kind, s.quiet, s.runs, s.week.n, s.week.why, s.week.since], ["21 stars", "Reddit (404)", "old-1-10", "quiet", 3, 9, 2, ["Claude reached the monthly spend limit"], when(2, 11)], "a flow's result is the last thing it found, with the quiet runs since and what failed this week");
  check(res[`rt:${feed}`].last.kind === "failed" && res[`rt:${feed}`].last.text === "The feed is down", "one that failed says why", JSON.stringify(res[`rt:${feed}`]));
  const out = await req("GET", "/api/flow-results");
  check(out.status === 401, "signed out, nobody reads them", String(out.status));

  const tab = await openTab();
  const row = (id: string) => `document.querySelector('.flow-entry[data-flow="rt:${id}"]')`;
  const says = (id: string) => tab.js(`${row(id)}?.innerText.replace(/\\s+/g, " ")`);
  await tab.go("#/flows");
  check(await until(async () => /^Star count Code 21 stars Yesterday 10:00\s?Without Reddit \(404\)\s?Nothing new in 3 runs since/.test(String(await says(stars)).replace(/ · /g, " "))), "the row has the last result and that result's date, then the runs with nothing new since", String(await says(stars)));
  check((await tab.js('[...document.querySelectorAll(".flow-entry .flow-title")].map((x) => x.innerText).join()')) === "Release feed,Star count,Link check", "a flow whose last run failed is on top, and one that never ran is last", String(await tab.js('[...document.querySelectorAll(".flow-entry .flow-title")].map((x) => x.innerText).join()')));
  check(/Failed: The feed is down/.test(String(await says(feed))) && /No runs yet/.test(String(await tab.js('document.querySelectorAll(".flow-entry")[2].innerText'))), "with why", String(await says(feed)));
  await tab.click(`.flow-entry[data-flow="rt:${stars}"] .fw-more`);
  const days = () => tab.js(`JSON.stringify([...${row(stars)}.querySelectorAll(".fw-day")].map((d) => [...d.querySelectorAll("p")].map((p) => p.innerText.replace(/\\s+/g, " "))))`);
  check(await until(async () => {
    const [now, yesterday, before, first] = JSON.parse(String(await days()));
    return /^Nothing new at \d\d:\d\d$/.test(now[0]) && yesterday.join() === "Nothing new at 11:00, 12:00" && before.join("|") === "20 stars 07:00|Failed 2 times: Claude reached the monthly spend limit|Nothing new at 11:00" && first.join() === "19 stars 09:00";
  }), "open, the flow lists the runs that found nothing new by time, next to what was found and what failed", String(await days()));
  check((await tab.js(`[...${row(stars)}.querySelectorAll(".fw-when a")].map((a) => a.hash).filter((h) => h.includes("old-1-")).length`)) === 2, "each of them a link to that run", String(await tab.js(`[...${row(stars)}.querySelectorAll(".fw-day a")].map((a) => a.hash).join(" ")`)));
  check(await tab.js(`${row(stars)}.querySelector(".fw-foot").innerText.includes("All 9 runs")`), "and the rest are behind All 9 runs");
  await tab.shot("flow-list-open");
  await tab.click(".fw-chip--failed");
  check(await until(async () => /Failed 2 times: Claude reached the monthly spend limit .*Works since/.test(String(await says(stars)))), "Failed this week says how often, why, and when the flow worked again", String(await says(stars)));
  await tab.click(".fw-chip--all");

  await tab.click(".fw-find input");
  await tab.type("release");
  check(await until(() => tab.js('document.querySelectorAll(".flow-entry").length === 1')), "Search finds a flow by name");
  await tab.type(" nothing");
  check(await until(async () => String(await tab.js('document.querySelector(".fw").innerText')).includes("No flows match.")), "and says when none match");

  const phone = await openTab(cookie, 390, 844);
  await phone.go("#/flows");
  assert.ok(await until(() => phone.js('document.querySelectorAll(".flow-entry").length === 3')));
  await phone.click(`.flow-entry[data-flow="rt:${stars}"] .fw-more`);
  check(await until(() => phone.js(`!!${row(stars)}.querySelector(".fw-day") && document.documentElement.scrollWidth <= innerWidth`)), "an open flow fits on a phone");
  await phone.shot("flow-list-open-phone");

  // A run that comes in shows by itself.
  await tab.go("#/flows");
  assert.ok(await until(() => tab.js('document.querySelectorAll(".flow-entry").length === 3')));
  await run(links);
  check(await until(async () => /No broken links Today/.test(String(await says(links)))), "a run that ends shows on the list without a reload", String(await says(links)));

  // One that's running, with the step it's at, and stopped from the list.
  const draft = { name: "Nightly build", start: "build", steps: [
    { id: "build", name: "Build", harness: "code", script: { code: 'export default async () => { await new Promise((r) => setTimeout(r, 20000)); return { summary: "built", output: true } }', reach: { tools: [], commands: [] } }, to: [{ stage: "check" }] },
    { id: "check", name: "Check", harness: "code", script: { code: 'export default () => ({ summary: "checked", output: true })', reach: { tools: [], commands: [] } }, to: [{ stage: "end" }] },
  ] };
  const nightly = await post("/api/routines", { name: draft.name, flows: true, schedule: "manual", feed: false, flow: { machine: "desk", draft } });
  assert.ok(nightly.id, JSON.stringify(nightly).slice(0, 400));
  await post(`/api/routines/${nightly.id}/run`, {});
  const going = () => tab.js(`document.querySelector('.fw section[aria-label="Running"]')?.innerText.replace(/\\s+/g, " ")`);
  check(await until(async () => /^Running 1 Nightly build .*Step 1 of 2: Build/.test(String(await going()))), "a flow that's running says which step it's at", String(await going()));
  check(/First run On demand$/.test(String(await says(nightly.id))), "and has no result yet", String(await says(nightly.id)));
  await tab.shot("flow-list-running");
  check(!!(await tab.click('.fw section[aria-label="Running"] .fw-stop')) && await until(async () => !(await going()) && /Stopped/.test(String(await says(nightly.id)))), "and stops from there", `${await going()} / ${await says(nightly.id)}`);
  check(!app.errors.length, "no errors on the page", JSON.stringify(app.errors).slice(0, 600));
} catch (e) {
  check(false, "the Flows list in Chrome", String((e as Error).stack).slice(0, 900));
}
closeSql();
await app.end();
