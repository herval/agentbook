// Settings › Stats: what a person's agents and they did, from what the server keeps of their threads anyway: nothing but
// tokens is counted as it happens, so it goes back as far as the threads do, history brought in from Claude Code and
// Codex too.
// `gather` reads the threads once (api/stats.ts keeps that a few minutes) and `statsOf` works out one range of it, with
// days and hours in the person's time zone.
//
// - Time worked is each thread's own (stats.worked_ms, "Worked for" on it), which says how long and not when. Its turns
//   say when: from a message to the reply that ends it (as in plugin/shared/life.ts), so its time goes to its days in
//   that proportion. A turn left open while its agent slept looks long: none counts for more than its thread worked.
//   OpenClaw's and Hermes's agents don't say how long they work: their threads count, with no time.
// - Lines are those each turn's changes add, by the line agentbook puts on the thread for one ("Changed 3 files").
// - Tokens are Claude Code's and Codex's, by the hour, as each machine counts them (plugin/shared/tokens.ts), and from
//   the logs those two still had when it began to (plugin/cli/log-tokens.ts).
// - A message is one you wrote on agentbook or in a terminal. One in a Discord or Telegram channel may be anyone's.

import type { StatsQ, StatsRange, StatsShare, StatsTotals } from "../plugin/shared/api.ts";
import type { Message, Question, Session } from "../plugin/shared/types.ts";
import { plainModel, priceOf } from "../plugin/shared/prices.ts";
import { hourAt, sum } from "../plugin/shared/tokens.ts";
import type { Spent } from "../plugin/shared/tokens.ts";

const DAY = 86400e3;
const HOUR = 3600e3;
const ROWS = 5; // the agents, models and workspaces named; the rest are one row
const CHUNK = 250; // messages read from the database at a time
const ALL = 0.95; // the part of a range's time with its tokens counted from which it's compared with another's
const YOURS = new Set(["dash", "terminal", "side", "local"]);
const ANSWERED = new Set(["human", "comment", "terminal"]);

type Span = [from: number, to: number];
export interface StatThread {
  id: string;
  title: string;
  agent: { id: string; name: string; kind?: string } | null;
  model: string | null;
  workspaces: string[];
  // The folder it's in, by its name.
  repo?: string;
  // The thread that started it, those that wrote to it (and how often), and its subagents (rings.ts).
  from?: string | null;
  talks: Map<string, number>;
  subs: { title: string; at: number; done: number }[];
  started: number;
  worked: number;
  steps: number;
  lines: { at: number; add: number }[];
  said: number[];
  turns: Span[];
  merged: { url: string; at: number }[];
  answers: { at: number; ms: number; permission: boolean; allowed: boolean }[];
  // What it used in an hour of a model: its cost in dollars, or null when the model has no price.
  spent: { at: number; model: string; tokens: number; cost: number | null }[];
}
// A machine's store, as far as this reads it: what's in memory, and what's only in the database.
export interface StatStore {
  messages: Message[];
  questions: Question[];
  cold?: { messagesChunk(after: number, limit: number): { ord: number; item: Message }[]; rows(part: "questions", posts: null): Question[] } | null;
}
// A thread to count: its record, by its id on its machine, and what the page knows of it.
export type StatPost = Pick<StatThread, "id" | "title" | "agent" | "model" | "workspaces" | "repo" | "from"> & { s: Session };
// What of its work the server reads: the tokens a thread used, and its subagents. `idOf`: the page's id for a thread
// one of its messages names. `rest` lets the server answer others between chunks of a long history.
export interface StatWork {
  spentOf?: (post: string) => Spent | null;
  subsOf?: (post: string) => StatThread["subs"];
  idOf?: (post: string) => string;
  rest?: () => Promise<void>;
}

