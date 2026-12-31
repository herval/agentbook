// A thread's subthreads: everything it set going beside it, in one shape, whatever made it. A side thread you started
// from it (Send on the side, now New subthread), a thread it started (a Claude Desktop task), an agent you brought into
// it by @-ing it (a guest, server/api/guests.ts), a subagent its agent handed work to (plugin/cli/workers.ts), a
// command or a monitor it left running after its turn (`going`), and a process it set running on its own (`left`,
// detached.ts). They show in two ways, wherever its conversation does. One you can write to, a thread of its own, has a
// tab over it (tabsOf), greyed and last once it's archived. The rest are its agent's own background tasks (inBackground),
// which nothing is said to: each is a row at the conversation's end while it runs (backgroundOf), and no tab. One that's
// over is a line in the conversation (settledAt), and a row in the side column. What it can do (`can`) is what its tab, its row and its
// page offer: open it, stop it, write to it, bring its reply back. And someone on another agentbook who wrote on it (a
// person, server/api/people-comments.ts): their messages, held for you until you send one on to its agent, reject or take
// it down, your replies, and once you send one on, that message and its agent's answer, all in their tab.
import { wholeName } from "../../plugin/shared/ids.ts";
import { firstPara } from "../../plugin/shared/last-said.ts";
import { TALK_ID } from "../../plugin/shared/talks.ts";
import { passedWho } from "../../plugin/shared/people-said.ts";
import type { Going, LaunchRow, Left, Message, PersonSaid, Question, Step, Thread, Worker } from "./types.ts";

export type SubKind = "side" | "task" | "guest" | "subagent" | "command" | "monitor" | "process" | "person";
export type SubState = "starting" | "running" | "needs" | "idle" | "done" | "failed" | "stopped";
export interface SubCan {
  // Where it opens: a thread's own page, a subagent's steps, a command's output, a process's line, or nowhere.
  open: "thread" | "steps" | "output" | "process" | null;
  stop: boolean;
  // Who the box on its page writes to: the subthread itself, or its parent about it.
  say: "direct" | "parent" | null;
  // Its reply can go back to its parent (a side thread, which doesn't report back on its own; its parent hears a
  // guest's words with its next message).
  back: boolean;
}
export interface Sub {
  // Its address under its parent (#/threads/<parent>/sub/<id>): w:<worker>, g:<going>, p:<process>, l:<launch>, or
  // for a thread of its own, that thread's id.
  id: string;
  kind: SubKind;
  // What it goes by: a thread of its own's label (or, while it starts, its agent's name), else what it's about.
  name: string;
  title: string;
  state: SubState;
  started: string;
  ended?: string | null;
  // What it's on now (its current step, what runs in it), and how it ended (its reply's line, its error).
  now?: string | null;
  result?: string | null;
  // How many steps it took so far, where that's known.
  steps?: number | null;
  // The message it started under (what you sent on the side).
  from?: string | null;
  // When it last had a message (what it said, what you said to it), else when it started: a feed card has a tab for one
  // that had one lately (onCard).
  at: string;
  // Its tab is over the thread this one is under, not here: subthreads are one level, and this one is a subthread itself.
  above?: boolean;
  // A guest's messages, as its parent's conversation has them: what it said there and what you said to it. A person's:
  // what you sent on to its agent of theirs, and its agent's answers. They show in its tab, not among its parent's own.
  said?: Message[];
  // A person's: who (their username here), and what they wrote and you wrote back, oldest first.
  person?: { who: string; handle: string | null; name: string | null; notes: PersonSaid[] };
  thread?: Thread;
  launch?: LaunchRow;
  worker?: Worker;
  going?: Going;
  left?: Left;
  can: SubCan;
}

