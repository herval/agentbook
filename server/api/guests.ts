// A thread's guests: agents brought into it by @-ing them in its box.

import { namesThread } from "../../plugin/shared/ids.ts";
import crypto from "node:crypto";
import { workspacesOf } from "../feed.ts";
import { AGENT_MENTION, expandMentions, mentionNote, THREAD_MENTION } from "../../plugin/shared/mentions.ts";
import { guestsOf, NEWS_LINES, newsQuote, newsText, PING_HEAD, PING_MAX_HOPS, pingFromLine, READ_FILES, pingHeader, saidWith } from "../../plugin/shared/guests.ts";
import { elsewhere, tookOver } from "../../plugin/shared/fallbacks.ts";
import { talkTitle } from "../../plugin/shared/talks.ts";
import { goalAsk } from "../../plugin/shared/goals.ts";
import { postForGroup } from "../../plugin/shared/groups.ts";
import { conversationOf, effectiveOf, fileOf } from "../../plugin/shared/store.ts";
import { capsOf, RUNTIMES } from "../../plugin/shared/runtimes.ts";
import type { User } from "../accounts.ts";
import type { FileView, Message, Thread, ThreadPayload } from "../../plugin/shared/api.ts";
import type { Device } from "../relay.ts";
import type { Agent, Iso, Message as StoredMessage, PingRef, Preset, Question, ThreadGuest } from "../../plugin/shared/types.ts";
import { accounts, commit, relay, state } from "../core/state.ts";
import { fail, modelName, ok, readBody, route, str } from "../core/http.ts";
import { modelsOf, pickRun, runningOn, runWords, startedOn, switchFor, type RunsOn } from "../core/models.ts";
import { bookOf, placeRequest, presetHomeIn, presetNameFrom, samePresetName } from "../../plugin/shared/presets.ts";
import type { Req, Res, Viewer } from "../core/http.ts";
import type { AgentRef, Answer, Asker, PostRef, ReadAnswer, StepsAnswer } from "../core/types.ts";
import { agentRef, guestPost, isOwner, markHere, namedAgentRef, ownerOf, pingName, postRef, takesFolders, threadNameOf, tookOver as standIns, viewerName } from "../core/refs.ts";
import { fileForOthers } from "../policy.ts";
import { postOr404, seesPost, sharedOf, threadPeople } from "../core/follows.ts";
import { canStart, linkedHere, needsKeys, signedOnly, signingOf, steer } from "../core/commands.ts";
import { live } from "../core/services.ts";
import { personOf } from "../core/acting.ts";
import { agentStarted, startedBy } from "../../plugin/shared/subthreads.ts";
import { isLead, leadsThread, onAdmin, runsThread, startedThread } from "../core/reach.ts";
import { namedThread } from "./agent-threads.ts";
import { threadsLinked } from "../core/links.ts";
import { viewForReq } from "./views.ts";
import { postLink, titleOf } from "./cli.ts";
import { uploadsOf } from "./threads.ts";
import { backFor } from "./archive.ts";
import { workspacesNamed } from "./workspaces.ts";
import { agentByMachine, agentsByMachine, agentsNamed, peopleNamed, presetsNamed, threadsNamed } from "./mentions.ts";
import { pagesSeenBy } from "./pages.ts";
import { noteRefs, notesNamed } from "./notes.ts";
import { groupState, whoOf } from "./groups.ts";
import { foundThreadRead, keptOutFrom, threadFileFor } from "./thread-search.ts";
import { openQuestions } from "./answers.ts";
import { askToPing, yesTo, type ThreadAsk } from "./thread-yes.ts";
import { aboutThread, asksFirst, leadMay, planned } from "./lead-asks.ts";
import { namesIn, namesNear } from "../names.ts";
import { sentTexts, sentTo, talkOf, talkReadText } from "./talks.ts";
import { launchId, modeFor } from "./launch.ts";
import { underPost } from "./feed-posts.ts";
import type { UnderPost } from "./feed-posts.ts";

// A guest is a thread of its own. What it says shows in the thread it's a guest in, and each thread there hears what
// the others said with the next message it gets. The server keeps who's a guest where (guests.ts), by the page's ids.

// The kinds of agent a thread can bring in, as their runtimes say (shared/runtimes.ts, `guests`): the local runtimes
// that work in a folder, and OpenClaw's, which have none and go by the conversation.
export const guestKind = (a: { kind?: string }) => capsOf(a.kind).guests;
// Those runtimes by name, for saying which can.
const GUEST_NAMES = (() => {
  const names = [...new Set(Object.values(RUNTIMES).filter((r) => r.caps.guests && !r.place).map((r) => r.name))].sort();
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join("");
})();
export const NOT_A_GUEST = (a: Agent) => `${a.name} can't join a thread yet: for now, only ${GUEST_NAMES} agents can.`;
// Where an agent brought into thread `p` works. One with no folders (OpenClaw's): nowhere, the conversation is what it
// has. On the thread's machine: the thread's folder, beside its agent. On another machine: that machine's checkout of
// the thread's workspace, as it stands there; with none (or a thread that has no folder itself), a folder of the
// thread's own there. -> { how: "none" | "same" | "checkout" | "own", args: what its start takes, root }
function guestPlace(req: Viewer, p: PostRef, known) {
  if (!takesFolders(known.D, known.local)) return { how: "none", args: {} };
  // The thread's own folder, when its agent works in one (an OpenClaw thread's is its agent's workspace, elsewhere).
  const root = takesFolders(p.D, p.s.agent) && !p.s.cloud ? p.s.cwd || p.s.root || null : null;
  if (root && known.D === p.D) return { how: "same", args: { root }, root };
  if (root) {
    const ws = workspacesOf(viewForReq(req));
    const there = ws.under({ root: p.s.root || root, machine: p.D.name }).map((id) => ws.list.find((w) => w.id === id)?.checkouts.find((c) => c.machine === known.D.name)?.root).find(Boolean);
    if (there) return { how: "checkout", args: { root: there }, root: there };
  }
  return { how: "own", args: { for_talk: `guests-${crypto.createHash("sha256").update(p.id).digest("hex").slice(0, 16)}` } };
}
// Where a guest from one of your presets works (the page's presetHome, thread/guest-rows.ts): the folder its workspace
// has on the agent's machine (`root`, on the branch the preset keeps: `worktree`, `branch`), or a clone of its repo
// (`clone`), as /api/launch starts one from the feed's composer, not the thread's folder. That folder being the thread's
// own, as it stands: the same as bringing the agent in. Null when it names none: it works where the thread has it
// (guestPlace). `p`: null for a thread of the person's own (talks.ts), which has no folder itself.
export function presetPlace(p: PostRef | null, known: AgentRef, b: { root?: string; clone?: string; worktree?: boolean; branch?: string }) {
  if (!takesFolders(known.D, known.local)) return null;
  const root = b.root ? str(b.root, 2000) : "";
  const clone = b.clone ? str(b.clone, 1000) : "";
  if (clone && !root) return { how: "preset", args: { clone }, root: null, clone };
  if (!root) return null;
  const tree = !!b.worktree;
  const branch = b.branch ? str(b.branch, 200) : "";
  const theirs = p && takesFolders(p.D, p.s.agent) && !p.s.cloud ? p.s.cwd || p.s.root || null : null;
  if (!tree && known.D === p?.D && root === theirs) return { how: "same", args: { root }, root };
  return { how: "preset", args: { root, ...(tree ? { worktree: true } : {}), ...(branch ? { branch } : {}) }, root, tree, branch };
}
// That place in words, for the agent told of it.
export const presetPlaceWords = (place: { root?: string | null; clone?: string; tree?: boolean; branch?: string }) =>
  place.clone ? `in a clone of ${place.clone}` : `in ${place.root}${place.tree ? `, in a worktree of its own${place.branch ? ` on ${place.branch}` : ""}` : ""}`;
