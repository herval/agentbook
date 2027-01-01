// What each flow's runs came to (plugin/shared/run-words.ts), for the Flows page: the last thing a flow found, in the
// flow's own words, how many runs since had nothing new, and what failed this week. Read by that page alone, when it opens
// and when a run starts or ends, and not sent with every page.
//
// Where a run says what it found:
// - code that keeps a dashboard: the version it wrote, and nothing new when it changed no widget;
// - code with no dashboard: its summary, and nothing new when that's what the last run that worked said;
// - an agent: what it posted on the feed for the flow, or how its thread's reply began: the verdict line, or else the
//   reply's first sentence;
// - a flow of several steps: its last step's result;
// - a job of an agent's own scheduler: the thread of its last run.
import type { FeedPost } from "../../plugin/shared/feed-posts.ts";
import { plainLine } from "../../plugin/shared/last-said.ts";
import type { PipelineCourse } from "../../plugin/shared/pipelines.ts";
import { isRuntimeId, RUNTIMES } from "../../plugin/shared/runtimes.ts";
import { saysNothing, sentence, whyFailed, without, withoutName, type FlowResult, type RunLine } from "../../plugin/shared/run-words.ts";
import { saidShort } from "../../plugin/shared/said.ts";
import type { Message, PageVersion, Routine, RoutineRun } from "../../plugin/shared/types.ts";
import { fail, ok, route } from "../core/http.ts";
import { allPosts, ownerOf, postRef } from "../core/refs.ts";
import { relay, state, store } from "../core/state.ts";
import type { PostRef } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { launchOf, outcome, routineOwner } from "./routines.ts";

// How far back a flow is read for the last thing it found, and how many of its runs an open row gets: an agent's runs
// are each a thread to read.
const BACK = 1000;
const SHOWN = { code: 200, agent: 60 };
const WEEK = 7 * 864e5;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

type Line = Omit<RunLine, "id" | "at">;
// What one read of the page goes through once, however many flows and runs it's for.
// `posts`: by the thread that posted, and by the flow it posted for.
type Read = { versions: Map<string, PageVersion>; posts: Map<string, FeedPost[]> };
export function reading(): Read {
  const versions = new Map<string, PageVersion>(), posts = new Map<string, FeedPost[]>();
  for (const v of state.page_versions) versions.set(`${v.page}@${v.v}`, v);
  for (const p of Object.values(state.feed_posts || {})) for (const key of new Set([p.by.post, p.routine?.id])) {
    if (key) posts.get(key)?.push(p) || posts.set(key, [p]);
  }
  return { versions, posts };
}

/* ---------- what a thread said ---------- */

const messagesOf = (D: Device, local: string): Message[] =>
  D.store.state.cold?.has(local) ? D.store.state.cold.on("messages", local) : D.store.state.messages.filter((m) => m.post === local);
// Not what its person wrote: what woke it goes on with the same run.
const wakes = (m: Message) => !!(m.hook || m.ping || m.goal || m.poll);
type Said = { text: string; pic?: string } | null;
const kept = new Map<string, { stamp: string; said: Said }>();
// What a thread said from a run's start until someone wrote there again, or the flow's next run did (`until`).
function saidIn(D: Device, local: string, from: string, until = ""): Said {
  const s = D.store.state.sessions[local];
  const key = JSON.stringify([D.id, local, from, until]);
  const stamp = `${s?.updated}/${!!s?.busy}`;
  const before = kept.get(key);
  if (before?.stamp === stamp) return before.said;
  const replies: Message[] = [];
  for (const m of messagesOf(D, local).filter((m) => m.at >= from && (!until || m.at < until)).sort((a, b) => a.at.localeCompare(b.at))) {
    if (m.from === "agent") replies.push(m);
    else if (replies.length && !wakes(m)) break;
  }
  const line = (m: Message) => String((m.shape as { verdict?: { line?: unknown } } | undefined)?.verdict?.line || "");
  const m = replies.findLast(line) || replies.findLast((x) => x.text);
  const text = m && (line(m) || sentence(plainLine(saidShort(m.text))));
  const file = m?.files?.findLast((f) => PICTURE.test(f.name));
  const pic = file && `/api/files/${encodeURIComponent(file.id)}`;
  const said = text ? { text, ...(pic ? { pic } : {}) } : null;
  if (kept.size > 5000) kept.clear();
  kept.set(key, { stamp, said });
  return said;
}
const found = (text: string, name: string, more: Partial<Line> = {}): Line =>
  saysNothing(text) ? { kind: "quiet", ...(more.post ? { post: more.post } : {}) } : { kind: "new", text: withoutName(text, name), ...more };

