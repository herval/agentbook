import { goalAsk, newGoal, sameGoal } from "../goals.ts";
import type { LaunchOp } from "../ops.ts";
import { isRun, startedWith } from "../routine-feed.ts";
import { within } from "../times.ts";
import { CHECK_ROWS, checkKept } from "../touched.ts";
import type { Iso, Launch, Session, State } from "../types.ts";
import { linkPost } from "./tasks.ts";

// The post-in-waiting (launch) a session saying hello answers (`key`: its post's id): a resume of this post, or a new
// session Claude Code named when it started it (`claude --bg` printed its id). A background session's environment
// can't say which: Claude Code starts it in a worker made earlier, with an earlier launch's variables. Only a launch
// that isn't named that way (Codex's, or one from before) goes by what the session says. Null: agentbook didn't
// start it.
// `op`: the hello (session.hello).
export function helloLaunch(state: Pick<State, "launches">, key: string, op: { launch?: string | null }): Launch | null {
  const resumed = Object.values(state.launches).filter((l) => l.resume && l.post === key && !l.arrived && !l.error).at(-1);
  const told = op.launch && state.launches[op.launch];
  return resumed || Object.values(state.launches).find((l) => l.session && !l.post && !l.error && String(key).startsWith(l.session)) || (told && !told.named && !told.resume && !told.post ? told : null);
}

// How long a thread picked up with what you sent, or just started with it, shows as working before its turn starts, when
// nothing more is heard: a wake takes a second or two, and one that fails says so (launch.fail).
export const WAKE_SHOWN_MS = 60e3;
type Woken = Pick<Session, "id" | "agent" | "launch" | "state" | "asleep" | "started" | "turn_started" | "failed" | "slept">;
// Whether a resume or a start is on its way for a thread, with what was written to it: agentbook is waking it, and its
// turn hasn't started. A resume's is over once its turn starts (`turn_started`; its prompt shows a moment before), it
// fails, it's put to sleep (archived: `slept`; a process that ends as agentbook wakes it doesn't count, as the thread
// doesn't sleep then), or its session says hello for a slash command, which can start no turn (turnless).
export const wakes = (s: Woken, l: Launch, now = Date.now()): boolean =>
  l.resume
    ? l.post === s.id && !l.error && !(l.arrived && turnless(l.prompt)) && !((s.turn_started || "") >= l.at) && !((s.failed?.at || "") >= l.at) && !((s.slept || "") >= l.at) && now - Date.parse(l.at) < WAKE_SHOWN_MS
    : opens(s, l, now);
// The same for a new thread, before its first turn: Claude Code says it's idle as it opens, seconds before it takes the
// prompt it was started with. Its minute is from when its session was there, as getting that far can take longer (a big
// worktree). Not one with no turn to come: a slash command's, or a cloud session's coming here (`teleport`).
const opens = (s: Woken, l: Launch, now: number): boolean =>
  !s.turn_started && !s.failed && !s.asleep && s.state !== "done" && !l.error && !l.teleport && !!l.prompt && !turnless(l.prompt) && (l.post ? l.post === s.id : unnamed(l) && !s.launch && l.agent === s.agent && s.started >= l.at) && now - Math.max(Date.parse(l.at), Date.parse(s.started)) < WAKE_SHOWN_MS;
// A slash command can start no turn. `/goal …` with what it's to reach always starts one (../goals.ts).
const turnless = (prompt: string | null | undefined): boolean => !!prompt?.startsWith("/") && goalAsk(prompt)?.do !== "set";
// A start Claude Code hasn't named yet (launch.started). Its session can say hello a moment before that, and nothing says
// then whose it is: one of that agent's that began since, with no turn yet, is taken for it.
const unnamed = (l: Launch): boolean => !!l.named && !l.session && !l.post;
// The resumes and starts that can still be waking a thread: those of the last minute or so, a few at most. A machine keeps
// every one it ever made, thousands, so a list of its threads picks these out once, rather than each thread going through
// them all.
export const wakesNow = ({ launches, sessions, touched }: Pick<State, "launches" | "sessions" | "touched">, now = Date.now()): Launch[] => {
  const lately = within(WAKE_SHOWN_MS, now);
  const on = (l: Launch) => {
    if (l.error) return false;
    const { post } = l;
    if (!post) return unnamed(l);
    return l.resume ? lately(l.at) : !!sessions[post] && wakes(sessions[post], l, now);
  };
  if (!touched) return Object.values(launches).filter(on);
  // Of those, the ones that could be still: picked out again only when a start changed, which is a change to every thread
  // (touched.ts), as each one's time only runs out.
  let had = mayWake.get(launches);
  if (had?.all !== touched.all || had.at > now) {
    const list = Object.values(launches).filter((l) => !l.error && (l.post ? lately(l.at) || (!l.resume && lately(sessions[l.post]?.started)) : unnamed(l)));
    mayWake.set(launches, (had = { all: touched.all, at: now, list }));
  }
  const out = had.list.filter(on);
  if (CHECK_ROWS) checkKept("what's waking a thread", out, Object.values(launches).filter(on));
  return out;
};
const mayWake = new WeakMap<object, { all: number; at: number; list: Launch[] }>();
// The threads those are waking.
export const wokenBy = ({ sessions }: Pick<State, "sessions">, launches: Launch[], now = Date.now()): Set<string> => {
  const woken = new Set(launches.flatMap((l) => l.post || []));
  const coming = launches.filter((l) => !l.post);
  if (coming.length) for (const s of Object.values(sessions)) if (coming.some((l) => wakes(s, l, now))) woken.add(s.id);
  return woken;
};