export { guestPost };
// Thread `post` as a guest: the record of the thread it's a guest in, when it hasn't left; else null.
export const guestRecord = (post: string) => (post && Object.values(state.thread_guests || {}).find((g) => !g.removed && guestPost(g) === post)) || null;
// Who's in thread `post`'s conversation: the thread itself first, then its guests that haven't left, by the page's ids.
// For a guest, the thread it's a guest in.
export function together(post: string) {
  const g = guestRecord(post);
  const host = g ? g.host : post;
  return [host, ...guestsOf(state, host).filter((x) => !x.removed).map(guestPost).filter((x) => x && x !== host)];
}
// A thread that was running when it was brought in (no launch of its own) is in the conversation from then on: what
// it said before isn't part of it. Of its messages `ms`, those since it joined (again, if it had left): the ones after
// the last it had then, or, if that one is gone, by the time.
export function sinceJoined<T extends { id: string; at: Iso }>(g: ThreadGuest, ms: T[]): T[] {
  // One that took the thread over started with its person's last message there, which is in the conversation already.
  if (g?.over && g.after !== "none") return ms.slice(1);
  if (!g || g.launch || !g.post || g.after === "none") return ms;
  const i = g.after ? ms.findIndex((m) => m.id === g.after) : -1;
  return i >= 0 ? ms.slice(i + 1) : ms.filter((m) => String(m.at) >= (g.back || g.at));
}
// The start a guest is there by, on its machine; null once it's a thread, or while its machine hasn't taken it.
const startOf = (g: ThreadGuest) => {
  const r = !guestPost(g) && g.launch ? relay.resolve(g.launch) : null;
  return (r && r.D.store.state.launches[r.local]) || null;
};
// Whether a guest is only a start that couldn't start: nobody to write to.
export const guestFailed = (g: ThreadGuest) => !!startOf(g)?.error;
// A guest whose machine answered its start with an error: it isn't one, unless its machine has that start, which its tab
// can start again (its folder trusted, Full access accepted, Retry), as this thread's guest. Nor is it a card on the
// feed, whose Retry would start it as nobody's guest: whoever brought it in heard why, and has what they wrote.
export function guestRefused(gid: string) {
  const g = state.thread_guests?.[gid];
  if (!g || startOf(g)) return;
  const r = relay.resolve(gid);
  if (r) relay.archiveStart(r.D, r.local);
  commit({ t: "thread.guest", gid, remove: true });
}
// A start put away (Archive, Take it back), by the page's id: the guest it would have been goes with it.
export function guestPutAway(gid: string, by: string | null) {
  const g = state.thread_guests?.[gid];
  if (g && !g.removed && !guestPost(g)) commit({ t: "thread.guest", gid, remove: true, by: { user: by } });
}
// The guests of `host` that joined that way, or took it over, by their thread's id: only some of what they say is said there.
function joinedIn(host) {
  const out = {};
  for (const g of guestsOf(state, host)) if (g.over || (!g.launch && g.post)) out[guestPost(g) || g.id] = g;
  return out;
}
// The files message `m` of machine `D` hands over (an agent's ab_file, what the person attached), each with the page's
// id, which ab_thread_read({ file }) takes: a guest on another machine has no other way to them. `m` has the
// machine's ids (its store) or the page's (a thread's page).
export function filesIn(D: Device, m: { file_id?: string | null; files?: unknown }) {
  const ids = [m.file_id, ...(Array.isArray(m.files) ? m.files : []).map((x) => (typeof x === "string" ? x : x?.id))].filter(Boolean);
  return ids
    .map((id) => {
      const r = relay.resolve(id);
      return fileOf(D.store.state, r && r.D === D ? r.local : id);
    })
    .filter(Boolean)
    .map((f) => ({ id: relay.idOf(D, f.id), name: f.name }));
}
// What thread `post` hasn't heard of the others in its conversation: what each of them said, what the person said to
// them, and who joined, since it last heard, as one message to hand it with what it gets anyway. null when there's
// nothing; marks it told (thread.seen).
export function threadNewsFor(post: string) {
  const all = together(post);
  if (all.length < 2) return null;
  const mine = guestRecord(post);
  const since = state.thread_seen?.[post] || (mine ? mine.back || mine.at : "");
  // A thread a person started themselves is theirs, with no agent of its own.
  const talk = talkOf(all[0]);
  const hostRef = !talk && postRef(all[0]);
  const o = talk ? accounts.byId(talk.owner) : hostRef && ownerOf(hostRef.D);
  const person = o?.display_name || o?.username || "The person";
  const lines = [];
  const joined = joinedIn(all[0]);
  // There, what they said to the others, or to nobody. What they said to this one, it got as it is.
  if (talk)
    for (const m of talk.messages) {
      if (!(m.at > since) || (mine && m.sent.includes(mine.id))) continue;
      const to = m.sent.map((gid) => whoOf(sentTo(gid))).filter(Boolean);
      lines.push({ at: m.at, text: `${person}${to.length ? ` to ${to.join(", ")}` : " said"}: ${newsQuote(m.text)}` });
    }
  for (const id of all) {
    const p = id !== post && postRef(id);
    if (!p) continue;
    const who = threadNameOf(p);
    const guest = id !== all[0] && !talk;
    const got = talk ? sentTexts(talk, null) : null;
    for (const m of sinceJoined(joined[id], conversationOf(p.D.store.state, p.local))) {
      // A slash command, and what it printed, are that thread's own business. So is being asked to vote (polls.ts), and what
      // its goal hears (goals.ts).
      if (!(m.at > since) || m.queued || m.command || m.poll || m.goal || (m.from === "agent" && /^agentbook /.test(m.text))) continue;
      const files = filesIn(p.D, m);
      if (!m.text && !files.length) continue;
      // What it got from a person's own thread is said above.
      if (got && m.from === "human" && m.text && got.has(m.text.trim())) continue;
      const raw = m.ping ? String(m.text || "").replace(PING_HEAD, "") : m.text;
      const quoted = saidWith(raw ? newsQuote(raw) : "", files);
      lines.push({
        at: m.at,
        text: m.ping
          ? `${pingName(m.ping)} pinged ${who}: ${quoted}`
          : m.from === "human"
            ? `${person} to ${who}: ${quoted}`
            : raw
              ? `${who}${guest ? ", a guest," : ""} said: ${quoted}`
              : `${who}${guest ? ", a guest," : ""} ${quoted}`,
        files: files.length,
      });
    }
  }
  for (const g of guestsOf(state, all[0])) {
    const gp = guestPost(g);
    const at = g.back || g.at;
    if (!g.removed && gp && gp !== post && at > since) lines.push({ at, text: `${whoOf(gp) || "An agent"} joined${talk ? "" : ", as a guest"}` });
  }
  if (!lines.length) return null;
  lines.sort((a, b) => a.at.localeCompare(b.at));
  commit({ t: "thread.seen", post, upto: lines.at(-1).at });
  const news = newsText(lines);
  return lines.slice(-NEWS_LINES).some((l) => l.files) ? `${news}\n  ${READ_FILES}` : news;
}
// What a guest is told when it joins, after what you wrote: the thread it's in (as a thread is described to its group,
// postForGroup), where it works, and how its words reach the thread.
// `pinged`: the agent in the thread that brought it in with ab_ping; `named`, whether the person named it there; `twin`,
// that it's another of that one, which works in the same folder: what the person wrote is the first one's to do.
function guestBrief(p: PostRef, known, user, place, pinged: PostRef | null = null, named = true, twin = false) {
  const person = user?.display_name || user?.username || "The person";
  const brought = pinged ? `${threadNameOf(pinged)} brought you into ${person}'s thread "${titleOf(p.s)}" on agentbook (${threadNameOf(p)}), ${postLink(p.id)}${named ? `, where ${person} named you,` : ""} with a message for you` : null;
  const name = threadNameOf(p);
  const where = takesFolders(p.D, p.s.agent) && !p.s.cloud ? p.s.cwd || p.s.root : null;
  const its = where ? `${threadNameOf(p)} works in ${where}${p.s.branch ? `, on branch ${p.s.branch}` : ""}${place.how === "same" ? "" : `, on ${p.D.name}`}` : null;
  const works =
    place.how === "same"
      ? `${its}, and so do you: read anything, change files only when ${person} asks you to, and don't commit, stash or reset there without asking ${person} first: it's ${threadNameOf(p)}'s work in progress, and ${person}'s yes is what makes it yours to change.`
      : place.how === "checkout"
        ? `${its}. You work on ${known.D.name}, in ${place.root}: that machine's checkout of the same workspace, as it stands there. It can be on another branch, and has nothing ${threadNameOf(p)} hasn't pushed. Read anything, change files only when ${person} asks you to, and don't commit, stash or reset there without asking ${person} first: it's ${threadNameOf(p)}'s work in progress, and ${person}'s yes is what makes it yours to change.`
        : place.how === "preset"
          ? `${its ? `${its}. ` : ""}You work on ${known.D.name}, ${presetPlaceWords(place)}: the workspace of the preset ${person} brought you in with, not ${threadNameOf(p)}'s folder.`
          : place.how === "own"
          ? `${its ? `${its}. ` : ""}You work in a folder of this thread's own on ${known.D.name}, with nothing of ${person}'s in it: what's said in the thread is what you have to go on.`
          : `${its ? `${its}. ` : ""}You have no folder there, and can't read its files: what's said in the thread is what you have to go on.`;
  // Agents with agentbook's tools read the rest themselves; the others may have them (its plugin for OpenClaw, Hermes's).
  const rest = capsOf(known.a.kind).tools === "sure" ? "ab_thread_read has the rest of the thread, and the files handed over in it." : "If you have agentbook's tools, ab_thread_read has the rest of the thread, and the files handed over in it.";
  return [
    `[${brought || `${person} brought you into their thread "${titleOf(p.s)}" on agentbook (${name}), ${postLink(p.id)}`}. You're a guest there: what you say shows in that thread. ${person}'s messages that @ you come to you; the rest go to ${threadNameOf(p)}, and you'll hear them with your next message.`,
    postForGroup(groupState({ messagesOf: p.id }), { ...p.s, id: p.id }, { person, filesOf: (m) => filesIn(p.D, m) }),
    ...(twin && pinged ? [`You're another ${known.a.name}, on another model than ${threadNameOf(pinged)}. What ${person} wrote above was to ${threadNameOf(pinged)}, who's on it: don't do it too. Yours is only what ${threadNameOf(pinged)}'s message below asks.`] : []),
    `${works} ${rest}]`,
  ].join("\n");
}
// A thread of the person's own that can be brought into thread `host` as it is: its ref, or { error, status }. Not the
// thread itself, one that's a guest somewhere already, one with guests of its own, or one that takes no messages here.
export function joinable(req: Viewer, host, id: string) {
  const gp = postRef(id);
  if (!gp || !isOwner(req, gp.D)) return { status: 404, error: "No such thread of yours." };
  if (gp.id === host) return { status: 400, error: "A thread can't be its own guest." };
  const there = guestRecord(gp.id);
  const hostName = (h) => (talkOf(h) ? `"${talkTitle(talkOf(h))}"` : threadNameOf(postRef(h), "another thread"));
  if (there) return { status: 409, error: `${threadNameOf(gp)} is a guest in ${there.host === host ? "this thread" : hostName(there.host)} already${there.host === host ? "." : ": take it out of that one first."}` };
  if (guestsOf(state, gp.id).some((x) => !x.removed)) return { status: 409, error: `${threadNameOf(gp)} has guests of its own: bring this thread into it instead, or take them out first.` };
  if (!guestKind(gp.agent || {}) || gp.s.cloud) return { status: 400, error: `${threadNameOf(gp)} can't join a thread: only threads of ${GUEST_NAMES} agents can.` };
  return { gp };
}
// Its record as a guest of `host` from now on (the guest it was, if it was in it before), with the last message it has,
// so that what it said before stays out of the conversation. -> the record's id.
export function joinAs(req: Viewer, host, gp) {
  const was = guestsOf(state, host).find((x) => guestPost(x) === gp.id);
  const gid = was?.id || `j-${crypto.randomBytes(8).toString("hex")}`;
  const after = conversationOf(gp.D.store.state, gp.local).at(-1)?.id || "none";
  commit({ t: "thread.guest", gid, host, agent: relay.idOf(gp.D, gp.s.agent), post: gp.id, after, by: { user: viewerName(req) } });
  return gid;
}
// What a thread that's running is told when it's brought into thread `p`, after what you wrote: the thread it's in now,
// and that it goes on as it was, where it was.
function joinBrief(p: PostRef, gp, user) {
  const person = user?.display_name || user?.username || "The person";
  const where = takesFolders(p.D, p.s.agent) && !p.s.cloud ? p.s.cwd || p.s.root : null;
  const rest = capsOf(gp.agent?.kind).tools === "sure" ? "ab_thread_read has the rest of that thread, and the files handed over in it." : "If you have agentbook's tools, ab_thread_read has the rest of that thread, and the files handed over in it.";
  return [
    `[${person} brought this thread into their thread "${titleOf(p.s)}" on agentbook (${threadNameOf(p)}), ${postLink(p.id)}, as a guest: from now on, what you say shows in that thread too. ${person}'s messages there that @ you come to you; the rest go to ${threadNameOf(p)}, and you'll hear them with your next message.`,
    postForGroup(groupState({ messagesOf: p.id }), { ...p.s, id: p.id }, { person, filesOf: (m) => filesIn(p.D, m) }),
    `${where ? `${threadNameOf(p)} works in ${where}${p.s.branch ? `, on branch ${p.s.branch}` : ""}${gp.D === p.D ? "" : `, on ${p.D.name}`}. ` : ""}You go on as you were, where you were, with what you know: change nothing of ${threadNameOf(p)}'s unless ${person} asks you to. ${rest}]`,
  ].join("\n");
}
// A thread's guests as its page shows them: each one's thread, agent, label, how it's doing and what it's doing this
// moment, and whether it left.
export function guestsSeen(host) {
  return guestsOf(state, host).map((g) => {
    const id = guestPost(g);
    const p = id && postRef(id);
    // One still starting: how its start went, when its machine said it couldn't.
    const r = !p && g.launch ? relay.resolve(g.launch) : null;
    const l = r?.D.store.state.launches[r.local];
    const failed = l?.error || null;
    // One that was to take this thread over and couldn't is in the box that says what stopped it (Fallback.tsx's
    // FallbacksRefused). One that was for another that's in here shows as any guest that couldn't start does.
    const over = g.over && !(failed && l!.over && relay.idOf(r!.D, l!.over) !== host);
    const now = p && p.s.state !== "done" && relay.online(p.D) ? relay.infoOf(p.D)[`post:${p.local}`]?.live ?? null : null;
    return { id: id || g.launch, agent: g.agent, label: p?.s.label || null, title: p ? titleOf(p.s) : null, effective: p ? effectiveOf(p.D.store.state, p.local) : failed ? "failed" : "starting", ...(failed ? { error: failed } : {}), live: g.removed ? null : now, ...(over ? { over: true } : {}), at: g.at, removed: g.removed || null };
  });
}
// A change on a guest's thread is one on the thread it's a guest in, which shows what it says and does.
export function hostHears(id: string) {
  const g = Object.keys(state.thread_guests || {}).length ? guestRecord(id) : null;
  if (g) live.mark({ thread: g.host });
}
// Two lists of messages as one, in time: `b`'s go in among `a`'s, whose order stays as it is.
export function byTime<A extends { at: Iso }, B extends { at: Iso }>(a: A[], b: B[]): (A | B)[] {
  b.sort((x, y) => String(x.at).localeCompare(String(y.at)));
  const out: (A | B)[] = [];
  let j = 0;
  for (const m of a) {
    while (j < b.length && String(b[j].at) < String(m.at)) out.push(b[j++]);
    out.push(m);
  }
  return out.concat(b.slice(j));
}
// A thread's guests whose threads this request may see, each with its thread's ref.
export function guestsShown(req: Viewer, host) {
  return guestsOf(state, host)
    .map((g) => ({ g, gp: guestPost(g) && postRef(guestPost(g)) }))
    .filter(({ gp }) => gp && (seesPost(req, gp) || sharedOf(req, host) !== undefined));
}
// What a guest said while it was in the thread, and what you said to it, as the thread shows it (by the page's ids,
// each saying whose it is).
// (One that was running when it was brought in: from then on.)
export const guestSaid = (g: ThreadGuest, gp: PostRef, ms: StoredMessage[]) => relay.qualify(gp.D, sinceJoined(g, ms).filter((m) => !m.queued && !m.poll && (!g.removed || m.at < g.removed)).map((m) => ({ id: m.id, post: m.post, from: m.from, via: m.via, text: m.text, file_id: m.file_id, files: m.files, at: m.at, ...(m.ping ? { ping: m.ping } : {}), ...(m.goal ? { goal: m.goal } : {}) }))).map((m) => ({ ...m, guest: gp.id, agent: g.agent }));
// The guests to show on a thread's roster for this request: its owner sees all (they're the owner's own agents);
// anyone else the host thread is shared with sees only guests whose own thread they may see, so a private guest thread's
// title and agent don't leak — the same rule talkRecord uses.
function guestRoster(req: Viewer, host) {
  const hp = postRef(host);
  const mine = hp ? isOwner(req, hp.D) : false;
  const shown = new Set(guestsShown(req, host).map(({ gp }) => gp.id));
  return guestsSeen(host).filter((g) => mine || shown.has(g.id)).map((g) => {
    if (!mine) return g;
    // The owner's composer can address each guest directly: its queue, resume and command controls need that
    // recipient's state and runtime, rather than inheriting the host's. Keep these details on the owner's view.
    const p = postRef(g.id);
    if (!p) return g;
    const info = relay.infoOf(p.D)[`post:${p.local}`] || {};
    const { proc, cloud, state: is, busy, asleep, session_id } = p.s;
    // What it has going between its turns, as its own page has it (sessionDetail).
    const going = is !== "done" && !asleep && relay.online(p.D) && info.going?.length ? info.going : undefined;
    return { ...g, proc, cloud, state: is, busy, asleep, session_id, rt: info.rt || null, going };
  });
}
// Thread `p`'s detail (`d`, as its page gets it) with its guests: who they are and how they're doing, what each said
// in its conversation (with your messages to it) in time with its own, and what they ask you. And, for a thread that
// is a guest, the thread it's in.
export function withGuests(req: Viewer, p: PostRef, d: ThreadPayload): ThreadPayload {
  const out = { ...d };
  const was = Object.values(state.thread_guests || {}).filter((g) => guestPost(g) === p.id).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  if (was) {
    const tk = talkOf(was.host);
    const h = !tk && postRef(was.host);
    // In a person's own thread: whose it is.
    out.guest_of = tk ? { id: was.host, talk: true, by: accounts.byId(tk.owner)?.username || tk.by, label: null, agent: null, title: talkTitle(tk), removed: was.removed || null } : { id: was.host, label: h?.s.label || null, agent: h ? relay.idOf(h.D, h.s.agent) : null, title: h ? titleOf(h.s) : null, removed: was.removed || null };
  }
  const shown = guestsShown(req, p.id);
  if (!guestsOf(state, p.id).length) return out;
  // With each one's pull requests, which the thread's list shows with its own.
  out.guests = guestRoster(req, p.id).map((g) => {
    const prs = postRef(g.id)?.s.prs;
    return prs && Object.keys(prs).length ? { ...g, prs } : g;
  });
  const theirs: Message[] = [];
  const asks: Question[] = [];
  for (const { g, gp } of shown) {
    const st = gp.D.store.state;
    theirs.push(...guestSaid(g, gp, conversationOf(st, gp.local)));
    if (isOwner(req, gp.D) && !g.removed) asks.push(...relay.qualify(gp.D, st.questions.filter((q) => q.post === gp.local)).map((q) => ({ ...q, guest: gp.id, agent: g.agent })));
  }
  out.messages = byTime([...(d.messages || [])], theirs);
  const files = guestFiles(req, theirs);
  if (files.length) out.files = [...(d.files || []), ...files];
  out.questions = [...(d.questions || []), ...asks];
  return out;
}
// A thread's card in the feed, with its guests (their faces, by its agent's) and each one's last messages, in time
// with its own last ones (whose number they don't cut): the card shows a guest's in its own box.
export function guestsCard(req: Viewer, s: Thread): Thread {
  if (!guestsOf(state, s.id).length) return s;
  const theirs: Message[] = [];
  for (const { g, gp } of guestsShown(req, s.id)) theirs.push(...guestSaid({ ...g, after: "none" }, gp, sinceJoined(g, conversationOf(gp.D.store.state, gp.local)).slice(-3)));
  const last = byTime([...(s.last_messages || [])], theirs);
  const files = guestFiles(req, last);
  return { ...s, guests: guestRoster(req, s.id), last_messages: last, ...(files.length ? { last_files: [...(s.last_files || []), ...files] } : {}) };
}
// The files guests' messages among `msgs` sent (an ab_file of theirs is a message naming its file): they're their own
// threads' files, not the one they're shown in, whose page would otherwise only say each sent one.
export function guestFiles(req: Viewer, msgs: Message[]): FileView[] {
  const out: FileView[] = [];
  for (const m of msgs) {
    const r = m.guest && m.file_id ? relay.resolve(m.file_id) : null;
    const f = r && fileOf(r.D.store.state, r.local);
    if (f) out.push(relay.qualify(r.D, isOwner(req, r.D) ? f : fileForOthers(f)));
  }
  return out;
}
// What a session is told about the conversation it's in (context.ts puts it after its own lines): that it's a guest
// in a thread, or that its thread has guests. null when neither.
// Who sees a thread of someone's own besides them, as its agents are told: the people they put on it.
function talkReadersFacts(tk) {
  if (!tk) return "";
  const names = threadPeople(tk.id).map((id) => accounts.byId(id)?.username).filter(Boolean).map((n) => `@${n}`);
  const on = names.length ? `${names.join(", ")}, whom its person put on it` : "";
  return on ? ` ${on}, ${names.length === 1 ? "sees" : "see"} it, with what you do in it: keep secrets out of it.` : "";
}
// That it can message the other agents in its conversation directly, when there are any.
function pingFact(post: string, person: string): string {
  if (!together(post).some((id) => id !== post && !talkOf(id))) return "";
  return ` ab_ping({ to, text }) sends another agent in it a message directly, which wakes it if it's idle (${PING_MAX_HOPS} at most between ${person}'s messages).`;
}
export function guestFacts(post: string, o: User) {
  const person = o?.display_name || o?.username || "The person";
  const g = guestRecord(post);
  const tk = g && talkOf(g.host);
  if (tk) return `You're in ${person}'s own thread "${talkTitle(tk)}", ${postLink(g.host)}: it's theirs, not an agent's, and what you say at the end of each turn shows there as your reply. ${person}'s messages there that name you come to you, and you hear what the others there say with your next message. ab_thread_read reads it.${pingFact(post, person)}${talkReadersFacts(tk)}`;
  const h = g && postRef(g.host);
  if (h && elsewhere(h.s.fallback) && (h.s.fallback.post === postRef(post)?.local || relay.idOf(h.D, h.s.fallback.lid) === g.launch)) return `You took over ${person}'s thread "${titleOf(h.s)}" from ${whoOf(g.host)}, whose agent can't go on, ${postLink(g.host)}: its work is yours until ${person} switches back. What ${person} writes there comes to you, and what you say shows there. ab_thread_read reads that thread.${pingFact(post, person)}`;
  if (h) return `You're a guest in ${person}'s thread "${titleOf(h.s)}" (${whoOf(g.host)}), ${postLink(g.host)}: what you say shows there too. ${person}'s messages there that @ you come to you, and you hear what the others there say with your next message. ab_thread_read reads that thread.${pingFact(post, person)}`;
  const names = together(post).slice(1).map(whoOf).filter(Boolean);
  if (!names.length) return null;
  return `${person} brought ${names.join(", ")} into this thread as ${names.length === 1 ? "a guest" : "guests"}: what ${names.length === 1 ? "it says" : "they say"} shows in it, and you hear it with your next message. ab_thread_read({ thread }) reads ${names.length === 1 ? "its" : "one's"} thread.${pingFact(post, person)}`;
}
// ab_thread_read: the thread a session's conversation is in (the one it's a guest in, or its own, with its guests'
// messages among its own), or one of the threads in it (`thread`, a guest's, by its name or id): what it's for, its
// plan, results, pull requests and last messages, and its recent steps.
export async function threadReadFor(D: Device, o: User, me: Asker, b) {
  if (b.file) return threadFileFor(D, o, me, b.post, str(b.file, 300));
  const all = me.post ? together(me.post) : [];
  // By its link too, as the person pasted it, which may open at a message.
  const link = b.thread ? threadsLinked(str(b.thread, 600))[0] : null;
  const want = link?.id || (b.thread ? str(b.thread, 300) : null);
  const at = b.at ? str(b.at, 300) : link?.msg || null;
  const here = want ? all.find((x) => x === want || namesThread(want, postRef(x)?.s.label, postRef(x)?.agent?.name)) : all[0];
  // A thread outside this conversation: one ab_search found.
  if (want && (!here || all.length < 2)) return foundThreadRead(D, o, me, b.post, want, at);
  if (all.length < 2) return { error: "This thread isn't a guest in another and has no guests: ab_thread_read reads the conversation of a thread with guests, or a thread ab_search found.", status: 404 };
  const id = here;
  // A person's own thread: it, and what's been said.
  if (id && talkOf(id)) return { text: talkReadText(talkOf(id)) };
  const p = postRef(id);
  if (!p) return { error: "That thread isn't here any more.", status: 404 };
  const person = o.display_name || o.username || null;
  const r = (await relay.read(p.D, "read.steps", { post: p.local })) as ReadAnswer<StepsAnswer>;
  const steps = (r?.data?.steps || []).filter((st) => st.kind !== "say").map((st) => st.title).filter(Boolean);
  const out = [postForGroup(groupState({ messagesOf: id }), { ...p.s, id }, { person, steps, filesOf: (m) => filesIn(p.D, m) }), ...openQuestions(p, o)];
  if (p.s.cwd || p.s.root) out.push(`It works in ${p.s.cwd || p.s.root}${p.s.branch ? `, on ${p.s.branch}` : ""}: git there has what it changed.`);
  if (id === all[0]) {
    // The conversation, with what its guests said among its own: the latest 30.
    const lines = [];
    const joined = joinedIn(all[0]);
    for (const x of all) {
      const q = postRef(x);
      if (!q) continue;
      const guest = x !== all[0];
      for (const m of sinceJoined(joined[x], conversationOf(q.D.store.state, q.local))) {
        const files = filesIn(q.D, m);
        if (m.queued || m.poll || m.goal || (!m.text && !files.length)) continue;
        const raw = m.ping ? String(m.text || "").replace(PING_HEAD, "") : m.text;
        const said = m.ping ? `${pingName(m.ping)} -> ${threadNameOf(q)}` : m.from === "human" ? `${person || "the person"}${guest ? ` to ${threadNameOf(q)}` : ""}` : `${threadNameOf(q)}${guest ? " (a guest)" : ""}`;
        lines.push({ at: m.at, text: `  ${said}: ${saidWith(raw ? newsQuote(raw) : "", files)}`, files: files.length });
      }
    }
    lines.sort((a, c) => a.at.localeCompare(c.at));
    const shown = lines.slice(-30);
    out.push(`The conversation, with its guests${lines.length > 30 ? " (the latest 30)" : ""}:\n${shown.map((l) => l.text).join("\n")}`);
    if (shown.some((l) => l.files)) out.push(READ_FILES);
  }
  return { text: out.join("\n") };
}

