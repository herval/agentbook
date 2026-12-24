// Comments across people.
//
//   - On your threads: anyone elsewhere who sees one of your threads writes on it from their own page, through their
//     connection. Each person's messages open a card of theirs in the thread's conversation (the page's `person`
//     subthread), on your bell, and each is held for you, whoever wrote it, an Owner of the thread included: the thread
//     needs you until you send it on or reject it, one at a time or several of a person's at once. A Viewer writes
//     nothing. Sent, its agent gets it as your next message, wrapped as theirs
//     (../../plugin/shared/people-said.ts), so it's you who decided, with a line of yours if you add one; its agent's
//     answer shows in their card. Rejected, its agent never gets it; it stays where it was for the people there, and
//     only you see that you did. What you write back goes in the same card. Everyone who gets the thread gets its
//     comments too, each signed by whoever wrote it and passed on as it came, and your replies, signed by
//     your contacts connection; the thread's own record says which you sent on (`heard`), so whoever wrote one sees
//     that it went. A thread of your own has no agent to send one to: a reply deals with what they wrote there.
//   - On theirs: yours goes to their agentbook, signed by yours, and shows under their thread once their page sends it
//     back with the thread.

import crypto from "node:crypto";
import { ACCOUNT } from "../config.ts";
import { commentRecord, recordHolds, versionOf } from "../../plugin/shared/contacts-connection/sign.ts";
import { passedText } from "../../plugin/shared/people-said.ts";
import { MESSAGE_MAX } from "../../plugin/shared/protocol.ts";
import type { InboxRow } from "../../plugin/shared/contacts-connection/db.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import type { User } from "../accounts.ts";
import { accounts, log } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Viewer } from "../core/http.ts";
import { bellSources } from "../core/bell.ts";
import { postOr404, threadMay } from "../core/follows.ts";
import { atLeast, viewsOnly } from "../../plugin/shared/roles.ts";
import { mayNot } from "../core/may.ts";
import { steer } from "../core/commands.ts";
import { ownerOf, postRef } from "../core/refs.ts";
import { live, pushLive } from "../core/services.ts";
import { recordSources, threadHeard, type Rec } from "../publish.ts";
import type { CommentReplyRow, RemoteCommentRow } from "../storage/people.ts";
import { connection, type Who } from "./contacts-connection.ts";
import { feedSoon } from "./people-things.ts";
import { talkOf } from "./talks.ts";
import { detailSources, threadSeen, viewSources } from "./views.ts";

const me = (): User | null => (ACCOUNT ? accounts.byId(ACCOUNT.person) : null);
const people = () => connection.people;
const now = () => new Date().toISOString();
// A comment's time may be this far ahead of this machine's clock.
const SKEW_MS = 5 * 60e3;
const TEXT_MAX = 4000;

