// The Feed as a chat (views/feed/Chat.tsx), worked out: what the chips over its list narrow to, the last thing said in
// each thread and the order that gives them, and the open thread as who said what. Nothing here draws or asks for
// anything: test/chat.ts runs it.
//
// A chip is the Feed's own filters, said another way, so the address and the composer follow it as they follow any
// filter: a workspace's is the Feed narrowed to that workspace, a group's to the group, an agent's to one that has no
// workspace to pick, "needs you" is that status, and "all" is none of them.
import { inCards, runs } from "./subs.ts";
import type { Sub } from "./subs.ts";
import { splitReply } from "../components/thread/reply-split.ts";
import type { FPostRow, Message, Question, Scope, Thread } from "./types.ts";

// "mixed": filters no one chip is (two workspaces, two agents, a workspace's running threads), picked in another view.
export interface ChatPlace {
  kind: "all" | "needs" | "ws" | "group" | "dm" | "mixed";
  id: string;
}
export const samePlace = (a: ChatPlace, b: ChatPlace) => a.kind === b.kind && a.id === b.id;

// The chip the filters are.
export function placeOf(scope: Scope, status: string, dms: Set<string>): ChatPlace {
  const mixed: ChatPlace = { kind: "mixed", id: "" };
  const picked = [...scope.agent.map((id) => ["dm", id]), ...scope.workspace.map((id) => ["ws", id]), ...scope.group.map((id) => ["group", id])] as [ChatPlace["kind"], string][];
  if (scope.page.length || picked.length > 1) return mixed;
  if (!picked.length) return status === "needs" ? { kind: "needs", id: "" } : status === "all" ? { kind: "all", id: "" } : mixed;
  const [kind, id] = picked[0];
  return status !== "all" || (kind === "dm" && !dms.has(id)) ? mixed : { kind, id };
}
// The filters a chip is.
export function filtersOf(p: ChatPlace): { scope: Scope; status: string } {
  const only = (kind: ChatPlace["kind"]) => (p.kind === kind ? [p.id] : []);
  return { scope: { agent: only("dm"), workspace: only("ws"), page: [], group: only("group") }, status: p.kind === "needs" ? "needs" : "all" };
}

// A thread's latest exchange: what you said (`ask`), and what its agent said back (`reply`). While your latest waits for
// its answer there's no reply: the one before answered something else. What its subthreads said is in their own
// threads, and a command's output or a file isn't a reply.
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


