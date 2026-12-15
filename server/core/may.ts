// What a person may do with an artifact: view it, comment on it, edit it, or manage it (its owner's alone), or nothing.
// Every check of it asks here, whichever way it's asked: a click on the page, an agent of theirs (which has its person's
// role, never its own), a request from someone else's agentbook, a figure saving what was set in it, an app's rows.
//
// Someone is on it when its owner put them there, with a role (plugin/shared/roles.ts), and sees it private or not. A
// contact who isn't on it sees it while it's public and not archived, and does no more than that. A doc inside a doc:
// whoever is on one is on those inside it, and has the strongest role there is on the way up.

import { seenAt } from "../policy.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { roleOf, stronger } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import type { Note, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { accounts, firstAdmin, state } from "./state.ts";
import { contactOf } from "./follows.ts";

type Who = Pick<User, "id" | "username"> | null | undefined;

/* ---------- pages, dashboards, apps and canvases ---------- */

// A page's owner: the person whose agent made it, or who made it by hand (the first admin's, for one from before).
export const pageOwner = (p: Pick<Page, "owner">) => p.owner || firstAdmin()?.id || null;
export function pageMay(u: Who, p: Page | null | undefined): May | null {
  if (!u || !p) return null;
  const owner = pageOwner(p);
  if (owner === u.id) return "manage";
  return pageRole(p, u.username) ?? (!p.archived && seenAt(p.visibility, !!owner && contactOf(u.id, owner)) ? "view" : null);
}
// The people who change it, by account id: its owner, and whoever is on it to edit. They see each other's threads on it;
// the others on it don't.
export const pageKeepers = (p: Page): string[] => [pageOwner(p), ...(p.contributors || []).filter((c) => roleOf(c) === "edit").map((c) => accounts.byUsername(c.user)).filter((u) => u && !u.deleted).map((u) => u!.id)].filter((id): id is string => !!id);

/* ---------- docs ---------- */

// A doc, then the ones it's inside of, up.
export const noteChain = (n: Note) => {
  const out: Note[] = [];
  for (let p: Note | null = n, i = 0; p && i < 100; p = p.parent ? state.notes[p.parent] : null, i++) out.push(p);
  return out;
};
// Who's on it besides its owner, by account id: their role, since when, and the doc they have it from when that's one
// it's inside of (`from`; only its owner's count). The nearest of two that are as strong.
export function noteRoles(n: Note): Map<string, { role: Role; at: string; from?: string }> {
  const out = new Map<string, { role: Role; at: string; from?: string }>();
  for (const x of noteChain(n)) {
    if (x.owner !== n.owner) continue;
    for (const p of x.people || []) {
      const was = out.get(p.user);
      const role = roleOf(p);
      if (p.user !== n.owner && (!was || stronger(was.role, role) !== was.role)) out.set(p.user, { role, at: p.at, ...(x.id !== n.id ? { from: x.id } : {}) });
    }
  }
  return out;
}
// The role someone (an account id) has in it as one of its people, or null.
export function noteRole(uid: string | null | undefined, n: Note | null | undefined): Role | null {
  let out: Role | null = null;
  if (uid && n) for (const x of noteChain(n)) for (const p of x.owner === n.owner ? x.people || [] : []) if (p.user === uid) out = out ? stronger(out, roleOf(p)) : roleOf(p);
  return out;
}
export function noteMay(u: Pick<User, "id"> | null | undefined, n: Note | null | undefined): May | null {
  if (!u || !n) return null;
  if (n.owner === u.id) return "manage";
  return noteRole(u.id, n) ?? (!n.archived && seenAt(n.visibility, !!n.owner && contactOf(u.id, n.owner)) ? "view" : null);
}
// The people who change it, as a page's.
export const noteKeepers = (n: Note): string[] => [n.owner, ...[...noteRoles(n)].filter(([id, x]) => x.role === "edit" && !accounts.byId(id)?.deleted).map(([id]) => id)].filter((id): id is string => !!id);

/* ---------- saying no ---------- */

// A role someone sends that isn't one.
export const NO_ROLE = "What may they do with it: view, comment or edit?";

// Why someone who sees one may not do what they asked, to them: `on`, their role when they're on it.
export function mayNot(on: Role | null, need: "comment" | "edit"): string {
  if (need === "comment") return on ? "You can view it, not comment on it." : "Only the people on it can comment on it.";
  return on === "comment" ? "You can comment on it, not change it." : on === "view" ? "You can view it, not change it." : "Only the people on it can change it.";
}