// A thread of the page's person: their agent's, or their own.
function yours(id: string): boolean {
  const m = me();
  if (!m) return false;
  if (isTalkId(id)) return talkOf(id)?.owner === m.id;
  const p = postRef(id);
  return !!p && ownerOf(p.D)?.id === m.id;
}
type Body = { thread: string; id: string; text: string; at: string; author?: { certificate: string; handle: string; sig: string } };
// A certificate's claims, unchecked: whether it's the sender's own, whose key the line it came over proved.
function claimsOf(certificate: string): { acct?: string; key?: string } | null {
  try {
    return JSON.parse(Buffer.from(String(certificate).split(".")[1] || "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
// Someone's comment on a thread of yours: kept when they see the thread, it's signed by their own connection and its
// time isn't ahead of this machine's.
function took(row: InboxRow, who: Who) {
  const b = row.body as Body;
  if (!yours(b.thread) || !threadSeen({ user: who.user } as Viewer, b.thread)) return log(`contacts: @${who.handle} commented on a thread they don't see: dropped`);
  if (!atLeast(threadMay({ user: who.user } as Viewer, b.thread), "comment")) return log(`contacts: @${who.handle} commented on a thread they're a Viewer of: dropped`);
  const c = b.author ? claimsOf(b.author.certificate) : null;
  if (!b.author || c?.acct !== who.acct || c.key !== who.door_key || !recordHolds(commentRecord(b), b.author.handle, b.author.sig, who.door_key)) return log(`contacts: a comment from @${who.handle} wasn't signed by them: dropped`);
  const at = Date.parse(b.at);
  if (!(at > 0) || at > Date.now() + SKEW_MS) return log(`contacts: a comment from @${who.handle} said a time that isn't now: dropped`);
  if (people().putComment({ id: b.id, thread: b.thread, user_id: who.user_id, text: b.text, at: b.at, author: JSON.stringify(b.author) })) {
    log(`contacts: @${who.handle} commented on ${b.thread}`);
    changed(b.thread);
  }
}
// The thread's page, its row on the feed (Needs you while one is held) and what everyone who gets it gets. None of this
// is an op, so the push to open pages is asked for here: without it a page would go on showing one as held.
function changed(thread: string) {
  live.mark({ thread });
  pushLive({ all: false });
  feedSoon();
}

// What everyone who gets a thread of yours gets of its comments: each as its author signed it, and your replies.
recordSources.push((_viewer, _me, threads) => {
  const out: Rec[] = [];
  for (const c of people().comments()) if (threads.has(c.thread) && c.author) out.push({ ...commentRecord(c), author: JSON.parse(c.author) } as Rec);
  for (const r of people().replies()) {
    if (!threads.has(r.thread)) continue;
    const body = { thread: r.thread, text: r.text, at: r.at, to: r.comment };
    out.push({ type: "comment", id: r.id, v: versionOf({ body }), body });
  }
  return out;
});
// Which of a thread's comments you sent on to its agent, and when: on the thread's record, so whoever wrote one sees it.
threadHeard.of = (thread) => people()
  .comments(thread)
  .filter((c) => c.passed)
  .map((c) => ({ id: c.id, at: c.passed! }));

// A thread's messages from people elsewhere, and yours back, oldest first: each person's card on its page. Theirs say
// whether you sent it on (`passed`), rejected it (`rejected`: said to you alone) or it's still held for you (`held`).
const nameOf = (uid: string) => accounts.byId(uid)?.username || "someone";
type Said = { id: string; who: string; handle: string | null; name: string | null; from: "them" | "you"; text: string; at: string; passed?: string | null; rejected?: string | null; held?: boolean; to?: string };
const whoOf = (uid: string) => ({ who: nameOf(uid), handle: people().person(uid)?.handle || null, name: accounts.byId(uid)?.display_name || null });
const theirs = (c: RemoteCommentRow): Said => ({ id: c.id, ...whoOf(c.user_id), from: "them", text: c.text, at: c.at, passed: c.passed, rejected: c.rejected || null, held: isHeld(c) });
const isHeld = (c: RemoteCommentRow) => !c.passed && !c.kept && !c.rejected;
const yoursBack = (r: CommentReplyRow): Said => ({ id: r.id, ...whoOf(r.user_id), from: "you", text: r.text, at: r.at, to: r.comment });
export function peopleSaid(thread: string, mine: boolean): Said[] {
  const said = [...people().comments(thread).map(theirs), ...people().replies(thread).map(yoursBack)].sort((a, b) => a.at.localeCompare(b.at));
  return mine ? said : said.map(({ rejected: _, ...x }) => x);
}
// On a thread's page, for whoever sees it.
detailSources.push((req, id) => {
  const mine = !!req.user && req.user.id === me()?.id;
  const said = people().comments(id).length ? peopleSaid(id, mine) : [];
  return said.length ? { people_said: said } : {};
});
// One held for you makes its thread need you, on its row and wherever that shows (the feed's Needs you, the bell's
// count), saying who wrote what: all of it, since you send it on from there.
viewSources.push((req, v) => {
  if (!req.user || req.user.id !== me()?.id) return;
  const held = new Map<string, RemoteCommentRow[]>();
  for (const c of people().held()) (held.get(c.thread) || held.set(c.thread, []).get(c.thread)).push(c);
  if (!held.size) return;
  for (const s of [...v.sessions, ...(v.talks || [])] as Record<string, any>[]) {
    const list = held.get(s.id);
    if (!list || s.archived) continue;
    const last = list.at(-1);
    s.held_people = list.map((c) => ({ id: c.id, who: nameOf(c.user_id), text: c.text, at: c.at }));
    if (s.effective === "needs") continue;
    s.effective = "needs";
    s.asking = { kind: "person", line: `@${nameOf(last.user_id)}: ${last.text.replace(/\s+/g, " ").slice(0, 200)}`, at: last.at };
  }
});

// Yours to act on: send on, reject, reply, take down.
function commentsOf(req: Viewer, res, id: string, ids: unknown): RemoteCommentRow[] | undefined {
  if (!req.user || req.user.id !== me()?.id || !yours(id)) return void fail(res, 404, "No such thread of yours");
  const want = new Set((Array.isArray(ids) ? ids : []).map(String));
  const list = people().comments(id).filter((x) => want.has(x.id));
  if (!list.length || list.length < want.size) return void fail(res, 404, want.size > 1 ? "Some of those messages aren't there any more" : "No such message");
  return list;
}
const commentOf = (req: Viewer, res, id: string, cid: string): RemoteCommentRow | undefined => commentsOf(req, res, id, [cid])?.[0];
route("GET", "/api/threads/:id/people", (req, res, { params }) => {
  if (!req.user || !threadSeen(req, params.id)) return fail(res, 404, "No such thread");
  ok(res, { said: peopleSaid(params.id, req.user.id === me()?.id) });
});
// Its agent gets it as your next message, wrapped as theirs: their words, your decision to send them on, and a line
// of yours (`note`) if you add one. Several of theirs (`ids`) go in one message, oldest first, so it reads them all
// before it acts on one: as many as a message holds, and the answer says which are left (`rest`), for the page to send
// next. It waits for a turn that's running to end, as anything you send does.
type Pass = { ids?: unknown; note?: string | null; queue?: boolean };
async function pass(req: Req, res, id: string, ids: unknown, b: Pass) {
  const list = commentsOf(req, res, id, ids);
  if (!list) return;
  // Only what's still held goes: a page that hadn't heard yet could ask for one you rejected.
  const not = list.find((c) => !isHeld(c));
  if (not) return fail(res, 409, `${list.length > 1 ? "Nothing sent: one of those was" : "Not sent:"} ${not.passed ? "sent" : "rejected"} already.`);
  if (list.some((c) => c.user_id !== list[0].user_id)) return fail(res, 400, "Send one person's messages at a time.");
  const p = postOr404(req, res, id, "own");
  if (!p) return;
  const by = req.user!.display_name || req.user!.username;
  // Your line goes with the last of them.
  const noteFor = (n: number) => (n === list.length ? str(b.note, TEXT_MAX) : "");
  const textFor = (n: number) => passedText(nameOf(list[0].user_id), list.slice(0, n).map((c) => c.text), by, noteFor(n), list.length - n);
  let n = list.length;
  while (n > 1 && textFor(n).length > MESSAGE_MAX) n--;
  await steer(req, res, p.D, "post.deliver", { post: p.local, text: textFor(n), own: noteFor(n), ...((b.queue ?? p.s.busy) ? { queue: true } : {}) }, {
    after: (out) => {
      const at = now();
      for (const c of list.slice(0, n)) people().passed(c.id, at);
      changed(id);
      if (n < list.length) Object.assign(out, { rest: list.slice(n).map((c) => c.id) });
    },
  });
}
route("POST", "/api/threads/:id/people/pass", async (req, res, { params }) => {
  const b = await readBody<Pass>(req);
  await pass(req, res, params.id, b.ids, b);
});
// A page from before several went at once.
route("POST", "/api/threads/:id/people/:cid/pass", async (req, res, { params }) => pass(req, res, params.id, [params.cid], await readBody<Pass>(req)));
// Rejected: its agent never gets them. `undo`: held again.
route("POST", "/api/threads/:id/people/reject", async (req, res, { params }) => {
  const b = await readBody<{ ids?: unknown; undo?: boolean }>(req);
  const list = commentsOf(req, res, params.id, b.ids);
  if (!list) return;
  if (isTalkId(params.id)) return fail(res, 400, "Your own thread has no agent to keep a message from.");
  if (list.some((c) => c.passed)) return fail(res, 409, list.length > 1 ? "Nothing rejected: one of those was sent already." : "Not rejected: sent already.");
  const at = b.undo ? null : now();
  for (const c of list) people().setRejected(c.id, at);
  changed(params.id);
  ok(res);
});
// What you write back to them, in their card: everyone who gets the thread reads it, its agent doesn't. Their messages
// still wait for you to send or reject them; on a thread of your own, which has no agent, they're dealt with.
async function reply(req: Req, res, params: Record<string, string>) {
  const c = commentOf(req, res, params.id, params.cid);
  if (!c) return;
  const b = await readBody<{ text?: string | null }>(req);
  const text = str(b.text, TEXT_MAX).trim();
  if (!text) return fail(res, 400, "Write your reply.");
  // It answers their latest message.
  const to = people().comments(params.id).filter((x) => x.user_id === c.user_id).at(-1) || c;
  const at = now();
  const r = { id: `r-${crypto.randomBytes(9).toString("base64url")}`, thread: params.id, user_id: c.user_id, comment: to.id, text, at };
  people().putReply(r);
  if (isTalkId(params.id)) people().keep(params.id, c.user_id, at);
  changed(params.id);
  ok(res, { reply: yoursBack(r) });
}
route("POST", "/api/threads/:id/people/:cid/reply", (req, res, { params }) => reply(req, res, params));
// A page from before replies were many: its Answer is a reply.
route("POST", "/api/threads/:id/people/:cid/answer", (req, res, { params }) => reply(req, res, params));
// Taken down: it goes from everyone who got it.
route("POST", "/api/threads/:id/people/:cid/delete", (req, res, { params }) => {
  const c = commentOf(req, res, params.id, params.cid);
  if (!c) return;
  people().dropComment(c.id);
  changed(params.id);
  ok(res);
});
route("POST", "/api/threads/:id/people/replies/:rid/delete", (req, res, { params }) => {
  if (!req.user || req.user.id !== me()?.id || !yours(params.id)) return fail(res, 404, "No such thread of yours");
  if (!people().replies(params.id).some((r) => r.id === params.rid)) return fail(res, 404, "No such reply");
  people().dropReply(params.rid);
  changed(params.id);
  ok(res);
});

// Yours on a thread of theirs: to their agentbook, which only takes it when you see the thread and aren't only a Viewer
// there. Where their copy says you are, it's refused here, as it's yours to hear.
route("POST", "/api/people/:username/things/:id/comments", async (req, res, { params }) => {
  const m = me();
  if (!req.user || req.user.id !== m?.id) return fail(res, 403, "Only the page's person comments on threads elsewhere.");
  const u = accounts.byUsername(params.username);
  const r = u ? people().record(u.id, params.id) : null;
  if (!u || !r || r.type !== "thread" || r.item) return fail(res, 404, "They haven't sent that thread, or not any more.");
  if (viewsOnly(JSON.parse(r.body))) return fail(res, 403, mayNot("view", "comment"));
  const b = await readBody<{ text?: string }>(req);
  const text = str(b.text, TEXT_MAX).trim();
  if (!text) return fail(res, 400, "Write the comment.");
  const off = connection.whyNot();
  if (off) return fail(res, 409, off);
  const id = `c-${crypto.randomBytes(9).toString("base64url")}`;
  connection.send(u.id, "comment", { thread: r.rid, id, text, at: now() });
  ok(res, { id, waiting: connection.waitingFor(u.id) });
});

// What people wrote on your threads since `since`, on your bell, with what they said (`quote`).
bellSources.push((u, since) => {
  if (u.id !== me()?.id) return [];
  return people()
    .commentsSince(new Date(since).toISOString())
    .map((c) => {
      const t = threadSeen({ user: u } as Viewer, c.thread);
      const title = String(t?.record?.title || "a thread");
      // A held one is on Needs you as its thread (viewSources above), with its card to act on; only one on a thread
      // that's archived, which isn't there, is on Needs you itself.
      const held = isHeld(c);
      return { kind: "comment", id: c.id, title, emoji: null, by: nameOf(c.user_id), at: c.at, text: `@${nameOf(c.user_id)} wrote on "${title}": ${c.text.slice(0, 200)}`, quote: c.text.slice(0, 500), link: `#/threads/${encodeURIComponent(c.thread)}`, needs: held && !!t?.record?.archived };
    });
});

// Called once every module is loaded (server/main.ts), as ./people-things.ts's is.
export function wirePeopleComments() {
  connection.on("comment", took);
}
