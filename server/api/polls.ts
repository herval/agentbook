// Polls (plugin/shared/polls.ts): made by an agent (ab_poll, askFor's "polls/put") or a person (the Poll button),
// voted on by threads (ab_vote, "polls/vote") and people, told to each thread that may vote, and closed.
//
// Each is a post on the feed that holds a poll (feed-posts.ts), so this has only what a poll adds. Who's woken to vote:
// - a person's poll: every thread of theirs that's asked, ended ones too;
// - an agent's poll in its thread: that thread's other agents, as ab_ping does;
// - an agent's poll in a group: none. Threads mid-turn hear at their next step, and the rest with their next message,
//   unless the person presses Wake on its card.
// Other people's threads, and those of a machine that takes only what its person signed, or that's off, hear with
// their next message too (pollNewsFor). Making one counts an agent a hop (PING_MAX_HOPS), as a ping does, since how it
// closed wakes the thread that asked.
//
// The page a poll was made on (`home`) does the telling and the closing: your other hubs have the poll and take votes,
// which come back here with the record (server/records.ts).

import crypto from "node:crypto";
import { PING_MAX_HOPS } from "../../plugin/shared/guests.ts";
import { capsOf, threadCapsOf } from "../../plugin/shared/runtimes.ts";
import { ballot, optionsFrom, orderFor, outcome, owes, PASS, pickOf, POLL_HOURS, POLL_MAX_MS, pollHeader, standing, tally, voteOf, voterKey, voterOf, WHY_MAX } from "../../plugin/shared/polls.ts";
import type { Poll, PollEnd, PollTold, PollVoter } from "../../plugin/shared/polls.ts";
import { POSTS_AN_HOUR, TITLE_MAX } from "../../plugin/shared/feed-posts.ts";
import type { FeedPost, PostBy, PostSaidBy } from "../../plugin/shared/feed-posts.ts";
import { sessionDetail } from "../../plugin/shared/store.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import type { PollWake } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Viewer } from "../core/http.ts";
import type { Answer, Asker, PostRef } from "../core/types.ts";
import { accounts, commit, relay, state, store } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { live, pushLive } from "../core/services.ts";
import { isOwner, ownerOf, postRef, threadNameOf } from "../core/refs.ts";
import { onGlobal } from "../core/reach.ts";
import { linkedHere, needsKeys, signingOf } from "../core/commands.ts";
import { ownMachine } from "../core/machines.ts";
import { postLink, postOr404, postSeenBy } from "./feed-posts.ts";
import { groupUids, seesGroup, uidInGroup } from "./groups.ts";
import { groupList } from "./agent-threads.ts";
import { together } from "./guests.ts";
import { talkOf } from "./talks.ts";
import { detailSources } from "./views.ts";
import { titleOf } from "./cli.ts";

const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);
const nameOf = (uid: string | null | undefined): string => {
  const u = uid ? accounts.byId(uid) : null;
  return u?.display_name || u?.username || "someone";
};
// A voter, or whoever asked, by name: a thread's ("rook 2"), or a person's.
const whoIs = (by: PostSaidBy | PollVoter): string => (by.user ? nameOf(by.user) : threadNameOf(postRef(by.post || ""), "a thread"));
const pollOf = (id: unknown): (FeedPost & { poll: Poll }) | null => {
  const p = state.feed_posts?.[str(id, 80).trim()];
  return p?.poll ? (p as FeedPost & { poll: Poll }) : null;
};
const isHome = (poll: Poll): boolean => !poll.home || poll.home === ownMachine();

/* ---------- who may vote ---------- */

// A thread that can be asked: here, not archived, one its agent can answer from.
const canVote = (p: PostRef | null): p is PostRef => !!p && !p.s.archived && threadCapsOf(p.s).replies && capsOf(p.agent?.kind).tools !== "none";
const threadVoter = (p: PostRef): PollVoter => ({ post: p.id, agent: relay.idOf(p.D, p.s.agent), told: null, how: null, reminded: null });
// Whether `o`'s poll may wake this thread: their own, on a machine that's on and takes a message they didn't sign.
const wakeable = (p: PostRef, uid: string): boolean => ownerOf(p.D)?.id === uid && relay.online(p.D) && !signingOf(p.D) && !linkedHere(p.D) && !needsKeys(p.D);
const working = (p: PostRef): boolean => p.s.state !== "done" && sessionDetail(p.D.store.state, p.local)?.effective === "working";