// The last thing said in a thread, as its row says it: what it asks you while that's open, else the line of its reply,
// else what you said. `at` is when, and the list's order. "Said" by no one: what woke it (a routine, a hook, another
// thread), or a thread with nothing said in it yet.
export interface LastLine {
  who: "you" | "agent" | "";
  text: string;
  at: string;
}
// A line of Markdown as plain words.
export const plainLine = (text: string): string =>
  (text.split("\n").find((l) => l.trim() && !/^\s*(```|~~~|---+\s*$)/.test(l)) || "")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .trim();
// What a question says in the chat: a permission's is what it would do.
export const askWords = (q: Pick<Question, "kind" | "title" | "tool_name">): string => (q.kind === "permission" ? `Allow ${q.tool_name || "a tool"}?` : q.title);
// The routine a message is a run of, by the header agentbook gives its agent (server/api/routines.ts).
export const routineRun = (text: string | null | undefined): string => /^This is a run of the routine "([^"]*)" on agentbook/.exec(text || "")?.[1] || "";
export function lastLine(t: Thread, open: Question | null = null, subs: Sub[] = []): LastLine {
  if (open) return { who: "agent", text: plainLine(askWords(open)), at: open.asked };
  const { ask, reply } = exchangeOf(t, subs);
  if (reply) return { who: "agent", text: plainLine(saysOf(reply).line || saysOf(reply).text), at: reply.at };
  if (ask?.poll) return { who: "", text: `${ask.poll.what === "result" ? "Poll closed" : "Asked to vote"}: ${ask.poll.title || "a poll"}`, at: ask.at };
  const ran = routineRun(ask ? ask.text : t.prompt);
  if (ran) return { who: "", text: `${ran} ran`, at: ask?.at || t.started || t.updated || "" };
  if (ask) return { who: ask.routine || ask.ping || ask.hook ? "" : "you", text: plainLine(ask.text || ""), at: ask.at };
  return { who: t.prompt ? "you" : "", text: plainLine(t.prompt || t.text || ""), at: t.started || t.updated || "" };
}
// The list: pinned ones first, then by when each last had something said in it, the latest on top.
export const inOrder = <T extends { t: Pick<Thread, "id" | "pinned">; last: LastLine }>(rows: T[]): T[] => [...rows].sort((a, b) => Number(!!b.t.pinned) - Number(!!a.t.pinned) || b.last.at.localeCompare(a.last.at) || a.t.id.localeCompare(b.t.id));

// A thread's colour, from its bird: a list full of Claudes is told apart by it.
const HUES = [252, 205, 165, 130, 28, 345, 300, 95, 12, 185, 225, 50];
export function birdHue(label: string | null | undefined): number {
  let h = 0;
  for (const c of String(label || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

// The open thread as a chat (views/feed/ChatConvo.tsx): everything said in it, in the order it was said, each a bubble.
// What isn't said in it but is someone's is a note, one line: another thread under it (an agent you brought in, a side
// thread, one it started), where it last had a message, and a routine's run. A poll asked in it is a card, where it was
// asked. Its steps, its subagents, what it ran and
// what you let it run are the Workbench's.
export interface ChatLine {
  key: string;
  at: string;
  // Who says it: its agent (""), you ("you"), someone else (a key of theirs). A note is no one's (null).
  who: string | null;
  // It goes on from the line above: the same one speaking.
  more: boolean;
  // When, said over it: the first of its day, or the first after a while.
  when: boolean;
  m?: Message;
  // A question, and what you answered it (`reply`), a line of yours.
  // A poll asked in it.
  poll?: FPostRow;
  q?: Question;
  reply?: boolean;
  sub?: Sub;
}
const A_WHILE = 15 * 60e3;
const noted = (x: Sub) => !!x.started && (!!x.thread || x.kind === "person" || (!!x.launch && runs(x)) || (!!x.launch && x.state === "failed"));
// Whether what you answered is words of yours: not a permission's, nor one that closed or answered itself.
export const answeredByYou = (q: Question) => q.kind !== "permission" && q.value != null && q.by !== "default" && q.by !== "mode";
// `id`: the thread's. `at`: where a question goes (askSpot, components/post/Ask.tsx). `whoOf`: who wrote a message. Of
// its open questions the first one shows, last, wherever it was asked: its answers are right under it. The next comes
// once that's answered.
export function chatLines({ id, messages, questions = [], subs = [], polls = [], at, whoOf }: { id: string; messages: Message[]; questions?: Question[]; subs?: Sub[]; polls?: FPostRow[]; at: (q: Question) => string; whoOf: (m: Message) => string | null }): ChatLine[] {
  const first = firstOpen(questions);
  const shown = questions.filter((q) => q.answered && q.kind !== "permission");
  const raw: Omit<ChatLine, "more" | "when">[] = [
    ...messages.map((m) => ({ key: m.id, at: m.at, who: whoOf(m), m })),
    ...shown.map((q) => ({ key: `q:${q.id}`, at: at(q), who: q.post === id ? "" : q.post, q })),
    ...shown.filter(answeredByYou).map((q) => ({ key: `a:${q.id}`, at: q.answered! > at(q) ? q.answered! : at(q), who: "you", q, reply: true })),
    ...polls.map((p) => ({ key: `poll:${p.id}`, at: p.created, who: null, poll: p })),
    ...subs.filter(noted).map((x) => ({ key: `sub:${x.id}`, at: x.at || x.started, who: null, sub: x })),
  ];
  raw.sort((a, b) => a.at.localeCompare(b.at));
  if (first) raw.push({ key: `q:${first.id}`, at: [first.asked, raw.at(-1)?.at || ""].sort()[1], who: first.post === id ? "" : first.post, q: first });
  const out: ChatLine[] = [];
  for (const l of raw) {
    const prev = out.at(-1);
    const when = !prev || new Date(prev.at).toDateString() !== new Date(l.at).toDateString() || Date.parse(l.at) - Date.parse(prev.at) > A_WHILE;
    out.push({ ...l, when, more: !when && l.who !== null && prev.who === l.who });
  }
  return out;
}
// The question to answer now: the first one still open.
export const firstOpen = (qs: Question[]): Question | null => qs.filter((q) => !q.answered).sort((a, b) => a.asked.localeCompare(b.asked))[0] || null;
// How it's answered in the chat: with a press over the box (`picks`), in the box itself (`words`), or neither: one that
// takes several, a file or a key has a card of its own.
export const answersBy = (q: Pick<Question, "kind" | "other">): { picks: boolean; words: boolean } => ({ picks: ["permission", "approve", "choice"].includes(q.kind), words: q.kind === "text" || (q.kind === "choice" && !!q.other) });

// What agentbook draws for a reply that its words don't say, named: the chat has only the words, and says what the
// Workbench has besides. Not its line, which the chat shows, nor the replies it suggests.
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