// What someone brings an agent into a thread with.
type Bring = { text?: string; own?: string; files?: unknown[]; mode?: string; model?: string; effort?: string; bird?: string; root?: string; clone?: string; worktree?: boolean; branch?: string };
// Bring an agent into thread `:id` (`agent`, with what you wrote, `text`, and `files`): a thread of its own, started
// where the thread works, as its guest, with a note on the thread it's in. Or take one out (`remove`, its thread).
// From one of your presets: its `model`, `effort` and `mode`, its name (`bird`), which the guest's name takes
// ("gannet 3"), and the folder of its workspace (`root` with `worktree` and `branch`, or `clone`: presetPlace), where it works.
route("POST", "/api/sessions/:id/guests", async (req, res, { params }) => {
  const p = postOr404(req, res, params.id, "own");
  if (!p) return;
  const b = await readBody<Bring & UnderPost & { remove?: string; thread?: string; agent?: string }>(req);
  if (b.remove) {
    const gid = str(b.remove, 300);
    const g = guestsOf(state, p.id).find((x) => !x.removed && (guestPost(x) === gid || x.launch === gid));
    if (!g) return fail(res, 404, "That agent isn't in this thread.");
    commit({ t: "thread.guest", gid: g.id, remove: true, by: { user: viewerName(req) } });
    return ok(res);
  }
  const host = guestRecord(p.id);
  if (host) return fail(res, 409, `${threadNameOf(p)} is a guest in ${threadNameOf(postRef(host.host), "another thread")}: bring agents into that one.`);
  const named = (t: unknown) => agentsByMachine(req.user, expandMentions(str(t, 12000), null).trim());
  const text = named(b.text);
  // `own`: of its text, what they wrote themselves, when that isn't all of it (as a message's: ./threads.ts).
  const own = typeof b.own === "string" ? named(b.own) : undefined;
  const files = uploadsOf(req, b.files);
  // From the thread's box under a feed post: it's kept there too, once it went.
  const under = underPost(req, res, b, text, files);
  if (under === false) return;
  // A thread of yours that's there already (`thread`): it joins as it is, with its session, its folder and what it
  // knows, and gets what you wrote as its next message (when its turn ends, while it works).
  if (b.thread) {
    const { gp, error, status } = joinable(req, p.id, str(b.thread, 300));
    if (!gp) return fail(res, status, error);
    if (!text) return fail(res, 400, `Say what ${threadNameOf(gp)} should do.`);
    const gid = joinAs(req, p.id, gp);
    const said = own ?? text;
    const notes = notesNamed(req.user, said);
    noteRefs(notes, { post: gp.id });
    const note = [mentionNote(said, pagesSeenBy(req.user), Date.now(), workspacesNamed(req.user, said), { notes, threads: threadsNamed(req, said), agents: agentsNamed(req, said, gp.id, { ping: true }), presets: presetsNamed(req.user, said), people: peopleNamed(req.user, said) }), joinBrief(p, gp, req.user), under?.note(relay.idOf(gp.D, gp.s.agent))].filter(Boolean).join("\n\n");
    const busy = effectiveOf(gp.D.store.state, gp.local) === "working";
    await steer(req, res, gp.D, "post.deliver", { post: gp.local, text, files, note, ...(busy ? { queue: true } : {}), ...(own === undefined ? {} : { own }) }, { after: () => { under?.keep(gp.id); backFor(p); }, done: (r) => ({ ...r, guest: gp.id, ...(r.lid ? { lid: relay.idOf(gp.D, r.lid) } : {}) }) });
    // Its machine wouldn't take it (or wants it signed first, and the page asks again): it isn't in it.
    if (res.statusCode >= 400) commit({ t: "thread.guest", gid, remove: true });
    return;
  }
  const known = agentRef(str(b.agent, 200));
  if (!known || !isOwner(req, known.D)) return fail(res, 403, "Only an agent's owner can give it work.");
  return bringIn(req, res, p, known, b, { also: under?.note(known.id), own, after: (gid) => under?.keep(gid) });
});
// Agent `known` brought into thread `p` with what its person wrote (`b.text`, `b.files`) and what they picked for it.
// `also`: what else its note says. `own`: of the text, what they wrote, when that isn't all of it. `sending`, `after`: steer's,
// with the start it joins by (the page's id).
export async function bringIn(req: Req, res: Res, p: PostRef, known: AgentRef, b: Bring, { also = null, own, sending: kept = null, after = null }: { also?: string | null; own?: string; sending?: ((gid: string) => void) | null; after?: ((gid: string | null) => void) | null } = {}) {
  if (!canStart(res, known.D, known.local)) return;
  if (!guestKind(known.a)) return fail(res, 400, NOT_A_GUEST(known.a));
  const mode = modeFor(b, known.a);
  if (mode === false) return fail(res, 400, `${known.a.name} can't start in that mode.`);
  const model = modelName(b.model) || undefined;
  if (b.model && !model) return fail(res, 400, "That isn't a model name.");
  const effort = b.effort ? str(b.effort, 20).trim() : undefined;
  if (effort && !/^[a-z]+$/.test(effort)) return fail(res, 400, "That isn't an effort level.");
  const bird = presetNameFrom(b.bird) || undefined;
  const place = presetPlace(p, known, b) || guestPlace(req, p, known);
  const seen = pagesSeenBy(req.user);
  const text = agentsByMachine(req.user, expandMentions(str(b.text, 12000), null).trim());
  const files = uploadsOf(req, b.files);
  if (!text) return fail(res, 400, `Say what ${known.a.name} should do.`);
  const lid = launchId();
  const said = own ?? text;
  const notes = notesNamed(req.user, said);
  const note = [mentionNote(said, seen, Date.now(), workspacesNamed(req.user, said), { notes, threads: threadsNamed(req, said), agents: agentsNamed(req, said, p.id, { ping: true, self: { D: known.D, local: known.local } }), presets: presetsNamed(req.user, said, { not: bird }), people: peopleNamed(req.user, said) }), guestBrief(p, known, req.user, place), also].filter(Boolean).join("\n\n");
  // A guest by the launch its machine starts: a start the page signs after a 428 is that request's, with its launch id.
  let gid = null as string | null;
  const sending = (a: Record<string, unknown>) => {
    gid = relay.idOf(known.D, String(a.lid || lid));
    commit({ t: "thread.guest", gid, host: p.id, agent: known.id, launch: gid, by: { user: viewerName(req) } });
    noteRefs(notes, { launch: gid });
    kept?.(gid);
  };
  await steer(req, res, known.D, "post.start", { lid, agent: known.local, prompt: text, files, ...place.args, note, ...(mode ? { mode } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(bird ? { bird } : {}), ...(own === undefined ? {} : { own }) }, { wait: 60e3, sending, after: () => { after?.(gid); backFor(p); }, done: (r) => ({ ...r, guest: gid, lid: r.lid ? relay.idOf(known.D, r.lid) : gid }) });
  if (gid && res.statusCode >= 400) guestRefused(gid);
}
// A thread's machine had a fallback take it over (session.fallback, plugin/cli/fallbacks.ts): the thread that one works in
// shows in it as a guest's, from its start. Its machine says so of its own threads and agents, whose person allowed it.
// One that couldn't start stays in it, with why and what starts it again, while nobody has the thread. It's put away once
// someone does, its own agent goes on, or the thread is archived: it said nothing, so it's never a card of its own.
export function fallbackHears(D: Device, op: { t?: string; post?: string; turn?: string; archived?: boolean } | null | undefined): void {
  const over = (op?.t === "session.status" && op.turn === "start") || (op?.t === "session.flag" && op.archived === true);
  if (!op?.post || !(over || op.t === "session.fallback")) return;
  const f = D.store.state.sessions[op.post]?.fallback;
  const id = relay.idOf(D, op.post);
  // One that's a guest itself: in the thread that one is in.
  const host = guestRecord(id)?.host || id;
  const gid = !over && elsewhere(f) ? relay.idOf(D, f.lid) : null;
  const agent = gid && relay.idOf(D, f!.agent);
  const has = over || !f || (tookOver(f) && (!f.lid || !!f.post));
  for (const g of guestsOf(state, host).filter((x) => x.over && !x.removed && x.id !== gid && !guestPost(x))) {
    const l = startOf(g);
    // Still starting, or another thread's that's in the same one.
    if (l && (!l.error || (l.over && l.over !== op.post))) continue;
    // None: its machine never made that start, so there's nothing to start again. Same agent: it's tried again (`gid`).
    if (!l || has || g.agent === agent) putAway(g);
  }
  // One that had it and stopped (out of usage too) needs nobody: another goes on with the thread, or the thread says that
  // none can. Off Needs you, as Dismiss has it.
  const now = elsewhere(f) ? f.post || D.store.state.launches[f.lid]?.post : null;
  for (const [stood, of] of op.t === "session.fallback" ? standIns() : []) {
    const x = of === id && stood !== (now && relay.idOf(D, now)) ? postRef(stood) : null;
    if (x?.s.failed && !((x.s.dismissed || "") >= x.s.failed.at)) markHere(x, "post", { t: "session.flag", dismissed: x.s.failed.at });
  }
  const was = gid ? state.thread_guests?.[gid] : null;
  // Started again after it was put away: it's back. Not one its person took out.
  if (!gid || (was && (!was.removed || was.removed_by))) return;
  commit({ t: "thread.guest", gid, host, agent, launch: gid, over: true, by: null });
}
// A guest that couldn't start, out of its thread, and its start off the feed.
function putAway(g: ThreadGuest) {
  const r = g.launch ? relay.resolve(g.launch) : null;
  if (r?.D.store.state.launches[r.local]?.error) r.D.store.commit({ t: "launch.archive", lid: r.local });
  commit({ t: "thread.guest", gid: g.id, remove: true });
}
// The thread that has what's written to `p`: the one that took it over, once that's there.
export function hasIt(p: PostRef): PostRef {
  const f = p.s.fallback;
  const local = elsewhere(f) ? f.post || p.D.store.state.launches[f.lid]?.post : null;
  return (local && postRef(relay.idOf(p.D, local))) || p;
}
// Who hears what's written to a thread that takes no messages (a scheduled job's run), as its own box has it: the last
// subthread with its agent in it (`to`), or that agent, to start one (`start`), or one that's still starting. Null for a thread
// that takes messages itself, and where its agent can't be brought in: its machine says why it takes none.
export function standsIn(p: PostRef): { to?: PostRef; start?: AgentRef; starting?: boolean } | null {
  const closed = (x: PostRef) => !!relay.infoOf(x.D)[`post:${x.local}`]?.rt?.blocked;
  if (!closed(p) || guestRecord(p.id)) return null;
  const known = agentRef(relay.idOf(p.D, p.s.agent));
  if (!known || !guestKind(known.a)) return null;
  for (const g of guestsOf(state, p.id).filter((x) => !x.removed && x.agent === known.id).reverse()) {
    const id = guestPost(g);
    const gp = id ? postRef(id) : null;
    if (gp && !closed(gp)) return { to: gp };
    const l = !id && g.launch ? relay.resolve(g.launch) : null;
    const launch = l?.D.store.state.launches[l.local];
    // One not there yet waits for its machine, while that's off; else it's gone.
    if (launch ? !launch.error : l && !relay.online(l.D)) return { starting: true };
  }
  return { start: known };
}

/* ---------- handovers: work an agent drafts for another of its person's agents (ab_draft kind "handover") ---------- */

// The agents person `o` could hand work to, on their machines: those that can join a thread as a guest, not
// deactivated, on a machine still theirs. Their click starts one as a guest in the thread (POST .../guests).
export function handoverAgents(o: User | null | undefined): AgentRef[] {
  if (!o) return [];
  const out: AgentRef[] = [];
  for (const D of relay.devices.values()) {
    if (ownerOf(D)?.id !== o.id || accounts.deviceById(D.id)?.revoked) continue;
    for (const [local, a] of Object.entries(D.store.state.agents)) if (!a.hidden && guestKind(a)) out.push({ D, local, a, id: relay.idOf(D, local) });
  }
  return out;
}
// The agent a handover goes to, as its draft names it (`to`): its id (agent:<id>, or <machine>~<agent>), or its name
// when only one of theirs has it; not `self`, the agent handing it over. -> { agent } or { error, status }, the error
// saying which agents of theirs it could go to.
export function handoverAgentFor(o: User | null | undefined, to: unknown, self: string | null = null): { agent?: AgentRef; error?: string; status?: number } {
  const want = String(to ?? "").trim().replace(/^@/, "").replace(/^agent:/, "");
  const person = o?.display_name || o?.username || "your person";
  const theirs = handoverAgents(o);
  const named = want ? namedAgentRef(want, o?.id) : null;
  const byName = theirs.filter((a) => want && (a.a.name || "").toLowerCase() === want.toLowerCase());
  const hit = (named && o && ownerOf(named.D)?.id === o.id ? named : null) || (byName.length === 1 ? byName[0] : null);
  if (hit && hit.id === self) return { error: "That's you: a handover goes to another of their agents.", status: 400 };
  if (hit && hit.a.hidden) return { error: `${hit.a.name} is deactivated: ${person} would have to activate it first.`, status: 409 };
  if (hit && !guestKind(hit.a)) return { error: NOT_A_GUEST(hit.a), status: 400 };
  if (hit) return { agent: hit };
  const others = theirs.filter((a) => a.id !== self).map((a) => `${a.a.name} (agent:${a.id}, on ${a.D.name})`);
  const why = byName.length > 1 ? `More than one of ${person}'s agents is named ${want}: name it by its id.` : `${person} has no agent ${want || "by that name"}.`;
  return { error: `${why} ${others.length ? `Theirs: ${others.join("; ")}.` : "They have no other agent that can take it."}`, status: 404 };
}

/* ---------- peer-to-peer pings between agents sharing a thread ---------- */

// The peer pings a thread's agents sent each other since its person last wrote there, or in the thread that started it.
const pingHops = (host: string) => state.thread_pings?.[host]?.hops || 0;

export function resetPingHops(post: string): void {
  const host = together(post)[0];
  if (!host) return;
  const top = postRef(host);
  for (const id of Object.keys(state.thread_pings || {})) if (pingHops(id) > 0 && (id === host || startedThread(top, postRef(id)))) commit({ t: "thread.ping_hops", host: id, hops: 0 });
}

// What its person wrote in a thread, each with when: words of theirs, a goal's too. Not a ping, a poll, nor what a hook of
// its own or its goal woke it with, which say what others wrote; nor the prompt another thread's agent started it with.
type Said = { text: string; at: string; routine: boolean };
function wroteIn(p: PostRef): Said[] {
  const st = p.D.store.state;
  const agents = agentStarted(p.s) ? p.s.prompt : null;
  return conversationOf(st, p.local).flatMap((m) => {
    if (m.from !== "human" || m.ping || m.poll || m.hook || m.goal || (agents && m.own === "" && m.text === agents)) return [];
    // (The goal a thread started with is there without its `/goal`.)
    const goal = m.command === "goal" ? goalAsk(m.text) : null;
    const text = goal ? (goal.do === "set" ? goal.text : "") : m.command && m.command !== "goal" ? "" : String(m.text || "");
    return text.trim() ? [{ text, at: String(m.at || ""), routine: !!m.routine }] : [];
  });
}
// The prompt it started with, when its person wrote that.
const startedWith = (p: PostRef): Said[] => (p.s.prompt && !agentStarted(p.s) ? [{ text: p.s.prompt, at: p.s.started || "", routine: false }] : []);

// An agent its person named in a thread's conversation (`all`) for context, `@agent:<id>` in what they wrote there (its
// agents get a note on it, "Named"), as `to` says it: its id, with or without "@agent:", or its name when one named
// agent has it. Only one of theirs. -> it, with the last message of theirs that named it (`said`); null for none.
function namedAgentIn(all: string[], to: string, o: User): (AgentRef & { said: string }) | null {
  const want = to.replace(/^@/, "").replace(/^agent:/, "");
  const found = new Map<string, AgentRef & { said: string; at: string }>();
  for (const id of all) {
    const p = postRef(id);
    if (!p) continue;
    for (const { text, at } of wroteIn(p)) {
      if (!text.includes("@agent:")) continue;
      for (const x of text.matchAll(AGENT_MENTION)) {
        const a = namedAgentRef(x[2], o?.id);
        const key = a && relay.idOf(a.D, a.local);
        if (a && o && ownerOf(a.D)?.id === o.id && !(String(found.get(key)?.at || "") > at)) found.set(key, { ...a, said: text, at });
      }
    }
  }
  const named = [...found.values()];
  const w = namedAgentRef(want, o?.id);
  const byName = named.filter((a) => (a.a.name || "").toLowerCase() === want.toLowerCase());
  return named.find((a) => a.id === want || (w && w.D === a.D && w.local === a.local)) || (byName.length === 1 ? byName[0] : null);
}
// Any agent of person `o`'s that can join a thread, as ab_ping's `to` names it: its id (with or without "@agent:", or
// "<machine>~<id>"), or its name when only one of theirs has it. -> it; { error, status } when more than one has that
// name; null for none.
function agentToPing(o: User, to: string): AgentRef | { error: string; status: number } | null {
  const want = to.replace(/^@/, "").replace(/^agent:/, "").trim();
  if (!want || !o) return null;
  const byId = namedAgentRef(want, o.id);
  if (byId && ownerOf(byId.D)?.id === o.id) return byId;
  const byName = handoverAgents(o).filter((a) => (a.a.name || "").toLowerCase() === want.toLowerCase());
  if (byName.length > 1) return { error: `More than one of ${o.display_name || o.username || "your person"}'s agents is called ${want}: name the one you mean by its id (${byName.map((a) => `agent:${agentByMachine(o.id, a) || a.id} on ${a.D.name}`).join(", ")}).`, status: 400 };
  return byName[0] || null;
}
// What person `o` last wrote in a thread's conversation (`all`): words of theirs, not a slash command. A ping brings in
// an agent they didn't name with it. `of`: the last of those it takes, what each thread started with too.
function lastSaid(all: string[], of?: (text: string) => boolean): string | null {
  let last: Said | null = null;
  for (const id of all) {
    const p = postRef(id);
    if (!p) continue;
    for (const m of [...(of ? startedWith(p) : []), ...wroteIn(p)]) if (!(last && last.at > m.at) && (!of || of(m.text))) last = m;
  }
  return last?.text || null;
}
// One of person `o`'s presets they named in a thread's conversation (`all`) by its name ("@abastra"), as ab_ping's `to`
// says it: the agent it starts, with the last message of theirs that named it. Only one they named: a preset can have
// more to work with than its agent alone. Null for none.
export function namedPresetIn(all: string[], to: string, o: User): { p: Preset; known: AgentRef & { said: string } } | null {
  const want = to.replace(/^@/, "").trim();
  const p = o && bookOf(state.prefs?.[o.id]).list.find((x) => samePresetName(x.bird, want));
  const a = p && agentRef(p.agent);
  if (!a || ownerOf(a.D)?.id !== o.id) return null;
  const said = lastSaid(all, (text) => presetsNamed(o, text, { addressed: true }).some((x) => x.name === p.bird));
  return said ? { p, known: { ...a, said } } : null;
}
// ab_ping to an agent of its person's that isn't in the conversation: it joins as a guest, as if they'd @-ed it into
// the thread's box, in a thread of its own where the thread works. It starts with what they wrote that named it (`named`)
// or, not named there, what they last wrote there, which is theirs, and is told the ping with it, as a peer's: shown as
// theirs, the ping would put words in their mouth. A ping's rules hold: their own agent, on a machine that runs without
// their passkey, within the hops. From a preset they named (`preset`), it starts as the preset has it, in the preset's
// workspace and under its name, in Full access too if that's its mode: they saved it so, and named it here. `want`: the
// model and effort the ping picks, over the preset's; one its agent doesn't have starts nothing. `twin`: it's the sender's
// own agent, on another model.
async function pingIn(host: PostRef, sender: PostRef, known: AgentRef & { said: string }, text: string, o: User, want: RunsOn, named = true, { preset = null, twin = false }: { preset?: Preset | null; twin?: boolean } = {}) {
  const person = o.display_name || o.username || "your person";
  if (!guestKind(known.a)) return { error: NOT_A_GUEST(known.a), status: 400 };
  if (signingOf(known.D) || linkedHere(known.D) || needsKeys(known.D)) return { error: `${known.a.name} is on ${known.D.name}, which runs only what ${person} signs with their passkey, so a ping can't bring it in: ${person} can, by @-ing it in the thread's box.`, status: 403 };
  const inactive = relay.startError(known.D, "post.start", { agent: known.local });
  if (inactive) return { error: inactive.error, status: inactive.status };
  const models = modelsOf(known);
  const { pick, error: unknown } = pickRun(models, `${known.a.name} on ${known.D.name}`, want, preset || {});
  if (!pick) return { error: unknown, status: 400 };
  const prevHops = pingHops(host.id);
  if (prevHops >= PING_MAX_HOPS) return { error: `Reached the peer-ping limit (${PING_MAX_HOPS}/${PING_MAX_HOPS}) since the person's last message. Wait for them to reply.`, status: 429 };
  const ping: PingRef = { id: `pg-${crypto.randomBytes(8).toString("hex")}`, from_post: sender.id, from_label: sender.s.label || sender.agent?.name || "peer", from_agent: sender.agent?.name || "agent", hop: prevHops + 1, max_hops: PING_MAX_HOPS };
  const who = preset ? `${preset.bird} (${known.a.name})` : known.a.name;
  const ws = preset?.ws && state.workspaces[preset.ws];
  const home = ws ? presetHomeIn(preset, workspacesOf(viewForReq({ user: o })).list.filter((w) => w.id === ws.id).map((w) => ({ ...ws, checkouts: w.checkouts })), known.D.name) : null;
  const place = (home && presetPlace(host, known, placeRequest(home))) || guestPlace({ user: o }, host, known);
  const mode = preset ? modeFor(preset, known.a) : undefined;
  const set = { ...(preset ? { bird: preset.bird } : {}), ...(pick.model ? { model: pick.model } : {}), ...(pick.effort ? { effort: pick.effort } : {}), ...(mode ? { mode } : {}) };
  const lid = launchId();
  const gid = relay.idOf(known.D, lid);
  commit({ t: "thread.ping_hops", host: host.id, hops: ping.hop });
  commit({ t: "thread.guest", gid, host: host.id, agent: known.id, launch: gid, by: { agent: sender.agent?.name || "agent", post: sender.id } });
  const note = `${guestBrief(host, known, o, place, sender, named, twin)}\n\n${pingHeader(ping, host.id, PING_MAX_HOPS)}\n\n${text}`;
  const r = (await relay.command(known.D, "post.start", { lid, agent: known.local, prompt: known.said.slice(0, 12000), own: "", files: [], ...place.args, ...set, note: note.slice(0, 16000) }, { by: o.username || null, wait: 60e3 })) as Answer;
  if (r?.error && r.status) {
    guestRefused(gid);
    commit({ t: "thread.ping_hops", host: host.id, hops: prevHops });
    return { error: `${who} couldn't join: ${r.error}`, status: r.status };
  }
  live.mark({ thread: host.id });
  const when = r?.queued ? `; ${known.D.name} is off, so it starts once it's back` : "";
  const why = named ? `, and ${person} named it here` : "";
  const starts = named ? `what ${person} wrote that named it` : `what ${person} last wrote here`;
  // What it runs on, so its person is told the truth of it: its default too, and another than was asked for.
  const on = startedOn(models, pick, r || {});
  const runs = `It ${r?.queued || r?.making || r?.cloning ? "will run" : "runs"} on ${runWords(models, on)}${on.model && !pick.model ? ", its default" : ""}${pick.model && on.model !== pick.model ? `, not the ${runWords(models, { model: pick.model })} asked for: tell ${person}` : ""}.`;
  const joined = twin ? `Your ping brought another ${known.a.name} into this thread, beside you${why}` : `${who} wasn't in this thread${why}, so your ping brought it in`;
  return { text: `${joined} as a guest, in a thread of its own: it starts with ${starts}, and your message (hop ${ping.hop}/${PING_MAX_HOPS})${when}. ${runs} What it says shows in this thread; ab_ping reaches it by its thread's name from now on.`, hop: ping.hop, max_hops: PING_MAX_HOPS, guest: gid, model: on.model || null, effort: on.effort || null };
}

// `to` as it names a thread: its name ("petrel 2") or its id, with or without "@thread:".
function threadFits(to: string): (p: { id: string; label?: string | null; agent?: string | null }) => boolean {
  const want = to.replace(/^@/, "").replace(/^thread:/, "").trim();
  const id = postRef(want)?.id || null;
  return (p) => p.id === want || p.id === id || namesThread(want, p.label, p.agent);
}
// A thread of its person's they named in a thread's conversation (`all`, its thread first) that isn't in it, as `to`
// says it. Named with @thread:<id>, or by its name in their words, as the page links that name: to the thread by that
// name around this one (../names.ts), one whose workspace is kept out of agents' search aside. -> it, with the last
// message of theirs that named it (`said`); null for none.
function namedThreadIn(all: string[], to: string, o: User, me: string): (PostRef & { said: string }) | null {
  const fits = threadFits(to);
  const mine = viewForReq({ user: personOf(o) }).sessions.filter((s) => {
    const r = relay.resolve(s.id);
    return !!r && ownerOf(r.D)?.id === o.id;
  });
  const from = mine.find((s) => s.id === all[0]);
  const names = from ? namesNear(mine, from) : new Map();
  let kept: Set<string> | null = null;
  let best: { p: PostRef; said: string; at: string } | null = null;
  const take = (p: PostRef | null, said: string, at: string) => {
    if (p && !all.includes(p.id) && ownerOf(p.D)?.id === o.id && fits({ id: p.id, label: p.s.label, agent: p.agent?.name }) && !(best && best.at > at)) best = { p, said, at };
  };
  for (const id of all) {
    const p = postRef(id);
    if (!p) continue;
    for (const { text, at } of [...startedWith(p), ...wroteIn(p).filter((m) => !m.routine)]) {
      if (text.includes("@thread:")) for (const x of text.matchAll(THREAD_MENTION)) take(postRef(x[2]), text, at);
      for (const ref of Object.values(namesIn(names, [text]))) {
        // The names list has the thread's agent by its id: its whole name ("Claude kite") needs the agent's own.
        const q = postRef(ref.id);
        if (!q || !fits({ id: q.id, label: q.s.label, agent: q.agent?.name })) continue;
        kept ||= keptOutFrom(me);
        if (!kept.has(ref.id)) take(q, text, at);
      }
    }
  }
  return best ? { ...best.p, said: best.said } : null;
}
// A thread outside a conversation (`all`) whose ping reached it there (crossPing), as `to` says it: the latest one.
function pingedFrom(all: string[], to: string): PostRef | null {
  const fits = threadFits(to);
  let best: { p: PostRef; at: string } | null = null;
  for (const id of all) {
    const p = postRef(id);
    if (!p) continue;
    for (const m of conversationOf(p.D.store.state, p.local)) {
      const from = m.ping?.from_post;
      if (!from || all.includes(from) || (best && best.at > m.at)) continue;
      const q = postRef(from);
      if (q && fits({ id: q.id, label: q.s.label, agent: q.agent?.name })) best = { p: q, at: m.at };
    }
  }
  return best?.p || null;
}
// ab_ping to a thread of its person's outside this conversation: one they named in it (`said`, what they wrote), one
// they let it message when it asked (`allowed`), or one whose ping it answers (neither). It goes into that thread's own
// conversation, as a peer's, saying where it's from and what they wrote, which the thread can check there; the thread
// doesn't join this one. The hop count is both conversations', so the two can't keep each other going.
// Into one on Admin, or one that leads, only this conversation's count: that one hears from many threads, each held to its
// own.
// A thread and the subthreads it started reach each other the same way, unnamed: its machine says in the line the message
// goes in under that it's from the one that started it (gate.ts), so it's more of that work and not a stranger's words.
async function crossPing(host: string, sender: PostRef, target: PostRef, said: string | null, text: string, o: User, allowed = false) {
  const person = o.display_name || o.username || "your person";
  const no = crossRefusal(host, target, o);
  if (no) return no;
  const { there, admin, was } = crossHops(host, target);
  const prevHops = Math.max(was.host, was.there);
  const mine = startedThread(sender, target);
  const ping: PingRef = { id: `pg-${crypto.randomBytes(8).toString("hex")}`, from_post: sender.id, from_label: sender.s.label || sender.agent?.name || "peer", from_agent: sender.agent?.name || "agent", hop: prevHops + 1, max_hops: PING_MAX_HOPS, ...(mine ? { starter: sender.local } : {}) };
  const h = postRef(host);
  const why = said ? `where ${person} named your thread: ${newsQuote(said)}` : allowed ? `which ${person} allowed to message yours` : mine ? "which started yours" : starterOf(sender)?.id === target.id ? "which you started" : "answering your ping";
  const body = `${pingFromLine({ person, title: h ? titleOf(h.s) : "another thread", host, why, name: pingName(ping) })}\n\n${text}`;
  commit({ t: "thread.ping_hops", host, hops: ping.hop });
  if (there !== host && !admin) commit({ t: "thread.ping_hops", host: there, hops: ping.hop });
  const r = (await relay.command(target.D, "post.deliver", { post: target.local, text: body, ping, queue: true }, { by: o.username || null, wait: 30e3 })) as Answer;
  if (r?.error && r.status) {
    commit({ t: "thread.ping_hops", host, hops: was.host });
    if (there !== host && !admin) commit({ t: "thread.ping_hops", host: there, hops: was.there });
    return { error: r.error, status: r.status };
  }
  live.mark({ thread: there });
  live.mark({ thread: host });
  return {
    text: `Passed it to ${threadNameOf(target, target.id)} in its own thread, "${titleOf(target.s)}"${said ? `, which ${person} named here` : allowed ? `, which ${person} let you message` : mine ? ", which this one started" : ""} — hop ${ping.hop}/${PING_MAX_HOPS}${r?.held ? " (queued for after its current turn)" : ""}. It isn't in this thread: it answers in its own, and can ping you back.`,
    hop: ping.hop,
    max_hops: PING_MAX_HOPS,
    thread: target.id,
  };
}

// Where a ping from conversation `host` to a thread outside it stands with the hops: the conversation that one is in
// (`there`), whether it's on Admin or leads, and both counts before this ping.
function crossHops(host: string, target: PostRef) {
  const there = together(target.id)[0] || target.id;
  const admin = onAdmin(target) || isLead(target);
  return { there, admin, was: { host: pingHops(host), there: admin ? 0 : pingHops(there) } };
}
// Why such a ping can't go, whatever its person says of it; null when it can.
function crossRefusal(host: string, target: PostRef, o: User): { error: string; status: number } | null {
  const person = o.display_name || o.username || "your person";
  if (ownerOf(target.D)?.id !== o.id) return { error: `${threadNameOf(target)} is someone else's thread: a ping reaches only your person's.`, status: 403 };
  if (signingOf(target.D) || linkedHere(target.D) || needsKeys(target.D)) return { error: `${threadNameOf(target)} is on ${target.D.name}, which runs only what ${person} signs with their passkey, so a ping can't reach it: ${person} can write to it themselves.`, status: 403 };
  const { was } = crossHops(host, target);
  if (Math.max(was.host, was.there) >= PING_MAX_HOPS) return { error: `Reached the peer-ping limit (${PING_MAX_HOPS}/${PING_MAX_HOPS}) since the person's last message. Wait for them to reply.`, status: 429 };
  return null;
}
// ab_ping to another thread of its person's that they neither named here nor had message this one: they're asked, on
// Needs you, whether it may (thread-yes.ts), and once they allow it, the same ping goes. Any thread of theirs, whether or
// not its agent sees it: what this answers says no more than that thread's name. One whose workspace is kept out of
// agents' search isn't there for it. Null when `to` names no thread of theirs.
async function askedPing(D: Device, host: string, sender: PostRef, me: Asker, to: string, text: string, o: User, notToSwitch: (p: PostRef) => string | null): Promise<{ ask: ThreadAsk } | { error: string; status: number } | Awaited<ReturnType<typeof crossPing>> | null> {
  const all = together(sender.id);
  const t = namedThread(D, personOf(o), me, to.replace(/^@/, "").replace(/^thread:/, "").trim(), (p) => !all.includes(p.id) && !p.s.off);
  if (!t.p || t.p.id === sender.id) return t.status === 400 ? { error: t.error!, status: 400 } : null;
  const target = t.p;
  const name = threadNameOf(target);
  const person = o.display_name || o.username || "your person";
  const switching = notToSwitch(target);
  if (switching) return { error: switching, status: 409 };
  const who = { user: o.id, post: sender.id, target: target.id };
  const said = yesTo({ ...who, act: "ping" });
  if (said === "yes") return crossPing(host, sender, target, null, text, o, true);
  if (said === "no") return { error: `${person} didn't allow a message to ${name}. Don't reach it another way, and don't ask again unless they bring it up.`, status: 403 };
  // What would stop the ping even with their yes is said now, and they aren't asked.
  const no = crossRefusal(host, target, o);
  if (no) return no;
  if (relay.infoOf(target.D)[`post:${target.local}`]?.rt?.blocked) return { error: `${name} takes no messages, so a ping can't reach it.`, status: 409 };
  return { ask: askToPing(who, name, titleOf(target.s), text) };
}

// The thread that started a thread (./admin-threads.ts), which it can message as one that messaged it.
const starterOf = (p: PostRef): PostRef | null => (agentStarted(p.s) ? postRef(relay.idOf(p.D, p.s.started_from!)) : null);
// A subthread a thread started, as `to` says it (its name or its id): the one still open first. { error } when several
// fit, null when none does.
function startedNamed(by: PostRef, to: string): { p?: PostRef; error?: string } | null {
  const fits = threadFits(to);
  const st = by.D.store.state;
  let all = Object.values(st.sessions).filter((s) => s.id !== by.local && !s.off && startedBy(st, s.id, by.local) && fits({ id: relay.idOf(by.D, s.id), label: s.label, agent: st.agents[s.agent]?.name }));
  if (all.some((s) => !s.archived)) all = all.filter((s) => !s.archived);
  if (all.length > 1) return { error: `More than one thread this one started is "${to}": name it by its id (${all.map((s) => relay.idOf(by.D, s.id)).join(", ")}).` };
  const p = all.length ? postRef(relay.idOf(by.D, all[0].id)) : null;
  return p ? { p } : null;
}
// ab_ping from a thread on Admin (plugin/shared/admin.ts) to one it runs (core/reach.ts), on its machine: as they'd write
// to it. No hop counts it, and the threads it goes to may message each other again. Its machine checks that it's on
// Admin, and says so in the line the message goes in under (gate.ts). The same from one that leads by a goal
// (plugin/shared/goals.ts), to one it leads: below Admin, one it started or brought in, one its plan says, or once its
// person lets it; and what one it didn't start runs on isn't its to switch.
async function adminPing(sender: PostRef, target: PostRef, text: string, o: User, want: RunsOn) {
  const name = threadNameOf(target);
  if (target.D !== sender.D) return { error: `${name} is on ${target.D.name}: a thread on Admin runs only those on its own machine, ${sender.D.name}.`, status: 403 };
  if (signedOnly(target.D)) return { error: `${target.D.name} runs only what ${o.display_name || o.username || "your person"} signs with their passkey, so no thread there reaches another.`, status: 403 };
  if (target.s.off) return { error: `${name} isn't followed on agentbook any more, so nothing reaches it.`, status: 409 };
  const turn = switchFor(target, name, want);
  if (turn.error) return { error: turn.error, status: 400 };
  const mine = startedThread(sender, target) || guestRecord(target.id)?.by?.post === sender.id;
  if (turn.to && asksFirst(sender) && !mine) return { error: `${name} isn't a thread this one started, so it can't switch what that runs on, and nothing was sent. Leave model and effort out to reach it as it is; ${o.display_name || o.username || "your person"} can switch it under its reply box.`, status: 409 };
  if (asksFirst(sender) && !mine && !planned(sender).some((s) => s.post === target.local)) {
    const no = leadMay(sender, "ping", target.id, { title: `Message ${name}?`, detail: aboutThread(sender, titleOf(target.s), "Allow covers later messages too. "), preview: text });
    if (no) return no;
  }
  const by = o.username || null;
  const switched = turn.to ? await switchRun(target, turn.to, by) : null;
  if (switched?.error) return { error: `Couldn't switch ${name}, so nothing was sent: ${switched.error} Leave model and effort out to reach it as it is.`, status: switched.status };
  const ping: PingRef = { id: `pg-${crypto.randomBytes(8).toString("hex")}`, from_post: sender.id, from_label: sender.s.label || "", from_agent: sender.agent?.name || "", hop: 0, ...(onAdmin(sender) ? { admin: sender.local } : { lead: sender.local }) };
  const asleep = target.s.archived || target.s.state === "done";
  const r = (await relay.command(target.D, "post.deliver", { post: target.local, text, ping, queue: true }, { by, wait: 60e3 })) as Answer;
  if (r?.error && r.status) {
    await switched?.undo?.();
    return { error: r.error, status: r.status };
  }
  resetPingHops(target.id);
  live.mark({ thread: together(target.id)[0] || target.id });
  const runs = turn.to ? ` It runs on ${runWords(modelsOf({ D: target.D, local: target.s.agent }), turn.to)} from its next turn.` : "";
  return { text: `Told ${name}, "${titleOf(target.s)}"${r?.held ? ": it hears it once the turn it's in ends" : asleep ? ": it had ended, and picks up with this" : ""}.${runs} ab_when({ threads: ["${target.id}"], until: "idle" }) wakes you when its turn ends.`, thread: target.id };
}

// Switch a guest to the model and effort a ping asks for, from its next turn, as its person does under its reply
// box: what they'd picked there goes, and comes back (`undo`) when the ping doesn't go in after all. One its machine
// can't switch (open in a terminal, say) stays as it was, and says why.
async function switchRun(p: PostRef, to: RunsOn, by: string | null): Promise<{ error?: string; status?: number; undo?: () => Promise<void> }> {
  const was = { model: p.s.model_pick || null, effort: p.s.effort_pick || null };
  const from = runningOn(p);
  const send = async (kind: "post.model" | "post.effort", value: Record<string, string | null>) => (await relay.command(p.D, kind, { post: p.local, ...value }, { by, wait: 20e3 })) as Answer;
  const undone: (() => Promise<unknown>)[] = [];
  const undo = async () => {
    for (const f of undone.splice(0)) await f();
  };
  if (to.model && to.model !== from.model) {
    const r = await send("post.model", { model: to.model });
    if (r?.error) return { error: r.error, status: r.status || 502 };
    undone.push(() => send("post.model", { model: was.model }));
  }
  // Said too when nothing says which it's on: its agent's own for the new model could be another than its asker is told.
  if (to.effort && to.effort !== (was.effort || p.s.effort)) {
    const r = await send("post.effort", { effort: to.effort });
    if (r?.error) {
      await undo();
      return { error: r.error, status: r.status || 502 };
    }
    undone.push(() => send("post.effort", { effort: was.effort }));
  }
  return { undo };
}

// ab_ping: an agent messages another in its thread's conversation, up to PING_MAX_HOPS between its person's messages,
// brings in another agent of its person's (pingIn): one they named there, or any of theirs by its id or its name, or
// passes a message to a thread it started, or another of theirs they named there, or that pinged it (crossPing). For any
// other of theirs, they're asked (askedPing), where its machine can put that question (`asks`). Not one on a machine
// that runs only what its person signed with their passkey: nothing they signed covers a ping.
export async function threadPingFor(D: Device, o: User, me: Asker, b: { to?: unknown; text?: unknown; model?: unknown; effort?: unknown; asks?: unknown }) {
  if (!me.post) return { error: "ab_ping works from a thread.", status: 400 };
  const all = together(me.post);
  const host = all[0];
  const sender = postRef(me.post);
  if (!sender) return { error: "That thread isn't here any more.", status: 404 };
  const to = str(b.to, 300).trim();
  const text = str(b.text, 12000).trim();
  if (!to) return { error: "Say which peer in this thread to ping (to).", status: 400 };
  if (!text) return { error: "Write a message to send to that peer (text).", status: 400 };
  // What one it brings in starts on, and a guest that's there already goes on with.
  const want: RunsOn = { model: str(b.model, 200).trim(), effort: str(b.effort, 40).trim() };
  // On Admin, any thread it runs, by its name or id, and with a goal any it leads. What isn't one may be an agent or a
  // preset, which it brings in as any thread does, on Admin as often as it takes; or a thread it reaches as any other does.
  const its = (p: PostRef) => runsThread(sender, p) || leadsThread(sender, p);
  if (onAdmin(sender) || isLead(sender)) {
    const t = namedThread(D, o, me, to.replace(/^@/, "").replace(/^thread:/, "").trim(), its);
    if (t.p && t.p.id !== sender.id) return adminPing(sender, t.p, text, o, want);
    if (t.status === 400) return { error: t.error, status: 400 };
    if (onAdmin(sender)) resetPingHops(sender.id);
  }
  // A guest's is an agent's to switch, started here or a thread of its person's that joined: not the thread they're all
  // in, nor one that isn't in it.
  const notToSwitch = (p: PostRef) => {
    const { from, to, error } = switchFor(p, threadNameOf(p), want);
    return error || (to ? `${threadNameOf(p)} isn't a guest in this thread, so a ping can't switch what it runs on (${runWords(modelsOf({ D: p.D, local: p.s.agent }), from)}), and nothing was sent. Leave model and effort out to reach it as it is; ${o?.display_name || o?.username || "your person"} can switch it under its reply box.` : null);
  };
  const peers = all
    .filter((id) => id !== me.post && !talkOf(id))
    .map((id) => postRef(id))
    .filter((p): p is PostRef => !!p);
  const lower = to.toLowerCase();
  const exact = peers.filter((p) => p.id === to || namesThread(to, p.s.label, p.agent?.name));
  let target: PostRef | null = exact.length === 1 ? exact[0] : null;
  if (!target && !exact.length) {
    const byAgent = peers.filter((p) => (p.agent?.name || "").toLowerCase() === lower);
    if (byAgent.length === 1) target = byAgent[0];
    else if (byAgent.length > 1) return { error: `More than one ${to} is in this thread: name its thread instead (${byAgent.map((p) => threadNameOf(p)).join(", ")}).`, status: 400 };
  }
  // One its person named here for context (`agent:<id>`), or any other agent of theirs by its id or name: its thread
  // here, or, not in it yet, the ping brings it in. Not into a thread of theirs with no agent of its own (a talk), where
  // they bring agents in themselves.
  const bringing = !target && !talkOf(host) && !!postRef(host);
  // One of their presets they named here: the thread it started in this conversation, or it starts one.
  const preset = bringing ? namedPresetIn(all, to, o) : null;
  if (preset) {
    const its = peers.filter((p) => p.D === preset.known.D && samePresetName(String(p.s.label || "").replace(/ \d+$/, ""), preset.p.bird));
    if (its.length > 1) return { error: `More than one thread from the preset ${preset.p.bird} is in this thread: name the one you mean (${its.map((p) => threadNameOf(p)).join(", ")}).`, status: 400 };
    if (!its.length) return pingIn(postRef(host), sender, preset.known, text, o, want, true, { preset: preset.p });
    target = its[0];
  }
  const found = bringing && !target ? namedAgentIn(all, to, o) : null;
  const other = bringing && !target && !found ? agentToPing(o, to) : null;
  if (other && "error" in other) return other;
  const any = other as AgentRef | null;
  const named: (AgentRef & { said: string }) | null = found || (any ? { ...any, said: lastSaid(all) || "" } : null);
  const ins = named ? peers.filter((p) => p.D === named.D && p.s.agent === named.local) : [];
  if (ins.length > 1) return { error: `More than one ${named.a.name} is in this thread: name its thread instead (${ins.map((p) => threadNameOf(p)).join(", ")}).`, status: 400 };
  if (ins.length === 1) target = ins[0];
  // One that asks first brings in whom its person named. Any other agent is a thread to start, by the plan they OK'd.
  if (!target && any && asksFirst(sender)) return { error: `${any.a.name} isn't in this thread, and ${o.display_name || o.username || "your person"} didn't name it here. Start it in a thread of its own, as a step of your plan: ab_threads({ do: "start", agent: "${any.a.name}", prompt }).`, status: 403 };
  // The agent it named is the sender's own, on its machine: a ping would start another of it there, in the same
  // place, and the two would only tell each other so. What was asked of it is the sender's to do, unless it's asked for
  // on another model than the sender runs on.
  const twin = !target && !!named && named.D === sender.D && named.local === sender.s.agent;
  if (target) {
    // One that's here already.
  } else if (twin && named) {
    const person = o?.display_name || o?.username || "your person";
    const models = modelsOf(named);
    const mine = runningOn(sender).model;
    const { pick, error } = pickRun(models, `${named.a.name} on ${named.D.name}`, want);
    if (want.model && error) return { error, status: 400 };
    if (!want.model || pick?.model === mine) return { error: `${named.a.name} on ${named.D.name} is you: the agent of this thread, on this machine${mine ? `, on ${runWords(models, { model: mine })}` : ""}. A ping starts another of you only on another model (model), so do what ${person} asked it yourself. If they meant one on another machine, ask them which.`, status: 409 };
    if (named.said) return pingIn(postRef(host), sender, named, text, o, want, !!found, { twin });
    return { error: `Nothing ${person} wrote here can start another ${named.a.name}: they can bring one in by @-ing it in the thread's box.`, status: 409 };
  } else if (named && !named.said) {
    return { error: `${named.a.name} isn't in this thread, and nothing ${o?.display_name || o?.username || "your person"} wrote here can start it: they can bring it in by @-ing it in the thread's box.`, status: 409 };
  } else if (named) return pingIn(postRef(host), sender, named, text, o, want, !!found);
  if (!target) {
    // One it started; or another thread of theirs, which they named here, or which pinged this conversation: it hears it in
    // its own.
    const mine = startedNamed(sender, to);
    if (mine?.error) return { error: mine.error, status: 400 };
    const thread = mine ? null : namedThreadIn(all, to, o, me.post);
    const by = starterOf(sender);
    const back = mine ? mine.p : thread ? null : pingedFrom(all, to) || (by && threadFits(to)({ id: by.id, label: by.s.label, agent: by.agent?.name }) ? by : null);
    const there = thread || back;
    const no = there && notToSwitch(there);
    if (no) return { error: no, status: 409 };
    if (there) return crossPing(host, sender, there, thread?.said ?? null, text, o);
    const asked = b.asks === true ? await askedPing(D, host, sender, me, to, text, o, notToSwitch) : null;
    if (asked) return asked;
    const names = peers.map((p) => threadNameOf(p)).join(", ");
    const theirs = talkOf(host) ? [] : handoverAgents(o).filter((a) => !(a.D === sender.D && a.local === sender.s.agent)).map((a) => `${a.a.name} (agent:${agentByMachine(o?.id, a) || a.id}, on ${a.D.name})`);
    const bring = theirs.length ? ` Any agent of your person's joins it as a guest when you ping it by its name or id: ${theirs.join("; ")}.` : "";
    const reach = " A thread this one started, or another of theirs (by its name or id), gets your ping in its own: one they didn't name here, once they allow it. For new work, start a subthread: ab_threads({ do: \"start\", prompt }).";
    return { error: `${peers.length ? `No peer "${to}" in this thread. Its peers: ${names}.` : `This thread has no other agents in it, and "${to}" isn't one of your person's agents or threads.`}${bring}${reach}`, status: 404 };
  }
  if (ownerOf(target.D)?.id !== o?.id) return { error: `${threadNameOf(target)} is someone else's agent: a ping reaches only your person's.`, status: 403 };
  if (signingOf(target.D) || linkedHere(target.D) || needsKeys(target.D)) {
    return { error: `${threadNameOf(target)} is on ${target.D.name}, which runs only what its person signs with their passkey, so a ping can't reach it. What you say in this thread reaches it with its next message.`, status: 403 };
  }
  if (target.D === sender.D && its(target)) return adminPing(sender, target, text, o, want);
  const no = guestRecord(target.id) ? null : notToSwitch(target);
  if (no) return { error: no, status: 409 };
  const turn = switchFor(target, threadNameOf(target), want);
  if (turn.error) return { error: turn.error, status: 400 };
  const prevHops = pingHops(host);
  if (prevHops >= PING_MAX_HOPS) return { error: `Reached the peer-ping limit (${PING_MAX_HOPS}/${PING_MAX_HOPS}) since the person's last message. Wait for them to reply.`, status: 429 };
  const nextHop = prevHops + 1;
  const ping: PingRef = {
    id: `pg-${crypto.randomBytes(8).toString("hex")}`,
    from_post: me.post,
    from_label: sender.s.label || sender.agent?.name || "peer",
    from_agent: sender.agent?.name || "agent",
    hop: nextHop,
    max_hops: PING_MAX_HOPS,
  };
  const by = ownerOf(target.D)?.username || o.username || null;
  const switched = turn.to ? await switchRun(target, turn.to, by) : null;
  if (switched?.error) return { error: `Couldn't switch ${threadNameOf(target)}, so nothing was sent: ${switched.error} Leave model and effort out to reach it as it is.`, status: switched.status };
  commit({ t: "thread.ping_hops", host, hops: nextHop });
  const r = (await relay.command(
    target.D,
    "post.deliver",
    {
      post: target.local,
      text,
      ping,
      queue: true,
    },
    { by, wait: 30e3 },
  )) as Answer;
  if (r?.error && r.status) {
    commit({ t: "thread.ping_hops", host, hops: prevHops });
    await switched?.undo?.();
    return { error: r.error, status: r.status };
  }
  live.mark({ thread: host });
  const targetName = threadNameOf(target, target.id);
  const models = modelsOf({ D: target.D, local: target.s.agent });
  const on = turn.to || turn.from;
  const runs = turn.to ? ` It ran on ${runWords(models, turn.from)}, and is switched to ${runWords(models, on)} from its next turn.` : want.model || want.effort ? ` It runs on ${runWords(models, on)} already.` : "";
  return {
    text: `Pinged ${targetName} — hop ${nextHop}/${PING_MAX_HOPS}${r?.held ? " (queued for after its current turn)" : ""}.${runs}`,
    hop: nextHop,
    max_hops: PING_MAX_HOPS,
    ...(runs ? { model: on.model || null, effort: on.effort || null } : {}),
  };
}