export const SUB_KINDS: Record<SubKind, string> = { side: "Side thread", task: "Task", guest: "Guest", subagent: "Subagent", command: "Command", monitor: "Monitor", process: "Process", person: "Person" };
export const runs = (x: Sub) => x.state === "starting" || x.state === "running" || x.state === "needs";
// A side thread or a guest that couldn't start: it's only its start, which can go again (FailedStart).
export const failedStart = (x: Sub) => x.state === "failed" && !!x.result && !x.person && !inBackground(x);
// A background task of its agent's: a subagent, a command, a monitor or a process, not a thread to write to.
export const inBackground = (x: Sub) => x.kind === "subagent" || x.kind === "command" || x.kind === "monitor" || x.kind === "process";
// Those that run, as rows at the end of its conversation (BgTasks.tsx): the oldest first, so a new one goes under them.
export const backgroundOf = (subs: Sub[]) => subs.filter((x) => inBackground(x) && runs(x)).sort((a, b) => a.started.localeCompare(b.started));

const W_STATE: Record<string, SubState> = { running: "running", queued: "starting", done: "done", failed: "failed", "timed out": "failed", stopped: "stopped" };
const G_KIND: Record<string, SubKind> = { shell: "command", monitor: "monitor", subagent: "subagent" };
export const subHref = (parent: string, id: string) => `#/threads/${encodeURIComponent(parent)}/sub/${encodeURIComponent(id)}`;
export const hrefOf = (parent: string, x: Sub) => (x.thread ? `#/threads/${encodeURIComponent(x.thread.id)}` : subHref(parent, x.id));

// The worker a `going` entry is: by the id its machine names (`worker`), else by its own, else (an older
// agentbook-cli) a running subagent of that title.
export const workerOf = (workers: Worker[], g: Going): Worker | null =>
  workers.find((w) => w.id === (g.worker || g.id)) || (g.worker || g.kind !== "subagent" ? null : workers.find((w) => w.title === g.title && (w.state === "running" || w.state === "queued"))) || null;

function threadState(r: Thread): SubState {
  if (r.effective === "working") return "running";
  if (r.effective === "needs") return "needs";
  return "idle";
}

export interface SubsIn {
  // The threads it started, and those its subthreads did (`under` it), as its page has them (with their reply), or the
  // rows the page has (a card's).
  started?: Thread[] | null;
  // Starts on their way (a side thread before its session is up, or one that couldn't start).
  launches?: LaunchRow[] | null;
  // Its messages, for where each side thread started.
  messages?: Message[] | null;
  // Its guests still in it, as its roster has them (with what each is doing now), with their rows.
  guests?: Thread[] | null;
  // An agent's name, for a guest whose thread is still starting (it has no label yet).
  agentName?: (id: string | null | undefined) => string;
  // What people elsewhere wrote on it, and your replies (its page's).
  people?: PersonSaid[] | null;
}

