// What someone may do with a thing they were put on: a page (a dashboard, an app, a canvas, slides, a Sheet), a doc, a
// group, a task or a thread. The same words wherever a person or an agent is added:
//
//   view     sees it
//   comment  says something on it too; a thread's goes to its owner, who sends it on to the agent or rejects it
//   edit     changes it (a thread has none: only its owner's words reach its agent on their own)
//   own      with whoever made it: who's on it and what they may do, who sees it, its name, archiving it
//
// Kept as `role` on their entry: a page's contributors (types/pages.ts), a doc's people (types/notes.ts), a group's
// members (types/groups.ts), a task's people (types/tasks.ts), a thread's (types/server.ts), and the agents on any of
// them (agents-on.ts). An entry with none is one from before there were roles, and says what everyone on that thing could
// do then: `edit`, so `edit` isn't written down; on a thread, `comment` (threadRoleOf), where it always is, and what an
// `edit` from when threads had Editors is now. One from
// before that still says "editor", the one thing a person on a page could be. One this agentbook doesn't know (a newer
// one's) is `view`: never more than it's sure of.
//
// Whoever made a thing is on no list: `manage` is theirs alone. What runs as them stays with them (a page's routines and
// connectors, a group's CLAUDE.md, a thread's permission prompts), and nobody takes them off.
//
// server/core/may.ts says what someone may do with one, all told: their role, or having made it, or only being in a
// group it's in.

export type Role = "view" | "comment" | "edit" | "own";
export const ROLES: Role[] = ["view", "comment", "edit", "own"];
export type May = Role | "manage";

// The roles each kind of thing has: a group and a task have no comments of their own, and nobody else writes to a
// thread's agent.
export type RoleThing = "page" | "note" | "group" | "task" | "thread";
const NO_COMMENTS: Role[] = ["view", "edit", "own"];
export const ROLES_ON: Record<RoleThing, Role[]> = { page: ROLES, note: ROLES, group: NO_COMMENTS, task: NO_COMMENTS, thread: ["view", "comment", "own"] };
// A role as that kind has it: one it doesn't have is the next one down.
export const roleOn = (kind: RoleThing, role: Role): Role => ROLES_ON[kind].findLast((r) => atLeast(role, r)) || "view";
export const isRoleOn = (kind: RoleThing, v: unknown): v is Role => (ROLES_ON[kind] as readonly unknown[]).includes(v);

const RANK: Record<May, number> = { view: 1, comment: 2, edit: 3, own: 4, manage: 5 };
export const atLeast = (may: May | null | undefined, need: May): boolean => !!may && RANK[may] >= RANK[need];
export const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);
// The role an entry says.
export const roleOf = (x: { role?: unknown }): Role => (x.role == null || x.role === "editor" ? "edit" : isRole(x.role) ? x.role : "view");
// The same of someone on a thread, where an entry with none is someone who could write to its owner.
export const threadRoleOf = (x: { role?: unknown }): Role => (x.role == null ? "comment" : roleOn("thread", roleOf(x)));
// Whether someone's copy of a thread on another agentbook says they write nothing on it: `view_only` (server/publish.ts),
// or, from an agentbook that doesn't send that yet, their role, if they were put on the thread itself.
export const viewsOnly = (x: { role?: unknown; view_only?: unknown }): boolean => !!x.view_only || (x.role != null && threadRoleOf(x) === "view");
// The one that lets someone do more, and the one that lets them do less.
export const stronger = <T extends May>(a: T, b: T): T => (RANK[b] > RANK[a] ? b : a);
export const weaker = <T extends May>(a: T, b: T): T => (RANK[b] < RANK[a] ? b : a);
// As a role anyone can be given: what its maker may do, at most.
export const roleFrom = (may: May): Role => (may === "manage" ? "own" : may);
// How an entry keeps it (a thread's always says).
export const roleKept = (role: Role): { role?: Role } => (role === "edit" ? {} : { role });

// In words, wherever one shows: the role picker, a row of who's on it, an invitation, what an agent is told.
export const ROLE_WORDS: Record<Role, string> = { view: "Viewer", comment: "Commenter", edit: "Editor", own: "Owner" };
// "a Viewer", "an Editor".
export const aRole = (role: Role): string => `${/^[EO]/.test(ROLE_WORDS[role]) ? "an" : "a"} ${ROLE_WORDS[role]}`;