// Who a new poll asks: in a group, or in a thread's conversation (its thread and guests). `by`: the thread that asks,
// which has no vote; null for a person, who does.
function votersIn({ group, thread }: { group?: string | null; thread?: string | null }, o: User, by: string | null): { threads: PostRef[]; users: string[] } {
  const ids = group ? Object.entries(state.group_posts || {}).filter(([, m]) => m.group === group).map(([id]) => id) : together(thread).filter((id) => !isTalkId(id));
  const threads = [...new Set(ids)]
    .filter((id) => id !== by)
    .map((id) => postRef(id))
    .filter(canVote)
    // An agent's poll doesn't bring back what ended.
    .filter((p) => !by || p.s.state !== "done");
  return { threads, users: group ? groupUids(state.groups[group]) : [o.id] };
}

/* ---------- making one ---------- */

const POLL_ID = () => `pl${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
const pingHops = (host: string) => state.thread_pings?.[host]?.hops || 0;
// When one closes: '30m', '2h', '1d' or an ISO time, up to a week from now; null when it says none.
function closesAt(v: unknown, now = Date.now()): string | null | Error {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).trim();
  const m = /^(\d{1,4})\s*([mhd])$/i.exec(s);
  const at = m ? now + Number(m[1]) * { m: 60e3, h: 3600e3, d: 864e5 }[m[2].toLowerCase()] : Date.parse(s);
  if (!Number.isFinite(at) || at <= now) return new Error("closes is a while ('30m', '2h', '1d') or a time to come.");
  if (at > now + POLL_MAX_MS) return new Error("A poll closes within 7 days.");
  return new Date(at).toISOString();
}
interface NewPoll {
  question?: unknown;
  options?: unknown;
  closes?: unknown;
  group?: string | null;
  thread?: string | null;
}
function makePoll(o: User, by: PostBy, b: NewPoll): { p: FeedPost & { poll: Poll } } | { error: string; status: number } {
  const title = str(b.question, TITLE_MAX + 1).replace(/\s+/g, " ").trim();
  if (!title) return { error: "A poll needs a question.", status: 400 };
  if (title.length > TITLE_MAX) return { error: `A question is up to ${TITLE_MAX} characters.`, status: 400 };
  const { options, error } = optionsFrom(b.options);
  if (error) return { error, status: 400 };
  const closes = closesAt(b.closes);
  if (closes instanceof Error) return { error: closes.message, status: 400 };
  const { threads, users } = votersIn(b, o, by.post || null);
  const fid = POLL_ID();
  const poll: Poll = {
    options,
    voters: [...threads.map(threadVoter), ...users.map((user) => ({ user }))],
    votes: [],
    thread: b.group ? null : b.thread || null,
    closes: closes || (by.post ? new Date(Date.now() + POLL_HOURS * 3600e3).toISOString() : null),
    closed: null,
    heard: null,
    home: ownMachine(),
  };
  commit({ t: "fpost.put", fid, owner: o.id, by, key: null, fields: { title, group: b.group || null, poll } });
  changed(pollOf(fid));
  return { p: pollOf(fid) };
}
// The pages that show a poll, told that it changed: its thread's (a post's own page and the feed hear by pushLive).
function changed(p: (FeedPost & { poll: Poll }) | null) {
  if (p?.poll.thread) live.mark({ thread: p.poll.thread });
  pushLive();
}

/* ---------- telling threads ---------- */

// Where it's asked, as a voter reads it.
const whereOf = (p: FeedPost & { poll: Poll }): string => {
  if (p.group) return `the group "${state.groups?.[p.group]?.name || "a group"}"`;
  const t = p.poll.thread && !isTalkId(p.poll.thread) ? postRef(p.poll.thread) : null;
  return t ? `the thread "${titleOf(t.s)}"` : "your conversation";
};
// Who asks, as a voter's header says: an agent or someone else by name, null for the voter's own person.
const fromFor = (p: FeedPost, t: PostRef): string | null => (p.by.user ? (ownerOf(t.D)?.id === p.by.user ? null : `@${accounts.byId(p.by.user)?.username || "someone"}`) : whoIs(p.by));
const wakeOf = (p: FeedPost, t: PostRef, what: PollWake["what"]): PollWake => ({ id: p.id, what, from: what === "result" ? null : fromFor(p, t), title: p.title });

// Being told now ("<poll> <thread>"), so its machine asking what's new as it's told doesn't hear it twice.
const sending = new Set<string>();
async function deliver(p: FeedPost & { poll: Poll }, t: PostRef, what: PollWake["what"], text: string, how: PollTold = "woke"): Promise<void> {
  const key = `${p.id} ${t.id}`;
  if (sending.has(key)) return;
  sending.add(key);
  try {
    const r = (await relay.command(t.D, "post.deliver", { post: t.local, text, poll: wakeOf(p, t, what) }, { by: ownerOf(t.D)?.username || null, wait: 30e3 })) as Answer;
    if (r?.error) log(`poll ${p.id}: ${t.D.name} didn't take its ${what}: ${r.error}`);
    else if (what === "result") commit({ t: "fpost.heard", fid: p.id });
    else commit({ t: "fpost.told", fid: p.id, posts: [t.id], how, ...(what === "remind" ? { remind: true } : {}) });
  } catch (e) {
    log(`poll ${p.id}: ${e.message}`);
  } finally {
    sending.delete(key);
  }
}
// The threads not told yet, told now: those working, at their next step; with `wake`, the idle and ended ones too.
// Only `uid`'s, and only those it may reach (wakeable).
async function tell(p: FeedPost & { poll: Poll }, uid: string, wake: boolean): Promise<void> {
  const threads = p.poll.voters.filter((v) => v.post && !v.told && !voteOf(p.poll, v)).map((v) => postRef(v.post));
  await Promise.all(
    threads.map(async (t) => {
      if (!canVote(t) || !wakeable(t, uid)) return;
      const busy = working(t);
      if (!busy && !wake) return;
      await deliver(p, t, "ask", ballot(p, p.poll, t.id, { where: whereOf(p), busy }), busy ? "step" : "woke");
    }),
  );
  changed(pollOf(p.id));
}
// What a thread hears of polls with whatever it gets anyway: the ones it may vote in and wasn't told of, and how one it
// asked closed, when that couldn't reach it. Null when there's nothing. Marks them told.
export function pollNewsFor(post: string): string | null {
  const t = postRef(post);
  if (!t) return null;
  const out: string[] = [];
  for (const p of Object.values(state.feed_posts || {}) as (FeedPost & { poll: Poll })[]) {
    if (!p.poll || sending.has(`${p.id} ${post}`)) continue;
    if (p.poll.closed) {
      if (p.by.post !== post || p.poll.heard || !isHome(p.poll)) continue;
      out.push(`${pollHeader(wakeOf(p, t, "result"))}\n${resultText(p)}`);
      commit({ t: "fpost.heard", fid: p.id });
    } else if (owes(p.poll, { post }) && !voterOf(p.poll, { post }).told) {
      out.push(`${pollHeader(wakeOf(p, t, "ask"))}\n${ballot(p, p.poll, post, { where: whereOf(p), busy: true })}`);
      commit({ t: "fpost.told", fid: p.id, posts: [post], how: "news" });
    }
  }
  return out.length ? out.join("\n\n") : null;
}

