#!/usr/bin/env node
// Watchers (design/watchers.md): a routine, code or agent, that a GitHub or Linear question triggers. Each
// check works out what started and stopped matching and hands that to the routine: an agent routine starts a run for
// each new match; a code routine runs once with both lists as ctx.event, and does what its code says. A watcher
// does nothing of its own, Tasks included (the connectors' sync keeps Tasks). First the engine on its own
// (watching.ts), with a stand-in for a connector's query; then end to end, a real server against the stand-ins for
// GitHub and Linear: the sentence read into a setup, Test, an agent watcher's runs, and a code watcher an agent wrote.
// Run: node test/watchers.ts

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pull } from "./fake-gh-pulls.ts";
import { startGitHub } from "./fake-github.ts";
import { issue, startLinear } from "./fake-linear.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { applyRoutine, scheduleText } from "../plugin/shared/routines.ts";
import { checkFrom, githubAsks, linearFilter, watchFrom, watchPills } from "../plugin/shared/watch.ts";
import { checkItems, createWatching } from "../server/integrations/watching.ts";
import { okRefusal } from "../plugin/cli/signatures.ts";
import { digestOf, routineRunnable } from "../plugin/shared/signed.ts";
import { readSchedule, readSentence, refsOf } from "../server/watch-reader.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-watchers-")));
const PORT = testPort(5595, 40);
const TOKEN = "github_pat_oscar_watch_0123456789";
const LINEAR_KEY = "lin_api_watchers_0123456789";
const GH_FILE = path.join(HOME, "gh.json");
const PROJECT = path.join(HOME, "dev", "shop");
fs.mkdirSync(PROJECT, { recursive: true });
fs.mkdirSync(path.join(HOME, "claude"), { recursive: true });
fs.writeFileSync(path.join(HOME, "claude", ".claude.json"), JSON.stringify({ projects: { [PROJECT]: { hasTrustDialogAccepted: true } } }));