const ms = (t: string | null | undefined): number => Date.parse(t || "") || 0;
// What one message says here: when, and whether it opens a turn (`human`), and is one you wrote, or a thread did (`by`).
type Heard = { at: number; human: boolean; yours: boolean; by?: string };
const heard = (m: Message): Heard => {
  const human = m.from === "human";
  return { at: ms(m.at), human, yours: human && YOURS.has(m.via) && m.own !== "" && !m.routine && !m.ping && !m.hook && !m.poll, ...(m.ping?.from_post ? { by: m.ping.from_post } : {}) };
};

export function turnsOf(started: number, said: Pick<Heard, "at" | "human">[]): Span[] {
  const out: Span[] = [];
  // It starts on its prompt, as it starts.
  let open: number | null = started;
  for (const m of [...said].sort((a, b) => a.at - b.at)) {
    if (m.human) open ??= m.at;
    else if (open !== null) {
      if (m.at > open) out.push([open, m.at]);
      open = null;
    }
  }
  return out;
}

const spentIn = (spent: Spent | null): StatThread["spent"] =>
  Object.entries(spent || {}).flatMap(([hour, models]) => Object.entries(models).map(([as, n]) => ({ at: hourAt(hour), model: plainModel(as), tokens: sum(n), cost: priceOf(as, n) })));

// The threads of one machine.
export async function gather(store: StatStore, posts: StatPost[], { spentOf = () => null, subsOf = () => [], idOf = (x) => x, rest = () => new Promise((r) => setImmediate(r)) }: StatWork = {}): Promise<StatThread[]> {
  const ids = new Set(posts.map((p) => p.s.id));
  const said = new Map<string, Heard[]>();
  const add = (to: Map<string, Heard[]>, m: Message) => {
    if (m.queued || !ids.has(m.post)) return;
    const had = to.get(m.post);
    if (had) had.push(heard(m));
    else to.set(m.post, [heard(m)]);
  };
  for (let after = 0; store.cold; await rest()) {
    const rows = store.cold.messagesChunk(after, CHUNK);
    for (const r of rows) add(said, r.item);
    if (rows.length < CHUNK) break;
    after = rows.at(-1).ord;
  }
  // A thread's history is in memory whole or not at all, and newer there than its rows.
  const inMemory = new Map<string, Heard[]>();
  for (const m of store.messages) add(inMemory, m);
  for (const [post, list] of inMemory) said.set(post, list);
  const answers = new Map<string, StatThread["answers"]>();
  for (const q of [...store.questions, ...(store.cold?.rows("questions", null) || [])]) {
    if (!q.answered || !ANSWERED.has(q.by || "")) continue;
    const permission = q.kind === "permission";
    answers.set(q.post, [...(answers.get(q.post) || []), { at: ms(q.answered), ms: Math.max(0, ms(q.answered) - ms(q.asked)), permission, allowed: permission && q.value !== "deny" }]);
  }
  const out: StatThread[] = [];
  for (const { s, ...p } of posts) {
    const list = said.get(s.id) || [];
    const merged = Object.values(s.prs || {}).filter((x) => !x.off && x.how !== "branch" && x.gh?.state === "merged" && x.gh.closed);
    const talks: StatThread["talks"] = new Map();
    for (const { by } of list) if (by) talks.set(idOf(by), (talks.get(idOf(by)) || 0) + 1);
    out.push({
      ...p,
      talks,
      subs: subsOf(s.id),
      started: ms(s.started),
      worked: s.stats?.worked_ms || 0,
      steps: s.stats?.steps || 0,
      lines: (s.updates || []).filter((u) => u.changes?.add).map((u) => ({ at: ms(u.at), add: u.changes.add })),
      said: list.filter((m) => m.yours).map((m) => m.at),
      turns: turnsOf(ms(s.started), list),
      merged: merged.map((x) => ({ url: x.url.toLowerCase(), at: ms(x.gh.closed) })),
      answers: answers.get(s.id) || [],
      spent: spentIn(spentOf(s.id)),
    });
    if (out.length % CHUNK === 0) await rest();
  }
  return out;
}

