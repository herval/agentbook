// What came of what a person said under a post of theirs (feed-posts.ts's underPost and tellPoster): what the threads it
// went to said back, and which of them are still on the last of it. The post shows it as a thread shows its conversation
// (web/components/post/PostReplies.tsx). What's said keeps where it went (`to`); the rest is read from those threads each
// time and never kept, so what was said before there was any of this shows its answer too, wherever it can have gone.

import { elsewhere } from "../../plugin/shared/fallbacks.ts";
import { guestsOf } from "../../plugin/shared/guests.ts";
import { conversationOf, effectiveOf, fileOf } from "../../plugin/shared/store.ts";
import { pickWords } from "../../plugin/shared/feed-posts.ts";
import type { PostBy } from "../../plugin/shared/feed-posts.ts";
import type { FileView, FPostRow, Message, PostOn } from "../../plugin/shared/api.ts";
import type { Launch, Session, Message as StoredMessage } from "../../plugin/shared/types.ts";
import type { Viewer } from "../core/http.ts";
import { isOwner, postRef, tookOver } from "../core/refs.ts";
import { relay, state } from "../core/state.ts";
import type { PostRef } from "../core/types.ts";
import type { PostRow } from "./feed-posts.ts";
import { guestPost, hasIt } from "./guests.ts";

// A message in a thread can be this much older than what it is under the post: machines' clocks differ, and what's said
// is kept under the post only once the machine says it went, which a start can take a minute for.
const SLACK = 3 * 60e3;
// Of how many of the latest things said a card on the feed has the answers. The post's own page has all of them.
const ON_CARD = 20;

// Something its person said there: a comment, or a button they picked (`id` null). `to`: the threads it went to, or their
// starts; none on one from before that was kept.
interface Said {
  id: string | null;
  at: string;
  text: string;
  files: { name: string }[];
  to?: string[];
}
// A thread that got it: what's said there, and which of that it is.
interface Got {
  x: PostRef;
  ms: StoredMessage[];
  i: number;
}
const words = (x: unknown) => String(x || "").trim();
// Whether a thread's message is what was said: the same words, or, with none, the same files. A thread's first can have
// more after them, which its agent was told with it.
function isIt(m: Pick<StoredMessage, "text" | "files">, said: Said, first = false): boolean {
  const [a, b] = [words(m.text), words(said.text)];
  return b ? a === b || (first && a.startsWith(b)) : !a && !!said.files.length && m.files?.[0]?.name === said.files[0].name;
}
// Something a thread was told, which it goes on from: not a hook of its own, a poll, a slash command, what went on the
// side, or one that didn't get there (yet).
const told = (m: StoredMessage) => m.from === "human" && !m.hook && !m.poll && !m.goal && !m.command && m.via !== "side" && !m.queued && !m.failed;

