// What the page shows each person: everything they may see, from every area, and telling their open pages when it
// changes (pushLive).

import path from "node:path";
import { detailFor, pageFor, viewFor } from "../policy.ts";
import { feedOf, feedParams, placeOf } from "../feed.ts";
import { briefArtifact, rowOf, sideOf, type KeptRows, type Side } from "../side.ts";
import { namesNear, namesUsed } from "../names.ts";
import { workspacesOf } from "../feed.ts";
import { bellLine } from "../news.ts";
import { notableOf, unreadStateOf } from "../unread.ts";
import { searchWords } from "../../plugin/shared/search.ts";
import { pageRole, pageTalk } from "../../plugin/shared/pages.ts";
import { roleOf, threadRoleOf } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import { goalRuns, leads } from "../../plugin/shared/goals.ts";
import { groupRole } from "../../plugin/shared/groups.ts";
import { taskRole } from "../core/may.ts";
import { isTalkId, talkTitle } from "../../plugin/shared/talks.ts";
import { taskMoved } from "../../plugin/shared/task-changes.ts";
import { routinesOfPage } from "../../plugin/shared/routines.ts";
import { openFlowRuns } from "../flow-runs.ts";
import { bookOf } from "../../plugin/shared/presets.ts";
import { WAKE_SHOWN_MS, wakes, wakesNow } from "../../plugin/shared/reducers/launches.ts";
import { goingOn, isRun, routinePosts } from "../../plugin/shared/routine-feed.ts";
import { conversationOf, liveNow, sessionDetail } from "../../plugin/shared/store.ts";
import { latestFirst } from "../../plugin/shared/times.ts";
import { CHECK_ROWS, checkKept } from "../../plugin/shared/touched.ts";
import { COMMANDS } from "../../plugin/shared/protocol.ts";
import { ACCOUNT, PREVIEW_URL } from "../config.ts";
import type { FeedQ, FPostRow, LiveLine, PageData, TheirCard, Thread, ThreadCard, ThreadSnapshot, Through } from "../../plugin/shared/api.ts";
import type { User } from "../accounts.ts";
import type { Device, QueuedCommand } from "../relay.ts";
import type { StartArgs } from "../storage/relay.ts";
import type { PageSeen } from "../policy.ts";
import { lastSaid } from "../../plugin/shared/last-said.ts";
import type { CodeRun, FileRecord, Iso, Launch, Message, Message as StoredMessage, NewsItem, Page, Question, RoutineRef, Task, VerdictKind } from "../../plugin/shared/types.ts";
import { accounts, commit, relay, state, store } from "../core/state.ts";
import type { Req, Viewer } from "../core/http.ts";
import { sayPlaces, startsHeld } from "../core/reach.ts";
import { agentRef, firstMachine, isOwner, keptOff, ownerName, ownerOf, postRef, quietThread, runOf, stepTurn, tookOver, viewerName, agentOfPost } from "../core/refs.ts";
import type { PostRef } from "../core/types.ts";
import { agentOnFeed, followsPerson, liveAccount, rolesOn, seesPost, seesWork, sharedOf, sharesOf, threadPeopleRows, throughOf, knowsAgent, agentPeopleRows, seesAgent } from "../core/follows.ts";
import { runsItself, signingOf } from "../core/commands.ts";
import { spokeAsking } from "../core/machines.ts";
import { cloud, connectors, dashboards, images, imagesOf, live, pushLive } from "../core/services.ts";
import { ghFor, linkedUrls, workspaceView } from "./prs.ts";
import { titleOf } from "./cli.ts";
import { cookieToken } from "./people.ts";
import { boxOf, boxesFor, runsOn } from "./machines.ts";
import { prefsOf } from "./prefs.ts";
import { onlineOf } from "./presence.ts";
import { accountNames, meshStatus } from "./mesh.ts";
import { messagesSeen, searchMessages } from "./queries.ts";
import { feedMessageHits } from "./search.ts";
import { namesFor, titleNamed } from "./workspaces.ts";
import { onTask, peopleOn } from "./tasks.ts";
import { named, pageMine, pageOwner, pageOwnerName, pageSeen, threadPages, pageWho } from "./pages.ts";
import { noteFor, noteKnown, noteSeen } from "./notes.ts";
import { routineState, routines, routinesOf } from "./routines.ts";
import { agentSees, agentSeesPosted, agentSeesRoutine, agentSeesTask, heldAgent } from "../core/acting.ts";
import { groupSeen, groupsOf } from "./groups.ts";
import { byTime, guestFiles, guestPost, guestsCard, hostHears, withGuests } from "./guests.ts";
import { talkConversation, talkOf, talkQuestions, talkRecord, talkSeen } from "./talks.ts";
import { shipPartsOf } from "./task-ship.ts";
import { UI_STAMP } from "./static.ts";
import { bellSources } from "../core/bell.ts";
import { postsFor } from "./feed-posts.ts";
import type { PostRow } from "./feed-posts.ts";
import { withAnswers } from "./post-answers.ts";

// A line on a person's bell (addedFor): what someone put them on or in, who asks to be their contact or said yes, a
// thread Auto-archive archived, or a thread's news. `id`: what it's about; `by`: who, by username; `seen`: from before they
// last opened the bell.
interface BellLine {
  kind: string;
  id: string;
  title: string;
  emoji: string | null;
  by: string | null;
  at: Iso;
  level?: string;
  // What they let you do there (plugin/shared/roles.ts).
  role?: Role;
  why?: string | null;
  agent?: string | null;
  label?: string | null;
  news?: NewsItem["kind"];
  text?: string;
  verdict?: VerdictKind;
  mins?: number;
  pr?: NewsItem["pr"];
  link?: string;
  seen?: boolean;
  needs?: boolean;
  space?: string;
  quote?: string;
  mine?: boolean;
}
// One machine's part of the page as a person sees it (machineSeen's): policy.ts's viewFor, all of it for its owner
// and what's shared with them for others, with the page's ids. The page's view gathers its rows from each machine's.
type MachineQ = ReturnType<typeof machineSeen>["q"];
type AgentRow = MachineQ["agents"][number] & { machine: string; offline: boolean; machine_gone?: boolean; machine_off?: boolean };
// A thread's row: with its machine's name, what waits for it, your pin, its group and whose guest it is.
type ThreadRow = MachineQ["sessions"][number] & {
  machine: string;
  offline: boolean;
  waiting?: ReturnType<typeof heldRow>[];
  group?: string | null;
  guest_of?: string;
  // The topmost thread it's under, where a subthread of that one made it (topsOf).
  under?: string;
  pinned?: boolean;
  pinned_at?: Iso | null;
  // The people put on it (yours, and one you're an Owner of): threadPeopleRows. And your role on someone else's.
  people?: ReturnType<typeof threadPeopleRows>;
  role?: Role;
  // Who else sees it through what it's in (yours only): throughOf.
  through?: Through[];
  // A run of a routine, or a thread one goes on in (`routine_in`): whether its runs post to the feed (yours only).
  runs_post?: boolean;
  routine_in?: RoutineRef;
  // A thread's row is no talk (talkRecord's rows are), so it has none of a talk's agents.
  talk?: false;
};
// A start's row: one its machine has, or one it hasn't taken yet or refused; with whose guest it is.
type LaunchRow = ((MachineQ["launches"][number] & { machine?: string }) | HeldStart) & { guest_of?: string; under?: string };
// A start its machine hasn't taken yet (`waiting`: for that machine, while it's off; `cid`: its command), or one it
// refused once it took it (`error`, and never its agent's name).
interface HeldStart {
  id: string;
  agent: string;
  root: string | null;
  prompt?: string;
  files: string[];
  at: Iso;
  post: null;
  error: string | null;
  machine: string;
  waiting?: string | null;
  cid?: string;
  named?: boolean;
  // The routine it's a run of.
  routine?: RoutineRef | null;
  // The thread whose agent asked for it (askedBy).
  started_from?: string;
}
// A page's row (policy.ts's pageFor), with a dashboard's card, which picture an artifact's card has (app-pictures.ts),
// and whether it's on their feed.
interface PageRow extends PageSeen {
  face?: unknown;
  followed?: boolean;
  shot?: string;
}
// A machine, as the page lists it: whose, whether it's on and when it was seen; for its owner, what waits for it,
// whether it signs, its sandbox and how many share it.
interface MachineRow {
  name: string;
  spoke?: boolean;
  here: boolean;
  mine: boolean;
  online: boolean;
  seen: Iso | null;
  home?: string | null;
  clone_dir?: string | null;
  cli?: string | null;
  os?: string | null;
  update?: unknown;
  waiting?: number;
  signs?: boolean;
  // No thread there can be on Admin (runsItself).
  no_admin?: true;
  cloud?: ReturnType<typeof cloudView>;
  people?: number;
}
// The page as one person sees it (viewForReq): every machine's part they may see, with the page's ids, and theirs:
// "this machine" (`machine`), the bell, their groups, threads, notes, workspaces, tasks, connectors and the rest.
export interface View {
  seq: number;
  agents: AgentRow[];
  sessions: ThreadRow[];
  questions: MachineQ["questions"];
  launches: LaunchRow[];
  folders: (MachineQ["folders"][number] & { machine: string })[];
  cloning: (MachineQ["cloning"][number] & { machine: string })[];
  live: Record<string, LiveLine | null>;
  pages: PageRow[];
  machines: MachineRow[];
  machine?: string | null;
  groups?: (ReturnType<typeof groupsOf>[number] & { posts?: number })[];
  talks?: ReturnType<typeof talkRecord>[];
  added?: BellLine[];
  ui?: string;
  dismissed?: Record<string, string>;
  notes?: ReturnType<typeof noteFor>[];
  workspaces?: ReturnType<typeof workspaceView>[];
  tasks?: ReturnType<typeof tasksFor>;
  fposts?: PostRow[];
  connectors?: ReturnType<typeof connectors.summary>;
  images?: ReturnType<typeof images.summary>;
  boxes?: ReturnType<typeof boxesFor>;
  routines?: ReturnType<typeof routinesOf>;
  flow_runs?: ReturnType<typeof openFlowRuns>;
  github?: "connector" | null;
  preview?: string;
  // For this page's own person: what wants a look in how it links their machines (server/mesh.ts status), or null.
  mesh_trouble?: string | null;
  machines_gone?: string[];
  prefs?: PageData["prefs"];
  online?: PageData["online"];
  shared?: PageData["shared"];
  asked?: PageData["asked"];
  invited?: PageData["invited"];
  presets?: PageData["presets"];
  // `sessions` in two: their own archived threads (`kept`), the same list from one view to the next while nothing in them
  // changed, so what's made of it can be kept too (side.ts, feed.ts); and the rest. Not enumerable, so it never goes out with
  // the view. Not there without any archived, or for an agent.
  readonly shelf?: { kept: ThreadRow[]; rest: ThreadRow[] };
}
// What one push makes once, however many pages ask (live.ts's ctx): who each sign-in is now, each person's view, their
// sidebar, the cards their feeds show (by person, then by the thread each is of), and the messages each search found.
export interface PushMemo {
  who?: Map<string, User | null>;
  views?: Map<string, View>;
  sides?: Map<string, Side>;
  cards?: Map<string, WeakMap<object, FeedQ["records"][string]>>;
  // The posts their feeds show, with what came of what they said under each, and the conversations read for that.
  posts?: WeakMap<object, FPostRow>;
  read?: Map<string, StoredMessage[]>;
  searches?: Map<string, ReturnType<typeof searchMessages>>;
}
// The thread whose agent asked for a start (ab_threads), as its row says it: a subthread of that one from then on.
const askedBy = (D: Device, args: StartArgs) => (typeof args.started_from === "string" ? { started_from: relay.idOf(D, args.started_from) } : {});
const isStart = <C extends { kind: string; args: Record<string, unknown> }>(c: C): c is C & { args: StartArgs } => c.kind === "post.start";

