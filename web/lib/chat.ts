// The Feed as a chat (views/feed/Chat.tsx), worked out: what the chips over its list narrow to, the last thing said in
// each thread and the order that gives them, and the open thread as who said what. Nothing here draws or asks for
// anything: test/chat.ts runs it.
//
// A chip is the Feed's own filters, said another way, so the address and the composer follow it as they follow any
// filter: a workspace's is the Feed narrowed to that workspace, a group's to the group, an agent's to one that has no
// workspace to pick, "needs you" is that status, and "all" is none of them.
import { newsLines } from "../../plugin/shared/goals.ts";
import { pingWords } from "../../plugin/shared/guests.ts";
import { wholeName } from "../../plugin/shared/ids.ts";
import { wakeOf } from "../../plugin/shared/wakes.ts";
import { saidShort } from "./said.ts";
import { backgroundOf, inTabs, runs } from "./subs.ts";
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
// threads, and a command's output or a file isn't a reply. A thread with several agents has their words in it.
export interface Exchange {
  ask: Message | null;
  reply: Message | null;
}
export function exchangeOf(t: Thread, subs: Sub[] = []): Exchange {
  const theirs = inTabs(subs);
  const msgs = (t.last_messages || []).filter((m) => !theirs.has(m.id) && !m.queued && (t.talk || !(m as { guest?: string }).guest));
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
    .replace(/<(https?:\/\/[^\s>]+)>/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .trim();
// What a question says in the chat: a permission's is what it would do.
export const askWords = (q: Pick<Question, "kind" | "title" | "tool_name">): string => (q.kind === "permission" ? `Allow ${q.tool_name || "a tool"}?` : q.title);
// The routine a message is a run of, by the header agentbook gives its agent (server/api/routines.ts).
export const routineRun = (text: string | null | undefined): string => /^This is a run of the routine "([^"]*)" on agentbook/.exec(text || "")?.[1] || "";
export function lastLine(t: Thread, open: Question | null = null, subs: Sub[] = []): LastLine {
  // With several agents in it, which one says it.
  const named = (id: string | undefined, text: string) => {
    const label = t.talk ? (t.guests || []).find((g) => g.id === id)?.label : null;
    return label ? `${label}: ${text}` : text;
  };
  if (open) return { who: "agent", text: named(open.post, plainLine(askWords(open))), at: open.asked };
  const { ask, reply } = exchangeOf(t, subs);
  if (reply) return { who: "agent", text: named((reply as { guest?: string }).guest, plainLine(saysOf(reply).line || saysOf(reply).text)), at: reply.at };
  if (ask?.poll) return { who: "", text: `${ask.poll.what === "result" ? "Poll closed" : "Asked to vote"}: ${ask.poll.title || "a poll"}`, at: ask.at };
  const ran = routineRun(ask ? ask.text : t.prompt);
  if (ran) return { who: "", text: `${ran} ran`, at: ask?.at || t.started || t.updated || "" };
  if (ask?.ping) return { who: "", text: `${wholeName(ask.ping.from_label, ask.ping.from_agent) || "An agent"}: ${plainLine(pingWords(ask.text))}`, at: ask.at };
  const woke = ask?.hook ? wakeOf(ask)?.items[0] : null;
  if (woke) return { who: "", text: [woke.name, plainLine(woke.line || woke.title)].filter(Boolean).join(": "), at: ask.at };
  if (ask?.goal) return { who: "", text: plainLine(newsLines(ask.text)[0] || "News for the goal"), at: ask.at };
  if (ask) return { who: ask.routine || ask.hook ? "" : "you", text: plainLine(saidShort(ask.text || "")), at: ask.at };
  return { who: t.prompt || (t.talk && t.text) ? "you" : "", text: plainLine(t.prompt || t.text || ""), at: t.started || t.updated || "" };
}
// The list: pinned ones first, then by when each last had something said in it, the latest on top.
export const inOrder = <T extends { t: Pick<Thread, "id" | "pinned">; last: LastLine }>(rows: T[]): T[] => [...rows].sort((a, b) => Number(!!b.t.pinned) - Number(!!a.t.pinned) || b.last.at.localeCompare(a.last.at) || a.t.id.localeCompare(b.t.id));

// The open thread as a chat (views/feed/ChatConvo.tsx): everything said in it, in the order it was said, each a bubble.
// What its agent waited for (ab_when) is a card, once that came. What isn't said in it but is someone's is a note, one
// line: another thread under it (an agent you brought in, a side thread, one it started), where it last had a message,
// and a routine's run. A poll asked in it is a card, where it was asked. Its steps, its subagents, what it ran and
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
// Whether what you answered is words of yours: not a permission's, nor one that closed or answered itself, nor one an
// agent of yours answered (ab_answer).
export const answeredByYou = (q: Question) => q.kind !== "permission" && q.value != null && q.by !== "default" && q.by !== "mode" && q.by !== "agent";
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
// The subagents its agent has at work now, the oldest first. What else it left running (a command, a monitor, a process)
// is the Workbench's alone.
export const atWork = (subs: Sub[]): Sub[] => backgroundOf(subs).filter((x) => x.kind === "subagent");
// The question to answer now: the first one still open.
export const firstOpen = (qs: Question[]): Question | null => qs.filter((q) => !q.answered).sort((a, b) => a.asked.localeCompare(b.asked))[0] || null;
// How it's answered in the chat: with a press over the box (`picks`), in the box itself (`words`), or neither: one that
// takes several, a file or a key has a card of its own.
export const answersBy = (q: Pick<Question, "kind" | "other">): { picks: boolean; words: boolean } => ({ picks: ["permission", "approve", "choice"].includes(q.kind), words: q.kind === "text" || (q.kind === "choice" && !!q.other) });

// Whether a reply has more than its words and its line, which the chat draws as bubbles under them (ChatShape.tsx): not
// a check that passed.
export function hasParts(m: Pick<Message, "shape">): boolean {
  const s = m.shape;
  if (!s) return false;
  const some = (x: unknown) => Array.isArray(x) && x.length > 0;
  return some(s.verdict?.calls) || some(s.verdict?.open) || some(s.replies) || some(s.drafts) || some(s.cards) || some(s.checks?.filter((c) => c.status !== "passed")) || [s.move, s.slots, s.compare, s.flow, s.cases, s.parts, s.wording, s.clip, s.diagram, s.chart, s.path, s.excerpts].some(Boolean);
}