// A person's threads, each once. An OpenClaw agent's are on every machine of theirs that reaches its gateway: of those
// copies, the one with the most in it, as a machine that reached the gateway later has less of the history.
export function once(threads: StatThread[]): StatThread[] {
  const size = (t: StatThread) => t.said.length + t.turns.length + t.answers.length;
  const by = new Map<string, StatThread>();
  for (const t of threads) {
    const had = by.get(t.id);
    if (!had || size(t) > size(had)) by.set(t.id, t);
  }
  return [...by.values()];
}

// A time as the person's clock has it, in ms from 1970 there. Their offset is looked up once an hour of history.
export function clockIn(tz: string): (t: number) => number {
  let parts: Intl.DateTimeFormat;
  const make = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  try {
    parts = make(tz || "UTC");
  } catch {
    parts = make("UTC");
  }
  const offsets = new Map<number, number>();
  return (t) => {
    const hour = Math.floor(t / HOUR);
    let off = offsets.get(hour);
    if (off === undefined) {
      const p = Object.fromEntries(parts.formatToParts(hour * HOUR).map((x) => [x.type, Number(x.value)]));
      offsets.set(hour, (off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - hour * HOUR));
    }
    return t + off;
  };
}
export const dayOf = (local: number): number => Math.floor(local / DAY);
const dateOf = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);
// Weeks start on Monday (day 0 was a Thursday).
const mondayOf = (day: number): number => Math.floor((day + 3) / 7) * 7 - 3;
const monthOf = (day: number): number => {
  const d = new Date(day * DAY);
  return dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};
const nextMonth = (day: number): number => monthOf(monthOf(day) + 31);
// The bars from one day to another, each its first day and the next one's: a day, or a week or a month over a long time.
type Bin = [day: number, next: number];
export function binsOf(from: number, to: number): { by: StatsQ["by"]; bins: Bin[] } {
  const by = to - from < 62 ? "day" : to - from < 60 * 7 ? "week" : "month";
  const next = by === "day" ? (d: number) => d + 1 : by === "week" ? (d: number) => d + 7 : nextMonth;
  const bins: Bin[] = [];
  for (let d = by === "day" ? from : by === "week" ? mondayOf(from) : monthOf(from); d <= to; d = next(d)) bins.push([d, next(d)]);
  return { by, bins };
}
export const barOf = ([day, next]: Bin, today: number): { from: string; to: string } => ({ from: dateOf(day), to: dateOf(Math.min(next - 1, today)) });

