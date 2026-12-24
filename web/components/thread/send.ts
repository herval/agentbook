// Saying something to a thread as you, from a button rather than its box (a reply it suggested, a draft's Send, a
// card's button, Bring back): held for after the turn while one runs, and what happened to it said in a toast, as the
// box says it. The thread's page reads it again once it went.
import { post } from "../../lib/api.ts";
import type { Reply } from "../../lib/api.ts";
import { calledIn, stuckLine, nudgedLine, waits } from "../../lib/agents.ts";
import { getApp, threadRow } from "../../lib/store.ts";
import { reloadThread } from "../../lib/thread.ts";
import { toast } from "../../lib/toast.ts";

// What a message's answer says happened to it, as a toast (when it simply went in, `sent`, if anything).
export function sentToast(r: Reply, id: string, what = "the message arrives", sent?: string) {
  if (!r.ok || !r.data) return;
  const s = threadRow(id);
  if (r.data.went) toast(`${calledIn(s, true)} had just finished and has the message.`);
  else if (r.data.resumed) toast(`Resuming ${calledIn(s)}.`);
  else if (r.data.queued) toast(waits(r.data, what));
  else if (r.data.stuck === "terminal") toast(stuckLine(s));
  else if (r.data.nudged) toast(nudgedLine(s));
  else if (sent) toast(sent);
}

// Send `text` to thread `id` as your message. `queue`: hold it for after the turn (by default, while it works). `own`: what
// you wrote of it, when that isn't all ("" for a button its agent made). `sent`: sentToast's.
export async function sayToThread(id: string, text: string, { queue, files = [], toastIt = true, own, sent }: { queue?: boolean; files?: string[]; toastIt?: boolean; own?: string; sent?: string } = {}): Promise<Reply> {
  const to = threadRow(id);
  const q = queue ?? (to?.effective === "working" && !to.waking);
  const r: Reply = await post(`/api/sessions/${encodeURIComponent(id)}/messages`, { text, files, ...(q ? { queue: true } : {}), ...(own === undefined ? {} : { own }) }).catch((err) => (toast(err.message), { ok: false }));
  if (toastIt) sentToast(r, id, undefined, sent);
  if (r.ok && getApp().open?.id === id) reloadThread();
  return r;
}