export function subsOf(t: Thread, { started, launches, messages, guests, agentName, people }: SubsIn = {}): Sub[] {
  const mine = t.mine !== false;
  const out: Sub[] = [];
  const workers = mine ? t.workers || [] : [];
  const sideMsgs = (messages || []).filter((m) => m.via === "side" && m.launch);
  const msgOf = (lid?: string | null) => (lid ? sideMsgs.find((m) => m.launch === lid)?.id || null : null);

  const above = (r: { under?: string | null } | null | undefined) => (r?.under && r.under !== t.id ? { above: true } : {});

  // Threads of its own: a side thread (side_at), or one it started. And what those started: a subthread of this one too.
  const deep = (r: Thread) => r.under === t.id && r.started_from !== t.id;
  const threads = (started || []).filter((r) => (r.started_from === t.id || (deep(r) && !guests?.some((g) => g.id === r.id))) && r.id !== t.id);
  const named = new Set<string>();
  for (const r of threads) {
    const side = !!r.side_at;
    const reply = r.reply;
    const state = threadState(r);
    if (r.launch) named.add(r.launch);
    const name = r.label ? wholeName(r.label, agentName?.(r.agent)) : "";
    const title = r.title || name || "A thread";
    const started = r.side_at || r.started || "";
    out.push({
      id: r.id,
      kind: side ? "side" : r.started_from ? "task" : "guest",
      ...above(r),
      name: name || title,
      title,
      state,
      started,
      at: latest(started, r.reply?.at, (r.last_messages || []).filter((m) => !m.queued).at(-1)?.at),
      ended: state === "idle" ? r.updated || null : null,
      result: reply ? reply.verdict?.line || firstPara(reply.text) : null,
      // What you sent on the side: by its launch, which it keeps until it's written to (then it's the launch that
      // became it), else by when it went on.
      from: side && !deep(r) ? msgOf(r.launch) || msgOf((launches || []).find((l) => l.side_of === t.id && l.post === r.id)?.id) || sideFrom(sideMsgs, r) : null,
      thread: r,
      can: { open: "thread", stop: r.mine !== false && (!!r.busy || r.effective === "working"), say: r.mine !== false ? "direct" : null, back: side && !!reply },
    });
  }
  // The agents you brought into it: threads of their own, whose words its conversation has, each with what you said to
  // it; they show in its tab. One still starting has no thread to open yet.
  for (const g of guests || []) {
    if (g.id === t.id || out.some((x) => x.thread?.id === g.id)) continue;
    // One that took this thread over (plugin/shared/fallbacks.ts) goes on with its conversation, among its own messages.
    if (g.over || (t.fallback && [t.fallback.post, t.fallback.lid].includes(g.id))) continue;
    const state: SubState = g.effective === "starting" ? "starting" : g.effective === "failed" ? "failed" : threadState(g);
    const st = g.live?.step;
    const name = wholeName(g.label, agentName?.(g.agent)) || "A guest";
    const said = (messages || []).filter((m) => m.guest === g.id && !m.queued);
    const started = (g as { at?: string }).at || g.started || "";
    const reply = said.findLast((m) => m.from === "agent" && m.text);
    out.push({
      id: g.id,
      kind: "guest",
      ...above(g.under ? g : (launches || []).find((l) => l.id === g.id)),
      name,
      title: g.title || name,
      state,
      started,
      at: latest(started, said.at(-1)?.at),
      said,
      ended: state === "idle" ? g.updated || null : null,
      now: state === "running" && st ? (st.kind === "say" ? firstPara(st.text) : st.title) || null : null,
      result: (g as { error?: string | null }).error || (reply && !runsState(state) ? firstPara(reply.text) : null),
      steps: state === "running" ? g.live?.steps ?? null : null,
      thread: g,
      can: { open: g.label ? "thread" : null, stop: mine && g.mine !== false && (!!g.busy || g.effective === "working"), say: g.label && mine ? "direct" : null, back: false },
    });
  }
  // An agent one of its subthreads brought in, whose thread isn't there yet.
  for (const l of launches || []) {
    if (l.under !== t.id || !l.guest_of || l.post || l.archived || out.some((x) => x.id === l.id)) continue;
    const name = agentName?.(l.agent) || "A guest";
    out.push({ id: l.id, kind: "guest", name, title: name, state: l.error ? "failed" : "starting", started: l.at || "", at: l.at || "", result: l.error || null, thread: { id: l.id, agent: l.agent } as Thread, can: { open: null, stop: false, say: null, back: false } });
  }
  // What you sent on the side that hasn't become a thread yet: starting, or couldn't start.
  for (const l of launches || []) {
    if ((l.side_of !== t.id && !(l.side_of && l.under === t.id)) || named.has(l.id) || (l.post && threads.some((r) => r.id === l.post)) || l.archived) continue;
    const title = firstPara(l.prompt) || "Side thread";
    out.push({ id: `l:${l.id}`, kind: "side", ...above(l), name: title, title, state: l.error ? "failed" : "starting", started: l.at || "", at: l.at || "", result: l.error || null, now: l.error ? null : l.waiting ? `Waits for ${l.waiting}` : l.step || null, from: msgOf(l.id), launch: l, can: { open: null, stop: false, say: null, back: false } });
  }
  // Its subagents.
  for (const w of workers) {
    const state = W_STATE[w.state || ""] || (w.ended ? "done" : "running");
    const title = w.title || "A subagent";
    out.push({
      id: `w:${w.id}`,
      kind: "subagent",
      name: title,
      title,
      state,
      started: w.started || t.started || "",
      at: w.started || t.started || "",
      ended: w.ended || null,
      now: runsState(state) ? w.step?.title || null : null,
      result: w.error || null,
      steps: w.n ?? null,
      worker: w,
      // Its runtime says whether it can stop it from here (a Claude Code subagent, at its next tool call).
      can: { open: w.n != null ? "steps" : null, stop: !!w.stop && state === "running", say: "parent", back: false },
    });
  }
  // What it left running after its turn: a subagent already listed, or a command, a monitor.
  for (const g of t.going || []) {
    const w = workerOf(workers, g);
    const have = w && out.find((x) => x.worker === w);
    if (have) {
      have.going = g;
      if (!runs(have)) have.state = "running";
      continue;
    }
    const kind = G_KIND[g.kind] || "command";
    const title = g.title || SUB_KINDS[kind];
    out.push({ id: `g:${g.id}`, kind, name: title, title, state: "running", started: g.started || t.updated || "", at: g.started || t.updated || "", going: g, can: { open: mine && g.out ? "output" : null, stop: mine && !!g.out, say: mine ? "parent" : null, back: false } });
  }
  // What it set running on its own, which nothing tracks: its owner's to see and stop.
  if (mine)
    for (const p of t.left || []) out.push({ id: `p:${p.id}`, kind: "process", name: p.title, title: p.title, state: "running", started: p.started, at: p.started, now: p.now, left: p, can: { open: "process", stop: true, say: "parent", back: false } });
  out.push(...peopleSubs(people || [], messages || []));
  return out;
}

