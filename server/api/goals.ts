// Goals on the server (plugin/shared/goals.ts, design/goals.md): the bar's buttons, sent to the thread's machine, which
// keeps the goal and holds it, lets it go and wakes it (plugin/cli/goals.ts); and what that machine doesn't see, which it's
// told as it happens: a pull request of the lead's, or of a thread it started, that merged, closed or went bad, and a task
// in the group it leads that was added, ticked off or put back.
//
// Only your primary hub tells (design/primary-hub.md): every hub hears the same.

import { limitFrom } from "../../plugin/shared/goals.ts";
import { prWhat } from "../../plugin/shared/hooks.ts";
import { capsOf } from "../../plugin/shared/runtimes.ts";
import { agentStarted } from "../../plugin/shared/subthreads.ts";
import type { HookWhat, PrLineKind } from "../../plugin/shared/types.ts";
import type { Device } from "../relay.ts";
import { accounts, relay, state, store } from "../core/state.ts";
import { fail, readBody, route, str } from "../core/http.ts";
import { signedOnly, steer } from "../core/commands.ts";
import { primaryHere } from "../core/machines.ts";
import { allPosts, markAll, ownerOf, postRef } from "../core/refs.ts";
import { postOr404 } from "../core/follows.ts";
import { goalsOwn, hasGoal, heldTo } from "../core/reach.ts";
import type { PostRef } from "../core/types.ts";
import { hasIt } from "./guests.ts";
import { flagsSoon } from "./task-ship.ts";

const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);

/* ---------- its person's buttons ---------- */

const DOES = new Set(["set", "words", "pause", "resume", "limit", "clear"]);
// A thread's goal: a new one (`do`: "set", its words in `text`), other words for the one it has ("words"), held ("pause")
// or going again ("resume"), a limit on what it uses, or none any more ("limit", `limit`: { rounds?, tokens?, ms? } or
// null), or no goal ("clear"). Its owner's.
route("POST", "/api/sessions/:id/goal", async (req, res, { params }) => {
  const b = await readBody<{ do?: string; text?: string; limit?: unknown }>(req);
  const p = postOr404(req, res, params.id, "own");
  if (!p) return;
  const what = String(b.do || "");
  if (!DOES.has(what)) return fail(res, 400, "agentbook can't do that with a goal.");
  if (p.s.cloud || (!p.s.goal && !capsOf(p.agent?.kind).goals)) return fail(res, 409, `${p.agent?.name || "This agent"} has no goals.`);
  if (!relay.online(p.D)) return fail(res, 503, `${p.D.name} is offline.`);
  const text = what === "set" || what === "words" ? str(b.text, 8000).trim() : "";
  // One that goes on is back from the archive, as one that's written to is.
  if (p.s.archived && (text || what === "resume")) {
    markAll(p, "post", { t: "session.flag", archived: false });
    flagsSoon(ownerOf(p.D)?.id);
  }
  await steer(req, res, p.D, "post.goal", { post: p.local, do: what, ...(text ? { text } : {}), ...(b.limit !== undefined ? { limit: limitFrom(b.limit) } : {}) }, { wait: 60e3 });
});

/* ---------- what a lead hears ---------- */

// What of a pull request wakes one: that it's over, or that it can't go on as it is. For anything else, ab_when.
const PR_WAKES = new Set<HookWhat>(["merged", "closed", "checks_failed", "changes_requested", "conflicts"]);

// The lead whose thread it is: itself, or the nearest that started it. One a fallback has taken over hears by that one,
// and one whose goal its person holds once that goes on (plugin/cli/goals.ts).
function leadOver(p: PostRef): PostRef | null {
  const st = p.D.store.state;
  const seen = new Set<string>();
  for (let s: PostRef["s"] | undefined = p.s; s && !seen.has(s.id); s = agentStarted(s) ? st.sessions[s.started_from!] : undefined) {
    seen.add(s.id);
    const by = postRef(relay.idOf(p.D, s.id));
    if (by && hasGoal(by)) return hasIt(by);
  }
  return null;
}
// -> whether its machine has it, for one that waits for that (`wait`) and says it again if not. What that machine never took
// is taken back then; one it took and hasn't answered goes to it again by itself (relay.ts).
export async function tellLead(p: PostRef, text: string, wait = 0): Promise<boolean> {
  // One that runs only what its person signs hears nothing of its server's.
  if (signedOnly(p.D)) return false;
  const r = await relay.command(p.D, "post.goal_news", { post: p.local, text: text.slice(0, 2000) }, { by: ownerOf(p.D)?.username || null, wait }).catch((e: Error) => ({ error: e.message }));
  if (r?.error) {
    log(`goals: ${p.D.name} wasn't told: ${r.error}`);
    return false;
  }
  const waits = r && "queued" in r ? r.queued : null;
  return !waits || !wait || !relay.cancel(p.D, waits);
}
const tell = (p: PostRef, text: string): void => void tellLead(p, text);

// A machine's op (main.ts's onChange): a line about a pull request of one of its threads.
export function goalsHear(D: Device, op: { t?: string; post?: string; text?: string; pr?: { kind?: PrLineKind; what?: string | null; url?: string } | null } | null | undefined): void {
  if (op?.t !== "session.update" || !op.pr?.url || !op.post || !primaryHere()) return;
  const what = prWhat(op.pr.kind, op.text || "", op.pr.what);
  const p = what && PR_WAKES.has(what) ? postRef(relay.idOf(D, op.post)) : null;
  const lead = p && leadOver(p);
  if (lead) tell(lead, `Pull request ${op.pr.url}: ${op.text}`);
}
// The server's own: a task added to a group, given to someone else there, ticked off or put back, in its group's words
// (groups.ts, taskNews); and the task a lead is on itself, or one it booked anywhere, ticked off. Not another day for one,
// which only changes how long it sleeps (./task-days.ts), nor what the lead did.
store.onChange((op: { t: string; seq?: number; [k: string]: any }) => {
  if (!["task.add", "task.edit", "task.done"].includes(op.t) || !primaryHere()) return;
  const t = state.tasks[op.tid];
  if (!t) return;
  const heard = op.t !== "task.edit" || op.group !== undefined || op.agent !== undefined || op.for !== undefined;
  const line = heard ? state.group_events.findLast((e) => e.seq === op.seq && e.kind === "task") : null;
  const off = op.t === "task.done" && t.done ? `The task "${t.text}" (${t.id}) was ticked off${op.user && accounts.byId(op.user) ? ` by @${accounts.byId(op.user)!.username}` : ""}.` : null;
  if (!line && !off) return;
  for (const p of allPosts()) {
    if (!hasGoal(p) || p.id === (op.by || line?.post)) continue;
    const on = heldTo(p);
    const own = goalsOwn(p).id;
    const its = t.lead === own || t.from === own || on.some((x) => x.kind === "task" && x.id === t.id);
    const text = its && off ? off : line && on.some((x) => x.kind === "group" && x.id === t.group) ? `In the group, ${line.text}` : null;
    if (text) tell(hasIt(p), text);
  }
});