export function middle(list: number[]): number | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}
// The most going at once, and since when. One that ends as another starts isn't at once with it.
export function most(spans: Span[]): { n: number; at: number } | null {
  const ends = spans.flatMap(([a, b]): [number, number][] => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let n = 0;
  let top: { n: number; at: number } | null = null;
  for (const [at, d] of ends) {
    n += d;
    if (n > (top?.n || 0)) top = { n, at };
  }
  return top;
}
function longestRun(days: Set<number>): { days: number; from: string; to: string } | null {
  let best: [number, number] | null = null;
  let from = NaN;
  let last = NaN;
  for (const d of [...days].sort((a, b) => a - b)) {
    if (d !== last + 1) from = d;
    last = d;
    // Of two as long, the later.
    if (!best || last - from >= best[1] - best[0]) best = [from, last];
  }
  return best && { days: best[1] - best[0] + 1, from: dateOf(best[0]), to: dateOf(best[1]) };
}
function shares(by: Map<string, StatsShare>): StatsShare[] {
  const all = [...by.values()].filter((x) => x.worked > 0).sort((a, b) => b.worked - a.worked);
  // One left over is named rather than called the rest.
  if (all.length <= ROWS + 1) return all;
  const rest = all.slice(ROWS);
  const cost = rest.reduce((n, x) => n + (x.cost || 0), 0);
  return [...all.slice(0, ROWS), { name: "", worked: rest.reduce((n, x) => n + x.worked, 0), ...(cost ? { cost } : {}), rest: rest.length }];
}
type SpendRow = StatsQ["spend"]["models"][number];
function spendRows(by: Map<string, SpendRow>): SpendRow[] {
  const all = [...by.values()].sort((a, b) => b.tokens - a.tokens);
  if (all.length <= ROWS + 1) return all;
  const rest = all.slice(ROWS);
  const priced = rest.filter((x) => x.cost !== null);
  return [...all.slice(0, ROWS), { name: "", tokens: rest.reduce((n, x) => n + x.tokens, 0), cost: priced.length ? priced.reduce((n, x) => n + x.cost, 0) : null, rest: rest.length }];
}

export function statsOf(threads: StatThread[], range: StatsRange, tz: string, now = Date.now()): StatsQ {
  const local = clockIn(tz);
  const today = dayOf(local(now));
  // Each thread's time by the day its turns began.
  const placed = threads.map((t) => {
    const weights = t.turns.map(([a, b]): [number, number] => [dayOf(local(a)), Math.min(b - a, t.worked)]);
    const total = weights.reduce((n, [, w]) => n + w, 0);
    const days = new Map<number, number>();
    if (total) for (const [d, w] of weights) days.set(d, (days.get(d) || 0) + w / total);
    else days.set(dayOf(local(t.started)), 1);
    // The days it used tokens on. A turn's go to the day it began, and it can go on past midnight.
    const spent = new Set(t.spent.map((x) => dayOf(local(x.at))));
    return { t, start: dayOf(local(t.started)), days, counted: (d: number) => spent.has(d) || spent.has(d + 1) };
  });
  const first = placed.reduce((d, p) => Math.min(d, p.start, ...p.days.keys()), today);
  const length = range === "all" ? today - first + 1 : Number(range);
  const start = today - length + 1;

  const totals = (from: number, to: number): StatsTotals => {
    const within = (d: number) => d >= from && d <= to;
    const at = (t: number) => within(dayOf(local(t)));
    const out: StatsTotals = { worked: 0, threads: 0, said: 0, merged: 0, lines: 0, answered: 0, tokens: 0, cost: 0 };
    const urls = new Set<string>();
    for (const { t, start, days } of placed) {
      const part = [...days].reduce((n, [d, w]) => n + (within(d) ? w : 0), 0);
      out.worked += t.worked * part;
      for (const l of t.lines) if (at(l.at)) out.lines += l.add;
      if (within(start)) out.threads++;
      out.said += t.said.filter(at).length;
      out.answered += t.answers.filter((a) => at(a.at)).length;
      for (const m of t.merged) if (at(m.at)) urls.add(m.url);
      for (const x of t.spent) {
        if (!at(x.at)) continue;
        out.tokens += x.tokens;
        out.cost += x.cost || 0;
      }
    }
    return { ...out, worked: Math.round(out.worked), merged: urls.size };
  };

  // The part of the time worked from one day to another whose tokens are counted.
  const countedIn = (from: number, to: number): number => {
    let [all, some] = [0, 0];
    for (const { t, days, counted } of placed) {
      for (const [d, w] of days) {
        if (d < from || d > to) continue;
        all += t.worked * w;
        if (counted(d)) some += t.worked * w;
      }
    }
    return all ? some / all : 1;
  };

  const before = totals(start - length, start - 1);
  const counted = countedIn(start, today);

  const agents = new Map<string, StatsShare>();
  const models = new Map<string, StatsShare>();
  const workspaces = new Map<string, StatsShare>();
  const put = (by: Map<string, StatsShare>, name: string | null | undefined, worked: number, more: Pick<StatsShare, "id" | "cost"> = {}) => {
    if (!name) return;
    const row = by.get(name) || { name, ...(more.id ? { id: more.id } : {}), worked: 0 };
    row.worked += worked;
    if (more.cost) row.cost = (row.cost || 0) + more.cost;
    by.set(name, row);
  };
  const perDay = new Map<number, number>();
  const clock = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const wrote = new Set<number>();
  const spend = new Map<string, SpendRow>();
  const spentOn = new Map<number, { tokens: number; cost: number }>();
  const waits: number[] = [];
  const spans: Span[] = [];
  let permissions = 0;
  let allowed = 0;
  let longest: StatsQ["records"]["thread"] = null;
  for (const { t, days } of placed) {
    let worked = 0;
    for (const [d, w] of days) {
      if (d < start) continue;
      worked += t.worked * w;
      perDay.set(d, (perDay.get(d) || 0) + t.worked * w);
    }
    let cost = 0;
    for (const x of t.spent) {
      const d = dayOf(local(x.at));
      if (d < start) continue;
      const row = spend.get(x.model) || { name: x.model, tokens: 0, cost: x.cost === null ? null : 0 };
      row.tokens += x.tokens;
      if (row.cost !== null) row.cost += x.cost;
      spend.set(x.model, row);
      const day = spentOn.get(d) || { tokens: 0, cost: 0 };
      spentOn.set(d, { tokens: day.tokens + x.tokens, cost: day.cost + (x.cost || 0) });
      cost += x.cost || 0;
    }
    if (worked > 0) {
      put(agents, t.agent?.name, worked, { id: t.agent?.id });
      put(models, t.model, worked);
      for (const w of new Set(t.workspaces)) put(workspaces, w, worked, { cost });
      if (worked > (longest?.worked || 0)) longest = { id: t.id, title: t.title, worked: Math.round(worked) };
      // A turn longer than all its thread worked was left open, so it says nothing of what went on at once.
      for (const [a, b] of t.turns) if (b - a <= t.worked * 1.05 + 5e3 && dayOf(local(a)) >= start) spans.push([a, b]);
    }
    for (const at of t.said) {
      const l = local(at);
      const d = dayOf(l);
      if (d < start) continue;
      wrote.add(d);
      clock[(d + 3) % 7][Math.floor((l - d * DAY) / HOUR)]++;
    }
    for (const a of t.answers) {
      if (dayOf(local(a.at)) < start) continue;
      waits.push(a.ms);
      if (a.permission) permissions++;
      if (a.allowed) allowed++;
    }
  }

  // All time's bars start where there's time to show: history can go back months further than that.
  const from = range === "all" ? [...perDay].reduce((d, [x, worked]) => (worked > 0 ? Math.min(d, x) : d), today) : start;
  const { by, bins } = binsOf(from, today);
  const bars: StatsQ["bars"] = [];
  for (const bin of bins) {
    const bar = { ...barOf(bin, today), worked: 0, tokens: 0, cost: 0 };
    for (let x = bin[0]; x < bin[1]; x++) {
      bar.worked += perDay.get(x) || 0;
      bar.tokens += spentOn.get(x)?.tokens || 0;
      bar.cost += spentOn.get(x)?.cost || 0;
    }
    bars.push({ ...bar, worked: Math.round(bar.worked) });
  }
  const top = [...perDay].reduce<[number, number] | null>((a, b) => (b[1] > (a?.[1] || 0) ? b : a), null);
  const together = most(spans);
  return {
    range,
    now: totals(start, today),
    before: range === "all" ? null : { ...before, ...(Math.min(counted, countedIn(start - length, start - 1)) < ALL ? { tokens: 0, cost: 0 } : {}) },
    by,
    bars,
    clock,
    agents: shares(agents),
    models: shares(models),
    workspaces: shares(workspaces),
    answers: { median: middle(waits), allowed, permissions },
    spend: { counted, models: spendRows(spend) },
    records: {
      day: top && { day: dateOf(top[0]), worked: Math.round(top[1]) },
      thread: longest,
      together: together && together.n > 1 ? { n: together.n, day: dateOf(dayOf(local(together.at))) } : null,
      streak: longestRun(wrote),
    },
  };
}
