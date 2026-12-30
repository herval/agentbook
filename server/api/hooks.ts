// Hooks on the server (plugin/shared/hooks.ts, design/hooks.md): what ab_when names, found; and each thread's hooks
// fired when what they wait for happens, from the ops machines send (hooksHear, from main.ts's relay onChange) and the
// server's own (tasks), by a post.deliver with `hook` that the thread's machine takes once (plugin/cli/gate.ts).
//
// Only your primary hub fires them (design/primary-hub.md): every hub hears the same ops. A sweep every minute fires
// what's so now that no op said (the server was down when it happened), and what's past its deadline. A wake counts
// with the thread's peer pings since its person last wrote (PING_MAX_HOPS); past them it's held until they write.

import crypto from "node:crypto";
import { namesThread } from "../../plugin/shared/ids.ts";
import { PING_MAX_HOPS } from "../../plugin/shared/guests.ts";
import { eventsOf, metBy, prNow, prWhat, settles, subjectOf, taskNow, threadLabel, threadNow, wakeText, whenInput } from "../../plugin/shared/hooks.ts";
import { carry, prChanges, prOfUrl, prUrl } from "../integrations/pulls.ts";
import type { PrCardRead } from "../integrations/pulls.ts";
import type { HookLook, Settled } from "../../plugin/shared/hooks.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { Hook, HookEvent, HookSubject, HookWhat, PostPr, PrCard, Session, Task, Verdict } from "../../plugin/shared/types.ts";
import { commit, relay, state, store } from "../core/state.ts";
import type { Answer, Asker, PostRef } from "../core/types.ts";
import { allPosts, machinesOf, ownerOf, postRef } from "../core/refs.ts";
import { linkedHere, needsKeys, signingOf } from "../core/commands.ts";
import { primaryHere } from "../core/machines.ts";
import { live } from "../core/services.ts";
import { agentSees, agentSeesTask } from "../core/acting.ts";
import { isLead, onAdmin } from "../core/reach.ts";
import { together } from "./guests.ts";
import { readPrNow, repoOfThread } from "./prs.ts";

const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);
const SWEEP_MS = Number(process.env.AGENTBOOK_HOOKS_SWEEP_MS || 60e3);

/* ---------- where things stand ---------- */