// A session takes over the launch it answers: the placeholder goes, and its files join the post. (One started in a
// group joins it on the server, which keeps groups.)
export function adopt(state: State, l: Launch, key: string): void {
  Object.assign(l, { post: key, arrived: true });
  delete l.note;
  if (state.sessions[key]) state.sessions[key].launch = l.id;
  if (state.sessions[key] && isRun(l)) state.sessions[key].run = { id: l.routine.id, name: l.routine.name };
  // A side thread: started from the thread it forked, and its own from when it was made (its transcript has that
  // thread's conversation before it: transcript.ts).
  if (l.side_of && state.sessions[key] && l.side_of !== key) Object.assign(state.sessions[key], { started_from: l.side_of, side_at: l.at });
  // One a thread on Admin started: a subthread of that one, as any an agent starts.
  if (l.started_from && state.sessions[key] && l.started_from !== key) state.sessions[key].started_from = l.started_from;
  // Its person started it on Admin (../admin.ts).
  if (l.admin && state.sessions[key]) Object.assign(state.sessions[key], { admin: true, ...(l.admin_in ? { admin_in: true } : l.goal ? { admin_own: true } : {}) });
  // And as a goal (../goals.ts): that's its own from the start. One that takes a thread over (`over`) goes on with that
  // thread's as it stands, whoever set it; when that's gone meanwhile, with none its person gave it.
  if (l.goal && state.sessions[key]) {
    const theirs = l.over ? state.sessions[l.over]?.goal : null;
    state.sessions[key].goal = theirs && sameGoal(theirs.text, l.goal) ? { ...theirs, set: l.at } : { ...newGoal(l.goal, l.over ? "app" : "you", l.at), set: l.at };
  }
  // Posted as private or public, unlike its agent: the post keeps that.
  if (l.visibility && state.sessions[key] && state.sessions[key].visibility == null) state.sessions[key].visibility = l.visibility;
  // The mode it was started in: kept for when its session comes back (a runtime sets it again then).
  if (l.mode && state.sessions[key] && state.sessions[key].mode == null) state.sessions[key].mode = l.mode;
  if (l.effort && state.sessions[key] && state.sessions[key].effort == null) state.sessions[key].effort = l.effort;
  for (const f of state.files) if (l.files?.includes(f.id)) Object.assign(f, { post: key, pending: false });
  for (const t of Object.values(state.tasks))
    for (const e of t.sent)
      if (e.launch === l.id && !e.post) {
        e.post = key;
        linkPost(t, key, e.at, "sent");
      }
  // Teleported here: the post links back to the cloud session it came from.
  const s = state.sessions[key];
  if (l.teleport && s && !s.attachments.cloud) {
    const url = `https://claude.ai/code/${l.teleport}`;
    s.attachments.cloud = { key: "cloud", type: "link", title: "Teleported from claude.ai", data: { url, title: "Teleported from claude.ai", text: "The conversation came from this cloud session. What it does from here stays on this machine." }, created: s.updated || l.at, updated: s.updated || l.at };
  }
}

// What a thread says first, when that's what its start gave it: posted there by its person on agentbook, not typed in a
// terminal, and without what agentbook told its agent with it (`noted`: a note's comment, a thread it's a guest in). `own`:
// of it, what its person wrote: nothing of a routine's prompt, nor of one an agent wrote. Null for anything else.
export function openingOf(l: Launch, text: string): { text: string; own?: string } | null {
  const prompt = l.prompt.trim();
  // One started as a goal is given its prompt as `/goal …` (../goals.ts): the thread shows what its person wrote.
  if (l.goal && goalAsk(text)?.do === "set") return { text: prompt, ...(l.own == null ? {} : { own: l.own }) };
  if (!text.startsWith(prompt)) return null;
  const own = l.own ?? (l.routine ? "" : undefined);
  return { text: l.noted ? prompt : text, ...(own === undefined ? {} : { own }) };
}

