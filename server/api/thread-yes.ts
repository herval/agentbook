// What a thread does to another thread of its person's that they didn't name to it: message it (ab_ping) or answer its
// question (ab_answer). They say on Needs you whether it may. The thread's machine asks them, as it does every other
// question, but a yes counts only as this server hears the person give it (as in browser-yes.ts), on the question asked
// here. A yes to messaging lasts, as naming that thread does; one to an answer is for that answer to that question.
import { uuidv7 } from "../../plugin/shared/ids.ts";
import type { Question } from "../../plugin/shared/types.ts";
import { ownerOf, postRef } from "../core/refs.ts";
import { relay, storage } from "../core/state.ts";
import type { Device } from "../relay.ts";
import { ThreadYesTables } from "../storage/thread-yes.ts";
import type { ThreadYesRow } from "../storage/thread-yes.ts";

const rows = storage.use(ThreadYesTables);

const KEY = "thread:";
const YES = "Allow";
// How long a no stands, so an agent can't ask again and again.
const NO_MS = 3600e3;
// The question, as the thread's machine puts it.
export interface ThreadAsk {
  key: string;
  title: string;
  detail: string;
  preview: string;
  options: string[];
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const line = (s: string, n: number) => `“${cut(s.replace(/\s+/g, " ").trim(), n)}”`;

type Who = Pick<ThreadYesRow, "act" | "post" | "target"> & { user: string; says?: string };
const rowOf = (who: Who) => {
  const row = rows.of(who.post, who.act, who.target);
  return row?.user_id === who.user ? row : null;
};
// Its question, while that's open on the thread that asked.
const openOf = (row: ThreadYesRow) => {
  const p = postRef(row.post);
  const q = p?.D.store.state.questions.find((x) => x.post === p.local && x.key === KEY + row.id && !x.answered);
  return p && q ? { p, q } : null;
};
// Whether the person let it. A no: said so, for an hour, whatever it would say this time.
export function yesTo(who: Who): "yes" | "no" | null {
  const row = rowOf(who);
  if (row?.answer === "no") return Date.parse(row.at) > Date.now() - NO_MS ? "no" : null;
  return row?.answer === "yes" && row.says === (who.says || "") ? "yes" : null;
}
// What it asked to answer with, while they're still being asked.
export const askedWith = (who: Who): string | null => {
  const row = rowOf(who);
  return row && openOf(row) ? row.says : null;
};
function put(who: Who, words: Pick<ThreadAsk, "title" | "detail" | "preview">): ThreadAsk {
  const was = rowOf(who);
  // Asked again while it's open, it's the same question.
  const id = was && !was.answer && was.says === (who.says || "") ? was.id : uuidv7();
  rows.put({ id, user_id: who.user, post: who.post, act: who.act, target: who.target, says: who.says || "", title: words.title, answer: null, at: new Date().toISOString() });
  return { key: KEY + id, ...words, options: [YES, "Don't allow"] };
}
// To message thread `name`, "`title`", with `text`.
export const askToPing = (who: Omit<Who, "act" | "says">, name: string, title: string, text: string): ThreadAsk =>
  put({ ...who, act: "ping" }, { title: `Message ${name}?`, detail: `${line(title, 120)}. Allow covers later messages too.`, preview: cut(text, 4000) });
// To answer thread `name`'s question, `asks`, with `says`: a short answer is in the title, where a list shows it too.
export function askToAnswer(who: Omit<Who, "act" | "says"> & { says: string }, name: string, asks: string): ThreadAsk {
  const short = who.says.length <= 60 && !/\n/.test(who.says);
  return put({ ...who, act: "answer" }, { title: short ? `Answer ${name} with “${who.says}”?` : `Answer ${name}?`, detail: line(asks, 300), preview: short ? "" : who.says });
}
// The person answered a question, or skipped it (null), which is a no too: its agent would only ask again. Only one that
// asks what was asked here: an agent can write a question too.
export function yesAnswered(user: string, post: string, q: Question, value: string | null): void {
  const row = q.key?.startsWith(KEY) && rows.byId(q.key.slice(KEY.length));
  if (!row || row.answer || row.user_id !== user || row.post !== post || q.kind !== "approve" || q.title !== row.title || q.options[0]?.label !== YES) return;
  rows.answer(row.id, value === YES ? "yes" : "no", new Date().toISOString());
}
// A thread's question was answered, or closed: nobody needs to say any more whether another may answer it.
export function yesHears(D: Device, op: { t?: string; qid?: string } | null | undefined): void {
  if (op?.t !== "question.answer" || !op.qid) return;
  for (const row of rows.waiting("answer", relay.idOf(D, op.qid))) {
    const open = openOf(row);
    if (open) void relay.command(open.p.D, "post.answer", { post: open.p.local, qid: open.q.id, skip: true }, { by: ownerOf(open.p.D)?.username || null, wait: 15e3 });
  }
}
export const forgetYes = (user: string) => rows.forget(user);