// The verdict a thread's last turn ended with: on the reply that ended it, or still on the thread.
function verdictOf(D: Device, local: string): Verdict | null {
  const s = D.store.state.sessions[local];
  if (s?.shape?.verdict) return s.shape.verdict;
  const ms = D.store.state.messages;
  for (let i = ms.length - 1, n = 0; i >= 0 && n < 400; i--, n++) {
    const m = ms[i];
    if (m.post !== local) continue;
    if (m.from === "human") return null;
    if (m.shape?.verdict) return m.shape.verdict;
  }
  return null;
}
const asking = (D: Device, local: string) => D.store.state.questions.some((q) => q.post === local && !q.answered && q.kind !== "permission");
const nameOf = (p: Pick<PostRef, "s" | "agent">) => threadLabel(p.s, p.agent?.name);
// Pull requests a hook names that no thread of its person's has, as the server last read them for it (prs.ts's
// watchPrs, while a hook waits for one): "<uid>|<url, lowercased>" -> its card. Kept here only: after a restart the
// first read finds where it stands, and the sweep wakes what's so by then.
const prCards = new Map<string, PrCard>();
// When ab_when first read one: kept a while even before its hook reaches the thread, so the sweep doesn't drop it.
const prCardsAt = new Map<string, number>();
// A pull request as its person's threads last read it, or as a hook of theirs had it read, by its URL (lowercased).
function prsOf(uid: string | null): Map<string, PostPr> {
  const out = new Map<string, PostPr>();
  const theirs = machinesOf(uid);
  for (const p of allPosts((s, D) => !!s.prs && theirs.has(D))) {
    for (const pr of Object.values(p.s.prs || {})) {
      if (!pr.url || pr.off) continue;
      const k = pr.url.toLowerCase();
      const had = out.get(k);
      if (!had || (pr.read || "") > (had.read || "")) out.set(k, pr);
    }
  }
  for (const [k, gh] of prCards) {
    const url = k.slice(String(uid).length + 1);
    if (!k.startsWith(`${uid}|`) || out.has(url)) continue;
    const pr = prOfUrl(url);
    out.set(url, { url, number: pr?.number || gh.number, repo: pr?.repo || "", at: null, how: "agent", gh, read: null });
  }
  return out;
}
// The pull requests live hooks name, each with its thread's person: what watchPrs reads for them. Every read of any
// pull request asks (hookPrRead), so it's worked out at most every 2 seconds.
let hookPrsMemo: { at: number; list: { uid: string; url: string }[] } = { at: 0, list: [] };
export function hookPrs(): { uid: string; url: string }[] {
  if (Date.now() - hookPrsMemo.at < 2000) return hookPrsMemo.list;
  const out = new Map<string, { uid: string; url: string }>();
  for (const { p, hook } of liveHooks()) {
    const uid = hook.on === "pr" ? ownerOf(p.D)?.id : null;
    if (uid) for (const s of hook.subjects) out.set(`${uid}|${s.key}`, { uid, url: s.key });
  }
  hookPrsMemo = { at: Date.now(), list: [...out.values()] };
  return hookPrsMemo.list;
}
export const hookCard = (uid: string, url: string): PrCard | null => prCards.get(`${uid}|${url.toLowerCase()}`) || null;
// What a read of one found (prs.ts's prChanged): kept, and, for one no thread of theirs has (whose own lines say what
// changed, which hooksHear hears), what changed since the last read, as what happened.
export function hookPrRead(uid: string, url: string, card: PrCardRead): void {
  const u = url.toLowerCase();
  if (!hookPrs().some((x) => x.uid === uid && x.url === u)) return;
  const k = `${uid}|${u}`;
  const prev = prCards.get(k) || null;
  const next = carry(prev, card);
  prCards.set(k, next);
  const theirs = machinesOf(uid);
  if (!prev || [...allPosts((s, D) => !!s.prs && theirs.has(D) && Object.keys(s.prs).some((x) => x.toLowerCase() === u))].length) return;
  const at = new Date().toISOString();
  heard(prChanges(prev, next).flatMap((l) => {
    const what = prWhat(l.kind, l.text, l.what);
    return what ? [{ on: "pr" as const, key: u, what, at, text: l.text }] : [];
  }));
}
const seesTask = (t: Task | undefined, uid: string) => !!t && !t.removed && (t.owner === uid || !!t.people?.some((x) => x.user === uid));
// What a subject of a hook's is now, of what the hook waits for and its dead ends, or null.
function nowOf(hook: Pick<Hook, "on" | "until">, key: string, prs: () => Map<string, PostPr>): HookWhat | null {
  if (hook.on === "pr") return prNow(prs().get(key)?.gh, hook.until);
  if (hook.on === "task") return taskNow(state.tasks[key] && !state.tasks[key].removed ? state.tasks[key] : null, hook.until);
  const p = postRef(key);
  return threadNow(p?.s, hook.until, p ? { verdict: verdictOf(p.D, p.local), asking: asking(p.D, p.local) } : {});
}
const NOW_TEXT: Partial<Record<HookWhat, string>> = { merged: "is merged", closed: "is closed", checks_failed: "has failing checks", checks_pass: "has its checks passing", approved: "is approved", changes_requested: "has changes asked for", conflicts: "conflicts with its base", idle: "isn't working: its turn ended", done: "says its work is done", needs_you: "is waiting on a question to its person", archived: "is archived", gone: "has ended", sent: "was sent to an agent", removed: "is gone" };
const nowText = (s: HookSubject, what: HookWhat) => `${s.label} ${NOW_TEXT[what] || what}`;
// What nowOf found, as a wake says it.
const standing = (s: HookSubject, what: HookWhat | null): Settled | null => what && { label: s.label, text: nowText(s, what), what };

/* ---------- ab_when ---------- */

