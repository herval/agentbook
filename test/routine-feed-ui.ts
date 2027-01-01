#!/usr/bin/env node
// Whether a routine's runs post to the feed (plugin/shared/routine-feed.ts), whichever agent runs it: one of
// agentbook's, a Hermes cron job and an OpenClaw one, each switched off and on from its page in Chrome. Off, its runs
// leave the feed and its counts, but stay on the routine's page and in search, and one that needs you, that you wrote
// in or that you pinned still shows, with what it started. Show flow posts and Hide flow posts on a run do the same. A job of OpenClaw's in a thread you had going hides nothing.
// One that goes on in a single thread, and what a run posts: test/routine-thread-ui.ts.
// Run: node test/routine-feed-ui.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { goingOn, jobStartsThreads, markRuns, onlyRuns, runsPost } from "../plugin/shared/routine-feed.ts";
import { createStore } from "../plugin/shared/store.ts";
import type { Message, Routine, Session, State } from "../plugin/shared/types.ts";
import { check, sleep, start, until as untilIn } from "./harness-chrome.ts";
import { hermesHome } from "./harness-hermes.ts";
import type { Json } from "./harness-types.ts";

const until = <T>(f: () => Promise<T>, ms = 8e3) => untilIn(f, ms);
const TEST = path.dirname(fileURLToPath(import.meta.url));