// Each person who wrote on it, a tab: what they wrote and you wrote back, and what of theirs you sent on to its agent
// with its answer (its own messages from the one you sent, up to the next of yours). It needs you while one of theirs
// is held.
function peopleSubs(said: PersonSaid[], messages: Message[]): Sub[] {
  const by = new Map<string, PersonSaid[]>();
  for (const n of said) (by.get(n.who) || by.set(n.who, []).get(n.who)).push(n);
  const own = messages.filter((m) => !m.guest && !m.queued);
  // What you sent on of someone's, by whose words it quotes: their tab has it even where only what's held is known.
  const sentOf = (m: Message) => (m.from === "human" ? passedWho(m.text) : null);
  for (const m of own) {
    const who = sentOf(m);
    if (who && !by.has(who)) by.set(who, []);
  }
  const out: Sub[] = [];
  for (const [who, notes] of by) {
    const theirs = notes.filter((n) => n.from === "them");
    const first = theirs[0] || notes[0];
    // Each message you sent on of theirs, and its agent's answer: what it said after, up to your next message.
    const inCard: Message[] = [];
    for (let i = 0; i < own.length; i++) {
      if (sentOf(own[i]) !== who) continue;
      inCard.push(own[i]);
      for (let j = i + 1; j < own.length && own[j].from !== "human"; j++) inCard.push(own[j]);
    }
    const held = theirs.filter((n) => n.held);
    const last = notes.at(-1);
    const lastSaid = inCard.at(-1);
    const name = `@${who}`;
    out.push({
      id: `u:${who}`,
      kind: "person",
      name,
      title: first?.name || name,
      state: held.length ? "needs" : "idle",
      started: first?.at || inCard[0]?.at || "",
      at: latest(last?.at, lastSaid?.at),
      said: inCard,
      result: last && !(lastSaid && lastSaid.at > last.at) ? firstPara(last.text) : lastSaid ? firstPara(lastSaid.text) : null,
      person: { who, handle: first?.handle || null, name: first?.name || null, notes },
      can: { open: null, stop: false, say: null, back: false },
    });
  }
  return out;
}
const runsState = (s: SubState) => s === "starting" || s === "running" || s === "needs";
// The latest of some times (ISO, so they sort as text), none of them blank.
const latest = (...ts: (string | null | undefined)[]) => ts.reduce<string>((a, b) => (b && b > a ? b : a), "");