// ab_when from a thread: what it names, found among its person's own (pull requests their threads have, their threads,
// their tasks), and whether it's so already ({ now }), or the hook for its machine to keep ({ hook }).
export async function whenFor(D: Device, o: User | null, me: Asker, b: Record<string, unknown>): Promise<{ hook: Hook } | { now: string } | Answer> {
  if (!me.post || !o) return { error: "ab_when works from a thread.", status: 400 };
  const self = postRef(me.post);
  if (!self) return { error: "That thread isn't here any more.", status: 404 };
  const person = o.display_name || o.username || "your person";
  if (signingOf(self.D) || linkedHere(self.D) || needsKeys(self.D)) return { error: `This thread is on ${self.D.name}, which runs only what ${person} signs with their passkey, so nothing can wake it but them.`, status: 403 };
  const x = whenInput(b);
  if ("error" in x) return { error: x.error, status: 400 };
  let subjects: HookSubject[] = [];
  const prs = prsOf(o.id);
  if (x.on === "pr") {
    const repo = repoOfThread(self.D, self.s) || Object.values(self.s.prs || {})[0]?.repo || null;
    for (const ref of x.refs) {
      const n = /^#?(\d+)$/.exec(ref)?.[1];
      // A URL, or owner/name#12: which repo it's in.
      const named = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref);
      const linked = prOfUrl(ref);
      const url = linked ? prUrl(linked.repo, linked.number).toLowerCase() : named ? prUrl(named[1], named[2]).toLowerCase() : null;
      const all = [...prs.values()];
      const mine = Object.values(self.s.prs || {}).filter((p) => !p.off);
      const hit = url ? all.filter((p) => p.url.toLowerCase() === url) : (() => {
        const own = mine.filter((p) => String(p.number) === n);
        if (own.length) return own;
        const same = all.filter((p) => String(p.number) === n && (!repo || p.repo === repo));
        return same.length ? same : all.filter((p) => String(p.number) === n);
      })();
      const found = [...new Map(hit.map((p) => [p.url.toLowerCase(), p])).values()];
      if (found.length > 1) return { error: `More than one pull request is #${n}: give its URL (${found.map((p) => p.url).join(", ")}).`, status: 400 };
      if (found.length) {
        subjects.push(subjectOf(found[0].url.toLowerCase(), `#${found[0].number}${found[0].gh?.title ? ` (${found[0].gh.title})` : ""}`));
        continue;
      }
      // One no thread of theirs has: read from GitHub now, as them, and again while the hook waits for it (watchPrs).
      const want = url || (n && repo ? prUrl(repo, n).toLowerCase() : null);
      if (!want) return { error: `#${n} isn't on any of ${person}'s threads, and this thread's folder isn't a repo on GitHub: name it by its URL, or as owner/name#${n}.`, status: 400 };
      const r = await readPrNow(o.id, want);
      if ("error" in r) return r;
      prCards.set(`${o.id}|${want}`, carry(null, r.card));
      prCardsAt.set(`${o.id}|${want}`, Date.now());
      const pr = prOfUrl(want);
      subjects.push(subjectOf(want, `${pr.repo}#${pr.number}${r.card.title ? ` (${r.card.title})` : ""}`));
    }
  } else if (x.on === "thread") {
    const theirs = [...allPosts()].filter((p) => ownerOf(p.D)?.id === o.id && agentSees(o, p.id, p));
    for (const ref of x.refs) {
      const hit = theirs.filter((p) => p.id === ref || p.local === ref || namesThread(ref, p.s.label, p.agent?.name));
      if (hit.length > 1) return { error: `More than one of ${person}'s threads is "${ref}": name it by its id (${hit.slice(0, 5).map((p) => `${nameOf(p)}: ${p.id}`).join("; ")}).`, status: 400 };
      if (!hit.length) return { error: `No thread of ${person}'s is "${ref}". Name one by its name ("rook 2") or its id.`, status: 404 };
      if (hit[0].id === self.id) return { error: "That's this thread: it can't wait for itself.", status: 400 };
      subjects.push(subjectOf(hit[0].id, nameOf(hit[0])));
    }
  } else {
    const theirs = Object.values(state.tasks).filter((t) => seesTask(t, o.id) && agentSeesTask(o, t));
    for (const ref of x.refs) {
      const byId = theirs.filter((t) => t.id === ref);
      const lower = ref.toLowerCase();
      const hit = byId.length ? byId : theirs.filter((t) => t.text.toLowerCase() === lower).length ? theirs.filter((t) => t.text.toLowerCase() === lower) : theirs.filter((t) => !t.done && t.text.toLowerCase().includes(lower));
      if (hit.length > 1) return { error: `More than one of ${person}'s tasks reads "${ref}": name it by its id (${hit.slice(0, 5).map((t) => `${t.id}: ${t.text.slice(0, 60)}`).join("; ")}).`, status: 400 };
      if (!hit.length) return { error: `No task of ${person}'s reads "${ref}". Name one by its words or its id: a task that doesn't exist yet is a watcher's, not a hook's.`, status: 404 };
      subjects.push(subjectOf(hit[0].id, hit[0].text));
    }
  }
  subjects = [...new Map(subjects.map((s) => [s.key, s])).values()];
  const hook = { on: x.on, until: x.until };
  // Where each stands, with what was just read from GitHub.
  let fresh: Map<string, PostPr> | null = null;
  const now = subjects.map((s) => ({ s, what: nowOf(hook, s.key, () => (fresh ||= prsOf(o.id))) }));
  const so = now.filter((n) => n.what);
  if (so.length && (!x.all || so.length === now.length)) {
    const is = so.map((n) => nowText(n.s, n.what)).join("; ");
    if (metBy(x, so.map((n) => n.what))) return { now: `It's so already, so there's nothing to wait for: ${is}.` };
    // A dead end: the approval of one that's merged. The others it names, if any, can still be waited for.
    const others = so.length < now.length;
    return { now: `${is}, so what you'd wait for can't happen${others ? " there" : ""} any more.${others ? " Name only the others." : ""}` };
  }
  return { hook: { id: `wh-${crypto.randomBytes(6).toString("hex")}`, on: x.on, until: x.until, subjects, all: x.all, say: x.say, by: x.by, at: new Date().toISOString() } };
}