// ---------- the parts that need no server ----------
{
  check(["openclaw", "hermes"].every((k) => jobStartsThreads(k, { kind: "agentTurn", target: "isolated" })) && !jobStartsThreads("codex", { kind: "agentTurn" }) && !jobStartsThreads("hermes", { kind: "script" }) && !jobStartsThreads("openclaw", { kind: "agentTurn", target: "session:agent:main:main" }), "a job's runs can be kept off the feed when each is a thread of the job's own");
  // Threads from before: the first message says which job opened one, and a run's own prompt isn't its person's writing.
  const at = "2026-12-01T08:00:00.000Z";
  const later = "2026-12-01T09:00:00.000Z";
  const cron = { id: "j1", name: "Digest", why: "cron" };
  const s = (id: string, more: object = {}) => [id, { id, agent: "a", ...more }];
  const msg = (post: string, more: object = {}) => ({ id: `${post}-m`, post, from: "human", text: "Look at the build.", at, ...more });
  const st = {
    sessions: Object.fromEntries([s("job"), s("yours", { wrote: at }), s("run", { launch: "l1", wrote: at }), s("answered", { launch: "l1", wrote: later }), s("woken", { launch: "l2" }), s("kid", { launch: "l3", wrote: at }), s("pinged", { wrote: later }), s("again", { launch: "l5", wrote: at }), s("shipped", { launch: "l6", wrote: later })]) as Record<string, Session>,
    launches: { l6: { id: "l6", prompt: "ok", own: "", post: "shipped" }, l5: { id: "l5", prompt: "And the docs", post: "again", resume: true }, l4: { id: "l4", prompt: "Check the tests.", own: "", post: "again" }, l3: { id: "l3", prompt: "Check the tests.", own: "", post: "kid" }, l1: { id: "l1", prompt: "Look at the build.", post: "run", routine: { id: "r1", name: "Check", why: "schedule" } }, l2: { id: "l2", prompt: "Go on", post: "woken", resume: true }, l0: { id: "l0", prompt: "Look at the build.", post: "woken", routine: { id: "r1", name: "Check", why: "schedule" } } },
    messages: [msg("job", { routine: cron }), msg("yours"), msg("yours", { routine: cron, at: later }), msg("run"), msg("answered"), msg("answered", { text: "Thanks", at: later }), msg("kid", { text: "Check the tests.\n\n[agentbook: Claude kite started this thread.]" }), msg("pinged"), msg("pinged", { ping: { id: "pg-1" }, at: later }), msg("again", { text: "Check the tests." }), msg("shipped", { text: "ok" }), msg("shipped", { text: "ok, ship it", at: later })] as unknown as Message[],
  } as unknown as State;
  markRuns(st);
  check(st.sessions.job.cron?.id === "j1" && !st.sessions.yours.cron, "a thread from before gets the job that opened it, and not one that only wrote in it");
  check(!st.sessions.run.wrote && st.sessions.yours.wrote === at && st.sessions.answered.wrote === later, "and a run's prompt isn't taken for what you wrote");
  check(!st.sessions.kid.wrote && st.sessions.pinged.wrote === at && st.sessions.pinged.pinged === later, "nor is what an agent wrote: a subthread's prompt, or a ping", JSON.stringify([st.sessions.kid, st.sessions.pinged]));
  check(!st.sessions.again.wrote && st.sessions.shipped.wrote === later, "also in one picked up again since; but what you write after it is yours, whatever it begins with", JSON.stringify([st.sessions.again, st.sessions.shipped]));
  const off = { r1: { id: "r1", feed: false } } as unknown as State["routines"];
  check(st.sessions.woken.run?.id === "r1" && !st.sessions.yours.run && runsPost(st.sessions.woken, { agents: {} }, off) === false, "a run something woke since is still its routine's");

  // As it happens: a run's thread, woken later with a start of its own.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-routine-feed-"));
  const store = createStore({ file: path.join(dir, "agentbook.db"), filesDir: path.join(dir, "files"), legacy: false });
  store.commit({ t: "agent.hello", agent: "a", kind: "claude-code", agent_name: "Claude" } as never);
  store.commit({ t: "launch.add", lid: "run-1", agent: "a", root: "/x", prompt: "Look at the build.", files: [], routine: { id: "r1", name: "Check", why: "schedule" } } as never);
  store.commit({ t: "session.hello", proc: "p1", agent: "a", label: "kite", session_id: "s-1", launch: "run-1" } as never);
  store.commit({ t: "session.gone", post: "s-1", reason: "Ended" } as never);
  store.commit({ t: "launch.add", lid: "wake-1", agent: "a", root: "/x", prompt: "The build is done.", files: [], post: "s-1", resume: true } as never);
  store.commit({ t: "session.hello", proc: "p2", agent: "a", label: "kite", session_id: "s-1", launch: "wake-1" } as never);
  const woke = store.state.sessions["s-1"];
  check(woke?.launch === "wake-1" && woke.run?.id === "r1" && runsPost(woke, store.state, off) === false, "as one woken today is", JSON.stringify([woke?.launch, woke?.run]));
  // What a run's agent starts, where agentbook says the prompt (Codex's threads) and where the session's hooks do.
  for (const [lid, how] of [["kid-1", { via: "dash", resume: "kid-1" }], ["kid-2", { via: "terminal" }]] as const) {
    store.commit({ t: "launch.add", lid, agent: "a", root: "/x", prompt: "Check the tests.", own: "", files: [], started_from: "s-1" } as never);
    store.commit({ t: "session.hello", proc: `p-${lid}`, agent: "a", label: lid, session_id: `s-${lid}`, launch: lid } as never);
    store.commit({ t: "message.add", post: `s-${lid}`, from: "human", text: "Check the tests.", ...how } as never);
  }
  const kid = () => store.state.sessions["s-kid-1"];
  check(kid() && !kid().wrote && !store.state.sessions["s-kid-2"].wrote, "what an agent starts a subthread with isn't your writing in it", JSON.stringify([kid()?.wrote, store.state.sessions["s-kid-2"]?.wrote]));
  store.commit({ t: "session.flag", post: "s-kid-1", archived: true } as never);
  store.commit({ t: "message.add", post: "s-kid-1", from: "human", via: "ping", text: "And the docs.", ping: { id: "pg-1", from_post: "s-1" } } as never);
  check(!!kid().pinged && !kid().wrote && !kid().archived, "nor is a ping, which brings back one you archived", JSON.stringify([kid().pinged, kid().wrote, kid().archived]));
  store.commit({ t: "message.add", post: "s-kid-1", from: "human", via: "dash", text: "Only the API's" } as never);
  check(!!kid().wrote, "and what you write there is");
  store.commit({ t: "message.add", post: "s-kid-2", from: "human", via: "dash", text: "Check the tests. All of them" } as never);
  check(!!store.state.sessions["s-kid-2"].wrote, "also when it begins with what the thread was started with");
  // One whose session said hello, with its prompt, before its start knew it (agentbook-cli stopped in between).
  const told = "[agentbook: you're taking over this thread from Claude.]";
  store.commit({ t: "launch.add", lid: "late", agent: "a", root: "/x", prompt: "Look at the build.", note: told, noted: true, own: "", files: [], named: true } as never);
  store.commit({ t: "session.hello", proc: "p-late", agent: "a", label: "late", session_id: "s-late" } as never);
  store.commit({ t: "message.add", post: "s-late", from: "human", via: "terminal", text: `Look at the build.\n\n${told}` } as never);
  const late = () => [store.state.sessions["s-late"], store.state.messages.find((m) => m.post === "s-late"), store.state.launches.late] as const;
  check(!!late()[0].wrote && late()[1]?.via === "terminal" && late()[2].note === told, "a session nobody knows is somebody's in a terminal, and its start keeps what it was told");
  store.commit({ t: "launch.started", lid: "late", session: "s-late" } as never);
  const [thread, first, start] = late();
  check(start.post === "s-late" && start.arrived && !start.note && thread.launch === "late" && !thread.wrote && thread.prompt === "Look at the build." && first?.via === "dash" && first.text === "Look at the build." && first.own === "", "found to be a start of agentbook's, it's that thread, and its prompt is what the start gave it", JSON.stringify(late()));
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });

  // A routine that goes on in a thread: that's a run from when it wrote there until you do.
  const run = (o: object) => ({ id: "x", routine: "r2", page: null, at, ms: 1, ok: true, why: "schedule", v: 1, post: "mine", ...o });
  const r2 = (o: object = {}) => ({ id: "r2", kind: "agent", thread: "mine", on: true, last: run({}), ...o }) as unknown as Routine;
  const where = (r: Routine, runs: object[] = []) => goingOn({ routines: { r2: r }, routine_runs: runs as never }).get("mine");
  check(where(r2())?.at === at && !where(r2({ last: null })) && !where(r2({ archived: { at } })) && !where(r2({ kind: "code" })), "a routine goes on in its thread once it ran there, until it's archived");
  check(where(r2({ last: run({ at: later, skipped: "working" }) }), [run({})])?.at === at && !where(r2({ last: run({ post: "elsewhere" }) }), [run({ post: "elsewhere" })]), "a run that was skipped didn't write there, and nor did one in another thread");
  check(onlyRuns({}, { at }) && onlyRuns({ wrote: at }, { at: later }) && !onlyRuns({ wrote: later }, { at }) && !onlyRuns({}, undefined), "it's a run's until you write there after it");
}

