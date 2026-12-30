#!/usr/bin/env node
// Work a lead books on Tasks (server/api/task-booking.ts, server/api/task-days.ts, plugin/shared/days.ts): for an agent, a
// person or nobody yet, with the day it's for. Who may, what its person is asked first, who hears on the day and the
// morning after, and how the lead's goal sleeps until then, on a machine that sleeps too. A real server and machine, whose
// clock the test moves on; the sandbox that's the machine's at the end is a stand-in boat's (test/fake-boat.ts).
// Run: node test/booked.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dayAfter, dayOf, dayRead, dayShort, dayWords, dueWords, isDay } from "../plugin/shared/days.ts";
import { goalWord } from "../plugin/shared/goals.ts";
import type { Goal } from "../plugin/shared/goals.ts";
import { startBoat } from "./fake-boat.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import { clock } from "./harness-clock.ts";
import { claudeGoals, until } from "./harness-goals.ts";
import type { ClaudeGoal } from "./harness-goals.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

// ---------- 1. Days ----------
{
  const wed = "2026-12-30";
  const read = (s: unknown) => dayRead(s, wed);
  check(read("today") === wed && read("Tomorrow") === "2026-12-31" && read("2027-02-28") === "2027-02-28" && read("3d") === "2027-01-02" && read("2 weeks") === "2027-01-13", "a day is read as an agent writes one");
  check(read("friday") === "2027-01-01" && read("tue") === "2027-01-05" && read("wednesday") === "2027-01-06", "a weekday is the next one, never today");
  check(read("none") === null && read("") === null && read(undefined) === null, "or none");
  check(["someday", "2027-02-29", "0027-01-01", "we", "-1d", "1/8", "2027-1-8"].every((s) => read(s) === undefined), "and what's no day is nothing");
  check(dayWords("2027-01-08", wed) === "Fri, Jan 8" && dayWords("2028-01-08", wed) === "Sat, Jan 8, 2028", "it's said with its weekday, and its year when that's far off");
  check([wed, "2026-12-31", "2026-12-29", "2027-01-05", "2027-01-06", "2026-12-20"].map((d) => dayShort(d, wed)).join() === "Today,Tomorrow,Yesterday,Tue,Jan 6,Dec 20", "and shorter on a row", [wed, "2026-12-31", "2026-12-29", "2027-01-05", "2027-01-06", "2026-12-20"].map((d) => dayShort(d, wed)).join());
  check(dueWords(wed, wed) === "Due today" && dueWords("2026-12-20", wed) === "Due Dec 20" && isDay("2028-02-29") && !isDay("2027-02-29"), "due today, or since");
}

