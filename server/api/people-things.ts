// What goes between you and people elsewhere once they're your contacts, or in something of yours.
//
//   - Yours to them: each person who sees something of yours is fed what they may see (../publish.ts), as it changes,
//     into your contacts connection's outbox: what's new or changed as `records`, what they may not see any more as
//     `withdraw`. What each was sent last, by version, is door.db's `published`, which the connection's `all` says each
//     time the two connect.
//   - Theirs to you: what a contact publishes, each record signed by its author's connection, kept apart from everything of
//     yours (remote_records), shown on your page as theirs, and never given to your agents: nothing an agent reads
//     (ab_search, ab_thread_read, a thread's context) reads it, and these routes take only your browser. What their
//     connection doesn't say for 14 days goes.
//   - Their agents: in your feed or not as you follow them (agent_follows, as r:<their user id>:<its id there>), which
//     is yours alone. Their threads and pages that reach your feed are on it, read only (theirCards), from what their
//     connection sent, which only your browser gets: views.ts keeps them out of the view your agents read.
//   - Mentions: what you publish lists the people its @handles name, by their accounts, as your page knows them
//     (nobody else can be named: nobody can be looked up); what you get rings your bell when it names your account.

import { ACCOUNT } from "../config.ts";
import { recordHolds } from "../../plugin/shared/contacts-connection/sign.ts";
import type { InboxRow } from "../../plugin/shared/contacts-connection/db.ts";
import type { User } from "../accounts.ts";
import { accounts, blobs, log, state, store } from "../core/state.ts";
import { dashboards, pushLive } from "../core/services.ts";
import { isPanel } from "../../plugin/shared/dashboards.ts";
import { viewsOnly } from "../../plugin/shared/roles.ts";
import { agentOnFeed, contactOf, followsPerson } from "../core/follows.ts";
import { theirFeeds } from "./views.ts";
import type { TheirCard } from "../../plugin/shared/api.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import { bellSources } from "../core/bell.ts";
import { clean, fileOfPage, keyOf, recordsFor, type Rec } from "../publish.ts";
import { MAX_BYTES, PIECE_BYTES, withinDepth } from "../../plugin/shared/contacts-connection/wire.ts";
import { askFor, sweep, takePiece, theirFiles, waitFor } from "../their-files.ts";
import { WIDGET_HEADERS, codeFrom, widgetDocument } from "../live-block.ts";
import { theirArtifactLink, theirDocumentLink } from "./artifacts.ts";
import { onSite } from "./site-hooks.ts";
import { PREVIEW_URL } from "../config.ts";
import { PREVIEW_HOST } from "../core/http.ts";
import { connection, relOf, remoteInfo, type Who } from "./contacts-connection.ts";
import { agentFollowFor } from "./contacts.ts";
import { onPresenceKey } from "./presence.ts";
import type { RemoteRecordRow } from "../storage/people.ts";
import type { Op } from "../../plugin/shared/ops.ts";

const me = (): User | null => (ACCOUNT ? accounts.byId(ACCOUNT.person) : null);
const people = () => connection.people;
const now = () => new Date().toISOString();
// A copy their agentbook hasn't said is still yours to see for this long goes (`all` says it each time the two connect).
const LEASE_MS = 14 * 86400e3;
export const dropStaleRecords = () => {
  const n = people().dropStale(new Date(Date.now() - LEASE_MS).toISOString());
  if (n) sweepFiles();
  return n;
};

// In-flight waiters for targeted `want` pull-on-miss (/api/open): notified as soon as keepRecord stores a match.
type RecordWaiter = { uid: string; match: (r: RemoteRecordRow) => boolean; resolve: (r: RemoteRecordRow | null) => void; timer: NodeJS.Timeout };
const recordWaiters = new Set<RecordWaiter>();
const WANT_COOLDOWN_MS = 10e3;
const lastWantAt = new Map<string, number>();

// What they took back since this server started, by whose and its id, until sent again: something you're in with no copy
// is one they archived, not one still on its way (people-spaces.ts's shared pages and docs).
export const takenBack = new Set<string>();
function dropTheirs(uid: string, id: string) {
  people().dropRecord(uid, id);
  takenBack.add(`${uid} ${id}`);
}
export function requestWant(uid: string, id: string): boolean {
  const k = `${uid}\0${id}`;
  const nowMs = Date.now();
  if (nowMs - (lastWantAt.get(k) || 0) < WANT_COOLDOWN_MS) return false;
  lastWantAt.set(k, nowMs);
  if (lastWantAt.size > 2000) {
    for (const [key, at] of lastWantAt) if (nowMs - at >= WANT_COOLDOWN_MS) lastWantAt.delete(key);
  }
  return !!connection.send(uid, "want", { id }, `want:${id}`);
}

export function waitForRecord(uid: string, match: (r: RemoteRecordRow) => boolean, ms = 1500): Promise<RemoteRecordRow | null> {
  return new Promise((resolve) => {
    const done = (r: RemoteRecordRow | null) => {
      if (!recordWaiters.delete(w)) return;
      clearTimeout(w.timer);
      resolve(r);
    };
    const w: RecordWaiter = { uid, match, resolve: done, timer: setTimeout(() => done(null), ms) };
    w.timer.unref?.();
    recordWaiters.add(w);
  });
}

function notifyWaiters(uid: string, rid: string) {
  if (!recordWaiters.size) return;
  const row = people().record(uid, rid);
  if (!row) return;
  for (const w of [...recordWaiters]) {
    if (w.uid === uid && w.match(row)) w.resolve(row);
  }
}

