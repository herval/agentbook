// Fallbacks: a thread whose agent can't go on (out of usage, its API down after its pickups, or stuck) taken over by the
// first agent on that one's list that can (shared/fallbacks.ts). This machine does it by itself, so it works with no page
// open; the page's Continue button asks for the same, and Switch back undoes it. One that's signed out waits for its
// person to sign it in again: only Continue hands its thread on.
//
// What a thread keeps (session.fallback) goes in before each step: being picked (no `agent`), taken over (`agent`, and
// `lid` when that's a thread of its own), or none could (`out`). So a restart in between goes on from there (recover).
// Each fallback is tried once until its person writes again, so two that are both out never pass a thread back and forth.
// One agent at a time works in its folder: a stuck turn is stopped before another starts, and the queue goes with it.
// A start that couldn't take a thread over keeps whose it was for (`over`), so made again (Trust and retry, Retry), it
// takes that thread over, if nobody has it by then (again), with the access that thread has then.

import { execFile } from "node:child_process";
import { elsewhere, held, outOf, refusedWords, samePick, tookOver, whyStopped } from "../shared/fallbacks.ts";
import type { Fallback, FallbackPick, FallbackWhy, Limit, Refusal } from "../shared/fallbacks.ts";
import { modeOver } from "../shared/subthreads.ts";
import { goalOpen, unanswered } from "../shared/goals.ts";
import { inRun } from "../shared/pipelines.ts";
import { capsOf } from "../shared/runtimes.ts";
import type { Mode } from "../shared/runtimes.ts";
import { conversationOf } from "../shared/store.ts";
import type { OpKind, OpOf } from "../shared/ops.ts";
import type { LiveLine } from "../shared/api.ts";
import type { Launch, Message, RoutineRef, Session, State } from "../shared/types.ts";

type Answer = { error?: string; status?: number } & Record<string, unknown>;
export interface FallbackHost {
  state: State;
  commit: <T extends OpKind>(op: OpOf<T>) => unknown;
  log: (...a: unknown[]) => void;
  launchId: () => string;
  person: () => string;
  // Whether an agent can start a thread here now.
  ready: (agent: string) => boolean;
  // Its usage limits as last read, or null when they can't be.
  limits: (agent: string) => Promise<Limit[] | null>;
  // Whether its model can be switched for its next turn.
  switches: (s: Session) => boolean;
  start: (args: Record<string, unknown>) => Promise<Answer>;
  // Whether a start agentbook-cli stopped during is there after all, found by what it was given: its session's process runs
  // now. One that's found is tied to its start.
  came: (lid: string) => Promise<boolean>;
  // The folder a thread works in, trusted for `agent` too where its own agent has it trusted.
  trust: (s: Session, agent: string) => Promise<unknown>;
  stop: (post: string, force?: boolean) => Promise<Answer>;
  // What it's doing this moment, and whether its subagents are at work.
  live: (s: Session) => LiveLine | null;
  helpers: (s: Session) => boolean;
  // No retry of its own any more; and its queue going on.
  settle: (post: string) => void;
  release: (post: string) => void;
}

