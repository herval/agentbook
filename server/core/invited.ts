// Whom you invited to be your contact who hasn't answered: someone you know here already, asked (follows.ts's
// contactRecord), or an address an invite by email went to (../api/email-invites.ts). And what you shared with them
// meanwhile (shares_waiting, ../storage/people.ts), which goes out once they accept (../api/invited.ts).
import { ACCOUNT } from "../config.ts";
import { ROLE_WORDS } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { ShareWaitingRow } from "../storage/people.ts";
import { connection } from "../api/contacts-connection.ts";
import { liveAccount } from "./follows.ts";
import { accounts, state } from "./state.ts";

// `who`: their user id, or the address; `user`: what the page calls them by, their username or the address.
export interface Invited {
  who: string;
  user: string;
  at: string;
}
export const isAddress = (who: string) => who.includes("@");
export const calledBy = (user: string) => (isAddress(user) ? user : `@${user}`);
// On another agentbook: whoever is invited by email has their own.
export const isAway = (who: string) => isAddress(who) || connection.isRemote(who);

export function invitedBy(uid: string): Invited[] {
  const out: Invited[] = [];
  for (const c of Object.values(state.contacts || {})) {
    if (c.at || c.ask !== uid) continue;
    const other = c.a === uid ? c.b : c.a;
    if (liveAccount(other)) out.push({ who: other, user: accounts.byId(other)!.username, at: c.ask_at || "" });
  }
  // Invites by email go through the connection of the page's person.
  if (uid === ACCOUNT?.person) {
    const now = new Date().toISOString();
    for (const i of connection.people.emailInvites()) if (i.expires > now) out.push({ who: i.email, user: i.email, at: i.at });
  }
  return out;
}

// What waits for the ones `uid` invited, each with its invite. One whose invite is over waits for nobody.
export function waitingFor(uid: string, invited = invitedBy(uid)): (ShareWaitingRow & { role: Role; invite: Invited })[] {
  const by = new Map(invited.map((i) => [i.who, i]));
  if (!by.size) return [];
  return connection.people.sharesWaiting().flatMap((w) => (w.owner === uid && by.has(w.who) && w.role in ROLE_WORDS ? [{ ...w, role: w.role as Role, invite: by.get(w.who)! }] : []));
}
// Kept for each of them, until they accept.
export function waitWith(uid: string, space: string, them: { who: string; role: Role }[] | undefined): void {
  const at = new Date().toISOString();
  for (const { who, role } of them || []) connection.people.putShareWaiting({ owner: uid, space, who, role, at });
}
