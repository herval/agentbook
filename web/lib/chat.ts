// The Feed as a chat (views/feed/Chat.tsx), worked out: which channel the Feed's filters are, what each channel
// counts, your agents by machine, and what a thread says as one message. Nothing here draws or asks for anything:
// test/chat.ts runs it.
//
// A channel is the Feed's own filters, said another way, so the address, the filter bar and the composer follow it as
// they follow any filter: a workspace's is the Feed narrowed to that workspace, a group's to the group, a direct
// message's to an agent that has no workspace to pick, "needs you" is that status, and "all threads" is none of them.
import { inCards, nestsUnder, runs } from "./subs.ts";
import type { Sub } from "./subs.ts";
import { splitReply } from "../components/thread/reply-split.ts";
import type { AgentRow, MachineRow, Message, Question, Scope, Step, Thread } from "./types.ts";

// "mixed": filters no one channel is (two workspaces, two agents, a workspace's running threads), picked in the bar.
export interface ChatPlace {
  kind: "all" | "needs" | "ws" | "group" | "dm" | "mixed";
  id: string;
}
export const samePlace = (a: ChatPlace, b: ChatPlace) => a.kind === b.kind && a.id === b.id;

// The machines, this page's first and then by name, each with the agents you have on it: an OpenClaw agent is on its
// gateway's machine when that's one of yours (as the sidebar has it).
export interface ChatMachine {
  name: string;
  off: boolean;
  agents: string[];
}
type AgentAt = Pick<AgentRow, "id" | "machine" | "host" | "mine"> & { hidden?: boolean; gone?: boolean; machine_gone?: boolean };
export function chatMachines(agents: AgentAt[], machines: Pick<MachineRow, "name" | "mine" | "online">[], here: string | null = null): ChatMachine[] {
  const mine = machines.filter((m) => m.mine);
  const names = new Set(mine.map((m) => m.name));
  const on = new Map<string, string[]>();
  for (const a of agents) {
    if (a.mine === false || a.hidden || a.gone || a.machine_gone) continue;
    const at = a.host && names.has(a.host) ? a.host : a.machine || here || "";
    if (at) on.set(at, [...(on.get(at) || []), a.id]);
  }
  return mine
    .filter((m) => on.has(m.name))
    .map((m) => ({ name: m.name, off: m.name !== here && !m.online, agents: on.get(m.name)! }))
    .sort((a, b) => Number(b.name === here) - Number(a.name === here) || a.name.localeCompare(b.name));
}

// The channel the filters are.
export function placeOf(scope: Scope, status: string, dms: Set<string>): ChatPlace {
  const mixed: ChatPlace = { kind: "mixed", id: "" };
  const picked = [...scope.agent.map((id) => ["dm", id]), ...scope.workspace.map((id) => ["ws", id]), ...scope.group.map((id) => ["group", id])] as [ChatPlace["kind"], string][];
  if (scope.page.length || picked.length > 1) return mixed;
  if (!picked.length) return status === "needs" ? { kind: "needs", id: "" } : status === "all" ? { kind: "all", id: "" } : mixed;
  const [kind, id] = picked[0];
  return status !== "all" || (kind === "dm" && !dms.has(id)) ? mixed : { kind, id };
}
// The filters a channel is.
export function filtersOf(p: ChatPlace): { scope: Scope; status: string } {
  const only = (kind: ChatPlace["kind"]) => (p.kind === kind ? [p.id] : []);
  return { scope: { agent: only("dm"), workspace: only("ws"), page: [], group: only("group") }, status: p.kind === "needs" ? "needs" : "all" };
}

// The threads the channels count, from the page's rows: yours, neither archived nor hidden, and no subthread where its
// parent is there too (it's on its parent's message).
type Row = Pick<Thread, "id" | "agent" | "archived" | "hidden" | "mine" | "workspaces" | "group" | "unread" | "effective" | "open_questions" | "started_from" | "guest_of" | "updated" | "started" | "notable_at" | "talk">;
export function chatRows<T extends Row>(rows: Record<string, T>): T[] {
  const open = Object.values(rows).filter((r) => r.mine !== false && !r.archived && !r.hidden);
  const ids = new Set(open.map((r) => r.id));
  return open.filter((r) => !nestsUnder(r as unknown as Thread, (p) => ids.has(p)));
}
export const inPlace = (r: Row, p: ChatPlace): boolean => (p.kind === "ws" ? (r.workspaces || []).includes(p.id) : p.kind === "group" ? r.group === p.id : p.kind === "dm" ? r.agent === p.id : p.kind !== "mixed");
export interface ChatCount<T> {
  needs: number;
  unread: boolean;
  n: number;
  // Those working now, the latest first, for the channel to list under it.
  live: T[];
}
export function countIn<T extends Row>(rows: T[], p: ChatPlace, { live, needs }: { live: (r: T) => boolean; needs: (r: T) => boolean }): ChatCount<T> {
  const list = rows.filter((r) => inPlace(r, p));
  return { n: list.length, needs: list.filter(needs).length, unread: list.some((r) => !!r.unread && !needs(r)), live: list.filter((r) => live(r) && !needs(r)).sort((a, b) => latestOf(b).localeCompare(latestOf(a))) };
}