let failures = 0;
const check = (cond: unknown, label: string, detail?: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && detail !== undefined ? `\n      ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    const v = await fn();
    if (v || Date.now() > end) return v;
  }
};

// ---------- the words ----------
check(JSON.stringify(linearFilter("assignee:me state:todo,in-progress team:eng label:bug")) === JSON.stringify({ assignee: "me", states: ["unstarted", "started"], teams: ["ENG"], labels: ["bug"] }), "Linear's words read as its filter: Todo and In progress are its unstarted and started");
let threw = "";
try {
  linearFilter("assignee:me priority:urgent");
} catch (e) {
  threw = e.message;
}
check(/priority/.test(threw), "a word Linear's filter doesn't take is turned down, saying which", threw);
check(githubAsks("is:pr is:open review-requested:@me repo:acme/shop").reviews && githubAsks("is:issue assignee:@me").assigned, "a GitHub search says whether it's your reviews or what's assigned to you");
const pills = watchPills({ source: "github", query: "is:pr is:open repo:acme/shop label:bug archived:false", filter: { files: ["billing/"] }, ask: "looks risky" });
check(JSON.stringify(pills.map((p) => p.text)) === JSON.stringify(["GitHub", "open PRs", "acme/shop", "labeled bug", "change files under billing/", "that looks risky", "checked every 2 minutes"]), "a watch reads back as pills, in plain words", pills.map((p) => p.text));

// ---------- the reader, with no model ----------
const cat = {
  connectors: [{ id: "github", kind: "github", name: "GitHub", usable: true }],
  repos: ["acme/shop", "acme/api"],
  workspaces: [{ id: "w-shop", name: "shop", repo: "github.com/acme/shop", folders: [{ machine: "hub", path: "/dev/shop" }] }],
  agents: [{ id: "claude", name: "Claude", kind: "claude", machine: "hub", machine_id: "hub", online: true }],
  notes: [{ id: "n1", title: "Style guide" }],
  decider: false,
};
const a = await readSentence("Watch for PRs in shop that touch billing, and have Claude review them against our style guide", cat);
check(a.kind === "agent" && a.watch?.query.includes("repo:acme/shop") && a.watch.filter?.files?.[0] === "billing/" && a.agent?.agent === "claude" && /\[\[Style guide\]\]/.test(a.agent.prompt) && !a.blocked, "a sentence reads as a setup: its repo, its files, the agent that's yours and the note it names", a);
check(a.guessed.includes("agent.thread") && a.guessed.includes("watch.most_an_hour"), "what it didn't say is a guess, to show as one");
const b = await readSentence("Watch for PRs in acme/api that look risky, and add them to my Tasks", cat);
check(b.unsure.some((u) => u.why === "decider" && /look risky/.test(u.text)) && !b.watch?.ask && b.kind === "agent" && b.agent?.agent === "claude" && /Tasks/.test(b.agent.prompt) && b.guessed.includes("agent.agent"), "what to do is an agent's run in your words, even putting it on Tasks; who does it is a guess when you don't say; what needs a decider stays yellow", b);
const none = await readSentence("Watch for PRs in acme/api", cat);
check(none.unsure.some((u) => u.field === "agent.prompt") && !!none.blocked, "with nothing to do, it says so, and can't be turned on");
const c = await readSentence("Watch for PRs in nope-repo, and have Claude look", cat);
check(c.unsure.some((u) => u.why === "unknown" && u.field === "watch.repo") && !c.watch?.query.includes("nope"), "a repo the sign-in can't see is yellow, never a pill");
const d = await readSentence("starred emails", cat);
check(!!d.blocked && !d.watch, "with nothing that can watch it, it can't be turned on, and says why");
// ---------- a routine on a schedule, from the same box ----------
const sched = (t: string) => readSchedule(t)?.schedule ?? null;
check(sched("every weekday at 9") === "0 9 * * 1-5" && sched("hourly") === "1h" && sched("every 30 minutes") === "30m" && sched("every 2 hours") === "0 */2 * * *" && sched("Mondays at 10:30") === "30 10 * * 1" && sched("daily at 6pm") === "0 18 * * *" && sched("at noon") === "0 12 * * *" && sched("every one of them") === null, "the usual ways to say when read as schedules");
check(/didn't say what time/.test(readSchedule("every Friday")?.guess || "") && sched("every Friday") === "0 9 * * 5", "a day with no time runs at 09:00, as a guess");
check(sched("make x every two hours") === "0 */2 * * *" && sched("every other hour") === "0 */2 * * *" && sched("every couple of hours") === "0 */2 * * *" && sched("every half hour") === "30m" && sched("every other day") === "0 9 */2 * *" && sched("every 3 days at 7pm") === "0 19 */3 * *" && sched("twice a day") === "0 9,17 * * *" && sched("daily at 9 and 5") === "0 9,17 * * *" && sched("4 times a day") === "0 */6 * * *" && sched("on weekends at 10") === "0 10 * * 0,6" && sched("Mondays and Thursdays at 10:30") === "30 10 * * 1,4" && sched("every 2 hours on weekdays") === "0 */2 * * 1-5" && sched("monthly") === "0 9 1 * *", "and the other usual ways: numbers in words, every other, times a day, two times, weekends, several days, every so often on weekdays, monthly");
check(readSchedule("every day at 9, summarize Monday's PRs")?.schedule === "0 9 * * *" && readSchedule("every day at 9, summarize Monday's PRs")?.rest === "summarize Monday's PRs" && /You said a few/.test(readSchedule("every few hours")?.guess || ""), "a day the prompt is about isn't when it runs, and a few hours is a guess");
check(scheduleText({ kind: "cron", expr: "0 9,17 * * *" }) === "daily at 09:00 and 17:00" && scheduleText({ kind: "cron", expr: "0 */2 * * 1-5" }) === "every 2 hours on weekdays" && scheduleText({ kind: "cron", expr: "30 10 * * 1,4" }) === "Mondays and Thursdays at 10:30" && scheduleText({ kind: "cron", expr: "0 9 */2 * *" }) === "every 2 days at 09:00" && scheduleText({ kind: "cron", expr: "0 14 * * 1" }) === "Mondays at 14:00", "and each reads back in words, not as a cron");
const mx = await readSentence("Make a summary of what my agents did every 2 hours", cat);
check(mx.schedule === "0 */2 * * *" && !mx.watch && mx.agent?.prompt === "Make a summary of what my agents did." && !mx.blocked, "“Make x every 2 hours” is a routine every 2 hours, not a watcher", mx);
const rt = await readSentence("Every Monday at 10, have Claude summarize last week's merged PRs", cat);
check(rt.schedule === "0 10 * * 1" && !rt.watch && rt.agent?.agent === "claude" && /^Summarize last week's merged PRs/.test(rt.agent.prompt) && !rt.blocked && JSON.stringify(rt.when.map((p) => p.text)) === '["every Monday at 10:00"]', "a sentence that says when is a routine on that schedule, even when it mentions PRs", rt);
const noWhen = await readSentence("post a digest of my agents' work", cat);
check(!noWhen.schedule && !noWhen.watch && noWhen.unsure.some((u) => u.field === "schedule" && u.fixes.some((x) => x.set?.schedule === "0 9 * * 1-5")) && noWhen.blocked === "Say when it runs.", "one that says no when asks when, offering the usual times", noWhen.unsure);
const disk = await readSentence("Watch the disk space on hub and have Claude tell me when it falls below 20 GB", cat);
check(!disk.watch && disk.unsure.length === 1 && disk.unsure[0].field === "watch.source" && disk.unsure[0].fixes.some((x) => x.set?.write_check), "what GitHub and Linear can't say (disk space) is a check, which an agent writes: that's the one yellow part, and the fix it offers", disk.unsure);

// ---------- a check: what it is, what it returns, and its OK ----------
let bad = "";
try {
  watchFrom({ source: "check", query: "disk" });
} catch (e) {
  bad = e.message;
}
check(/needs its code/.test(bad), "a check watcher needs its code", bad);
const cw = watchFrom({ source: "check", query: "disk under 20 GB", check: { code: "export default async () => ({ matches: [] })", reach: { commands: ["df"] }, every: 5, machine: "hub" } });
check(cw.check?.every === 60 && cw.check.reach.commands[0] === "df" && cw.check.machine === "hub" && !cw.connector, "a check runs every minute at the most often, reaching only what it names, on the machine it names", cw);
check(JSON.stringify(watchPills(cw).map((p) => p.text)) === JSON.stringify(["a check", "disk under 20 GB", "on hub", "runs df", "checked every minute"]), "and reads back as pills", watchPills(cw).map((p) => p.text));
const got = checkItems({ matches: [{ id: "disk:/", title: "/ has 12 GB free", url: "javascript:alert(1)" }, { id: "disk:/", title: "again" }, { title: "no id" }, { id: 7, title: "seven", url: "https://example.com/7" }] });
check(got.length === 2 && got[0].url === "" && got[1].id === "7" && got[1].url === "https://example.com/7", "what a check returns is checked: each needs an id, once; only http(s) links", got);
bad = "";
try {
  checkItems({ widgets: [] });
} catch (e) {
  bad = e.message;
}
check(/matches/.test(bad), "a check that returns something else is told what to return", bad);
{
  const chk = checkFrom({ code: "export default async () => ({ matches: [] })", reach: { commands: ["df"] } });
  const env = { v: 1, kind: "routine.ok", rid: "disk", version: 1, name: "Disk", use: true, hash: digestOf(routineRunnable({ prompt: "Tell me." })), check: digestOf(routineRunnable(chk)) };
  const ok = { envelope: env, sig: { key: "k", data: "", sig: "" } };
  const mainWhy = okRefusal(ok, { rid: "disk", prompt: "Tell me." });
  const checkWhy = okRefusal(ok, { rid: "disk", code: chk.code, reach: chk.reach, check: true });
  const otherWhy = okRefusal(ok, { rid: "disk", code: "export default async () => ({ matches: [{ id: 1 }] })", reach: chk.reach, check: true });
  const notCheck = okRefusal(ok, { rid: "disk", code: chk.code, reach: chk.reach });
  check(!/isn't the (version|check)/.test(mainWhy || "") && !/isn't the (version|check)/.test(checkWhy || "") && /isn't the check its owner OK'd/.test(otherWhy || "") && /isn't the version/.test(notCheck || ""), "one OK covers a watcher and its check: a machine runs that check's code as the check, and nothing else under it", { mainWhy, checkWhy, otherWhy, notCheck });
  const inFolder = { ...ok, envelope: { ...env, root: "/work" } };
  const checkIn = okRefusal(inFolder, { rid: "disk", code: chk.code, reach: chk.reach, check: true });
  const agentOut = okRefusal(inFolder, { rid: "disk", prompt: "Tell me.", root: "/elsewhere" });
  check(!/somewhere/.test(checkIn || "") && /somewhere its owner didn't OK/.test(agentOut || ""), "the folder an OK names is where its agent works, which doesn't keep its check from running", { checkIn, agentOut });
}
const m = await readSentence("PRs waiting for my review", cat, async () => ({ when: "PRs in acme/api waiting for my review", then: "have Claude review it" }));
check(m.reader === "model" && m.watch?.query.includes("repo:acme/api") && m.watch.query.includes("review-requested:@me") && m.agent?.agent === "claude", "a model's reading goes through the same checks");

// ---------- what's picked from the box's @ list: exactly what it is, never a guess ----------
const cat2 = {
  ...cat,
  connectors: [...cat.connectors, { id: "lin", kind: "linear", name: "Linear", usable: true }],
  tools: [{ id: "slack", kind: "slack", name: "Slack" }],
  agents: [...cat.agents, { id: "claude-2", name: "Claude", kind: "claude", machine: "brick", machine_id: "brick", online: true }, { id: "codex", name: "Codex CLI", kind: "codex", machine: "brick", machine_id: "brick", online: false }],
  workspaces: [...cat.workspaces, { id: "w-api", name: "api service", repo: "github.com/acme/api", folders: [{ machine: "brick", path: "/dev/api" }] }],
  pages: [{ id: "weekly", title: "Weekly review" }],
};
const p1 = await readSentence("Every weekday at 9, have Codex CLI on brick summarize what merged", cat2, null, [{ text: "Codex CLI on brick", kind: "agent", id: "codex" }]);
check(p1.schedule === "0 9 * * 1-5" && p1.agent?.agent === "codex" && p1.agent.prompt === "Summarize what merged." && !p1.guessed.includes("agent.agent") && !p1.guessed.includes("agent.machine") && !p1.unsure.length, "an agent picked is who runs it, a name of more than one word and its machine included, and none of it is a guess", p1);
const p2 = await readSentence("Watch for PRs in api service, and have Claude on brick review them", cat2, null, [{ text: "api service", kind: "workspace", id: "w-api" }, { text: "Claude on brick", kind: "agent", id: "claude-2" }]);
check(p2.watch?.query.includes("repo:acme/api") && p2.agent?.agent === "claude-2" && p2.agent.workspace === "w-api" && p2.agent.root === "/dev/api" && !p2.guessed.includes("agent.workspace") && !p2.unsure.length && !p2.blocked, "a workspace picked is its repo to watch and where the runs start, and the agent picked is the one on that machine", p2);
const p3 = await readSentence("Watch acme/shop for anything labeled bug, and have Claude look", cat2, null, [{ text: "acme/shop", kind: "repo", id: "acme/shop" }]);
check(p3.watch?.source === "github" && /is:pr is:open/.test(p3.watch.query) && p3.watch.query.includes("repo:acme/shop") && p3.watch.query.includes("label:bug") && p3.guessed.includes("watch.what"), "a repo picked is watched on GitHub, its PRs a guess when you didn't say PRs or issues", p3);
const p4 = await readSentence("Watch Linear for issues assigned to me, and have Claude triage them", cat2, null, [{ text: "Linear", kind: "connector", id: "lin" }]);
check(p4.watch?.source === "linear" && p4.watch.connector === "lin", "a connector picked is the one watched with", p4.watch);
const p5 = await readSentence("Every Friday at 5pm, have Claude on hub update Weekly review following the Style guide, and post it to Slack", cat2, null, [{ text: "Claude on hub", kind: "agent", id: "claude" }, { text: "Weekly review", kind: "page", id: "weekly" }, { text: "Style guide", kind: "note", id: "n1" }, { text: "Slack", kind: "connector", id: "slack" }]);
check(p5.agent?.agent === "claude" && JSON.stringify(p5.links) === '[{"kind":"page","id":"weekly"}]' && /\[\[Style guide\]\]/.test(p5.agent.prompt) && /Weekly review/.test(p5.agent.prompt) && /Slack/.test(p5.agent.prompt), "a page picked is linked to it, a note is a link in its prompt, and another connector stays words of it", p5);
check(refsOf("have Claude review it", [{ text: "Claude", kind: "agent", id: "someone-elses" }, { text: "Codex", kind: "agent", id: "codex" }, { text: "Claude", kind: "page", id: "nope" }, { text: "Claude", kind: "thread", id: "weekly" }, "junk"], cat2).length === 0, "a pick that isn't the person's, whose words are gone, or that's of another kind, is dropped");

// ---------- the engine, on its own ----------
{
  const st = { routines: {}, routine_code: [], routine_runs: [], tasks: {}, workspaces: {} } as never as Parameters<typeof createWatching>[0]["state"];
  const commit = (op: Json) => {
    if (String(op.t).startsWith("routine.")) applyRoutine(st as never, op as never, new Date().toISOString());
    return op;
  };
  const conn = { id: "github", kind: "github", owner: "u1", name: "GitHub", api_key: "x", states: [], off: false } as never;
  const w = createWatching({ state: st, commit, log: () => {}, mine: () => [conn] });
  const item = (n: number) => ({ id: `I${n}`, key: `acme/shop#${n}`, title: `Item ${n}`, url: `https://github.com/acme/shop/pull/${n}`, state: "Open", state_type: "started", state_id: null, team: "acme/shop", updated: null, mine: true });
  let items = [item(1), item(2)];
  const kind = { query: async (_c, asks) => Object.fromEntries(asks.map((x) => [x.id, { items, total: items.length }])) } as never;
  const seen: { rid: string; started: string[]; stopped: string[] }[] = [];
  let busy = false;
  w.hooks.run = (r, _v, e) => (busy ? false : void seen.push({ rid: r.id, started: e.started.map((i) => i.key), stopped: e.stopped.map((i) => i.key) }));
  const make = (rid: string, watch: Json, kind = "agent") => {
    commit({ t: "routine.write", rid, kind, owner: "u1", page: null, by: null, name: rid, schedule: { kind: "watch" }, keeps: [], ...(kind === "agent" ? { prompt: "Look at it.", agent: "claude", root: "/dev/shop" } : { code: "export default async () => ({})", reach: { tools: [], commands: [] } }), watch });
    commit({ t: "routine.ok", rid, v: 1, use: true, by: null });
    commit({ t: "routine.on", rid, on: true });
  };
  const of = (rid: string) => seen.filter((x) => x.rid === rid).map((x) => `+${x.started.join(",")} -${x.stopped.join(",")}`);
  make("w", { source: "github", query: "is:pr is:open" });
  await w.check(conn, conn, kind, "u1");
  check(!seen.length, "a watcher's first check hands on nothing: what matches already was there");
  items = [...items, item(3)];
  await w.check(conn, conn, kind, "u1");
  check(JSON.stringify(of("w")) === '["+acme/shop#3 -"]', "then what starts matching is handed on, once", of("w"));
  await w.check(conn, conn, kind, "u1");
  check(of("w").length === 1, "and the same match isn't handed on again");
  items = items.filter((i) => i.id !== "I1");
  await w.check(conn, conn, kind, "u1");
  check(of("w")[1] === "+ -acme/shop#1", "what stops matching is handed on too", of("w"));
  busy = true;
  items = [...items, item(4)];
  await w.check(conn, conn, kind, "u1");
  busy = false;
  await w.check(conn, conn, kind, "u1");
  check(of("w")[2] === "+acme/shop#4 -" && of("w").length === 3, "a routine still busy with the last changes gets these at the next check", of("w"));
  make("code-w", { source: "github", query: "is:pr is:open", also_now: true }, "code");
  await w.check(conn, conn, kind, "u1");
  check(of("code-w")[0] === "+acme/shop#2,acme/shop#3,acme/shop#4 -", "one told to run on what matches now gets all of it at once", of("code-w"));
  commit({ t: "routine.run", rid: "code-w", run: { at: new Date().toISOString(), ms: 1, ok: true, why: "watch", v: 1 }, memo: { mine: 1 } });
  const kept = st.routines["code-w"].memo as Json;
  check(kept.mine === 1 && Object.keys(kept.watcher?.now || {}).length === 3, "a code watcher's run keeps its own memo, and the watcher's state stays beside it", kept);
  // A question: each item asked once, its answer kept until it changes.
  make("asks", { source: "github", query: "is:pr is:open", ask: "does it touch billing?", also_now: true });
  let asked = 0;
  w.hooks.decide = async (_u, _q, its) => (asked += its.length, Object.fromEntries(its.map((i) => [i.id, i.id === "I2"])));
  await w.check(conn, conn, kind, "u1");
  check(of("asks")[0] === "+acme/shop#2 -" && asked === 3, "a watcher with a question asks a decider about each, and hands on the yes", { seen: of("asks"), asked });
  await w.check(conn, conn, kind, "u1");
  check(asked === 3, "and doesn't ask again about what didn't change");
  w.hooks.decide = async () => {
    throw Object.assign(new Error("No decider is on."), { paused: true });
  };
  make("no-decider", { source: "github", query: "is:pr is:open", ask: "is it risky?" });
  await w.check(conn, conn, kind, "u1");
  check(/needs a decider/.test(w.statusOf("no-decider").paused || ""), "with no decider on, it pauses, saying so", w.statusOf("no-decider"));

  // A check: its code run on its machine when it's due (the probe), its matches compared like a connector's.
  let free = 50;
  const probes: string[] = [];
  w.hooks.probe = async (_u, watch, r, memo) => (probes.push(r?.id || "test"), { out: { matches: free < 20 ? [{ id: "disk:/", title: `/ has ${free} GB free` }] : [] }, memo: { seen: ((memo.seen as number) || 0) + 1 }, machine: "hub" });
  w.hooks.decide = undefined;
  make("disk", { source: "check", query: "disk under 20 GB", check: { code: "x", reach: { tools: [], commands: ["df"] }, every: 60 } });
  w.checkNow("disk");
  await sleep(20);
  check(probes.includes("disk") && !of("disk").length && w.statusOf("disk").count === 0, "a check runs as soon as it's on, and its first answer is noted", { probes, st: w.statusOf("disk") });
  free = 12;
  w.tick(Date.now() + 61e3);
  await sleep(20);
  check(of("disk")[0] === "+disk:/ -", "when it's due again it runs, and what started matching is handed on", of("disk"));
  w.tick(Date.now() + 1000);
  await sleep(20);
  check(probes.filter((x) => x === "disk").length === 2, "and it doesn't run before it's due");
  free = 30;
  w.tick(Date.now() + 200e3);
  await sleep(20);
  check(of("disk")[1] === "+ -disk:/" && ((st.routines["disk"].memo as Json).watcher.check.seen === 3), "what stops matching is handed on too, and the check keeps its own memo", { seen: of("disk"), memo: st.routines["disk"].memo });
  w.hooks.probe = async () => ({ error: "hub is off, so it wasn't checked." });
  w.checkNow("disk");
  await sleep(20);
  check(/hub is off/.test(w.statusOf("disk").error || "") && of("disk").length === 2, "a check that can't run says so, and changes nothing", w.statusOf("disk"));
}

