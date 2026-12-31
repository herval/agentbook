// Invites by email. You name someone's address; agentbook-relay holds an invite for it and emails them a link to accept
// on its page (its PROTOCOL.md, "Invites by email"), before they have agentbook. The invite is then the account's they
// accepted with, and otherwise waits for whoever signs in with that address, so nobody has to carry an invite link
// through installing agentbook. Both ends are here:
//   - yours: POST /api/contacts/email-invites makes one, with a code your agentbook makes up (email_invites); GET lists
//     them for the Contacts tab (and /api/contacts), and .../cancel takes one back. Their yes comes as an ask with your code (wire.ts's ask),
//     which is a yes of yours said already: you're contacts. One accepted on the relay's page while their agentbook is
//     off, or not there yet, shows as accepted until then: the relay says so, asked as you look at your contacts.
//   - theirs: your contacts connection asks the relay what waits for you as it comes up, and every 15 minutes. Each is
//     the inviter's row here (as their invite link makes it, with a hello for their card), their ask to you, and the code
//     in invites_in. Your yes goes back to them as an ask with that code (./contacts-connection.ts's OUT), and a no goes
//     nowhere. One you accepted on the relay's page is your yes already, said as it's taken. The relay holds each until
//     you've answered, so the email's link works until then.
// The relay keeps no address, only its keyed hash, and nobody learns from it whether an address has an account.

import crypto from "node:crypto";
import { ACCOUNT } from "../config.ts";
import { inviteLink } from "../contacts-connection.ts";
import type { User } from "../accounts.ts";
import type { EmailInviteRow } from "../storage/people.ts";
import { accounts, commit, log } from "../core/state.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import { pushLive } from "../core/services.ts";
import { contactRecord } from "../core/follows.ts";
import { connection, onInviteAnswered, quietly, syncRelNow, wantAll } from "./contacts-connection.ts";

const me = (): User | null => (ACCOUNT ? accounts.byId(ACCOUNT.person) : null);
const people = () => connection.people;
const now = () => new Date().toISOString();
const HANDLE = /^[a-z0-9][a-z0-9_-]{1,29}$/;
const CODE = /^[A-Za-z0-9_-]{22,64}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const ACCT = /^[A-Za-z0-9_-]{1,64}$/;
const PULL_MS = Number(process.env.AGENTBOOK_INVITES_PULL_MS || 15 * 60e3);
// How often the relay is asked who accepted, at most; how long your contacts wait for its word, which is there at their
// next look otherwise; and how long a relay that can't say is left alone.
const LOOK_MS = Number(process.env.AGENTBOOK_INVITES_LOOK_MS || 10e3);
const LOOK_WAIT_MS = 1500;
const LOOK_AGAIN_MS = 600e3;

// An address as typed, lower case: null when it isn't one.
export function emailOf(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(e) ? e : null;
}
const waiting = () => people().emailInvites().filter((r) => r.expires > now());
const shown = (r: EmailInviteRow) => ({ code: r.code, email: r.email, at: r.at, expires: r.expires, sent: !!r.sent, ...(r.accepted ? { accepted: r.accepted } : {}) });
// Yours waiting, for the Contacts tab.
export const emailInvitesShown = () => waiting().map(shown);

// Only the page's person has a contacts connection, and only where the connection runs.
function refused(req: { user?: User | null }): [number, string] | null {
  const m = me();
  if (!req.user || req.user.id !== m?.id) return [403, "Only the page's person invites contacts here."];
  const why = connection.whyNot() || (connection.status().handle ? null : "Your contacts connection isn't ready yet.");
  return why ? [409, why] : null;
}

route("GET", "/api/contacts/email-invites", (req, res) => {
  if (!req.user || req.user.id !== me()?.id) return fail(res, 403, "Only the page's person invites contacts here.");
  ok(res, { invites: waiting().map(shown) });
});