// A machine's op (main.ts's onChange): a thread told to vote whose turn ended with no vote is reminded, once. A moment
// later, since one that hears a message only between turns starts on the ask as its turn ends.
const REMIND_MS = Number(process.env.AGENTBOOK_POLL_REMIND_MS || 5000);
export function pollsHear(D: Device, op: { t?: string; turn?: string; failed?: unknown; post?: string } | null | undefined): void {
  if (op?.t !== "session.status" || op.turn !== "end" || op.failed || !op.post) return;
  const post = relay.idOf(D, String(op.post));
  const due = () => (Object.values(state.feed_posts || {}) as (FeedPost & { poll: Poll })[]).filter((p) => {
    if (!p.poll || !isHome(p.poll) || !owes(p.poll, { post })) return false;
    const v = voterOf(p.poll, { post });
    return !!v.told && v.how !== "news" && !v.reminded;
  });
  if (!due().length) return;
  setTimeout(() => {
    const t = postRef(post);
    if (!canVote(t) || t.s.state === "done" || working(t)) return;
    for (const p of due()) if (wakeable(t, ownerOf(D)?.id)) deliver(p, t, "remind", ballot(p, p.poll, post, { where: whereOf(p), remind: true })).catch(() => {});
  }, REMIND_MS).unref?.();
}

