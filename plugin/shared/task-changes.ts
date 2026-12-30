// What happened to a task that moves its card up the feed, oldest first: added (or left for you by an agent's thread,
// or brought in by a connector), given to a person, sent to an agent, a thread taking it up or linked to it, put on a page,
// someone joining it, a pull request put in, opened, merged or closed, ticked off, and reopened. Editing its words doesn't
// count, nor its threads' own messages (they move their threads' cards), nor what GitHub's checks say.
//
// The server places a task's card by the latest (server/feed.ts); the page says each one (TaskFeedCard). Who did each
// is as the task has it: an account's id on the server, its username on the page (taskSeenBy).

import type { Iso } from "./types.ts";

export type TaskChangeKind = "added" | "given" | "sent" | "started" | "linked" | "page" | "joined" | "pr" | "done" | "reopened";
export interface TaskChange {
  at: Iso;
  kind: TaskChangeKind;
  // The thread it came from or went to, the agent, the person (an id or a username), the page.
  post?: string | null;
  agent?: string | null;
  user?: string | null;
  page?: string;
  // Who it was given to, as it was added or later: a person (an id or a username).
  to?: string | null;
  // How: "you" or "agent" (a link, a page, a tick), "sync" (a connector's tick or reopening).
  by?: string | null;
  // A pull request's: what GitHub said ("opened", "merged", "closed"; "in" when put in by hand), its link and words.
  pr?: string;
  url?: string;
  text?: string;
}
// The fields of a task the changes come from, on the server and on the page alike.
export interface TaskChangeSource {
  at?: Iso | null;
  owner?: string | null;
  from?: string | null;
  source?: { connector?: string | null } | null;
  sent?: { at: Iso; agent?: string | null; post?: string | null; user?: string | null }[];
  posts?: { post: string; at: Iso; by: string; user?: string | null }[];
  pages?: { page: string; at?: Iso | null; by?: string | null }[];
  people?: { user?: string | null; at?: Iso | null; booked?: boolean }[];
  given?: { to: string | null; at: Iso; post?: string | null } | null;
  ship?: { events?: { at: Iso; kind: string; pr?: string; url?: string; text?: string; post?: string }[] } | null;
  done?: boolean;
  done_at?: Iso | null;
  done_by?: string | null;
  done_post?: string | null;
  done_user?: string | null;
  reopened?: { at: Iso; by?: string | null; post?: string | null; user?: string | null } | null;
}

// What GitHub says of a pull request that moves its task: opening, merging and closing it. Its checks don't.
const PR_MOVES = new Set(["opened", "merged", "closed"]);

export function taskChanges(t: TaskChangeSource): TaskChange[] {
  const out: TaskChange[] = [];
  if (t.at) out.push({ at: t.at, kind: "added", ...(t.from ? { post: t.from, by: "agent" } : t.source ? { by: "sync" } : { user: t.owner || null, by: "you" }), ...(t.given?.at === t.at && t.given.to ? { to: t.given.to } : {}) });
  if (t.given?.to && t.given.at !== t.at) out.push({ at: t.given.at, kind: "given", to: t.given.to, ...(t.given.post ? { post: t.given.post, by: "agent" } : { user: t.owner || null, by: "you" }) });
  for (const e of t.sent || []) if (e.at) out.push({ at: e.at, kind: "sent", agent: e.agent || null, post: e.post || null, user: e.user || null });
  // A thread linked when the task was sent to it says nothing new; one that started later (on another machine) has.
  const sentAt = new Map((t.sent || []).filter((e) => e.post).map((e) => [e.post, e.at]));
  for (const e of t.posts || []) {
    if (!e.at || e.post === t.from) continue;
    if (e.by === "sent") {
      if (sentAt.get(e.post) !== e.at) out.push({ at: e.at, kind: "started", post: e.post });
    } else out.push({ at: e.at, kind: "linked", post: e.post, by: e.by, user: e.user || null });
  }
  for (const e of t.pages || []) if (e.at && e.at !== t.at) out.push({ at: e.at, kind: "page", page: e.page, by: e.by || "you" });
  // (Someone who's on it since it was given to them didn't join it.)
  for (const e of t.people || []) if (e.at && e.user && !e.booked) out.push({ at: e.at, kind: "joined", user: e.user });
  for (const e of t.ship?.events || []) {
    if (e.kind === "in") out.push({ at: e.at, kind: "pr", pr: "in", text: e.text, ...(e.url ? { url: e.url } : {}) });
    else if (e.kind === "pr" && PR_MOVES.has(e.pr)) out.push({ at: e.at, kind: "pr", pr: e.pr, text: e.text, ...(e.url ? { url: e.url } : {}), ...(e.post ? { post: e.post } : {}) });
  }
  if (t.reopened?.at) out.push({ at: t.reopened.at, kind: "reopened", by: t.reopened.by || "you", post: t.reopened.post || null, user: t.reopened.user || null });
  if (t.done && t.done_at) out.push({ at: t.done_at, kind: "done", by: t.done_by || "you", post: t.done_post || null, user: t.done_user || null });
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
// When its card last moved up the feed: its latest change.
export const taskMoved = (t: TaskChangeSource): Iso | null => taskChanges(t).at(-1)?.at || t.at || null;