const STUCK_MS = Number(process.env.AGENTBOOK_STUCK_SEC || 15 * 60) * 1e3;
const LIMITS_WAIT_MS = 8e3;
const STOP_WAIT_MS = 15e3;
const RECOVER_MS = Number(process.env.AGENTBOOK_FALLBACK_RECOVER_MS || 5e3);
// How long a start that was on its way as agentbook-cli stopped has to turn up after that: a minute.
const TURNS_UP_MS = RECOVER_MS * 12;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const same = (a?: string | null, b?: string | null) => {
  const plain = (x?: string | null) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return !!plain(a) && !!plain(b) && (plain(a).includes(plain(b)) || plain(b).includes(plain(a)));
};
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export function createFallbacks(h: FallbackHost) {
  const { state, commit, log } = h;
  const picking = new Set<string>();
  // Starts of a thread switched back before they were threads: stopped as they turn up.
  const unwanted = new Set<string>();

  const listOf = (s: Session) => state.agents[s.agent]?.fallbacks || null;
  // Nor a step of a pipeline's run: only that thread can say what came of the step, and the run gives it to another agent.
  const able = (s: Session | undefined): s is Session => !!s && !s.cloud && !s.off && !s.archived && !inRun(state, s);
  const postOf = (f: Fallback | null | undefined): string | null => {
    if (!elsewhere(f)) return null;
    const id = f.post || state.launches[f.lid]?.post || Object.values(state.sessions).find((s) => s.launch === f.lid)?.id;
    return id && state.sessions[id] ? id : null;
  };
  // The thread that thread `post` took over, if it did.
  const hostOf = (post: string): Session | null => {
    const lid = state.sessions[post]?.launch;
    return Object.values(state.sessions).find((s) => s.id !== post && elsewhere(s.fallback) && (s.fallback.post === post || (!!lid && s.fallback.lid === lid))) || null;
  };
  const holding = (post: string): boolean => held(state.sessions[post]?.fallback);
  // The thread that has it meanwhile, once that's there.
  const standIn = (post: string): string | null => (holding(post) ? postOf(state.sessions[post].fallback) : null);

  /* ---------- what sets it off ---------- */

  // Why a thread's agent can't go on, from the error that ended its turn. Not Claude's API down: its own pickups come
  // first (gaveUp).
  const whyOf = (s: Session | undefined, error: string | null | undefined): FallbackWhy | null => {
    const why = s && whyStopped(error);
    return why === "down" && state.agents[s.agent]?.kind === "claude-code" ? null : why || null;
  };
  // `post`'s agent can't go on: the next on the list of the agent whose thread it is, when that switches by itself.
  function failed(post: string, why: FallbackWhy): void {
    const s = state.sessions[post];
    const host = hostOf(post) || s;
    if (!able(host) || (host === s && elsewhere(host.fallback)) || !listOf(host)?.auto) return;
    // Its own agent signed out: its person signs in again, and it goes on. (A fallback that is: on to the next.)
    if (host === s && why === "login") return;
    begin(host, why, host === s ? null : post);
  }
  // Another is picked for `host`. What's kept of why is what stopped its own agent, whoever stopped after that.
  function begin(host: Session, why: FallbackWhy, before: string | null = null): Promise<void> | null {
    if (picking.has(host.id) || !listOf(host)?.list.length) return null;
    const was = host.fallback && !host.fallback.out ? host.fallback : null;
    const start = was?.lid ? state.launches[was.lid] : null;
    const refused = start?.error ? refusing(was, { agent: start.agent }) : was?.refused;
    picking.add(host.id);
    commit({ t: "session.fallback", post: host.id, fallback: { why: was?.why || why, at: new Date().toISOString(), tried: was?.tried || [], ...(refused ? { refused } : {}), ...(was?.was ? { was: was.was } : {}), ...(was?.limit ? { limit: was.limit } : {}), ...(was?.resets ? { resets: was.resets } : {}) } });
    // The one that had it hears nothing more of it: what waits there is for whoever goes on.
    if (before) {
      h.settle(before);
      handOn(before, host.id);
    }
    return pick(host.id, before)
      .catch((e) => {
        log(`fallbacks: ${host.label}: ${e.message}`);
        const s = state.sessions[host.id];
        if (s?.fallback && !s.fallback.agent) none(s, s.fallback);
      })
      .finally(() => {
        picking.delete(host.id);
        // It ended as it started, before this was done with it, or its first turn did.
        const f = state.sessions[host.id]?.fallback;
        const there = state.sessions[postOf(f)];
        const why = there && !there.busy ? whyOf(there, there.failed?.error) : null;
        if (elsewhere(f) && state.launches[f.lid]?.error) begin(state.sessions[host.id], f.why);
        else if (why) failed(there.id, why);
        else if (!holding(host.id)) h.release(host.id);
      });
  }
  function none(s: Session, f: Fallback, soonest?: string) {
    commit({ t: "session.fallback", post: s.id, fallback: { why: f.why, at: new Date().toISOString(), out: true, ...(f.refused ? { refused: f.refused } : {}), ...(f.limit ? { limit: f.limit } : {}), ...(soonest ? { resets: soonest } : {}) } });
    log(`${s.label}: none of its fallbacks can take it`);
  }
  // Those that couldn't start, with one more.
  const refusing = (f: Fallback | null, x: Refusal): Refusal[] => [...(f?.refused || []).filter((y) => y.agent !== x.agent), x];

  /* ---------- who takes it ---------- */

  const limitsOf = (agent: string): Promise<Limit[] | null> => Promise.race([h.limits(agent).catch(() => null), sleep(LIMITS_WAIT_MS).then(() => null)]);
  async function pick(post: string, before: string | null): Promise<void> {
    const s = state.sessions[post];
    let f = s.fallback;
    // Switched back, or archived, while this looked.
    const over = () => !able(state.sessions[post]) || state.sessions[post].fallback?.at !== f.at;
    const own = f.why === "usage" ? await limitsOf(s.agent) : null;
    if (over()) return;
    const hit = outOf(own, s.model);
    if (hit && !f.limit) f = { ...f, ...hit };
    const resets = f.resets ? [f.resets] : [];
    let tried = f.tried || [];
    for (const p of listOf(s)?.list || []) {
      if (tried.some((x) => samePick(x, p)) || !h.ready(p.agent) || !capsOf(state.agents[p.agent]?.kind).guests) continue;
      const mine = p.agent === s.agent;
      // The same agent only helps on another model, and not while its sign-in or its account is what's wrong.
      if (mine && (!p.model || same(p.model, f.was?.model || s.model) || f.why === "login" || f.why === "account" || (f.why === "usage" && !own))) continue;
      const out = outOf(mine && own ? own : await limitsOf(p.agent), p.model);
      if (over()) return;
      if (out) {
        if (out.resets) resets.push(out.resets);
        continue;
      }
      tried = [...tried, p];
      const no = await take(s, p, { ...f, tried }, before);
      if (!no || over()) return;
      f = { ...f, refused: refusing(f, no) };
    }
    none(state.sessions[post], f, resets.sort()[0]);
  }

  // -> how it couldn't start, or null once it has the thread (or nobody wants it to any more).
  async function take(s: Session, p: FallbackPick, f: Fallback, before: string | null): Promise<Refusal | null> {
    const name = state.agents[p.agent].name;
    const { lid: _l, post: _p, ...rest } = f;
    const to = { ...rest, agent: p.agent, ...(p.model ? { model: p.model } : { model: undefined }), ...(p.effort ? { effort: p.effort } : { effort: undefined }) };
    const from = state.agents[s.agent]?.name || "Its agent";
    if (p.agent === s.agent && h.switches(s)) {
      const was = f.was || { ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}) };
      commit({ t: "session.fallback", post: s.id, fallback: { ...to, was } });
      h.settle(s.id);
      commit({ t: "session.model", post: s.id, model: p.model });
      if (p.effort) commit({ t: "session.effort", post: s.id, pick: p.effort !== s.effort ? p.effort : null });
      commit({ t: "event.deliver", post: s.id, event: { type: "note", text: `Your last turn stopped: ${sayWhy(f)}. This thread goes on with you, on another model: carry on where that turn left off, with the last thing ${h.person()} asked.` } });
      log(`${s.label}: goes on on ${p.model}`);
      return null;
    }
    const lid = h.launchId();
    const cwd = s.cwd || s.root;
    const { prompt, note, routine, goal } = await brief(s, from, f, before, capsOf(state.agents[p.agent]?.kind).goals);
    const { mode, error } = modeOver(s, state.agents[p.agent]);
    if (error) return { agent: p.agent, error };
    await h.trust(s, p.agent);
    if (state.sessions[s.id]?.fallback?.at !== f.at) return null;
    commit({ t: "session.fallback", post: s.id, fallback: { ...to, lid } });
    h.settle(s.id);
    const r = await h.start({ lid, agent: p.agent, prompt, note, own: "", files: [], over: s.id, ...(goal ? { goal } : {}), ...(routine ? { routine } : {}), ...(cwd ? { root: cwd } : {}), worktree: false, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}), ...(mode ? { mode } : {}) });
    if (r?.error) {
      log(`${s.label}: ${name} couldn't take it over: ${r.error}`);
      // Back to being picked, for the next on the list.
      if (state.sessions[s.id]?.fallback?.lid === lid) commit({ t: "session.fallback", post: s.id, fallback: f });
      return { agent: p.agent, ...(state.launches[lid]?.error ? {} : { error: cut(r.error, 300) }) };
    }
    log(`${s.label}: ${name} takes it over`);
    linked(s.id);
    return null;
  }

  /* ---------- what it's told ---------- */

  const sayWhy = (f: Fallback): string =>
    f.why === "usage" ? `it's out of usage${f.limit ? ` (its ${f.limit} limit)` : ""}` : f.why === "login" ? "its login expired" : f.why === "account" ? "its account was refused" : f.why === "down" ? "its API stayed down" : `it was stuck: nothing new for ${Math.round(STUCK_MS / 60e3) || 1} minutes`;
  const status = (cwd: string | null | undefined) =>
    new Promise<string>((done) => {
      if (!cwd) return done("");
      execFile("git", ["-C", cwd, "status", "--short", "--branch"], { timeout: 10e3, maxBuffer: 1 << 20 }, (e, out) => done(e ? "" : String(out).trimEnd()));
    });
  // A message as the prompt of the one that takes over.
  const asked = (m: Message): string => cut(m.text, 12000).trim();
  // Those that took thread `host` over, in turn, each with when it started (`before`: the last of them, whose start is
  // from before that was kept).
  function stoodIn(host: string, before: string | null = null): { id: string; at: string }[] {
    const all = Object.values(state.launches).filter((l) => l.post && !l.resume && l.over === host && state.sessions[l.post]).map((l) => ({ id: l.post, at: l.at }));
    if (before && state.sessions[before] && !all.some((x) => x.id === before)) all.push({ id: before, at: state.sessions[before].started });
    return all.sort((a, b) => a.at.localeCompare(b.at));
  }
  // What was said in a thread: with its own agent, and with each of those while it had the thread (`who`).
  function saidIn(s: Session, before: string | null): (Message & { who?: string })[] {
    const own = conversationOf(state, s.id).filter((m) => m.via !== "side");
    const all = stoodIn(s.id, before);
    const theirs = all.map(({ id, at }, i) => {
      // Its person writes to its own agent again once it's switched back.
      const back = own.findIndex((m) => m.from === "human" && m.at > at);
      const until = [all[i + 1]?.at, own[back]?.at].filter(Boolean).sort()[0];
      // Without what it was started with, which was said before.
      const said = conversationOf(state, id).slice(1).filter((m) => !until || m.at < until);
      return { back, said: said.map((m) => ({ ...m, who: state.agents[state.sessions[id].agent]?.name })) };
    });
    const at = (n: number) => theirs.filter((x) => x.back === n).flatMap((x) => x.said);
    // Without what waits for a turn to end, which goes to the next one after this (linked).
    return [...own.flatMap((m, i) => [...at(i), m]), ...at(-1)].filter((m) => m.text && !m.poll && !m.queued);
  }
  // `routine`: the one whose run it goes on with, when that's what the thread was on. `goal`: its prompt is the goal the
  // thread works toward, which one with a /goal of its own (`goals`) goes on with.
  async function brief(s: Session, from: string, f: Fallback, before: string | null, goals: boolean): Promise<{ prompt: string; note: string; routine: RoutineRef | null; goal: boolean }> {
    const person = h.person();
    const said = saidIn(s, before);
    const last = said.findLast((m) => m.from === "human" && !m.ping && !m.hook && !m.goal);
    const goal = goals && goalOpen(s.goal) && s.goal.state !== "paused";
    const prompt = goal ? s.goal.text : last ? asked(last) : cut(s.prompt || s.title || "Carry on with this thread.", 12000).trim();
    // (Not a job of its agent's own scheduler, which is that agent's.)
    const routine = last?.routine ? (last.routine.why === "cron" ? null : last.routine) : (!s.wrote && s.run) || null;
    const files = (last?.files || []).map((x) => state.files.find((y) => y.id === (typeof x === "string" ? x : x.id))).filter((x) => x?.stored).map((x) => `  ${x.name}: ${x.stored}`);
    const git = (await status(s.cwd || s.root)).split("\n");
    const cwd = s.cwd || s.root;
    const plan = (s.plan || []).map((x) => `  [${x.status === "completed" ? "x" : x.status === "in_progress" ? "now" : " "}] ${cut(x.text, 200)}`);
    const recent = said.slice(-10).map((m) => `  ${m.goal ? "agentbook" : m.from === "human" ? person : m.who || from}: ${cut(m.text.replace(/\s+/g, " ").trim(), 1500)}`);
    const note = [
      `[agentbook: you're taking over this thread from ${from}, which can't go on: ${sayWhy(f)}. ${goal ? "What's above is the goal the thread works toward" : `What's above is the last thing ${person} wrote there`}. ${from} may have done some of it already, so look at what's there and carry on; don't start over. ${from} has stopped, and what ${person} writes there comes to you until they switch back.`,
      cwd ? `You work in the same folder, ${cwd}${s.branch ? `, on branch ${s.branch}` : ""}: what's uncommitted there is this thread's work, now yours to go on with. The same limits hold for you: what needs ${person}'s OK still does.` : "",
      s.title ? `The thread: "${cut(s.title, 200)}"${s.text ? `. ${cut(s.text, 600)}` : ""}` : "",
      files.length ? `Files with that message:\n${files.join("\n")}` : "",
      plan.length ? `Its plan:\n${plan.slice(0, 30).join("\n")}` : "",
      git[0] ? `git status there now:\n${git.slice(0, 60).map((x) => `  ${x}`).join("\n")}${git.length > 60 ? `\n  and ${git.length - 60} more` : ""}` : "",
      recent.length ? `The last of the conversation:\n${recent.join("\n")}` : "",
      "ab_thread_read reads the rest of the thread.]",
    ];
    return { prompt, note: note.filter(Boolean).join("\n\n"), routine, goal };
  }

  /* ---------- once it's there ---------- */

  // What waits on a thread: its person's messages that wait for its turn to end, or that its agent hasn't got yet.
  const unheard = (m: Message) => state.outbox.filter((o) => o.mid === m.id && o.post === m.post && !o.delivered);
  const waitingOn = (post: string): Message[] => state.messages.filter((m) => m.post === post && m.from === "human" && (m.queued || unheard(m).length));
  // Those go to another thread instead, each as it was sent: with what its agent was to be told with it, and whose words
  // it is (a routine's, a ping, a pick).
  function handOn(from: string, to: string, all = waitingOn(from)): void {
    // (News for a goal only to one that can have the goal: any other leaves it paused where it is, and its news with it.)
    all = all.filter((m) => !m.goal || capsOf(state.agents[state.sessions[to]?.agent]?.kind).goals);
    if (!all.length) return;
    const notes = all.map((m) => {
      const e = unheard(m)[0]?.event;
      return e && "text" in e && e.text?.startsWith(m.text) ? e.text.slice(m.text.length).trim() : "";
    });
    commit({ t: "message.drop", post: from, mids: all.map((m) => m.id) });
    all.forEach((m, i) => commit({ t: "message.add", post: to, from: "human", via: m.via || "dash", text: m.text, files: (m.files || []).map((x) => (typeof x === "string" ? x : x.id)), queue: true, ...(notes[i] ? { note: notes[i] } : {}), ...(m.own === undefined ? {} : { own: m.own }), routine: m.routine, ping: m.ping, hook: m.hook, wait: m.wait, poll: m.poll, goal: m.goal }));
  }
  // The start that takes a thread over became a thread: what waits for that one goes to it. What it was started with it
  // has: that stays where it was said, and goes to nobody again.
  function linked(host: string): void {
    const s = state.sessions[host];
    const f = s?.fallback;
    const post = postOf(f);
    if (!elsewhere(f) || !post || f.post === post) return;
    commit({ t: "session.fallback", post: host, fallback: { ...f, post } });
    const all = waitingOn(host);
    const first = all.findLast((m) => !m.queued && asked(m) === state.launches[f.lid]?.prompt);
    if (first) commit({ t: "outbox.ack", oids: unheard(first).map((o) => o.oid) });
    handOn(host, post, all.filter((m) => m !== first));
  }
  // Where what's written to a thread goes: the thread that took it over, or null for itself; "starting" until that's
  // there. `written`: its person wrote, so each fallback can be tried again.
  async function target(post: string): Promise<string | null | "starting"> {
    const f = () => state.sessions[post]?.fallback;
    for (let i = 0; i < 100 && holding(post) && !postOf(f()); i++) await sleep(300);
    if (!holding(post)) return null;
    return postOf(f()) || "starting";
  }
  function written(post: string): void {
    const host = hostOf(post) || state.sessions[post];
    const f = host?.fallback;
    if (!tookOver(f) || (f.tried || []).length < 2) return;
    const { refused: _r, ...rest } = f;
    commit({ t: "session.fallback", post: host.id, fallback: { ...rest, tried: [{ agent: f.agent, ...(f.model ? { model: f.model } : {}) }] } });
  }

  /* ---------- the page's buttons ---------- */

  const no = (status: number, error: string): Answer => ({ error, status });
  // Who has the thread a start was to take over: another fallback, or its own agent, which goes on. Null while it's
  // still that start's to take.
  function taken(l: Launch): string | null {
    const s = l.over ? state.sessions[l.over] : null;
    if (!able(s)) return null;
    const f = s.fallback;
    if (holding(s.id) || picking.has(s.id)) return f?.agent ? `${state.agents[f.agent]?.name || "Another agent"} has this thread now.` : "Another agent is taking this thread over.";
    // (A stuck turn that was stopped leaves no error: only that none could take it.)
    return s.busy || !(s.failed || f?.out) ? `${state.agents[s.agent]?.name || "The thread's agent"} is back on this thread.` : null;
  }
  const notHere = (s: Session | undefined): Answer => (s && inRun(state, s) ? no(409, "Retry the step on the run's thread.") : no(404, "No such thread here."));
  // A start that couldn't take its thread over, made again from the box that says why (Trust and retry, Accept and retry,
  // Retry): the thread is its to take over now, unless someone has it. `start` makes it, as the same start, in the mode
  // the thread's access leaves it now, which can have changed since it was first made. Any other start goes as it went.
  async function again(l: Launch, start: (mode: Mode | null | undefined) => Promise<Answer>): Promise<Answer> {
    if (!l.over) return start(l.mode);
    const s = state.sessions[l.over];
    const who = taken(l);
    if (who) return no(409, who);
    if (!able(s)) return notHere(s);
    const a = state.agents[l.agent];
    if (!h.ready(l.agent)) return no(409, a?.hidden ? `${a.name} is deactivated.` : `${a?.name || "That agent"} can't start threads here now.`);
    const { mode, error } = modeOver(s, a);
    if (error) return no(409, error);
    const was = s.fallback || null;
    const p: FallbackPick = { agent: l.agent, ...(l.model ? { model: l.model } : {}), ...(l.effort ? { effort: l.effort } : {}) };
    picking.add(s.id);
    try {
      commit({ t: "session.fallback", post: s.id, fallback: { why: was?.why || whyStopped(s.failed?.error) || "down", at: new Date().toISOString(), ...(was?.was ? { was: was.was } : {}), ...(was?.limit ? { limit: was.limit } : {}), ...p, lid: l.id, tried: [p] } });
      const r = await start(mode).catch((e): Answer => no(500, e.message));
      if (r?.error) {
        // It couldn't this time either: nobody has it, as before.
        if (state.sessions[s.id]?.fallback?.lid === l.id) commit({ t: "session.fallback", post: s.id, fallback: was });
        return r;
      }
      h.settle(s.id);
      log(`${s.label}: ${state.agents[l.agent]?.name || l.agent} takes it over, started again`);
      linked(s.id);
      return r;
    } finally {
      picking.delete(s.id);
    }
  }
  // Continue: the first fallback that can takes it now, whether or not they switch by themselves. With `lid`: that start,
  // which couldn't take it, made again as it went (Retry).
  async function go(post: string, lid?: string): Promise<Answer> {
    if (lid) {
      const l = state.launches[lid];
      if (!l?.error || l.over !== post) return no(409, "Only a start that couldn't start goes again.");
      return again(l, (mode) => h.start({ again: true, lid, agent: l.agent, prompt: l.prompt, note: l.note, own: "", files: [], over: post, ...(l.goal ? { goal: true } : {}), ...(l.routine ? { routine: l.routine } : {}), ...(l.root ? { root: l.root } : {}), worktree: false, ...(l.model ? { model: l.model } : {}), ...(l.effort ? { effort: l.effort } : {}), ...(mode ? { mode } : {}) }));
    }
    const s = state.sessions[post];
    if (!able(s)) return notHere(s);
    if (holding(post)) return {};
    if (s.busy || !s.failed) return no(409, "This thread can go on by itself.");
    if (!listOf(s)?.list.length) return no(409, `${state.agents[s.agent]?.name || "This agent"} has no fallbacks.`);
    await begin(s, whyStopped(s.failed.error) || "down");
    const f = state.sessions[post]?.fallback;
    return f?.out ? no(409, refusedWords(f, (id) => state.agents[id]?.name || id) || "Every fallback is out too.") : {};
  }
  async function back(post: string): Promise<Answer> {
    const s = state.sessions[post];
    const f = s?.fallback;
    if (!f) return {};
    const there = postOf(f);
    if (there && state.sessions[there].busy) {
      const r = await halt(there);
      if (!r) return no(409, `${state.agents[f.agent]?.name || "The fallback"} didn't stop. Stop that turn, then switch back.`);
    } else if (elsewhere(f) && !there) unwanted.add(f.lid);
    if (there) h.settle(there);
    if (tookOver(f) && !f.lid) {
      commit({ t: "session.model", post, model: f.was?.model || null });
      if (f.was?.effort) commit({ t: "session.effort", post, pick: f.was.effort !== state.sessions[post].effort ? f.was.effort : null });
    }
    if (state.sessions[post].failed) commit({ t: "session.status", post, failed: null });
    commit({ t: "session.fallback", post, fallback: null });
    return {};
  }

  /* ---------- stuck ---------- */

  // Its turn stopped, as Stop does, then for good where its runtime can: whether it did.
  async function halt(post: string): Promise<boolean> {
    for (const force of [false, true]) {
      const r = await h.stop(post, force).catch((e): Answer => ({ error: e.message }));
      if (r?.error) continue;
      for (let i = 0; i < STOP_WAIT_MS / 250 && state.sessions[post]?.busy; i++) await sleep(250);
      if (!state.sessions[post]?.busy) return true;
    }
    return false;
  }
  const quiet = new Map<string, { sig: string; at: number }>();
  function tick(now = Date.now()): void {
    const seen = new Set<string>();
    for (const s of Object.values(state.sessions)) {
      if (!s.busy || s.state === "waiting" || s.state === "done" || !able(s)) continue;
      const host = hostOf(s.id) || s;
      if (!listOf(host)?.auto || picking.has(host.id) || (host === s && elsewhere(s.fallback))) continue;
      const live = h.live(s);
      // A command or a subagent of its at work, or a question to its person: it waits for those.
      const waits = (live?.step?.kind === "tool" && !live.step.done) || h.helpers(s) || state.questions.some((q) => q.post === s.id && unanswered(q));
      const sig = JSON.stringify([live, s.turn_started, s.doing, state.messages.findLast((m) => m.post === s.id)?.id]);
      const was = quiet.get(s.id);
      seen.add(s.id);
      if (waits || was?.sig !== sig) quiet.set(s.id, { sig, at: now });
      else if (now - was.at >= STUCK_MS) {
        quiet.set(s.id, { sig, at: now });
        void stuck(s.id).catch((e) => log(`fallbacks: ${s.label}: ${e.message}`));
      }
    }
    for (const id of quiet.keys()) if (!seen.has(id)) quiet.delete(id);
  }
  async function stuck(post: string): Promise<void> {
    const paused = state.sessions[post].queue_paused;
    log(`${state.sessions[post].label}: nothing new for ${Math.round(STUCK_MS / 1e3)}s, so it's stopped for a fallback`);
    if (!(await halt(post))) return log(`${state.sessions[post]?.label}: it didn't stop, so nothing takes it over`);
    failed(post, "stuck");
    if (!paused && state.sessions[post]?.queue_paused === "stopped") commit({ t: "session.paused", post, paused: null });
  }

  /* ---------- the machine's news ---------- */

  function heard(op: { t: string; post?: string; lid?: string; turn?: string; failed?: string | null }): void {
    if (op.t === "session.status" && op.turn === "end" && op.failed) {
      const why = whyOf(state.sessions[op.post], op.failed);
      if (why) failed(op.post, why);
    }
    if (op.t === "launch.fail") {
      const host = Object.values(state.sessions).find((s) => elsewhere(s.fallback) && s.fallback.lid === op.lid && !s.fallback.post);
      if (host) begin(host, host.fallback.why);
    }
    if (op.t === "session.hello" || op.t === "launch.started") {
      for (const s of Object.values(state.sessions)) if (elsewhere(s.fallback) && !s.fallback.post) linked(s.id);
      for (const lid of unwanted) {
        const post = state.launches[lid]?.post;
        if (!post || !state.sessions[post]) continue;
        unwanted.delete(lid);
        void halt(post);
      }
    }
  }
  // Its API still doesn't answer after its pickups (runtimes/claude-code/pickup.ts).
  const gaveUp = (post: string) => failed(post, "down");
  // As agentbook-cli starts: one that was being picked is picked again, and one whose start never came to be goes on to
  // the next. One that was on its way can still turn up (turnsUp).
  function recover(): void {
    setTimeout(() => {
      for (const s of Object.values(state.sessions)) {
        const f = s.fallback;
        if (!f || f.out) continue;
        if (!f.agent) begin(s, f.why);
        else if (f.lid && !f.post) {
          linked(s.id);
          const l = state.launches[f.lid];
          if (!l || l.error) {
            // Never sent: it's still to try.
            if (!l) commit({ t: "session.fallback", post: s.id, fallback: { ...f, tried: (f.tried || []).slice(0, -1) } });
            begin(state.sessions[s.id], f.why);
          } else if (!postOf(f)) void turnsUp(s.id, f.lid).catch((e) => log(`fallbacks: ${s.label}: ${e.message}`));
        }
      }
    }, RECOVER_MS).unref();
  }
  // Claude Code starts a session apart from agentbook-cli, so one that was on its way may be at work already, and another
  // beside it would do the same work twice. Once it's found it takes the thread over; not in a minute, it couldn't start.
  async function turnsUp(host: string, lid: string): Promise<void> {
    const waits = () => {
      const f = state.sessions[host]?.fallback;
      return f?.lid === lid && !postOf(f) && !!state.launches[lid] && !state.launches[lid].error;
    };
    for (const until = Date.now() + TURNS_UP_MS; waits(); await new Promise<void>((r) => setTimeout(r, RECOVER_MS).unref())) {
      if ((await h.came(lid)) || Date.now() < until) continue;
      if (waits()) commit({ t: "launch.fail", lid, error: "agentbook-cli stopped during this start." });
    }
  }
  const timer = setInterval(() => tick(), Math.max(250, Math.min(60e3, STUCK_MS / 4)));
  timer.unref();

  return { heard, gaveUp, holding, target, written, taken, again, go, back, recover, tick, hostOf, standIn };
}
