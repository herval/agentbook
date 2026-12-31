// Goals (shared/goals.ts, design/goals.md): what keeps a thread with one going. Its agent's own /goal goes round after
// round, and checks for itself whether the end is reached; this puts it to sleep while there's nothing to do but wait,
// wakes it with what happened, and keeps how it stands on the thread (session.goal).
//
// A round costs what a turn costs, so one that only waits is money for nothing. The rounds are held (`hold`) while a
// thread it started is at work, while it asks its person something (or its last turn ended saying it needs them, or can't
// go on: ab_verdict), while a hook of its own waits (ab_when), while work
// it left going will wake it, and while a message waits in its queue, which goes in between two rounds. They go on
// (`go`) once none of that holds. How each agent is held and let go is its runtime's (Runtime.goals): Claude Code's Stop
// hook asks as each round ends (`holding`), Codex's goal is paused, Hermes's waits on this process, and Antigravity, whose
// rounds agentbook runs itself (runtimes/kit/goal.ts), isn't asked for another.
//
// What one of its threads asks about the work goes to it first (`firstToAsk`), and to their person once it passes that on,
// lets it lie, or its goal is over.
//
// What happened reaches it as one message, whatever happened meanwhile, in its own machine's words (goalHeader): the
// threads it started, seen here, and what its server saw (post.goal_news). Everything about where it stands is in the
// record, so a restart of agentbook-cli goes on from there (recover); news not told by then is made up for by the
// nudge, which any goal that's idle with nothing to wait for gets.

import { dayOf, dayWords } from "../shared/days.ts";
import { namesThread, wholeName } from "../shared/ids.ts";
import { ADMIN_WAKES } from "../shared/admin.ts";
import { HOOK_HEADER, settles, threadNow, waitingFor } from "../shared/hooks.ts";
import { agentStarted } from "../shared/subthreads.ts";
import { capsOf } from "../shared/runtimes.ts";
import { conversationOf, endedAsking, PASSING_ERRORS } from "../shared/store.ts";
import { checked, GOAL_HEADER, GOAL_MAX, goalAfter, goalAsk, goalGiven, goalHeader, goalIn, goalOpen, goalRests, goesIn, isLeadAsk, leadYes, limited, limitFrom, limitHit, LOOKED, newGoal, sameGoal, withLead } from "../shared/goals.ts";
import type { BookedNext, Goal, GoalCheck, GoalMost, GoalState, GoalWaits } from "../shared/goals.ts";
import type { OpKind, OpOf } from "../shared/ops.ts";
import type { Hook, Iso, Message, Question, Session, SessionFailure, State } from "../shared/types.ts";
import type { Going } from "./runtimes/runtime.ts";

type Answer = { error?: string; status?: number } & Record<string, unknown>;

// A thread's goal as its agent has it now, read off that agent: its words and when they were set there, how it stands,
// what it has used, and the checks it made, oldest first, each by when (one that was told before is passed over).
export interface GoalSeen {
  text: string;
  set: Iso;
  state: "on" | "paused" | "blocked" | "over" | "done" | "cleared";
  // Since when it stands like that, where its agent says so, or was heard saying so.
  at?: Iso;
  checks?: { at: Iso; met: boolean; why: string | null }[];
  rounds?: number;
  tokens?: number;
  ms?: number;
  // Why it's blocked, when none of its checks says so.
  why?: string;
}
export type GoalHad = Pick<GoalSeen, "text" | "set">;
// What its runtime does for it.
export interface GoalDriver {
  // Its rounds stop after the one it's on, `why` in a few words. Asked once, as that starts to hold.
  hold?(s: Session, why: string): Promise<unknown> | unknown;
  // They go on: true when its agent starts the next one by itself, false when it takes a message.
  go?(s: Session): Promise<boolean> | boolean;
  // The goal its agent goes toward now, and when that was set there: null for none, undefined when that can't be told.
  has?(s: Session): Promise<GoalHad | null | undefined> | GoalHad | null | undefined;
  // What it left going that wakes it, where that's more than its runtime lists for its thread (Runtime.going): its
  // subagents too.
  left?(s: Session): Going[];
  // What its agent does once the goal is met, where it's the agent that says so: a few words for what wakes it.
  met?: string;
  // It tells its agent what one that leads is told, with the goal's words (RuntimeContext.goalFacts).
  tells?: boolean;
}
export interface GoalsHost {
  state: State;
  commit: <T extends OpKind>(op: OpOf<T>) => unknown;
  log: (...a: unknown[]) => void;
  person: () => string;
  // A thread's runtime's part; null for an agent that takes no goals.
  driver: (s: Session) => GoalDriver | null;
  // The thread another one took over for its agent (cli/fallbacks.ts), whether one is away that way, and the thread that
  // has it meanwhile.
  hostOf: (post: string) => Session | null;
  away: (post: string) => boolean;
  standIn: (post: string) => string | null;
  // Whether a question waits for its person, one its agent asked.
  asking: (q: Question) => boolean;
  // Whether it takes a slash command from here now, or it's open in a terminal.
  ready: (s: Session) => Promise<true | "terminal" | "agent">;
  // What it left going between its turns, whether a message is already waking it, and whether its runtime takes a turn
  // up again by itself that an error cut off.
  going: (s: Session) => Going[];
  resuming: (s: Session) => boolean;
  retries: (s: Session) => boolean;
  // What its last round did, of what its steps show (GoalCheck.did), since `since`; and whether it did something through
  // agentbook since then, which no step shows.
  did: (s: Session, since: Iso) => Promise<GoalCheck["did"]>;
  acted: (post: string, since: Iso) => boolean;
  // A message of the machine's own to a thread, after what it's on; and one its person's to its agent (a /goal).
  say: (post: string, text: string) => Promise<Answer>;
  type: (post: string, text: string, o?: { same?: boolean }) => Promise<Answer>;
  // One more wake of today's, or null when it had them all (cli/gate.ts).
  wake: (post: string) => { wake: number; max: number } | null;
}

const ms = (name: string, or: number): number => Number(process.env[name] || or);
// How long what happens to several threads at once is collected before it goes in, as one.
const GATHER_MS = ms("AGENTBOOK_GOAL_GATHER_MS", 2000);
// How long the end of a thread's turn waits for its last words. A session's hook brings them, and when it couldn't (agentbook
// starting again), they come from its transcript within 10 seconds (claude-code/replies.ts).
const WORDS_MS = 12e3;
// How long a goal is idle with nothing to wait for before it's nudged, and one that hasn't had its first turn.
const SETTLE_MS = ms("AGENTBOOK_GOAL_SETTLE_MS", 10e3);
const FIRST_MS = SETTLE_MS * 9;
// How long a thread that was started may take to its first turn, and a start to become a thread (its repo cloned, its
// worktree made).
const BEGIN_MS = 2 * 60e3;
const START_MS = 15 * 60e3;
// How long ab_threads waits for one before it answers without it (server/api/admin-threads.ts).
const ANSWER_MS = 20e3;
// How long one that waits only for a command it left running is left to it. One that's never over (a dev server) would
// have it sleep for good.
const LEFT_MS = ms("AGENTBOOK_GOAL_LEFT_MS", 10 * 60e3);
const LOOK_MS = ms("AGENTBOOK_GOAL_LOOK_MS", 20e3);
// What didn't get to it is sent again after these.
const AGAIN_MS = [1, 4, 20].map((n) => n * ms("AGENTBOOK_GOAL_AGAIN_MS", 30e3));
// How long a lead has a question of one of its threads, once it was told, and one that couldn't be told (a long round).
const ASKED_MS = ms("AGENTBOOK_GOAL_ASKED_MS", 10 * 60e3);
const UNTOLD_MS = ASKED_MS * 3;
// How long the end of one of its threads is left to a wait of the lead's own (ab_when) to tell; and how long past its
// deadline such a wait still counts, which its server looks at every minute.
const HOOKED_MS = ms("AGENTBOOK_GOAL_HOOKED_MS", 60e3);
const HOOK_LATE_MS = 3 * 60e3;
// How long one that's over may take to be taken up again, once its goal goes on.
const BACK_MS = 15e3;
// How long an agent may take to go on by itself after an error that passes.
const PASSES_MS = ms("AGENTBOOK_GOAL_PASSES_MS", 30e3);
// How long its agent has to take it that no round follows the one that's stopped.
const HOLD_MS = 2000;
// How long after a stop that was for another agent to go on its own app may still tell of it.
const KEPT_MS = 60e3;
// How long what only watches, or comes round again, is what a thread waits for.
const WATCHES_MS = 30 * 60e3;
// How long one set in its agent's own app is idle before that app isn't going on with it: where it does, the next round
// starts within the minute.
const APP_MS = ms("AGENTBOOK_GOAL_APP_MS", 2 * 60e3);

