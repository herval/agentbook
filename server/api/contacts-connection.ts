// People on other agentbooks, through your contacts connection (../contacts-connection.ts): where your
// connection runs and your invite link; finding someone by the invite link they gave you; and becoming contacts, both
// ways.
//
// Being contacts with someone elsewhere is the same contact as with someone on this page (the `contact` op), so the
// Contacts box, the bell and policy.ts work as they are. What changes is how each side hears of it:
//   - what came through the connection (an ask, an answer, a take back, a remove) is checked against how you stand with them
//     and applied as an op here, by them, and isn't sent back out;
//   - an op of yours about them (you asked, said yes or no, took your ask back, removed them) goes to their agentbook as the
//     message that says it.
// Following is your page's alone: nothing of it goes to anyone's connection.
// How each stands with you is written for your contacts connection (setRel), which checks what they may send by it
// (wire.ts's WHO).

import { ACCOUNT } from "../config.ts";
import { HOME } from "../../plugin/shared/home.ts";
import { createConnection } from "../contacts-connection.ts";
import type { InboxRow } from "../../plugin/shared/contacts-connection/db.ts";
import type { User } from "../accounts.ts";
import { accounts, commit, log, storage, store } from "../core/state.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import { contactOf, contactRecord } from "../core/follows.ts";
import type { Op } from "../../plugin/shared/ops.ts";
import type { Kind } from "../../plugin/shared/contacts-connection/wire.ts";

export const connection = createConnection({ storage, accounts, home: HOME, account: ACCOUNT, log, enabled: (process.env.AGENTBOOK_CONTACTS ?? process.env.AGENTBOOK_DOOR) !== "0" });

// The page's person: the one whose connection it is.
const me = (): User | null => (ACCOUNT ? accounts.byId(ACCOUNT.person) : null);
// Why what's done here about someone wouldn't reach them (they're on another agentbook, and your contacts connection isn't
// up on this page), or null.
export const notReached = (uid: string): string | null => (connection.isRemote(uid) ? connection.whyNot() : null);

// Ops applied for what came through the connection, which aren't sent back out: and what a hub takes of its home's copy
// (../contacts-copy.ts), which its home sent already.
let fromOthers = 0;
export function quietly(fn: () => void) {
  fromOthers++;
  try {
    fn();
  } finally {
    fromOthers--;
  }
}

// ---------- how each stands with you ----------
// contact: you're each other's contact; asked: you asked them to be. The connection takes what each may send by these.
export function relOf(uid: string): string[] {
  const m = me();
  if (!m) return [];
  const rel = new Set<string>();
  if (contactOf(uid, m.id)) rel.add("contact");
  const c = contactRecord(uid, m.id);
  if (c && !c.at && c.ask === m.id) rel.add("asked");
  for (const x of extraRel) for (const r of x(uid)) rel.add(r);
  return [...rel];
}
// What other parts add (groups and the like you share: ./people-spaces.ts).
const extraRel: ((uid: string) => string[])[] = [];
export const addRel = (fn: (uid: string) => string[]) => extraRel.push(fn);
let syncing = false;
export function syncRel() {
  if (syncing) return;
  syncing = true;
  setImmediate(() => {
    syncing = false;
    for (const r of connection.people.people()) connection.setRel(r.user_id, relOf(r.user_id));
  });
}

// A contacts connection that's just up (at start, or taken over with a hub's copy) has them all.
connection.onUp(syncRel);

// One person's, now: before a message that needs their agentbook to take what they send next.
export const syncRelNow = (uid: string) => connection.setRel(uid, relOf(uid));
// Everything they may see, again: asked of someone who just let you see more, as what they sent before your page knew
// it may have been refused.
export const wantAll = (uid: string) => connection.send(uid, "want", { id: "*" }, "want:*");

// ---------- what came in ----------
export type Who = Parameters<Parameters<typeof connection.on>[1]>[1];
const bodyOf = <T>(row: InboxRow) => row.body as T;

