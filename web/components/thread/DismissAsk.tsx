// Takes a thread off Needs you when there's nothing left to do about what its last turn ended asking (its verdict,
// "Needs you" or "Blocked") or the error that stopped it: your mark on the thread, as Archive is, on every device and
// page of yours (plugin/shared/marks.ts). It's idle again and read; asking again later brings it back. An open
// question has Skip instead, a permission prompt Deny, and what a person wrote on it Dismiss on their card.
import { threadName } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { markRead, markUnread } from "../../lib/read.ts";
import { threadRow } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import { seen } from "../post/util.tsx";

// What it's asking that can be dismissed, or null.
export function dismissable(s: Thread | null | undefined): { kind: string; at: string } | null {
  const a = s && s.mine !== false && s.effective === "needs" ? seen(s).asking : null;
  return a?.at && a.kind !== "person" ? a : null;
}
const flag = (id: string, dismissed: string) => post(`/api/sessions/${encodeURIComponent(id)}/flag`, { dismissed });
export async function dismissAsk(s: Thread) {
  const a = dismissable(s);
  if (!a) return;
  const unread = !!(threadRow(s.id) || s).unread;
  if (!(await flag(s.id, a.at)).ok) return;
  if (unread) void markRead(s.id, { silent: true });
  toast(`Dismissed · ${s.title || threadName(s)}`, {
    label: "Undo",
    run: () => void flag(s.id, "").then((r) => r.ok && unread && markUnread(s.id, { silent: true })),
  });
}
// `at`: only while what it asks is this (the reply that asked).
export function DismissAsk({ s, at, className = "ask-skip" }: { s: Thread; at?: string; className?: string }) {
  const a = dismissable(s);
  if (!a || (at && a.at !== at)) return null;
  return (
    <button className={className} type="button" data-dismiss={s.id} onClick={() => void dismissAsk(s)}>
      Dismiss
    </button>
  );
}