/* ---------- firing ---------- */

// For an `all` hook: what has settled which of its subjects so far (by key), until it fires. Kept here only: after a
// restart the sweep counts what's so now instead.
const seen = new Map<string, Map<string, Settled>>();
// Wakes sent and not yet taken (the machine's session.when ends the hook), so one isn't sent twice; and wakes held past
// the hop budget until its person writes, by hook id.
const sending = new Set<string>();
const held = new Map<string, { post: string; happened: Settled[]; expired: boolean }>();
// A wake its machine refused (the hook gone there already, its own budget): not sent again for a while.
const refused = new Map<string, number>();
const REFUSED_MS = 10 * 60e3;
const pingHops = (host: string) => state.thread_pings?.[host]?.hops || 0;
// Every live hook, with its thread.
function* liveHooks(): Generator<{ p: PostRef; hook: Hook }> {
  for (const p of allPosts((s) => !s.archived && !!s.when)) for (const hook of Object.values(p.s.when || {})) yield { p, hook };
}

async function wake(p: PostRef, hook: Hook, happened: Settled[], expired = false): Promise<void> {
  if (sending.has(hook.id) || (refused.get(hook.id) || 0) > Date.now()) return;
  const host = together(p.id)[0] || p.id;
  // One on Admin, or one that leads by a goal, hears from the threads it runs as often as its machine lets it (ADMIN_WAKES).
  const counts = !onAdmin(p) && !isLead(p);
  if (counts && pingHops(host) >= PING_MAX_HOPS) {
    if (!held.has(hook.id)) log(`hook ${hook.id}: held, ${PING_MAX_HOPS} wakes without its person`);
    held.set(hook.id, { post: p.id, happened, expired });
    return;
  }
  held.delete(hook.id);
  sending.add(hook.id);
  try {
    const r = (await relay.command(p.D, "post.deliver", { post: p.local, text: wakeText(hook, happened, { expired }), hook: { id: hook.id, ...(expired ? { expired: true } : {}) }, queue: true }, { by: ownerOf(p.D)?.username || null, wait: 30e3 })) as Answer;
    if (r?.error) {
      log(`hook ${hook.id}: ${p.D.name} didn't take it: ${r.error}`);
      refused.set(hook.id, Date.now() + REFUSED_MS);
      return;
    }
    if (counts) commit({ t: "thread.ping_hops", host, hops: pingHops(host) + 1 });
    seen.delete(hook.id);
    live.mark({ thread: p.id });
  } catch (e) {
    log(`hook ${hook.id}: ${e.message}`);
  } finally {
    // Taken, the hook leaves the thread (session.when); while the command waits for a machine that's off, the gate
    // still refuses it a second time. Let it go a minute later, so a wake that failed can go again.
    setTimeout(() => sending.delete(hook.id), 60e3).unref?.();
  }
}

