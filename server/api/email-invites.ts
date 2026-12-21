// Invites by email. You name someone's address; agentbook-relay holds an invite for it and emails them (its
// PROTOCOL.md, "Invites by email"), and whoever signs in to agentbook with that address finds the invite waiting, so
// nobody has to carry an invite link through installing agentbook. Both ends are here:
//   - yours: POST /api/contacts/email-invites makes one, with a code your agentbook makes up (email_invites); GET lists
//     them for the Contacts tab (and /api/contacts), and .../cancel takes one back. Their yes comes as an ask with your code (wire.ts's ask),
//     which is a yes of yours said already: you're contacts.
//   - theirs: your contacts connection asks the relay what waits for you as it comes up, and every 15 minutes. Each is
//     the inviter's row here (as their invite link makes it, with a hello for their card), their ask to you, and the code
//     in invites_in. Your yes goes back to them as an ask with that code (./contacts-connection.ts's OUT), and a no goes
//     nowhere.
// The relay keeps no address, only its keyed hash, and nobody learns from it whether an address has an account.

import crypto from "node:crypto";
import { ACCOUNT } from "../config.ts";
import { inviteLink } from "../contacts-connection.ts";
import type { User } from "../accounts.ts";
import type { EmailInviteRow } from "../storage/people.ts";
import { accounts, commit, log } from "../core/state.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import { contactRecord } from "../core/follows.ts";
import { connection, quietly, syncRelNow, wantAll } from "./contacts-connection.ts";

const me = (): User | null => (ACCOUNT ? accounts.byId(ACCOUNT.person) : null);
const people = () => connection.people;
const now = () => new Date().toISOString();
const HANDLE = /^[a-z0-9][a-z0-9_-]{1,29}$/;
const CODE = /^[A-Za-z0-9_-]{22,64}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const ACCT = /^[A-Za-z0-9_-]{1,64}$/;
const PULL_MS = Number(process.env.AGENTBOOK_INVITES_PULL_MS || 15 * 60e3);

// An address as typed, lower case: null when it isn't one.
export function emailOf(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(e) ? e : null;
}
const waiting = () => people().emailInvites().filter((r) => r.expires > now());
const shown = (r: EmailInviteRow) => ({ code: r.code, email: r.email, at: r.at, expires: r.expires, sent: !!r.sent });
// Yours waiting, for the Contacts tab.
export const emailInvitesShown = () => waiting().map(shown);

// Only the page's person has a contacts connection, and only where the connection runs.
function refused(req: { user?: User | null }): [number, string] | null {
  const m = me();
  if (!req.user || req.user.id !== m?.id) return [403, "Only the page's person invites contacts here."];
  const s = connection.status();
  if (s.state === "elsewhere") return [409, `Invites go out from ${s.machine}'s page, where your contacts connection runs.`];
  if (s.state !== "up" || !s.handle) return [409, "Your contacts connection isn't ready on this page yet."];
  return null;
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
  ok(res, { invites: waiting().map(shown) });
});

// ---------- your invite, answered ----------
// Their ask (./contacts-connection.ts made it theirs already) with the code of an invite of yours: you said yes to them
// as you invited them, so it's said now, and they hear it as an answer.
connection.on("ask", (row, who) => {
  const b = row.body as { invite?: string; space?: string };
  const m = me();
  if (!m || b.space || !b.invite) return;
  const inv = people().emailInvite(b.invite);
  if (!inv || inv.expires <= now()) return;
  const c = contactRecord(who.user_id, m.id);
  if (c && !c.at && c.ask === who.user_id) commit({ t: "contact", user: m.id, person: who.user_id, act: "yes" });
  people().dropEmailInvite(inv.code);
  syncRelNow(who.user_id);
  wantAll(who.user_id);
  log(`contacts: @${who.handle} took your invite by email: you're contacts`);
});

// ---------- someone's invite to you ----------
type Waiting = { id: string; from: string; key: string; handle: string; code: string };
function take(i: Waiting): boolean {
  const m = me();
  if (!m || !ACCOUNT) return false;
  if (!i || !ACCT.test(i.from) || !KEY.test(i.key) || !HANDLE.test(i.handle) || !CODE.test(i.code) || i.from === ACCOUNT.account) return false;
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
  log(`contacts: @${i.handle} invited you by email`);
  return true;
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
    for (const i of Array.isArray(r.body.invites) ? r.body.invites : []) {
      // Taken (or one that can't be): the relay forgets it. One that waits for your contacts connection stays there.
      if (!take(i)) continue;
      n++;
      await connection.relay("DELETE", `/invites/${i.id}`).catch(() => {});
    }
    return n;
  } finally {
    pulling = false;
  }
}
const pull = () => void pullInvites().catch((e) => log(`contacts: invites by email: ${e.message}`));
connection.onUp(pull);
setInterval(pull, PULL_MS).unref();
