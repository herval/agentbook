// Your contacts connection on every hub (design/contacts-on-hubs.md). Your contacts connection runs on one machine of
// yours, its home, and what came through it is that page's: who's who on other agentbooks, your contacts and asks with
// them, the groups, tasks, pages and notes you share with them, their things and their comments on yours, and what
// waits to go out. The home sends all of it to each of your hubs with the connection's key, so every hub shows your
// contacts elsewhere, and a hub can run the connection with the same key: the same address and invite link, so nobody
// has to ask you again.
//
// - Only the home writes. A hub takes a copy only from the machine the relay last said runs your contacts connection
//   (connection.home()), and keeps the newest; what it had of those people is made to match it. Nothing a
//   hub does about them goes out while it isn't home (api/contacts.ts sends you to the home).
// - The key goes opened, over the iroh link between two machines of yours, which is encrypted, as connectors' keys do
//   (./hub-connectors.ts); each hub seals it with its own secret key (./secrets.ts) as it takes it. Never to a spoke,
//   or to any machine before you've signed which ones are hubs.
// - Taking it over (./contacts-connection.ts): your primary hub runs your contacts connection (./primary.ts). Once it's
//   primary, the home hands the connection over to it (handOverFrom; unreachable, it takes it with the last
//   copy), and it writes the key into its connection's folder, starts the connection, has the relay certify it there,
//   and sends what waited to go out.
// - Sent soon after anything changes (a message in or out, a contact), to each hub linked to the home; again only once
//   something did since that page last took it, or once it said hello again. One that couldn't be reached gets it a
//   minute later, three times, then as it's next heard from.

import crypto from "node:crypto";
import { canonical } from "../plugin/shared/signed.ts";
import { contactKey } from "../plugin/shared/reducers/follows.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { Op } from "../plugin/shared/ops.ts";
import type { Contact } from "../plugin/shared/types.ts";
import type { createAccounts } from "./accounts.ts";
import type { ContactsConnection, ConnectionKey } from "./contacts-connection.ts";
import type { Secrets } from "./secrets.ts";
import type { SealedRow } from "./storage/public-site.ts";
import type { CommentReplyRow, ContactSeesRow, EmailInviteRow, InviteInRow, PeopleTables, RemoteCommentRow, RemotePersonRow, RemoteRecordRow, ShareWaitingRow, SpaceInRow, SpacePersonRow } from "./storage/people.ts";

export const CONTACTS_COPY_PATH = "/api/cli/mesh/door-copy";
export const HANDOVER_PATH = "/api/cli/mesh/door-handover";
export const CONTACTS_CHECK_PATH = "/api/cli/mesh/door-check";

type Person = RemotePersonRow & { username: string; display_name: string };
type SpaceThread = { home: string; space: string; thread: string; at: string; v: string | null };
type Out = { to_acct: string; kind: string; body: Record<string, unknown>; dedupe: string | null };
export interface ContactsCopy {
  v: 1;
  // When the home made it, by its clock.
  at: string;
  acct: string;
  key: ConnectionKey;
  people: Person[];
  contacts: Contact[];
  space_people: SpacePersonRow[];
  spaces_in: SpaceInRow[];
  space_threads: SpaceThread[];
  comments: RemoteCommentRow[];
  // What you wrote back in someone's card (a home before these had each comment's one `answer` instead).
  replies?: CommentReplyRow[];
  // What each of them sees of yours, so a hub that takes the connection over doesn't tell you of all of it as new (a
  // home before this was kept has none).
  sees?: ContactSeesRow[];
  // What your pages ping agentbook-relay with as you're online (a home before that has none).
  presence?: string;
  // Your invites by email waiting at the relay, and theirs to you not answered yet (a home before these has none).
  email_invites?: EmailInviteRow[];
  invites_in?: InviteInRow[];
  // What you shared with those you invited, for once they accept (a home before this has none).
  shares_waiting?: ShareWaitingRow[];
  // The sealed copies on the public site for people on other agentbooks, their keys opened (a home before these has
  // none): the hub that takes the connection over keeps them up to date, and deletes them.
  sealed?: SealedRow[];
  records: RemoteRecordRow[];
  outbox: Out[];
}
// What a hub keeps of the last copy besides what it applied: whose and when, the key sealed, and what waits to go out.
type Kept = { from: string; at: string; acct: string; x: string; key: string | null; outbox: Out[] };