/* ---------- a run's line ---------- */

const agentName = (p: PostRef | null): string => {
  const kind = p?.agent?.kind;
  return isRuntimeId(kind) ? RUNTIMES[kind].name.replace(/^Claude .*/, "Claude") : "Claude";
};
const bad = (error: string | null | undefined, agent: string, post?: string): Line => {
  const why = whyFailed(error, agent);
  return { kind: why.missed ? "missed" : "failed", text: why.text, ...(post ? { post } : {}) };
};
// A flow of several steps, on the thread its steps report to.
function ofCourse(c: PipelineCourse, p: PostRef): Line {
  const post = p.id;
  if (c.status === "running") return { kind: "running", post };
  if (c.status === "waiting") return { kind: "needs", post };
  if (c.status === "failed") return bad(c.error || c.visits?.findLast((v) => v.error)?.error, agentName(p), post);
  if (c.status !== "succeeded") return { kind: "skipped", text: { stopped: "Stopped", rejected: "Rejected", replaced: "Replaced", skipped: "Skipped" }[c.status], post };
  const said = saidIn(p.D, p.local, p.s.started);
  return said ? found(said.text, c.name, { post, ...(said.pic ? { pic: said.pic } : {}) }) : { kind: "ran", text: "Completed", post };
}
function ofAgent(r: Routine, x: RoutineRun, next: string, read: Read): Line {
  const id = x.post || (x.lid && launchOf(x.lid)?.post);
  const p = id ? postRef(id) : null;
  if (!p) {
    const failed = x.lid && launchOf(x.lid)?.error;
    return failed ? bad(failed, "Claude") : { kind: "ran", text: "Thread deleted" };
  }
  const post = p.id;
  // Threads that took the run over from one whose agent couldn't go on.
  const { launches, sessions } = p.D.store.state;
  const stands = p.s.fallback ? Object.values(sessions).filter((s) => s.id === p.s.fallback!.post || (s.launch && launches[s.launch]?.over === p.local)).sort((a, b) => (b.started || "").localeCompare(a.started || "")).map((s) => s.id) : [];
  // A flow that goes on in a thread has its next run there too.
  const until = r.thread ? next : "";
  const told = [...new Set([post, ...stands.map((s) => relay.idOf(p.D, s)), r.id].flatMap((key) => read.posts.get(key) || []))]
    .filter((f) => f.created >= x.at && (!next || f.created < next) && (!f.routine || f.routine.id === r.id)).sort((a, b) => a.created.localeCompare(b.created)).at(-1);
  if (told) return found(told.title, r.name, { fpost: told.id, post, ...(told.images?.[0] ? { pic: told.images[0].url } : {}) });
  for (const local of [...stands, p.local]) {
    const said = saidIn(p.D, local, x.at, until);
    if (said) return found(said.text, r.name, { post, ...(said.pic ? { pic: said.pic } : {}) });
  }
  return [p.local, ...stands].some((s) => sessions[s]?.busy) ? { kind: "running", post } : { kind: "ran", text: "No reply", post };
}
function ofCode(r: Routine, x: RoutineRun, before: RoutineRun | undefined, read: Read): Line {
  const log = (x.log || "").trim();
  const last = log.split("\n").at(-1) || "";
  const quiet: Line = { kind: "quiet", ...(last && !last.startsWith("partial: ") ? { text: last.slice(0, 90) } : {}) };
  const own = x.summary || x.notable || "";
  if (x.page) {
    if (!x.changed?.length) return quiet;
    const { text, missing } = without(read.versions.get(`${x.page}@${x.version}`)?.summary || own || "Updated the dashboard", log);
    return { ...found(text, r.name), ...(missing ? { missing } : {}), page: x.page };
  }
  if (!own || own === (before && (before.summary || before.notable))) return quiet;
  const { text, missing } = without(own, log);
  return { ...found(text, r.name), ...(missing ? { missing } : {}) };
}
// `before`: the last run that worked before this one. `next`: the flow's next run.
export function lineOf(r: Routine, x: RoutineRun, before?: RoutineRun, next?: RoutineRun, read = reading()): RunLine {
  const at = { id: x.id, at: x.at };
  if (x.skipped) return { ...at, kind: "skipped", text: x.skipped.replace(/^its /, "the ") };
  const went = outcome(r.id, x);
  const course = went.post ? postRef(went.post) : null;
  if (course?.s.pipeline) return { ...at, ...ofCourse(course.s.pipeline, course) };
  if (x.pending) return { ...at, kind: "running" };
  if (!x.ok) {
    const id = x.post || (x.lid && launchOf(x.lid)?.post) || undefined;
    // Code runs an agent by its command, and says which: "claude: You've hit your monthly spend limit".
    return { ...at, ...bad(x.error, r.kind === "agent" ? agentName(id ? postRef(id) : null) : /\bcodex: /.test(x.error || "") ? "Codex" : "Claude", id) };
  }
  return { ...at, ...(r.kind === "agent" ? ofAgent(r, x, next?.at || "", read) : ofCode(r, x, before, read)) };
}