// agentbook's own tools, which say how it's going or look around here, as an agent that waits does each round too: not a
// round's work. What one of them does get done is known otherwise (GoalsHost.acted).
export const SAYS = /(?:^|_)ab_(?!(?:search|thread_read|mcp)$)[a-z_]+$|^TodoWrite$/;
// What a round did by its steps, those since `since` (GoalCheck.did).
type RoundStep = { kind?: string; at?: Iso; tool?: string; files?: unknown[] };
export function didSteps(steps: RoundStep[] | null | undefined, since: Iso): "changed" | "ran" | "talked" {
  const mine = (steps || []).filter((x) => x.kind === "tool" && (x.at || "") > since && !SAYS.test(x.tool || ""));
  return mine.some((x) => x.files?.length || /^(Edit|Write|NotebookEdit|MultiEdit)$/.test(x.tool || "")) ? "changed" : mine.length ? "ran" : "talked";
}

const quote = (s: unknown, max = 300): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
// What it left running that can be there for good, rather than what's sure to end and wake it: a command, and a monitor or
// a cron that has gone on for a while (from the end of its turn, where nothing says since when).
export function lasting(g: Going, s: Pick<Session, "turn_ended">): boolean {
  const kind = String(g.kind || "");
  if (g.worker || /agent|task|wake/i.test(kind)) return false;
  const since = typeof g.started === "number" ? g.started : Date.parse(g.started || s.turn_ended || "");
  return !/monitor|cron|paced/i.test(kind) || Date.now() - since > WATCHES_MS;
}
const plain = (t: string): string => t.replace(/\s+/g, " ").trim();
// Whether what an agent has is the goal its record says: the words that went there from here, or the part of them that
// agent keeps as the goal.
const isIt = (g: Goal, x: GoalHad): boolean => sameGoal(g.text, x.text) || (x.set >= (g.set || g.at) && plain(g.text).includes(plain(x.text)));

// Something for a lead to hear: a thread's turn that ended or a question it asks, said as it stands when it's told, or
// words the server sent.
type News = { post: string; at: number } | { post: string; qid: string } | { text: string };