export function applyLaunch(state: State, op: LaunchOp, now: Iso): void {
  switch (op.t) {
    case "launch.add": {
      // `resume`: picking up an ended post's conversation, with the message you wrote on it. `named`: the
      // session will be known by the id Claude Code gives it (launch.started). `teleport`: a Claude Code cloud
      // session coming here; its conversation is the cloud's, so what's typed first is typed, not posted.
      // `task`: the text of the task it was sent for, which its agent is told. `page`: the page it's for, "new" for
      // one to make, which its agent is told too. `cwd`: where it started, when that isn't `root` (a worktree);
      // with `model` and `effort`, what starting it again needs. `routine`: the routine it's a run of
      // ({ id, name }, routines.ts). `user`: who started it, when that wasn't the machine's owner (back when an owner could
      // let others operate an agent). `side_of`: a side thread's, the thread whose conversation it goes on from (claude --fork-session).
      // `started_from`: the thread on Admin that started it (../admin.ts). `admin`: its person started it on Admin.
      // `over`: the thread it takes over (../fallbacks.ts).
      state.launches[op.lid] = { id: op.lid, agent: op.agent, root: op.root, cwd: op.cwd || null, branch: op.branch || null, prompt: op.prompt, files: op.files || [], at: now, post: op.post || null, resume: !!op.resume, named: !!op.named, teleport: op.teleport || null, mirrored: !!op.teleport, visibility: op.visibility || null, cloning: op.cloning || null, step: op.step || null, task: op.task || null, page: op.page || null, group: op.group || null, model: op.model || null, effort: op.effort || null, mode: op.mode || null, routine: op.routine || null, ...(op.noted ? { noted: true } : {}), ...(op.note ? { note: op.note } : {}), ...(typeof op.own === "string" ? { own: op.own } : {}), ...(op.user ? { user: op.user } : {}), ...(op.side_of ? { side_of: op.side_of } : {}), ...(op.started_from ? { started_from: op.started_from } : {}), ...(op.over ? { over: op.over } : {}), ...(op.admin ? { admin: true, ...(op.admin_in ? { admin_in: true } : {}) } : {}), ...(op.goal ? { goal: op.goal } : {}), ...(op.bird ? { bird: op.bird } : {}), error: null };
      break;
    }
    case "launch.cloned": {
      if (state.launches[op.lid]) state.launches[op.lid].cloning = null;
      break;
    }
    case "launch.step": {
      const l = state.launches[op.lid];
      if (l) Object.assign(l, { step: op.step || null, progress: op.step && op.total ? { done: op.done || 0, total: op.total } : null });
      break;
    }
    case "launch.started": {
      // Claude Code started the session as `session` (its id, or the start of it). It may have registered already.
      const l = state.launches[op.lid];
      if (!l) break;
      l.session = op.session;
      const s = !l.post && Object.values(state.sessions).find((x) => x.session_id?.startsWith(op.session));
      if (!s) break;
      adopt(state, l, s.id);
      // What it was started with came before this said whose it was, and was taken for something typed in a terminal.
      const m = l.mirrored ? null : state.messages.find((x) => x.post === s.id && x.from === "human");
      const opening = m?.via === "terminal" ? openingOf(l, m.text) : null;
      if (!m || !opening) break;
      l.mirrored = true;
      if (s.prompt === m.text) s.prompt = opening.text;
      Object.assign(m, { via: "dash", ...opening });
      if (s.wrote === m.at && startedWith(l, m.text)) delete s.wrote;
      break;
    }
    case "launch.fail": {
      if (state.launches[op.lid]) Object.assign(state.launches[op.lid], { error: op.error, ...(op.note ? { note: op.note } : {}) });
      break;
    }
    case "launch.retry": {
      // A start that failed, starting again (its folder trusted since).
      const l = state.launches[op.lid];
      if (l) Object.assign(l, { error: null, at: now, ...(op.mode === undefined ? {} : { mode: op.mode }) });
      break;
    }
    case "launch.archive": {
      // A start that failed, out of the feed. It's kept for the task it was sent for.
      if (state.launches[op.lid]) state.launches[op.lid].archived = now;
      break;
    }
  }
}
