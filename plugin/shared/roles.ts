// What someone may do with an artifact (a doc, a page, a dashboard, an app or a canvas) its owner put them on: see it
// (`view`), comment on it too (`comment`), or change it (`edit`). Kept as `role` on their entry: a page's contributors
// (types/pages.ts), a doc's people (types/notes.ts). An entry with none is one from before there were roles, and says
// `edit`, which is what everyone on something could do then, so `edit` isn't written down. One from before that still
// says "editor", the one thing a person on a page could be. One this agentbook doesn't know (a newer one's) is `view`:
// never more than it's sure of.
//
// server/core/may.ts says what someone may do with one, all told: their role, or their being its owner (`manage`), or
// only someone it's public to.

export type Role = "view" | "comment" | "edit";
export const ROLES: Role[] = ["view", "comment", "edit"];
// With its owner's: who's on it, who sees it, archiving it.
export type May = Role | "manage";

const RANK: Record<May, number> = { view: 1, comment: 2, edit: 3, manage: 4 };
export const atLeast = (may: May | null | undefined, need: May): boolean => !!may && RANK[may] >= RANK[need];
export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);
// The role an entry says.
export const roleOf = (x: { role?: unknown }): Role => (x.role == null || x.role === "editor" ? "edit" : isRole(x.role) ? x.role : "view");
// The one that lets someone do more.
export const stronger = <T extends May>(a: T, b: T): T => (RANK[b] > RANK[a] ? b : a);
// How an entry keeps it.
export const roleKept = (role: Role): { role?: Role } => (role === "edit" ? {} : { role });

// In words: on the Sharing panel, on the thing's own head when it's less than changing it, and in an invitation
// ("invited you to comment on their doc").
export const ROLE_WORDS: Record<Role, string> = { view: "Can view", comment: "Can comment", edit: "Can edit" };
export const ROLE_HEAD: Record<Role, string> = { view: "View only", comment: "Can comment", edit: "Can edit" };
export const ROLE_VERB: Record<Role, string> = { view: "view", comment: "comment on", edit: "edit" };