// ---------- 2. A lead that books ----------
const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-booked-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME] }));
const PORT = testPort(7300);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
// (In the server's own folder, the one it may read.)
fs.mkdirSync(path.join(HOME, "server"));
const { options, days } = clock(path.join(HOME, "server", "clock"));
const SANDBOX = "bx_23456789";
const boat = await startBoat({ sandboxes: [{ id: SANDBOX, name: "app", state: "ready" }] });
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SLEEP_AFTER_MIN: "0", AGENTBOOK_MAX_AWAKE: "0",
  AGENTBOOK_GOAL_GATHER_MS: "200", AGENTBOOK_GOAL_SETTLE_MS: "1500", AGENTBOOK_GOAL_LOOK_MS: "500", AGENTBOOK_GOAL_AGAIN_MS: "300",
  // It's past the hour all day, and looked at five times a second.
  AGENTBOOK_DAYS_AT: "0", AGENTBOOK_DAYS_SWEEP_MS: "200",
  AGENTBOOK_BOAT_API_URL: boat.url,
  NODE_OPTIONS: options,
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({ get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const { launch, calls } = claudeGoals({ env, home: HOME, fake: FAKE, project, root: ROOT });

let server: Agentbook | null = null;
try {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 30e3);
  const person = async (username: string) => as((await req("POST", "/api/auth/test-person", { body: { username } })).cookie);
  const owner = await person("owner");
  let ana = await person("ana");
  await ana.post("/api/people/owner/contact", { act: "ask" });
  await owner.post("/api/people/ana/contact", { act: "yes" });
  const thread = (id: string) => owner.get(`/api/sessions/${id}`);
  const goalOf = async (id: string): Promise<Goal | null> => (await thread(id)).goal || null;
  const row = async (id: string): Promise<Json> => (await stateOf(owner.get)).sessions?.find((s: Json) => s.id === id) || {};
  const open = async (id: string): Promise<Json[]> => ((await thread(id)).questions || []).filter((q: Json) => !q.answered);
  const answer = async (id: string, title: RegExp, value: string): Promise<Json | null> => {
    const q = await until(async () => (await open(id)).find((x) => title.test(x.title)), 5000);
    if (q) await owner.post(`/api/questions/${encodeURIComponent(q.id)}/answer`, { value });
    await until(async () => !(await open(id)).some((x) => x.id === q?.id), 5000);
    return q;
  };
  const agent = (s: { proc: () => string }) => ({ get: (p: string) => req("GET", `/api/procs/${s.proc()}${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/${s.proc()}${p}`, { body: body || {} }) });
  const book = (s: ClaudeGoal, ...items: Json[]) => agent(s).post("/tasks/book", { book: items });
  const tasks = async (who = owner): Promise<Json[]> => (await stateOf(who.get)).tasks || [];
  const task = async (words: string, who = owner): Promise<Json> => (await tasks(who)).find((t) => t.text === words) || {};
  // What's on a person's Needs you of the day's.
  const due = async (who = owner): Promise<Json[]> => ((await stateOf(who.get)).added || []).filter((x: Json) => x.kind === "day");
  // Another day. (To its server, a machine that has said nothing for a while is off, and by its clock this one hasn't for
  // days then. That it runs in no sandbox is told to it, so it calls again.)
  const machine = encodeURIComponent((await stateOf(owner.get)).machines?.[0]?.name);
  const later = async (n: number): Promise<void> => {
    days(n);
    // (Once the server's clock is on that day: it's read every 20 ms.)
    await sleep(60);
    await owner.post(`/api/machines/${machine}/cloud`);
  };
  // What woke a sleeping one: the prompt it was resumed with, each once.
  const woken = new Map<string, number>();
  const wakeOf = async (s: ClaudeGoal, ms = 15e3): Promise<string | null> => {
    const n = woken.get(s.id) || 0;
    const c = await until(() => calls().filter((x) => x.args.includes("--resume") && !x.args.includes("--fork-session") && x.args.includes(s.id))[n], ms);
    if (!c) return null;
    woken.set(s.id, n + 1);
    return c.args[0];
  };
  // One with nothing to do says so each time it's woken, until nothing wakes it any more.
  const rests = async (s: ClaudeGoal): Promise<string> => {
    let heard = "";
    for (let i = 0; i < 12; i++) {
      if ((await thread(s.id)).busy) s.round("Nothing more for now.", "a week hasn't passed");
      const w = await wakeOf(s, 1200);
      if (w) {
        heard += w;
        s.again();
        s.prompt(w);
      } else if (!(await thread(s.id)).busy) return heard;
    }
    return heard;
  };
  const today = dayOf();

  const group = (await owner.post("/api/groups", { name: "Launch", brief: "Ship it." })).id;
  await owner.post(`/api/groups/${group}/members`, { user: "ana", role: "edit" });
  const work = path.join(HOME, "claude-work");
  fs.mkdirSync(work);
  await owner.post("/api/agents", { kind: "claude-code", name: "Work", config_dir: work });

  const GOAL = "Version 2 is out, and a week later nobody has gone back";
  const { s: lead } = await launch("lead-0001", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: GOAL, goal: true, group, mode: "auto" }), GOAL);
  await until(async () => (await row(lead.id)).group === group);
  const context = (await agent(lead).get("/context")).text || "";
  check(/ab_tasks\(\{ book: \[\{ text, for, on \}\] \}\)/.test(context) && /someone in the group/.test(context), "a lead is told how it books what isn't for now", context.slice(-1500));

  // ---------- who may, and what ----------
  const { s: plain } = await launch("plain-001", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: "Look around" }), "Look around");
  const refused = await book(plain, { text: "Check the numbers", on: "friday" });
  check(refused.status === 403 && /ab_todo/.test(refused.error || "") && !(await task("Check the numbers")).id, "a thread with no goal books nothing: a to-do is its way", JSON.stringify(refused));
  const wrong = await Promise.all([book(lead), book(lead, { for: "Work" }), book(lead, { text: "A", on: "someday" }), book(lead, { text: "A", on: dayAfter(today, -1) }), book(lead, { text: "A", on: "900d" }), book(lead, { text: "A", for: "Zoe" }), book(lead, { task: "k-nope", on: "3d" }), book(lead, { text: "Good", on: "3d" }, { text: "Bad", on: "someday" })]);
  check(wrong.map((r) => r.status).join() === "400,400,400,400,400,404,404,400" && !(await task("Good")).id, "what makes no sense is refused, and nothing of that call is booked", JSON.stringify(wrong.map((r) => r.error)));
  check(/no day/.test(wrong[2].error) && /has passed: today is/.test(wrong[3].error) && /Agents on .*: (Claude.*, Work|Work, Claude.*)\. People: @owner, @ana/.test(wrong[5].error) && /^Nothing was booked\. The 2nd: /.test(wrong[7].error), "each says why", JSON.stringify(wrong.map((r) => r.error)));

  // ---------- its own, with nobody asked ----------
  const first = await book(lead, { text: "Check the download numbers", note: "In the dashboard, by country.", for: "Work", on: "3d" }, { text: "Read the first bug reports", on: "5d" }, { text: "Approve the copy", for: "@owner", on: "4d" });
  const numbers = await task("Check the download numbers");
  const { agent: work_id } = numbers;
  check(first.status === 200 && !(await open(lead.id)).length && first.tasks?.length === 3, "tasks of its own, for an agent, for nobody yet and for its person, it books with nobody asked", JSON.stringify(first));
  check(numbers.day === dayAfter(today, 3) && !!work_id && numbers.group === group && numbers.lead === lead.id && numbers.from === lead.id && numbers.note === "In the dashboard, by country." && !numbers.posts.length, "each has its day, who it's for and its group, and says who booked it", JSON.stringify(numbers));
  check((await task("Approve the copy")).for === "owner" && !(await task("Approve the copy")).agent && !(await due()).length, "one for a person is theirs, and nothing rings before its day", JSON.stringify(await task("Approve the copy")));
  check(/On the day, at 0:00, you're told, and start it then: ab_threads\(\{ do: "start", task: "k/.test(first.text) && first.text.includes(`Today is ${dayWords(today)}`) && /New ones are in the group "Launch"/.test(first.text), "the answer says what happens then, and what day it is", first.text);
  const again = await book(lead, { text: "check the download numbers", on: "9d" });
  check(again.status === 409 && again.error.includes(numbers.id), "the same task isn't booked twice", JSON.stringify(again));
  const listed = (await agent(lead).get("/tasks")).open || [];
  check(listed.find((t: Json) => t.id === numbers.id)?.to === "Work" && listed.find((t: Json) => t.id === numbers.id)?.day === numbers.day && listed.find((t: Json) => t.text === "Approve the copy")?.to === "you" && listed.every((t: Json) => t.booked), "and its list says who each is for, and when", JSON.stringify(listed));
  const news = (await owner.get(`/api/groups/${group}`)).events?.map((e: Json) => e.text) || [];
  check(news.some((t: string) => t.includes(`added a task for Work, ${dayWords(numbers.day)}: Check the download numbers`)), "the group's news has them", JSON.stringify(news));
  const moved = await book(lead, { task: numbers.id, on: "2d", text: "Check the downloads" });
  check(moved.status === 200 && (await task("Check the downloads")).day === dayAfter(today, 2), "its own it changes, words and all", JSON.stringify(moved));
  // The agent it's for isn't in the group by that.
  await req("POST", "/api/hello", { body: { proc: "p-widgeon", label: "widgeon", agent: "Claude", session_id: "sess-widgeon", cwd: project, config_dir: work } });
  const sees = async () => JSON.stringify((await req("GET", "/api/procs/p-widgeon/tasks")).open || []);
  check(!/downloads/.test(await sees()), "an agent it books for sees no more than before", await sees());

  // ---------- what its person is asked first ----------
  const mine = (await owner.post("/api/tasks", { text: "Tag the release", group })).id;
  const claude = (await row(lead.id)).agent;
  await owner.post(`/api/groups/${group}/agents`, { agent: claude, role: "edit" });
  const change = await book(lead, { task: mine, on: "1d" });
  check(change.code === "asked" && !(await task("Tag the release")).day, "a task it didn't make, it's asked about before it moves that, an Editor there or not", JSON.stringify(change));
  await owner.post(`/api/groups/${group}/agents`, { agent: claude, role: "view" });
  const q1 = await answer(lead.id, /^Change “Tag the release”\?$/, "Allow");
  check(q1?.preview === `Tag the release: ${dayWords(dayAfter(today, 1))}`, "with what it would be", JSON.stringify(q1));
  check((await book(lead, { task: mine, on: "1d" })).status === 200 && (await task("Tag the release")).day === dayAfter(today, 1), "allowed, the same call does it");
  check((await book(lead, { task: mine, on: "2d" })).code === "asked", "once: the next is another question");
  await answer(lead.id, /^Change “Tag the release”\?$/, "Deny");
  check((await book(lead, { task: mine, on: "2d" })).status === 403 && (await book(lead, { task: mine, text: "Tag it" })).status === 403, "a no is a no, and the words of one it didn't make stay as they are");
  // One it made is its own until someone else has it. Then its words count, and so does who gave it to them.
  const flowers = (await book(lead, { text: "Order the flowers", note: "White ones.", on: "1d" })).tasks?.[0];
  const toAna = await book(lead, { task: flowers, for: "@ana" });
  const q4 = await answer(lead.id, /^Give “Order the flowers” to @ana\?$/, "Allow");
  check(toAna.code === "asked" && q4?.preview === `Order the flowers: for @ana, ${dayWords(dayAfter(today, 1))}\nWhite ones.`, "before someone else gets one of its own its person sees all of that, its note too", JSON.stringify([toAna, q4]));
  const reworded = [await book(lead, { task: flowers, note: "900 red ones." }), await book(lead, { task: flowers, for: "@ana" })];
  check(reworded[0].status === 200 && reworded[1].code === "asked" && !(await task("Order the flowers", ana)).id, "a yes is for the words it had: with others, it's another question", JSON.stringify(reworded));
  await answer(lead.id, /^Give “Order the flowers” to @ana\?$/, "Allow");
  check((await book(lead, { task: flowers, for: "@ana" })).status === 200 && (await task("Order the flowers", ana)).note === "900 red ones.", "allowed with those, she has it", JSON.stringify(await task("Order the flowers", ana)));
  check((await book(lead, { task: flowers, note: "Roses." })).code === "asked" && (await task("Order the flowers", ana)).note === "900 red ones.", "of what she has, it changes no word unasked");
  await answer(lead.id, /^Change “Order the flowers”\?$/, "Deny");
  await owner.post(`/api/tasks/${flowers}`, { for: "owner" });
  const takes = await book(lead, { task: flowers, for: "nobody" });
  check(takes.code === "asked" && (await task("Order the flowers")).for === "owner", "nor does it take one from whom its person gave that to", JSON.stringify(takes));
  await answer(lead.id, /^Change “Order the flowers”\?$/, "Deny");
  await owner.post(`/api/tasks/${flowers}/done`, { done: true });
  const give = await book(lead, { text: "Write the post", for: "@ana", on: "1d" }, { text: "Book the room", on: "1d" });
  check(give.code === "asked" && !(await task("Write the post")).id && !(await task("Book the room")).id, "giving someone else work asks too, before any of the call is done", JSON.stringify(give));
  const q2 = await answer(lead.id, /^Book 2 tasks\?$/, "Allow for this goal");
  check(q2?.preview === `Write the post: for @ana, ${dayWords(dayAfter(today, 1))}\nBook the room: ${dayWords(dayAfter(today, 1))}` && /every task in “Launch”/.test(q2.detail), "one question for all of a call, a line each", JSON.stringify(q2));
  check((await book(lead, { text: "Write the post", for: "@ana", on: "1d" }, { text: "Book the room", on: "1d" })).status === 200 && (await book(lead, { task: mine, for: "Work" })).status === 200 && !(await open(lead.id)).length, "allowed for the goal, it asks no more");
  const post = await task("Write the post", ana);
  check(post.for === "ana" && post.role === "edit" && post.day === dayAfter(today, 1) && ((await stateOf(ana.get)).added || []).some((x: Json) => x.kind === "task" && x.id === post.id), "and that person has it on their Tasks, as an Editor", JSON.stringify(post));
  check((await book(lead, { task: post.id, for: "nobody" })).status === 200 && !(await task("Write the post", ana)).id, "until it's someone else's", JSON.stringify(await task("Write the post", ana)));
  await book(lead, { task: post.id, for: "ana" });
  // One of hers, which its person only views, and put its agent on.
  const fence = (await ana.post("/api/tasks", { text: "Paint the fence" })).id;
  await ana.post(`/api/tasks/${fence}/people`, { user: "owner", role: "view" });
  await owner.post(`/api/tasks/${fence}/agents`, { agent: claude });
  const viewed = [await agent(lead).post("/threads", { do: "start", step: 0, task: fence }), await book(lead, { task: fence, on: "3d" })];
  check(viewed.every((r) => r.status === 403 && /is a Viewer of "Paint the fence"/.test(r.error || "")), "a task its person only views, it starts nothing on and changes nothing of", JSON.stringify(viewed));
  // A thread she can't see is on this one.
  const hidden = (await owner.post("/api/tasks", { text: "Sign the lease", group, posts: [{ post: plain.id, by: "you" }] })).id;
  const shows = await book(lead, { task: hidden, for: "ana" });
  check(shows.status === 403 && /only owner shares those/.test(shows.error || "") && !(await task("Sign the lease", ana)).id, "but nobody comes to see a thread by it that they didn't", JSON.stringify(shows));
  // (That one is news in its group, which goes in as its round ends. It's to be there by then, or the next round would
  // have it to go on with.)
  await until(async () => ((await thread(lead.id)).messages || []).some((m: Json) => m.queued && /Sign the lease/.test(m.text)));

  // ---------- asleep until the day ----------
  lead.runs("npm run release");
  check(lead.round("Version 2 is out.", "a week hasn't passed") === null, "a round that did something has another follow, booked work or not");
  await until(async () => (await goalOf(lead.id))?.rounds === 1);
  // (Its machine has heard by then what it booked last.)
  await sleep(1200);
  const held = lead.round("All that's left is booked.", "a week hasn't passed");
  check(held === `agentbook: what it booked is for ${dayWords(dayAfter(today, 1))}`, "one that only talked is the last until that day", held);
  const asleep = await until(async () => ((await goalOf(lead.id))?.rounds === 2 && (await goalOf(lead.id))?.waits?.day ? goalOf(lead.id) : null));
  check(asleep?.state === "on" && asleep.waits?.day === dayAfter(today, 1) && goalWord(asleep, "asleep") === `Waiting until ${dayWords(dayAfter(today, 1))}` && asleep.checks?.at(-1)?.did !== "talked", "the goal sleeps, and says until when", JSON.stringify(asleep));
  check((await until(async () => (await row(lead.id)).effective === "idle")) === true, "nobody is at work on it: its row is idle, not working or done", (await row(lead.id)).effective);
  const before = calls().length;
  await owner.post(`/api/tasks/${numbers.id}`, { day: dayAfter(today, 6) });
  await sleep(2500);
  check(calls().slice(before).every((c) => !c.args.includes("--resume")), "another day for one of them wakes nobody");
  await server.restart("agentbook-cli");
  await server.restart("agentbook-server");
  await sleep(3000);
  check((await goalOf(lead.id))?.waits?.day === dayAfter(today, 1) && calls().slice(before).every((c) => !c.args.includes("--resume")), "and it sleeps on, agentbook started again or not", JSON.stringify(await goalOf(lead.id)));

  // ---------- on the day ----------
  await later(1);
  const wake = await wakeOf(lead, 20e3);
  check(/for today, /.test(wake || "") && /- "Tag the release" \(k\w+\), for Work/.test(wake || "") && /- "Book the room" \(k\w+\), for nobody yet/.test(wake || "") && !/Write the post/.test(wake || "") && /ab_threads\(\{ do: "start", task: "k/.test(wake || ""), "the day comes, and it's woken with what's for today", wake);
  check((await due(ana)).map((x) => `${x.title}: ${x.text}`).join() === "Write the post: Due today, from @owner" && !(await due()).length, "a person has theirs on Needs you, not the lead", JSON.stringify([await due(ana), await due()]));
  lead.again();
  lead.prompt(wake || "");
  const start = (o: Json) => agent(lead).post("/threads", { do: "start", ...o });
  const room = await task("Book the room");
  const tag = await task("Tag the release");
  check(/Your plan comes first/.test((await start({ task: tag.id })).error || "") && (await start({ step: 0, task: tag.id })).code === "asked", "a start on a task is a start: below Admin, in its plan or asked about");
  const q3 = await answer(lead.id, /^Start a thread with Work\?$/, "Allow for this goal");
  check(q3?.preview === "Tag the release", "it runs the agent the task is for, with the task's words", JSON.stringify(q3));
  const { s: kite, made, call: sent } = await launch("kite-0001", () => start({ step: 0, task: tag.id }), "Tag the release");
  check(made.status === 200 && (await until(async () => (await task("Tag the release")).posts?.some((e: Json) => e.post === kite.id))) === true, "allowed, that thread starts, and is on the task", JSON.stringify([made, await task("Tag the release")]));
  const told = (await agent(kite).get("/context")).text || "";
  check(/Tag the release/.test(told) && /The thread that started this one ticks it off/.test(told), "it's told which task it's for, and who ticks that off", told.slice(0, 1200));
  const { s: wren, made: roomed, call: also } = await launch("wren-0001", () => start({ step: 0, task: room.id, prompt: "Get the one on the 3rd floor, 10 to 12" }), "Get the one on the 3rd floor");
  check(roomed.status === 200 && (await row("wren-0001")).agent === claude, "one for nobody runs the lead's own agent, with a prompt of its own when it's given one", JSON.stringify(roomed));
  check(/started this thread from the task "Book the room" on owner's Tasks, so .* in the prompt means that task\. ab_tasks lists it first: tick it off there once it's done\./.test(also.args[0]) && !/from the task/.test(sent.args[0]), "which then hears which task that is; one with the task's words isn't told twice", also.args[0].slice(0, 1500));
  const no = [await start({ step: 0, task: post.id }), await start({ step: 0, task: "k-nope" })];
  check(no.map((r) => r.status).join() === "409,404" && /is for @ana, not an agent/.test(no[0].error), "one that's for a person starts nothing", JSON.stringify(no));
  const now1 = await book(lead, { text: "Post the numbers", on: "today" });
  check(/For today: k\w+\. Nothing starts by itself, so start it now/.test(now1.text || ""), "what it books for today it's told to start", now1.text);

  // ---------- what a person ticks off ----------
  const tick = () => agent(lead).post("/tasks/done", { ids: [room.id, tag.id, (now1.tasks || [])[0]] });
  await tick();
  check((await task("Book the room")).done && !(await task("Tag the release")).done, "it ticks off what it booked itself, and is asked about one it didn't make");
  await answer(lead.id, /^Tick off “Tag the release”\?$/, "Allow");
  await tick();
  check((await task("Tag the release")).done && (await task("Post the numbers")).done, "allowed, that one too");
  for (const s of [kite, wren]) s.ends("Done.");
  lead.round("Both are done.", "a week hasn't passed");
  await rests(lead);
  const held2 = await until(async () => ((await goalOf(lead.id))?.waits?.for ? goalOf(lead.id) : null), 5000);
  check(held2?.waits?.for === "ana" && goalWord(held2, "asleep") === "Waiting for @ana", "with what's hers open, it waits for her", JSON.stringify([held2, await goalOf(lead.id)]));
  await ana.post(`/api/tasks/${post.id}/done`, { done: true });
  const ticked = await wakeOf(lead);
  check(/The task "Write the post" \(k\w+\) was ticked off by @ana/.test(ticked || "") && !(await due(ana)).length, "she ticks it off: the lead hears, and it's off her Needs you", ticked);
  const offs: Json[] = (await agent(lead).get("/tasks")).done || [];
  check(offs.find((t) => t.id === post.id)?.done_who === "@ana" && offs.filter((t) => t.done_who).length === 1, "its list says that she did, not its own person", JSON.stringify(offs.map((t) => [t.text, t.done_by, t.done_who])));
  lead.again();
  lead.prompt(ticked || "");
  await rests(lead);

  // ---------- the morning after ----------
  await later(3);
  check((await until(async () => /^Due today, from \S/.test((await due()).map((x) => x.text).join()))) === true, "one for its person is on their own Needs you on its day", JSON.stringify(await due()));
  check(!/Approve the copy/.test(await rests(lead)), "which the lead isn't told");
  await later(1);
  const late = await wakeOf(lead);
  check(/Not done yet, though its day has passed:\n- "Approve the copy" \(k\w+\), for @owner/.test(late || ""), "until the morning after, when it's still open", late);
  lead.again();
  lead.prompt(late || "");
  check(!/Approve the copy/.test(await rests(lead)), "once: nothing more is said of it");

  // ---------- with no lead ----------
  await owner.post(`/api/sessions/${lead.id}/goal`, { do: "clear" });
  await until(async () => !(await goalOf(lead.id)));
  check((await book(lead, { text: "One more" })).status === 403, "its goal over, it books nothing");
  await later(3);
  const alone = await until(async () => ((await due()).length >= 3 ? due() : null));
  const said = (words: string) => alone?.find((x) => x.title === words)?.text || "";
  check(/^Due (today|Jan \d+)\. Work hasn't started\.$/.test(said("Check the downloads")) && /^Due Jan \d+, from /.test(said("Read the first bug reports")), "what it booked is its person's to hear of from then on", JSON.stringify(alone));

  // ---------- a person's own ----------
  // (Eight days on, she signs in again.)
  ana = await person("ana");
  const add = async (o: Json) => owner.post("/api/tasks", o);
  const t1 = await add({ text: "Renew the domain", day: dayAfter(dayOf(), 2) });
  check(t1.status === 200 && (await task("Renew the domain")).day === dayAfter(dayOf(), 2), "a person gives a task a day", JSON.stringify(t1));
  const bad = await Promise.all([add({ text: "x", day: "tomorrow" }), add({ text: "x", for: "zoe" }), owner.post(`/api/tasks/${t1.id}`, { day: "2027-02-30" }), ana.post(`/api/tasks/${t1.id}`, { day: null })]);
  check(bad.map((r) => r.status).join() === "400,400,400,404" && bad.slice(0, 3).every((r) => !/\bits?\b/i.test(r.error)), "not what's no day, or for nobody they know; and a stranger to it changes nothing", JSON.stringify(bad));
  await later(2);
  check((await until(async () => (await due()).some((x) => x.id === t1.id && x.text === "Due today" && x.mine))) === true, "on its day it's on their Needs you", JSON.stringify(await due()));
  await owner.post("/api/bell/dismiss", { key: `new:day:${t1.id}`, at: (await due()).find((x) => x.id === t1.id)?.at });
  await owner.post(`/api/tasks/${t1.id}`, { day: dayAfter(dayOf(), 1) });
  check(!(await due()).some((x) => x.id === t1.id), "another day takes it off there");
  await owner.post(`/api/tasks/${t1.id}`, { day: null });
  check(!(await task("Renew the domain")).day, "and none is none");
  check((await add({ text: "x", for: "ana" })).status === 400, "someone who isn't on a task, or in its group, isn't given it");
  const t2 = await add({ text: "Order the cake", for: "ana", group });
  const cake = await task("Order the cake", ana);
  check(t2.status === 200 && cake.for === "ana" && cake.role === "edit", "they give one to someone in its group, who has it as an Editor", JSON.stringify(cake));
  await owner.post(`/api/tasks/${t2.id}`, { agent: work_id });
  check((await task("Order the cake")).agent === work_id && !(await task("Order the cake")).for && !(await task("Order the cake", ana)).id, "until they give it to someone else, which takes her off");
  await owner.post(`/api/tasks/${t2.id}`, { for: "ana" });
  await owner.post(`/api/tasks/${t2.id}/people`, { user: "ana", role: "view" });
  await owner.post(`/api/tasks/${t2.id}`, { for: null });
  check(!!(await task("Order the cake", ana)).id, "but not once they shared it with her themselves", JSON.stringify(await task("Order the cake", ana)));
  const cakeDue = async () => (await due(ana)).find((x) => x.id === t2.id)?.text;
  await owner.post(`/api/tasks/${t2.id}`, { for: "ana", day: dayOf() });
  const dated = await cakeDue();
  await owner.post(`/api/tasks/${t2.id}`, { day: null });
  check(dated === "Due today, from @owner" && (await cakeDue()) === "@owner gave you a task", "hers for that day, it's on her Needs you, and still is with no day", JSON.stringify([dated, await cakeDue()]));
  // Being on a task shows someone its threads. That's what Share is for, and asks: this doesn't do it by the way.
  const shut = await add({ text: "Sign the other lease", for: "ana", group, posts: [{ post: plain.id, by: "you" }] });
  const deed = (await add({ text: "Sign the deed", group, posts: [{ post: plain.id, by: "you" }] })).id;
  const hands = await owner.post(`/api/tasks/${deed}`, { for: "ana" });
  check([shut, hands].every((r) => r.status === 400 && r.error === "@ana can't see 1 thread on this task. Share the task with @ana first.") && !(await task("Sign the deed", ana)).id && !(await task("Sign the other lease")).id, "one with a thread she can't see isn't given to her until it's shared with her", JSON.stringify([shut, hands]));
  await owner.post(`/api/tasks/${deed}/people`, { user: "ana", role: "view" });
  const viewer = await ana.post(`/api/tasks/${deed}/done`, { done: true });
  const yes = await owner.post(`/api/tasks/${deed}`, { for: "ana" });
  const hers = await task("Sign the deed", ana);
  const ticks = await ana.post(`/api/tasks/${deed}/done`, { done: true });
  check(viewer.status === 403 && yes.status === 200 && hers.role === "edit" && ticks.status === 200 && (await task("Sign the deed")).done === true, "then it is, and a Viewer ticks off what's for them", JSON.stringify([viewer, yes, hers, ticks]));

  // ---------- the last of it done ----------
  const SHOP = "The shop has its pictures";
  const { s: owl } = await launch("owl-00001", () => owner.post("/api/launch", { agent: "claude", root: project, prompt: SHOP, goal: true, mode: "full" }), SHOP);
  const picks = (await book(owl, { text: "Pick the pictures", for: "@owner" })).tasks?.[0];
  const booked = async (id: string): Promise<Json | null> => (await thread(id)).booked || null;
  await until(async () => (await booked(owl.id))?.for === "owner");
  // (Booking is doing something: the round after that is the one that only talks.)
  const once = owl.round("Those are yours to pick.", "there are no pictures yet");
  await until(async () => (await goalOf(owl.id))?.rounds === 1);
  const theirs = owl.round("Nothing to do until then.", "there are no pictures yet");
  check(once === null && theirs === 'agentbook: @owner has "Pick the pictures"', "with nothing booked but something of a person's, it waits for them", theirs || once);
  await until(async () => (await goalOf(owl.id))?.waits?.for === "owner");
  await owner.post(`/api/tasks/${picks}/done`, { done: true });
  const picked = await wakeOf(owl);
  check(/"Pick the pictures" \(k\w+\) was ticked off by @owner/.test(picked || ""), "they tick it off, and it goes on", picked);
  owl.again();
  owl.prompt(picked || "");
  check((await until(async () => !(await booked(owl.id)))) === true && !(await goalOf(owl.id))?.waits, "with nothing booked any more, it waits for nobody", JSON.stringify([await booked(owl.id), await goalOf(owl.id)]));
  check(owl.round("Good picks.", "they aren't on the shop") === null, "and a round that only talks has another follow");

  // ---------- on a machine that sleeps too ----------
  await owner.post("/api/connectors", { kind: "boat", api_key: boat.key });
  const linked = await owner.post(`/api/machines/${machine}/cloud`, { connector: "boat", sandbox: SANDBOX });
  await book(owl, { text: "Put them on the shop", on: "1d" });
  await until(async () => (await booked(owl.id))?.day === dayAfter(dayOf(), 1));
  const n = (await goalOf(owl.id))?.rounds || 0;
  owl.round("That's for tomorrow.", "they aren't on the shop");
  await until(async () => ((await goalOf(owl.id))?.rounds || 0) > n);
  check(linked.status === 200 && /what it booked is for /.test(owl.round("Nothing until then.", "they aren't on the shop") || ""), "one in a cloud sandbox sleeps until its day", JSON.stringify(linked));
  await until(async () => !!(await goalOf(owl.id))?.waits?.day);
  const resumes = () => boat.calls.filter((c) => c.method === "POST" && c.path === `/sandboxes/${SANDBOX}/resume`).length;
  boat.sandboxes.get(SANDBOX)!.state = "archived";
  await server.signal("agentbook-cli", "SIGSTOP");
  days(1);
  check((await until(() => resumes() === 1, 20e3)) === true, "the day comes while its machine is off: that's woken for it", String(resumes()));
  await sleep(1500);
  check(resumes() === 1, "once", String(resumes()));
  await server.signal("agentbook-cli", "SIGCONT");
  const morning = await wakeOf(owl, 20e3);
  check(/for today, /.test(morning || "") && /- "Put them on the shop" /.test(morning || ""), "and back, it hears what's for today", morning);
} catch (e) {
  check(false, "ran to its end", (e as Error).stack);
} finally {
  if (server) {
    const gone = new Promise((r) => server!.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  void boat.close();
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