route("POST", "/api/contacts/email-invites", async (req, res) => {
  const no = refused(req);
  if (no) return fail(res, ...no);
  const b = await readBody<{ email?: string }>(req);
  const email = emailOf(b.email);
  if (!email) return fail(res, 400, "That isn't an email address.");
  const m = me()!;
  const code = crypto.randomBytes(18).toString("base64url");
  const r = await connection
    .relay<{ id: string; expires_at: string; sent?: boolean }>("POST", "/invites", { email, handle: connection.status().handle, code, name: (m.display_name || m.username).slice(0, 80) })
    .catch((e: Error) => ({ status: 0, body: { error: e.message } }) as { status: number; body: { error?: string; id?: string; expires_at?: string; sent?: boolean } });
  if (r.status === 429) return fail(res, 429, "20 invites a day at most. Try again tomorrow.");
  if (r.status === 404) return fail(res, 502, "agentbook's relay can't take invites by email yet.");
  if (r.status !== 200 || !r.body.id) return fail(res, 502, `Couldn't invite ${email}: ${r.status ? `the relay said ${r.status} ${r.body.error || ""}`.trim() : r.body.error}.`);
  const row: EmailInviteRow = { code, email, relay_id: r.body.id, at: now(), expires: r.body.expires_at || new Date(Date.now() + 30 * 86400e3).toISOString(), sent: r.body.sent ? 1 : 0 };
  // One an address: the relay holds the newest, so the one before is gone there too.
  people().putEmailInvite(row);
  log(`contacts: invited someone by email${row.sent ? "" : " (the relay sent no email)"}`);
  pushLive();
  ok(res, { invite: shown(row), invites: waiting().map(shown) });
});

route("POST", "/api/contacts/email-invites/:code/cancel", async (req, res, { params }) => {
  const no = refused(req);
  if (no) return fail(res, ...no);
  const row = people().emailInvite(String(params.code));
  if (!row) return fail(res, 404, "No such invite.");
  if (row.relay_id) {
    const r = await connection.relay("DELETE", `/invites/${row.relay_id}`).catch((e: Error) => ({ status: 0, body: { error: e.message } }));
    if (r.status !== 204 && r.status !== 404) return fail(res, 502, `Couldn't cancel the invite to ${row.email}: ${r.status ? `the relay said ${r.status}` : r.body.error}.`);
  }
  people().dropEmailInvite(row.code);
  pushLive();
  ok(res, { invites: waiting().map(shown) });
});

// ---------- your invite, accepted on the relay's page ----------
// Any machine of yours may ask, so each hub's page is right by itself; the copy your contacts connection sends the
// others (../contacts-copy.ts) has it too.
let lookFrom = 0;
let look: Promise<void> | null = null;
async function askAccepted(): Promise<void> {
  const r = await connection.relay<{ invites?: { id: string; accepted: string }[] }>("GET", "/invites/made");
  if (r.status === 404) lookFrom = Date.now() + LOOK_AGAIN_MS;
  if (r.status !== 200 || !Array.isArray(r.body.invites)) return;
  const at = new Map(r.body.invites.map((i) => [i?.id, i?.accepted]));
  for (const row of waiting()) {
    const accepted = row.relay_id && !row.accepted ? at.get(row.relay_id) : null;
    if (typeof accepted !== "string" || Number.isNaN(Date.parse(accepted))) continue;
    people().putEmailInvite({ ...row, accepted });
    log("contacts: someone accepted your invite by email on the relay's page: you're contacts once their agentbook connects");
  }
}
// Before your contacts are shown. A relay that's slow or away holds nothing up: they show as they were.
export async function lookAccepted(): Promise<void> {
  if (!look) {
    if (Date.now() < lookFrom || !waiting().some((r) => r.relay_id && !r.accepted)) return;
    lookFrom = Date.now() + LOOK_MS;
    look = askAccepted()
      .catch(() => {})
      .finally(() => (look = null));
  }
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([look, new Promise<void>((r) => (timer = setTimeout(r, LOOK_WAIT_MS)))]);
  clearTimeout(timer);
}