interface Deps {
  people: PeopleTables;
  accounts: ReturnType<typeof createAccounts>;
  contacts: () => Record<string, Contact>;
  commit: (op: Op) => void;
  // Ops that say what the home already did, so nothing of them goes to anyone's connection from here.
  quietly: (fn: () => void) => void;
  account: () => { account: string; person: string } | null;
  connection: Pick<ContactsConnection, "status" | "db" | "ownKey" | "usernameFor" | "home" | "checkSoon" | "handOver">;
  // This page's own secret key (asked for once it's made: core/services.ts loads ./api/mesh.ts on its way).
  secrets: () => Pick<Secrets, "ready" | "problem" | "seal" | "open">;
  // A setting of this page's (the store's meta).
  meta: { get: (k: string) => string | null; set: (k: string, v: string) => void };
  // This page's machine (its id), your other machines' pages linked to it, a call to one over iroh, and which are hubs.
  self: () => string | null;
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  isHub: (machine: string) => boolean;
  // What you ping agentbook-relay with, for your contacts to see you online (./presence.ts): every hub pings as you.
  presence?: { key: () => string | null; take: (key: unknown) => void };
  // The sealed copies here (./api/public-site.ts).
  sealed?: { rows: () => SealedRow[]; take: (rows: SealedRow[]) => void };
  // Something people see changed.
  changed: () => void;
  log: (line: string) => void;
}

const KEPT = "door_copy";
const B64 = /^[A-Za-z0-9_-]{43}$/;
const sealedAs = (acct: string) => `door-key:${acct}`;
// A key whose private half is the one its public half says.
function keyHolds(k: unknown): k is ConnectionKey {
  const x = (k as ConnectionKey)?.x;
  const dd = (k as ConnectionKey)?.d;
  if (typeof x !== "string" || typeof dd !== "string" || !B64.test(x) || !B64.test(dd)) return false;
  try {
    const priv = crypto.createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", x, d: dd }, format: "jwk" });
    return (crypto.createPublicKey(priv).export({ format: "jwk" }) as { x?: string }).x === x;
  } catch {
    return false;
  }
}
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as T[]) : []);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;
// The role a row of the copy says, for setting it: undefined, which leaves the one here, when it's the same or the home
// kept none.
const roleIn = (x: { role?: string | null }, had: { role?: string | null } | null) => (x.role === undefined || (had?.role ?? null) === x.role ? undefined : x.role);