/* ---------- what the page shows ---------- */

// A machine's sandbox, for its page (cloud.view). A member's seat on a shared machine says whose machine it's on, and
// nothing of what agentbook made there, which is its owner's to see and change.
export function cloudView(D: Device) {
  const v = cloud.view(D);
  if (!v || state.machine_cloud?.[D.id]) return v;
  const b = boxOf(D);
  return { kind: v.kind, sandbox: v.sandbox, connector: null, waking: v.waking, error: v.error, ...(v.sleep ? { sleep: v.sleep } : {}), shared: { machine: b?.host.name || null, owner: accounts.byId(b?.box.owner)?.username || null } };
}
// A machine's view as one person sees it, with the page's ids: all of it for its owner, what's shared with them for others.
// Its owner's, the one every push and request of theirs asks for, is made again only when the machine's view is
// (relay.view) or what they keep off it may have changed: it's all of the view, with nothing of who asks but them.
const ownSeen = new WeakMap<Device, { view: object; key: string; seen: ReturnType<typeof viewFor>; q: ReturnType<typeof viewFor> }>();
export function machineSeen(D: Device, req: Viewer) {
  const o = ownerOf(D);
  const mine = !!req.user && !!o && o.id === req.user.id;
  const view = relay.view(D);
  const key = mine ? `${o.id} ${o.username} ${state.private_off && state.prefs?.[o.id]?.private_terminals ? state.seq : ""}` : null;
  const had = mine && ownSeen.get(D);
  if (had && had.view === view && had.key === key) return { mine, seen: had.seen, q: had.q };
  const seen = viewFor(withoutKeptOff(D, view, o), mine, o?.username || D.name, viewerName(req), (local) => sharedOf(req, relay.idOf(D, local)), (local) => knowsAgent(req, relay.idOf(D, local)));
  const q = mine ? { ...relay.qualify(D, { ...seen, sessions: [] }), sessions: (seen.sessions as object[]).map((s) => relay.qualifyRow(D, s)) } as typeof seen : relay.qualify(D, seen);
  if (mine) ownSeen.set(D, { view, key, seen, q });
  return { mine, seen, q };
}