/* ---------- a flow's lines ---------- */

// A flow's runs, newest first: what's in memory, then what only the database has.
function* runsOf(r: Routine, recent: RoutineRun[]): Generator<RoutineRun> {
  yield* recent;
  const last = recent.at(-1);
  if (!last) return;
  let cursor = `${store.tables.runs.lastOrd()}/${last.at}/${last.id}`;
  while (cursor) {
    const page = store.tables.runs.page([r.id], cursor, 200);
    yield* page.runs;
    cursor = page.next;
  }
}
const worked = (x: RoutineRun) => x.ok && !x.skipped && !x.pending;
// The last run that worked before `x`, in the database.
export const workedBefore = (x: RoutineRun) => store.tables.runs.page([x.routine], `${store.tables.runs.lastOrd()}/${x.at}/${x.id}`).runs.find(worked);
function* linesOf(r: Routine, recent: RoutineRun[], read: Read): Generator<RunLine> {
  let next: RoutineRun | undefined;
  // Runs read so far with none that worked before them yet: failures in a row, as a rule.
  let held: RoutineRun[] = [];
  function* told(before?: RoutineRun) {
    for (const x of held) {
      yield lineOf(r, x, before, next, read);
      next = x;
    }
    held = [];
  }
  for (const x of runsOf(r, recent)) {
    if (worked(x) || held.length >= 200) yield* told(worked(x) ? x : undefined);
    held.push(x);
  }
  yield* told();
}
const OVER = new Set<RunLine["kind"]>(["new", "quiet", "failed", "missed", "ran"]);
// `total`: how many runs are kept.
export function resultOf(lines: Iterable<RunLine>, total: number, now = Date.now()): FlowResult {
  const out: FlowResult = { quiet: 0, runs: total };
  const since = new Date(now - WEEK).toISOString();
  let n = 0, after: string | undefined, skipped: RunLine | undefined;
  for (const x of lines) {
    if (++n > BACK || (out.result && x.at < since)) break;
    if (x.kind === "skipped") skipped ||= x;
    if (!OVER.has(x.kind)) continue;
    out.last ||= x;
    if (x.kind === "failed" && x.at >= since) {
      const w = (out.week ||= { n: 0, why: [], from: x.at, to: x.at, ...(after ? { since: after } : {}) });
      w.n++;
      w.from = x.at;
      if (!w.why.includes(x.text!)) w.why.unshift(x.text!);
    }
    if (x.kind !== "failed" && x.kind !== "missed") after = x.at;
    if (x.kind === "new") out.result ||= x;
    else if (x.kind === "quiet" && !out.result) out.quiet++;
  }
  // Every run was stopped or passed over.
  if (!out.last && skipped) out.last = skipped;
  return out;
}

