// A post's work, sent up as it happens: its steps and plan, the pictures its
// agent saw, what it changed, and the tokens it used, so the server shows a post whole while its machine is off.
//
// Each goes up as an op in the store's log (post.steps, post.images, post.changes, post.spent), so it's sent once, in order,
// and resent after a dropped connection like any other. Only what changed since it was last sent goes: the steps
// from the first one that differs, pictures not sent yet (their bytes as blobs, once each), and the scopes of
// its changes whose content changed. What was sent is remembered in its store's storage (storage/work.ts), so a
// restart doesn't send it all again.
//
// A post that changes is looked at twice. At once, its latest steps alone (TAIL of them), STEP_MS apart while it keeps
// changing: that's the page showing a step as it starts and a reply as it's written. Once it pauses, or every few
// seconds, all of it: every step (an earlier one can end long after it started), its pictures and its changes.

import crypto from "node:crypto";
import { WorkTables, type WorkSent } from "../shared/storage/work.ts";
import type { Store } from "../shared/store.ts";
import type { PlanItem, Session } from "../shared/types.ts";
import { plural } from "../shared/text.ts";
import { hourOf, mergeSpent } from "../shared/tokens.ts";
import type { SpentKept } from "../shared/tokens.ts";
import type { SpentInLogs } from "./log-tokens.ts";
import type { Step } from "./runtimes/kit/steps.ts";

const hash = (v) => crypto.createHash("sha1").update(JSON.stringify(v ?? null)).digest("base64url").slice(0, 16);
const BACKFILL_DAYS = 14;
const AT_ONCE = 2; // posts worked out at the same time
const QUIET_MS = 800; // all of a post that keeps changing is looked at once it pauses, or every few seconds
const STEP_MS = 200; // its latest steps, this long apart
const TAIL = 40; // how many of its steps are its latest
// The tokens of one at work: kept here this long apart, and sent this long apart. A server too old to take them parks
// each one (server/relay.ts), and has room for only so many.
const KEEP_MS = 60e3;
const SPENT_MS = 10 * 60e3;
const FILL_MS = () => Number(process.env.AGENTBOOK_FILL_MS || 30e3); // after it starts, or a thread from before comes in
const STEPS_BYTES = 512 * 1024; // the steps one op holds, so a long thread's go behind a proxy that takes 1 MB (with its plan and one more step)

// `stepsOf(s)`: { steps, plan, turn } for a post, or null. `imagesOf(s, step)`: [{ type, data (base64) }].
// `changesOf(s)`: { scopes: { key: data }, meta } for what it changed (see daemon.ts). `blobPut(buf, type)`: keeps
// bytes on the server, by their sha256.
interface WorkSteps {
  steps: Step[];
  plan: PlanItem[] | null;
  turn: number;
  spent?: SpentKept;
}
// A picture its agent saw: its type, and its bytes in base64.
interface Picture {
  type: string;
  data: string;
}
interface WorkOpts {
  store: Store;
  stepsOf: (s: Session) => Promise<WorkSteps | null>;
  imagesOf: (s: Session, step: string) => Promise<Picture[]>;
  changesOf: (s: Session) => Promise<{ scopes: Record<string, unknown>; meta: unknown } | null>;
  blobPut: (buf: Buffer, type: string) => Promise<string | null>;
  // The tokens of a post as far back as its agent's logs go (log-tokens.ts), or null for one with none.
  spentInLogs?: SpentInLogs;
  // From when the server keeps history (ms): nothing older is sent.
  historyFrom?: () => number;
  log?: (line: string) => void;
}
// A post due to be looked at, all of it: when, and whether for what it changed too. `first`: when it was first due.
interface Due {
  at: number;
  changes: boolean;
  first: number;
}
// A post's steps, plan and turn as they were sent: a hash of each.
type Sent = Pick<WorkSent, "steps" | "plan" | "turn">;

