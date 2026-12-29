// Fallbacks: a thread whose agent can't go on (out of usage, its API down after its pickups, or stuck) taken over by the
// first agent on that one's list that can (shared/fallbacks.ts). This machine does it by itself, so it works with no page
// open; the page's Continue button asks for the same, and Switch back undoes it. One that's signed out waits for its
// person to sign it in again: only Continue hands its thread on.
//
// What a thread keeps (session.fallback) goes in before each step: being picked (no `agent`), taken over (`agent`, and
// `lid` when that's a thread of its own), or none could (`out`). So a restart in between goes on from there (recover).
// Each fallback is tried once until its person writes again, so two that are both out never pass a thread back and forth.
// One agent at a time works in its folder: a stuck turn is stopped before another starts, and the queue goes with it.

import { execFile } from "node:child_process";
import { elsewhere, held, outOf, samePick, tookOver, whyStopped } from "../shared/fallbacks.ts";
import type { Fallback, FallbackPick, FallbackWhy, Limit } from "../shared/fallbacks.ts";
import { modeUnder, mostUnder } from "../shared/subthreads.ts";
import { inRun } from "../shared/pipelines.ts";
import { capsOf } from "../shared/runtimes.ts";
import { conversationOf } from "../shared/store.ts";
import type { OpKind, OpOf } from "../shared/ops.ts";
import type { LiveLine } from "../shared/api.ts";
import type { Message, Session, State } from "../shared/types.ts";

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

  /* ---------- what sets it off ---------- */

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
    picking.add(host.id);
    commit({ t: "session.fallback", post: host.id, fallback: { why: was?.why || why, at: new Date().toISOString(), tried: was?.tried || [], ...(was?.was ? { was: was.was } : {}), ...(was?.limit ? { limit: was.limit } : {}), ...(was?.resets ? { resets: was.resets } : {}) } });
    return pick(host.id, before)
      .catch((e) => {
        log(`fallbacks: ${host.label}: ${e.message}`);
        const s = state.sessions[host.id];
        if (s?.fallback && !s.fallback.agent) none(s, s.fallback);
      })
      .finally(() => {
        picking.delete(host.id);
        // It ended as it started, before this was done with it.
        const f = state.sessions[host.id]?.fallback;
        if (elsewhere(f) && state.launches[f.lid]?.error) begin(state.sessions[host.id], f.why);
        else if (!holding(host.id)) h.release(host.id);
      });
  }
  function none(s: Session, f: Fallback, soonest?: string) {
    commit({ t: "session.fallback", post: s.id, fallback: { why: f.why, at: new Date().toISOString(), out: true, ...(f.limit ? { limit: f.limit } : {}), ...(soonest ? { resets: soonest } : {}) } });
    log(`${s.label}: none of its fallbacks can take it`);
  }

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
      if (await take(s, p, { ...f, tried }, before)) return;
      if (over()) return;
    }
    none(state.sessions[post], f, resets.sort()[0]);
  }

  async function take(s: Session, p: FallbackPick, f: Fallback, before: string | null): Promise<boolean> {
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
      return true;
    }
    // Never more than the thread's own agent could do without asking. One with no modes of its own does what it does.
    const kind = state.agents[p.agent].kind;
    const most = mostUnder(s);
    const mode = modeUnder(kind, most, most);
    if (mode === null || (!capsOf(kind).modes.length && (most === "plan" || most === "ask"))) return false;
    const lid = h.launchId();
    const cwd = s.cwd || s.root;
    const { prompt, note } = await brief(s, from, f, before);
    if (state.sessions[s.id]?.fallback?.at !== f.at) return true;
    commit({ t: "session.fallback", post: s.id, fallback: { ...to, lid } });
    h.settle(s.id);
    const r = await h.start({ lid, agent: p.agent, prompt, note, own: "", files: [], ...(cwd ? { root: cwd } : {}), worktree: false, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}), ...(mode ? { mode } : {}) });
    if (r?.error) {
      log(`${s.label}: ${name} couldn't take it over: ${r.error}`);
      // Back to being picked, for the next on the list.
      if (state.sessions[s.id]?.fallback?.lid === lid) commit({ t: "session.fallback", post: s.id, fallback: f });
      return false;
    }
    log(`${s.label}: ${name} takes it over`);
    linked(s.id);
    return true;
  }

  /* ---------- what it's told ---------- */

  const sayWhy = (f: Fallback): string =>
    f.why === "usage" ? `it's out of usage${f.limit ? ` (its ${f.limit} limit)` : ""}` : f.why === "login" ? "its login expired" : f.why === "account" ? "its account was refused" : f.why === "down" ? "its API stayed down" : `it was stuck: nothing new for ${Math.round(STUCK_MS / 60e3) || 1} minutes`;
  const status = (cwd: string | null | undefined) =>
    new Promise<string>((done) => {
      if (!cwd) return done("");
      execFile("git", ["-C", cwd, "status", "--short", "--branch"], { timeout: 10e3, maxBuffer: 1 << 20 }, (e, out) => done(e ? "" : String(out).trimEnd()));
    });
  async function brief(s: Session, from: string, f: Fallback, before: string | null): Promise<{ prompt: string; note: string }> {
    const person = h.person();
    const mid = before ? state.sessions[before] : null;
    const said: (Message & { who?: string })[] = [
      ...conversationOf(state, s.id).filter((m) => m.via !== "side"),
      // Without what it was started with, which this thread has already.
      ...(mid ? conversationOf(state, mid.id).slice(1).map((m) => ({ ...m, who: state.agents[mid.agent]?.name })) : []),
    ].filter((m) => m.text && !m.poll);
    const last = said.findLast((m) => m.from === "human" && !m.ping && !m.hook);
    const prompt = cut(last?.text || s.prompt || s.title || "Carry on with this thread.", 12000).trim();
    const files = (last?.files || []).map((x) => state.files.find((y) => y.id === (typeof x === "string" ? x : x.id))).filter((x) => x?.stored).map((x) => `  ${x.name}: ${x.stored}`);
    const git = (await status(s.cwd || s.root)).split("\n");
    const cwd = s.cwd || s.root;
    const plan = (s.plan || []).map((x) => `  [${x.status === "completed" ? "x" : x.status === "in_progress" ? "now" : " "}] ${cut(x.text, 200)}`);
    const recent = said.slice(-10).map((m) => `  ${m.from === "human" ? person : m.who || from}: ${cut(m.text.replace(/\s+/g, " ").trim(), 1500)}`);
    const note = [
      `[agentbook: you're taking over this thread from ${from}, which can't go on: ${sayWhy(f)}. What's above is the last thing ${person} wrote there. ${from} may have done some of it already, so look at what's there and carry on; don't start over. ${from} has stopped, and what ${person} writes there comes to you until they switch back.`,
      cwd ? `You work in the same folder, ${cwd}${s.branch ? `, on branch ${s.branch}` : ""}: what's uncommitted there is this thread's work, now yours to go on with. The same limits hold for you: what needs ${person}'s OK still does.` : "",
      s.title ? `The thread: "${cut(s.title, 200)}"${s.text ? `. ${cut(s.text, 600)}` : ""}` : "",
      files.length ? `Files with that message:\n${files.join("\n")}` : "",
      plan.length ? `Its plan:\n${plan.slice(0, 30).join("\n")}` : "",
      git[0] ? `git status there now:\n${git.slice(0, 60).map((x) => `  ${x}`).join("\n")}${git.length > 60 ? `\n  and ${git.length - 60} more` : ""}` : "",
      recent.length ? `The last of the conversation:\n${recent.join("\n")}` : "",
      "ab_thread_read reads the rest of the thread.]",
    ];
    return { prompt, note: note.filter(Boolean).join("\n\n") };
  }

  /* ---------- once it's there ---------- */

  // The start that takes a thread over became a thread: what waits for that one goes to it.
  function linked(host: string): void {
    const s = state.sessions[host];
    const post = postOf(s?.fallback);
    if (!s || !post || s.fallback.post === post) return;
    commit({ t: "session.fallback", post: host, fallback: { ...s.fallback, post } });
    const waiting = state.messages.filter((m) => m.post === host && m.from === "human" && (m.queued || state.outbox.some((o) => o.mid === m.id && o.post === host && !o.delivered)));
    if (!waiting.length) return;
    commit({ t: "message.drop", post: host, mids: waiting.map((m) => m.id) });
    for (const m of waiting) commit({ t: "message.add", post, from: "human", via: "dash", text: m.text, files: (m.files || []).map((x) => (typeof x === "string" ? x : x.id)), queue: true });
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
    commit({ t: "session.fallback", post: host.id, fallback: { ...f, tried: [{ agent: f.agent, ...(f.model ? { model: f.model } : {}) }] } });
  }

  /* ---------- the page's buttons ---------- */

  const no = (status: number, error: string): Answer => ({ error, status });
  // Continue: the first fallback that can takes it now, whether or not they switch by themselves.
  async function go(post: string): Promise<Answer> {
    const s = state.sessions[post];
    if (!able(s)) return s && inRun(state, s) ? no(409, "Retry the step on the run's thread.") : no(404, "No such thread here.");
    if (holding(post)) return {};
    if (s.busy || !s.failed) return no(409, "This thread can go on by itself.");
    if (!listOf(s)?.list.length) return no(409, `${state.agents[s.agent]?.name || "This agent"} has no fallbacks.`);
    await begin(s, whyStopped(s.failed.error) || "down");
    const f = state.sessions[post]?.fallback;
    return f?.out ? no(409, "Every fallback is out too.") : {};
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
      const waits = (live?.step?.kind === "tool" && !live.step.done) || h.helpers(s) || state.questions.some((q) => q.post === s.id && !q.answered);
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
      const why = whyStopped(op.failed);
      const s = state.sessions[op.post];
      // Claude's API down: its own pickups first (gaveUp).
      if (why && s && !(why === "down" && state.agents[s.agent]?.kind === "claude-code")) failed(op.post, why);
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
  // the next.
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
          }
        }
      }
    }, RECOVER_MS).unref();
  }
  const timer = setInterval(() => tick(), Math.max(250, Math.min(60e3, STUCK_MS / 4)));
  timer.unref();

  return { heard, gaveUp, holding, target, written, go, back, recover, tick, hostOf };
}