// Where what was said under a post of `t`'s from `at` on can have gone, when it doesn't say: that thread, those that had
// the post before it (`before`), the others in the conversations of those (those that left them too), and the threads
// started from any of these, which the box there writes to as well. Only those told something since, or started since: with
// a pick, or as a fallback, the prompt isn't its person's writing there (`wrote`). `hosts`: whose conversations those are.
function canHave(req: Viewer, t: PostRef, before: (PostBy & { until: string })[], at: string): { near: PostRef[]; hosts: Set<string> } {
  const near = new Map<string, PostRef>();
  const add = (id: string | null | undefined) => {
    const x = id && !near.has(id) ? postRef(id) : null;
    if (x && isOwner(req, x.D)) near.set(x.id, x);
  };
  add(t.id);
  for (const b of before) if (b.until >= at) add(b.post);
  const hosts = new Set([...near.keys(), ...Object.values(state.thread_guests || {}).filter((g) => near.has(guestPost(g) || "")).map((g) => g.host)]);
  for (const h of hosts) for (const id of [h, ...guestsOf(state, h).map(guestPost)]) add(id);
  const since = new Date(Date.parse(at) - SLACK).toISOString();
  const told = (s: Session) => s.wrote >= since || s.started >= since;
  for (const D of new Set([...near.values()].map((x) => x.D)))
    for (const s of Object.values(D.store.state.sessions)) if (s.started_from && told(s) && near.has(relay.idOf(D, s.started_from))) add(relay.idOf(D, s.id));
  return { near: [...near.values()].filter((x) => told(x.s)), hosts };
}
// A thread's start, by the page's id: its machine, and the start as that has it, once it took it.
const startOf = (id: string) => {
  const r = relay.resolve(id);
  return r && { D: r.D, l: r.D.store.state.launches[r.local] as Launch | undefined };
};
// The threads those ids are, or, of a start, the one it became.
function threadsOf(req: Viewer, ids: Iterable<string>): PostRef[] {
  const out = new Map<string, PostRef>();
  for (const id of ids) {
    const r = startOf(id);
    const x = postRef(id) || (r?.l?.post ? postRef(relay.idOf(r.D, r.l.post)) : null);
    if (x && isOwner(req, x.D)) out.set(x.id, x);
  }
  return [...out.values()];
}
// The starts of threads that aren't there yet and have it: the ones it says it went to, or, when it doesn't say, those
// joining the conversation with it as their prompt. One its machine hasn't taken yet says nothing of itself: the one made
// as it was said, then. (The start that's to take a thread over: nowOn.)
function joining(hosts: Set<string>, said: Said): PostOn[] {
  return Object.values(state.thread_guests || {})
    .filter((g) => {
      if (!g.launch || g.removed || guestPost(g)) return false;
      if (said.to) return said.to.includes(g.launch);
      const l = startOf(g.launch)?.l;
      return hosts.has(g.host) && !g.over && (l ? !!said.text && words(l.prompt).startsWith(words(said.text)) : Math.abs(Date.parse(g.at) - Date.parse(said.at)) < SLACK);
    })
    .map((g) => startRow(g.launch!, g.agent, startOf(g.launch!)?.l));
}
const startRow = (id: string, agent: string | null, l: Launch | undefined): PostOn => ({ id, agent, label: null, title: null, effective: l?.error ? "failed" : "starting", live: null, ...(l?.error ? { error: l.error } : {}) });

// What thread `ms` said back to its message `i`, before it was told anything else: the last thing it said, with the files
// it sent with that. And whether it was told something else since (`past`).
function saidBack(ms: StoredMessage[], i: number): { back: StoredMessage[]; past: boolean } {
  const m = ms[i];
  const end = ms.findIndex((x, j) => j > i && (told(x) || (!!m.command && x.from === "human")));
  const win = ms.slice(i + 1, end < 0 ? undefined : end).filter((x) => x.from === "agent" && (m.command ? x.command === m.command : !x.command));
  let from = Math.max(0, win.findLastIndex((x) => !x.file_id && !!(x.text || x.shape?.verdict)));
  while (from > 0 && win[from - 1].file_id) from--;
  return { back: win.slice(from), past: end >= 0 };
}
// A thread's message as a post shows it, with the page's ids. One that isn't from the thread behind the post says whose
// it is, as a guest's does in the thread it's in.
const shownIn = (x: PostRef, m: StoredMessage, t: PostRef): Message => ({ ...relay.qualify(x.D, { id: m.id, post: m.post, from: m.from, via: m.via, text: m.text, file_id: m.file_id, files: m.files, at: m.at, ...(m.command ? { command: m.command } : {}), ...(m.shape ? { shape: m.shape } : {}) }), ...(x.id === t.id ? {} : { guest: x.id, agent: relay.idOf(x.D, x.s.agent) }) });
// `own`: the thread behind the post, whose live line the page has with that thread, and which needn't send the post again
// at each step.
const onRow = (x: PostRef, answered: boolean, own: boolean): PostOn => ({
  id: x.id,
  agent: relay.idOf(x.D, x.s.agent),
  label: x.s.label || null,
  title: x.s.title || null,
  effective: effectiveOf(x.D.store.state, x.local),
  live: (!own && x.s.state !== "done" && relay.online(x.D) && relay.infoOf(x.D)[`post:${x.local}`]?.live) || null,
  ...(answered ? { answered: true } : {}),
});

