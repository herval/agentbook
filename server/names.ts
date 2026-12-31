// Another thread, named in a thread's words: agents name each other's threads by
// their names ("petrel's branch brings 7 back"), and the page makes each a link to the thread by that name that was
// around at the same time. A new thread gets a name none of its person's threads has, a number after its bird when
// another has that (freeName in shared/reducers/sessions.ts), but older threads, other people's and machines on an older
// agentbook repeat them. If two fit, the one in the same project, then the one still open, then the latest. The server works it out, over the threads the person may see, and sends what a thread's words
// need with it: a card, the names its words use; a thread's page, every name around it. A name its machine pinned to
// a thread as it was written (`pins`, pinsOf in shared/reducers/sessions.ts) means that thread, whatever came since.

import type { Iso } from "../plugin/shared/types.ts";
import { reEsc } from "../plugin/shared/text.ts";

// A thread as names reads it (a row of the view).
export interface Named {
  id: string;
  label?: string | null;
  agent?: string | null;
  title?: string | null;
  root?: string | null;
  archived?: boolean;
  state?: string;
  started?: Iso;
  updated?: Iso;
  ended?: Iso | null;
  pins?: Record<string, string>;
}
// The thread a name means: enough to link to it.
export interface NameRef {
  id: string;
  agent: string | null;
  label: string;
  title: string;
}

// When a thread ended, or NaN while it's open (it's around until now).
const endedOf = (s: Named) => (s.state === "done" ? Date.parse(s.ended || s.updated) : NaN);
// Each thread's start and end as numbers, once per list (a view's threads): every card on the feed asks for the names
// around it, over every thread, and parsing both times of each for each card was most of what a feed update cost.
const spans = new WeakMap<Named[], { n: number; first: Named; last: Named; start: Float64Array; ended: Float64Array }>();
function spansOf(sessions: Named[]) {
  const n = sessions.length;
  const had = spans.get(sessions);
  if (had && had.n === n && had.first === sessions[0] && had.last === sessions[n - 1]) return had;
  const out = { n, first: sessions[0], last: sessions[n - 1], start: new Float64Array(n), ended: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    out.start[i] = Date.parse(sessions[i].started);
    out.ended[i] = endedOf(sessions[i]);
  }
  spans.set(sessions, out);
  return out;
}

// The threads by name, as their places in the list, and the names by the word they start with ("" for one that starts
// with none), once per list too.
const labels = new WeakMap<object, { places: Map<string, number[]>; starts: Map<string, string[]> }>();
const startOf = (name: string): string => /^\w*/.exec(name)[0];
function labelsOf(sessions: Named[]) {
  const list = spansOf(sessions); // a list that changed is another one here too
  const had = labels.get(list);
  if (had) return had;
  const out = { places: new Map<string, number[]>(), starts: new Map<string, string[]>() };
  for (let i = 0; i < sessions.length; i++) {
    const name = sessions[i].label;
    if (!name) continue;
    const at = out.places.get(name);
    if (at) {
      at.push(i);
      continue;
    }
    out.places.set(name, [i]);
    const start = startOf(name);
    out.starts.has(start) ? out.starts.get(start).push(name) : out.starts.set(start, [name]);
  }
  labels.set(list, out);
  return out;
}