// A side thread whose launch the thread no longer names (it's been written to since): the message you sent on the
// side within a moment of when it went on (it went on from this thread as you sent it).
function sideFrom(msgs: Message[], r: Thread): string | null {
  const at = Date.parse(r.side_at || "");
  if (!Number.isFinite(at)) return null;
  let best: string | null = null;
  let off = 2000;
  for (const m of msgs) {
    const d = Math.abs(Date.parse(m.at) - at);
    if (d <= off) [best, off] = [m.id, d];
  }
  return best;
}

// Its name on a row: a thread goes by its label too, as threads do (while one starts, by its agent's name alone).
export const fullName = (x: Sub) => (x.title && x.title !== x.name ? `${x.name}: ${x.title}` : x.name);

// Where a subthread that's over stays in its parent's conversation, as a line: when a subagent ended, or when a thread of
// its own (a side thread, a task, a guest) was archived. Until then a subagent is a row at the conversation's end. A
// thread of its own has its tab before and after. Null for one that runs or needs you, and for every other that can still
// be written to; and for one whose tab is over another thread (`above`), whose conversation has its line.
export function settledAt(x: Sub): string | null {
  if (runs(x) || x.above) return null;
  if (x.kind === "subagent") return x.ended || x.started;
  return x.thread?.archived ? x.thread.archived_at || x.at : null;
}

// Its parent's messages that are a subthread's, which show in its tab and not among its parent's own: a guest's
// (what it said, what you said to it), and what you sent on the side once that's a thread of its own (it starts it).
// Those of one with no tab here (`above`) stay in the conversation, but in the Chat, which has no tabs and a line for each
// (`all`).
export function inTabs(subs: Sub[], all = false): Set<string> {
  const ids = new Set<string>();
  for (const x of subs) {
    if (x.above && !all) continue;
    for (const m of x.said || []) ids.add(m.id);
    if (x.kind === "side" && x.thread && x.from) ids.add(x.from);
  }
  return ids;
}
// A thread of its own (a side thread, a task, a guest), or a person's, whose tab is a conversation: its latest messages
// and a box.
export const talks = (x: Sub) => (!!x.thread && (x.kind === "guest" || x.kind === "side" || x.kind === "task")) || x.kind === "person";

// The tabs over its parent's conversation: those that need you, then the rest, the newest to start first, so one
// doesn't move as it writes; then the archived ones, the latest archived first, so the way to one stays when no other is
// left. Not its agent's background tasks, nor what you sent on the side while it isn't a thread yet, which has a line
// under it in the conversation (SideMark). `has`: which of them have one there (a feed card's: onCard); the one that's
// open (`at`) has one anyway, last.
export function tabsOf(subs: Sub[], at?: string | null, has: (x: Sub) => boolean = () => true): Sub[] {
  const on = subs.filter((x) => !inBackground(x) && !(x.kind === "side" && !x.thread && x.from) && has(x));
  const off = (x: Sub) => settledAt(x) || "";
  on.sort((a, b) => Number(!!off(a)) - Number(!!off(b)) || off(b).localeCompare(off(a)) || Number(b.state === "needs") - Number(a.state === "needs") || b.started.localeCompare(a.started));
  const open = at ? subAt(subs, at) : null;
  return open && !inBackground(open) && !on.includes(open) ? [...on, open] : on;
}
// The tab a thread opens on, by its subthread's address ("" for its own): where you'd go on. That's one that needs you,
// its own first (needsTab); else the one with the latest message, its own when
// they're as late. A row has no messages, only when it last changed: while it works that's its latest message (`updated`),
// but going to sleep changes it too, so after that it's when its last turn ended (`notable_at`). Not one that's archived or
// still starting, nor a person's, whose box doesn't write to an agent.
const asks = (s: Thread) => s.effective === "needs" || !!s.open_questions;
export const needsTab = (s: Thread, subs: Sub[]): string => (asks(s) ? "" : subs.find((x) => x.state === "needs")?.id || "");
export const latestTab = (s: Thread, subs: Sub[]): string => latestOf(s, subs).id;
// And when that message was; "" for one that needs you.
export function latestOf(s: Thread, subs: Sub[]): { id: string; at: string } {
  const needs = needsTab(s, subs);
  if (needs || asks(s)) return { id: needs, at: "" };
  const theirs = inTabs(subs);
  const own = (Array.isArray(s.messages) ? s.messages : s.last_messages || []).filter((m) => !m.queued && !theirs.has(m.id));
  let [id, at] = ["", latest(s.started, s.turn_ended, ...own.map((m) => m.at))];
  for (const x of subs) {
    if (x.above || x.can.open !== "thread" || !talks(x) || x.thread.archived) continue;
    const said = latest(x.at, x.thread.effective === "working" ? x.thread.updated : x.thread.notable_at);
    if (said > at) [id, at] = [x.id, said];
  }
  return { id, at };
}
// The one a tab was opened on: by its address, or the thread a start has become since.
export const subAt = (list: Sub[], id: string) => list.find((x) => x.id === id) || list.find((x) => !!x.thread?.launch && (x.thread.launch === id || `l:${x.thread.launch}` === id)) || null;
// Whether a feed card has a tab for it: it runs or needs you, it has a reply you haven't read, or it had a message since
// the oldest of its parent's the card shows (`since`). An archived one: it was archived since then (server/side.ts sends
// the rows of those).
export const onCard = (x: Sub, since: string) => {
  if (runs(x)) return true;
  if (x.thread?.archived) return settledAt(x) >= since;
  return !!x.thread?.unread || (talks(x) && !!x.at && x.at >= since);
};