// What happened, against every live hook: one waiting for it wakes its thread, or, waiting for all, notes it and wakes
// once the rest are so too.
function heard(events: HookEvent[]): void {
  if (!events.length || !primaryHere()) return;
  let prs: Map<string, PostPr> | null = null;
  for (const { p, hook } of liveHooks()) {
    const mine = events.filter((ev) => ev.on === hook.on && settles(hook, ev.what) && hook.subjects.some((s) => s.key === ev.key));
    if (!mine.length) continue;
    const label = (key: string) => hook.subjects.find((s) => s.key === key)?.label || key;
    if (!hook.all) {
      wake(p, hook, mine.map((ev) => ({ label: label(ev.key), text: ev.text, what: ev.what }))).catch(() => {});
      continue;
    }
    const got = seen.get(hook.id) || new Map<string, Settled>();
    // One that got there stays so, whatever becomes of it after (a thread that finished its turn, then was archived).
    for (const ev of mine) if (ev.what === hook.until || got.get(ev.key)?.what !== hook.until) got.set(ev.key, { label: label(ev.key), text: ev.text, what: ev.what });
    seen.set(hook.id, got);
    const uid = ownerOf(p.D)?.id || null;
    const all = hook.subjects.map((s) => got.get(s.key) || standing(s, nowOf(hook, s.key, () => (prs ||= prsOf(uid)))));
    if (all.every(Boolean)) wake(p, hook, all).catch(() => {});
  }
}

// A machine's op (main.ts's onChange): what happened to its threads and their pull requests.
export function hooksHear(D: Device, op: { t?: string; [k: string]: unknown } | null | undefined): void {
  if (!op?.t) return;
  const t = String(op.t);
  if (!(t === "session.status" || t === "question.ask" || t === "session.flag" || t === "session.gone" || t === "session.update")) return;
  const look: HookLook = {
    post: (local) => {
      const s = D.store.state.sessions[local] as Session | undefined;
      return s ? { id: relay.idOf(D, local), name: threadLabel(s, D.store.state.agents[s.agent]?.name), s } : null;
    },
    verdict: (local) => verdictOf(D, local),
  };
  heard(eventsOf(op as { t: string }, look));
}
// The server's own: tasks done, sent or removed; and a thread's person writing, which lets what was held go.
store.onChange((op: { t: string; [k: string]: any }) => {
  if (op.t === "thread.ping_hops" && !op.hops) {
    for (const [id, h] of held) {
      if ((together(h.post)[0] || h.post) !== op.host) continue;
      const p = postRef(h.post);
      const hook = p?.s.when?.[id];
      if (p && hook) setTimeout(() => wake(p, hook, h.happened, h.expired).catch(() => {}), 0).unref?.();
      else held.delete(id);
    }
    return;
  }
  if (op.t !== "task.done" && op.t !== "task.send" && op.t !== "task.remove") return;
  heard(eventsOf(op, { post: () => null, task: (tid) => state.tasks[tid] || null }));
});

// Every minute: what's past its deadline wakes its thread to say so; what's so now that no op said (it happened while
// this page was down, or before the hook reached it) wakes it as if one had.
export function sweepHooks(now = Date.now()): void {
  if (!primaryHere()) return;
  const prsBy = new Map<string, Map<string, PostPr>>();
  for (const { p, hook } of liveHooks()) {
    if (sending.has(hook.id) || held.has(hook.id)) continue;
    const uid = ownerOf(p.D)?.id || null;
    const prs = () => prsBy.get(uid) || prsBy.set(uid, prsOf(uid)).get(uid);
    const got = seen.get(hook.id);
    const happened = hook.subjects.map((s) => got?.get(s.key) || standing(s, nowOf(hook, s.key, prs))).filter(Boolean);
    if (hook.all ? happened.length === hook.subjects.length : happened.length) wake(p, hook, happened).catch(() => {});
    else if (Date.parse(hook.by) <= now) wake(p, hook, happened, true).catch(() => {});
  }
  const ids = new Set([...liveHooks()].map((x) => x.hook.id));
  for (const m of [seen, held, refused] as Map<string, unknown>[]) for (const id of [...m.keys()]) if (!ids.has(id)) m.delete(id);
  const read = new Set(hookPrs().map((x) => `${x.uid}|${x.url}`));
  for (const k of [...prCards.keys()]) if (!read.has(k) && now - (prCardsAt.get(k) || 0) > 10 * 60e3) (prCards.delete(k), prCardsAt.delete(k));
}
let timer: ReturnType<typeof setInterval> | null = null;
export function startHooks(): void {
  timer ||= setInterval(() => {
    try {
      sweepHooks();
    } catch (e) {
      log(`hooks: ${e.message}`);
    }
  }, SWEEP_MS);
  timer.unref?.();
}