export type Goals = ReturnType<typeof createGoals>;
export function createGoals(h: GoalsHost) {
  const { state, commit, log } = h;
  // Threads with a goal that isn't done: what every op is looked at for.
  const open = new Set<string>();
  // Whether each one's rounds were last held here; and those that started a turn since, whose agent is to be told again:
  // what set that turn off may have set its rounds going too.
  const held = new Map<string, boolean>();
  const anew = new Set<string>();
  const news = new Map<string, Map<string, News>>();
  const gathering = new Map<string, NodeJS.Timeout>();
  // Threads news is on its way to.
  const telling = new Set<string>();
  const looking = new Map<string, { timer: NodeJS.Timeout; at: number }>();
  // Nudges in a row that no check followed, and when the last went; and how often in a row it was left to a command
  // still running, each time for longer.
  const nudged = new Map<string, { n: number; at: number; check: string }>();
  const left = new Map<string, number>();
  // The goals held as a round ended, for one its person set in its own app: only those are nudged. And those left there,
  // in the middle of a round: on hold here, and on again as that app goes on.
  const rested = new Set<string>();
  const idled = new Set<string>();
  // Those held for the work they booked, by when the turn started that ended so.
  const resting = new Map<string, Iso>();
  const up = Date.now();
  // When each last went on, or was told something: what it does from then on isn't looking again.
  const fresh = new Map<string, Iso>();
  const lines = new Map<string, Promise<void>>();
  // The questions of their threads leads were told, and when; and the last turn of each thread they heard the end of.
  const toldAt = new Map<string, number>();
  const toldTurn = new Map<string, string>();
  // When a goal was taken off here: what its agent said of it before may still be on its way.
  const gone = new Map<string, Iso>();
  // Starts a lead was told were on their way (a clone, a worktree): it hasn't heard when one of those fails.
  const slow = new Set<string>();
  // The waits of their own leads made (ab_when), till they fire.
  const hooks = new Map<string, Hook>();
  // What its person last said to one whose agent couldn't go on, as it went on with that.
  const wentOn = new Map<string, Iso>();
  // Those an error has stuck, which go on with their next turn; and those stopped for another agent to go on, and when.
  const broke = new Set<string>();
  const kept = new Map<string, number>();
  // Those whose turn is being stopped from here, since when: no round follows, though the goal is on for whoever goes on.
  const ending = new Map<string, number>();
  // The goal each one's agent said it has while the words were still going in, by when they were set.
  const took = new Map<string, Iso>();
  // The threads that took another one over, each with that one, for as long as no start changes.
  let overs: Map<string, string> | null = null;

  /* ---------- the record ---------- */

  const goalOf = (post: string): Goal | null => state.sessions[post]?.goal || null;
  function put(post: string, goal: Goal | null): void {
    if (!state.sessions[post] || JSON.stringify(goalOf(post)) === JSON.stringify(goal)) return;
    if (goal) gone.delete(post);
    else gone.set(post, new Date().toISOString());
    commit({ t: "session.goal", post, goal });
    // One that stands in for another thread's agent has that thread's goal: what becomes of it, that thread shows too, a
    // new one and none at all as well. When its own agent got the words stays as it was, unless they're others now.
    const host = h.hostOf(post);
    if (!host || h.standIn(host.id) !== post) return;
    const was = host.goal || null;
    const { set: _s, ...rest } = goal || ({} as Goal);
    const its = !goal ? null : was?.at === goal.at && sameGoal(was.text, goal.text) ? { ...rest, ...(was.set ? { set: was.set } : {}) } : goal;
    if (JSON.stringify(was) === JSON.stringify(its)) return;
    if (!its) gone.set(host.id, new Date().toISOString());
    commit({ t: "session.goal", post: host.id, goal: its });
  }
  const change = (post: string, to: GoalState, note?: string, at?: Iso): void => {
    const g = goalOf(post);
    if (!g) return;
    idled.delete(post);
    // Set going, it isn't held any longer for the turn that was stopped before.
    if (to === "on") ending.delete(post);
    const { note: _n, ...rest } = goalIn(g, to, at);
    put(post, note ? { ...rest, note } : rest);
  };

  /* ---------- what it waits for ---------- */

  // A message that goes to one once its turn is over. (What's held in the queue is waited for by nobody.)
  const next = (m: Message): boolean => !!m.queued && !!state.sessions[m.post] && goesIn(state.sessions[m.post], m);
  const queued = (post: string): boolean => state.messages.some((m) => m.post === post && next(m));
  // A `/goal` typed here that hasn't got to it: one going in now, or one that waits for its turn to be over too. (It has got
  // there once the round it sets off is on.)
  const goingIn = (post: string): boolean => state.outbox.some((o) => o.post === post && !o.delivered && !o.failed && o.event.type === "message" && o.event.command === "goal");
  const onItsWay = (post: string): boolean => goingIn(post) || state.messages.some((m) => m.post === post && m.queued && m.command === "goal");
  // On its way to it: a slash command, which goes alone once its turn is over, or what starts its next turn.
  // (Not the words of its goal while the round they set off is on.)
  const coming = (s: Session): boolean =>
    telling.has(s.id) || state.outbox.some((o) => o.post === s.id && !o.delivered && !o.failed && o.event.type !== "permission" && (!s.busy || (o.event.type === "message" && !!o.event.command && !(o.event.command === "goal" && !!s.goal?.set && took.get(s.id) === s.goal.set))));
  const asks = (post: string): boolean => state.questions.some((q) => q.post === post && h.asking(q));
  const asksLead = (post: string): boolean => state.questions.some((q) => q.post === post && withLead(q));
  // When its person last said something to it, on the thread or to what it asked. (Not when they allowed or denied what it
  // does: the round it's in goes on with that, or is stopped by it. Nor the goal, as the first message of a thread that
  // starts as one.)
  const theirWords = (m: { [k: string]: any }): boolean => !m.goal && !m.ping && !m.hook && !m.poll && !m.routine && !m.command;
  const spoke = (post: string): Iso =>
    [state.messages.findLast((m) => m.post === post && m.from === "human" && theirWords(m) && !sameGoal(m.text, goalOf(post)?.text || ""))?.at, ...state.questions.filter((q) => q.post === post && q.by === "human" && q.kind !== "permission").map((q) => q.answered)].filter((x): x is string => !!x).sort().at(-1) || "";
  // Its last turn ended saying it needs its person, or can't go on without them, which one more round would only repeat.
  // As a round ends, that's on its reply already, or not yet.
  function needsThem(s: Session): boolean {
    const now = s.shape?.verdict;
    if (now) return now.kind === "needs_you" || now.kind === "blocked";
    const a = endedAsking(conversationOf(state, s.id).filter((m) => !m.queued));
    return !!a && !(s.busy && a.at < (s.turn_started || "")) && !(s.dismissed && s.dismissed >= a.at);
  }
  const waitsOn = (s: Session) => Object.values(s.when || {}).filter((w) => !(Date.parse(w.by) < Date.now() - HOOK_LATE_MS));
  // Started a moment ago, and its first prompt is on its way to it.
  const beginning = (t: Session): boolean => !t.turn_started && !t.failed && Object.values(state.launches).some((l) => l.post === t.id && !l.resume && !l.error && Date.now() - Date.parse(l.at) < BEGIN_MS);
  // What's asked of each of many threads, looked up once: which a message goes to when their turn is over, which wait for an
  // answer, and which were taken up again lately.
  const lookup = () => ({
    queued: new Set(state.messages.filter(next).map((m) => m.post)),
    asking: new Set(state.questions.filter((q) => h.asking(q)).map((q) => q.post)),
    back: new Set(Object.values(state.launches).filter((l) => l.resume && !l.error && Date.now() - Date.parse(l.at) < START_MS).map((l) => l.post)),
  });
  // Archived is the page's to know. Here it shows as what that did: a background session put to sleep for it.
  const putAway = (t: Session): boolean => !!t.asleep && t.sleep_reason === "Archived";
  // A thread that isn't through with what it's on: at work, or sure to go on by itself or with its person's answer. One
  // whose goal is on is that asleep too, but not to a thread it waits for itself (`by`, and whom that waits for): two that
  // message each other would both wait for good.
  function atWork(t: Session, by: string[] = [], all = lookup()): boolean {
    if (putAway(t) || t.off) return false;
    // Taken over by another agent, it's at work as long as that one is, and while one is found.
    const its = h.away(t.id) ? h.standIn(t.id) : t.id;
    if (its !== t.id) return !state.sessions[its || ""] || atWork(state.sessions[its!], by, all);
    const back = all.back.has(t.id) && h.resuming(t);
    if (t.state === "done") return back;
    if (t.busy || back || beginning(t) || waitsOn(t).length || all.queued.has(t.id) || all.asking.has(t.id) || h.going(t).some((g) => !lasting(g, t))) return true;
    if (t.goal?.state !== "on") return false;
    const waited = by.length ? threadsOf(t.id) : [];
    return !waited.some((x) => by.includes(x.id)) || waited.some((x) => !by.includes(x.id) && atWork(x, [...by, t.id], all));
  }
  // The thread that has `post`'s goal now: another one while its own agent is away, and for that one, once it's relieved,
  // the thread it stood in for.
  function inCharge(post: string): string {
    const host = tookOverFrom(post) || post;
    return h.standIn(host) || host;
  }
  function tookOverFrom(post: string): string | null {
    overs ||= new Map(Object.values(state.launches).flatMap((l) => (l.over && !l.resume && l.post ? [[l.post, l.over] as const] : [])));
    const over = overs.get(post);
    return over && state.sessions[over] ? over : null;
  }
  // The thread `t` stands in for just now, or itself.
  function forWhom(t: Session): Session {
    const host = tookOverFrom(t.id);
    return host && h.standIn(host) === t.id ? state.sessions[host] : t;
  }
  // What gave a thread something to do: its person, or another thread. Not news for its own goal, a wait of its own that
  // woke it, or what's still to go in: it's on what it was on.
  const gives = (m: Message): boolean => m.from === "human" && !m.goal && !m.hook && !m.poll && !m.queued && m.via !== "side";
  // The thread that hears of `t`: the one whose agent started it, or the lead whose message it's on. Of one that took
  // another over, whoever hears of that.
  function starter(t: Session): string | null {
    const by = t.started_from && agentStarted(t) ? inCharge(t.started_from) : null;
    return by && by !== t.id && open.has(by) ? by : null;
  }
  function leadOf(one: Session): string | null {
    const t = forWhom(one);
    const by = starter(t);
    if (by) return by;
    const from = [...open].map((post) => goalOf(post)?.at || "").sort()[0];
    for (let i = state.messages.length - 1; i >= 0 && state.messages[i].at >= from; i--) {
      const m = state.messages[i];
      if (m.post === t.id && gives(m)) return led(m, t.id);
    }
    return null;
  }
  function led(m: Message, post: string): string | null {
    const from = m.ping?.lead || m.ping?.admin || null;
    const by = from ? inCharge(from) : null;
    return by && by !== post && open.has(by) ? by : null;
  }
  // The threads that are on something for it: those it started, and those whose last message is one of its own.
  function threadsOf(post: string): Session[] {
    const at = goalOf(post)?.at || "";
    const last = new Map<string, Message>();
    for (let i = state.messages.length - 1; i >= 0 && state.messages[i].at >= at; i--) {
      const m = state.messages[i];
      if (!last.has(m.post) && gives(m)) last.set(m.post, m);
    }
    const mine = [...last].filter(([id, m]) => led(m, id) === post).map(([id]) => state.sessions[id]);
    return [...new Set([...mine, ...Object.values(state.sessions).filter((t) => starter(t) === post)])].filter((t) => !!t && t.id !== post);
  }
  const starting = (post: string): number => Object.values(state.launches).filter((l) => l.started_from === post && !l.resume && !l.post && !l.error && !l.archived && Date.now() - Date.parse(l.at) < START_MS).length;
  // Why its rounds are to stop for now, and what of that its bar says; null for going on.
  // `talked`: its last round used nothing, so a command it left running is what it waits for.
  // `now`: a message goes in this moment, so one on its way is no reason.
  // `through`: after that round there's nothing left for it to do now, so the work it booked is.
  function waitsFor(s: Session, { talked = false, now = false, through = talked || quiet(s) }: { talked?: boolean; now?: boolean; through?: boolean } = {}): { why: string; waits: GoalWaits | null } | null {
    const all = lookup();
    const n = threadsOf(s.id).filter((t) => atWork(t, [s.id], all)).length + starting(s.id);
    if (n) return { why: `${n} thread${n === 1 ? "" : "s"} it started ${n === 1 ? "is" : "are"} at work`, waits: { threads: n } };
    if (asks(s.id) || asksLead(s.id)) return { why: `it asked ${asks(s.id) ? h.person() : "the thread that leads it"} something`, waits: null };
    if (needsThem(s)) return { why: `it needs ${h.person()}`, waits: null };
    const [hook] = waitsOn(s);
    if (hook) return { why: `it waits until ${waitingFor(hook)}`, waits: { text: quote(waitingFor(hook), 120) } };
    if (!now && (news.get(s.id)?.size || queued(s.id) || coming(s) || missed.has(s.id))) return { why: "there's a message for it", waits: null };
    const going = h.going(s);
    const on = going.find((g) => !lasting(g, s)) || (talked ? going[0] : null);
    if (on) return { why: `${on.title || "work it left going"} still runs`, waits: null };
    const next = booked(s);
    if (!next || !through) return null;
    return next.for ? { why: `@${next.for} has "${quote(next.text, 80)}"`, waits: { for: next.for } } : { why: `what it booked is for ${dayWords(next.day!)}`, waits: { day: next.day } };
  }
  // What the work it booked waits for next. A day that's over is one its server didn't tell it of: it's down.
  const booked = (s: Session): BookedNext | null => (s.booked && (s.booked.for || (s.booked.day || "") >= dayOf()) ? s.booked : null);
  // Whether its last round did nothing but talk, or was one more that only looked. Only then does it wait for a day: one
  // that ended a round early still has something to do today. (Claude Code's is held as it ends, which makes no check; what
  // it waits for says so then, after a restart too.)
  const quiet = (s: Session): boolean => resting.get(s.id) === (s.turn_started || "") || (!s.busy && goalRests(s.goal)) || (s.goal?.checks?.at(-1)?.did === "waited" && s.goal.checks.at(-1)!.at >= (s.turn_started || ""));

  // Whether the round that ends now, which ran things, is one more in a row that changed nothing (LOOKED), with nothing
  // new to it meanwhile. Those before it are the last of its checks.
  function onlyLooks(s: Session): boolean {
    const g = s.goal!;
    const before = (g.checks || []).slice(1 - LOOKED);
    const since = g.checks?.at(-LOOKED)?.at || g.at;
    if (before.length < LOOKED - 1 || !before.every((c) => !c.met && (c.did === "ran" || c.did === "talked"))) return false;
    return ![fresh.get(s.id) || "", new Date(up).toISOString(), spoke(s.id)].some((x) => x > since) && !h.acted(s.id, since);
  }

  // Asked as one of its rounds ends (Claude Code's Stop hook): why no other follows, or null for going on. (Its agent can
  // still have one that's done here: another agent got it done.)
  // `did`, `since`: what that round did and when it began, by its agent's own record, which is there before ours.
  function holding(post: string, { did = "ran", since = "" }: { did?: GoalCheck["did"]; since?: Iso } = {}): string | null {
    const s = state.sessions[post];
    const g = s?.goal;
    // Taken off while its rounds went on: they stop, for its agent to hear of it.
    if (s && !g && gone.has(post) && queued(post)) return "the goal was taken off";
    if (!s || !g) return null;
    const talked = did === "talked" && !h.acted(post, since);
    // The round that ends now is one more, which its check counts a moment from now.
    const over = g.state === "on" && !!limitHit({ ...g, rounds: (g.rounds || 0) + 1 });
    const w = g.state === "on" && !over ? waitsFor(s, { talked, through: talked || (did === "ran" && onlyLooks(s)) }) : null;
    if (w?.waits?.day || w?.waits?.for) resting.set(post, s.turn_started || "");
    const why = over || g.state === "over" ? "the goal is at its limit" : g.state === "on" ? w?.why || null : `the goal is ${g.state}`;
    if (why) rested.add(post);
    else rested.delete(post);
    held.set(post, !!why);
    if (why) touch(post);
    return why;
  }
  // A round agentbook ran itself is over (runtimes/kit/goal.ts), with the check its agent made of it: why no other follows,
  // once that's on the record, or null for going on.
  async function rounded(post: string, x: GoalSeen, round: { did?: GoalCheck["did"]; since?: Iso }): Promise<string | null> {
    const why = holding(post, round);
    await seen(post, x);
    const g = goalOf(post);
    return why || (g?.state === "on" ? null : `the goal is ${g?.state || "off"}`);
  }
  // The same, for one whose turn is over, or, with `now`, that a message goes to this moment.
  function heldNow(post: string, now = false): string | null {
    const s = state.sessions[post];
    if (!s?.goal) return null;
    return s.goal.state === "on" ? waitsFor(s, { now })?.why || null : `the goal is ${s.goal.state}`;
  }

  /* ---------- looked at whenever something about it changes ---------- */

  function touch(post: string, after = 100): void {
    const at = Date.now() + after;
    const was = looking.get(post);
    if (was && was.at <= at) return;
    clearTimeout(was?.timer);
    const timer = setTimeout(() => {
      looking.delete(post);
      look(post).catch((e) => log(`goals: ${state.sessions[post]?.label || post}: ${e.message}`));
    }, after);
    timer.unref?.();
    looking.set(post, { timer, at });
  }
  const idle = (s: Session): boolean => !s.busy && (s.state === "idle" || (s.state === "done" && !!s.rests));
  // The error that ended its turn, when neither its agent nor its runtime gets it past that.
  function dead(s: Session): SessionFailure | null {
    const f = s.busy || h.resuming(s) || coming(s) ? null : s.failed;
    return f && !(PASSING_ERRORS.has(f.error) && (h.retries(s) || Date.now() - Date.parse(f.at) < PASSES_MS)) ? f : null;
  }
  async function look(post: string): Promise<void> {
    const s = state.sessions[post];
    let g = s?.goal;
    if (!s || !g || h.away(post)) return forget(post);
    const driver = h.driver(s);
    if (g.state === "on") {
      // Over in its own app, or put away: it goes on when its person says so. One that was so as they said that is on its
      // way back.
      const back = h.resuming(s) || coming(s) || Date.now() - Date.parse(g.since) < BACK_MS;
      if (s.off || (putAway(s) && (s.slept || "") > g.since) || (s.state === "done" && !s.rests && !back)) return change(post, "paused");
      if (limitHit(g)) return change(post, "over");
      const f = dead(s);
      if (f) {
        broke.add(post);
        return change(post, "stuck", f.text || f.error, f.at);
      }
    }
    const w = g.state === "done" || g.state === "over" ? null : waitsFor(s);
    const waits = w?.waits || null;
    if (JSON.stringify(waits) !== JSON.stringify(g.waits || null)) {
      const { waits: _w, ...rest } = g;
      put(post, waits ? { ...rest, waits } : rest);
      g = goalOf(post);
    }
    // Its words set its rounds going as they get there: till then there's nothing to hold, or to let go.
    if (g.state === "on" && !s.busy && goingIn(post)) return;
    const ends = Date.now() - (ending.get(post) || 0) < KEPT_MS;
    const stop = g.state !== "on" || !!w || ends;
    if (g.state === "done") return forget(post);
    // (Neither, as agentbook-cli starts: its agent is told either way.)
    const again = anew.delete(post) && stop;
    if (stop !== held.get(post) || again) {
      const why = w?.why || (ends ? "its turn is being stopped" : `the goal is ${g.state}`);
      if (stop !== held.get(post)) log(`goals: ${s.label}: ${stop ? `held, since ${why}` : "goes on"}`);
      held.set(post, stop);
      if (!stop) fresh.set(post, new Date().toISOString());
      if (stop) await driver?.hold?.(s, why);
      else if (await driver?.go?.(s)) return;
    }
    if (stop || !idle(s)) return;
    return nudge(s, g);
  }
  function forget(post: string): void {
    for (const m of [held, nudged, left, news, wentOn, missed, tries, ending, took, resting, fresh]) m.delete(post);
    for (const all of [rested, anew, idled]) all.delete(post);
    if (!goalOpen(goalOf(post))) open.delete(post);
  }
  // It's on, idle, and waits for nothing: what woke it got lost, what it waited for is over without a word (a thread its
  // person archived), its agent let go of the goal, or all that's left is a command it left running.
  async function nudge(s: Session, g: Goal): Promise<void> {
    if (s.failed || h.resuming(s) || gathering.has(s.id)) return;
    const going = h.going(s);
    // One set in its agent's own app goes on there by itself. With nothing on for a while it doesn't any more (that app
    // was closed in the middle of a round), and it's its person's to go on with. Its agent isn't told: the goal is on
    // there, for when that app is open again.
    if (g.by === "app" && !rested.has(s.id)) {
      const rest = Math.max(up, Date.parse(s.turn_ended || "") || 0, Date.parse(g.since) || 0) + APP_MS - Date.now();
      if (going.length) return;
      if (rest > 0) return touch(s.id, Math.min(rest + 50, 60e3));
      held.set(s.id, true);
      change(s.id, "paused");
      return void idled.add(s.id);
    }
    const was = nudged.get(s.id);
    const check = g.checks?.at(-1)?.at || "";
    const n = was && was.check === check ? was.n : 0;
    const since = Math.max(Date.parse(s.turn_ended || "") || 0, Date.parse(g.since) || 0, was?.at || 0);
    const times = left.get(s.id) || 0;
    // (A session says it's idle as it starts, before its first turn.)
    const rest = !s.turn_started ? FIRST_MS : going.length ? LEFT_MS * 2 ** Math.min(times, 4) : SETTLE_MS;
    const wait = since + rest - Date.now();
    if (wait > 0) return touch(s.id, Math.min(wait + 50, 60e3));
    // Two that led to no check: its agent has no such goal any more. It's set again, and if that does nothing either,
    // its person hears.
    if (n >= 3) return change(s.id, "stuck", `${state.agents[s.agent]?.name || "The agent"} stopped checking this goal.`);
    nudged.set(s.id, { n: n + 1, at: Date.now(), check });
    if (going.length) left.set(s.id, times + 1);
    if (n === 2) {
      const r = await h.type(s.id, `/goal ${g.text}`, { same: true });
      if (r?.error) change(s.id, "stuck", r.error);
      return;
    }
    const still = going.map((x) => `"${quote(x.title || x.kind, 80)}"`).slice(0, 3).join(", ");
    await wake(s.id, [still ? `${still} still runs, and nothing else you waited for does. Go on with the goal; if that's what you wait for, end your turn.` : "Nothing you waited for is still going. Go on with the goal."]);
  }

  /* ---------- what it hears ---------- */

  const calledIn = (t: Session): string => wholeName(t.label, state.agents[t.agent]?.name) || "A thread";
  function nameOf(one: Session): string {
    const t = forWhom(one);
    return `${calledIn(t)}${t.title ? ` on "${quote(t.title, 100)}"` : ""} (thread ${t.id})${t === one ? "" : `, which ${calledIn(one)} took over,`}`;
  }
  const lastOf = (t: Session): Message | undefined => conversationOf(state, t.id).findLast((m) => m.from === "agent" && !!m.text && !m.command && (!t.turn_started || m.at >= t.turn_started));
  const verdictOf = (t: Session) => t.shape?.verdict || lastOf(t)?.shape?.verdict || null;
  const threadOf = (x: News): Session | null => ("post" in x && !("qid" in x) && state.sessions[x.post]) || null;
  const isOf = (key: string, id: string): boolean => key === id || key.endsWith(`:${id}`);
  // The end of one of its threads that a wait of the lead's own tells it of: it said itself when it wants to hear, of
  // this one or of all it named. One that stays quiet (its server is away) leaves that to the goal after all.
  function hooked(post: string, x: News): boolean {
    const t = threadOf(x);
    if (!t) return false;
    const fresh = "at" in x && Date.now() - x.at < HOOKED_MS;
    return waitsOn(state.sessions[post]).some((w) => w.on === "thread" && (w.all || fresh) && w.subjects.some((y) => isOf(y.key, t.id)) && !!(threadNow(t, w.until, { verdict: verdictOf(t) }) || (t.failed && settles(w, "failed"))));
  }
  // What such a wait just told it, a line for each thread: the goal doesn't tell it again.
  function toldByHook(post: string, id: string, text: string): void {
    const hook = hooks.get(id);
    hooks.delete(id);
    const mine = news.get(post);
    if (!hook || !mine) return;
    for (const line of text.replace(HOOK_HEADER, "").split("\n").map((l) => l.replace(/^(- |Not what you waited for: )/, ""))) {
      const [named] = hook.subjects.filter((y) => line.startsWith(y.label)).sort((a, b) => b.label.length - a.label.length);
      for (const [key, x] of mine) {
        const t = named ? threadOf(x) : null;
        if (!t || !isOf(named.key, t.id)) continue;
        if (t.turn_over) toldTurn.set(t.id, t.turn_over);
        mine.delete(key);
      }
    }
    if (!mine.size) news.delete(post);
  }
  function told(x: News, post: string): string | null {
    if ("text" in x) return x.text;
    const t = state.sessions[x.post];
    if (!t) return null;
    if ("qid" in x) {
      const q = state.questions.find((y) => y.id === x.qid);
      if (!withLead(q)) return null;
      const options = (q.options || []).map((o) => `"${quote(o.label, 80)}"`).join(", ");
      return `${nameOf(t)} asks: "${quote(q.title)}"${q.detail ? ` ${quote(q.detail, 600)}` : ""}${options ? ` Options: ${options}.` : ""} You lead this work, so you answer: ab_answer({ thread: "${t.id}", answer }). Only what just ${h.person()} can say goes on to them: ab_answer({ thread: "${t.id}", pass: true }).`;
    }
    // It went on by itself meanwhile, or waits for an answer: there's another end to come.
    if (atWork(t, [post]) || asksLead(t.id)) return null;
    if (t.failed) return `${nameOf(t)} stopped: ${quote(t.failed.text || t.failed.error)}`;
    const over = t.state === "done" && !t.rests;
    // Only a turn that ran is told, once: a session says it's idle as it starts, and as it's taken up again.
    if (!over && (!t.turn_over || toldTurn.get(t.id) === t.turn_over)) return null;
    if (t.turn_over) toldTurn.set(t.id, t.turn_over);
    const last = lastOf(t);
    const verdict = verdictOf(t);
    const how = putAway(t) ? "was archived" : over ? "ended" : /^Stopped\b/.test(t.doing || "") ? "was stopped" : verdict?.stage === "done" ? "says its work is done" : "finished its turn";
    const words = [verdict?.line, last?.text].filter(Boolean).map((w) => quote(w, 500)).join(" / ");
    return `${nameOf(t)} ${how}${words ? `: "${words}"` : "."}`;
  }
  function wordless(x: News): boolean {
    const t = threadOf(x);
    return !!t?.turn_over && !t.busy && !t.failed && t.state !== "done" && !/^Stopped\b/.test(t.doing || "") && !lastOf(t) && Date.now() - Date.parse(t.turn_ended || "") < WORDS_MS;
  }
  function tell(post: string, key: string, x: News): void {
    if (!open.has(post)) return;
    left.delete(post);
    const mine = news.get(post) || new Map<string, News>();
    mine.set(key, x);
    news.set(post, mine);
    gather(post);
  }
  function gather(post: string): void {
    if (gathering.has(post)) return;
    const t = setTimeout(() => {
      gathering.delete(post);
      flush(post).catch((e) => log(`goals: ${state.sessions[post]?.label || post}: ${e.message}`));
    }, GATHER_MS);
    t.unref?.();
    gathering.set(post, t);
  }
  // What was collected goes in, as it stands now. A paused goal's waits until it goes on; a stuck one has something new
  // to go on with.
  async function flush(post: string, also: string[] = []): Promise<void> {
    const g = goalOf(post);
    const mine = news.get(post);
    if (!goalOpen(g)) return void news.delete(post);
    if (g.state === "paused" || h.away(post)) return;
    if (!also.length && mine?.size && [...mine.values()].every((x) => hooked(post, x))) return;
    if (!also.length && [...(mine?.values() || [])].some(wordless)) return gather(post);
    news.delete(post);
    const all = [...also, ...[...(mine?.values() || [])].map((x) => told(x, post)).filter((x): x is string => !!x)];
    if (!all.length) return touch(post, 0);
    if (g.state === "stuck") change(post, "on");
    await wake(post, all, { free: also.length > 0 });
    for (const x of mine?.values() || []) if ("qid" in x) toldAt.set(x.qid, Date.now());
  }
  // `free`: its person's doing, which no day's count holds.
  async function wake(post: string, all: string[], { free = false }: { free?: boolean } = {}): Promise<void> {
    const g = goalOf(post);
    if (!g) return;
    const n = free ? { wake: 0, max: 0 } : h.wake(post) || (g.by === "app" ? { wake: 0, max: 0 } : null);
    if (!n) return change(post, "stuck", `${ADMIN_WAKES} wakes today, the most for one thread.`);
    // One that still waits for its turn takes this along, so it's told once.
    const waiting = state.messages.find((m) => m.post === post && m.goal && m.queued);
    all = [...takeMissed(post).filter((l) => !all.includes(l)), ...all];
    const before = waiting ? linesOf(waiting.text).filter((l) => !all.includes(l)).map((l) => `- ${l}`) : [];
    telling.add(post);
    if (waiting) commit({ t: "message.drop", post, mids: [waiting.id] });
    const r = await h.say(post, `${goalHeader(g, { ...n, met: h.driver(state.sessions[post])?.met })}\n\n${[...before, ...all.map((l) => `- ${l}`)].join("\n")}`).finally(() => telling.delete(post));
    if (r?.error) again(post, r.error, all, { mends: !((r.status || 500) < 500) });
    else fresh.set(post, new Date().toISOString());
  }
  const linesOf = (text: string): string[] => text.replace(GOAL_HEADER, "").split("\n").filter(Boolean).map((l) => l.replace(/^- /, ""));
  // News that didn't get to it. What stops a wake is mostly over a minute later (its app busy or starting again, the
  // computer only just awake), so it's sent again a few times before that's its person's to see. `mid`: the message
  // that says so on the thread until then; `mends`: whether time can help.
  const missed = new Map<string, { lines: string[]; mid: string | null }>();
  const tries = new Map<string, number>();
  function again(post: string, why: string, lines: string[], { mid = null, mends = true }: { mid?: string | null; mends?: boolean } = {}): void {
    const was = missed.get(post);
    if (was) return void (mid && (was.mid = mid));
    if (goalOf(post)?.state !== "on") return;
    const n = tries.get(post) || 0;
    log(`goals: couldn't wake ${state.sessions[post]?.label || post}: ${why}${mends && n < AGAIN_MS.length ? `; again in ${Math.round(AGAIN_MS[n] / 1e3)} s` : ""}`);
    if (!mends || n === AGAIN_MS.length) {
      tries.delete(post);
      return change(post, "stuck", why);
    }
    tries.set(post, n + 1);
    const mine = { lines, mid };
    missed.set(post, mine);
    setTimeout(() => missed.get(post) === mine && goalOf(post)?.state === "on" && void wake(post, [], { free: true }), AGAIN_MS[n]).unref?.();
  }
  function takeMissed(post: string): string[] {
    const x = missed.get(post);
    missed.delete(post);
    if (x?.mid && state.messages.some((m) => m.id === x.mid && m.failed)) commit({ t: "message.drop", post, mids: [x.mid] });
    return x?.lines || [];
  }

  /* ---------- what its threads ask ---------- */

  const nowLeads = (post: string): boolean => {
    const s = state.sessions[post];
    return !!s && s.goal?.state === "on" && s.goal.by === "you" && !s.off && !h.away(post);
  };
  // Who has what `post` asks about the work before its person does: the lead whose thread it is, while its goal goes on.
  function firstToAsk(post: string): string | null {
    const s = open.size ? state.sessions[post] : null;
    const lead = s ? leadOf(s) : null;
    return lead && nowLeads(lead) ? lead : null;
  }
  // The open questions of the thread `want` names that lead `post` has first.
  function hasFirst(post: string, want: string, qid = ""): Question[] {
    const named = want.trim().replace(/^@/, "").replace(/^thread:/, "").trim();
    return state.questions.filter((q) => {
      const t = withLead(q) && q.lead && inCharge(q.lead) === post && (!qid || q.id === qid) ? state.sessions[q.post] : null;
      return !!t && (t.id === named || named.endsWith(`:${t.id}`) || namesThread(named, t.label, state.agents[t.agent]?.name));
    });
  }
  const pass = (q: Question): void => void commit({ t: "question.pass", post: q.post, qid: q.id });
  // What a lead asked its person to let it do, whose goal is over since: a yes would do nothing now. (One they hold goes on
  // with a yes.)
  const past = (q: Question): boolean => !q.answered && isLeadAsk(q) && !goalGiven(state.sessions[q.post]);
  // On to their person: those of a lead that's none any more, had them long enough, or ended its turn without a word on
  // them.
  function sweep(now = Date.now()): void {
    for (const q of state.questions) {
      if (past(q)) commit({ t: "question.answer", qid: q.id, value: null, by: "gone" });
      if (!withLead(q)) continue;
      const lead = q.lead ? inCharge(q.lead) : "";
      const s = state.sessions[lead];
      const told = toldAt.get(q.id);
      const quiet = !!told && !!s && idle(s) && !h.resuming(s) && !coming(s) && !queued(lead) && Date.parse(s.turn_ended || "") > told && now - Date.parse(s.turn_ended) > SETTLE_MS;
      if (!nowLeads(lead) || quiet || now - (told || Date.parse(q.asked)) > (told ? ASKED_MS : UNTOLD_MS)) pass(q);
    }
    for (const id of toldAt.keys()) if (!state.questions.some((q) => q.id === id && withLead(q))) toldAt.delete(id);
  }
  let sweeping: NodeJS.Timeout | null = null;
  function sweepSoon(): void {
    if (sweeping || !state.questions.some((q) => withLead(q) || past(q))) return;
    sweeping = setTimeout(() => {
      sweeping = null;
      sweep();
    }, 100);
    sweeping.unref?.();
  }

  // A thread that starts with a goal is there.
  function arrived(post: string | null | undefined): void {
    const s = post ? state.sessions[post] : null;
    if (!s?.goal || open.has(post)) return;
    // One that takes a thread over goes on with that thread's goal, from where that one got to; and with none, once
    // that's off it.
    const host = h.hostOf(post);
    if (host && !host.goal) void act({ post, do: "clear" }).catch((e) => log(`goals: ${s.label}: ${e.message}`));
    else if (host?.goal && sameGoal(host.goal.text, s.goal.text) && host.goal.at !== s.goal.at) put(post, host.goal);
    else if (goalOpen(s.goal)) {
      open.add(post);
      // One that starts with it goes on by itself.
      if (!s.goal.checks?.length) held.set(post, false);
      touch(post);
    }
  }

  function heard(op: { t: string; [k: string]: any }): void {
    if (op.t.startsWith("launch.") || op.t === "session.hello") overs = null;
    if (["session.goal", "session.flag", "session.off", "session.gone", "session.fallback"].includes(op.t)) sweepSoon();
    if (op.t === "session.goal") {
      if (goalOpen(op.goal) || op.goal?.state === "over") {
        open.add(op.post);
        touch(op.post);
      } else forget(op.post);
      // What waited to tell it more has nothing to go on with.
      const stale = !op.goal || op.goal.state === "done" ? state.messages.filter((m) => m.post === op.post && m.goal && m.queued).map((m) => m.id) : [];
      if (stale.length) commit({ t: "message.drop", post: op.post, mids: stale });
      // To the lead of a thread with a goal of its own, that one is through once its goal isn't on any more, which can be
      // long after its turn.
      const s = op.goal?.state === "on" ? null : state.sessions[op.post];
      const lead = s && !s.busy ? leadOf(s) : null;
      if (lead) tell(lead, `t:${op.post}`, { post: op.post, at: Date.now() });
      return;
    }
    if (op.t === "session.hello") return arrived(state.procs[op.proc]);
    // On a slow machine its session is there first, and has the goal only as its start hears which session that is.
    if (op.t === "launch.started") arrived(state.launches[op.lid]?.post);
    if (!open.size) return;
    if (op.t === "session.when" && open.has(op.post)) {
      if (op.hook) hooks.set(op.hook.id, op.hook);
      if (op.off === "stopped") hooks.delete(op.id);
      // What it didn't tell, the goal does.
      if (op.off && news.get(op.post)?.size) gather(op.post);
    }
    if (op.t === "message.add" && op.hook && open.has(op.post)) toldByHook(op.post, String(op.hook.id), String(op.text || ""));
    const l = op.t.startsWith("launch.") ? state.launches[op.lid] : null;
    // What was to wake it didn't, or it's up.
    if (op.t === "launch.fail" && l?.resume && open.has(l.post) && GOAL_HEADER.test(l.prompt)) again(l.post, String(op.error || ""), linesOf(l.prompt));
    if (op.t === "message.fail" && open.has(op.post)) {
      const m = state.messages.find((x) => x.post === op.post && x.goal && op.mids.includes(x.id));
      if (m) again(op.post, String(op.error || ""), linesOf(m.text), { mid: m.id });
    }
    if (op.t === "session.status" && op.turn === "start") {
      tries.delete(op.post);
      ending.delete(op.post);
      // What the last one ended waiting for, this one looks at anew.
      rested.delete(op.post);
      const { waits, ...rest } = goalOf(op.post) || ({} as Goal);
      if (waits?.day || waits?.for) put(op.post, rest);
      if (idled.has(op.post)) {
        held.set(op.post, false);
        change(op.post, "on");
      }
      if (held.get(op.post)) anew.add(op.post);
      // What an error stopped is up again.
      if (broke.delete(op.post) && goalOf(op.post)?.state === "stuck") change(op.post, "on");
    }
    const asked = l?.started_from && !l.resume && !l.post ? inCharge(l.started_from) : null;
    if (asked && open.has(asked)) {
      if (l.cloning || l.step) slow.add(l.id);
      if (op.t === "launch.fail" && (slow.delete(l.id) || Date.now() - Date.parse(l.at) > ANSWER_MS)) tell(asked, `l:${l.id}`, { text: `The thread you started with "${quote(l.prompt, 160)}" couldn't start: ${quote(op.error)}` });
      else touch(asked);
      return;
    }
    const post = op.t === "question.answer" ? state.questions.find((q) => q.id === op.qid)?.post : op.post;
    const s = post ? state.sessions[post] : null;
    if (!s) return;
    if (open.has(post)) touch(post);
    // Another agent took the thread over, or its own has it back. Whoever stood in before is through with the goal then,
    // and one that takes no goals doesn't go on with it.
    if (op.t === "session.fallback" && !op.fallback && (s.goal || gone.has(post))) void relieved(post).catch((e) => log(`goals: ${s.label}: ${e.message}`));
    if (op.t === "session.fallback" && s.goal) {
      held.delete(post);
      ending.delete(post);
      const f = op.fallback;
      const now = h.standIn(post);
      for (const t of Object.values(state.sessions)) if (t.id !== post && t.id !== now && t.goal?.at === s.goal.at && goalOpen(t.goal)) change(t.id, "paused");
      // What stuck was the one before, on another of its own models too.
      if (f?.agent && !f.out && s.goal.state === "stuck") change(post, "on");
      if (f?.agent && f.agent !== s.agent && !capsOf(state.agents[f.agent]?.kind).goals && goalOf(post)?.state === "on") change(post, "paused", `${state.agents[f.agent]?.name || "The fallback"} has no goals.`);
    }
    const lead = leadOf(s);
    // Its turn is over, or what it waited for after that is off: its person archived it, or stopped the wait.
    const over = (op.t === "session.status" && op.turn === "end") || op.t === "session.gone" || (op.t === "session.sleep" && putAway(s)) || (op.t === "session.when" && op.off === "stopped");
    if (lead && over) tell(lead, `t:${post}`, { post, at: Date.now() });
    else if (op.t === "question.ask" && op.lead && lead) tell(lead, `q:${op.qid}`, { post, qid: op.qid });
    else if (lead) touch(lead);
    // Its person writes to one that's stuck, or types in the app of one stopped there: it goes on with that.
    if (op.t === "message.add" && op.from === "human" && open.has(post)) left.delete(post);
    // One that's stuck goes on with what it waited for, too.
    if (op.t === "message.add" && op.hook && open.has(post) && goalOf(post)?.state === "stuck") change(post, "on");
    if (op.t === "message.add" && op.from === "human" && open.has(post) && theirWords(op)) {
      const g = goalOf(post);
      if (g?.state === "stuck" || (g?.state === "paused" && g.by === "app" && op.via === "terminal")) change(post, "on");
    }
    // Or sends what woke it again.
    if (op.t === "message.retry" && open.has(post) && goalOf(post)?.state === "stuck") change(post, "on");
    // Or answers what it asked. A yes to what a goal they hold asked to do has it go on: only then does it do that.
    if (op.t === "question.answer" && (op.by || "human") === "human" && open.has(post)) {
      const g = goalOf(post);
      const q = state.questions.find((x) => x.id === op.qid);
      if (g?.state === "stuck" || (g?.state === "paused" && q && isLeadAsk(q) && leadYes(op.value))) change(post, "on");
    }
  }
  // Its own agent has a thread back, with the goal it had as another took over. That one may be met by now, or off the
  // thread, or in other words, and its agent would go on with it all the same.
  async function relieved(post: string): Promise<void> {
    const s = state.sessions[post];
    const has = s ? await h.driver(s)?.has?.(s) : null;
    const g = goalOf(post);
    if (!has || h.away(post)) return;
    if (!g) await h.type(post, "/goal clear");
    else if (g.state === "done") await h.driver(s)?.hold?.(s, "the goal is done");
    else if (g.state === "on" && !isIt(g, has)) await h.type(post, `/goal ${g.text}`, { same: true });
  }

  /* ---------- as its agent has it ---------- */

  // What a runtime read of a thread's goal, one after the other for each thread.
  function seen(post: string, x: GoalSeen): Promise<void> {
    const last = lines.get(post) || Promise.resolve();
    const next = last.then(() => take(post, x)).catch((e) => log(`goals: ${state.sessions[post]?.label || post}: ${e.message}`));
    lines.set(post, next);
    void next.finally(() => lines.get(post) === next && lines.delete(post));
    return next;
  }
  async function take(post: string, x: GoalSeen): Promise<void> {
    const s = state.sessions[post];
    // (While another agent has the thread, how that one's goal stands is what counts.)
    if (!s || !x.text.trim() || h.away(post)) return;
    let g = goalOf(post);
    // What it had before the words went there from here, which can be the same ones: what became of that says nothing of
    // this one, and neither do its rounds while the words are on their way. (One set there again while it's on is as old
    // as it was.)
    const since = g ? g.set || g.at : gone.get(post) || "";
    const ours = !!g && isIt(g, x);
    if (ours && x.set < since && (onItsWay(post) || (x.state !== "on" && (x.at || x.set) <= since))) return;
    // Its agent has the words that are going in: that sets its rounds going, whatever they were held for.
    if (ours && g.set && x.set >= g.set && took.get(post) !== g.set && goingIn(post)) {
      took.set(post, g.set);
      held.set(post, false);
    }
    const over = x.state === "cleared" || x.state === "done" || x.state === "over";
    // One that was met, and is on there: set again since, in its own app.
    const fresh = ours && g.state === "done" && !over && x.set > (g.checks?.at(-1)?.at || g.since);
    if (!ours || fresh) {
      // The one before the words set here a moment ago, one taken off since, or one that was over before anything was
      // known of it.
      if (x.set <= since || over) return;
      put(post, newGoal(x.text, "app", x.set));
      held.set(post, false);
      g = goalOf(post);
    }
    const from = [g.checks?.at(-1)?.at || "", g.set || ""].sort().at(-1);
    const all = x.checks || [];
    for (const [i, c] of all.entries()) {
      if (c.at <= from) continue;
      const waited = held.get(post) || rested.has(post);
      // A round that only waited says nothing about whether it gets anywhere.
      let did = c.met || waited ? undefined : await h.did(s, g.checks?.at(-1)?.at || g.at).catch((): undefined => undefined);
      if (booked(s) && (did === "talked" || (did === "ran" && onlyLooks(s)))) did = "waited";
      g = goalOf(post);
      if (!g) return;
      // Its agent's count is as of the last of them.
      const rounds = (x.rounds || 0) - (all.length - 1 - i);
      const next = checked(g, { ...c, ...(did ? { did } : {}) }, { tokens: x.tokens, ms: x.ms, ...(rounds > (g.rounds || 0) ? { rounds } : {}) });
      nudged.delete(post);
      // One its person set in the agent's own app has its own rules there: only that it's met ends it here, or a limit they
      // gave it here.
      const on = g.state === "on";
      const after = c.met ? "done" : on && g.by === "you" ? goalAfter({ ...next, checks: next.checks.filter((y) => y.at >= g.since) }) : on && limitHit(next) ? "over" : null;
      put(post, after ? goalIn(next, after) : next);
      g = goalOf(post);
    }
    if (x.tokens && x.tokens !== g.tokens) put(post, (g = { ...g, tokens: x.tokens }));
    if (x.state === "cleared") return put(post, null);
    if (x.state === "done" && g.state !== "done") return change(post, "done");
    if (x.state === "over" && goalOpen(g)) return change(post, "over");
    if (x.state === "blocked" && g.state === "on") {
      // It can't go on without what it waits for anyway, or without what its person said while that round went on, too
      // late for it: it goes on with that, once for each thing they say.
      const word = spoke(post);
      const late = word > (g.checks?.at(-2)?.at || g.since) && word !== wentOn.get(post);
      if (!late && !waitsFor(s)) return change(post, "stuck", x.why);
      if (late) wentOn.set(post, word);
      held.set(post, true);
      return touch(post);
    }
    if (x.state === "paused") idled.delete(post);
    // Paused in its own app, not by this. (What it was before agentbook-cli started, this may have done.)
    if (x.state === "paused" && g.state === "on" && held.get(post) === false) return change(post, "paused");
    // And set going again there.
    if (x.state === "on" && x.at && x.at > g.since && ["paused", "stuck", "over"].includes(g.state)) {
      held.set(post, false);
      change(post, "on");
    }
  }

  /* ---------- its person ---------- */

  const no = (status: number, error: string): Answer => ({ error, status });
  const another = (g: Goal, most: GoalMost | null): boolean => (["rounds", "tokens", "ms"] as const).some((k) => (g.limit?.[k] || 0) !== (limitFrom(most)?.[k] || 0));
  // A goal its person set here: the record goes first, so what its agent then says of it has a place to go. `same`: the
  // goal it has, in other words of theirs, or in the same ones once its agent has lost it.
  function begin(post: string, text: string, { same = false }: { same?: boolean } = {}): void {
    const now = new Date().toISOString();
    const g = goalOf(post);
    nudged.delete(post);
    ending.delete(post);
    idled.delete(post);
    if (same && g && g.state !== "done") {
      const { note: _n, ...rest } = goalIn(g, "on", now);
      return put(post, { ...rest, text: text.trim(), by: sameGoal(g.text, text) ? g.by : "you", set: now });
    }
    news.delete(post);
    held.set(post, false);
    put(post, { ...newGoal(text, "you", now), set: now });
  }
  // `/goal …` typed to it from here: what its record becomes. An answer when that's all there is to it: how one is held
  // and let go is agentbook's, and not every agent's /goal knows the words. `same`: it's the goal it has, in other words.
  async function typed(post: string, text: string, { same = false }: { same?: boolean } = {}): Promise<Answer | null> {
    const ask = goalAsk(text);
    if (ask?.do === "pause" || ask?.do === "resume") return act({ post, do: ask.do });
    if (ask?.do === "set" && ask.text.length > GOAL_MAX) return no(400, `A goal is ${GOAL_MAX.toLocaleString("en-US")} characters at most: this one is ${ask.text.length.toLocaleString("en-US")}.`);
    if (ask?.do === "set") begin(post, ask.text, { same });
    if (ask?.do === "clear") {
      put(post, null);
      // What tells its agent waits for its turn to end, which it wouldn't with a round after each round.
      const s = state.sessions[post];
      if (s?.busy) Promise.resolve(h.driver(s)?.hold?.(s, "the goal was taken off")).catch((e) => log(`goals: ${s.label}: couldn't hold it: ${e.message}`));
    }
    return null;
  }
  // The bar's buttons, and the box its words and limit are changed in (post.goal).
  async function act({ post, do: what, text, limit }: { post: string; do: string; text?: string; limit?: GoalMost | null }): Promise<Answer> {
    const s = state.sessions[post];
    if (!s) return no(404, "No such thread here.");
    const agent = state.agents[s.agent]?.name || "This agent";
    if (s.cloud || !h.driver(s)) return no(409, `${agent} has no goals.`);
    const g = s.goal || null;
    const words = String(text || "").trim();
    if (what === "set" || what === "words") {
      if (!words) return no(400, "Write the goal first.");
      if (what === "words" && !g) return no(409, "This thread has no goal.");
      // Its limit goes with its words, from here on, when it's another one.
      const most = limit === undefined || (what === "words" && !another(g, limit)) ? undefined : limitFrom(limit);
      if (what === "words" && sameGoal(g.text, words)) {
        if (most !== undefined) put(post, limited(g, most));
        return {};
      }
      if ((await h.ready(s)) !== true) return no(409, `This thread is open in a terminal. Type the goal there, after /goal.`);
      const r = await h.type(post, `/goal ${words}`, { same: what === "words" });
      if (!r?.error && most !== undefined && goalOf(post)) put(post, limited(goalOf(post), most));
      return r;
    }
    if (!g) return no(409, "This thread has no goal.");
    if (what === "clear") {
      const has = g.state === "done" ? null : await h.driver(s)?.has?.(s);
      put(post, null);
      return has === null ? {} : h.type(post, "/goal clear");
    }
    if (what === "limit") {
      put(post, limited(g, limitFrom(limit)));
      return {};
    }
    if (what === "pause") {
      if (g.state === "on" || g.state === "stuck") change(post, "paused");
      return {};
    }
    if (what === "resume") {
      if (g.state === "on") return {};
      if (g.state === "done") return no(409, "This goal is done.");
      // One at its limit goes on for as long again, unless another limit comes with this.
      const over = g.state === "over";
      if (over) put(post, limited(g, limit === undefined ? g.limit || null : limitFrom(limit)));
      nudged.delete(post);
      const behind = idled.has(post);
      change(post, "on");
      // It's on and idle from here, and what its agent has can take a while to read: nothing else goes to it first.
      if (!s.busy) telling.add(post);
      return goOn(s, g, { over, behind }).finally(() => telling.delete(post));
    }
    return no(400, "agentbook can't do that with a goal.");
  }
  async function goOn(s: Session, g: Goal, { over, behind }: { over: boolean; behind: boolean }): Promise<Answer> {
    const post = s.id;
    const has = await h.driver(s)?.has?.(s);
    if (has === null || (has && !isIt(goalOf(post) || g, has))) return h.type(post, `/goal ${g.text}`, { same: true });
    if (s.busy) return {};
    const w = waitsFor(s);
    // What it waits for still goes: it sleeps on, and is told then.
    if (w?.waits?.threads && !news.get(post)?.size) return {};
    if (!news.get(post)?.size && !w) {
      held.set(post, false);
      // (One left in its own app is on there already: what it takes is a turn.)
      if (!behind && (await h.driver(s)?.go?.(s))) return {};
    }
    await flush(post, [`${h.person()} ${over ? "gave your goal more room" : "resumed your goal"}. Go on with it.`]);
    return {};
  }
  // Its turn was stopped (Stop here, Esc in its app): that says "wait for me" to the goal too. `keep`: not when it's for
  // another agent to go on with (cli/fallbacks.ts), and its app may only tell of that a moment later.
  function stopped(post: string, keep?: boolean): void {
    if (keep) kept.set(post, Date.now());
    else if (keep === false) kept.delete(post);
    if (goalOf(post)?.state === "on" && !(Date.now() - (kept.get(post) || 0) < KEPT_MS)) change(post, "paused");
  }
  // Its turn is about to be stopped from here, and its agent hears first that no round follows it: one can start the next as
  // soon as one is cut off (Codex). Not for long: a turn is stopped for hanging too. `off`: it wasn't stopped after all.
  async function stopping(post: string, off = false): Promise<void> {
    const s = state.sessions[post];
    if (off) return void (ending.delete(post) && touch(post));
    if (!s?.busy || !goalOpen(s.goal) || !h.driver(s)?.hold) return;
    ending.set(post, Date.now());
    held.set(post, true);
    let timer: NodeJS.Timeout;
    const late = new Promise<void>((r) => (timer = setTimeout(r, HOLD_MS)));
    await Promise.race([late, Promise.resolve(h.driver(s).hold(s, "its turn was stopped"))]).catch((e) => log(`goals: ${s.label}: couldn't hold it: ${e.message}`));
    clearTimeout(timer);
  }

  // As agentbook-cli starts: every goal there is, held again or let go on.
  function recover(): void {
    for (const s of Object.values(state.sessions)) {
      if (!s.goal || s.goal.state === "done") continue;
      open.add(s.id);
      for (const w of waitsOn(s)) hooks.set(w.id, w);
      if (s.goal.waits) rested.add(s.id);
      if (s.goal.state === "stuck" && s.failed) broke.add(s.id);
      touch(s.id, SETTLE_MS);
    }
  }
  setInterval(() => {
    for (const post of open) touch(post);
    for (const post of news.keys()) gather(post);
    sweep();
  }, LOOK_MS).unref?.();

  return {
    heard, seen, holding, rounded, held: heldNow, typed, act, stopped, stopping, recover, begin, firstToAsk, hasFirst, pass,
    // What its server saw happen, for it to hear with the rest (post.goal_news).
    tell: (post: string, text: string) => tell(post, `s:${text}`, { text }),
    // Whether a thread leads others here, or is one a goal waits for.
    has: (post: string) => open.has(post),
  };
}