// The side column's order: running first, oldest first; then the ended, newest first.
export function listOrder(list: Sub[]): Sub[] {
  const on = list.filter(runs).sort((a, b) => a.started.localeCompare(b.started));
  const off = list.filter((x) => !runs(x)).sort((a, b) => (b.ended || b.started).localeCompare(a.ended || a.started));
  return [...on, ...off];
}

// A subagent's steps as its row or its line shows them, opened: what it said, each on its own, and the tool steps
// between in runs, which fold. While it works, the step it's on is a run of its own at the end, so it shows.
export type SaidRun = { said: Step } | { tools: Step[] };
export function saidRuns(steps: Step[], going: boolean): SaidRun[] {
  const out: SaidRun[] = [];
  for (const st of steps) {
    const last = out.at(-1);
    if (st.kind === "say") out.push({ said: st });
    else if (last && "tools" in last) last.tools.push(st);
    else out.push({ tools: [st] });
  }
  const last = out.at(-1);
  if (going && last && "tools" in last && last.tools.length > 1) out.push({ tools: [last.tools.pop()] });
  return out;
}

// What its row says it's doing: what it's on now, else how it ended, else its kind.
export function subLine(x: Sub): string {
  if (x.state === "starting") return x.now || "Starting";
  if (x.state === "needs") return "Needs you";
  if (runs(x)) return x.now || SUB_KINDS[x.kind];
  if (failedStart(x)) return "Couldn't start";
  return x.result || SUB_KINDS[x.kind];
}
export const STATE_WORDS: Record<SubState, string> = { starting: "Starting", running: "Running", needs: "Needs you", idle: "Idle", done: "Done", failed: "Failed", stopped: "Stopped" };
// Its state in a word, in its tab and on its row: a thread of its own that's archived says so, not that it's idle.
export const stateWord = (x: Sub) => (x.state === "idle" && x.thread?.archived ? "Archived" : STATE_WORDS[x.state]);

// The thread a subthread that's a thread of its own is under: the topmost (`under`, the server's), for one another
// subthread made; else the one it went on from or that started it, or the one it's a guest in (not a thread of a
// person's own, whose guests are its agents; not once it was taken out).
export function parentOf(r: Thread | null | undefined): string | null {
  if (!r) return null;
  if (r.under) return r.under;
  if (r.started_from) return r.started_from;
  const g = r.guest_of;
  const host = !g ? null : typeof g === "string" ? g : g.removed || g.talk ? null : g.id;
  return host && !TALK_ID.test(host) ? host : null;
}