// Post `p` as its person's page shows it, with what came of what they said under it. `all`: of everything they said
// there, not only the latest. `read`: the conversations read in this push, by thread.
export function withAnswers(req: Viewer, p: PostRow, { all = false, read = new Map() }: { all?: boolean; read?: Map<string, StoredMessage[]> } = {}): FPostRow {
  const kept = state.feed_posts[p.id];
  const before = kept?.before || [];
  const pick: Said | null = p.picked?.who === "You" ? { id: null, at: p.picked.at, text: pickWords(p.picked), files: [], to: kept?.picked?.to } : null;
  const wrote = p.said.some((r) => r.you);
  const t = p.mine && p.replies && p.poster.thread && (pick || wrote) ? postRef(p.poster.thread) : null;
  if (!t || !isOwner(req, t.D)) return p;
  const over = tookOver();
  // The thread whose work `x` does: the one it took over, or its own.
  const rootOf = (x: PostRef): PostRef => (over.has(x.id) && postRef(over.get(x.id)!)) || x;
  const msOf = (x: PostRef) => read.get(x.id) || (read.set(x.id, conversationOf(x.D.store.state, x.local)), read.get(x.id)!);
  // Whether another thread that does the same work heard their pick, or is starting with it.
  const passed = (said: Said): boolean => {
    const root = rootOf(t);
    const { fallback: f } = root.s;
    if (elsewhere(f) && !f.post && !root.D.store.state.launches[f.lid]?.post) return true;
    const heard = (x: PostRef | null) => !!x && msOf(x).some((m, j, ms) => m.from === "human" && Date.parse(m.at) >= Date.parse(said.at) - SLACK && isIt(m, said, !ms.slice(0, j).some((y) => y.from === "human")));
    return [...over].some(([id, of]) => of === root.id && id !== t.id && heard(postRef(id)));
  };
  // The thread behind the post isn't the one that heard their pick, or not alone: another has the post since, or its work
  // (a fallback), or a subthread heard it for one that takes no messages. What came of that is here then, as the buttons
  // have only what the thread behind it does.
  const moved = !!pick && ((pick.to ? !pick.to.includes(t.id) : before.some((b) => b.until >= pick.at)) || passed(pick));
  if (!moved && !wrote) return p;
  const to = new Map((kept?.said || []).map((r) => [r.id, r.to]));
  const every: Said[] = [...p.said.filter((r) => r.you).map((r) => ({ ...r, to: to.get(r.id) })), ...(pick ? [pick] : [])].sort((a, b) => a.at.localeCompare(b.at));
  const asked = all ? every : every.slice(-ON_CARD);
  const last = asked.at(-1)!;

  // ---------- which messages, in which threads ----------
  const used = new Set<StoredMessage>();
  const got = new Map<Said, Got[]>(asked.map((said) => [said, []]));
  // `opening`: only as what the thread started with.
  const look = (said: Said, xs: PostRef[], opening = false) => {
    const here = got.get(said)!;
    const since = Date.parse(said.at) - SLACK;
    for (const x of xs) {
      if (here.some((g) => g.x.id === x.id)) continue;
      const ms = msOf(x);
      const first = ms.findIndex((m) => m.from === "human");
      // The nearest in time, where they said the same thing twice.
      let i = -1;
      const off = (j: number) => Math.abs(Date.parse(ms[j].at) - Date.parse(said.at));
      ms.forEach((m, j) => {
        if (m.from !== "human" || m.ping || m.hook || m.poll || m.goal || m.routine || used.has(m) || (opening && j !== first) || Date.parse(m.at) < since || !isIt(m, said, j === first)) return;
        if (i < 0 || off(j) < off(i)) i = j;
      });
      if (i < 0) continue;
      used.add(ms[i]);
      here.push({ x, ms, i });
      // Said on the side, it went to a thread of its own.
      const l = ms[i].via === "side" && ms[i].launch ? x.D.store.state.launches[ms[i].launch!] : null;
      if (l?.post) look(said, threadsOf(req, [relay.idOf(x.D, l.post)]));
    }
  };
  const sent = asked.filter((said) => said.to);
  const old = asked.filter((said) => !said.to);
  for (const said of sent) look(said, threadsOf(req, said.to!));
  // And where it went on from there. A fallback starts with the last thing said to the thread it takes over, so the last of
  // these comes first. What waited there, or came once the fallback had the thread, is only with the fallback.
  for (const said of [...sent].reverse()) {
    const roots = new Set(threadsOf(req, said.to!).map((x) => rootOf(x).id));
    look(said, threadsOf(req, [...roots, ...[...over].filter(([, of]) => roots.has(of)).map(([id]) => id)]), got.get(said)!.length > 0);
  }
  const { near, hosts } = old.length ? canHave(req, t, before, old[0].at) : { near: [], hosts: new Set<string>() };
  for (const said of old) look(said, near);

  // ---------- what they said back, and who's on the last of it ----------
  const rowOf = (x: PostRef, answered = false) => onRow(x, answered, x.id === t.id);
  // Who has a thread's work now, by its id, and its row: the one that took it over, the start that's to, or the thread itself.
  const nowOn = (x: PostRef): { id: string; row: () => PostOn; there: boolean } => {
    const at = hasIt(x);
    const f = at.id === x.id && elsewhere(x.s.fallback) ? x.s.fallback : null;
    const l = f && x.D.store.state.launches[f.lid];
    const id = f && !l?.error ? relay.idOf(x.D, f.lid) : at.id;
    return { id, row: () => (id === at.id ? rowOf(at) : startRow(id, relay.idOf(x.D, f!.agent), l || undefined)), there: id === at.id && at.id !== x.id };
  };
  const answers: NonNullable<FPostRow["answers"]> = [];
  // What the poster said under the post itself (ab_feed_post's `reply`), which their thread's reply can say again.
  const own = new Set(p.said.filter((r) => r.poster).map((r) => words(r.text)));
  const files = new Map<string, FileView>();
  const marks = new Map<string | null, Pick<FPostRow["said"][number], "queued" | "failed">>();
  const on: PostOn[] = [];
  const add = (row: PostOn) => void (on.some((o) => o.id === row.id) || on.push(row));
  for (const said of asked) {
    // A pick alone says what came of it by the buttons (AfterPick.tsx): here only once something was said after it.
    if (said === pick && said === last && !moved) continue;
    const here = got.get(said)!.map(({ x, ms, i }) => {
      const m = ms[i];
      const { back, past } = saidBack(ms, i);
      // One that waits, or didn't get there, has no answer yet; and one said on the side has none in the thread it's shown in.
      return { x, m, past, back: m.queued || m.failed || m.via === "side" ? [] : back };
    });
    for (const { x, m, back } of here) {
      if (m.via === "side") continue;
      if (m.queued) marks.set(said.id, { queued: true });
      if (m.failed) marks.set(said.id, { failed: { id: relay.idOf(x.D, m.id), thread: x.id, agent: relay.idOf(x.D, x.s.agent), ...m.failed } });
      for (const b of back) {
        if (x.id === t.id && own.has(words(b.text))) continue;
        // Under the last thing said before it, and never over what it answers.
        const at = Math.max(p.said.findLastIndex((r) => r.at <= b.at), said.id ? p.said.findIndex((r) => r.id === said.id) : -1);
        answers.push({ ...shownIn(x, b, t), after: p.said[at]?.id ?? null });
        for (const fid of [b.file_id, ...(b.files || []).map((f) => f.id)]) {
          const f = fid ? fileOf(x.D.store.state, fid) : null;
          if (f) files.set(f.id, relay.qualify(x.D, f));
        }
      }
    }
    if (said !== last) continue;
    for (const { x, m, back, past } of here) {
      if (m.via === "side") {
        const l = m.launch ? x.D.store.state.launches[m.launch] : null;
        if (l && !l.post) add(startRow(relay.idOf(x.D, l.id), relay.idOf(x.D, l.agent), l));
        continue;
      }
      if (past || m.failed) continue;
      const row = rowOf(x, !!back.length && !x.s.failed);
      if (row.answered || (!x.s.failed && (row.effective === "working" || row.effective === "needs"))) {
        add(row);
        continue;
      }
      // It isn't on it (yet), or couldn't go on: whoever has its work now is, unless one that did has answered, or moved on.
      const root = rootOf(x);
      const now = nowOn(root);
      const others = here.filter((y) => y.x.id !== x.id && (y.x.id === now.id || rootOf(y.x).id === root.id));
      if (others.some((y) => y.x.id === now.id || y.past || (y.back.length && !y.x.s.failed))) continue;
      // (Not one that took the thread over with something else: then it's still with the last that got it.)
      if (!now.there || now.id === x.id) add(now.row());
      else if (!others.some((y) => y.m.at > m.at)) add(row);
    }
    joining(hosts, said).forEach(add);
  }
  answers.sort((a, b) => a.at.localeCompare(b.at));
  return { ...p, ...(moved ? { picked: { ...p.picked!, moved: true } } : {}), ...(marks.size ? { said: p.said.map((r) => ({ ...r, ...marks.get(r.id) })) } : {}), ...(answers.length ? { answers } : {}), ...(files.size ? { answer_files: [...files.values()] } : {}), ...(on.length ? { on } : {}) };
}