// When a thread last said something worth reading: where its message is in the chat.
export const latestOf = (t: Pick<Thread, "notable_at" | "updated" | "started">): string => t.notable_at || t.updated || t.started || "";

// A thread as one message: what you said (`ask`, over it), and what its agent said back (`reply`). While your latest
// waits for its answer there's no reply: the one before answered something else. What its subthreads said is on their
// own lines, and a command's output or a file isn't a reply.
export interface Exchange {
  ask: Message | null;
  reply: Message | null;
}
export function exchangeOf(t: Thread, subs: Sub[] = []): Exchange {
  const theirs = inCards(subs);
  const msgs = (t.last_messages || []).filter((m) => !theirs.has(m.id) && !m.queued && !(m as { guest?: string }).guest);
  const i = msgs.findLastIndex((m) => m.from === "human" && !m.command);
  const after = msgs.slice(i + 1).filter((m) => m.from !== "human" && !m.command && !m.file_id && (m.text || m.shape?.verdict));
  return { ask: i >= 0 ? msgs[i] : null, reply: after.at(-1) || null };
}
// What its message says: its verdict's line, and what shows of the reply (the part its agent folds away stays folded).
export function saysOf(m: Message | null): { line: string; text: string } {
  if (!m) return { line: "", text: "" };
  const line = m.shape?.verdict?.line ? String(m.shape.verdict.line) : "";
  const text = String(m.text || "");
  return { line, text: (splitReply(text)?.lead ?? text).trim() };
}

// A thread nobody has named goes by the first line of what you asked, cut (store.ts titleOf): said once then, as its
// title and not over it too.
export const askIsTitle = (said: string, title: string | null | undefined): boolean => {
  const a = said.trim();
  const b = (title || "").trim();
  return !!b && (a === b || (b.length > 100 && a.startsWith(b)));
};

// With no reply to show yet: the latest result it posted since you wrote, or in its first turn what it says it's about.
export function meanwhile(t: Thread, x: Exchange): string {
  const since = x.ask?.at || "";
  const u = (t.updates || []).filter((y) => y.text && !y.changes && String(y.at || "") >= since).at(-1);
  return u?.text || ((t.last_messages || []).some((m) => m.from !== "human") ? "" : t.text || "");
}

// Its subagents, commands and monitors, for a line each under it while any runs: those of the turn it's on (started
// since you last wrote), the running first. Once they've all ended, only how many (`over`).
export function helpersOf(subs: Sub[], since: string): { on: Sub[]; over: number } {
  const mine = subs.filter((x) => x.kind === "subagent" || x.kind === "command" || x.kind === "monitor");
  const turn = mine.filter((x) => x.state === "running" || x.state === "starting" || x.started >= since);
  const running = turn.some((x) => x.state === "running" || x.state === "starting");
  const rank = (x: Sub) => (x.state === "running" || x.state === "starting" ? 0 : 1);
  return running ? { on: [...turn].sort((a, b) => rank(a) - rank(b) || a.started.localeCompare(b.started)), over: 0 } : { on: [], over: turn.filter((x) => x.kind === "subagent").length };
}
// The threads of their own on it (agents you brought in, side threads, threads it started): those that want something
// of you, work, have something new, or spoke since you last wrote.
export const speakersOf = (subs: Sub[], since: string): Sub[] =>
  subs.filter((x) => !!x.thread && (x.kind === "guest" || x.kind === "side" || x.kind === "task") && (x.state === "needs" || x.state === "running" || x.state === "starting" || !!x.thread.unread || x.at >= since)).sort((a, b) => a.at.localeCompare(b.at));