// The rows under each thread (parentOf), by that thread.
export function rowsUnder(rows: Thread[]): Map<string, Thread[]> {
  const by = new Map<string, Thread[]>();
  for (const r of rows) {
    const p = parentOf(r);
    if (p) (by.get(p) || by.set(p, []).get(p)).push(r);
  }
  return by;
}
// The side threads, tasks and guests under a thread, including those further down. Skip archived branches and
// the rows of machines that are off. A start belongs to the topmost thread once the server knows it.
function activeUnder(s: Thread, under: Map<string, Thread[]>) {
  const seen = new Set([s.id]);
  const kids: Thread[] = [];
  const walk = (pid: string) => {
    for (const r of under.get(pid) || []) {
      if (seen.has(r.id) || r.archived) continue;
      seen.add(r.id);
      if (!r.offline) kids.push(r);
      walk(r.id);
    }
  };
  walk(s.id);
  return { kids, seen };
}
const startingUnder = (seen: Set<string>, launches: LaunchRow[]) =>
  launches.find((l) => !l.post && !l.error && !l.archived && seen.has(l.under || l.started_from || l.side_of || l.guest_of || "")) || null;

// When there's one status, Needs you takes precedence over Live, as in the feed's filters (server/feed.ts's nestOf).
export function statusSub(s: Thread, under: Map<string, Thread[]>, launches: LaunchRow[] = []): Thread | LaunchRow | null {
  if (s.effective === "needs" || s.effective === "waiting" || s.archived || s.offline) return null;
  const { kids, seen } = activeUnder(s, under);
  const needs = kids.find(needsYouIn);
  if (needs) return needs;
  if (s.effective !== "idle" && s.effective !== "done") return null;
  return kids.find((r) => r.effective === "working") || startingUnder(seen, launches);
}

// Compact already shows the question below the row. Look for work independently, even on the thread asking:
// an open question makes its effective state "needs", but only a blocking prompt holds the turn (page-needs.ts).
export function workingWhileAsked(s: Thread, under: Map<string, Thread[]>, launches: LaunchRow[], questions: Question[]): Thread | LaunchRow | null {
  if (s.archived || s.offline || s.effective === "waiting") return null;
  const working = (r: Thread) => {
    if (r.effective === "working") return true;
    if (r.effective !== "needs" || !r.busy || r.state === "waiting") return false;
    // The card carries its own questions. For a subthread the page has them, alongside its row.
    return !(r.questions ?? questions).some((q) => q.post === r.id && !q.answered && !q.sub && (q.kind === "permission" || q.hook || q.blocks));
  };
  if (working(s)) return s;
  const { kids, seen } = activeUnder(s, under);
  return kids.find(working) || startingUnder(seen, launches);
}
const isThread = (x: Thread | LaunchRow): x is Thread => "effective" in x && !!x.effective;
// It needs you, so its parent shows Needs you (statusSub); else it's working or starting, so its parent shows Live.
export const needsYouIn = (x: Thread | LaunchRow) => isThread(x) && (x.effective === "needs" || !!x.open_questions);
// Why its parent shows that: the chip's words, and its head's ("Claude dunlin needs you in Codex starling", "has Codex
// starling working"). `name`: its thread's whole name (threadLabelled in agents.ts).
export const liveSubWords = (x: Thread | LaunchRow, name: string) => (!isThread(x) ? "A subthread is starting" : `${name || "A subthread"} is working`);
export const statusSubVerb = (x: Thread | LaunchRow, name: string) => (!isThread(x) ? "has a subthread starting" : needsYouIn(x) ? `needs you in ${name || "a subthread"}` : `has ${name || "a subthread"} working`);

// A subthread that's a thread of its own (a side thread, a thread another started, a guest) has no row of its own in the
// sidebar or a thread's other threads where its parent is listed too, unless it needs you. (The feed's cards: the
// server's list leaves every one out where its parent could have a card, server/feed.ts.)
export const nestsUnder = (r: Thread | null | undefined, listed: (id: string) => boolean) => {
  const p = parentOf(r);
  return !!p && r.effective !== "needs" && !r.open_questions && listed(p);
};