const mineOf = (uid: string) => Object.values(state.routines).filter((r) => routineOwner(r) === uid);
function recentOf(ids: Set<string>): Map<string, RoutineRun[]> {
  const by = new Map<string, RoutineRun[]>();
  for (const x of state.routine_runs) if (ids.has(x.routine)) by.get(x.routine)?.push(x) || by.set(x.routine, [x]);
  for (const list of by.values()) list.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return by;
}
// The flows that are threads alone: a workspace's, and the jobs of an agent's own scheduler, by the key the page has.
const threadKey = (s: PostRef["s"], agent: string): string | null =>
  s.pipeline?.pipeline ? (s.pipeline.pipeline.startsWith("routine:") ? null : `pipeline:${s.pipeline.pipeline}`) : s.cron ? `job:${agent}/${s.cron.id}` : null;
function threadsOf(uid: string, only = ""): Map<string, PostRef[]> {
  const by = new Map<string, PostRef[]>();
  for (const p of allPosts((s, D) => !!(s.pipeline || s.cron) && ownerOf(D)?.id === uid)) {
    const key = threadKey(p.s, relay.idOf(p.D, p.s.agent));
    if (key && (!only || key === only)) by.get(key)?.push(p) || by.set(key, [p]);
  }
  for (const list of by.values()) list.sort((a, b) => (b.s.started || "").localeCompare(a.s.started || ""));
  return by;
}
function ofThread(p: PostRef): RunLine {
  const { s } = p;
  const at = { id: p.id, at: s.started };
  if (s.pipeline) return { ...at, id: s.pipeline.run || p.id, ...ofCourse(s.pipeline, p) };
  if (s.failed) return { ...at, ...bad(s.failed.text || s.failed.error, agentName(p), p.id) };
  const said = saidIn(p.D, p.local, s.started);
  // A scheduler of an agent's own keeps a run that had nothing to say to itself, and answers with the error of one that
  // couldn't start.
  if (!said) return { ...at, kind: s.busy ? "running" : "quiet", post: p.id };
  const error = /^Your request couldn['’]t be completed: (.+)/.exec(said.text)?.[1];
  return { ...at, ...(error ? bad(error, agentName(p), p.id) : found(said.text, s.cron?.name || "", { post: p.id, ...(said.pic ? { pic: said.pic } : {}) })) };
}
function* ofThreads(list: PostRef[]): Generator<RunLine> {
  for (const p of list) yield ofThread(p);
}

// Every flow of a person's that has run.
export function resultsOf(uid: string, read = reading()): Record<string, FlowResult> {
  store.checkpoint();
  const mine = mineOf(uid).filter((r) => !r.archived);
  const recent = recentOf(new Set(mine.map((r) => r.id)));
  const totals = store.tables.runs.counts();
  const flows: Record<string, FlowResult> = {};
  for (const r of mine) {
    const runs = recent.get(r.id);
    if (runs) flows[`rt:${r.id}`] = resultOf(linesOf(r, runs, read), totals.get(r.id) || runs.length);
  }
  for (const [key, list] of threadsOf(uid)) flows[key] = resultOf(ofThreads(list), list.length);
  return flows;
}

// Only the owner's: a run's thread is theirs, whoever sees the dashboard it's for.
route("GET", "/api/flow-results", (req, res, { query }) => {
  if (!req.user) return fail(res, 401, "Sign in first.");
  if (req.user.as) return fail(res, 403, "Only the owner can read flow results.");
  const read = reading();
  const flow = query.get("flow");
  // One flow's runs, newest first, for its open row.
  if (flow) {
    store.checkpoint();
    const r = flow.startsWith("rt:") && mineOf(req.user.id).find((r) => r.id === flow.slice(3));
    const lines = r ? linesOf(r, recentOf(new Set([r.id])).get(r.id) || [], read) : ofThreads(threadsOf(req.user.id, flow).get(flow) || []);
    const runs: RunLine[] = [];
    for (const x of lines) {
      if (runs.length >= (r && r.kind === "code" ? SHOWN.code : SHOWN.agent)) break;
      runs.push(x);
    }
    return ok(res, { runs });
  }
  ok(res, { flows: resultsOf(req.user.id, read) });
});