// ---------- your invite, answered ----------
// Told who took one, by the address it went to (./invited.ts: what you shared with them meanwhile is theirs).
const takenHooks: ((email: string, uid: string) => void)[] = [];
export const onEmailTaken = (fn: (email: string, uid: string) => void) => takenHooks.push(fn);
// Their ask (./contacts-connection.ts made it theirs already) with the code of an invite of yours: you said yes to them
// as you invited them, so it's said now, and they hear it as an answer.
connection.on("ask", (row, who) => {
  const b = row.body as { invite?: string; space?: string };
  const m = me();
  if (!m || b.space || !b.invite) return;
  const inv = people().emailInvite(b.invite);
  if (!inv || inv.expires <= now()) return;
  for (const fn of takenHooks) fn(inv.email, who.user_id);
  const c = contactRecord(who.user_id, m.id);
  if (c && !c.at && c.ask === who.user_id) commit({ t: "contact", user: m.id, person: who.user_id, act: "yes" });
  people().dropEmailInvite(inv.code);
  syncRelNow(who.user_id);
  wantAll(who.user_id);
  log(`contacts: @${who.handle} took your invite by email: you're contacts`);
});

// ---------- someone's invite to you ----------
type Waiting = { id: string; from: string; key: string; handle: string; code: string; accepted?: boolean };
// -> whether the relay can let go of it: it's answered, or can't be taken.
function take(i: Waiting): boolean {
  const m = me();
  if (!m || !ACCOUNT) return false;
  if (!i || !ACCT.test(i.from) || !KEY.test(i.key) || !HANDLE.test(i.handle) || !CODE.test(i.code) || i.from === ACCOUNT.account) return false;
  // Taken before: it waits for your answer, unless you've accepted on the relay's page since.
  const known = people().byAcct(i.from);
  const had = known && people().inviteIn(known.user_id);
  if (had?.code === i.code) {
    if (had.answered || contactRecord(had.user_id, m.id)?.at) return true;
    if (!i.accepted) return false;
  }
  // Their row here, as their invite link makes it: a hello to their agentbook brings their card.
  const f = connection.fromInvite(inviteLink(ACCOUNT.relay, { acct: i.from, key: i.key, handle: i.handle }));
  if ("error" in f) {
    log(`contacts: an invite by email wasn't taken: ${f.error}`);
    return f.status !== 409;
  }
  const uid = f.user.id;
  const c = contactRecord(uid, m.id);
  if (c?.at) return true;
  // You asked them already: their invite is their yes, and yours went before.
  if (c && c.ask === m.id) {
    connection.send(uid, "ask", { invite: i.code }, "contact");
    return true;
  }
  people().putInviteIn({ user_id: uid, code: i.code, at: now() });
  if (!c) quietly(() => commit({ t: "contact", user: uid, person: m.id, act: "ask", note: null }));
  log(`contacts: @${i.handle} invited you by email${i.accepted ? ", and you accepted on the relay's page" : ""}`);
  if (i.accepted) commit({ t: "contact", user: m.id, person: uid, act: "yes" });
  return !!i.accepted;
}
let pulling = false;
export async function pullInvites(): Promise<number> {
  if (pulling || connection.status().state !== "up") return 0;
  pulling = true;
  try {
    const r = await connection.relay<{ invites?: Waiting[] }>("GET", "/invites");
    // A relay from before invites by email.
    if (r.status === 404) return 0;
    if (r.status !== 200) throw new Error(`the relay said ${r.status} ${r.body.error || ""}`.trim());
    let n = 0;
    const list = Array.isArray(r.body.invites) ? r.body.invites : [];
    const held = new Set(list.map((i) => i?.code));
    for (const i of list) {
      // One that waits for your answer, or for your contacts connection, stays there.
      if (!take(i)) continue;
      n++;
      const gone = await connection.relay("DELETE", `/invites/${i.id}`).catch(() => null);
      if (gone && (gone.status === 204 || gone.status === 404)) held.delete(i.code);
    }
    // An answer is kept until the relay has let go of its invite, so the invite can't ask you again.
    for (const row of people().invitesIn()) if (row.answered && !held.has(row.code)) people().dropInviteIn(row.user_id);
    return n;
  } finally {
    pulling = false;
  }
}
const pull = () => void pullInvites().catch((e) => log(`contacts: invites by email: ${e.message}`));
connection.onUp(pull);
onInviteAnswered(() => setImmediate(pull));
setInterval(pull, PULL_MS).unref();