// A thread's colour, from its bird: a chat full of Claudes is told apart by it.
const HUES = [252, 205, 165, 130, 28, 345, 300, 95, 12, 185, 225, 50];
export function birdHue(label: string | null | undefined): number {
  let h = 0;
  for (const c of String(label || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

// The open thread as a chat (views/feed/ChatConvo.tsx): everything said in it, in the order it was said, each a line
// in full. What isn't said in it is a note, one line: a subthread, where it last had a message, a command still running,
// a routine's run. Its edits, its steps and what agentbook draws for a reply are on its page.
export interface ChatLine {
  key: string;
  at: string;
  // Who says it: its agent (""), you ("you"), someone else (a key of theirs). A note is no one's (null).
  who: string | null;
  // It goes on from the line above: the same one speaking, a moment later, with its face and name there already.
  more: boolean;
  // The first of its day.
  day: boolean;
  m?: Message;
  // What its agent said while it worked.
  say?: Step;
  // A question, and what you answered it (`reply`), a line of yours.
  q?: Question;
  reply?: boolean;
  subs?: Sub[];
}
const GOES_ON = 7 * 60e3;
// The subthreads worth a note: its subagents and the threads in it, whatever became of them; a command, a monitor or a
// process while it runs.
const noted = (x: Sub) => !!x.started && (runs(x) || !["command", "monitor", "process"].includes(x.kind));
const overAgents = (x?: Sub[]) => !!x?.every((y) => y.kind === "subagent" && !runs(y));
// Whether what you answered is words of yours: not a permission's, nor one that closed or answered itself.
export const answeredByYou = (q: Question) => q.kind !== "permission" && q.value != null && q.by !== "default" && q.by !== "mode";
// `id`: the thread's. `at`: where a question goes (askSpot, components/post/Ask.tsx). `whoOf`: who wrote a message.
export function chatLines({ id, messages, says = [], questions = [], subs = [], at, whoOf }: { id: string; messages: Message[]; says?: Step[]; questions?: Question[]; subs?: Sub[]; at: (q: Question) => string; whoOf: (m: Message) => string | null }): ChatLine[] {
  const raw: Omit<ChatLine, "more" | "day">[] = [
    ...messages.map((m) => ({ key: m.id, at: m.at, who: whoOf(m), m })),
    ...says.map((say) => ({ key: `say:${say.id}`, at: say.at, who: "", say })),
    ...questions.map((q) => ({ key: `q:${q.id}`, at: at(q), who: q.kind === "permission" && q.answered ? null : q.post === id ? "" : q.post, q })),
    ...questions.filter((q) => q.answered && answeredByYou(q)).map((q) => ({ key: `a:${q.id}`, at: q.answered! > at(q) ? q.answered! : at(q), who: "you", q, reply: true })),
    ...subs.filter(noted).map((x) => ({ key: `sub:${x.id}`, at: x.at || x.started, who: null, subs: [x] })),
  ];
  const out: ChatLine[] = [];
  for (const l of raw.sort((a, b) => a.at.localeCompare(b.at))) {
    const prev = out.at(-1);
    // Subagents one after another that have all ended are one note.
    if (prev?.subs && l.subs && overAgents(prev.subs) && overAgents(l.subs)) {
      prev.subs.push(...l.subs);
      continue;
    }
    const day = !prev || new Date(prev.at).toDateString() !== new Date(l.at).toDateString();
    out.push({ ...l, day, more: !day && l.who !== null && prev.who === l.who && Date.parse(l.at) - Date.parse(prev.at) < GOES_ON });
  }
  return out;
}

// What agentbook draws for a reply that its words don't say, named: the chat has only the words, and says what its page
// has besides. Not its line, which the chat shows, nor the replies it suggests.
export function drawnFor(m: Pick<Message, "shape">): string[] {
  const s = m.shape;
  if (!s) return [];
  const some = (x: unknown) => Array.isArray(x) && x.length > 0;
  const has: [boolean, string][] = [
    [!!s.move, "steps for you"],
    [some(s.verdict?.calls), "what it decided"],
    [some(s.verdict?.open), "what's next"],
    [some(s.drafts), s.drafts?.length === 1 ? "a draft" : "drafts"],
    [some(s.cards) || !!s.slots, "options to pick"],
    [some(s.checks?.filter((c) => c.status !== "passed")), "checks"],
    [!!s.diagram || !!s.flow || !!s.path, "a diagram"],
    [!!s.chart || !!s.parts, "a chart"],
    [!!s.compare || !!s.cases || !!s.wording, "a comparison"],
    [!!s.excerpts, "excerpts"],
    [!!s.clip, "a recording"],
  ];
  return has.filter(([on]) => on).map(([, word]) => word);
}
