// Sharing with someone you invited who isn't your contact yet: by their username, or the address an invite by email went
// to. Nothing of yours goes to them until they accept. It's kept (shares_waiting, ../storage/people.ts), shows as pending
// on what it's on, and goes out as they become your contact, through the same route you'd have put them on it with: so
// someone on another agentbook is asked into a group, a task, a page or a doc then, as any contact is (./people-spaces.ts),
// and is on a thread or an agent at once. It goes with the invite: taken back, declined, or run out.
//
// What a thread that hasn't started waits with (launch:<id>, ./thread-people.ts) becomes the thread's as it starts.
import type { Op } from "../../plugin/shared/ops.ts";
import { ROLES_ON } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { ShareWaitingRow } from "../storage/people.ts";
import { contactOf, contactRecord } from "../core/follows.ts";
import { askRoute, fail, ok, readBody, route, str } from "../core/http.ts";
import { calledBy, invitedBy, isAddress, isAway, waitWith, waitingFor } from "../core/invited.ts";
import { noRole } from "../core/may.ts";
import { agentRef, ownerOf } from "../core/refs.ts";
import { pushLive } from "../core/services.ts";
import { accounts, log, store } from "../core/state.ts";
import { connection } from "./contacts-connection.ts";
import { onEmailTaken } from "./email-invites.ts";
import { fullAccessIn, onlyViewer, ownerOfSpace } from "./people-spaces.ts";
import { threadOwnerId } from "./tasks.ts";
import { viewSources } from "./views.ts";

type Kind = "group" | "page" | "task" | "note" | "thread" | "agent";
// The route someone is put on each with.
const AT: Record<Kind, (id: string) => string> = {
  group: (id) => `/api/groups/${id}/members`,
  page: (id) => `/api/pages/${id}/contributors`,
  task: (id) => `/api/tasks/${id}/people`,
  note: (id) => `/api/notes/${id}/people`,
  thread: (id) => `/api/threads/${id}/people`,
  agent: (id) => `/api/agents/${id}/people`,
};
const rolesOf = (kind: Kind): readonly Role[] => ROLES_ON[kind === "agent" ? "thread" : kind];
const partsOf = (space: string): { kind: Kind; id: string } | null => {
  const at = space.indexOf(":");
  const kind = space.slice(0, at) as Kind;
  return Object.hasOwn(AT, kind) ? { kind, id: space.slice(at + 1) } : null;
};
// Whose it is (an account id), while it's there to be on.
function ownerId(space: string): string | null {
  const x = partsOf(space);
  if (!x) return null;
  if (x.kind === "thread") return threadOwnerId(x.id) || null;
  if (x.kind === "agent") return ownerOf(agentRef(x.id)?.D)?.id || null;
  return ownerOfSpace(space);
}

// Put someone you invited on something of yours (`user`, `role`), give them another role there, or take them off
// (`remove`).
route("POST", "/api/invited/:kind/:id", async (req, res, { params }) => {
  const b = await readBody<{ user?: string; role?: unknown; remove?: boolean }>(req);
  if (!req.user) return fail(res, 403, "A person shares things, not a machine.");
  const space = `${params.kind}:${params.id}`;
  const x = partsOf(space);
  if (!x || ownerId(space) !== req.user.id) return fail(res, 404, "Nothing of yours by that id.");
  const user = str(b.user, 254).trim().replace(/^@/, "");
  const known = isAddress(user) ? null : accounts.byUsername(user);
  // They accepted since the page last heard: put on it as any contact is.
  if (known && contactOf(req.user.id, known.id)) {
    const r = await askRoute(req.user, "POST", AT[x.kind](encodeURIComponent(x.id)), { user: known.username, role: b.role, remove: b.remove });
    return r.status < 300 ? ok(res, r.body) : fail(res, r.status, String(r.body.error || "Couldn't share."));
  }
  const who = invitedBy(req.user.id).find((i) => i.user === user)?.who;
  if (!who) return fail(res, 404, `You have no invite waiting for ${user ? calledBy(user) : "them"}.`);
  if (b.remove) connection.people.dropShareWaiting(space, who);
  else {
    const roles = rolesOf(x.kind);
    if (!roles.includes(b.role as Role)) return fail(res, 400, noRole(roles as Role[]));
    const role = b.role as Role;
    // What would keep them off it then is said now.
    if (isAway(who)) {
      const off = connection.whyNot();
      const no = off ? { error: off, status: 409 } : x.kind === "thread" || x.kind === "agent" ? null : onlyViewer(space, calledBy(user), role) || fullAccessIn(space);
      if (no) return fail(res, no.status, no.error);
    }
    waitWith(req.user.id, space, [{ who, role }]);
  }
  pushLive();
  ok(res, { user, waits: !b.remove });
});