// ---------- end to end ----------
const now = new Date().toISOString();
const gh = {
  tokens: { [TOKEN]: { login: "oscar", name: "Oscar", repos: ["acme/shop", "acme/api"] } },
  repos: {
    "acme/shop": {
      pushedAt: now,
      pulls: [
        pull({ repo: "acme/shop", number: 11, title: "Bill the cart", head: "bill", author: "maria", files: [["billing/cart.ts", 4, 1]], labels: ["bug"], requested: ["oscar"] }),
        pull({ repo: "acme/shop", number: 12, title: "Tidy the README", head: "readme", author: "maria", files: [["README.md", 2, 2]] }),
      ],
      issues: [{ id: "I_9", number: 9, title: "Cart total is off", assignees: ["oscar"], updatedAt: now }],
    },
    "acme/api": { pushedAt: now, pulls: [pull({ repo: "acme/api", number: 5, title: "Rate limits", head: "rl", author: "oscar" })] },
  },
};
fs.writeFileSync(GH_FILE, JSON.stringify(gh));
const site = await startGitHub({ ghFile: GH_FILE });
const linear = await startLinear({ key: LINEAR_KEY });
linear.issues.push(issue("ENG", 1, "Fix the login bug", { state: "todo", labels: ["bug"] }), issue("ENG", 2, "Ship the cart", { state: "doing" }), issue("OPS", 1, "Rotate the keys", { state: "todo" }));
const changeGh = (f: (g: typeof gh) => void) => {
  const g = JSON.parse(fs.readFileSync(GH_FILE, "utf8"));
  f(g);
  fs.writeFileSync(GH_FILE, JSON.stringify(g));
};