// Private terminals: a thread of theirs that was on agentbook when they turned it on, and
// wasn't started in agentbook, is off every list while it's on, its questions too; by its link, it's still there.
function withoutKeptOff<V extends { sessions: { id: string }[]; questions?: { post: string }[] }>(D: Device, view: V, o: User | null): V {
  const off = state.private_off;
  if (!o || !off || !state.prefs?.[o.id]?.private_terminals) return view;
  const gone = (local: string) => off[relay.idOf(D, local)] === o.id;
  return { ...view, sessions: view.sessions.filter((s) => !gone(s.id)), questions: (view.questions || []).filter((q) => !gone(q.post)) };
}
// For the bell: what someone else put this person in (a task, a group, a page they keep, a thread), who asks to be
// their contact or said yes to their ask, and their threads' news, in the last week, newest first. `by`: who, by username. They stay until the person dismisses one (bell.dismiss) or
// clears them all (bell.clear); the
// ones from before they last opened the bell say `seen`, and are off its count.
//
// Some are on Needs you too (`needs`), until the person answers, opens or dismisses them: someone asks them something
// (to be their contact, into a group, task, page or note elsewhere), names them in a thread, comments on a thread of
// theirs (until they answer it or pass it on), or put them in something of theirs here. An ask stays there however
// old, while it waits for their answer. So does something of theirs a contact sees since (api/sees.ts), until they open or
// dismiss it.
const ADDED_DAYS = 7;
const NEEDS_KINDS = new Set(["contact-ask", "space", "mention", "comment", "task", "group", "page", "thread", "sees"]);
export function addedFor(req: Viewer): BellLine[] {
  const u = req?.user;
  if (!u) return [];
  const cleared = Date.parse(state.bell_cleared?.[u.id] || "") || 0;
  const since = Math.max(Date.now() - ADDED_DAYS * 864e5, cleared);
  const seenAt = Date.parse(state.bell_seen?.[u.id] || "") || 0;
  const out: BellLine[] = [];
  const add = (kind: string, id: string, title: string, emoji: string | null, m: { by?: string | null; at?: Iso; level?: string } | undefined, role?: Role) => {
    if (m?.by && m.by !== u.username && Date.parse(m.at) > since) out.push({ kind, id, title, emoji, by: m.by, at: m.at, ...(m.level ? { level: m.level } : {}), ...(role ? { role } : {}) });
  };
  for (const t of Object.values(state.tasks || {})) if (!t.removed && !t.done) add("task", t.id, t.text, null, (t.people || []).find((x) => x.user === u.id), taskRole(u.id, t) || undefined);
  for (const g of Object.values(state.groups || {})) if (!g.archived) add("group", g.id, g.name, g.emoji || "👥", (g.members || []).find((m) => m.user === u.username), groupRole(g, u.username) || undefined);
  for (const p of Object.values(state.pages || {})) if (!p.archived) add("page", p.id, p.title, p.emoji || "📄", (p.contributors || []).find((c) => c.user === u.username), pageRole(p, u.username) || undefined);
  for (const [id, x] of Object.entries(state.thread_people || {})) {
    const m = x.people.find((p) => p.user === u.id);
    if (!m) continue;
    const tk = isTalkId(id) ? talkOf(id) : null;
    const p = tk ? null : postRef(id);
    if (tk || p) add("thread", id, tk ? talkTitle(tk) : titleOf(p.s), null, m, threadRoleOf(m));
  }
  // Someone who asks to be their contact, with what they said; someone who said yes to theirs.
  for (const c of Object.values(state.contacts || {})) {
    if (c.a !== u.id && c.b !== u.id) continue;
    const who = accounts.byId(c.a === u.id ? c.b : c.a);
    if (!who || !liveAccount(who.id)) continue;
    const name = who.display_name || who.username;
    if (!c.at && c.ask === who.id && Date.parse(c.ask_at) > cleared) out.push({ kind: "contact-ask", id: who.username, title: name, emoji: null, by: who.username, at: c.ask_at, ...(c.note ? { text: c.note } : {}) });
    else if (c.at && c.by === u.id && Date.parse(c.at) > since) out.push({ kind: "contact", id: who.username, title: name, emoji: null, by: who.username, at: c.at });
  }
  // A thread of theirs Auto-archive archived: its agent (by its page id), its name and why ("#12 merged").
  for (const [id, x] of Object.entries(state.auto_archived || {})) {
    if (x.user !== u.id || x.skipped || !(Date.parse(x.at) > since)) continue;
    const p = postRef(id);
    out.push({ kind: "archived", id, title: (p && titleOf(p.s)) || x.title || "A thread", emoji: null, by: null, at: x.at, why: x.why, agent: p ? relay.idOf(p.D, p.s.agent) : null, label: p?.s.label || null });
  }
  // Their threads' news (news.ts): a long turn that ended, a pull request that merged or went bad, what an agent
  // flagged. Not of a thread that's gone or kept off their lists, and a merge Auto-archive already says isn't said twice.
  for (const x of state.news?.[u.id] || []) {
    if (!(Date.parse(x.at) > since)) continue;
    const p = postRef(x.post);
    if (!p || keptOff(u.id, p.id)) continue;
    const gone = state.auto_archived?.[p.id];
    if (x.kind === "pr" && x.pr?.kind === "merged" && gone && !gone.skipped && Date.parse(gone.at) > since) continue;
    out.push({ kind: "news", news: x.kind, id: p.id, title: titleOf(p.s), emoji: null, by: null, at: x.at, text: x.key?.startsWith("replaced|") && p.s.pipeline ? `${x.text} ${({ running: "Running", waiting: "Needs you", failed: "Failed", stopped: "Stopped", succeeded: "Completed", rejected: "Rejected", replaced: "Replaced" })[p.s.pipeline.status]}.` : bellLine(x), agent: relay.idOf(p.D, p.s.agent), label: p.s.label || null, ...(x.verdict ? { verdict: x.verdict } : {}), ...(x.mins ? { mins: x.mins } : {}), ...(x.pr ? { pr: x.pr } : {}), ...(x.link ? { link: x.link } : {}) });
  }
  // And what other parts keep (../core/bell.ts): someone elsewhere naming you.
  for (const fn of bellSources) out.push(...fn(u, since, cleared));
  for (const x of out) {
    if (!(Date.parse(x.at) > seenAt)) x.seen = true;
    if (NEEDS_KINDS.has(x.kind) && x.needs !== false) x.needs = true;
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

// A command waiting for its machine, as a thread shows it: what it is, when it was sent, and a message's text. Only
// what its person sent it: the server's own bookkeeping (`kept`) isn't theirs to see go by, nor to take back.
const heldRow = (c: QueuedCommand) => ({ cid: c.cid, kind: c.kind, at: c.at, text: typeof c.args.text === "string" ? c.args.text || null : null });
const heldOf = (D: Device) => relay.waiting(D).filter((c) => !COMMANDS[c.kind]?.kept);

// The runs of routines that don't post to the feed (routine-feed.ts), by id, each with its subthreads: off the feed of
// whoever sees them, unless one of them needs its person (theirs alone), has their words in it, or is pinned by the
// viewer. And a run still starting, unless it couldn't start.
function quietIn(v: View): Set<string> {
  const off = new Set<string>();
  if (!Object.values(state.pipelines).some((p) => p.feed === false) && !Object.values(state.routines).some((r) => !routinePosts(r)) && ![...relay.devices.values()].some((D) => Object.values(D.store.state.agents).some((a) => a.feed_off))) return off;
  const rows = new Map(v.sessions.map((s) => [s.id, s]));
  const going = goingOn(state);
  const over = tookOver();
  // Only a routine's run, one a routine goes on in, or one that took another over can be (quietThread): of thousands, few.
  // Someone else's says less of itself, so each of those is asked.
  const maybe = (s: ThreadRow) => s.mine === false || !!(s.routine || s.run || s.cron || s.pipeline) || going.has(s.id) || over.has(s.id);
  const quiet = new Set(v.sessions.filter((s) => {
    const p = maybe(s) ? postRef(s.id) : null;
    return !!p && quietThread(p.D, p.s, going, over);
  }).map((s) => s.id));
  // The run each thread is, or is under: the outermost, as one that took a run over is a run too.
  const runOf = (s: ThreadRow): string | null => {
    let run: string | null = null;
    if (!s.started_from && !s.guest_of) return quiet.has(s.id) ? s.id : null;
    const met = new Set<string>();
    for (let x: ThreadRow | undefined = s; x && !met.has(x.id); x = rows.get(x.started_from || x.guest_of || "")) {
      if (quiet.has(x.id)) run = x.id;
      met.add(x.id);
    }
    return run;
  };
  const shown = new Set<string>();
  const under = new Map<string, string>();
  for (const s of v.sessions) {
    const run = runOf(s);
    if (!run) continue;
    under.set(s.id, run);
    // In a thread its routine goes on in, what they wrote since it last did (one they wrote in themselves isn't quiet).
    const at = going.get(run)?.at || "";
    if (s.pinned || (postRef(s.id)?.s.wrote || "") > at || (s.effective === "needs" && s.mine !== false)) shown.add(run);
  }
  for (const [id, run] of under) if (!shown.has(run)) off.add(id);
  for (const l of v.launches) if (!l.error && isRun(l as Launch) && routinePosts(state.routines[l.routine.id]) === false) off.add(l.id);
  return off;
}

// Subthreads are one level: what a subthread starts (a side thread, a task, a guest) is a subthread of the thread that one
// is under. Each made further down says that topmost thread (`under`), as the viewer sees them, and so does a start on its
// way. What it was started from (`started_from`) or is a guest in stays as it was: that's whose conversation it goes on
// from, and who it talks to. None for threads under each other, nor above a thread of a person's own (a talk).
// `made`: the threads made now (viewForReq); the archived ones it kept say theirs already.
function topsOf(v: View, made: ThreadRow[]) {
  const rows = new Map(v.sessions.map((s) => [s.id, s]));
  const over = (x: { started_from?: string | null; side_of?: string | null; guest_of?: string | null }) => rows.get(x.started_from || x.side_of || x.guest_of || "");
  for (const s of [...made, ...v.launches]) {
    const near = over(s);
    let top = near;
    const met = new Set([s.id]);
    for (let up = near; up; up = over(up)) {
      if (met.has(up.id)) {
        top = near;
        break;
      }
      met.add(up.id);
      top = up;
    }
    if (top && top !== near) s.under = top.id;
  }
}

// A person's archived threads, made once and kept from one view to the next: nearly all the threads someone has after a
// while (2,370 of 2,470), and hardly ever another than the last time. `of`: each one's row as its machine's part had it (the
// same object while its machine says the same of it); `key`: everything else a row says (shelfKey). While both are the same,
// so is every row. `rows`: those, in the same order; `list`: in the view's; `links`: the pull requests they link.
//
// AGENTBOOK_CHECK_ROWS=1 (every test's) makes the kept ones again each time and compares them, so a row that takes something
// from elsewhere without shelfKey knowing stops the process there, with the field.
interface Shelf {
  of: object[];
  key: string;
  rows: ThreadRow[];
  list: ThreadRow[];
  links: string[];
}
const shelves = new Map<string, Shelf>();
// What the archived rows of a person's view take from anywhere but themselves. `rest`: the other threads, which one can be
// under (topsOf) or name in its title (titleNamed). Of the server's own (groups, tasks, pages, routines, people on things) and
// each machine's starts and agents, any change counts, but for those that change no thread (touched.ts).
const shelfKey = (rest: ThreadRow[], more: unknown[]) =>
  JSON.stringify([
    state.touched.all,
    startsHeld(),
    relay.idsVersion(),
    [...relay.devices.values()].map((D) => [D.id, D.name, relay.online(D), D.store.state.touched.all]),
    accounts.list().map((u) => [u.id, u.username, u.display_name, u.deleted, u.disabled]),
    rest.map((s) => [s.id, s.started_from, s.side_of, s.label, s.pipeline?.name]),
    ...more,
  ]);

// The page as one person sees it: every machine's part they may see, and their own pins, workspaces and tasks.
// `keep`: with their archived threads as the last view had them, where nothing in them changed.
export function viewForReq(req: Viewer, keep = true): View {
  const v: View = { seq: 0, agents: [], sessions: [], questions: [], launches: [], folders: [], cloning: [], live: {}, pages: [], machines: [] };
  const yours: Device[] = [];
  const goneNames = new Set<string>();
  const pins = req.user ? accounts.pins(req.user.id) : new Map();
  // Asked by an agent of theirs, below: what it sees itself is looked at each time.
  const agent = heldAgent(req.user);
  // Their own archived threads (Shelf): where each goes in `v.sessions`, its row as its machine's part has it, and what makes
  // it one of the view's. Others' are made each time, as the rest are.
  const at: number[] = [];
  const of: ThreadRow[] = [];
  const make: ((s: ThreadRow) => ThreadRow)[] = [];
  const waits: unknown[] = [];
  for (const D of relay.devices.values()) {
    const { mine, seen, q } = machineSeen(D, req);
    const online = relay.online(D);
    v.seq += D.store.state.seq;
    // What you sent its threads that it hasn't taken yet (it's off, or hasn't answered): on each one's row, so its
    // card shows it by its reply box, where you sent it, rather than only once you open the thread.
    const held = mine ? heldOf(D) : [];
    const heldOn = new Map();
    for (const c of held) if (typeof c.args.post === "string" && c.args.post) heldOn.set(relay.idOf(D, c.args.post), [...(heldOn.get(relay.idOf(D, c.args.post)) || []), heldRow(c)]);
    const rowNow = (s: MachineQ["sessions"][number]): ThreadRow => {
      const w = heldOn.size && heldOn.get(s.id);
      return { ...s, machine: D.name, offline: !online, pinned: pins.has(s.id), pinned_at: pins.get(s.id) || null, ...(w ? { waiting: w } : {}) };
    };
    if (heldOn.size) waits.push([D.id, ...heldOn]);
    for (const s of q.sessions) {
      if (!mine || !s.archived || agent !== undefined) v.sessions.push(rowNow(s));
      else {
        at.push(v.sessions.length);
        of.push(s as ThreadRow);
        make.push(rowNow);
        v.sessions.push(s as ThreadRow); // until it's put there below, kept or made
      }
    }
    v.questions.push(...q.questions);
    v.launches.push(...q.launches.map((l) => ({ ...l, machine: D.name })));
    // Starts its machine hasn't taken yet: waiting for it while it's off, starting while it's on. One it took is its
    // launch there (above while it's new, then its thread), even while its answer hasn't come back.
    for (const c of held) if (isStart(c) && !D.store.state.launches[c.args.lid] && !q.launches.some((l) => l.id === c.args.lid)) v.launches.push({ id: c.args.lid, agent: relay.idOf(D, c.args.agent), root: c.args.root || null, prompt: c.args.prompt, files: [], at: c.at, post: null, error: null, machine: D.name, waiting: online ? null : D.name, cid: c.cid, ...(c.args.routine ? { routine: c.args.routine as RoutineRef } : {}), ...askedBy(D, c.args) });
    // Starts it refused once it took them (its gate, a folder it couldn't use): said, until archived.
    if (mine) for (const c of relay.failedStarts(D)) if (!q.launches.some((l) => l.id === relay.idOf(D, c.args.lid))) v.launches.push({ id: relay.idOf(D, c.args.lid), agent: relay.idOf(D, c.args.agent), root: c.args.root || null, prompt: c.args.prompt, files: [], at: c.at, post: null, error: c.result.error, machine: D.name, named: false, ...askedBy(D, c.args) });
    for (const [k, l] of Object.entries(seen.live || {})) v.live[relay.idOf(D, k)] = l;
    // A machine logged out (Disconnect, Unlink) keeps its threads, but its agents take nothing more: nothing would ever
    // deliver it. It's no machine of anyone's any more, so it's off the machines, and what it was cloning goes; its
    // folders stay, for the workspaces its threads ran in.
    const gone = !online && !!accounts.deviceById(D.id)?.revoked;
    for (const f of q.folders || []) v.folders.push({ ...f, machine: D.name });
    if (!gone) for (const c of q.cloning || []) v.cloning.push({ ...c, machine: D.name });
    for (const a of q.agents) v.agents.push({ ...a, machine: D.name, offline: !online || !!a.offline, ...(online ? {} : gone ? { machine_gone: true } : { machine_off: true }) });
    if (gone) {
      if (mine) goneNames.add(D.name);
      continue;
    }
    const minfo = relay.infoOf(D).machine;
    v.machines.push({
      name: D.name,
      ...(mine && spokeAsking(D) ? { spoke: true } : {}),
      here: false,
      mine,
      online,
      seen: D.seen ? new Date(D.seen).toISOString() : null,
      home: "home" in seen ? seen.home : undefined,
      clone_dir: "clone_dir" in seen ? seen.clone_dir : undefined,
      ...(mine
        ? {
            ...(minfo?.cli ? { cli: minfo.cli } : {}),
            ...(minfo?.os ? { os: minfo.os } : {}),
            ...(minfo?.update ? { update: minfo.update } : {}),
            ...(minfo?.history ? { history: minfo.history } : {}),
            waiting: held.length,
            signs: !!signingOf(D),
            ...(runsItself(D) ? {} : { no_admin: true }),
            ...(cloudView(D) ? { cloud: cloudView(D) } : runsOn(D) ? { runs_on: runsOn(D) } : {}),
            ...(state.boxes?.[D.id] ? { people: Object.keys(state.boxes[D.id].members).length } : {}),
          }
        : {}),
    });
    if (mine) yours.push(D);
  }
  v.seq += state.seq;
  // Asked by an agent of theirs (ab_show, ab_search): of their threads, what it sees itself (core/acting.ts).
  if (agent !== undefined) {
    const sees = new Map(v.sessions.map((s) => [s.id, agentSees(req.user, s.id)]));
    v.sessions = v.sessions.filter((s) => sees.get(s.id));
    v.questions = v.questions.filter((q) => sees.get(q.post));
    v.launches = v.launches.filter((l) => l.agent === agent || (!!l.post && !!sees.get(l.post)));
    v.live = Object.fromEntries(Object.entries(v.live).filter(([id]) => sees.get(id)));
  }
  // And who sees one of theirs through a group, a page, a task or a doc it's in, which its row says too.
  const through = req.user ? throughOf(req.user.id, v.sessions.filter((s) => s.mine !== false).map((s) => s.id)) : null;
  // Their archived threads, kept or made now. `made`: the rows made now, which everything below says more of.
  const shelved = new Set(at);
  const rest = v.sessions.filter((_, i) => !shelved.has(i)).sort((a, b) => latestFirst(a.updated, b.updated));
  // (A question of one's, too: an answered one is on the view for an hour, and counts towards when it last had news.)
  const away = new Set(of.map((s) => s.id));
  const asks = v.questions.filter((q) => away.has(q.post)).map((q) => [q.id, q.asked, q.answered]);
  const key = at.length ? shelfKey(rest, [[...pins], waits, [...(through || [])], asks]) : "";
  const had = keep && at.length ? shelves.get(req.user.id) : null;
  const kept = had && had.key === key && had.of.length === of.length && of.every((x, i) => x === had.of[i]) ? had : null;
  let shelf: Shelf | null = kept;
  if (!kept && at.length) {
    const rows = of.map((s, i) => make[i](s));
    shelf = { of, key, rows, list: [...rows].sort((a, b) => latestFirst(a.updated, b.updated)), links: [] };
  }
  at.forEach((x, i) => (v.sessions[x] = shelf!.rows[i]));
  v.sessions.sort((a, b) => latestFirst(a.updated, b.updated));
  const made = kept ? rest : v.sessions;
  // The machines: yours, and the ones with something on them you may see.
  const seen = new Set([...v.sessions, ...v.agents].map((x) => x.machine));
  v.machines = v.machines.filter((m) => m.here || m.mine || seen.has(m.name));
  // "This machine": your first that's on, else the one seen last.
  v.machine = firstMachine(yours)?.name || null;
  if (req.user && req.user.id === ACCOUNT?.person) v.mesh_trouble = meshStatus().trouble;
  // Keep settings and composer presets up to date on the person's other open pages.
  if (req.user) {
    const { list, used } = bookOf(state.prefs?.[req.user.id]);
    v.prefs = prefsOf(req.user.id);
    v.online = onlineOf(req.user.id);
    v.presets = { list, used };
  }
  for (const m of v.machines) m.here = m.name === v.machine;
  // Your machines logged out, by name, for the page to leave their agents and checkouts off your Machines, Agents and
  // Workspaces tabs. Not one whose name a machine of yours has again. A machine one of your workspaces has a folder
  // on counts as gone too when it's neither on your account nor logged in here (one from before this page was set up
  // again, which left no login to go by).
  if (req.user && req.user.id === ACCOUNT?.person) {
    const known = accountNames();
    if (known.size) for (const w of Object.values(state.workspaces)) if (w.owner === req.user.id) for (const f of w.folders) if (!known.has(f.machine)) goneNames.add(f.machine);
  }
  v.machines_gone = [...goneNames].filter((n) => !v.machines.some((m) => m.mine && m.name === n) && !accounts.deviceNamed(n));
  // Pages: every page they may see.
  v.pages = Object.values(state.pages)
    .map((p) => pageRowFor(req, p))
    .filter(Boolean)
    .sort((a, b) => b.updated.localeCompare(a.updated));
  // A dashboard's card and tile draw its own view's last answers, small, without asking its sources (dashboards.ts).
  for (const p of v.pages) if (p.kind === "dashboard") p.face = dashboards.face(state.pages[p.id]);
  const going = goingOn(state);
  for (const s of made) if (s.mine !== false && (s.routine || s.cron || going.has(s.id))) Object.assign(s, runOf(postRef(s.id), going));
  // The people you put on a thread of yours, on its row too: its card's + menu ticks them. And on an agent of yours.
  for (const s of made) if (state.thread_people?.[s.id]) s.mine !== false ? (s.people = threadPeopleRows(s.id)) : Object.assign(s, rolesOn(req, s.id));
  for (const a of v.agents) if (a.mine && state.agent_people?.[a.id]) a.people = agentPeopleRows(a.id);
  if (through?.size) for (const s of made) if (s.mine !== false && through.has(s.id)) s.through = through.get(s.id);
  // What each of yours runs the threads of on Admin, or would.
  if (req.user) sayPlaces(made.filter((s) => s.mine !== false));
  // The groups they see (theirs, and the ones they're in), and the group each thread they see is in. Others' count
  // only the threads in them they see.
  v.groups = groupsOf(req);
  const seenGroups = new Set(v.groups.map((g) => g.id));
  for (const s of made) if (seenGroups.has(state.group_posts[s.id]?.group)) s.group = state.group_posts[s.id].group;
  for (const g of v.groups) if (!g.mine) g.posts = v.sessions.filter((s) => s.group === g.id).length;
  // Threads people started themselves: theirs, and the ones shared with them, shaped as threads.
  v.talks = req.user ? Object.values(state.talks || {}).filter((t) => talkSeen(req, t)).map((t) => ({ ...talkRecord(req, t), pinned: pins.has(t.id), pinned_at: pins.get(t.id) || null, ...(t.owner === req.user.id && through?.has(t.id) ? { through: through.get(t.id) } : {}) })) : [];
  for (const fn of viewSources) fn(req, v);
  // A thread that's a guest in another (guests.ts): link its card back to its host when the viewer may see that host.
  const byId = new Map<string, View["sessions"][number]>();
  for (const s of v.sessions) if (!byId.has(s.id)) byId.set(s.id, s);
  const seenHosts = new Set([...byId.keys(), ...v.talks.map((t) => t.id)]);
  for (const g of Object.values(state.thread_guests || {})) {
    if (g.removed) continue;
    const id = guestPost(g);
    const s = id ? byId.get(id) : v.launches.find((l) => l.id === g.launch);
    // (A kept one says so already.)
    if (s && s.guest_of !== g.host && (!id || (s as ThreadRow).mine !== false || seenHosts.has(g.host))) s.guest_of = g.host;
  }
  topsOf(v, made);
  // The page each thread is on, when it's one they see.
  const onPage = threadPages();
  const shown = new Set(v.pages.map((p) => p.id));
  for (const s of made) s.page = shown.has(onPage[s.id]) ? onPage[s.id] : null;
  // Followed pages show on your feed when they change; the rest only in Pages and the sidebar. The ones you're in
  // start followed: yours, the ones you're on (`role`), and those of the contacts you follow, until you unfollow one.
  const follows = req.user ? accounts.follows(req.user.id) : new Map();
  const byFollowed = (p) => !p.mine && !!req.user && !!state.pages[p.id] && followsPerson(req.user.id, pageOwner(state.pages[p.id]));
  // One whose latest update you archived is under
  // Archived on your feed until it changes again: `feed_archived`, yours alone. The page itself goes on as it was.
  const put = (req.user && state.feed_archived?.[req.user.id]) || {};
  v.pages = v.pages.map((p) => ({ ...p, followed: follows.get(p.id) ?? (!!p.mine || !!p.can_edit || !!p.role || byFollowed(p)), ...(put[p.id] != null && put[p.id] >= (p.moved || p.updated || "") ? { feed_archived: true } : {}) }));
  // Your feed: your own threads, and of those shared with you what reaches you: a contact's you follow, unless you turned
  // its agent off, or an agent's of theirs you follow on its own (people-things.ts's theirFeed says the same of those on
  // other agentbooks); one in a group, task or page you're in; a page you follow. The rest stays on its person's profile,
  // by its link and in search (feed.ts, under `feed`).
  const followedPages = new Set(v.pages.filter((p) => p.followed).map((p) => p.id));
  const uid = req.user ? req.user.id : null;
  const onFeed = new Map<string, boolean>();
  const agentOn = (agent: string, owner: string) => {
    if (!agent || !uid) return false;
    if (!onFeed.has(agent)) onFeed.set(agent, agentOnFeed(uid, agent, accounts.byUsername(owner)?.id || null));
    return onFeed.get(agent);
  };
  // The ones that don't, by id (`offFeed`): not enumerable, so it never goes out with the view; only feed.ts reads it.
  const offFeed = new Set();
  const followed = (owner: string) => !!uid && followsPerson(uid, accounts.byUsername(owner)?.id);
  const inMine = (id: string) => !!uid && sharesOf(uid, id).some((x) => x.kind !== "thread");
  for (const s of v.sessions) if (!(s.mine !== false || (s.agent ? agentOn(s.agent, s.owner) : followed(s.owner)) || followedPages.has(s.page) || inMine(s.id))) offFeed.add(s.id);
  for (const t of v.talks) if (!(t.mine || followed(t.owner) || inMine(t.id))) offFeed.add(t.id);
  for (const id of quietIn(v)) offFeed.add(id);
  Object.defineProperty(v, "offFeed", { value: offFeed });
  // The bell's notifications (addedFor), and the lines they took off it.
  v.added = agent === undefined ? addedFor(req) : [];
  v.ui = UI_STAMP;
  v.dismissed = (req.user && state.bell_dismissed?.[req.user.id]) || {};
  // Per-viewer unread state derived from notable events and persisted read cursors.
  if (uid) {
    const reads = state.thread_reads?.[uid] || {};
    const fallbackSince = new Date(Date.now() - 86400e3).toISOString();
    const unreadSince = state.unread_since?.[uid] || state.bell_seen?.[uid] || fallbackSince;
    const newsByPost = new Map<string, NewsItem[]>();
    for (const n of state.news?.[uid] || []) {
      const list = newsByPost.get(n.post) || [];
      list.push(n);
      newsByPost.set(n.post, list);
    }
    const viewer = viewerName(req);
    for (const s of [...made, ...(v.talks || [])]) {
      const { unread, unread_reason, notable_at } = unreadStateOf(s, notableOf(newIn(s), v.questions, newsByPost.get(s.id) || [], viewer), reads[s.id], unreadSince);
      s.unread = unread;
      s.unread_reason = unread_reason;
      s.notable_at = notable_at;
    }
  }
  // Notes: theirs, the ones they're on, and others' they see by their level, newest first (notes.ts).
  const nk = req.user ? noteKnown(req) : null;
  v.notes = req.user ? Object.values(state.notes).filter((n) => noteSeen(req, n)).map((n) => noteFor(req, n, nk)).sort((a, b) => b.updated.localeCompare(a.updated)) : [];
  const linksOf = (rows: ThreadRow[]) => rows.filter((s) => s.mine).flatMap(linkedUrls);
  if (shelf && !kept) shelf.links = linksOf(shelf.list);
  const links = [...(shelf?.links || []), ...linksOf(rest)];
  v.workspaces = req.user ? Object.values(state.workspaces).filter((w) => w.owner === req.user.id).map((w) => workspaceView(w, links)) : [];
  v.tasks = req.user ? tasksFor(req.user.id, v).filter((t) => agentSeesTask(req.user, state.tasks[t.id])) : [];
  // Each that the thread which booked it starts by itself, while that one's goal goes on.
  const inHand = (t: Pick<Task, "for" | "done" | "lead">) => {
    const s = !t.for && !t.done && t.lead ? postRef(t.lead)?.s : null;
    return !!s && leads(s) && goalRuns(s.goal) && !s.archived;
  };
  // When each last moved up the feed (task-changes.ts), and whether its card is off it (`feed_archived`): ticked off
  // (until it's reopened), or archived by you since it last moved.
  for (const t of v.tasks) {
    const moved = taskMoved(t);
    const off = put[`task:${t.id}`];
    Object.assign(t, { moved }, t.done || (off != null && off >= (moved || "")) ? { feed_archived: true } : {}, inHand(t) ? { in_hand: true } : {});
  }
  // Posts on their feed, and on their groups' (feed-posts.ts).
  v.fposts = req.user ? postsFor(req.user.id).filter((p) => agentSeesPosted(req.user, state.feed_posts[p.id])) : [];
  // A thread with an open For you to-do on itself still has pending work, so it stays Idle until that's ticked off.
  const openThreadTodos = new Set(Object.values(state.tasks || {}).filter((t) => t.scope === "thread" && !t.done && !t.removed && t.from).map((t) => t.from));
  if (openThreadTodos.size) {
    for (const s of made) if (s.finished && openThreadTodos.has(s.id)) delete s.finished;
  }
  // Titles taken from a prompt that names a task, group, note, thread or agent read their names (titleNamed).
  const allTitles = [...made, ...(v.talks || [])];
  const names = namesFor(req, allTitles);
  if (names) for (const s of allTitles) s.title = titleNamed(s.title, ...names);
  if (kept) {
    if (CHECK_ROWS) {
      const again = new Map(viewForReq(req, false).sessions.map((s) => [s.id, s]));
      for (const s of kept.rows) checkKept(`archived thread ${s.id}'s row`, s, again.get(s.id));
    }
  } else if (shelf && keep) {
    if (CHECK_ROWS) for (const s of shelf.rows) Object.freeze(s);
    shelves.set(req.user.id, shelf);
  }
  if (shelf) Object.defineProperty(v, "shelf", { value: { kept: shelf.list, rest } });
  v.connectors = req.user ? connectors.summary(req.user.id) : [];
  // Their images for cloud machines, briefly: a page that shows them asks for the rest when this changes.
  v.images = req.user && imagesOf ? imagesOf(req.user.id) : [];
  // The machines shared with them: invitations to join, and the ones they're on.
  v.boxes = req.user ? boxesFor(req.user.id) : [];
  // Everything agentbook runs on a schedule for them (routines.ts). A page's are on the page too.
  v.routines = req.user ? routinesOf(req.user.id, { archived: true }).filter((r) => agentSeesRoutine(req.user, state.routines[r.id])) : [];
  v.flow_runs = req.user && agent === undefined ? openFlowRuns(v, state.routine_runs, (id) => postRef(id)?.s,
    (rid, field, value) => store.tables.runs.dispatched(rid, field, value)) : [];
  // Whether GitHub is read as you here (for your workspaces' pull requests): through your GitHub connector. Null:
  // connect GitHub first.
  v.github = req.user && ghFor(req.user.id) ? "connector" : null;
  if (PREVIEW_URL) v.preview = PREVIEW_URL;
  return v;
}
// How many versions each page has, counted once for all of them until something changes.
let versionCounts = { seq: -1, of: new Map<string, number>() };
function versionsOf(pid: string): number {
  if (versionCounts.seq !== state.seq) {
    versionCounts = { seq: state.seq, of: new Map() };
    for (const v of state.page_versions) versionCounts.of.set(v.page, (versionCounts.of.get(v.page) || 0) + 1);
  }
  return versionCounts.of.get(pid) || 0;
}
const pageSummaryOf = (p: Page) => ({ ...p, agents: undefined as Page["agents"], comments: undefined as Page["comments"], talk: pageTalk(p), versions: versionsOf(p.id), routines: routinesOfPage(routineState(), p.id, routines?.running) });
// A page's row as a request's person sees it, or null when they may not. (Whether it's on their feed, and a dashboard's
// card, the view adds.)
export const pageRowFor = (req: Viewer, p: Page) =>
  pageSeen(req, p.id) ? named(pageFor(pageSummaryOf(p), pageMine(req, p), pageOwnerName(p), viewerName(req), { ...pageWho(req, p), grouped: true })) : null;

// Your tasks, and the ones shared with you: the open ones, and the ones done in the last two
// weeks. A task sent to an agent on another machine learns its session here, from the view of every machine that only
// the hub's page puts together.
export const TASKS_DONE_MS = 14 * 86400e3;
const linking = new Set(); // launches whose task.linked is on its way
function tasksFor(uid: string, v) {
  const list = Object.values(state.tasks).filter((t) => onTask(t, uid) && !t.removed && (t.owner === uid || !t.scope) && (!t.done || Date.now() - Date.parse(t.done_at) < TASKS_DONE_MS));
  return linkSent(list, v).map((t) => shipView(taskSeenBy(t, uid)));
}
// A task as someone on it sees it: who's on it, by username, whose it is (`mine`, `owner_name`), who ticked it
// (`done_user`), and their own place for it on their list (`rank`). Someone it's shared with doesn't get its owner's
// workspace or agent, or how that starts (theirs alone), nor a page or group of theirs they may not see.
// What a task ships, for someone who isn't its owner: their page can't find it as its owner's does, from their
// workspaces and checkouts. Each pull request with how GitHub last had it, each branch,
// and the threads on each. For someone not on it (they're in its group), only the threads they see (`shown`), and a branch
// only when put in by hand or one of those is on it: its name is a private thread's title.
// `work`: someone on it, who opens each one's worktree (its branch on the machine of whoever
// is on it that has it, read through the task's routes): `where` says how it stands there, never in which folder.
export function taskParts(t: Task, shown = null, { work = false } = {}) {
  if (!t.posts.length && !t.ship?.items?.length) return [];
  const put = new Set((t.ship?.items || []).map((x) => x.id));
  return shipPartsOf(t)
    .filter((x) => !shown || x.kind === "pr" || put.has(x.id) || x.posts.some(shown))
    .map((x) => {
      const at = work ? partPlace(t, x) : null;
      const where = at && { machine: at.D.name, owner: ownerOf(at.D)?.username || null, base: at.w.base || "main", ahead: at.w.ahead || 0, behind: at.w.behind || 0, dirty: at.w.dirty || 0, commits: at.w.commits || 0, worked: !!at.w.worked, checked_out: !!at.w.worktree, sha: at.w.sha || null, subject: at.w.subject || "", at: at.w.at || null };
      return { id: x.id, kind: x.kind, ref: x.ref, title: x.title, url: x.url, repo: x.repo, branch: x.branch || null, gh: x.gh || null, landed: !!x.landed, threads: shown ? x.posts.filter(shown) : x.posts, ...(where ? { where } : {}) };
    });
}
// Where a pull request's or a branch's work on a task is (`x`, one of shipPartsOf's): its branch in a folder on a
// machine of someone on the task, as that machine reports its folders' WIP. A thread on it says which machine and
// folder; one put in by hand is looked for on everyone's. { D, f, w } or null.
export function partPlace(t: Task, x) {
  if (!x.branch) return null;
  const on = new Set(peopleOn(t));
  const repoOk = (f) => !x.repo || f.remote === x.repo || f.name === x.repo || String(f.remote || "").endsWith(`/${x.repo}`) || String(x.repo).endsWith(`/${f.name}`);
  const look = (D, s) => {
    for (const f of relay.infoOf(D).folders?.folders || []) {
      const w = (f.wip || []).find((y) => y.branch === x.branch);
      if (!w) continue;
      if (s ? !s.root || s.root === f.root || s.root === w.worktree || s.root.startsWith(f.root + path.sep) : repoOk(f)) return { D, f, w };
    }
    return null;
  };
  for (const id of x.posts || []) {
    const p = postRef(id);
    const hit = p && on.has(ownerOf(p.D)?.id) ? look(p.D, p.s) : null;
    if (hit) return hit;
  }
  for (const D of relay.devices.values()) {
    const hit = on.has(ownerOf(D)?.id) ? look(D, null) : null;
    if (hit) return hit;
  }
  return null;
}
export function taskSeenBy(t: Task, uid: string) {
  const name = (id) => accounts.byId(id)?.username || null;
  const { ranks, told, given, ...rest } = t;
  const by = (list) => (list || []).map((e) => (e.user ? { ...e, user: name(e.user) } : e));
  const out = { ...rest, for: t.for ? name(t.for) : null, ...(given ? { given: { ...given, to: name(given.to) } } : {}), posts: by(t.posts), sent: by(t.sent), mine: t.owner === uid, owner_name: name(t.owner), done_user: t.done_user ? name(t.done_user) : null, ...(t.reopened ? { reopened: { ...t.reopened, user: t.reopened.user ? name(t.reopened.user) : null } } : {}), people: (t.people || []).map((x) => ({ user: name(x.user), role: roleOf(x), at: x.at, ...(x.booked ? { booked: x.booked } : {}) })).filter((x) => x.user), agents: undefined, ...(taskRole(uid, t) ? { role: taskRole(uid, t) } : {}) };
  if (t.owner === uid) return out;
  const o = { user: accounts.byId(uid) };
  return { ...out, parts: taskParts(t, null, { work: true }), rank: ranks?.[uid] ?? t.rank, workspace: null, agent: null, run: null, pages: (t.pages || []).filter((e) => pageSeen(o, e.page)), group: t.group && groupSeen(o, state.groups[t.group]) ? t.group : null };
}
// What the page has of what a task ships (task-ship.ts): what was put in it, how GitHub last had those pull requests
// (one no thread of yours links shows from it), its landing order, and what happened lately.
export const shipView = <T extends { ship?: Task["ship"] }>(t: T) =>
  !t.ship
    ? t
    : {
        ...t,
        ship: {
          items: t.ship.items,
          prs: Object.fromEntries(t.ship.items.filter((x) => x.kind === "pr" && x.url).map((x) => [x.url, Object.entries(t.ship.prs || {}).find(([k]) => k.toLowerCase() === x.url.toLowerCase())?.[1] || null])),
          events: t.ship.events.slice(-60).map(({ files, ...e }) => e),
          order: t.ship.order || null,
          landing: t.ship.landing ? { at: t.ship.landing.at, by: t.ship.landing.by, asked: Object.keys(t.ship.landing.asked || {}) } : null,
        },
      };
function linkSent(list, v) {
  for (const t of list) {
    for (const e of t.sent) {
      if (e.post || linking.has(e.launch)) continue;
      const post = v.sessions.find((s) => s.launch === e.launch)?.id || v.launches.find((l) => l.id === e.launch)?.post;
      if (!post) continue;
      linking.add(e.launch);
      setImmediate(() => {
        linking.delete(e.launch);
        commit({ t: "task.linked", tid: t.id, launch: e.launch, post });
      });
    }
  }
  return list;
}
// Who a page's sign-in is now (its cookie, asked again), once per push however many of its pages are open.
export function signedInNow(req: Req, ctx: PushMemo = {}) {
  const token = cookieToken(req);
  const seen = (ctx.who ||= new Map());
  if (!seen.has(token)) seen.set(token, accounts.sessionUser(token));
  return seen.get(token);
}
// A person's view, made once per push (`ctx`), however many of their pages ask.
export function viewOnce(req: Viewer, ctx: PushMemo = {}): View {
  const views = (ctx.views ||= new Map<string, View>());
  if (!views.has(req.user.id)) views.set(req.user.id, viewForReq(req));
  return views.get(req.user.id);
}
// A person's sidebar (side.ts), made once per push from their view, however many of their pages show it.
// Its threads' rows are kept from one push to the next, with the page it was made for.
const sideRows = new WeakMap<Viewer, KeptRows>();
export function sideOnce(req: Viewer, ctx: PushMemo = {}): Side {
  const sides = (ctx.sides ||= new Map<string, Side>());
  if (!sides.has(req.user.id)) sides.set(req.user.id, sideOf(viewOnce(req, ctx), sideRows.get(req) || sideRows.set(req, new Map()).get(req)));
  return sides.get(req.user.id);
}
// Contacts' things from other agentbooks that reach a person's feed (./people-things.ts): kept out of the view, which
// agents read.
export const theirFeeds: ((req: Viewer) => TheirCard[])[] = [];
// A thread's card, with the questions it has open: once per push for each person, however many of their pages show it (by
// the view's own thread, which their pages' feeds share).
function cardsIn(req: Viewer, v: View, ctx: PushMemo) {
  const ws = workspacesOf(v);
  const card = (s: Thread): ThreadCard => ({ ...guestsCard(req, s), workspaces: ws.of(s), names: namesUsed(v.sessions, s, [s.text, ...(s.updates || []).map((u) => u.text), ...(s.last_messages || []).map((m) => m.text)]), runs: cardRuns(req, s) });
  const open = new Map<string, Question[]>();
  for (const q of v.questions) if (!q.answered) open.set(q.post, [...(open.get(q.post) || []), q]);
  const cards = (ctx.cards ||= new Map()).get(req.user.id) || ctx.cards.set(req.user.id, new WeakMap()).get(req.user.id);
  return (x: View["sessions"][number] | NonNullable<View["talks"]>[number]): ThreadCard => {
    if (cards.has(x)) return cards.get(x);
    // A thread of a person's own is its card already; what it asks is its guests'.
    const r = x.talk ? { ...x, questions: (x.guests || []).filter((g) => !g.removed).flatMap((g) => open.get(g.id) || []) } : { ...card(x), questions: open.get(x.id) || [] };
    cards.set(x, r);
    return r;
  };
}
// The thread behind a feed post, which the box under the post writes to: the one that posted it, when it's theirs.
const behindPost = (v: View, p: PostRow) => (p.mine && p.replies && p.poster.thread && v.sessions.find((s) => s.id === p.poster.thread && s.mine !== false)) || null;
export function threadBehind(req: Viewer, p: PostRow, ctx: PushMemo = {}): ThreadCard | null {
  const v = viewOnce(req, ctx);
  const s = behindPost(v, p);
  // With what it's doing this moment, which a feed has apart (`live`).
  return s && { ...cardsIn(req, v, ctx)(s), live: v.live[s.id] ?? null };
}
// A post's card, with what came of what its person said under it: once per push, as a thread's.
function postCard(req: Viewer, p: PostRow, ctx: PushMemo): FPostRow {
  const posts = (ctx.posts ||= new WeakMap());
  if (!posts.has(p)) posts.set(p, withAnswers(req, p, { read: (ctx.read ||= new Map()) }));
  return posts.get(p)!;
}
// How many files an artifact's card on the feed lists of those its latest version changed (web's ArtifactChanges).
const CARD_FILES = 5;
// How much of what a thread last said goes on its card on the board, which shows four lines of it at most.
const SAID_MAX = 400;
// A thread's card on the board (web/views/feed/Board.tsx): a line of what it last said and its first pull request, without
// what only its card in the other modes shows. Once per card, however many pages show the board.
const boardCards = new WeakMap<ThreadCard, ThreadCard>();
function boardCard(card: ThreadCard): ThreadCard {
  let small = boardCards.get(card);
  if (small) return small;
  const { last_messages: _m, last_files: _f, last_pictures: _p, updates: _u, attachments: _a, life: _l, prompt: _t, transcript: _tr, pins: _pi, runs: _r, prs, ...rest } = card as ThreadCard & Record<string, unknown>;
  const pr = Object.entries(card.prs || {}).find(([, p]) => p?.url && !p.off);
  const gh = pr?.[1].gh;
  small = {
    ...rest,
    said: lastSaid(card).slice(0, SAID_MAX),
    ...(pr ? { prs: { [pr[0]]: { ...pr[1], gh: gh && { number: gh.number, title: gh.title, url: gh.url, state: gh.state, checks: gh.checks } } } } : {}),
  } as ThreadCard;
  boardCards.set(card, small);
  return small;
}
// The feed as a request's person sees it (feed.ts), and what each thing on it shows: a thread's card; a thread still
// starting; a page; a contact's from elsewhere. `behind(key)`: the card's key of the thread behind a post on it, which
// may be no card of this feed itself (it's archived, or filtered out). `live(id)`: what a thread is doing this moment.
let dirtyRuns = true;
store.onChange((op) => {
  if (op.t === "routine.run" || op.t === "routine.ended" || op.t === "routine.restore" || op.t === "record.put" && op.kind === "routines") dirtyRuns = true;
});
function resultCards(v: View, params: ReturnType<typeof feedParams>, window: { after?: string; n: number }, terms: string[]) {
  if (!params.feed || params.people || params.order === "inbox" || Object.values(params.scope).some((s) => s.length)) return;
  const scripts = v.routines?.filter((r) => r.feed && r.kind === "code" && !r.thread && !r.archived);
  if (!scripts?.length) return;
  if (dirtyRuns) {
    store.checkpoint();
    dirtyRuns = false;
  }
  const cursor = window.after && placeOf(window.after);
  const same = cursor && cursor[0] === (params.sort === "needs" ? "3" : "1");
  return store.tables.runs.results(scripts, {
    oldest: params.sort === "oldest", n: params.board || !["all", "posts"].includes(params.filter) ? 0 : window.n + 1,
    terms, ...(same ? { after: cursor[2], id: cursor[5].startsWith("result:") ? cursor[5].slice(7) : "" } : {}),
  });
}
export function feedSeen(req: Viewer, params: ReturnType<typeof feedParams>, ctx: PushMemo = {}, window: { after?: string; n: number } = { n: 100 }) {
  const v = viewOnce(req, ctx);
  const words = searchWords(params.q).slice(0, 10);
  const searches = (ctx.searches ||= new Map());
  const asked = `${req.user.id}\n${words.join(" ")}`;
  if (words.length && !searches.has(asked)) searches.set(asked, feedMessageHits(req, words) ?? searchMessages(words, messagesSeen(req)));
  const results = req.user.as ? undefined : resultCards(v, params, window, words);
  const f = feedOf(v, params, { results, messages: words.length ? searches.get(asked) : null, theirs: params.feed || params.people ? theirFeeds.flatMap((fn) => fn(req)) : [] });
  const byKey = new Map(f.list.map((it) => [it.key, it]));
  const whole = cardsIn(req, v, ctx);
  const card: typeof whole = params.board ? (x) => boardCard(whole(x)) : whole;
  const record = (k: string): FeedQ["records"][string] | null => {
    const it = byKey.get(k);
    if (it) return it.kind === "thread" ? card(it.x) : it.kind === "fpost" ? postCard(req, it.x as PostRow, ctx) : it.kind === "page" && it.x.kind === "artifact" ? briefArtifact(it.x as PageRow, CARD_FILES) : it.x;
    const s = k.startsWith("thread:") && v.sessions.find((x) => x.id === k.slice(7));
    return s ? card(s) : null;
  };
  const behind = (k: string): string | null => {
    const it = byKey.get(k);
    const s = it?.kind === "fpost" && behindPost(v, it.x as PostRow);
    return s ? `thread:${s.id}` : null;
  };
  return { ...f, record, behind, live: (id: string) => v.live[id] ?? null };
}
// What a machine's change was about, for the pages watching it: a thread (with its work, as its machine sent it), or,
// when it doesn't say, everything of the machine.
export function liveHeard(D: Device, op, info) {
  // A thread woken with what you sent, or just started with it, shows as working until its turn starts. When nothing more
  // is heard, it stops then: on a page opened since, too.
  const { state } = D.store;
  const begun = op?.t === "session.hello" ? state.sessions[state.procs[op.proc]] : null;
  const woken = op?.t === "launch.add" && op.resume ? op.post : begun && wakesNow(state).some((l) => wakes(begun, l)) ? begun.id : null;
  if (woken) setTimeout(() => (live.mark({ thread: relay.idOf(D, woken) }), pushLive({ all: false })), WAKE_SHOWN_MS + 100).unref();
  if (!live.size) return;
  if (info) {
    for (const k of info) live.mark(k.startsWith("post:") ? { thread: relay.idOf(D, k.slice(5)) } : { device: D.id });
    for (const k of info) if (k.startsWith("post:")) hostHears(relay.idOf(D, k.slice(5)));
    return;
  }
  if (!op?.post) return live.mark({ device: D.id });
  // Only Settings › Stats shows a thread's tokens, and reads them when opened.
  if (op.t === "post.spent") return;
  const thread = relay.idOf(D, op.post);
  hostHears(thread);
  if (op.t === "post.steps") live.mark({ thread, steps: op });
  else if (op.t === "post.changes") live.mark({ thread, changes: op.scope });
  else live.mark({ thread });
}
// More of a thread's page from parts that keep their own (./people-comments.ts: what people elsewhere wrote on it),
// and more of every row of the view (a thread that needs you for what they wrote).
export const detailSources: ((req: Viewer, id: string) => Record<string, unknown>)[] = [];
export const viewSources: ((req: Viewer, v: View) => void)[] = [];
const moreOf = (req: Viewer, id: string) => Object.assign({}, ...detailSources.map((fn) => fn(req, id)));
// A thread on its own page, as a request's person sees it: { p, mine, detail } with every message, or null when
// they may not see it.
export function threadDetail(req: Viewer, id: string) {
  const p = postRef(id);
  const mine = !!p && isOwner(req, p.D);
  if (!p || !seesPost(req, p)) return null;
  const info = relay.infoOf(p.D)[`post:${p.local}`] || {};
  // What it has going between its turns, and the workers its agent started, as its machine last said (relay.view's).
  const s = sessionDetail(p.D.store.state, p.local, { going: () => (relay.online(p.D) && info.going) || null });
  if (s.finished && Object.values(state.tasks || {}).some((t) => t.scope === "thread" && !t.done && !t.removed && t.from === p.id)) delete s.finished;
  // `pickup`: when its machine next tries to pick up a turn an API error cut off, or "login" (relay.view's).
  const pickup = s.failed && relay.online(p.D) ? info.pickup || null : null;
  // Its loops as its machine says they stand (relay.view's), never the transcript's records the store keeps.
  const follow = mine ? {} : { named: seesAgent(req, agentOfPost(p)), agents: (id: string) => seesAgent(req, agentRef(id)) };
  // What its agent set running on its own: what runs on its machine, with its command line, so its owner's only.
  const left = mine && relay.online(p.D) && info.left?.length ? { left: info.left } : {};
  const d = detailFor({ ...s, rt: info.rt || null, loops: info.loops || undefined, workers: (relay.online(p.D) && info.workers) || undefined, live: liveNow(s, info.live, s.waking), runs: runsSeen(p.D, s.runs, relay.online(p.D) ? info.runs : null), ...(pickup ? { pickup } : {}), ...left }, mine, ownerName(p.D), seesWork(req, p), follow);
  const onPage = threadPages()[p.id];
  // Whether its person pinned it (pins are each person's own), as its row in the feed has it, so its Pin button says so.
  const pinnedAt = req.user ? accounts.pins(req.user.id).get(p.id) || null : null;
  const names = namesFor(req, [d]);
  if (names) d.title = titleNamed(d.title, ...names);
  const own = relay.qualify(p.D, d);
  const more = mine ? onlyInCopies(p) : null;
  if (more?.messages.length) Object.assign(own, { messages: byTime([...(own.messages || [])], more.messages), files: [...(own.files || []), ...more.files] });
  const detail = { ...withGuests(req, p, own), page: onPage && pageSeen(req, onPage) ? onPage : null, machine: p.D.name, offline: !relay.online(p.D), pinned: !!pinnedAt, pinned_at: pinnedAt, waiting: mine ? heldOf(p.D).filter((c) => c.args.post === p.local).map(heldRow) : [], ...(mine ? { ...runOf(p), people: threadPeopleRows(p.id), through: throughOf(req.user?.id || ownerOf(p.D)?.id, [p.id]).get(p.id) } : rolesOn(req, p.id)), ...moreOf(req, p.id) };
  if (mine && req.user) sayPlaces([detail]);
  return { p, mine, detail };
}
// What only another machine's copy of a thread has, with their files: each machine that reaches an OpenClaw gateway reads
// its history from when it first did, and the gateway itself keeps only so much. A message both have is known by its id
// in OpenClaw, or by its words when they were said at about the same time: what you wrote on agentbook has no such id,
// and OpenClaw can give one message another id to each machine, or have more around your words.
const SAME_MS = 2 * 60e3;
function onlyInCopies(p: PostRef): { messages: Message[]; files: FileRecord[] } {
  const out: { messages: Message[]; files: FileRecord[] } = { messages: [], files: [] };
  const [, ...copies] = relay.twins(p.D, p.local);
  if (!copies.length) return out;
  const ids = new Set<string>();
  const said: { from: string; text: string; at: number }[] = [];
  const wordsOf = (m: Message) => ({ from: m.from, text: String(m.text || "").trim(), at: Date.parse(m.at) });
  const have = (m: Message) => {
    if (m.ext) ids.add(m.ext);
    said.push(wordsOf(m));
  };
  const within = (a: string, b: string) => a.length >= 20 && b.includes(a);
  const had = (m: Message) => {
    if (m.ext && ids.has(m.ext)) return true;
    const w = wordsOf(m);
    return said.some((x) => Math.abs(x.at - w.at) < SAME_MS && x.from === w.from && (x.text === w.text || within(x.text, w.text) || within(w.text, x.text)));
  };
  conversationOf(p.D.store.state, p.local).forEach(have);
  for (const { D, local } of copies) {
    const st = D.store.state;
    const more = conversationOf(st, local).filter((m) => !m.queued && !had(m));
    if (!more.length) continue;
    more.forEach(have);
    const files = new Set(more.flatMap((m) => [m.file_id, ...(m.files || []).map((f) => f.id)]));
    out.messages.push(...relay.qualify(D, more));
    out.files.push(...relay.qualify(D, st.files.filter((f) => files.has(f.id))));
  }
  return out;
}
// The code blocks of a thread's messages that were run (post.run), each as its latest run went: as its machine kept
// it, or, while it runs, as its machine says now, with what it printed so far. By the page's ids for their messages.
function runsSeen(D: Device, kept: Record<string, CodeRun> | null | undefined, now: Record<string, CodeRun> | null | undefined) {
  const all = { ...(kept || {}), ...(now || {}) };
  return Object.values(all).map(({ mid, ...r }) => ({ ...r, message: relay.idOf(D, mid) }));
}
// Those of a thread's card in the feed: of the code blocks in the messages it shows, so ▶ is there as on its page, and
// what they printed under them. Left out (undefined) for someone who may not see its work, as on its page.
function cardRuns(req: Viewer, s: Pick<Thread, "id" | "last_messages">) {
  const p = postRef(s.id);
  if (!p || !seesWork(req, p)) return undefined;
  const shown = new Set((s.last_messages || []).map((m) => m.id));
  const info = relay.infoOf(p.D)[`post:${p.local}`] || {};
  return runsSeen(p.D, p.s.runs, relay.online(p.D) ? info.runs : null).filter((r) => shown.has(r.message));
}
// A thread as what's new in it goes by (unread.ts): the end of a pipeline's step is on the run's own thread, so of a
// step's only what it asks is.
function newIn<S extends Parameters<typeof notableOf>[0] & { started_from?: string | null }>(s: S): S {
  const p = s.started_from ? postRef(s.id) : null;
  return p && stepTurn(p.D, p.s) ? { ...s, turn_ended: null, last_messages: [] } : s;
}
// Per-viewer unread state for a single thread (used by both viewForReq and threadSeen).
function unreadForThread(req: Viewer, s: Parameters<typeof notableOf>[0], openQuestions: Parameters<typeof notableOf>[1], newsByPost?: Map<string, NewsItem[]>) {
  const uid = req.user ? req.user.id : null;
  if (!uid) return null;
  const reads = state.thread_reads?.[uid] || {};
  const fallbackSince = new Date(Date.now() - 86400e3).toISOString();
  const unreadSince = state.unread_since?.[uid] || state.bell_seen?.[uid] || fallbackSince;
  const postNews = newsByPost ? newsByPost.get(s.id) || [] : (state.news?.[uid] || []).filter((n) => n.post === s.id);
  const notable = notableOf(newIn(s), openQuestions, postNews, viewerName(req));
  return unreadStateOf(s, notable, reads[s.id], unreadSince);
}

// The same, as records for the page's API: the thread, its messages, what it's doing this moment, its code blocks'
// runs (null when they may not see them), and whether they may see its work (its steps and changes).
export function threadSeen(req: Viewer, id: string): ThreadSnapshot | null {
  // A thread of a person's own: its conversation, with its guests'.
  if (isTalkId(id)) {
    const tk = talkOf(id);
    if (!talkSeen(req, tk)) return null;
    const { last_messages, ...record } = talkRecord(req, tk);
    const pinnedAt = req.user ? accounts.pins(req.user.id).get(tk.id) || null : null;
    const names = namesFor(req, [record]);
    if (names) record.title = titleNamed(record.title, ...names);
    const questions = talkQuestions(req, tk);
    const messages = talkConversation(req, tk);
    const unread = unreadForThread(req, { ...record, last_messages: messages.slice(-6) }, questions);
    return { record: { ...record, ...(unread || {}), ...(record.mine ? { through: throughOf(tk.owner, [tk.id]).get(tk.id) } : {}), pinned: !!pinnedAt, pinned_at: pinnedAt, questions, files: guestFiles(req, messages), ...moreOf(req, tk.id) }, messages, live: null, runs: null, work: false };
  }
  const t = threadDetail(req, id);
  if (!t) return null;
  const { messages, live: now, runs, ...record } = t.detail;
  // The group it's in, when they see that group, as its row in the feed has it (viewForReq): its page's group card.
  const g = state.groups?.[state.group_posts?.[t.p.id]?.group];
  if (g && groupSeen(req, g)) record.group = g.id;
  // By its own messages alone, as its row in a list has it: what a guest says there is news on the guest's thread, whose
  // tab has a dot of its own.
  const unread = unreadForThread(req, { ...record, last_messages: (messages || []).filter((m) => !m.guest).slice(-6) }, record.questions || []);
  if (unread) Object.assign(record, unread);
  return { record, messages: messages || [], live: now ?? null, runs: runs || null, work: seesWork(req, t.p) };
}
// Whether a person may see a thread's work (threadSeen's `work`), without making the thread.
export function workSeen(req: Viewer, id: string): boolean {
  const p = postRef(id);
  return !!p && seesPost(req, p) && seesWork(req, p);
}
// What a thread's page shows around it, from the threads its person may see: every thread named around it (names.ts),
// the workspaces it's in, its agent's other latest threads, the thread it was started from and the ones it started
// (a Claude Desktop session that started another) or its subthreads did (topsOf), as rows. Those with their pull
// requests too, which the Workbench's About shows under its own. For a subthread, its parent and the others under that, where they're archived
// (`beside`): its page has their tabs, and the chrome has no row of those.
export function aroundThread(req: Viewer, record) {
  const v = viewForReq(req);
  const ws = workspacesOf(v);
  const self = v.sessions.find((s) => s.id === record.id) || record;
  const others = record.agent == null ? [] : v.sessions.filter((s) => s.agent === record.agent && s.id !== record.id).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.pinned_at || "").localeCompare(a.pinned_at || "") || b.started.localeCompare(a.started)).slice(0, 5);
  const from = self.started_from ? v.sessions.find((s) => s.id === self.started_from) : null;
  const started = v.sessions.filter((s) => (s.under || s.started_from) === record.id).sort((a, b) => (a.started || "").localeCompare(b.started || ""));
  const overOf = (s) => s.under || s.started_from || (typeof s.guest_of === "string" ? s.guest_of : null);
  const up = overOf(self);
  const beside = up ? v.sessions.filter((s) => s.archived && (s.id === up || overOf(s) === up)) : [];
  return { names: Object.fromEntries(namesNear(v.sessions, self)), workspaces: ws.of(self), others: others.map((s) => rowOf(s, ws)), from: from ? rowOf(from, ws) : null, started: started.map((s) => ({ ...rowOf(s, ws), ...(s.prs ? { prs: s.prs } : {}), ...(s.side_at ? { reply: sideReply(s) } : {}) })), ...(beside.length ? { beside: beside.map((s) => rowOf(s, ws)) } : {}) };
}
// A side thread's latest reply, for the thread it was sent from: what it shows under what you
// sent, and what Bring back sends that thread. Null until it has said something.
function sideReply(s) {
  const m = (s.last_messages || []).filter((x) => x.from === "agent" && !x.command && !x.file_id && x.text).at(-1);
  return m ? { text: m.text, at: m.at, ...(m.shape?.verdict ? { verdict: m.shape.verdict } : {}) } : null;
}
// Rows of the threads a request's person may see that `test` picks (side.ts's ROW): for a screen that lists threads
// the chrome has no row of (a page's or a group's archived ones).
export function rowsFor(req: Viewer, test, { talks = false } = {}) {
  const v = viewForReq(req);
  const ws = workspacesOf(v);
  return [...v.sessions, ...(talks ? v.talks || [] : [])].filter(test).map((s) => rowOf(s, ws));
}