function parts(steps: Step[], from: number) {
  const out: { from: number; steps: Step[] }[] = [{ from, steps: [] }];
  let bytes = 0;
  for (let i = from; i < steps.length; i++) {
    const size = JSON.stringify(steps[i]).length;
    if (bytes && bytes + size > STEPS_BYTES) {
      out.push({ from: i, steps: [] });
      bytes = 0;
    }
    out.at(-1).steps.push(steps[i]);
    bytes += size;
  }
  return out;
}

export function createWork({ store, stepsOf, imagesOf, changesOf, blobPut, spentInLogs = async () => null, historyFrom = () => 0, log = () => {} }: WorkOpts) {
  const { state, commit } = store;
  const tables = store.storage.use(WorkTables, store.scope);
  // What was sent is kept as this module wrote it (keepSent), read back here.
  const sentOf = (post: string): WorkSent => tables.sent(post) || { steps: [], plan: null, turn: null, images: {}, changes: {} };

  // The tokens of a post: what its agent's records say, with what was kept before (a restart reads only the newest part
  // of a long transcript), from the hour this machine began to count. All of them go each time, at the end of a turn
  // (`ended`), and now and then while one runs.
  const from = hourOf(tables.countingSince());
  const keptAt = new Map<string, number>();
  function sendSpent(post: string, now: SpentKept | undefined, ended: boolean): void {
    if (!ended && Date.now() - (keptAt.get(post) || 0) < KEEP_MS) return;
    keptAt.set(post, Date.now());
    const kept = tables.spent(post);
    if (!now && !kept) return;
    const counted = Object.fromEntries(Object.entries(now?.hours || {}).filter(([hour]) => hour >= from));
    const next: SpentKept = { ...kept, hours: mergeSpent(kept?.hours || {}, counted), ...(now?.totals ? { totals: now.totals } : {}) };
    if (ended || Date.now() - (next.toldAt || 0) >= SPENT_MS) tell(post, next);
    if (hash(next) !== hash(kept)) tables.keepSpent(post, next);
  }
  function tell(post: string, spent: SpentKept): void {
    const h = hash(spent.hours);
    if (!Object.keys(spent.hours).length || spent.told === h) return;
    commit({ t: "post.spent", post, hours: spent.hours });
    Object.assign(spent, { told: h, toldAt: Date.now() });
  }
  // The tokens posts used before that, from the logs their agents still have (`spentInLogs`, log-tokens.ts): each post's
  // logs are read once, one post after another. One whose logs are gone has none from before. Also tells a new server
  // the tokens of posts too old for the backfill. `posts`: those to look at, or all of them, the latest first.
  const toFill = new Set<string>();
  let filling: Promise<void> | null = null;
  function fillIn(posts: string[] | null = null): Promise<void> {
    for (const post of posts || Object.values(state.sessions).sort((a, b) => String(b.updated).localeCompare(String(a.updated))).map((s) => s.id)) toFill.add(post);
    return (filling ||= fill().finally(() => (filling = null)));
  }
  async function fill() {
    const began = Date.now();
    let n = 0;
    for (const post of toFill) {
      toFill.delete(post);
      const s = state.sessions[post];
      if (!s || s.cloud || s.off || Date.parse(s.updated || s.started || "0") < historyFrom()) continue;
      const old = !tables.spent(post)?.logs && hourOf(Date.parse(s.started) || 0) <= from;
      const found = old ? await spentInLogs(s).catch((e): null => (log(`tokens of ${post}: ${e.message}`), null)) : null;
      // As it's kept now: it may have been at work while its logs were read, or gone.
      const kept = tables.spent(post);
      if ((!found && !kept) || !state.sessions[post]) continue;
      const next: SpentKept = { ...kept, hours: { ...kept?.hours } };
      if (found) {
        // The hour counting began in is in both.
        next.hours = mergeSpent(next.hours, Object.fromEntries(Object.entries(found).filter(([hour]) => hour <= from)));
        next.logs = true;
        n++;
      }
      tell(post, next);
      if (hash(next) !== hash(kept)) tables.keepSpent(post, next);
    }
    if (n) log(`counted the tokens ${plural(n, "thread")} used before ${tables.countingSince()}, from their logs, in ${Math.round((Date.now() - began) / 1000)} s`);
  }

  const due = new Map<string, Due>(); // post -> { at, changes }: posts to look at
  let running = 0;
  let timer = null;
  // The posts whose latest steps go at once: what was sent of each, which the look at all of it keeps in its storage.
  const quick = new Map<string, { sent: Sent | null; at: number; timer: NodeJS.Timeout | null; going: boolean }>();
  function touchSteps(post: string) {
    if (!quick.has(post)) quick.set(post, { sent: null, at: 0, timer: null, going: false });
    const q = quick.get(post);
    if (q.timer) return;
    q.timer = setTimeout(() => {
      q.timer = null;
      if (q.going) return touchSteps(post);
      q.at = Date.now();
      q.going = true;
      sendLatest(post)
        .catch((e) => log(`work ${post}: ${e.message}`))
        .finally(() => (q.going = false));
    }, Math.max(20, q.at + STEP_MS - Date.now()));
    q.timer.unref?.();
  }
  async function sendLatest(post: string) {
    const s = state.sessions[post];
    if (!s || s.cloud || s.off) return;
    const d = await stepsOf(s);
    const q = quick.get(post);
    if (!d || !q) return;
    q.sent ||= sentOf(post);
    // One never sent, or whose steps went down, is for the look at all of it.
    if (!q.sent.steps.length ? d.steps.length > TAIL : d.steps.length < q.sent.steps.length) return;
    sendSteps(post, d, q.sent, Math.max(0, q.sent.steps.length - TAIL));
  }
  // Its steps from the first one that isn't what was sent (`sent`, which then says what is), with the plan and the turn.
  // `after`: the ones before it are taken as sent.
  function sendSteps(post: string, d: WorkSteps, sent: Sent, after = 0) {
    const hashes = [...sent.steps.slice(0, after), ...d.steps.slice(after).map(hash)];
    let from = after;
    while (from < hashes.length && from < sent.steps.length && hashes[from] === sent.steps[from]) from++;
    const plan = hash(d.plan);
    if (from >= hashes.length && hashes.length >= sent.steps.length && plan === sent.plan && d.turn === sent.turn) return;
    // In parts, each from where the last one ended, which is how the server reads them.
    for (const part of parts(d.steps, from)) commit({ t: "post.steps", post, from: part.from, steps: part.steps, total: d.steps.length, plan: d.plan ?? null, turn: d.turn ?? 0 });
    Object.assign(sent, { steps: hashes, plan, turn: d.turn });
  }

  // A post just said hello: one from before this machine began to count (history brought in) has its logs read too.
  const hello = (post: string) => {
    touch(post);
    setTimeout(() => fillIn([post]), FILL_MS()).unref?.();
  };
  // Look at a post again soon: its steps, and with `changes`, what it changed.
  function touch(post, { changes = false, now = false } = {}) {
    if (!state.sessions[post] || state.sessions[post].off) return;
    const d = due.get(post) || { at: Date.now() + (now ? 0 : QUIET_MS), changes: false, first: Date.now() };
    // Pushed back while it keeps changing, but not more than a few seconds.
    if (!now && Date.now() - d.first < 4000) d.at = Date.now() + QUIET_MS;
    d.changes ||= changes;
    due.set(post, d);
    schedule();
    if (!now) touchSteps(post);
  }
  function schedule() {
    if (timer) return;
    const next = Math.min(...[...due.values()].map((d) => d.at));
    if (!Number.isFinite(next)) return;
    timer = setTimeout(() => {
      timer = null;
      pump();
    }, Math.max(0, next - Date.now()));
    timer.unref?.();
  }
  function pump() {
    const now = Date.now();
    for (const [post, d] of due) {
      if (running >= AT_ONCE) break;
      if (d.at > now) continue;
      due.delete(post);
      running++;
      send(post, d)
        .catch((e) => log(`work ${post}: ${e.message}`))
        .finally(() => {
          running--;
          schedule();
        });
    }
    schedule();
  }

  async function send(post: string, { changes }: Due) {
    const s = state.sessions[post];
    if (!s || s.cloud || s.off) return;
    const sent = sentOf(post);
    let later = false; // a picture couldn't go up: looked at again in a while
    const d = await stepsOf(s);
    if (d) {
      // What went at once since (sendLatest) was sent too, and what goes now is what it goes on from. Nothing here
      // waits between the two.
      const q = quick.get(post);
      if (q?.sent) Object.assign(sent, q.sent);
      sendSteps(post, d, sent);
      if (q) q.sent = { steps: sent.steps, plan: sent.plan, turn: sent.turn };
      // Pictures its agent saw, by step: the ones not sent yet.
      for (const step of d.steps) {
        const n = step.images || 0;
        if (!n || (sent.images[step.id] || 0) >= n) continue;
        const pics = (await imagesOf(s, step.id).catch(() => [])) || [];
        const list = [];
        for (const p of pics) {
          const buf = Buffer.from(p.data, "base64");
          const sha = await blobPut(buf, p.type).catch(() => null);
          if (!sha) break;
          list.push({ sha, type: p.type, size: buf.length });
        }
        // The server out of reach: this step's pictures wait, and the rest goes on (its steps aren't sent again).
        if (list.length < pics.length) {
          later = true;
          continue;
        }
        if (list.length) commit({ t: "post.images", post, step: step.id, images: list });
        sent.images[step.id] = pics.length;
      }
    }
    sendSpent(post, d?.spent, !!changes);
    if (changes || !sent.changesAt) {
      const c = await changesOf(s).catch(() => null);
      if (c) {
        for (const [key, data] of Object.entries(c.scopes)) {
          const h = hash(data);
          if (sent.changes[key] === h) continue;
          commit({ t: "post.changes", post, scope: key, data });
          sent.changes[key] = h;
        }
        const mh = hash(c.meta);
        if (sent.changes.meta !== mh) {
          commit({ t: "post.changes", post, scope: "meta", data: c.meta });
          sent.changes.meta = mh;
        }
        sent.changesAt = new Date().toISOString();
      }
    }
    // Its steps as they were last sent, which may be while this waited for its changes.
    const q = quick.get(post);
    if (q?.sent) Object.assign(sent, q.sent);
    tables.keepSent(post, sent);
    if (q && !due.has(post) && !q.timer && !q.going) quick.delete(post);
    if (later) setTimeout(() => touch(post), 30e3).unref?.();
  }

  // Posts of the last two weeks whose work hasn't gone up yet (an agentbook from before the split, or a new
  // server): looked at a few at a time, after a little while.
  function backfill() {
    const since = Math.max(Date.now() - BACKFILL_DAYS * 86400e3, historyFrom());
    const have = new Set(tables.sentPosts());
    const posts = Object.values(state.sessions)
      .filter((s) => !s.cloud && !have.has(s.id) && Date.parse(s.updated || s.started || "0") > since)
      .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    posts.forEach((s, i) => setTimeout(() => touch(s.id, { changes: true, now: true }), 2000 + i * 300).unref?.());
    if (posts.length) log(`sending the work of ${posts.length} threads from the last ${BACKFILL_DAYS} days`);
    setTimeout(() => fillIn(), FILL_MS()).unref?.();
  }

  // A server that has none of it: everything is to be sent again.
  const reset = () => {
    for (const q of quick.values()) q.sent = null;
    tables.forgetSent();
    for (const post of tables.spentPosts()) untell(post);
  };
  const untell = (post: string) => {
    const kept = tables.spent(post);
    if (kept?.told) tables.keepSpent(post, { ...kept, told: undefined });
  };
  const forget = (post: string) => {
    if (quick.has(post)) quick.get(post).sent = null;
    tables.forgetSent(post);
    untell(post);
  };
  return { touch, hello, backfill, fillIn, reset, forget, spent: (post: string) => tables.spent(post) };
}

// The kinds of op that carry a post's work: what the CLI no longer needs once its server has them.
export const WORK_OPS = ["post.steps", "post.images", "post.changes", "post.picture", "post.spent"];
