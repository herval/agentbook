// Optimistic per-thread read/unread state mutations, synced with /api/threads/:id/{read,unread} and SSE.
import { useEffect } from "react";
import { post } from "./api.ts";
import { setPref } from "./hooks.ts";
import { MODE_KEY } from "./app-mode.ts";
import { go, openHref, replaceHash } from "./route.ts";
import { getApp, setApp, threadRow, useApp } from "./store.ts";
import { toast } from "./toast.ts";
import type { ThreadCard } from "../../plugin/shared/api.ts";
import type { Thread } from "./types.ts";
import { threadName } from "./agents.ts";

const REASON_LABELS: Record<string, string> = {
  permission: "Permission",
  question: "Question",
  needs_you: "Needs you",
  turn: "Turn finished",
  pr: "PR update",
  flag: "Flagged",
  reply: "New reply",
};

export const unreadReasonLabel = (reason: string | null | undefined, needs = false): string =>
  (reason && REASON_LABELS[reason]) || (needs ? "Needs you" : "Unread");

// Whether a thread's row has something new, or one of a run's steps does: what a step asks shows on the run.
export const newOn = ({ rows, more }: ReturnType<typeof getApp>, id: string): boolean => {
  const s = rows[id] || more[id];
  return !!s && (!!s.unread || (!!s.pipeline && Object.values(rows).some((r) => r.unread && (r.under || r.started_from) === id)));
};

// Tracks threads explicitly marked unread on their own page so the 1.2s auto-read timer doesn't undo the click.
const manuallyKept = new Set<string>();
export const wasManuallyKept = (id: string) => manuallyKept.has(id);
export const clearManualKeep = (id: string) => manuallyKept.delete(id);
// A thread on screen (its page, the one open in the Workbench or the chat): read once it's been in view a moment, unless you
// marked it unread yourself while it was.
export function useReadInView(id: string | null, unread: boolean) {
  // First: one you marked unread and left is read as you open it again.
  useEffect(() => {
    if (id) clearManualKeep(id);
  }, [id]);
  useEffect(() => {
    if (!id || !unread || wasManuallyKept(id)) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (document.visibilityState !== "visible" || wasManuallyKept(id)) return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible" && !wasManuallyKept(id)) void markRead(id, { silent: true });
      }, 1200);
    };
    schedule();
    const onVis = () => {
      if (timer) clearTimeout(timer);
      schedule();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [id, unread]);
}

function patchUnread(ids: string[], unread: boolean) {
  if (!ids.length) return;
  const idSet = new Set(ids);
  const s = getApp();
  let rowsChanged = false;
  const rows = { ...s.rows };
  const more = { ...s.more };
  let deltaUpdates = 0;

  for (const id of idSet) {
    const existing = rows[id] || more[id] || (s.feed?.records[`thread:${id}`] as Thread | undefined);
    if (existing && !!existing.unread !== unread && existing.effective !== "needs") {
      deltaUpdates += unread ? 1 : -1;
    }
    if (rows[id] && !!rows[id].unread !== unread) {
      rows[id] = { ...rows[id], unread, ...(unread ? {} : { unread_reason: null }) };
      rowsChanged = true;
    }
    if (more[id] && !!more[id].unread !== unread) {
      more[id] = { ...more[id], unread, ...(unread ? {} : { unread_reason: null }) };
      rowsChanged = true;
    }
  }

  let feed = s.feed;
  if (feed) {
    let feedChanged = false;
    const records = { ...feed.records };
    for (const id of idSet) {
      const k = `thread:${id}`;
      const rec = records[k] as ThreadCard | undefined;
      if (rec && !!rec.unread !== unread) {
        records[k] = { ...rec, unread, ...(unread ? {} : { unread_reason: null }) };
        feedChanged = true;
      }
    }
    if (feedChanged) {
      const prevUnread = feed.counts.states.unread ?? 0;
      const nextUnread = Math.max(0, prevUnread + (unread ? idSet.size : -idSet.size));
      feed = { ...feed, records, counts: { ...feed.counts, states: { ...feed.counts.states, unread: nextUnread } } };
    }
  }

  let open = s.open;
  if (open?.detail && idSet.has(open.id) && !!open.detail.unread !== unread) {
    open = { ...open, detail: { ...open.detail, unread, ...(unread ? {} : { unread_reason: null }) } };
  }

  let data = s.data;
  if (data?.unread_counts && deltaUpdates !== 0) {
    const updates = Math.max(0, data.unread_counts.updates + deltaUpdates);
    data = { ...data, unread_counts: { ...data.unread_counts, updates, total: data.unread_counts.needs + updates } };
  }

  if (rowsChanged || feed !== s.feed || open !== s.open || data !== s.data) {
    setApp({ ...(rowsChanged ? { rows, more } : {}), ...(feed !== s.feed ? { feed } : {}), ...(open !== s.open ? { open } : {}), ...(data !== s.data ? { data } : {}) });
  }
}

export async function markRead(id: string, { silent = false, label }: { silent?: boolean; label?: string } = {}) {
  clearManualKeep(id);
  const t = threadRow(id);
  const needs = t?.effective === "needs";
  const name = label || (t?.label ? threadName(t) : t?.title) || "thread";
  patchUnread([id], false);
  const r = await post(`/api/threads/${encodeURIComponent(id)}/read`, {});
  if (!r.ok) {
    patchUnread([id], true);
    return false;
  }
  if (!silent) {
    toast(needs ? `Marked read · ${name} stays in Needs you` : `Marked read · ${name}`, {
      label: "Undo",
      run: () => void markUnread(id, { silent: true }),
    });
  }
  return true;
}

export async function markUnread(id: string, { silent = false, label }: { silent?: boolean; label?: string } = {}) {
  manuallyKept.add(id);
  const t = threadRow(id);
  const name = label || (t?.label ? threadName(t) : t?.title) || "thread";
  patchUnread([id], true);
  const r = await post(`/api/threads/${encodeURIComponent(id)}/unread`, {});
  if (!r.ok) {
    manuallyKept.delete(id);
    patchUnread([id], false);
    return false;
  }
  if (!silent) {
    toast(`Kept unread · ${name}`, {
      label: "Undo",
      run: () => void markRead(id, { silent: true }),
    });
  }
  return true;
}

export async function markAllRead(posts?: string[]) {
  const s = getApp();
  const ids =
    posts ||
    Object.values(s.rows)
      .filter((t) => t.unread && t.effective !== "needs" && !t.archived && !t.hidden)
      .map((t) => t.id);
  if (!ids.length) {
    toast("No unread updates to clear.");
    return false;
  }
  patchUnread(ids, false);
  const r = await post("/api/feed/read-all", { posts: ids });
  if (!r.ok) {
    patchUnread(ids, true);
    return false;
  }
  toast(`Marked ${ids.length} ${ids.length === 1 ? "update" : "updates"} read`, {
    label: "Undo",
    run: () => {
      for (const id of ids) void markUnread(id, { silent: true });
    },
  });
  return true;
}

const EMPTY_COUNTS = { total: 0, needs: 0, updates: 0 };
export function useUnreadCounts() {
  return useApp((s) => s.data?.unread_counts || EMPTY_COUNTS);
}

export function openInbox() {
  setPref(MODE_KEY, "inbox");
  const r = getApp().route;
  if (r.name !== "feed") go("#/");
  else replaceHash(openHref(r));
}
