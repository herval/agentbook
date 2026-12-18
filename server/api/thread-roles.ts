// What someone put on a thread does there beyond seeing it, by their role (plugin/shared/roles.ts; core/follows.ts's
// threadMay). A Commenter's words are held for its owner, who sends them on (./people-comments.ts). An Editor's, and an
// Owner's, go to its agent as they come, named as theirs, as long as two things hold:
//
//   - its machine takes a message unsigned. One that takes them only with its owner's passkey gets none without it: they
//     wait for its owner, as a Commenter's do.
//   - the thread isn't in Full access. One with an Editor or an Owner can't go into it, and someone isn't made one while it
//     is: what they write would run without anyone asked.
//
// Its permission prompts, its questions and its settings stay its owner's. A thread of a person's own (a talk) has no agent
// to message, so no Editors.

import { aRole, atLeast, ROLES_ON } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import { allowedText } from "../../plugin/shared/people-said.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import { threadCapsOf } from "../../plugin/shared/runtimes.ts";
import type { User } from "../accounts.ts";
import { takesUnsigned } from "../core/commands.ts";
import { threadPeopleRows, threadRole } from "../core/follows.ts";
import { fullAccessGuards } from "../core/guards.ts";
import { ownerOf, postRef } from "../core/refs.ts";
import { log, relay } from "../core/state.ts";
import type { Answer, PostRef } from "../core/types.ts";

// The roles there are on a thread.
export const threadRoles = (id: string): Role[] => (isTalkId(id) ? ROLES_ON.thread.filter((r) => r !== "edit") : ROLES_ON.thread);

// Who messages its agent, by username.
const writers = (id: string): string[] => threadPeopleRows(id).filter((x) => atLeast(x.role, "edit")).map((x) => x.user);
const names = (xs: string[]): string => xs.map((x) => `@${x}`).join(", ").replace(/, ([^,]*)$/, " and $1");
fullAccessGuards.push(({ post }) => {
  const them = post && !isTalkId(post) ? writers(post) : [];
  return them.length ? `No Full access while ${names(them)} can message this agent.` : null;
});
// Why someone can't be given a role there now, or null.
export function roleRefused(id: string, who: string, role: Role): string | null {
  const p = atLeast(role, "edit") ? postRef(id) : null;
  return p?.s.mode === "full" ? `This thread runs in Full access, so @${who} can't be ${aRole(role)}. Change the mode first.` : null;
}
// The machine a thread's agent runs on, when it takes a message only with its owner's passkey: an Editor's wait for them.
export const waitsSigned = (p: PostRef): string | null => (takesUnsigned(p.D, "post.deliver", { post: p.local, text: "" }) ? null : p.D.name);

// What an Editor or an Owner says in a thread, to its agent: whether it went (or waits for its machine to be back), or is
// for its owner to send on.
export async function tellAgent(p: PostRef, who: User, text: string): Promise<boolean> {
  const role = threadRole(who.id, p.id);
  const owner = ownerOf(p.D);
  if (!owner || !role || !atLeast(role, "edit") || p.s.archived || p.s.off || p.s.mode === "full" || !threadCapsOf(p.s).replies) return false;
  // `own`: none of it is its owner's words, so what it names puts their agent on nothing (./agents-on.ts).
  const args = { post: p.local, text: allowedText(who.username, text, owner.display_name || owner.username, aRole(role)), own: "", ...(p.s.busy ? { queue: true } : {}) };
  if (relay.startError(p.D, "post.deliver", args) || !takesUnsigned(p.D, "post.deliver", args)) return false;
  const r = (await relay.command(p.D, "post.deliver", args, { by: owner.username, wait: 20e3 }).catch((e: Error) => ({ error: e.message }))) as Answer;
  if (r?.error) log(`threads: @${who.username}'s message to ${p.id} didn't go, so it waits for @${owner.username}: ${r.error}`);
  return !r?.error;
}