// Each name around `from` (a thread, as the view has it), and the thread it means: name -> { id, agent, label, title }.
export const namesNear = (sessions: Named[], from: Named | null | undefined): Map<string, NameRef> => near(sessions, from);
// Of those, the ones some words use (namesIn): only the names that start with a word that's there are looked at. A card
// asks this of every thread there is, for the one or two its messages name, each time the feed is made again.
export function namesUsed(sessions: Named[], from: Named | null | undefined, texts: unknown[]): Record<string, NameRef> {
  const words = texts.map((t) => String(t || "")).filter(Boolean);
  if (!words.length) return {};
  // A name counts only as a whole word (namesIn), so the word it starts with is a whole one in the text.
  const said = new Set([""]);
  for (const t of words) for (const w of wordsOf(t)) said.add(w);
  const { places, starts } = labelsOf(sessions);
  const at: number[] = [];
  for (const w of said) for (const name of starts.get(w) || []) at.push(...places.get(name));
  return namesIn(near(sessions, from, { at, pin: (name) => said.has(startOf(name)) }), words);
}
// A text's words, kept for the few hundred texts the cards on the feed show: they're the same ones at nearly every push.
const worded = new Map<string, string[]>();
function wordsOf(text: string): string[] {
  let words = worded.get(text);
  if (words) return words;
  words = [...new Set(text.match(/\w+/g))];
  if (worded.size >= 1000) worded.clear();
  worded.set(text, words);
  return words;
}
// `only`: the threads to look at, by their places in the list, and which of the names its machine pinned; all, left out.
function near(sessions: Named[], from: Named | null | undefined, only?: { at: number[]; pin: (name: string) => boolean }): Map<string, NameRef> {
  const names = new Map<string, NameRef>();
  if (!from?.id) return names;
  const now = Date.now();
  const start = Date.parse(from.started);
  const fromEnded = endedOf(from);
  const end = Number.isNaN(fromEnded) ? now : fromEnded;
  // The same project, then still open, then the latest (ISO times compare as strings).
  const better = (a: Named, b: Named) => {
    const root = (a.root && a.root === from.root ? 1 : 0) - (b.root && b.root === from.root ? 1 : 0);
    if (root) return root;
    const open = (a.archived ? 0 : 1) - (b.archived ? 0 : 1);
    if (open) return open;
    const x = a.updated || "";
    const y = b.updated || "";
    return x < y ? -1 : x > y ? 1 : 0;
  };
  const best = new Map<string, Named>();
  const t = spansOf(sessions);
  const n = only ? only.at.length : sessions.length;
  for (let k = 0; k < n; k++) {
    const i = only ? only.at[k] : k;
    const s = sessions[i];
    if (s.id === from.id || !s.label || t.start[i] > end || (Number.isNaN(t.ended[i]) ? now : t.ended[i]) < start) continue;
    const had = best.get(s.label);
    if (!had || better(s, had) > 0) best.set(s.label, s);
  }
  for (const [label, s] of best) names.set(label, { id: s.id, agent: s.agent ?? null, label: s.label, title: s.title || "" });
  // What its machine pinned, of the threads the person may see.
  const pins = Object.entries(from.pins || {}).filter(([name]) => !only || only.pin(name));
  if (pins.length) {
    const want = new Set(pins.map(([, id]) => id));
    const byId = new Map(sessions.filter((s) => want.has(s.id)).map((s) => [s.id, s]));
    for (const [name, id] of pins) {
      const s = byId.get(id);
      if (s?.label) names.set(name, { id: s.id, agent: s.agent ?? null, label: s.label, title: s.title || "" });
    }
  }
  return names;
}

// The names a thread's words use, of those around it (as the page finds them: a whole word, not inside a path or an
// address), as an object.
export function namesIn(names: Map<string, NameRef>, texts: unknown[]): Record<string, NameRef> {
  if (!names.size) return {};
  // Only the names its words have at all go in the pattern: one made of every name around it (hundreds, with many
  // threads open) was made again for each card on every update.
  const words = texts.map((t) => String(t || "")).filter(Boolean);
  const some = [...names.keys()].filter((n) => words.some((w) => w.includes(n)));
  if (!some.length) return {};
  const re = new RegExp(`(^|[^\\w/.@-])(${some.sort((a, b) => b.length - a.length).map(reEsc).join("|")})(?![\\w/-])`, "g");
  const out: Record<string, NameRef> = {};
  for (const t of words) for (const m of t.matchAll(re)) out[m[2]] = names.get(m[2]);
  return out;
}