export function createContactsCopy(d: Deps) {
  // ---------- on the home ----------
  // Everything the hubs keep of your contacts connection, now: null unless the connection runs here.
  function make(): ContactsCopy | null {
    const a = d.account();
    const db = d.connection.db();
    const key = d.connection.ownKey();
    const s = d.connection.status();
    if (!a || !db || !key || s.state !== "up" || s.key !== key.x) return null;
    const presence = d.presence?.key();
    const people: Person[] = [];
    for (const p of d.people.people()) {
      const u = d.accounts.byId(p.user_id);
      if (u && !u.deleted) people.push({ ...p, username: u.username, display_name: u.display_name });
    }
    const ids = new Set(people.map((p) => p.user_id));
    const contacts = Object.values(d.contacts()).filter((c) => (c.a === a.person && ids.has(c.b)) || (c.b === a.person && ids.has(c.a)));
    return {
      v: 1,
      at: new Date().toISOString(),
      acct: a.account,
      key,
      people,
      contacts,
      space_people: d.people.spacePeople().filter((r) => ids.has(r.user_id)),
      spaces_in: d.people.spacesIn(),
      space_threads: d.people.spaceThreads(),
      comments: d.people.comments(),
      replies: d.people.replies(),
      sees: d.people.contactSees().filter((r) => ids.has(r.user_id)),
      email_invites: d.people.emailInvites(),
      invites_in: d.people.invitesIn().filter((r) => ids.has(r.user_id)),
      shares_waiting: d.people.sharesWaiting().filter((r) => r.owner === a.person && (r.who.includes("@") || ids.has(r.who))),
      ...(d.sealed ? { sealed: d.sealed.rows() } : {}),
      records: d.people.records(),
      ...(presence ? { presence } : {}),
      outbox: db.waiting().map(({ to_acct, kind, body, dedupe }) => ({ to_acct, kind, body, dedupe })),
    };
  }

  // ---------- on a hub ----------
  function keptRow(): Kept | null {
    try {
      return JSON.parse(d.meta.get(KEPT) || "null");
    } catch {
      return null;
    }
  }
  // The copy's key, opened, and what waited to go out: for taking the connection over (contacts-connection.ts). Null
  // without one, or without the secret key that sealed it.
  function kept(): { key: ConnectionKey; outbox: Out[] } | null {
    const k = keptRow();
    const a = d.account();
    if (!k?.key || !a || k.acct !== a.account) return null;
    const o = d.secrets().open(k.key, sealedAs(k.acct));
    if (!o.value) return null;
    try {
      const key = JSON.parse(o.value);
      return keyHolds(key) && key.x === k.x ? { key, outbox: k.outbox || [] } : null;
    } catch {
      return null;
    }
  }
  // What was waiting went out with the connection here: a restart doesn't send it twice.
  function sent(): void {
    const k = keptRow();
    if (k) d.meta.set(KEPT, JSON.stringify({ ...k, outbox: [] }));
  }
  // What the page says of this hub's copy: when it's from and which machine sent it, and whether it holds the key.
  function about(): { at: string; from: string; key: boolean } | null {
    const k = keptRow();
    return k && k.acct === d.account()?.account ? { at: k.at, from: k.from, key: !!kept() } : null;
  }

  // A copy from the home (`from`, its machine): its people, contacts and the rest made to match it here. Older than
  // the one kept from the same machine: nothing.
  function take(raw: unknown, from: string): { took: boolean; people: number } | { status: number; error: string } {
    const a = d.account();
    if (!a) return { status: 409, error: "This page is nobody's yet." };
    const c = raw as ContactsCopy;
    if (!c || c.v !== 1 || c.acct !== a.account || !str(c.at) || !keyHolds(c.key)) return { status: 400, error: "That isn't a copy of your contacts connection." };
    const was = keptRow();
    if (was && was.from === from && was.acct === c.acct && was.at >= c.at) return { took: false, people: 0 };

    // People: by their account; a hub that knows someone already keeps its own row (and id) for them.
    const here = new Map<string, string>();
    for (const p of list<Person>(c.people)) {
      if (!str(p.acct) || !str(p.user_id) || !str(p.handle) || !B64.test(p.door_key) || p.acct === a.account) continue;
      let r = d.people.byAcct(p.acct);
      if (!r) {
        const made = d.accounts.create({ username: d.connection.usernameFor(str(p.username) ? p.username : p.handle), display_name: str(p.display_name) ? p.display_name : p.handle, role: "member", uid: d.accounts.byId(p.user_id) ? null : p.user_id });
        if (made.error || !made.user) {
          d.log(`contacts copy: @${p.handle} isn't someone here (${made.error})`);
          continue;
        }
        d.people.putPerson({ user_id: made.user.id, acct: p.acct, handle: p.handle, door_key: p.door_key });
        r = d.people.byAcct(p.acct)!;
      } else if (r.handle !== p.handle || r.door_key !== p.door_key) d.people.putPerson({ user_id: r.user_id, acct: p.acct, handle: p.handle, door_key: p.door_key });
      if (str(p.card_at) && p.card_at !== r.card_at) d.people.setCard(r.user_id, { name: p.name ?? null, bio: p.bio ?? null, picture: null }, p.card_at);
      if (str(p.seen) && p.seen !== r.seen) d.people.seenNow(r.user_id, p.seen);
      const u = d.accounts.byId(r.user_id);
      if (u && str(p.display_name) && u.display_name !== p.display_name) d.accounts.updateProfile(r.user_id, { display_name: p.display_name });
      here.set(p.user_id, r.user_id);
    }
    const L = (uid: unknown) => (typeof uid === "string" ? here.get(uid) || null : null);

    // Your contacts and asks with them, as ops, so the page's log has them.
    const me = a.person;
    const want = new Map<string, Contact>();
    for (const k of list<Contact>(c.contacts)) {
      const other = k.a === me ? L(k.b) : k.b === me ? L(k.a) : null;
      if (!other) continue;
      const ask = k.ask === me ? me : L(k.ask);
      want.set(other, { ...k, ...(k.ask ? { ask: ask || undefined } : {}) });
    }
    const all = d.contacts();
    d.quietly(() => {
      for (const o of new Set(here.values())) {
        const w = want.get(o);
        const h = all[contactKey(me, o)];
        if ((!h && !w) || (h && w && !!h.at === !!w.at && (h.at || h.ask === w.ask))) continue;
        if (w?.at) {
          if (!h?.at) d.commit({ t: "contact", user: me, person: o, act: "connect" });
          continue;
        }
        if (h) d.commit({ t: "contact", user: me, person: o, act: h.at ? "remove" : h.ask === me ? "take_back" : "no" });
        if (w?.ask === me) d.commit({ t: "contact", user: me, person: o, act: "ask", note: w.note || null });
        else if (w?.ask === o) d.commit({ t: "contact", user: o, person: me, act: "ask", note: w.note || null });
      }
    });

    // Their things, their comments on yours, and what you share with them: as the home has them.
    const records = new Set<string>();
    for (const r of list<RemoteRecordRow>(c.records)) {
      const owner = L(r.owner);
      if (!owner || !str(r.rid) || !str(r.type) || typeof r.body !== "string") continue;
      records.add(`${owner} ${r.rid}`);
      d.people.putRecord({ ...r, owner });
    }
    for (const r of d.people.records()) if (!records.has(`${r.owner} ${r.rid}`)) d.people.dropRecord(r.owner, r.rid);
    const comments = new Set<string>();
    for (const x of list<RemoteCommentRow>(c.comments)) {
      const uid = L(x.user_id);
      if (!uid || !str(x.id) || !str(x.thread)) continue;
      comments.add(x.id);
      const had = d.people.comment(x.id);
      if (!had) d.people.putComment({ ...x, user_id: uid });
      if (x.passed && had?.passed !== x.passed) d.people.passed(x.id, x.passed);
      // Held until the home says otherwise; one from a home that didn't hold them isn't.
      const kept = x.kept !== undefined ? x.kept : x.passed ? null : x.answer_at || x.at;
      if (kept && (had?.kept ?? null) !== kept) d.people.setKept(x.id, kept);
      // One from before a message could be rejected says nothing of it.
      if (x.rejected !== undefined && (had?.rejected ?? null) !== x.rejected) d.people.setRejected(x.id, x.rejected);
    }
    for (const x of d.people.comments()) if (!comments.has(x.id)) d.people.dropComment(x.id);
    const said = c.replies ? list<CommentReplyRow>(c.replies) : list<RemoteCommentRow>(c.comments).filter((x) => x.answer && x.answer_at).map((x) => ({ id: `${x.id}.a`, thread: x.thread, user_id: x.user_id, comment: x.id, text: x.answer!, at: x.answer_at! }));
    const replies = new Set<string>();
    const hadReplies = new Set(d.people.replies().map((r) => r.id));
    for (const r of said) {
      const uid = L(r.user_id);
      if (!uid || !str(r.id) || !str(r.thread) || !str(r.comment) || typeof r.text !== "string") continue;
      replies.add(r.id);
      if (!hadReplies.has(r.id)) d.people.putReply({ ...r, user_id: uid });
    }
    for (const r of d.people.replies()) if (!replies.has(r.id)) d.people.dropReply(r.id);
    const sp = new Set<string>();
    for (const x of list<SpacePersonRow>(c.space_people)) {
      const uid = L(x.user_id);
      if (!uid || !str(x.space) || (x.state !== "asked" && x.state !== "in")) continue;
      sp.add(`${x.space} ${uid}`);
      const had = d.people.spacePerson(x.space, uid);
      const role = roleIn(x, had);
      if (had?.state !== x.state || role !== undefined) d.people.setSpacePerson(x.space, uid, x.state, x.at, role);
    }
    for (const x of d.people.spacePeople()) if (!sp.has(`${x.space} ${x.user_id}`)) d.people.setSpacePerson(x.space, x.user_id, null, c.at);
    const si = new Set<string>();
    for (const x of list<SpaceInRow>(c.spaces_in)) {
      const home = L(x.home);
      if (!home || !str(x.space) || (x.state !== "asked" && x.state !== "in")) continue;
      si.add(`${home} ${x.space}`);
      const had = d.people.spaceIn(home, x.space);
      const role = roleIn(x, had);
      if (had?.state !== x.state || had?.name !== x.name || role !== undefined) d.people.setSpaceIn(home, x.space, x.name, x.state, x.at, role);
      if (x.agents !== undefined && (had?.agents ?? null) !== (x.agents ?? null)) d.people.setSpaceAgents(home, x.space, typeof x.agents === "string" ? x.agents : null);
    }
    for (const x of d.people.spacesIn()) if (!si.has(`${x.home} ${x.space}`)) d.people.setSpaceIn(x.home, x.space, null, null, c.at);
    const st = new Set<string>();
    for (const x of list<SpaceThread>(c.space_threads)) {
      const home = L(x.home);
      if (!home || !str(x.space) || !str(x.thread) || !si.has(`${home} ${x.space}`)) continue;
      st.add(`${home} ${x.space} ${x.thread}`);
      d.people.setSpaceThread(home, x.space, x.thread, true, x.at);
      d.people.setSpaceThreadV(home, x.space, x.thread, x.v ?? null);
    }
    for (const x of d.people.spaceThreads()) if (!st.has(`${x.home} ${x.space} ${x.thread}`)) d.people.setSpaceThread(x.home, x.space, x.thread, false, c.at);

    if (c.sees) {
      const se = new Set<string>();
      for (const x of list<ContactSeesRow>(c.sees)) {
        const uid = L(x.user_id);
        if (!uid || !str(x.kind) || !str(x.id)) continue;
        se.add(`${uid} ${x.kind} ${x.id}`);
        d.people.putContactSees({ user_id: uid, kind: x.kind, id: x.id, at: str(x.at) ? x.at : null, way: str(x.way) ? x.way : null, done: x.done ? 1 : 0 });
      }
      for (const x of d.people.contactSees()) if (!se.has(`${x.user_id} ${x.kind} ${x.id}`)) d.people.dropContactSees(x);
    }

    if (c.email_invites) {
      const ei = new Set<string>();
      for (const x of list<EmailInviteRow>(c.email_invites)) {
        if (!str(x.code) || !str(x.email) || !str(x.at) || !str(x.expires)) continue;
        ei.add(x.code);
        d.people.putEmailInvite({ code: x.code, email: x.email, relay_id: str(x.relay_id) ? x.relay_id : null, at: x.at, expires: x.expires, sent: x.sent ? 1 : 0, accepted: str(x.accepted) ? x.accepted : null });
      }
      for (const x of d.people.emailInvites()) if (!ei.has(x.code)) d.people.dropEmailInvite(x.code);
    }
    if (c.invites_in) {
      const ii = new Set<string>();
      for (const x of list<InviteInRow>(c.invites_in)) {
        const uid = L(x.user_id);
        if (!uid || !str(x.code) || !str(x.at)) continue;
        ii.add(uid);
        d.people.putInviteIn({ user_id: uid, code: x.code, at: x.at, answered: x.answered ? 1 : 0 });
      }
      for (const x of d.people.invitesIn()) if (!ii.has(x.user_id)) d.people.dropInviteIn(x.user_id);
    }

    if (c.shares_waiting) {
      const sw = new Set<string>();
      for (const x of list<ShareWaitingRow>(c.shares_waiting)) {
        const who = str(x.who) && x.who.includes("@") ? x.who : L(x.who);
        if (!who || !str(x.space) || !str(x.role) || !str(x.at)) continue;
        sw.add(`${x.space} ${who}`);
        d.people.putShareWaiting({ owner: me, space: x.space, who, role: x.role, at: x.at });
      }
      for (const x of d.people.sharesWaiting()) if (!sw.has(`${x.space} ${x.who}`) && (x.who.includes("@") || d.people.person(x.who))) d.people.dropShareWaiting(x.space, x.who);
    }

    if (c.sealed) d.sealed?.take(list<SealedRow>(c.sealed));

    // The key, sealed with this page's own secret key; without one, people and contacts only.
    let key: string | null = null;
    if (d.secrets().ready) key = d.secrets().seal(JSON.stringify(c.key), sealedAs(c.acct));
    else if (!was || was.key) d.log(`contacts copy: your contacts connection's key isn't kept here (${d.secrets().problem}), so this machine can't run your contacts connection`);
    const outbox = list<Out>(c.outbox).filter((o) => str(o.to_acct) && str(o.kind) && o.body && typeof o.body === "object");
    d.meta.set(KEPT, JSON.stringify({ from, at: c.at, acct: c.acct, x: c.key.x, key, outbox } satisfies Kept));
    d.presence?.take(c.presence);
    d.changed();
    return { took: true, people: here.size };
  }

  // ---------- between them ----------
  // The hubs that take it: your other machines' pages linked to this one, each a hub.
  const hubs = () => d.peers().filter((r) => r.site && r.key && r.machine && r.machine !== d.self() && d.isHub(r.machine));
  const sentSig = new Map<string, string>();
  const busy = new Set<string>();
  const again = new Set<string>();
  const missed: Record<string, number> = {};
  const sigOf = (c: ContactsCopy) => canonical({ ...c, at: null });
  async function sendTo(row: PeerRow): Promise<void> {
    const c = make();
    if (!c) return;
    const sig = sigOf(c);
    if (sentSig.get(row.name) === sig) return;
    if (busy.has(row.name)) return void again.add(row.name);
    busy.add(row.name);
    try {
      const r = await d.fetch(row, CONTACTS_COPY_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c), signal: AbortSignal.timeout(60e3) });
      if (r.status >= 500) throw new Error(`its page answered ${r.status}`);
      delete missed[row.name];
      // It hasn't heard this machine runs your contacts connection (409, and it asks the relay now): again in a minute.
      // Older code (404) or not a hub there yet (403): again once something here changes, or that page says hello again.
      if (!r.ok) {
        if (r.status === 409) soon(60e3);
        else sentSig.set(row.name, sig);
        return void d.log(`contacts copy: ${row.name}'s page didn't take it (${r.status})`);
      }
      sentSig.set(row.name, sig);
    } catch (e) {
      const n = (missed[row.name] = (missed[row.name] || 0) + 1);
      d.log(`contacts copy: couldn't send ${row.name}'s page (${e.cause?.message || e.message}): ${n <= 3 ? "again in a minute" : "again once it's back"}`);
      if (n <= 3) soon(60e3);
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon(0);
    }
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  function soon(ms = 3000): void {
    if (timer && due <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      if (d.connection.status().state !== "up") return;
      for (const row of hubs()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }
  const forget = (name?: string) => (name ? sentSig.delete(name) : sentSig.clear());

  // ---------- moving it ----------
  // Asked by your primary of the machine that runs your contacts connection now: it stops here, and the primary gets
  // what it left.
  const handOver = () => d.connection.handOver(() => make());
  // This machine, your primary, takes your contacts connection from the machine that runs it (`home`): that one hands
  // it over first (a copy that has everything, and its connection stopped, so two never run with one key). One that
  // can't be reached stops its own once it hears the relay names this one. -> whether it handed it over.
  async function handOverFrom(home: string): Promise<boolean> {
    const row = d.peers().find((r) => r.machine === home && r.site);
    if (!row) return false;
    try {
      const r = await d.fetch(row, HANDOVER_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(60e3) });
      if (r.ok) {
        const b = (await r.json()) as { copy?: unknown };
        return !("error" in take(b.copy, home));
      }
      d.log(`contacts copy: ${row.name}'s page didn't hand your contacts connection over (${r.status}); taking it with the copy from ${keptRow()?.at}`);
    } catch (e) {
      d.log(`contacts copy: couldn't reach ${row.name}'s page to hand your contacts connection over (${e.cause?.message || e.message}); taking it with the copy from ${keptRow()?.at}`);
    }
    return false;
  }
  // The machine that ran your contacts connection hears it runs here now, and stops its own.
  function tookFrom(home: string): void {
    const row = d.peers().find((r) => r.machine === home && r.site);
    if (row) void d.fetch(row, CONTACTS_CHECK_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(20e3) }).catch(() => {});
  }

  return { make, take, kept, sent, about, soon, forget, sendTo, handOver, handOverFrom, tookFrom };
}
export type ContactsCopier = ReturnType<typeof createContactsCopy>;
