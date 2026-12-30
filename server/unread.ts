// Pure per-viewer unread derivation for threads.
// Advances only on meaningful events (finished turns, prompts, flagged news, PR updates, others' replies)
// so streaming steps and the viewer's own messages never flip a thread unread.

import type { Iso, NewsItem, Question, ThreadRead, UnreadReason } from "../plugin/shared/types.ts";

export interface Notable {
  at: Iso | null;
  reason: UnreadReason | null;
}

export interface UnreadState {
  unread: boolean;
  unread_reason: UnreadReason | null;
  notable_at: Iso | null;
}

export interface UnreadThreadLike {
  id: string;
  archived?: boolean;
  hidden?: boolean;
  effective?: string;
  turn_ended?: Iso | null;
  ended?: Iso | null;
  goal?: { state: string; since: Iso } | null;
  asking?: { kind?: string; at?: Iso } | null;
  last_messages?: { from?: string; by?: string | null; at?: Iso; queued?: boolean }[];
}

function newer(best: Notable, at: Iso | null | undefined, reason: UnreadReason): Notable {
  if (!at) return best;
  if (!best.at || at > best.at) return { at, reason };
  return best;
}

export function notableOf(
  s: UnreadThreadLike,
  openQuestions: Pick<Question, "post" | "kind" | "asked" | "answered">[],
  postNews: Pick<NewsItem, "kind" | "at">[],
  viewerUsername?: string | null,
): Notable {
  let best: Notable = { at: null, reason: null };

  for (const q of openQuestions) {
    if (q.answered || q.post !== s.id) continue;
    best = newer(best, q.asked, q.kind === "permission" ? "permission" : "question");
  }

  if (s.asking?.at && s.effective === "needs") {
    best = newer(best, s.asking.at, "needs_you");
  }

  // Turn finished (or session ended) marks the thread notable without reacting to mid-stream ticks.
  if (s.effective !== "working") {
    best = newer(best, s.turn_ended || null, "turn");
    // Its goal was met, or stopped at a limit, which its agent says a moment after the turn.
    if (s.goal?.state === "done" || s.goal?.state === "over") best = newer(best, s.goal.since, "turn");
  }

  for (const n of postNews) {
    const r: UnreadReason = n.kind === "pr" ? "pr" : n.kind === "flag" ? "flag" : "turn";
    best = newer(best, n.at, r);
  }

  // Messages from an agent (when not actively streaming) or another person on shared threads/talks.
  const msgs = s.last_messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (!m?.at || m.queued) continue;
    if (m.from === "human") {
      if (m.by && viewerUsername && m.by !== viewerUsername) {
        best = newer(best, m.at, "reply");
      }
      break;
    }
    if (m.from === "agent" && s.effective !== "working") {
      best = newer(best, m.at, "turn");
      break;
    }
  }

  return best;
}

export function unreadStateOf(
  s: UnreadThreadLike,
  notable: Notable,
  readRec: ThreadRead | undefined,
  unreadSince: Iso | null | undefined,
): UnreadState {
  if (s.archived || s.hidden) {
    return { unread: false, unread_reason: null, notable_at: notable.at };
  }
  if (readRec?.manual_unread) {
    return { unread: true, unread_reason: notable.reason || "turn", notable_at: notable.at };
  }
  const readAt = readRec?.read_at || "";
  const since = unreadSince || "";
  const cursor = readAt > since ? readAt : since;
  // Open prompts / asking threads stay unread until explicitly read since that prompt appeared.
  if (s.effective === "needs" && notable.at) {
    const unread = notable.at > readAt;
    return { unread, unread_reason: unread ? notable.reason : null, notable_at: notable.at };
  }
  const unread = !!notable.at && notable.at > cursor;
  return { unread, unread_reason: unread ? notable.reason : null, notable_at: notable.at };
}