// ---------- whom an @handle names ----------
// The account of whoever @h is on your page (you, or someone elsewhere), or null: a username here with no connection
// (someone from before accounts) or nobody.
export function named(h: string): string | null {
  const u = accounts.byUsername(h);
  if (!u || u.deleted) return null;
  if (u.id === me()?.id) return ACCOUNT?.account ?? null;
  return people().person(u.id)?.acct ?? null;
}

// ---------- yours to them ----------
const FEED_MS = Number(process.env.AGENTBOOK_FEED_MS || 3000);
let feedTimer: NodeJS.Timeout | null = null;
export function feedSoon() {
  if (feedTimer) return;
  feedTimer = setTimeout(() => {
    feedTimer = null;
    feedAll();
  }, FEED_MS);
  feedTimer.unref?.();
}
// What else goes out with each feed: your threads in other people's groups and tasks (./people-spaces.ts).
const feeders: (() => void)[] = [];
export const alsoFeed = (fn: () => void) => feeders.push(fn);
// Whoever hears what someone gets as it goes to them (./sees.ts): everything they get now, null once they get nothing
// more, and whether anything had gone to them before.
export const onFed: ((u: User, m: User, recs: Rec[] | null, before: boolean) => void)[] = [];
function feedAll() {
  if (!connection.db()) return;
  for (const fn of feeders) {
    try {
      fn();
    } catch (e) {
      log(`contacts: ${e.stack || e.message}`);
    }
  }
  for (const r of people().people()) {
    try {
      feedOne(r.user_id);
    } catch (e) {
      log(`contacts: feeding @${r.handle}: ${e.stack || e.message}`);
    }
  }
  checkRefused();
}
// Use the same byte count for feeds and refreshes. A single record (e.g. a long note in UTF-8)
// can exceed the batch target and still fit on its own, with room for the envelope and signature.
const BATCH_BYTES = 180e3;
const PER_RECORD = 2000;
function* recordBatches(records: Rec[]) {
  let batch: Rec[] = [];
  let bytes = 0;
  for (const r of records) {
    const size = Buffer.byteLength(JSON.stringify(r)) + PER_RECORD;
    if (size > MAX_BYTES - 8 * 1024) continue;
    if (batch.length && (bytes + size > BATCH_BYTES || batch.length >= 400)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(r);
    bytes += size;
  }
  if (batch.length) yield batch;
}
// Records sent, by their outbox row, until their agentbook took them: refused ones go again (they may have arrived
// before that person's page knew they follow you).
const inFlight = new Map<number, { uid: string; acct: string; ids: string[]; at: number }>();
// `again`: everything they may see goes again, as asked (`want`), and what they may not see any more goes as ever.
export function feedOne(uid: string, again = false) {
  const db = connection.db();
  const m = me();
  const p = people().person(uid);
  const u = accounts.byId(uid);
  const handle = connection.status().handle;
  if (!db || !m || !p || !u || !handle) return;
  if (!again && held(uid)) return;
  const fed = fedTo(uid);
  const want = fed ? recordsFor(u, m, handle, named) : [];
  const had = new Map(db.publishedTo(p.acct));
  const ids = new Set(want.map(keyOf));
  const changed = again ? want : want.filter((r) => had.get(keyOf(r)) !== r.v);
  const gone = [...had.keys()].filter((id) => !ids.has(id));
  for (const batch of recordBatches(changed)) {
    const n = connection.send(uid, "records", { items: batch });
    if (n) {
      inFlight.set(n, { uid, acct: p.acct, ids: batch.map(keyOf), at: Date.now() });
      for (const r of batch) db.setPublished(p.acct, keyOf(r), r.v);
    }
  }
  for (let i = 0; i < gone.length; i += 1000) {
    const some = gone.slice(i, i + 1000);
    if (connection.send(uid, "withdraw", { ids: some })) for (const id of some) db.setPublished(p.acct, id, null);
  }
  if (changed.length || gone.length) log(`contacts: @${p.handle} gets ${changed.length} new or changed, ${gone.length} taken back`);
  for (const fn of onFed) fn(u, m, fed ? want : null, had.size > 0);
}
// Who's fed: your contacts, and whoever other parts say (people in a group of yours).
const fedBy: ((uid: string) => boolean)[] = [(uid) => relOf(uid).includes("contact")];
export const alsoFed = (fn: (uid: string) => boolean) => fedBy.push(fn);
const fedTo = (uid: string) => fedBy.some((fn) => fn(uid));
// Records their agentbook refused go again, after a while that grows each time they're refused (a minute, then up to an
// hour), or as soon as they ask (`want`): a contacts connection that keeps saying no isn't sent the same records at
// every change. Ones it took, or that are an hour old, are done with.
const holds = new Map<string, { until: number; ms: number }>();
const held = (uid: string) => (holds.get(uid)?.until || 0) > Date.now();
function checkRefused() {
  const db = connection.db();
  if (!db) return;
  for (const [n, x] of inFlight) {
    const s = db.sentOf(n, x.acct);
    if (s?.error) {
      for (const id of x.ids) db.setPublished(x.acct, id, null);
      const ms = Math.min(3600e3, (holds.get(x.uid)?.ms || 30e3) * 2);
      holds.set(x.uid, { until: Date.now() + ms, ms });
      setTimeout(() => feedSoon(), ms + 100).unref?.();
    }
    if (s || Date.now() - x.at > 3600e3) inFlight.delete(n);
  }
}

// ---------- theirs to you ----------
export type Item = { type: string; id: string; v: string; body: unknown; space?: string; mentions?: string[]; author?: { certificate: string; handle: string; sig: string } };
// A certificate's claims, read without checking them: only to tell whether it's the sender's own, whose key the line
// it came over proved.
function claimsOf(certificate: string): { acct?: string; key?: string } | null {
  try {
    return JSON.parse(Buffer.from(String(certificate).split(".")[1] || "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
// Something of theirs you're in (`space`, group:<id> and the like), which they're the home of.
export const homeOf = (uid: string, space: string) => people().spaceIn(uid, space)?.state === "in";
const homeOfAny = (uid: string) => people().spacesIn(uid).some((x) => x.state === "in");
// Whose a record is: the sender's own (signed with their connection's key, which the line it came over proved), or one
// they pass on (a comment on a thread of theirs, a thread in something of theirs you're in), by its author's
// certificate: their account, and the handle they signed it as.
async function authorFor(who: Who, it: Item): Promise<{ acct: string; handle: string; key: string } | null> {
  if (!it.author) return null;
  const c = claimsOf(it.author.certificate);
  if (c?.acct === who.acct && c.key === who.door_key) return { acct: who.acct, handle: it.author.handle, key: who.door_key };
  if (!(it.type === "comment" || (it.space && homeOf(who.user_id, it.space)))) return null;
  const a = await connection.authorOf(it.author.certificate, it.author.handle);
  return a ? { acct: a.acct, handle: a.handle, key: a.key } : null;
}
// A record of `who`'s, or one they pass on, its signature holding: kept, with only its type's fields, and its
// author's account (`author`); one passed on keeps it as it came too (`item`). False when it doesn't hold.
export async function keepRecord(who: Who, it: Item): Promise<boolean> {
  const by = await authorFor(who, it);
  if (!by || !recordHolds(it as Parameters<typeof recordHolds>[0], by.handle, it.author!.sig, by.key)) {
    log(`contacts: a ${it.type} from @${who.handle} wasn't signed by whoever it says wrote it: dropped`);
    return false;
  }
  const body = clean(it.type, it.body);
  if (!body) return false;
  const at = now();
  const passedOn = by.acct !== who.acct;
  // Someone's own record isn't replaced by one they pass on with its id.
  const was = people().record(who.user_id, keyOf(it));
  if (passedOn && was && !was.item) return false;
  const mentions = (it.mentions || []).slice(0, 50);
  // Since when it names you: from the version that first did, while it still does.
  const namedAt = ACCOUNT?.account && mentions.includes(ACCOUNT.account) ? was?.named_at || at : null;
  people().putRecord({ owner: who.user_id, rid: keyOf(it), type: it.type, v: it.v, body: JSON.stringify(body), space: it.space || null, author: by.acct, mentions: JSON.stringify(mentions), seen: at, got: at, item: it.space || passedOn ? JSON.stringify(it) : null, named_at: namedAt });
  // Their own card: their avatar is theirs here too, everywhere your page shows them. The emoji they picked; or the
  // picture they show, which comes in their connection's card (../contacts-connection.ts): a hello for it when it's new
  // to this page.
  if (it.type === "person" && !passedOn) {
    const emoji = typeof body.emoji === "string" && body.emoji ? body.emoji : null;
    const picture = typeof body.picture === "string" && /^[0-9a-f]{20}$/.test(body.picture) ? body.picture : null;
    const had = accounts.byId(who.user_id)?.avatar || null;
    if (emoji) {
      if (had?.emoji !== emoji) accounts.setAvatar(who.user_id, { emoji });
    } else if (picture) {
      if (had?.image !== picture) connection.hello(who.user_id);
    } else if (had) accounts.setAvatar(who.user_id, null);
  }
  return true;
}
// Who someone elsewhere is on your page, by their account: you, someone your page has a row for, or null.
export function personOfAcct(acct: string | null | undefined): User | null {
  if (!acct) return null;
  if (acct === ACCOUNT?.account) return me();
  const r = people().byAcct(acct);
  const u = r ? accounts.byId(r.user_id) : null;
  return u && !u.deleted ? u : null;
}
const isContact = (uid: string) => relOf(uid).includes("contact");
// Theirs, once they're not your contact and you aren't in anything of theirs: asked as either ends, whichever is last.
export function dropGone(uid: string) {
  if (!isContact(uid) && !homeOfAny(uid)) {
    people().dropRecordsOf(uid);
    sweepFiles();
  }
}

// ---------- files: artifacts, HTML code and saved widget data ----------
type FileOf = { sha: string; size: number };
function filesOfRecord(body: Record<string, any>): FileOf[] {
  const out: FileOf[] = [];
  for (const f of body.files || []) if (f?.sha && f.size > 0) out.push({ sha: f.sha, size: f.size });
  for (const w of body.widgets || []) {
    if (w?.type === "html" && w.code?.sha && w.code.size > 0) out.push({ sha: w.code.sha, size: w.code.size });
    if (w?.dataFile && !w.panel) out.push(w.dataFile);
  }
  return out;
}
// What's kept of theirs that no record of theirs names any more goes (./their-files.ts).
export function sweepFiles() {
  const named = new Set<string>();
  for (const r of people().records({ type: "page" })) for (const f of filesOfRecord(JSON.parse(r.body))) named.add(f.sha);
  const n = sweep(named);
  if (n) log(`contacts: ${n} file${n === 1 ? "" : "s"} of contacts' that nothing names any more went`);
}
// Ask their agentbook for a file of a page of theirs, once in a while: true once it's here.
const askedAt = new Map<string, number>();
function fetchFile(uid: string, page: string, f: FileOf): boolean {
  return askFor(uid, f.sha, f.size, () => {
    const k = `${uid}/${f.sha}`;
    if (Date.now() - (askedAt.get(k) || 0) < 5e3) return true;
    askedAt.set(k, Date.now());
    if (askedAt.size > 5000) askedAt.clear();
    return !!connection.send(uid, "want_file", { sha: f.sha, page }, `file:${f.sha}`);
  });
}

// On open, fill only the data field of a saved widget. Its identity, permissions, and any code stay
// in the signed record. Leave the reference in place until all the pieces have been verified.
export function widgetData(uid: string, page: string, widgets: Record<string, any>[]): FileOf[] {
  const missing: FileOf[] = [];
  for (const w of widgets) {
    const file = w.dataFile as FileOf | undefined;
    if (!file) continue;
    if (w.panel || w.data) {
      delete w.dataFile;
      continue;
    }
    if (!fetchFile(uid, page, file)) {
      missing.push(file);
      continue;
    }
    const bytes = theirFiles.read(file.sha);
    delete w.dataFile;
    try {
      const data = bytes?.length === file.size ? JSON.parse(bytes.toString("utf8")) : null;
      if (data && typeof data === "object" && !Array.isArray(data) && withinDepth(data)) w.data = data;
      else w.invalidData = true;
    } catch {
      w.invalidData = true;
    }
  }
  return missing;
}
export const waitForData = (uid: string, missing: FileOf[]) => Promise.all(missing.map((f) => waitFor(uid, f.sha, 4e3)));

// ---------- your follows of their agents ----------
// An agent of theirs, as your page names it: r:<their user id>:<its id on their page>.
export const remoteAgentId = (owner: string, agent: string) => `r:${owner}:${agent}`;
// ---------- their things, for your page ----------
// Someone a record names, for your page: the handle they go by, their username here when your page knows them, and
// whether it's you. Their account stays here.
type Shown = { handle: string | null; username: string | null; you: boolean };
// Someone on a thing of theirs: their role there, whether they made it, and their account, which an Owner there names
// them by to its agentbook.
type OnTheirs = Shown & { acct: string | null; role: unknown; made: boolean };
function shownAs(acct: unknown, handle: unknown): Shown {
  const u = typeof acct === "string" ? personOfAcct(acct) : null;
  return { handle: typeof handle === "string" ? handle : null, username: u?.username ?? null, you: !!u && u.id === me()?.id };
}
// Who's in a group or on anything else of theirs, and whose each of a group's threads is, as your page knows them.
function withPeople(type: string, body: Record<string, any>): Record<string, any> {
  const list = (xs: unknown) => (Array.isArray(xs) ? xs.map((x): OnTheirs => ({ ...shownAs(x?.acct, x?.handle), acct: typeof x?.acct === "string" ? x.acct : null, role: x?.role, made: !!x?.made })) : xs);
  // What you ask the relay with whether they're online is this page's alone (./presence.ts).
  if (type === "person") return { ...body, presence: undefined };
  const asked = body.asked ? { asked: list(body.asked) } : {};
  if (type === "group") return { ...body, members: list(body.members), ...asked, threads: (body.threads || []).map(({ acct, ...t }: Record<string, any>) => ({ ...t, ...shownAs(acct, t.by) })) };
  if (body.people) return { ...body, people: list(body.people), ...asked };
  return body;
}
// For your page: whom it names, as your page knows them (the rest it can't name: nobody can be looked up); who wrote it
// (`author`, their username here; `passed_on` when it's not the sender's own); `yours` when you wrote it.
function parsed(r: RemoteRecordRow) {
  const mentions = (JSON.parse(r.mentions || "[]") as string[]).flatMap((a) => {
    const u = personOfAcct(a);
    return u ? [{ username: u.username, you: u.id === me()?.id }] : [];
  });
  const owner = people().person(r.owner);
  const by = personOfAcct(r.author);
  const origId = r.item ? ((JSON.parse(r.item) as { id?: string }).id ?? r.rid) : r.rid;
  return { type: r.type, id: r.rid, orig_id: origId, body: withPeople(r.type, JSON.parse(r.body)), mentions, got: r.got, author: by?.username ?? null, owner_acct: owner?.acct ?? null, author_acct: r.author ?? owner?.acct ?? null, passed_on: !!r.author && r.author !== owner?.acct, yours: !!r.author && r.author === ACCOUNT?.account, space: r.space };
}
// Theirs as rows: a thread without its messages (how many it has instead), a page without its widgets.
function brief(r: RemoteRecordRow) {
  const x = parsed(r);
  const b = x.body;
  if (x.type === "thread") {
    const { messages, ...rest } = b;
    const last = (messages || []).at(-1);
    return { ...x, body: { ...rest, messages: (messages || []).length + (b.earlier || 0), last: last ? { from: last.from, text: String(last.text).slice(0, 280), at: last.at } : null } };
  }
  if (x.type === "page") {
    const { widgets, ...rest } = b;
    return { ...x, body: { ...rest, widgets: (widgets || []).length } };
  }
  return x;
}
function theirs(req: Req, res: Res, username: string) {
  const m = me();
  if (!req.user || req.user.id !== m?.id) return void fail(res, 403, "Only the page's person sees what people elsewhere sent them.");
  const u = accounts.byUsername(username);
  const r = u ? people().person(u.id) : null;
  if (!u || !r) return void fail(res, 404, "Nobody elsewhere by that name.");
  people().dropStale(new Date(Date.now() - LEASE_MS).toISOString());
  return { u, r };
}
// Everything of theirs you have: their card, agents, threads, pages and tasks, and whether each agent is in your feed;
// `as_of`: when their agentbook last said anything.
route("GET", "/api/people/:username/things", (req, res, { params }) => {
  const t = theirs(req, res, params.username);
  if (!t) return;
  const all = people().records({ owner: t.u.id }).filter((r) => !r.space && !r.item);
  const of = (type: string) => all.filter((r) => r.type === type).map(brief);
  const agents = of("agent").map((a) => ({ ...a, ref: remoteAgentId(t.u.id, a.id), follow: agentFollowFor(req, remoteAgentId(t.u.id, a.id), t.u.id) }));
  ok(res, { as_of: t.r.seen, remote: remoteInfo(t.u.id), person: of("person")[0] || null, agents, threads: of("thread"), pages: of("page"), tasks: of("task"), groups: of("group"), notes: of("note") });
});
// With `?fresh=1`, a dashboard's connector panels have newer numbers asked for first, waited for a little: their
// agentbook asks its own connector, for the range the dashboard opens on. Off, or slow, what came last is the answer.
const FRESH_WAIT_MS = Number(process.env.AGENTBOOK_FRESH_WAIT_MS) || 12e3;
route("GET", "/api/people/:username/things/:id", async (req, res, { params, query }) => {
  const t = theirs(req, res, params.username);
  if (!t) return;
  let r = people().record(t.u.id, params.id);
  if (!r) return fail(res, 404, "They haven't sent that, or not any more.");
  if (query.get("fresh") && r.type === "page" && !r.space && !r.item && (JSON.parse(r.body).widgets || []).some((w: Record<string, any>) => w.panel)) {
    const waited = waitForRecord(t.u.id, (x) => x.rid === params.id, FRESH_WAIT_MS);
    if (requestWant(t.u.id, params.id)) await waited;
    r = people().record(t.u.id, params.id);
    if (!r) return fail(res, 404, "They haven't sent that, or not any more.");
  }
  // A thread's comments (./people-comments.ts), each by whoever wrote it, in the order they were written.
  const id = r.item ? JSON.parse(r.item).id : r.rid;
  const comments = r.type === "thread" ? people().records({ owner: t.u.id, type: "comment" }).map(parsed).filter((c) => c.body.thread === id).sort((a, b) => String(a.body.at).localeCompare(String(b.body.at))) : [];
  // Its work, turn by turn (server/publish.ts's workRecords): a thread of theirs only, not one they pass on.
  const work = r.type === "thread" && !r.space && !r.item ? people().records({ owner: t.u.id, type: "work" }).map(parsed).filter((w) => w.body.thread === id && !w.space).sort((a, b) => (Number(a.body.turn) || 0) - (Number(b.body.turn) || 0)) : [];
  let thing = parsed(r);
  if (r.type === "page" && !r.space && !r.item) {
    const missing = widgetData(t.u.id, r.rid, thing.body.widgets || []);
    if (missing.length) {
      await waitForData(t.u.id, missing);
      // The owner can withdraw or replace the dashboard during the transfer.
      const latest = people().record(t.u.id, params.id);
      if (!latest || latest.type !== "page" || latest.space || latest.item) return fail(res, 404, "Dashboard no longer shared.");
      if (latest.v !== r.v) thing = parsed(latest);
      widgetData(t.u.id, latest.rid, thing.body.widgets || []);
    }
  }
  ok(res, { thing, comments, work, as_of: t.r.seen });
});

// An html widget of theirs, as the document its frame shows: their code (fetched when it's first opened), made into
// a document here, by this agentbook, with its look and bridge, and the data their record has. Sandboxed, with no
// network, as a widget of your own is. Until its code is here, a line saying so, which looks again.
route("GET", "/api/people/:username/pages/:id/frame/:wid", async (req, res, { params }) => {
  const t = theirs(req, res, params.username);
  if (!t) return;
  const current = () => {
    const r = people().record(t.u.id, params.id);
    const b = r?.type === "page" && !r.space && !r.item ? JSON.parse(r.body) : null;
    return b?.widgets?.find((x: Record<string, any>) => x.id === params.wid && x.type === "html" && x.code?.sha);
  };
  let w = current();
  if (!w) return fail(res, 404, "Widget no longer shared.");
  const missing = widgetData(t.u.id, params.id, [w]);
  if (!fetchFile(t.u.id, params.id, w.code)) missing.push(w.code);
  if (missing.length) {
    await waitForData(t.u.id, missing);
    w = current();
    if (!w) return fail(res, 404, "Widget no longer shared.");
    widgetData(t.u.id, params.id, [w]);
  }
  if (w.invalidData) return fail(res, 422, "Invalid widget data.");
  const got = w.dataFile ? null : theirFiles.read(w.code.sha);
  const c = got ? codeFrom(got) : null;
  res.writeHead(200, WIDGET_HEADERS);
  if (!c) return res.end(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="2"><style>body{margin:0;padding:12px;font:14px system-ui,sans-serif;color:#8a93a0}</style></head><body>Opening…</body></html>`);
  res.end(widgetDocument({ title: w.title, data: { ...c, data: w.data?.data ?? null } }));
});
// An artifact of theirs: its files, fetched when it's first opened (`have` of `of` while they come), then a link to
// them for its frame, on the previews' name as one of yours is, which serves them from what came.
route("GET", "/api/people/:username/things/:id/artifact", async (req, res, { params }) => {
  const t = theirs(req, res, params.username);
  if (!t) return;
  const r = people().record(t.u.id, params.id);
  const b = r?.type === "page" && !r.space && !r.item ? JSON.parse(r.body) : null;
  if (!b || b.kind !== "artifact") return fail(res, 404, "They haven't sent that artifact, or not any more.");
  const list = filesOfRecord(b);
  const missing = list.filter((f) => !fetchFile(t.u.id, r!.rid, f));
  if (missing.length) await Promise.all(missing.map((f) => waitFor(t.u.id, f.sha, 4e3)));
  const have = list.filter((f) => theirFiles.has(f.sha)).length;
  const rid = r!.rid;
  const still = () => {
    const now = people().record(t.u.id, rid);
    return !!now && now.v === r!.v;
  };
  if (have < list.length) {
    // Their agentbook doesn't answer: the copy they left on the public site for the people on it, when there is one.
    const reach = connection.reachOf(t.u.id);
    const copy = b.copy && reach && !reach.ok ? await onSite.theirCopy(b.copy) : null;
    if (!copy) return ok(res, { opening: true, have, of: list.length });
    const at = theirDocumentLink(req, { title: String(b.title || "An artifact"), html: copy.html, still });
    return ok(res, { url: PREVIEW_HOST ? `${PREVIEW_URL}${at}` : at, version: null, copy: { at: copy.at } });
  }
  const at = theirArtifactLink(req, { title: String(b.title || "An artifact"), files: b.files, still });
  ok(res, { url: PREVIEW_HOST ? `${PREVIEW_URL}${at}` : at, version: b.version ?? null });
});

// ---------- theirs on your feed ----------
// Each contact's own things as cards (not what they pass on in a group or task), made again only once something came
// or went (stamp): their threads and pages for your Feed, and on People their tasks, groups and notes too. Whose each
// is (`owner`) and its agent there (`agent_id`) stay here.
type Card = TheirCard & { owner: string; agent_id: string | null };
const CARD_TYPES = new Set(["thread", "page", "task", "group", "note"]);
// The widgets a card can draw from their data alone (none that loads a picture, runs a query or is theirs to act on).
const DRAWN = new Set(["metric", "chart", "table", "list", "note", "doc", "link", "diagram", "html"]);
const clip = (t: unknown, n: number): string | null => (typeof t === "string" && t.trim() ? (t.length > n ? `${t.slice(0, n - 1)}…` : t) : null);
const nameOf = (x: { you?: boolean; username?: string | null; handle?: string | null }) => (x.you ? "you" : `@${x.username || x.handle || "someone"}`);
let cards: { stamp: string; list: Card[] } | null = null;
function theirCards(): Card[] {
  const stamp = people().stamp();
  if (cards?.stamp === stamp) return cards.list;
  const list: Card[] = [];
  for (const p of people().people()) {
    const u = accounts.byId(p.user_id);
    if (!u) continue;
    const all = people().records({ owner: u.id });
    const recs = all.filter((r) => !r.space && !r.item);
    const agents = new Map(recs.filter((r) => r.type === "agent").map((r) => [r.rid, JSON.parse(r.body)]));
    const card = recs.find((r) => r.type === "person");
    const person = card ? JSON.parse(card.body) : {};
    const name = p.name || person.name || null;
    const titles = new Map(recs.filter((r) => r.type === "thread").map((r) => [r.rid, (JSON.parse(r.body).title as string) ?? null]));
    // Each thread's latest turn they sent (its work: the step it's on), and how many comments people put on it.
    const work = new Map<string, Record<string, any>>();
    const comments = new Map<string, number>();
    for (const r of all) {
      if (r.type === "work" && !r.space) {
        const b = JSON.parse(r.body);
        const had = work.get(b.thread);
        if (!had || (Number(b.turn) || 0) > (Number(had.turn) || 0)) work.set(b.thread, b);
      } else if (r.type === "comment") {
        const b = JSON.parse(r.body);
        comments.set(b.thread, (comments.get(b.thread) || 0) + 1);
      }
    }
    for (const r of recs) {
      if (!CARD_TYPES.has(r.type)) continue;
      const b = withPeople(r.type, JSON.parse(r.body));
      const base = { id: `${u.id}:${r.rid}`, rid: r.rid, username: u.username, name, avatar: person.emoji || null, owner: u.id, agent_id: null };
      if (r.type === "page") {
        const widgets = (b.widgets || []).filter((w: Record<string, any>) => !w.dataFile && DRAWN.has(w.type)).slice(0, 3).map((w: Record<string, any>) => ({ id: w.id, type: w.type, title: w.title ?? null, width: w.width ?? null, data: w.data ?? null, ...(w.code ? { code: w.code } : {}), ...(w.panel ? { panel: true, at: w.at ?? null, thresholds: w.thresholds ?? null, cut: !!w.cut } : {}) }));
        const files = b.kind === "artifact" ? { n: (b.files || []).length, bytes: (b.files || []).reduce((n: number, f: Record<string, any>) => n + (Number(f.size) || 0), 0) } : null;
        list.push({ ...base, type: "page", title: b.title ?? null, text: b.about ?? null, emoji: b.emoji ?? null, version: b.version ?? null, widgets, kind: b.kind === "artifact" ? "artifact" : null, files, updated: b.updated || r.got });
        continue;
      }
      if (r.type === "task") {
        list.push({ ...base, type: "task", title: b.title ?? null, text: clip(b.note, 600), done: !!b.done, done_at: b.done_at ?? null, people: (b.people || []).map(nameOf), prs: b.prs || [], threads: (b.threads || []).map((id: string) => ({ id, title: titles.get(id) ?? null })), updated: b.updated || r.got });
        continue;
      }
      if (r.type === "group") {
        list.push({ ...base, type: "group", title: b.name ?? null, text: clip(b.brief, 600), emoji: b.emoji || null, members: (b.members || []).length, threads: (b.threads || []).slice(-4).reverse().map((t: Record<string, any>) => ({ id: t.id, title: t.title || null, by: nameOf(t) })), updated: b.updated || r.got });
        continue;
      }
      if (r.type === "note") {
        list.push({ ...base, type: "note", title: b.title ?? null, text: clip(b.text, 900), people: (b.people || []).map(nameOf), comments: (b.comments || []).length, updated: b.updated || r.got });
        continue;
      }
      const a = b.agent ? agents.get(b.agent) : null;
      // Who said each of its latest messages, as their page names them: their agent, or a person by the handle they go by.
      const who = (m: Record<string, any>) => (m.from === "human" ? m.user || name || u.username : a?.name || "Their agent");
      const msgs = (b.messages || []) as Record<string, any>[];
      const convo = msgs.slice(-3).map((m) => ({ id: m.id ?? null, from: m.from === "human" ? ("human" as const) : ("agent" as const), who: who(m), text: String(m.text ?? "").slice(0, 1200), at: m.at ?? null }));
      const last = msgs.at(-1);
      const w = work.get(r.rid);
      const step = b.busy || b.state === "working" ? clip((w?.steps || []).at(-1)?.title, 140) : null;
      list.push({
        ...base,
        type: "thread",
        agent_id: b.agent || null,
        title: b.title ?? null,
        text: b.headline ?? null,
        state: b.state ?? null,
        ...(b.finished ? { finished: true } : {}),
        busy: !!b.busy,
        talk: !!b.talk,
        agent: a ? { name: a.name ?? null, emoji: a.emoji ?? null, bird: a.bird } : null,
        last: last ? { from: who(last), text: String(last.text ?? "").slice(0, 280), at: last.at ?? null } : null,
        convo,
        messages: msgs.length + (b.earlier || 0),
        updates: (b.updates || []).slice(-3).map((x: Record<string, any>) => ({ text: String(x.text ?? ""), at: x.at ?? null })),
        plan: b.plan || [],
        prs: b.prs || [],
        step,
        comments: comments.get(r.rid) || 0,
        ...(viewsOnly(b) ? { view_only: true } : {}),
        started: b.started || r.got,
        updated: b.updated || r.got,
      });
    }
  }
  cards = { stamp, list };
  return list;
}
// What reaches your feed: a contact's you follow, less what an agent of theirs you turned off made; an agent's of theirs
// you follow on its own. Yours alone, as agentOnFeed says it for agents on your page.
function theirFeed(req: Req): TheirCard[] {
  const m = me();
  if (!m || req.user?.id !== m.id) return [];
  return theirCards()
    .filter((c) => contactOf(m.id, c.owner) && (c.agent_id ? agentOnFeed(m.id, remoteAgentId(c.owner, c.agent_id), c.owner) : followsPerson(m.id, c.owner)))
    .map(({ owner, agent_id, ...c }) => c);
}

// ---------- @handles that name you ----------
bellSources.push((u, since) => {
  const mine = ACCOUNT?.account;
  if (!mine || u.id !== me()?.id) return [];
  const out = [];
  for (const r of people().records({ type: "thread" })) {
    if (!(JSON.parse(r.mentions || "[]") as string[]).includes(mine)) continue;
    // When it first named you, not when it last changed: a new message in it isn't a new mention.
    const at = r.named_at || r.got;
    if (!(Date.parse(at) > since)) continue;
    const owner = accounts.byId(r.owner);
    const by = personOfAcct(r.author)?.username || owner?.username || null;
    const b = JSON.parse(r.body);
    out.push({ kind: "mention", id: `${owner?.username}/${r.rid}`, title: b.title || "A thread", emoji: null, by, at, text: `@${by} named you in "${b.title || "a thread"}"`, link: `#/people/${encodeURIComponent(owner?.username || "")}/things/${encodeURIComponent(r.rid)}` });
  }
  return out;
});

// ---------- wiring ----------
// Called once every module is loaded (server/main.ts): connection.on, store.onChange and the rest need
// api/contacts-connection.ts's connection.
export function wirePeopleThings() {
  theirFeeds.push(theirFeed);
  // Someone who just let you see more asks for everything again (`*`), or asks for one specific record on a link-open
  // cache miss (never replying if unauthorized or missing, so there is no existence oracle).
  connection.on("want", (row: InboxRow, who) => {
    const b = row.body as { id: string };
    if (!b.id || !fedTo(who.user_id)) return;
    if (b.id === "*") {
      holds.delete(who.user_id);
      feedOne(who.user_id, true);
      return;
    }
    const db = connection.db();
    const m = me();
    const p = people().person(who.user_id);
    const u = accounts.byId(who.user_id);
    const handle = connection.status().handle;
    if (!db || !m || !p || !u || !handle) return;
    const hitsNow = () => (fedTo(who.user_id) ? recordsFor(u, m, handle, named) : []).filter((r) => keyOf(r) === b.id || r.id === b.id || ((r.type === "work" || r.type === "comment") && r.body.thread === b.id));
    const reply = (hits: Rec[]) => {
      for (const batch of recordBatches(hits)) {
        if (connection.send(who.user_id, "records", { items: batch })) {
          for (const r of batch) db.setPublished(p.acct, keyOf(r), r.v);
        }
      }
    };
    const hits = hitsNow();
    if (!hits.length) return;
    // A dashboard with a connector: its own view is asked first, so what goes is its latest numbers. Not waited for
    // here, as messages are taken one at a time and a source may be slow; what they may see is looked at again after.
    const page = hits.find((r) => r.type === "page");
    const dash = page && state.pages[page.id];
    if (dash?.widgets.some(isPanel)) return void dashboards.renew(dash).catch((e) => log(`dashboard ${dash.id}: ${e.message}`)).then(() => reply(hitsNow()));
    reply(hits);
  });
  // A file of a page of yours they got, asked for as they open it: sent a piece at a time, only when that page's
  // record went to them (what they may see now) and the file is one of its own (an artifact's, a widget's code).
  const sentAt = new Map<string, number>();
  connection.on("want_file", (row: InboxRow, who) => {
    const b = row.body as { sha: string; page: string };
    if (!fedTo(who.user_id)) return;
    const m = me();
    const u = accounts.byId(who.user_id);
    const handle = connection.status().handle;
    if (!m || !u || !handle) return;
    const went = recordsFor(u, m, handle, named).find((r) => r.type === "page" && r.id === b.page);
    const p = went ? state.pages[b.page] : null;
    const found = p && went ? fileOfPage(p, b.sha, went) : null;
    const bytes = found === "blob" ? blobs.read(b.sha) : found;
    if (!bytes) return log(`contacts: @${who.handle} asked for a file that isn't one of a page of yours they have: not sent`);
    const k = `${who.user_id}/${b.sha}`;
    if (Date.now() - (sentAt.get(k) || 0) < 3e3) return;
    sentAt.set(k, Date.now());
    if (sentAt.size > 5000) sentAt.clear();
    for (let at = 0; at < bytes.length; at += PIECE_BYTES) connection.send(who.user_id, "file_piece", { sha: b.sha, at, size: bytes.length, data: bytes.subarray(at, at + PIECE_BYTES).toString("base64") }, `piece:${b.sha}:${at}`);
  });
  connection.on("file_piece", (row: InboxRow, who) => {
    if (!(isContact(who.user_id) || homeOfAny(who.user_id))) return;
    const got = takePiece(who.user_id, row.body as { sha: string; at: number; size: number; data: string });
    if (got === "unasked") log(`contacts: a piece of a file nobody asked @${who.handle} for: dropped`);
  });
  // Theirs, as their contact or in something of theirs; what's in one of those, only from its home.
  connection.on("records", async (row, who) => {
    const items = (row.body as { items: Item[] }).items || [];
    let n = 0;
    let pages = false;
    for (const it of items) {
      if (it.space ? !homeOf(who.user_id, it.space) : !(isContact(who.user_id) || homeOfAny(who.user_id))) continue;
      if (await keepRecord(who, it)) {
        n++;
        takenBack.delete(`${who.user_id} ${keyOf(it)}`);
        pages ||= it.type === "page";
        notifyWaiters(who.user_id, keyOf(it));
      }
    }
    if (n) people().dropStale(new Date(Date.now() - LEASE_MS).toISOString());
    // A page's new version may name other files than the one before: what nothing names any more goes.
    if (pages) sweepFiles();
    // Your feed may show it.
    if (n) pushLive();
  });
  connection.on("withdraw", (row, who) => {
    for (const id of (row.body as { ids: string[] }).ids || []) dropTheirs(who.user_id, id);
    sweepFiles();
    pushLive();
  });
  // What you may see of theirs now: the rest goes, and what's on it is yours to keep 14 days more.
  connection.on("all", (row, who) => {
    const ids = new Map((row.body as { ids: [string, string][] }).ids || []);
    for (const r of people().records({ owner: who.user_id })) if (!ids.has(r.rid)) dropTheirs(who.user_id, r.rid);
    people().stillSeen(who.user_id, [...ids.keys()], now());
    sweepFiles();
    pushLive();
  });
  // Anything you change may change what someone sees; so may an agent's work (server/main.ts's whenRelay). And someone
  // elsewhere who's not your contact any more (either of you removed the other): theirs goes from your page, as their
  // connection's withdraw doesn't reach someone who isn't their contact.
  store.onChange((op: Op) => {
    // Someone who's your contact again may see more than their agentbook refused when they weren't (a remove, then a
    // yes): nothing's held back from them any more.
    if (op.t === "contact" && (op.act === "yes" || op.act === "connect")) for (const uid of [op.user, op.person]) holds.delete(uid);
    feedSoon();
    if (op.t === "contact" && op.act === "remove") for (const uid of [op.user, op.person]) if (connection.isRemote(uid)) dropGone(uid);
  });
  connection.onUp(() => feedSoon());
  // Your contacts get who you are to the relay now (./presence.ts).
  onPresenceKey.push(feedSoon);
  sweepFiles();
  connection.onProfile(() => feedSoon());
}