/* ---------- voting and closing ---------- */

const resultText = (p: FeedPost & { poll: Poll }): string => `"${p.title}"\n${outcome(p.poll)}${p.poll.closed?.why === "time" ? " (its time ran out)" : ""}.\n${standing(p.poll, whoIs)}`;
function close(p: FeedPost & { poll: Poll }, why: PollEnd, by: PostSaidBy | null = null, { told = false } = {}): void {
  if (p.poll.closed) return;
  commit({ t: "fpost.close", fid: p.id, why, by });
  if (told) commit({ t: "fpost.heard", fid: p.id });
  ended(p.id);
}
// What happens once it's closed, on its own page: its group has a line, and the thread that asked hears how it went.
const closedHere = new Set<string>();
function ended(id: string): void {
  const p = pollOf(id);
  if (!p?.poll.closed || !isHome(p.poll) || closedHere.has(id)) return;
  closedHere.add(id);
  if (p.group) commit({ t: "group.news", gid: p.group, kind: "post", text: `The poll "${p.title}" closed: ${outcome(p.poll)}`, post: p.by.post || null });
  changed(p);
  const t = p.by.post && !p.poll.heard ? postRef(p.by.post) : null;
  if (t && !t.s.archived && wakeable(t, ownerOf(t.D)?.id)) deliver(p, t, "result", resultText(p)).catch(() => {});
}
// Closed once everyone who can still vote has: a thread archived since, or gone from here, isn't waited for.
function settle(p: (FeedPost & { poll: Poll }) | null): void {
  if (!p || !isHome(p.poll)) return;
  if (p.poll.closed) return ended(p.id);
  if (!p.poll.votes.length) return;
  const waits = p.poll.voters.some((v) => !voteOf(p.poll, v) && (v.user ? !!accounts.byId(v.user) && !accounts.byId(v.user).deleted : canVote(postRef(v.post))));
  if (!waits) close(p, "all");
}
// A vote, from any page of its person's, and a copy of a poll from another of them: it may have been the last.
store.onChange((op: { t: string; fid?: string; kind?: string; id?: string }) => {
  const id = op.t === "fpost.vote" ? op.fid : op.t === "record.put" && op.kind === "feed_posts" ? op.id : null;
  if (id && state.feed_posts?.[id]?.poll) setTimeout(() => (settle(pollOf(id)), changed(pollOf(id))), 0).unref?.();
});
// Every half minute: those past their time, or past the most a poll may last.
export function sweepPolls(now = Date.now()): void {
  for (const p of Object.values(state.feed_posts || {}) as (FeedPost & { poll: Poll })[]) {
    if (!p.poll || p.poll.closed || !isHome(p.poll)) continue;
    const until = p.poll.closes ? Date.parse(p.poll.closes) : Date.parse(p.created) + POLL_MAX_MS;
    if (until <= now) close(p, "time");
    else settle(p);
  }
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startPolls(): void {
  if (timer) return;
  // Here, not as this file loads: views.ts loads it.
  detailSources.push((req, id) => ({ polls: pollsOfThread(req, id) }));
  // What closed before this start was said then.
  for (const p of Object.values(state.feed_posts || {})) if (p.poll?.closed) closedHere.add(p.id);
  timer = setInterval(() => {
    try {
      sweepPolls();
    } catch (e) {
      log(`polls: ${e.message}`);
    }
  }, 30e3);
  timer.unref?.();
}

/* ---------- ab_poll and ab_vote ---------- */

// The polls a thread may name: one it asked, or may vote in.
const pollFor = (me: Asker, id: unknown): (FeedPost & { poll: Poll }) | null => {
  const p = pollOf(id);
  return p && (p.by.post === me.post || !!voterOf(p.poll, { post: me.post })) ? p : null;
};
// ab_poll: a poll made (`question`, `options`), read (`poll`) or closed (`poll`, `close`).
export async function pollPut(o: User, me: Asker, b: Record<string, unknown>): Promise<Answer> {
  if (!me.post) return { error: "ab_poll works from a thread.", status: 400 };
  const person = nameOf(o.id);
  if (b.poll != null && b.poll !== "") {
    const p = pollFor(me, b.poll);
    if (!p) return { error: `You have no poll "${str(b.poll, 80)}".`, status: 404 };
    const asked = p.by.post === me.post;
    if (b.close) {
      if (!asked) return { error: `${whoIs(p.by)} asked that poll: only they or ${person} can close it.`, status: 403 };
      close(p, "asked", { agent: me.agent, post: me.post }, { told: true });
      return { text: `Closed. ${resultText(pollOf(p.id))}\nVotes are advice, not ${person}'s OK: what needs their OK still goes through ab_ask.`, poll: p.id };
    }
    // The votes are its asker's to read, and a voter's once it has voted.
    if (!asked && !p.poll.closed && owes(p.poll, { post: me.post })) return { text: ballot(p, p.poll, me.post, { where: whereOf(p), busy: true }), poll: p.id };
    if (asked && p.poll.closed) commit({ t: "fpost.heard", fid: p.id });
    return { text: p.poll.closed ? resultText(p) : `"${p.title}" is open: ${p.poll.votes.length} of ${p.poll.voters.length} voted.\n${standing(p.poll, whoIs)}`, poll: p.id };
  }
  const self = postRef(me.post);
  if (!self) return { error: "That thread isn't here any more.", status: 404 };
  // To a group of its person's, by its id or its name; else its own thread's conversation.
  let gid: string | null = null;
  if (b.to != null && b.to !== "") {
    const to = str(b.to, 120).trim();
    const theirs = Object.values(state.groups || {}).filter((g) => !g.archived && seesGroup(o, g));
    const hit = theirs.filter((g) => g.id === to).length ? theirs.filter((g) => g.id === to) : theirs.filter((g) => g.name.toLowerCase() === to.toLowerCase());
    if (hit.length !== 1) return { error: hit.length ? `More than one group is called "${to}": name it by its id (${hit.map((g) => g.id).join(", ")}).` : `You can't ask a group "${to}".${groupList(o)}`, status: 404 };
    gid = hit[0].id;
  }
  const host = together(me.post)[0] || me.post;
  const at = { group: gid, thread: gid ? null : host };
  const { threads } = votersIn(at, o, me.post);
  if (!threads.length) return { error: `${gid ? "No other thread is working or idle in that group" : "No other agent is in this thread"}, so there's nobody to vote but ${person}: ask them with ab_ask${gid ? "" : ", or give `to` a group"}.`, status: 409 };
  const mine = (Object.values(state.feed_posts || {}) as (FeedPost & { poll: Poll })[]).filter((p) => p.poll && p.by.post === me.post);
  const same = mine.find((p) => !p.poll.closed && p.group === gid && p.title.toLowerCase() === str(b.question, TITLE_MAX).replace(/\s+/g, " ").trim().toLowerCase());
  if (same) return { text: `That poll is open already (${same.id}): ${same.poll.votes.length} of ${same.poll.voters.length} voted.`, poll: same.id };
  if (mine.filter((p) => Date.now() - Date.parse(p.created) < 3600e3).length >= POSTS_AN_HOUR) return { error: `That's ${POSTS_AN_HOUR} polls in the last hour, as many as a thread may ask.`, status: 429 };
  const hops = pingHops(host);
  const counts = !onGlobal(postRef(me.post));
  if (counts && hops >= PING_MAX_HOPS) return { error: `Reached the limit (${PING_MAX_HOPS}/${PING_MAX_HOPS}) of pings and polls since ${person}'s last message. Wait for them to write.`, status: 429 };
  const r = makePoll(o, { agent: me.agent, post: me.post }, { question: b.question, options: b.options, closes: b.closes, ...at });
  if ("error" in r) return r;
  if (counts) commit({ t: "thread.ping_hops", host, hops: hops + 1 });
  const now = threads.filter((t) => wakeable(t, o.id) && (!gid || working(t)));
  const later = threads.filter((t) => !now.includes(t));
  // Told while this is answered: a machine may take a while to say it took one.
  tell(r.p, o.id, !gid).catch((e) => log(`poll ${r.p.id}: ${e.message}`));
  const names = (list: PostRef[]) => list.map((t) => threadNameOf(t)).join(", ");
  return {
    text: [
      `Asked (${r.p.id}): ${postLink(r.p.id)}`,
      ...(now.length ? [`Told now: ${names(now)}.`] : []),
      ...(later.length ? [`${gid ? "Idle, so told with their next message, or when" : "Told with their next message, as"} ${gid ? `${person} wakes them` : "nothing can wake them from here"}: ${names(later)}.`] : []),
      `${person} votes too. It closes when all have voted, or at ${r.p.poll.closes.slice(0, 16).replace("T", " ")} UTC. End your turn if there's nothing else to do: the result starts your next one. Votes are advice, not ${person}'s OK.`,
    ].join("\n"),
    poll: r.p.id,
  };
}
// ab_vote: this thread's vote, or a change of it.
export function pollVote(o: User, me: Asker, b: Record<string, unknown>): Answer {
  if (!me.post) return { error: "ab_vote works from a thread.", status: 400 };
  const p = pollFor(me, b.poll);
  if (!p) return { error: `This thread isn't asked to vote in a poll "${str(b.poll, 80)}".`, status: 404 };
  if (!voterOf(p.poll, { post: me.post })) return { error: "You asked this one, so your thread has no vote.", status: 403 };
  if (p.poll.closed) return { error: `That poll closed: ${outcome(p.poll)}.`, status: 409 };
  const pick = pickOf(p.poll, b.pick);
  if (!pick) return { error: `pick is one of ${orderFor(p.poll, `${p.id} ${me.post}`).map((x) => `"${x.id}" (${x.label})`).join(", ")}, or "${PASS}".`, status: 400 };
  const why = str(b.why, 2000).replace(/\s+/g, " ").trim();
  if (!why && pick !== PASS) return { error: "Say why in one line (why): it shows beside your vote.", status: 400 };
  const busy = voterOf(p.poll, { post: me.post }).how !== "woke";
  commit({ t: "fpost.vote", fid: p.id, by: { agent: me.agent, post: me.post }, pick, why: why.length > WHY_MAX ? `${why.slice(0, WHY_MAX - 1)}…` : why || null });
  const now = pollOf(p.id);
  changed(now);
  const label = now.poll.options.find((x) => x.id === pick)?.label;
  return { text: `${label ? `Voted: ${label}.` : "Passed."} Where it stands:\n${standing(now.poll, whoIs)}\n${busy ? "Go on with what you were doing." : "End your turn: nobody needs a reply to this."}`, poll: p.id };
}

/* ---------- the page's side ---------- */

// Who a person's poll would ask, and what it costs: how many threads, how many of them it wakes, and how many hear only
// with their next message.
function placeFor(req: Viewer, b: { group?: unknown; thread?: unknown }): { group: string | null; thread: string | null } | null {
  const gid = b.group ? str(b.group, 120) : null;
  if (gid) return state.groups?.[gid] && !state.groups[gid].archived && uidInGroup(state.groups[gid], req.user.id) ? { group: gid, thread: null } : null;
  const id = str(b.thread, 300);
  const host = together(id)[0] || id;
  const talk = talkOf(host);
  const t = talk ? null : postRef(host);
  return talk?.owner === req.user.id || (t && isOwner(req, t.D)) ? { group: null, thread: t?.id || host } : null;
}
route("GET", "/api/polls/voters", (req, res, { query }) => {
  const at = placeFor(req, { group: query.get("group"), thread: query.get("thread") });
  if (!at) return fail(res, 404, "No such group or thread");
  const { threads, users } = votersIn(at, req.user, null);
  const reach = threads.filter((t) => wakeable(t, req.user.id));
  ok(res, { threads: threads.length, people: users.length, wakes: reach.filter((t) => !working(t)).length, later: threads.length - reach.length });
});
route("POST", "/api/polls", async (req, res) => {
  const b = await readBody<{ question?: string; options?: string[]; closes?: string; group?: string; thread?: string }>(req);
  const at = placeFor(req, b);
  if (!at) return fail(res, 404, "No such group or thread");
  if (!votersIn(at, req.user, null).threads.length) return fail(res, 409, "No thread here can vote.");
  const r = makePoll(req.user, { user: req.user.id }, { question: b.question, options: b.options, closes: b.closes, ...at });
  if ("error" in r) return fail(res, r.status, r.error);
  tell(r.p, req.user.id, true).catch((e) => log(`poll ${r.p.id}: ${e.message}`));
  ok(res, { post: postSeenBy(req, r.p.id) });
});
const pollOr404 = (req: Viewer, res, id: string) => {
  const p = postOr404(req, res, id);
  if (!p) return null;
  if (!p.poll) return void fail(res, 404, "No such poll");
  return p as FeedPost & { poll: Poll };
};
route("POST", "/api/polls/:id/vote", async (req, res, { params }) => {
  const p = pollOr404(req, res, params.id);
  if (!p) return;
  const b = await readBody<{ pick?: string }>(req);
  const by = { user: req.user.id };
  if (p.poll.closed) return fail(res, 409, "This poll closed.");
  if (!voterOf(p.poll, by)) return fail(res, 403, "You aren't asked to vote in this poll.");
  const pick = pickOf(p.poll, b.pick);
  if (!pick || pick === PASS) return fail(res, 400, "No such option.");
  if (voteOf(p.poll, by)?.pick !== pick) commit({ t: "fpost.vote", fid: p.id, by, pick });
  changed(pollOf(p.id));
  ok(res, { post: postSeenBy(req, p.id) });
});
// Closed by its person: whoever made it, or whose agent did.
route("POST", "/api/polls/:id/close", (req, res, { params }) => {
  const p = pollOr404(req, res, params.id);
  if (!p) return;
  if (p.owner !== req.user.id) return fail(res, 403, `Only ${nameOf(p.owner)} can close this poll.`);
  close(p, "asked", { user: req.user.id });
  ok(res, { post: postSeenBy(req, p.id) });
});
// The viewer's own threads that weren't told, woken to vote.
route("POST", "/api/polls/:id/wake", (req, res, { params }) => {
  const p = pollOr404(req, res, params.id);
  if (!p) return;
  if (p.poll.closed) return fail(res, 409, "This poll closed.");
  tell(p, req.user.id, true).catch((e) => log(`poll ${p.id}: ${e.message}`));
  ok(res);
});

// A poll as a person's page draws it: each option with who picked it (you first), who passed, how many are yet to
// vote, your own vote, and what you can do.
export function pollRow(p: FeedPost, uid: string) {
  const poll = p.poll;
  if (!poll) return null;
  const t = tally(poll);
  const you = { user: uid };
  const face = (v: PollVoter | PostSaidBy, why: string | null) => {
    const r = v.post ? postRef(v.post) : null;
    return { key: voterKey(v), you: v.user === uid, name: v.user === uid ? "You" : whoIs(v), user: v.user ? accounts.byId(v.user)?.username || null : null, thread: v.post || null, agent: r ? relay.idOf(r.D, r.s.agent) : v.agent || null, why };
  };
  const votes = [...poll.votes].sort((a, b) => Number(b.by.user === uid) - Number(a.by.user === uid) || a.at.localeCompare(b.at));
  const idle = poll.closed ? [] : poll.voters.filter((v) => v.post && !v.told && !voteOf(poll, v) && canVote(postRef(v.post)) && wakeable(postRef(v.post), uid));
  return {
    options: poll.options.map((o) => ({ id: o.id, label: o.label, votes: votes.filter((v) => v.pick === o.id).map((v) => face(v.by, v.why)), top: !!poll.closed && t.top.some((x) => x.id === o.id) })),
    voters: poll.voters.length,
    voted: poll.votes.length,
    cast: t.cast,
    passed: t.passed,
    you: voteOf(poll, you)?.pick || null,
    may: !!voterOf(poll, you),
    idle: idle.length,
    can_close: p.owner === uid && !poll.closed,
    closes: poll.closes,
    closed: poll.closed ? { at: poll.closed.at, why: poll.closed.why, tie: t.top.length > 1 } : null,
    thread: poll.thread,
  };
}
// The polls asked in a thread that this request's person sees, oldest first: its page puts each where it was asked.
function pollsOfThread(req: Viewer, post: string) {
  if (!req.user) return [];
  return Object.values(state.feed_posts || {})
    .filter((p) => p.poll?.thread === post)
    .sort((a, b) => a.created.localeCompare(b.created))
    .map((p) => postSeenBy(req, p.id))
    .filter(Boolean);
}
