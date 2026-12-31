#!/usr/bin/env node
// The day a task is booked for (server/api/task-days.ts), in one process with a stand-in for the machine and a clock that's
// set: nobody hears before 9:00, at midnight nor from a browser whose clock is behind; who hears then, and that it's nobody
// while an agent is on it; that a lead has heard only once its machine took that; and what its goal sleeps until. With a
// real agent's hooks, over whole days: test/booked.ts.
// Run: node test/task-days.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clock } from "./harness-clock.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-task-days-")));
process.env.AGENTBOOK_HOME = BASE;
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_DAYS_AT", "AGENTBOOK_DAYS_SWEEP_MS"]) delete process.env[k];
const { to } = clock(path.join(BASE, "clock"));
// The eighth of January, a Friday, at an hour of it; or another day of that month.
const at = (hour: number, minute = 0, day = 8): void => to(new Date(2027, 0, day, hour, minute));
const TODAY = "2027-01-08";
at(0, 30);

const { commit, relay, state, storage, accounts } = await import("../server/core/state.ts");
const { AccountTables } = await import("../server/storage/accounts.ts");
const { bellSources } = await import("../server/core/bell.ts");
const { given } = await import("../server/api/tasks.ts");
const { dayCame, sweepDays } = await import("../server/api/task-days.ts");
const { tellLead } = await import("../server/api/goals.ts");
const { postRef } = await import("../server/core/refs.ts");
const { newGoal } = await import("../plugin/shared/goals.ts");

type Loose = Record<string, any>;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (f: () => unknown, ms = 3000): Promise<boolean> => {
  for (let i = 0; i < ms / 10; i++) {
    if (f()) return true;
    await sleep(10);
  }
  return false;
};

for (const [id, username] of [["u1", "oscar"], ["u2", "ana"]]) storage.use(AccountTables).insertUser({ id, username, password: "x", role: "member", created: new Date().toISOString() } as never);
const D = relay.device("d1", { name: "laptop", user_id: "u1" });
const says = (op: Loose) => (D.store.ingest as (op: Loose) => unknown)({ at: new Date().toISOString(), ...op });
for (const [agent, agent_name, kind] of [["codex", "Codex", "codex"], ["claude", "Claude Code", "claude-code"]]) says({ t: "agent.hello", agent, agent_name, kind });
const CODEX = relay.idOf(D, "codex");
const thread = (id: string, agent = "codex", name = "Codex"): string => {
  says({ t: "session.hello", proc: `p-${id}`, session_id: id, agent, agent_name: name, kind: agent === "codex" ? "codex" : "claude-code", label: id, named: true, root: "/w" });
  return relay.idOf(D, id);
};

// The machine: what it's told, and whether it answers. It says what its goals wait for, as a real one does, with a secret in
// that taken out.
let told: { kind: string; args: Loose }[] = [];
let answers = true;
let over = false;
const conn = { closed: false } as Parameters<typeof relay.takeCommands>[2];
const machine = (async () => {
  while (!over) {
    if (!answers) {
      await sleep(10);
      continue;
    }
    for (const c of await relay.takeCommands(D, 50, conn)) {
      const args = (c.args || {}) as Loose;
      told.push({ kind: c.kind, args });
      if (c.kind === "post.booked") says({ t: "session.booked", post: args.post, next: args.next && { ...args.next, text: String(args.next.text).replace("hunter2", "[redacted]") } });
      relay.result(D, c.cid, {});
    }
  }
})();
// Its clock has moved on: it's still on.
const on = (hour: number, minute = 0, day = 8): void => {
  at(hour, minute, day);
  D.seen = D.polled = Date.now();
};
const news = (post: string): string => told.filter((c) => c.kind === "post.goal_news" && c.args.post === post).map((c) => c.args.text).join("\n");
const booked = (post: string): Loose | null | undefined => told.filter((c) => c.kind === "post.booked" && c.args.post === post).at(-1)?.args.next;
// A look at the clock, and what comes of that on the machine.
const nine = async (): Promise<void> => {
  D.seen = D.polled = Date.now();
  sweepDays();
  await sleep(120);
};
const due = (uid: string): string[] => bellSources.flatMap((f) => f(accounts.byId(uid)!, 0, 0)).filter((x) => x.kind === "day").map((x) => `${x.title}: ${x.text}`);
let n = 0;
const task = (text: string, more: Loose = {}): string => {
  const tid = `k-days${++n}`;
  commit({ t: "task.add", tid, owner: "u1", text, later: true, ...more } as never);
  return tid;
};
const sent = (tid: string, post: string | null): void => {
  const launch = `l-${++n}`;
  commit({ t: "task.send", tid, launch, agent: CODEX } as never);
  if (post) commit({ t: "task.linked", tid, launch, post } as never);
};