// Whom you invited, for Share's Add; and who waits on what, with those asked onto each who haven't answered.
viewSources.push((req, v) => {
  if (!req.user || req.user.as) return;
  const invited = invitedBy(req.user.id);
  v.invited = invited.map(({ user, at }) => ({ user, at }));
  v.asked ||= {};
  for (const w of waitingFor(req.user.id, invited)) if (ownerId(w.space) === req.user.id) (v.asked[w.space] ||= []).push({ user: w.invite.user, role: w.role, at: w.invite.at, invited: true });
});

// ---------- they answered ----------
async function goesOut(w: ShareWaitingRow): Promise<void> {
  const owner = accounts.byId(w.owner);
  const u = accounts.byId(w.who);
  const x = partsOf(w.space);
  if (!owner || !u || !x) return;
  // Not from here, or not yet: it goes once your contacts connection is up.
  if (connection.isRemote(u.id) && connection.whyNot()) return;
  if (!connection.people.dropShareWaiting(w.space, w.who)) return;
  const r = await askRoute(owner, "POST", AT[x.kind](encodeURIComponent(x.id)), { user: u.username, role: w.role }).catch((e: Error) => ({ status: 500, body: { error: e.message } }));
  log(`contacts: @${u.username} accepted, so ${r.status < 300 ? `they're put on ${w.space}` : `they'd be put on ${w.space}, but: ${r.body.error || r.status}`}`);
}
// What waits between two people, now: they're contacts, and it goes out; nobody's asking the other any more, and it's gone.
async function settle(x: string, y: string): Promise<void> {
  const rows = connection.people.sharesWaiting().filter((w) => partsOf(w.space) && ((w.owner === x && w.who === y) || (w.owner === y && w.who === x)));
  if (!rows.length) return;
  for (const w of rows) {
    if (contactOf(x, y)) await goesOut(w);
    else if (contactRecord(x, y)?.ask !== w.owner) connection.people.dropShareWaiting(w.space, w.who);
  }
  pushLive();
}
const settleSoon = (x: string, y: string) => setImmediate(() => void settle(x, y).catch((e: Error) => log(`contacts: what waited for someone you invited: ${e.message}`)));
const settleAll = (is: (w: ShareWaitingRow) => boolean = () => true) => {
  for (const w of connection.people.sharesWaiting()) if (!isAddress(w.who) && is(w)) settleSoon(w.owner, w.who);
};
store.onChange((op: Op) => {
  if (op.t === "contact") settleSoon(op.user, op.person);
  else if (op.t === "thread.start" && op.launch) {
    const space = `thread:${op.post}`;
    connection.people.moveSharesWaiting({ space: `launch:${op.launch}` }, space);
    settleAll((w) => w.space === space);
  }
  // It never started.
  else if (op.t === "launch.people" && !op.people) for (const w of connection.people.sharesWaiting()) if (w.space === `launch:${op.lid}`) connection.people.dropShareWaiting(w.space, w.who);
});
// Whoever took an invite by email is someone here now: what waited for the address waits for them.
onEmailTaken((email, uid) => {
  connection.people.moveSharesWaiting({ who: email }, uid);
  settleAll((w) => w.who === uid);
});
// One left from before a restart, or from while the connection was down.
connection.onUp(() => settleAll());