// ---------- three schedulers, one agentbook ----------
let H: ReturnType<typeof hermesHome>;
let CLAUDE = "";
let gateway = "";
const now = Date.now();
const cronSays = (job: string, name: string, what: string) => `[cron:${job} ${name}] ${what}\nCurrent time: Saturday, November 7th, 2026 - 2:47 PM (America/Fortaleza)\nReference UTC: 2026-11-07 17:47 UTC`;
const YOURS = "agent:main:main";
const OC = "agent:main:cron:digest";
const t = await start("routine-feed", 7885, 15, (home) => {
  H = hermesHome(home, path.join(home, "dev", "app"));
  fs.mkdirSync(path.join(H.HERMES_HOME, "cron"));
  const iso = (ms: number) => new Date(now + ms).toISOString();
  fs.writeFileSync(path.join(H.HERMES_HOME, "cron", "jobs.json"), JSON.stringify({ jobs: [{ id: "water09", name: "Water the plants", prompt: "Remind me to water the plants", schedule: { kind: "cron", expr: "0 9 * * *", display: "0 9 * * *" }, enabled: true, state: "scheduled", deliver: "local", created_at: iso(-86400e3), next_run_at: iso(3600e3), last_run_at: iso(-600e3), last_status: "ok" }], updated_at: iso(0) }));
  const OCDIR = path.join(home, "openclaw");
  gateway = path.join(OCDIR, "state.json");
  CLAUDE = path.join(home, "fake-claude");
  for (const d of [OCDIR, CLAUDE, path.join(home, "claude")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, "claude", ".claude.json"), JSON.stringify({ projects: { [path.join(home, "dev", "app")]: { hasTrustDialogAccepted: true } } }));
  const job = (id: string, name: string, message: string, sessionTarget: string) => ({ id, agentId: "main", name, enabled: true, createdAtMs: now - 9 * 86400e3, updatedAtMs: now - 86400e3, schedule: { kind: "cron", expr: "0 8 * * 1-5", tz: "Europe/Lisbon" }, sessionTarget, wakeMode: "now", payload: { kind: "agentTurn", message }, state: { nextRunAtMs: now + 3600e3, lastRunAtMs: now - 600e3, lastRunStatus: "ok", lastDurationMs: 3000 } });
  fs.writeFileSync(
    path.join(OCDIR, "state.json"),
    JSON.stringify({
      agents: [{ id: "main", name: "main", identity: { name: "biscuit", emoji: "🦆" }, workspace: "/Users/me/.openclaw/workspace", model: { primary: "anthropic/claude-opus-5" } }],
      sessions: [
        { key: YOURS, sessionId: "s-main", agentId: "main", derivedTitle: "Weather for the trip", createdAt: now - 3600e3, updatedAt: now - 60e3, hasActiveRun: false, messages: [{ role: "user", content: "Check the weather in Lisbon", timestamp: now - 3600e3 }, { role: "assistant", content: [{ type: "text", text: "Sunny." }], timestamp: now - 3500e3 }, { role: "user", content: cronSays("again", "Weather again", "check the weather again"), timestamp: now - 70e3 }, { role: "assistant", content: [{ type: "text", text: "Still sunny." }], timestamp: now - 60e3 }] },
        { key: OC, sessionId: "s-cron-7", agentId: "main", label: "Automation: Daily digest", createdAt: now - 9 * 86400e3, updatedAt: now - 597e3, messages: [{ role: "user", content: cronSays("digest", "Daily digest", "daily digest"), timestamp: now - 600e3 }, { role: "assistant", content: [{ type: "text", text: "Three things happened today." }], timestamp: now - 597e3 }] },
      ],
      cron: {
        jobs: [
          job("digest", "Daily digest", "daily digest", "isolated"),
          { ...job("again", "Weather again", "check the weather again", `session:${YOURS}`), schedule: { kind: "every", everyMs: 72e3 } },
          { ...job("once", "Launch reminder", "Check the launch", "isolated"), enabled: false, schedule: { kind: "at", at: iso(-600e3) } },
        ],
        runs: [
          { ts: now - 597e3, jobId: "digest", action: "finished", status: "ok", summary: "Three things happened today.", sessionKey: OC, sessionId: "s-cron-7", runId: "run-7", runAtMs: now - 600e3, durationMs: 3000 },
          { ts: now - 700e3, jobId: "digest", action: "finished", status: "ok", runId: "run-6", runAtMs: now - 703e3, durationMs: 3000 },
          { ts: now - 800e3, jobId: "digest", action: "finished", status: "ok", summary: "First report", sessionKey: OC, sessionId: "s-cron-7", runId: "run-5", runAtMs: now - 803e3, durationMs: 3000 },
          { ts: now - 597e3, jobId: "once", action: "finished", status: "ok", summary: "Launched", runId: "sent", runAtMs: now - 600e3, durationMs: 3000 },
        ],
      },
    }),
  );
  return { AGENTBOOK_MACHINE: "tower", ...H.env, FAKE_CLAUDE_DIR: CLAUDE, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_ROUTINES_TICK_MS: "250", AGENTBOOK_OPENCLAW: "1", AGENTBOOK_OPENCLAW_BIN: path.join(TEST, "fake-openclaw.ts"), FAKE_OPENCLAW_DIR: OCDIR, AGENTBOOK_OPENCLAW_SYNC_MS: "300", AGENTBOOK_OPENCLAW_CRON_MS: "1500", AGENTBOOK_OPENCLAW_AGENTS_MS: "1500", AGENTBOOK_OPENCLAW_WS_MS: "5000", AGENTBOOK_NEWS_TURN_MS: "10", AGENTBOOK_NEWS_MS: "200" };
});
try {
  const get = (p: string): Promise<Json> => t.req("GET", p, { cookie: t.cookie });
  const post = (p: string, body: object = {}): Promise<Json> => t.req("POST", p, { cookie: t.cookie, body });
  const enc = encodeURIComponent;
  const feed = async (q = "feed=1") => (await get(`/api/q/feed?${q}&n=100`)) as Json;
  const listed = async (id: string, q?: string) => ((await feed(q)).list || []).includes(`thread:${id}`);
  const on = (id: string) => until(() => listed(id));
  const off = (id: string) => until(async () => !(await listed(id)));
  const addRun = (id: string) => {
    const s = Date.now() / 1000;
    H.db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES (?, 'cron', 'Water the plants', ?, ?, ?)").run(id, s, s, t.project);
    for (const [role, content] of [["user", "Remind me to water the plants"], ["assistant", "Water the ferns today."]]) H.db.prepare("INSERT INTO messages (session_id, role, content, timestamp, finish_reason) VALUES (?, ?, ?, ?, ?)").run(id, role, content, s, role === "assistant" ? "stop" : null);
  };
  const HR = "cron_water09_20261006_080000";
  addRun(HR);

  // One of agentbook's own: its run is a session of Claude's that says hello with the launch.
  const runs: string[] = [];
  const made = await post("/api/routines", { name: "Morning digest", prompt: "Summarize what my agents did yesterday.", agent: "claude", root: t.project, schedule: "0 8 * * 1-5" });
  const rid = made.id as string;
  check(made.status === 200 && made.feed === true, "a new routine posts to the feed", JSON.stringify(made).slice(0, 300));
  const runIt = async () => {
    const n = runs.length + 1;
    const sid = `${n}ddddddd-0000-4000-8000-00000000000${n}`; // its first 8 are its short id
    fs.writeFileSync(path.join(CLAUDE, "next.txt"), sid);
    const r = await post(`/api/routines/${rid}/run`);
    const lid = await until(async () => {
      const x = (await get(`/api/routines/${rid}`)).runs || [];
      return x.length >= n && x[0].lid;
    });
    check(r.status === 200 && lid, `run ${n} starts`, JSON.stringify((await get(`/api/routines/${rid}`)).runs).slice(0, 900));
    return { proc: `box-r${n}`, sid, lid: lid as string };
  };
  const hello = async (x: { proc: string; sid: string; lid: string }) => {
    await t.hello({ proc: x.proc, label: `kite-${x.proc}`, session_id: x.sid, launch: x.lid });
    const id = (await until(async () => (await get(`/api/routines/${rid}`)).runs?.find((r: Json) => r.lid === x.lid)?.post)) as string;
    runs.push(id);
    await t.req("POST", `/api/procs/${x.proc}/status`, { body: { state: "idle", text: "Done", turn: "end" } });
    return id;
  };
  const first = await runIt();
  const R1 = await hello(first);
  check((await on(R1)) && (await on(HR)) && (await on(OC)), "each one's run is on the feed, as before");

  // Each switched off on its own page.
  const tab = await t.openTab();
  await tab.go("#/flows");
  check(await until(() => tab.js(`[...document.querySelectorAll(".flow-entry")].some(row => row.innerText.includes("Weather again") && /Every 72 seconds/.test(row.innerText + row.querySelector(".fw-next").title))`)), "A provider interval keeps the exact number of seconds");
  await tab.go("#/flows?view=runs");
  const occurrences = `Array.from(document.querySelectorAll(".flow-run")).filter(r=>r.querySelector("strong").innerText==="Daily digest")`;
  check(await until(() => tab.js(`${occurrences}.length === 3 && ${occurrences}.filter(x => x.hash === "#/threads/${enc(OC)}").length === 2`)), "Three OpenClaw checks retain separate rows while both reports open one thread");
  const past = `document.querySelector('.flow-run[href*="once?run=sent"]')`;
  check(await until(() => tab.js(`${past}?.innerText.includes("Launched")`)), "An OpenClaw one-off stays in Runs after completion");
  await tab.shot("flow-provider-runs");
  const state = JSON.parse(fs.readFileSync(gateway, "utf8"));
  state.cron.jobs = state.cron.jobs.filter((j) => j.id !== "once");
  state.cron.runs = state.cron.runs.filter((r) => r.jobId !== "once");
  fs.writeFileSync(gateway, JSON.stringify(state));
  check(await until(async () => (await get("/api/agents/openclaw-main/routines")).past?.some((j) => j.id === "once"), 15000), "The same gateway can still read a retired job");
  await tab.go("#/flows");
  await tab.go("#/flows?view=runs");
  check(await until(() => tab.js(`${past}?.innerText.includes("Launched")`)), "Reloaded Runs keeps the result when the provider expires the one-off");
  await tab.js(`${past}?.click()`);
  check(await until(() => tab.js(`document.querySelector(".runs")?.innerText.includes("Launched") && !document.querySelector(".rail-card")`)), "A retired job shows evidence without schedule controls");
  const input = `document.querySelector('.rail-card input[aria-label="Post to feed"]')`;
  const flip = async (href: string, want: boolean, shot?: string) => {
    await tab.go(href);
    const there = await until(() => tab.js(`${input}?.checked === ${!want}`));
    if (shot) await tab.shot(`${shot}-${want ? "off" : "on"}`);
    await tab.js(`${input}?.closest("label").click()`);
    const flipped = await until(() => tab.js(`${input}?.checked === ${want}`));
    await sleep(250);
    if (shot && !want) await tab.shot(`${shot}-off`);
    return !!there && !!flipped;
  };
  const hermes = (await get(`/api/sessions/${HR}`)).agent as string;
  const pages: [string, string, string][] = [
    ["agentbook's", `#/routines/${rid}`, R1],
    ["Hermes's", `#/agents/${hermes}/routines/water09`, HR],
    ["OpenClaw's", "#/agents/openclaw-main/routines/digest", OC],
  ];
  const before = (await feed()).counts;
  for (const [whose, href, run] of pages) {
    check(await flip(href, false, whose.split("'")[0].toLowerCase()), `${whose} page has the switch, on until you turn it off`, String(await tab.js(`document.querySelector(".rail-card")?.innerText`)));
    check(await off(run), "and its run leaves the feed");
  }
  const after = await feed();
  check(before.threads - after.counts.threads === 3, "and the feed's counts", JSON.stringify([before, after.counts]));
  check((await listed(YOURS)) && (await get("/api/agents/openclaw-main/routines/again")).feed === null, "a job that writes in a thread of yours has no switch, and the thread stays");
  check((await post("/api/agents/openclaw-main/routines/digest/feed", { on: "no" })).status === 400 && (await post("/api/agents/claude/routines/x/feed", { on: false })).status === 409, "only on or off, and only for an agent whose jobs start threads");
  check((await listed(HR, "agent=" + enc(hermes))) && (await listed(R1, "filter=all")), "they're still on their agent's page");
  check(await listed(OC, "feed=1&q=" + enc("Three things happened")), "and in the feed's search");
  check((await get(`/api/routines/${rid}`)).runs?.some((r: Json) => r.post === R1), "and on the routine's page");

  // The next runs stay off from their first moment, while they start too.
  const HR2 = "cron_water09_20261007_080000";
  addRun(HR2);
  // Told something else: the same start twice within seconds is refused.
  await post(`/api/routines/${rid}`, { prompt: "Summarize what my agents did today." });
  const second = await runIt();
  check(!((await feed()).list || []).includes(`launch:${second.lid}`) && ((await feed("filter=all")).list || []).includes(`launch:${second.lid}`), "a run that's starting is off the feed too");
  const R2 = await hello(second);
  await until(async () => (await get(`/api/sessions/${HR2}`)).status === 200);
  check(!(await listed(R2)) && !(await listed(HR2)), "and the next runs never reach the feed");

  // No line on the bell for a long turn of one.
  const proc = (p: string, body: object) => t.req("POST", `/api/procs/${second.proc}/${p}`, { body });
  const turn = async () => {
    await proc("status", { state: "working", text: "Working", turn: "start" });
    await sleep(60);
    await proc("messages", { text: "Four threads finished.", from: "agent", via: "terminal" });
    await proc("status", { state: "idle", text: "Done", turn: "end" });
  };
  const bell = async () => ((await get("/api/q/side")).data?.added || []).some((x: Json) => x.kind === "news" && x.id === R2);
  await turn();
  await sleep(900);
  check(!(await bell()), "a long turn of one ending isn't on the bell");
  await post(`/api/routines/${rid}/feed`, { on: true });
  await turn();
  check(await until(bell), "as one is when its routine posts");
  await post(`/api/routines/${rid}/feed`, { on: false });
  check(await off(R2), "and the run is off the feed again");

  // One shows all the same: it needs you, you pinned it, or you wrote in it.
  const asked = await proc("questions", { title: "Post the digest?", options: ["Yes", "No"] });
  check(await on(R2), "a run that needs you is on the feed", JSON.stringify(asked).slice(0, 300));
  await post(`/api/questions/${asked.id}/answer`, { value: "Yes" });
  check(await off(R2), "until you answer");
  await post("/api/pins", { post: R2, pinned: true });
  check(await on(R2), "one you pinned is");
  await post("/api/pins", { post: R2, pinned: false });
  check(await off(R2), "until you unpin it");
  await post(`/api/sessions/${enc(R2)}/messages`, { text: "Only the merged ones, please" });
  check((await on(R2)) && !(await listed(R1)), "and one you wrote in stays, without the others");

  // What a run started is off the feed with it, and one of those that needs you shows both.
  const S = (await t.hello({ proc: "box-sub", label: "wren", session_id: "sess-sub" })).post as string;
  await post(`/api/sessions/${enc(S)}/from`, { from: R1 });
  check(S && (await get(`/api/sessions/${enc(S)}`)).started_from === R1 && !((await feed("feed=1&subs=1")).list || []).includes(`thread:${S}`), "a run's subthread is off the feed too", String(S));
  const subAsked = await t.req("POST", "/api/procs/box-sub/questions", { body: { title: "Merge?", options: ["Yes", "No"] } });
  check(await on(R1), "and the run shows while that needs you");
  await post(`/api/questions/${subAsked.id}/answer`, { value: "Yes" });
  check(await off(R1), "until you answer");

  // Off as you make one, and by an agent.
  await tab.go("#/routines");
  check(await until(() => tab.click('.flow-head a[href="#/flows/new"]')), "New flow");
  const box = `document.querySelector('.flow-where input[name="feed"]')`;
  check(await until(() => tab.js(`${box}?.checked === true`)), "a new routine's form has the switch, on", String(await tab.js(`document.querySelector("main")?.innerText.slice(0, 600)`)));
  await tab.click('.flow-edit [data-f="flow"]');
  await tab.type("Quiet check");
  await tab.click('.flow-edit [data-f="prompt"]');
  await tab.type("Look at the build.");
  await tab.js(`${box}?.closest("label").click()`);
  await until(() => tab.js(`${box}?.checked === false`));
  await sleep(250);
  await tab.shot("form");
  await tab.js(`document.querySelector(".flow-edit .pw-ehead .btn--dark")?.click()`);
  const quiet = await until(async () => ((await get("/api/routines")).routines || []).find((r: Json) => r.name === "Quiet check"));
  check(quiet?.feed === false, "and makes one whose runs stay off", JSON.stringify(quiet)?.slice(0, 300));
  await post(`/api/routines/${rid}`, { prompt: "Summarize the week." });
  check((await get(`/api/routines/${rid}`)).feed === false, "a change to something else keeps the setting");
  const agents = await t.req("POST", "/api/procs/box-1/routines", { body: { kind: "agent", name: "Nightly triage", prompt: "Triage new issues.", schedule: "0 22 * * *", feed: false } });
  check(agents.status === 200 && (await get(`/api/routines/${agents.id}`)).feed === false, "an agent makes one that stays off, when you ask for that", JSON.stringify(agents).slice(0, 300));
  const code = await t.req("POST", "/api/procs/box-1/routines", { body: { name: "Ping", thread: "this", schedule: "1m", feed: false, code: "export default async () => ({})" } });
  check(code.status === 400 && /start no threads/.test(code.error), "and not a code routine, whose runs are no threads", JSON.stringify(code).slice(0, 300));

  // The run's thread says which routine, for one of the agent's own too.
  await tab.go(`#/threads/${HR}`);
  check(await until(() => tab.js(`!!document.querySelector('.post-head a[href="#/flows/job:${enc(hermes)}/water09"]')`)), "a run's thread links to its routine");
  await tab.go(`#/threads/${enc(R1)}`);
  check(await until(() => tab.js(`!!document.querySelector('.post-head a[href="${pages[0][1]}"]')`)), "agentbook's own too");

  // On again, from the same switch.
  for (const [whose, href, run] of pages) check((await flip(href, true)) && (await on(run)), `${whose} switched on again posts to the feed`);

  // The same on any of its runs: Hide flow posts on the feed's card, Show flow posts on the run's page and in Chat.
  const watch = (id: string) => `document.querySelector('[data-watch-routine="${id}"]')`;
  const says = (id: string, words: string) => until(() => tab.js(`${watch(id)}?.textContent.trim() === ${JSON.stringify(words)}`));
  const toasted = () => tab.js(`[...document.querySelectorAll("[role=status], .toast")].map((x) => x.innerText).join(" ")`);
  // agentbook's run has a subthread with the latest message, so that's the tab it opens on: the run's buttons are on its own.
  const ownTab = async (id: string) => {
    const it = `[data-sub-tabs="${id}"] [data-sub-tab=""]`;
    if (await until(() => tab.js(`!!document.querySelector('${it}')`))) await tab.click(it);
  };
  await post("/api/pins", { post: HR2, pinned: true });
  await tab.go("#/");
  await ownTab(R1);
  check((await says(HR, "Hide flow posts")) && (await says(R1, "Hide flow posts")) && (await says(OC, "Hide flow posts")), "each one's run has Hide flow posts on the feed");
  check(await tab.js(`!${watch(YOURS)} && !!document.querySelector('[data-flag="hidden"]') && !${watch("sess-a")}`), "and no other thread has");
  await tab.js(`${watch(HR)}.scrollIntoView({ block: "center" })`);
  const labels = (id: string) => `[...(${watch(id)}?.closest(".post-acts").querySelectorAll("button, a") || [])].map((x) => x.textContent.trim()).join()`;
  check((await tab.js(labels(HR))) === "Pin,Hide flow posts,Hide,Archive", "in the place of Watch", String(await tab.js(labels(HR))));
  check(await tab.js(`!!${watch(HR)}.closest(".post-acts").parentElement.closest("[data-thread], article")?.querySelector('a[href="#/threads/${HR}"]')`), "and the card still opens the thread");
  // Its buttons on one line: how many lines the row they're in has, and that none's words break.
  const lines = (id: string) => `(() => { const b = [...(${watch(id)}?.closest(".post-acts").querySelectorAll("button, a") || [])].map((x) => x.getBoundingClientRect()).filter((r) => r.width); return b.length ? new Set(b.map((r) => Math.round((r.top + r.bottom) / 2 / 8))).size + (Math.max(...b.map((r) => r.height)) > 44 ? 1 : 0) : 0; })()`;
  check((await tab.js(lines(HR))) === 1, "with the card's other buttons, on one line", String(await tab.js(lines(HR))));
  await tab.shot("card");
  await tab.js(`${watch(HR)}.click()`);
  check((await until(() => tab.js(`!${watch(HR)}`))) && (await off(HR)), "clicked, the routine's runs leave the feed at once");
  check(await says(HR2, "Show flow posts"), "but one you pinned, which says Show flow posts");
  check(/Water the plants is off the feed\./.test(String(await toasted())), "the toast names the routine", String(await toasted()));
  await tab.shot("unwatched");
  await tab.js(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Undo")?.click()`);
  check((await says(HR, "Hide flow posts")) && (await on(HR)), "Undo puts them back on the feed");
  await post("/api/pins", { post: HR2, pinned: false });
  for (const [whose, run] of [["agentbook's", R1], ["OpenClaw's", OC], ["Hermes's", HR]]) {
    await tab.go(`#/threads/${enc(run)}`);
    if (run === R1) await ownTab(R1);
    await says(run, "Hide flow posts");
    await tab.js(`${watch(run)}?.click()`);
    check((await says(run, "Show flow posts")) && (await off(run)), `${whose} run has the button on its page too, and says which way it goes`);
  }
  check((await tab.js(lines(HR))) === 1, "on one line there too", String(await tab.js(lines(HR))));
  await tab.shot("page");
  await tab.js(`${watch(HR)}.click()`);
  check((await says(HR, "Hide flow posts")) && (await on(HR)), "and Show flow posts there posts them again");
  check((await get(`/api/agents/${hermes}/routines/water09`)).feed === true && (await get(`/api/routines/${rid}`)).feed === false, "it's the same setting as the routine's page has");

  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go(pages[1][1]);
  const panel = `document.querySelector(".panel-btn")`;
  await until(() => phone.js(`!!${input} && !!${panel}`));
  await phone.js(`${panel}?.click()`);
  const seen = await until(() => phone.js(`(() => { const r = ${input}?.closest("label").getBoundingClientRect(); return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`));
  await sleep(300);
  await phone.shot("phone");
  check(seen && (await phone.js("document.documentElement.scrollWidth <= innerWidth")), "on a phone the switch is in the page's panel, and fits");
  await phone.go("#/");
  await until(() => phone.js(`!!${watch(HR)}`));
  await phone.js(`${watch(HR)}?.scrollIntoView({ block: "center" })`);
  await sleep(200);
  await phone.shot("card-phone");
  check((await phone.js(lines(HR))) === 1 && (await phone.js("document.documentElement.scrollWidth <= innerWidth")), "and so does a run's card, its buttons on one line", String(await phone.js(lines(HR))));
  await phone.go(`#/threads/${enc(HR)}`);
  await until(() => phone.js(`!!${watch(HR)}`));
  await sleep(200);
  await phone.shot("page-phone");
  check((await phone.js(lines(HR))) === 1 && (await phone.js("document.documentElement.scrollWidth <= innerWidth")), "and the run's page", String(await phone.js(lines(HR))));

  // A run whose routine isn't here has nothing to watch: no button for that, and no plain Watch either.
  const gone = await t.openTab(t.cookie, 1280, 900);
  await gone.cdp("Page.enable");
  await gone.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{
    const parse = JSON.parse;
    JSON.parse = (s, f) => parse(s, (k, v) => (k === "runs_post" ? undefined : f ? f(k, v) : v));
    Response.prototype.json = async function () { return JSON.parse(await this.text()); };
  }` });
  await gone.go("#/");
  const acts = (id: string) => `[...([...document.querySelectorAll(".post-acts")].find((x) => x.parentElement.closest("[data-thread], article")?.querySelector('a[href="#/threads/${enc(id)}"]'))?.querySelectorAll("button, a") || [])].map((x) => x.textContent.trim()).join()`;
  await until(() => gone.js(`!!${acts(HR)}`));
  check((await gone.js(acts(HR))) === "Pin,Hide,Archive", "a run whose routine isn't here has no Watch either", String(await gone.js(acts(HR))));
  check(String(await gone.js(acts(YOURS))).split(",").includes("Watch"), "a thread that's no run keeps Watch", String(await gone.js(acts(YOURS))));

  // Chat has it in a conversation's menu, with Pin.
  const wide = await t.openTab(t.cookie, 1440, 900);
  await wide.go("#/");
  await until(() => wide.js(`!!document.querySelector(".list-head .mp-now")`));
  await wide.click(".list-head .mp-now");
  await wide.click('.mp-list [data-mode="chat"]');
  await until(() => wide.js(`!!document.querySelector('[data-chat-thread="${HR}"]')`));
  await wide.click(`[data-chat-thread="${HR}"]`);
  await until(() => wide.js(`!!document.querySelector(".cm-menu button")`));
  await wide.click(".cm-menu button");
  const item = `document.querySelector('[data-chat-do="routine"]')`;
  check(await until(() => wide.js(`${item}?.textContent.trim() === "Hide flow posts"`)), "Chat has Hide flow posts in a run's menu", String(await wide.js(`document.querySelector(".cm-menu")?.innerText`)));
  await wide.shot("chat");
  await wide.js(`${item}?.click()`);
  check(await off(HR), "and does the same");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, `the test ran to its end: ${(e as Error).stack}`);
} finally {
  await t.end();
}