try {
  // ---------- the hour ----------
  check(!dayCame(TODAY, new Date(2027, 0, 8, 8, 59)) && dayCame(TODAY, new Date(2027, 0, 8, 9, 0)) && dayCame("2027-01-07", new Date(2027, 0, 8, 0, 1)) && !dayCame("2027-01-09", new Date(2027, 0, 8, 23, 59)), "a day is here at 9:00 on it, and one that was missed from midnight on");

  // ---------- a person's own, before 9:00 ----------
  // Tomorrow, to a browser whose clock is behind the hub's, is a day the hub has begun already.
  const ahead = task("Renew the domain", { day: TODAY });
  given(state.tasks[ahead], {}, "u1");
  const theirs = task("Pick the photos", { for: "u1", day: TODAY });
  given(state.tasks[theirs], {}, "u1");
  await nine();
  check(!state.tasks[ahead].told && !state.tasks[theirs].told && !due("u1").length, "past midnight nobody has heard of what's for that day", JSON.stringify(due("u1")));
  on(9);
  await nine();
  check(due("u1").sort().join("; ") === "Pick the photos: Due today; Renew the domain: Due today", "at 9:00 they have", JSON.stringify(due("u1")));
  const now = task("Call the bank", { day: TODAY });
  given(state.tasks[now], {}, "u1");
  await nine();
  check(!!state.tasks[now].told && !due("u1").some((x) => /bank/.test(x)), "after 9:00, what they set for that day themselves is no news to them");
  for (const id of [ahead, theirs, now]) commit({ t: "task.done", tid: id, done: true } as never);

  // ---------- one for an agent, with nobody leading ----------
  const old = thread("old");
  on(12, 0, 1);
  const again = task("Read the bug reports", { agent: CODEX, day: TODAY });
  sent(again, old);
  on(9);
  await nine();
  check(due("u1").join() === "Read the bug reports: Due today. Codex hasn't started.", "a thread it went to a week ago, that does nothing now, is no reason not to say so", JSON.stringify(due("u1")));
  sent(again, thread("fresh"));
  check(!due("u1").length, "once one is on it that day, that's no longer so", JSON.stringify(due("u1")));
  says({ t: "session.flag", post: "fresh", archived: true });
  check(!due("u1").length, "nor when that one is put away");

  commit({ t: "task.done", tid: again, done: true } as never);
  const gone = task("Translate the page", { agent: "grok", day: TODAY });
  await nine();
  check(due("u1").join() === "Translate the page: Due today. The agent picked is gone.", "of one for an agent they don't have any more, they hear that", JSON.stringify(due("u1")));
  commit({ t: "task.done", tid: gone, done: true } as never);

  const going = task("Check the links", { agent: CODEX, day: "2027-01-09" });
  sent(going, thread("busy"));
  says({ t: "session.status", post: "busy", state: "working", turn: "start" });
  const coming = task("Count the downloads", { agent: CODEX, day: "2027-01-09" });
  on(8, 55, 9);
  sent(coming, null);
  on(9, 0, 9);
  says({ t: "session.status", post: "busy", state: "working", turn: "start" });
  await nine();
  check(!!state.tasks[going].told && !state.tasks[going].told!.bell && !!state.tasks[coming].told && !due("u1").length, "one that's at work on it from before, or on its way, is on it", JSON.stringify([state.tasks[going].told, state.tasks[coming].told, due("u1")]));

  // ---------- one that a lead booked ----------
  on(10);
  const lead = thread("lead", "claude", "Claude Code");
  says({ t: "session.goal", post: "lead", goal: newGoal("Version 2 is out", "you", new Date().toISOString()) });
  const hers = task("Write the release notes", { agent: CODEX, day: "2027-01-09", lead, from: lead });
  check((await until(() => booked("lead"))) && booked("lead")?.day === "2027-01-09", "its goal sleeps until that day", JSON.stringify(told));
  told = [];
  on(0, 5, 9);
  await nine();
  check(!told.length && !state.tasks[hers].told, "and at midnight it goes on sleeping, though that's the last thing it booked", JSON.stringify(told));
  // Its machine is off at 9:00, though the hub has yet to see that.
  answers = false;
  await sleep(80);
  on(9, 0, 9);
  D.polls = 1;
  check((await tellLead(postRef(lead)!, "Are you there?", 50)) === false && !relay.waiting(D).some((c) => c.kind === "post.goal_news"), "told while its machine doesn't take that, it hasn't heard, and nothing is left to tell it twice", JSON.stringify(relay.waiting(D)));
  D.polls = 0;
  D.seen = D.polled = 0;
  sweepDays();
  await sleep(50);
  check(!state.tasks[hers].told, "nobody is said to have heard while that's off");
  answers = true;
  on(9, 20, 9);
  // It gets another day just as it's told of this one.
  sweepDays();
  commit({ t: "task.edit", tid: hers, day: "2027-01-11" } as never);
  await until(() => news("lead"));
  await sleep(50);
  check(/Write the release notes/.test(news("lead")) && !state.tasks[hers].told, "one that got another day meanwhile hasn't been told of that", JSON.stringify(state.tasks[hers].told));
  told = [];
  on(9, 0, 11);
  await nine();
  check(/Write the release notes/.test(news("lead")) && state.tasks[hers].told?.lead === lead, "so it is, on that day", JSON.stringify([told, state.tasks[hers].told]));
  check((await until(() => booked("lead") === null)) === true, "and then there's nothing its goal waits for", JSON.stringify(told));

  // ---------- a secret in its words ----------
  told = [];
  task("Try the password hunter2", { agent: CODEX, day: "2027-01-20", lead, from: lead });
  await until(() => booked("lead"));
  for (let i = 1; i < 8; i++) {
    on(9, i * 6, 11);
    await nine();
  }
  check(told.filter((c) => c.kind === "post.booked").length === 1, "what comes back from its machine with that taken out isn't sent there again and again", String(told.filter((c) => c.kind === "post.booked").length));

  // ---------- booked by a thread on Admin with no goal ----------
  // It's told as it books something for that day: it has as long as a start takes.
  on(11, 0, 12);
  const admin = thread("admin", "claude", "Claude Code");
  const quick = task("Tidy the changelog", { agent: CODEX, day: "2027-01-12", lead: admin, from: admin });
  commit({ t: "task.told", tid: quick, day: "2027-01-12", lead: admin } as never);
  on(11, 5, 12);
  await nine();
  check(!due("u1").some((x) => /changelog/.test(x)), "its person doesn't hear that nothing has started while that can still be on its way", JSON.stringify(due("u1")));
  on(11, 20, 12);
  await nine();
  check(due("u1").some((x) => /^Tidy the changelog: Due today\. Codex hasn't started\.$/.test(x)), "and does when nothing came of it", JSON.stringify(due("u1")));
} finally {
  over = true;
  await machine;
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