const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "hub", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), AGENTBOOK_GITHUB_API_URL: site.url, AGENTBOOK_LINEAR_URL: linear.url, AGENTBOOK_CONNECTOR_TICK_MS: "200", AGENTBOOK_CONNECTOR_MIN_EVERY: "1", AGENTBOOK_CHECK_TICK_MS: "200", AGENTBOOK_CHECK_MIN_EVERY: "1" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "GH_TOKEN", "GITHUB_TOKEN"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR, { recursive: true });
const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "inherit"] });

// `local`: as this machine's own sessions ask (no hub host).
function req(method: string, p: string, { cookie, body, local }: { cookie?: string; body?: unknown; local?: boolean } = {}) {
  return new Promise<Json>((resolve) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: { host: local ? `127.0.0.1:${PORT}` : `hub.example:${PORT}`, ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
      let text = "";
      res.on("data", (x) => (text += x));
      res.on("end", () => {
        let json: Json = {};
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, text, ...json });
      });
    });
    r.end(body ? JSON.stringify(body) : undefined);
  });
}

try {
  await until(async () => (await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => null))?.ok, 8000);
  const setup = await fetch(`http://127.0.0.1:${PORT}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  const cookie = (setup.headers.get("set-cookie") || "").split(";")[0];
  const me = { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: unknown = {}) => req("POST", p, { cookie, body }) };
  // An agent of theirs, in a session on this machine: it writes code watchers, as agents write code routines.
  const hello = await req("POST", "/api/hello", { local: true, body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: PROJECT } });
  check(hello.status === 200, "an agent of theirs is in a session here", hello.text);
  const agent = { post: (p: string, body: unknown = {}) => req("POST", `/api/procs/box-1${p}`, { body, local: true }) };
  const tasks = async () => ((await stateOf(me.get)).tasks || []) as Json[];
  const task = async (key: string) => (await tasks()).find((t) => t.source?.key === key);
  const lines = async () => (((await me.get("/api/sessions/sess-a")).updates || []) as Json[]).map((u) => String(u.text));
  await me.post("/api/workspaces", { repo: "acme/shop" });
  const conn = await me.post("/api/connectors", { kind: "github", api_key: TOKEN, states: [] });
  check(conn.status === 200, "GitHub is connected, with nothing on Tasks", conn.error);
  const gid = conn.connector?.id;
  const sync = () => me.post(`/api/connectors/${gid}/sync`);

  // ---------- the form's start, and reading ----------
  const start = await me.get("/api/watchers/setup");
  check(start.status === 200 && start.connectors.some((x) => x.kind === "github") && start.repos.includes("acme/shop") && start.repos.includes("acme/api") && start.presets.some((p) => p.id === "gh-reviews") && start.reader === "rules", "the form starts with your connectors, the repos your sign-in sees, presets, and which reader it uses", start);
  const draft = await me.post("/api/watchers/read", { said: "Watch for PRs in shop that touch billing, and have Claude review them" });
  check(draft.status === 200 && draft.kind === "agent" && draft.watch?.query.includes("repo:acme/shop") && draft.watch.filter?.files?.[0] === "billing/" && /Review/.test(draft.agent?.prompt || ""), "a sentence is read into a watcher that starts an agent", draft);
  check((await me.post("/api/watchers/read", { said: "" })).status === 400, "and an empty one is turned down");

  // ---------- Test ----------
  const t = await me.post("/api/watchers/test", { kind: "agent", watch: draft.watch });
  check(t.ok && t.matches.length === 1 && t.matches[0].key === "acme/shop#11" && /billing\/cart\.ts/.test(t.matches[0].why || ""), "Test runs it once: the PR that changes billing/ matches, saying which file", t);
  check(t.misses.some((x) => x.key === "acme/shop#12" && /billing/.test(x.why)) && /starts a run for each new match/.test(t.on_turn_on), "the one that doesn't, says why; and it says what turning it on does", t);
  const bad = await me.post("/api/watchers/test", { kind: "agent", watch: { source: "github", query: "is:pr is:open repo:acme/secret" } });
  check(bad.ok === false && /can't|cannot|permission|exist/i.test(bad.error || ""), "a repo the sign-in can't see fails the test, saying so", bad);

  // ---------- an agent watcher ----------
  const made = await me.post("/api/routines", { kind: "agent", name: "Billing PRs", said: draft.said, guessed: draft.guessed, unsure: draft.unsure, schedule: { kind: "watch" }, watch: { ...draft.watch, also_now: true }, prompt: draft.agent.prompt, agent: "claude", root: PROJECT });
  check(made.status === 200 && made.id && made.live_v === 1, "an agent watcher you make is on at once", made.error || made);
  const rid = made.id;
  await sync();
  const ran = await until(async () => ((await me.get(`/api/routines/${rid}`)).runs || []).find((x) => x.why === "watch"));
  check(ran?.ok && ran.item?.key === "acme/shop#11", "what matches starts a run, which knows the match it's for", ran);
  check(ran?.item?.pull && /^[a-f0-9]{40}$/.test(ran.item.head) && ran.item.where === "acme/shop", "a watch preserves the GitHub repository and exact pull request head", ran?.item);
  const row = (await me.get(`/api/routines/${rid}`)) as Json;
  check(row.watching?.count === 1 && row.watching.connector === gid && row.watching.matches?.[0]?.key === "acme/shop#11" && row.said === draft.said && row.watching.on_tasks === undefined, "its page says how its last check went and what started matching", row.watching);
  check(!(await task("acme/shop#11")), "and nothing goes on Tasks: a watcher does only what its routine does");
  await sync();
  check(((await me.get(`/api/routines/${rid}`)).runs || []).filter((x) => x.why === "watch").length === 1, "the same match doesn't start another run");
  await me.post(`/api/routines/${rid}/on`, { on: false });

  const machine = (await me.get("/api/pipelines?flows")).machines[0].machine;
  const ask = { id: "approve", name: "Confirm", harness: "approval", approval: true, prompt: "Accept?", to: [{ stage: "end" }] };
  const firstStep = { id: "first", name: "Read", harness: "code", script: { code: 'export default ctx => ({output:JSON.parse(ctx.input).key})', reach: { commands: [], tools: [] } }, to: [{ stage: "approve" }] };
  const build = (last = ask) => ({ machine, draft: { start: "first", name: "Review changes", steps: [firstStep, last] } });
  const allPulls = { source: "github", connector: gid, query: "is:pr is:open repo:acme/shop", also_now: true };
  const create = await me.post("/api/routines", { name: "Review changes", flows: true, schedule: "watch", watch: allPulls, flow: build() });
  check(create.status === 200 && create.steps?.length === 2, "one GitHub watch can start a multi-step flow", create.error);
  const where = "/api/routines/" + create.id;
  await sync();
  const matches = await until(async () => {
    const row = await me.get(where);
    return row.runs?.length === 2 && row.runs.every((x) => x.post) && row;
  }, 5000);
  check(matches && new Set(matches.runs.map((x) => x.item.head)).size === 2 && new Set(matches.runs.map((x) => x.post)).size === 2,
    "two simultaneous matches start distinct runs at distinct heads", matches?.runs?.map((x) => x.error));
  if (matches) {
    const base = { v: matches.code_v, live: matches.live_v, generation: matches.generation, revision: matches.revision };
    const updated = await me.post(where, { name: "Review changes", base, flows: true, flow: build({ ...ask, prompt: "Publish?" }) });
    await sync();
    check(updated.live_v === 2 && (await me.get(where)).runs.length === 2, "a step edit keeps the watch cursor even with existing matches opted in", updated.error);
  }
  await me.post(where + "/on", { on: false });

  // ---------- a code watcher, written by an agent ----------
  const code = 'export default async (ctx) => { ctx.memo.runs = (ctx.memo.runs || 0) + 1; const e = ctx.event; return { summary: e ? `+${e.started.map((i) => i.key).join(",")} -${e.stopped.map((i) => i.key).join(",")} run ${ctx.memo.runs}${"watcher" in ctx.memo ? " sees the watcher" : ""}` : "no event" }; }';
  const watch = { source: "github", query: draft.watch.query, filter: draft.watch.filter, also_now: true };
  const tried = await agent.post("/routines", { name: "Billing log", thread: "this", schedule: "watch", watch, code, test: true });
  check(tried.status === 200 && tried.watch_test?.ok && /\+acme\/shop#11 -/.test(JSON.stringify(tried.test)), "an agent's test of a code watcher runs its code on what matches now, as ctx.event", tried);
  const wrote = await agent.post("/routines", { name: "Billing log", thread: "this", schedule: "watch", watch, code });
  check(wrote.status === 200 && wrote.waiting === null && wrote.live_v === 1, "an agent writes a code watcher that reaches nothing, which is on with no OK", wrote.error || wrote);
  await sync();
  const first = await until(async () => (await lines()).find((x) => /Billing log: \+acme\/shop#11 - run 1/.test(x)));
  check(!!first && !/sees the watcher/.test(first), "it runs once with what started matching, and its line goes to its thread", await lines());
  changeGh((g) => {
    const p = g.repos["acme/shop"].pulls.find((x) => x.number === 11);
    p.fileList = { totalCount: 1, nodes: [{ path: "docs/cart.md", additions: 1, deletions: 0, changeType: "MODIFIED" }] };
  });
  await sync();
  const second = await until(async () => (await lines()).find((x) => /Billing log: \+ -acme\/shop#11 run 2/.test(x)));
  check(!!second, "a PR that stops changing billing/ runs it again, with what stopped matching, and its memo kept", await lines());
  const runs = ((await me.get(`/api/routines/${wrote.id}`)).runs || []) as Json[];
  check(runs.filter((x) => x.why === "watch").length === 2, "each is a run of the routine, as a watcher's", runs.map((x) => x.why));
  // Saved with no test of its own first: the test a save runs gives its code an event too, with nothing in it.
  const v2 = await agent.post("/routines", { routine: wrote.id, code: 'export default async (ctx) => ({ summary: `${ctx.event.started.length} new, ${ctx.event.stopped.length} gone` })' });
  check(v2.status === 200 && v2.test?.ok && v2.live_v === 2, "a new version whose code reads its event passes the test that saving runs, and is on", v2.test || v2);

  // ---------- a check, written by an agent: disk space, as a file it reads ----------
  const FREE = path.join(HOME, "free-gb");
  fs.writeFileSync(FREE, "50\n");
  const checkCode = `export default async (ctx) => { const { stdout } = await ctx.sh("cat", [${JSON.stringify(FREE)}]); const gb = Number(stdout.trim()); return { matches: gb < 20 ? [{ id: "disk:/", title: "/ has " + gb + " GB free" }] : [] }; }`;
  const diskWatch = { source: "check", query: "disk under 20 GB", check: { code: checkCode, reach: { commands: ["cat"] }, every: 1, machine: "hub" } };
  const diskCode = 'export default async (ctx) => ({ summary: `+${ctx.event.started.map((i) => i.title).join(",")} -${ctx.event.stopped.map((i) => i.id).join(",")}` })';
  const diskTried = await agent.post("/routines", { name: "Low disk", thread: "this", schedule: "watch", watch: diskWatch, code: diskCode, test: true });
  check(diskTried.status === 200 && diskTried.watch_test?.ok && diskTried.watch_test.now === 0, "an agent's test of a check watcher runs the check on its machine: nothing's low yet", diskTried.watch_test || diskTried);
  const badMachine = await agent.post("/routines", { name: "Low disk", thread: "this", schedule: "watch", watch: { ...diskWatch, check: { ...diskWatch.check, machine: "nope" } }, code: diskCode });
  check(badMachine.status === 400 && /machine/.test(badMachine.error || ""), "a check names a machine of its owner's, or it's turned down", badMachine.error);
  const disk = await agent.post("/routines", { name: "Low disk", thread: "this", schedule: "watch", watch: diskWatch, code: diskCode });
  check(disk.status === 200 && disk.waiting === 1, "an agent writes a check watcher, which waits for your OK", disk.error || disk);
  const asked = ((await stateOf(me.get)).questions || []).find((q) => q.routine?.rid === disk.id && !q.answered);
  check(asked && asked.preview.includes(checkCode) && /It watches disk under 20 GB \(a check on hub, every second\)/.test(asked.detail) && /The check is code that runs every second on hub, with no model, and runs cat\./.test(asked.detail), "its OK shows the check's code and what it runs, as it shows the routine's", asked && { detail: asked.detail });
  await me.post(`/api/routines/${disk.id}/ok`, { v: 1, use: true });
  await until(async () => (await me.get(`/api/routines/${disk.id}`)).watching?.at);
  fs.writeFileSync(FREE, "12\n");
  const low = await until(async () => (await lines()).find((x) => /Low disk: \+\/ has 12 GB free -$/.test(x)), 8000);
  check(!!low, "once it's on, the check runs every so often, and a disk that drops under 20 GB starts its routine", await lines());
  fs.writeFileSync(FREE, "30\n");
  const back = await until(async () => (await lines()).find((x) => /Low disk: \+ -disk:\/$/.test(x)), 8000);
  check(!!back, "and when it's back over, that's handed on too", await lines());
  const diskRow = await me.get(`/api/routines/${disk.id}`);
  check(diskRow.watching?.count === 0 && !diskRow.watching.error && diskRow.watch?.source === "check", "its page says how its last check went", diskRow.watching);
  await me.post(`/api/routines/${disk.id}/remove`);

  // ---------- stuck ----------
  fs.writeFileSync(`${GH_FILE}.fail`, "");
  await sync();
  const stuck = await me.get(`/api/routines/${wrote.id}`);
  check(stuck.watching?.error, "when GitHub fails, the watcher says so", stuck.watching);
  fs.rmSync(`${GH_FILE}.fail`);
  await me.post(`/api/routines/${wrote.id}/remove`);
  check((await me.get(`/api/routines/${wrote.id}`)).archived, "a watcher is archived as any routine is");

  // ---------- Linear ----------
  const lin = await me.post("/api/connectors", { kind: "linear", api_key: LINEAR_KEY, teams: "ENG" });
  check(lin.status === 200, "Linear is connected", lin.error);
  await me.post(`/api/connectors/${lin.connector.id}/sync`);
  const eng1 = await until(() => task("ENG-1"));
  check(eng1 && !eng1.source.watchers && !(await task("OPS-1")), "the connector keeps your Linear issues on Tasks itself, as before, with no watcher", eng1?.source);
  const linCode = 'export default async (ctx) => ({ summary: `+${ctx.event.started.map((i) => `${i.key} (${i.where})`).join(",")}` })';
  const lw = await agent.post("/routines", { name: "Linear bugs", thread: "this", schedule: "watch", watch: { source: "linear", query: "assignee:me state:unstarted,started label:bug", also_now: true }, code: linCode });
  await me.post(`/api/routines/${lw.id}/ok`, { v: 1, use: true });
  await me.post(`/api/connectors/${lin.connector.id}/sync`);
  check(!!(await until(async () => (await lines()).find((x) => /Linear bugs: \+ENG-1 \(ENG\)$/.test(x)))), "a Linear code watcher gets its matches, each with its team", await lines());
  check(linear.calls.some((x) => x.op === "AgentbookWatch"), "asked as one AgentbookWatch question");
  const badLin = await me.post("/api/routines", { kind: "agent", name: "Nope", schedule: { kind: "watch" }, watch: { source: "linear", query: "assignee:me priority:urgent" }, prompt: "Look.", agent: "claude", root: PROJECT });
  check(badLin.status === 400 && /priority/.test(badLin.error || ""), "a Linear watcher with a word its filter doesn't take is turned down", badLin.error);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server.kill();
  site.close();
  linear.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