// Someone asks to be your contact (with what they said), or takes their ask back. Nobody gets anything until you say
// yes. An ask into a group, task, page or note of yours is ./people-spaces.ts's.
connection.on("ask", (row, who) => {
  const m = me();
  const b = bodyOf<{ note?: string; space?: string }>(row);
  if (!m || b.space || contactOf(who.user_id, m.id)) return;
  quietly(() => commit({ t: "contact", user: who.user_id, person: m.id, act: "ask", note: b.note ? String(b.note).slice(0, 500) : null }));
  log(`contacts: @${who.handle} asks to be your contact`);
  syncRel();
});
connection.on("take_back", (row, who) => {
  const m = me();
  const b = bodyOf<{ space?: string }>(row);
  if (!m || b.space) return;
  if (contactRecord(who.user_id, m.id)?.ask === who.user_id) quietly(() => commit({ t: "contact", user: who.user_id, person: m.id, act: "take_back" }));
  syncRel();
});
// Their answer to your ask: yes, and you're contacts, so each can put the other on things; or no.
connection.on("answer", (row, who) => {
  const m = me();
  const b = bodyOf<{ yes: boolean }>(row);
  const c = m ? contactRecord(who.user_id, m.id) : null;
  if (!m || !c || c.at || c.ask !== m.id) return;
  quietly(() => commit({ t: "contact", user: who.user_id, person: m.id, act: b.yes ? "yes" : "no" }));
  log(`contacts: @${who.handle} ${b.yes ? "said yes: you're contacts" : "said no"}`);
  syncRelNow(who.user_id);
  if (b.yes) wantAll(who.user_id);
  syncRel();
});
// They removed you: you're not contacts any more, and each is off everything of the other's (./contacts.ts).
connection.on("remove", (row, who) => {
  const m = me();
  if (!m || !contactRecord(who.user_id, m.id)) return;
  quietly(() => commit({ t: "contact", user: who.user_id, person: m.id, act: "remove" }));
  for (const fn of removeHooks) void fn(who);
  log(`contacts: @${who.handle} removed you from their contacts`);
  syncRel();
});
// What else a remove takes (./contacts.ts: everything of yours they were on).
const removeHooks: ((who: Who) => void | Promise<void>)[] = [];
export const onRemoved = (fn: (who: Who) => void | Promise<void>) => removeHooks.push(fn);

// ---------- what goes out ----------
// You answered an invite by email: the relay lets go of it (./email-invites.ts).
const answeredHooks: (() => void)[] = [];
export const onInviteAnswered = (fn: () => void) => answeredHooks.push(fn);
const OUT: Record<string, [Kind, Record<string, unknown>]> = { ask: ["ask", {}], take_back: ["take_back", {}], yes: ["answer", { yes: true }], no: ["answer", { yes: false }], remove: ["remove", {}] };
store.onChange((op: Op) => {
  if (op.t !== "contact") return;
  syncRel();
  const m = me();
  if (fromOthers || !m || !connection.db() || op.user !== m.id || !connection.isRemote(op.person)) return;
  // Your answer to their invite by email (./email-invites.ts): their agentbook has no ask of yours to answer, so a yes
  // goes as an ask with their code, which is their yes already; a no, nowhere.
  const invited = op.act === "ask" ? null : connection.people.inviteIn(op.person);
  if (invited && !invited.answered) {
    connection.people.answerInviteIn(op.person);
    for (const fn of answeredHooks) fn();
    if (op.act === "yes") connection.send(op.person, "ask", { invite: invited.code }, "contact");
    if (op.act === "yes" || op.act === "no") return;
  }
  const out = OUT[op.act];
  if (!out) return;
  const [kind, body] = out;
  connection.send(op.person, kind, { ...body, ...(op.act === "ask" && op.note ? { note: op.note } : {}) }, "contact");
});

// ---------- routes ----------
// Your contacts connection: where it runs, how it is, and your invite link.
route("GET", "/api/contacts/connection", (req, res) => {
  if (!req.user || req.user.id !== me()?.id) return fail(res, 403, "Only the page's person has a contacts connection here.");
  ok(res, { connection: connection.status() });
});
// Someone to ask to be your contact: by the invite link they gave you (their row here, made the first time, with a hello
// to their agentbook for their card), or by the username of someone your page knows already. Nobody else can be found.
// Then they're asked as anyone is (/api/people/:username/contact).
route("POST", "/api/people/find", async (req, res) => {
  if (!req.user || req.user.id !== me()?.id) return fail(res, 403, "Only the page's person has contacts elsewhere.");
  const b = await readBody<{ link?: string; handle?: string }>(req);
  if (b.link) {
    const r = connection.fromInvite(String(b.link));
    if ("error" in r) return fail(res, r.status, r.error);
    syncRel();
    return ok(res, { user: r.user, remote: remoteInfo(r.user.id) });
  }
  const handle = String(b.handle || "").trim().replace(/^@/, "").toLowerCase();
  const known = accounts.byUsername(handle);
  if (!known || known.deleted || known.id === me()?.id) return fail(res, 404, `Nobody here is @${handle}. To add someone on another agentbook, paste the invite link they gave you.`);
  ok(res, { user: known, remote: remoteInfo(known.id) });
});

// What the page shows of someone elsewhere: their @handle, whether their agentbook answered last time, and how many
// messages wait for it. Null for someone on this page.
export function remoteInfo(uid: string): { handle: string; reach: { ok: boolean; at: number } | null; waiting: number } | null {
  const r = connection.remote(uid);
  if (!r) return null;
  const reach = connection.reachOf(uid);
  return { handle: r.handle, reach: reach ? { ok: reach.ok, at: reach.at } : null, waiting: connection.waitingFor(uid) };
}
