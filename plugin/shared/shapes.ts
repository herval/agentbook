// How an agent's turn went, as it says it with its ab_* tools: what the page shows on the
// reply that ends the turn, over its text. ab_verdict (its line),
// ab_checks; and what it made or found for them: ab_draft (an email, a pull request, an invite, a
// message), ab_cards (places, products, prices against a limit), ab_slots (times to pick from), ab_path (the stages
// it went through, dead ends too) and ab_highlight (what matters in its reply, or in what it read); and what the work
// looks like: ab_compare (pictures with a job: before and after, options to pick, a desktop and
// a phone; or numbers that moved), ab_diagram (boxes and arrows) and ab_chart (numbers plotted). And
// what it would otherwise write as prose: on ab_verdict, the calls it made on its own
// (calls) and what's next (open); ab_move, steps only the person can do; ab_shape, how something works step by
// step (flow), what happens in each case (cases), a whole in its parts (parts), words that changed (wording) and a
// recording with the moments to check (clip). The machine checks what the agent sent here (shapeOf) before it goes in
// its store (session.shape).

import { localPicture } from "./pictures.ts";
import { chartIsDots, chartRows, cleanData, noteLines } from "./widgets.ts";
import type { Card, Cases, ChartSeries, Clip, Compare, CompareKind, Draft, DraftKind, Excerpts, Flow, Move, OpenItem, Parts, PathStage, ShapeAct, ShapeCheck, Slots, TurnCall, TurnShape, VerdictKind, VerdictStage, Wording } from "./types.ts";
import { labelMax } from "./ids.ts";

// What an agent sent with its ab_* tools (JSON), before shapeOf checks it: what each field holds is whatever it sent.
export interface ShapeGiven {
  verdict?: unknown;
  line?: unknown;
  stage?: unknown;
  gist?: unknown;
  checks?: unknown;
  replies?: unknown;
  draft?: DraftGiven | null;
  cards?: unknown;
  pick?: unknown;
  slots?: SlotsGiven | null;
  stages?: unknown;
  items?: unknown;
  source?: unknown;
  title?: unknown;
  compare?: CompareGiven | null;
  diagram?: { nodes?: unknown; edges?: unknown; mermaid?: unknown; title?: unknown } | null;
  chart?: { kind?: unknown; x?: unknown; series?: unknown; title?: unknown; [field: string]: unknown } | null;
  // From agents told of it before it went: let go.
  stands?: unknown;
  calls?: unknown;
  open?: unknown;
  move?: { where?: unknown; steps?: unknown; then?: unknown; done?: unknown } | null;
  flow?: { title?: unknown; steps?: unknown } | null;
  cases?: { title?: unknown; cases?: unknown; fixes?: unknown } | null;
  parts?: { title?: unknown; unit?: unknown; parts?: unknown } | null;
  wording?: { title?: unknown; items?: unknown; why?: unknown; back?: unknown } | null;
  clip?: { file?: unknown; name?: unknown; kind?: unknown; title?: unknown; cues?: unknown } | null;
}
interface DraftGiven {
  kind?: unknown;
  action?: unknown;
  to?: unknown;
  cc?: unknown;
  from?: unknown;
  subject?: unknown;
  body?: unknown;
  title?: unknown;
  branch?: unknown;
  base?: unknown;
  repo?: unknown;
  when?: unknown;
  minutes?: unknown;
  attendees?: unknown;
  where?: unknown;
  via?: unknown;
}
interface CardGiven {
  title?: unknown;
  text?: unknown;
  image?: unknown;
  url?: unknown;
  facts?: unknown;
  badge?: unknown;
  price?: { value?: unknown; unit?: unknown; limit?: unknown; series?: unknown; from?: unknown; to?: unknown } | null;
  actions?: unknown;
}
interface SlotsGiven {
  title?: unknown;
  times?: unknown;
  minutes?: unknown;
  with?: unknown;
  action?: unknown;
}
interface CompareGiven {
  kind?: unknown;
  title?: unknown;
  numbers?: unknown;
  pictures?: unknown;
  action?: unknown;
}
// What shapeOf says: the shape it kept (and what it left out of it), or what's wrong.
export interface ShapeResult {
  shape?: TurnShape;
  notes?: string[];
  error?: string;
}

// A verdict's kinds, each a color on the page: done green, found blue, needs_you yellow, partly orange, blocked red,
// nothing grey.
export const VERDICTS: VerdictKind[] = ["done", "found", "needs_you", "partly", "blocked", "nothing"];
// Thread stage after the turn: "idle" (work remains, changes aren't merged yet, or there are pending tasks or
// recommendations) vs "done" (the planned work is fully done).
export const STAGES: VerdictStage[] = ["idle", "done"];
// A check: it failed, or it wasn't checked. One that passed still comes from older plugins and is kept, but the page
// shows only what could still be wrong.
export const CHECKS: ShapeCheck["status"][] = ["failed", "not_checked"];
export const DRAFTS: DraftKind[] = ["email", "pull_request", "invite", "message", "handover"];
// How its cards are picked: several (they can go together, the default): their buttons pick, and Continue sends what
// you picked as one message; one (they're alternatives): a button sends at once.
export const PICKS: TurnShape["cardsPick"][] = ["several", "one"];
export const LIMITS = { line: 200, bell: 80, gist: 3, checks: 12, label: 80, detail: 600, do: 100, replies: 6, reply: 100, drafts: 3, body: 6000, cards: 6, series: 90, slots: 60, stages: 12, items: 8, passage: 1200, numbers: 6, calls: 5, open: 6, ways: 3, moves: 8, flow: 10, cases: 8, fixes: 3, parts: 8, words: 6, cues: 10, row: 300, copy: 6000 };
// What a flow's step can be: the one that matters (on), done, or only in some cases (if).
export const FLOW_STATES: Flow["steps"][number]["state"][] = ["on", "done", "if"];
// A case that goes well, or badly.
export const TONES: Cases["cases"][number]["tone"][] = ["ok", "bad"];
// Whose an open end is: the person's, or its agent's once they say.
export const WHOSE: OpenItem["whose"][] = ["you", "me"];
// What ab_shape draws.
export const SHAPE_KINDS = ["flow", "cases", "parts", "wording", "clip"] as const;
// A recording's kind, by its name.
export const clipKind = (name: string): Clip["kind"] | null => (/\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(name) ? "audio" : /\.(mp4|m4v|mov|webm)$/i.test(name) ? "video" : null);
// What a compare shows: one frame with a handle to drag between before and after; options side by side to pick from;
// the same screen at a desktop's size and a phone's; numbers that moved, from what they were to what they are.
export const COMPARES: CompareKind[] = ["before_after", "options", "sizes", "numbers"];
// How many pictures each takes.
const PICTURES: Record<string, [least: number, most: number]> = { before_after: [2, 2], options: [2, 4], sizes: [2, 3] };
export const FRAMES: ("desktop" | "phone")[] = ["desktop", "phone"];

// One of `xs`.
const oneOf = <T extends string>(xs: readonly T[], v: unknown): v is T => (xs as readonly unknown[]).includes(v);
// What ran past its limit in what shapeOf is checking. Nothing an agent sent is cut for the person to read half of:
// shapeOf turns the call away, saying which text and how long it may be, and the agent sends it again.
const tooLong: string[] = [];
const within = (t: string, max?: number): string => {
  if (max && t.length > max) tooLong.push(`"${t.slice(0, 40).replace(/\s+/g, " ").trim()}…" is ${t.length} characters, and ${max} is the most there`);
  return t;
};
const text = (v: unknown, max?: number): string => (typeof v === "string" ? within(v.replace(/\s+/g, " ").trim(), max) : "");
// Text whose lines matter (an email's body): its lines kept, each trimmed at the end.
const body = (v: unknown, max: number): string => (typeof v === "string" ? within(v.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim(), max) : "");
// Text to copy (a message to paste somewhere, a command): as it was sent, its lines kept.
const copyText = (v: unknown): string => (typeof v === "string" ? within(v.replace(/\r\n?/g, "\n").trim(), LIMITS.copy) : "");
const list = (v: unknown, n: number, max?: number): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]\s*/) : []).map((x) => text(x, max)).filter(Boolean).slice(0, n);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const webUrl = (v: unknown): string | null => (typeof v === "string" && /^https:\/\/[^\s"'<>]+$/i.test(v.trim()) ? v.trim().slice(0, 1000) : null);
// When something is: a time it can read (ISO, "2026-10-30T15:00"), kept as it was written.
const when = (v: unknown): string | null => (typeof v === "string" && v.trim() && !Number.isNaN(Date.parse(v)) ? v.trim().slice(0, 40) : null);
const fail = (error: string): { error: string } => ({ error });
// A picture: one on the agent's machine, by its path (its machine sends it up, as for `![](/tmp/shot.png)`), or an
// https address.
const pictureOf = (v: unknown): string | null => (typeof v !== "string" ? null : webUrl(v) || (localPicture(v.trim()) && v.trim().length <= 2000 ? v.trim() : null));
// The pictures on this machine a shape names, for its machine to send up (daemon.ts).
export const localPictures = (shape: TurnShape | null | undefined): string[] => [...(shape?.compare?.pictures || []).map((p) => p.picture), ...(shape?.cards || []).map((c) => c.image)].filter((u) => u && !webUrl(u));

function draftOf(d: DraftGiven | null | undefined): { error?: string; draft?: Draft } {
  if (!d || typeof d !== "object") return fail("draft must be { kind, … }");
  if (!oneOf(DRAFTS, d.kind)) return fail(`a draft's kind must be one of ${DRAFTS.join(", ")}`);
  const action = text(d.action, 40) || null;
  if (d.kind === "email") {
    const to = list(d.to, 10, 200);
    if (!to.length) return fail("an email needs who it's to");
    if (!text(d.subject, 200)) return fail("an email needs a subject");
    if (!body(d.body, LIMITS.body)) return fail("an email needs its body");
    return { draft: { kind: "email", to, cc: list(d.cc, 10, 200), from: text(d.from, 200) || null, subject: text(d.subject, 200), body: body(d.body, LIMITS.body), action } };
  }
  if (d.kind === "pull_request") {
    if (!text(d.title, 200)) return fail("a pull request needs a title");
    return { draft: { kind: "pull_request", title: text(d.title, 200), body: body(d.body, LIMITS.body), branch: text(d.branch, 200) || null, base: text(d.base, 200) || null, repo: text(d.repo, 200) || null, action } };
  }
  if (d.kind === "invite") {
    if (!text(d.title, 200)) return fail("an invite needs a title");
    if (!when(d.when)) return fail("an invite needs when it is, a time like 2026-10-30T15:00");
    const minutes = num(d.minutes);
    return { draft: { kind: "invite", title: text(d.title, 200), when: when(d.when), minutes: minutes && minutes > 0 ? Math.min(Math.round(minutes), 1440) : null, attendees: list(d.attendees, 20, 200), where: text(d.where, 200) || null, body: body(d.body, 2000), action } };
  }
  // A handover: the agent of theirs it goes to (as ab_show lists it, or its name) and the prompt it starts with.
  if (d.kind === "handover") {
    if (!text(d.to, 200)) return fail("a handover needs the agent it goes to: its id as ab_show lists your person's agents, or its name");
    if (!body(d.body, LIMITS.body)) return fail("a handover needs the prompt that agent starts with");
    return { draft: { kind: "handover", to: text(d.to, 200).replace(/^@/, ""), ...(text(d.title, 200) ? { title: text(d.title, 200) } : {}), body: body(d.body, LIMITS.body), action } };
  }
  if (!text(d.to, 200)) return fail("a message needs who or where it goes: \"#releases\", \"Lena on Slack\"");
  if (!body(d.body, LIMITS.body)) return fail("a message needs its text");
  return { draft: { kind: "message", to: text(d.to, 200), via: text(d.via, 60) || null, body: body(d.body, LIMITS.body), action } };
}

function cardOf(c: CardGiven | null | undefined): { error?: string; card?: Card } {
  if (!c || typeof c !== "object" || !text(c.title, 120)) return fail("each card needs a title");
  const card: Card = { title: text(c.title, 120) };
  if (text(c.text, 300)) card.text = text(c.text, 300);
  if (pictureOf(c.image)) card.image = pictureOf(c.image);
  if (webUrl(c.url)) card.url = webUrl(c.url);
  const facts = list(c.facts, 5, 80);
  if (facts.length) card.facts = facts;
  if (text(c.badge, 60)) card.badge = text(c.badge, 60);
  if (c.price != null) {
    const p = c.price;
    const value = num(p?.value);
    if (value == null) return fail("a card's price needs its value, a number");
    const series = (Array.isArray(p.series) ? p.series : []).map(num).filter((n) => n != null).slice(-LIMITS.series);
    card.price = { value, unit: text(p.unit, 12) || "", ...(num(p.limit) != null ? { limit: num(p.limit) } : {}), ...(series.length >= 2 ? { series } : {}), ...(text(p.from, 20) ? { from: text(p.from, 20) } : {}), ...(text(p.to, 20) ? { to: text(p.to, 20) } : {}) };
  }
  const actions = (Array.isArray(c.actions) ? c.actions : []).slice(0, 3).map((a) => (typeof a === "string" ? { label: text(a, labelMax(a, 40)) } : { label: text(a?.label, labelMax(a?.label, 40)), ...(text(a?.says, 300) ? { says: text(a.says, 300) } : {}) })).filter((a) => a.label);
  if (actions.length) card.actions = actions;
  return { card };
}

function slotsOf(b: SlotsGiven): { error?: string; slots?: Slots } {
  if (!text(b.title, 120)) return fail("slots need a title: what the time is for");
  const times: Slots["times"] = [];
  for (const t of (Array.isArray(b.times) ? b.times : []).slice(0, LIMITS.slots)) {
    const at = when(typeof t === "string" ? t : t?.at);
    if (!at) return fail("each time needs when it starts, like 2026-10-30T15:00");
    times.push({ at, ...(t?.best ? { best: true as const } : {}) });
  }
  if (!times.length) return fail("slots need at least one time");
  const minutes = num(b.minutes);
  return { slots: { title: text(b.title, 120), minutes: minutes && minutes > 0 ? Math.min(Math.round(minutes), 1440) : null, with: text(b.with, 120) || null, action: text(b.action, 40) || null, times } };
}

function pathOf(stages: unknown): { error?: string; path?: { stages: PathStage[] } } {
  if (!Array.isArray(stages) || !stages.length) return fail("stages must be a list of { text, minutes?, dead? }");
  const out: PathStage[] = [];
  for (const s of stages.slice(0, LIMITS.stages)) {
    if (!text(s?.text, 200)) return fail("each stage needs its text");
    const minutes = num(s.minutes);
    out.push({ text: text(s.text, 200), ...(minutes != null && minutes >= 0 ? { minutes: Math.min(Math.round(minutes), 1440) } : {}), ...(text(s.dead, 200) ? { dead: text(s.dead, 200) } : {}) });
  }
  return { path: { stages: out } };
}

function highlightOf(b: ShapeGiven): { error?: string; marks?: TurnShape["marks"]; excerpts?: Excerpts } {
  const items = Array.isArray(b.items) ? b.items.slice(0, LIMITS.items) : [];
  if (!items.length) return fail("items must be a list of { text, … }: what matters, word for word");
  const source = typeof b.source === "string" && b.source.trim() ? b.source.trim().slice(0, 1000) : null;
  if (!source) {
    const marks = items.map((i) => ({ text: text(typeof i === "string" ? i : i?.text, 300), ...(text(i?.note, 300) ? { note: text(i.note, 300) } : {}) })).filter((m) => m.text);
    if (!marks.length) return fail("each item needs its text, word for word as your reply says it");
    return { marks };
  }
  const out: Excerpts["items"] = [];
  for (const i of items) {
    const passage = body(typeof i === "string" ? i : i?.text, LIMITS.passage);
    if (!passage) return fail("each item needs its text: the passage, word for word");
    const mark = text(i?.mark, 300);
    out.push({ text: passage, ...(mark && passage.replace(/\s+/g, " ").includes(mark) ? { mark } : {}), ...(text(i?.where, 60) ? { where: text(i.where, 60) } : {}), ...(text(i?.label, 20) ? { label: text(i.label, 20) } : {}), ...(text(i?.note, 300) ? { note: text(i.note, 300) } : {}) });
  }
  return { excerpts: { source, title: text(b.title, 200) || source.split(/[/\\]/).pop(), items: out } };
}

function compareOf(c: CompareGiven | null | undefined): { error?: string; compare?: Compare } {
  if (!c || typeof c !== "object") return fail("compare must be { kind, … }");
  if (!oneOf(COMPARES, c.kind)) return fail(`compare's kind must be one of ${COMPARES.join(", ")}`);
  const head = { kind: c.kind, ...(text(c.title, 120) ? { title: text(c.title, 120) } : {}) };
  if (c.kind === "numbers") {
    const nums: Compare["numbers"] = [];
    for (const n of (Array.isArray(c.numbers) ? c.numbers : []).slice(0, LIMITS.numbers)) {
      const label = text(n?.label, 60);
      const from = num(n?.from);
      const to = num(n?.to);
      if (!label || from == null || to == null) return fail("each number needs its label, and from and to as numbers");
      nums.push({ label, from, to, ...(text(n.unit, 12) ? { unit: text(n.unit, 12) } : {}), ...(n.better === "up" || n.better === "down" ? { better: n.better } : {}) });
    }
    if (!nums.length) return fail("numbers must be a list of { label, from, to, unit?, better? }");
    return { compare: { ...head, numbers: nums } };
  }
  const [least, most] = PICTURES[c.kind];
  const pics: Compare["pictures"] = [];
  for (const p of (Array.isArray(c.pictures) ? c.pictures : []).slice(0, most)) {
    const picture = pictureOf(typeof p === "string" ? p : p?.picture);
    if (!picture) return fail("each picture needs its picture: a path on this machine (/tmp/after.png) or an https address, of a PNG, JPEG, GIF or WebP");
    const frame = FRAMES.includes(p?.frame) ? p.frame : null;
    pics.push({ picture, ...(text(p?.label, 60) ? { label: text(p.label, 60) } : {}), ...(text(p?.text, 200) ? { text: text(p.text, 200) } : {}), ...(p?.pick ? { pick: true } : {}), ...(frame ? { frame } : {}), ...(text(p?.says, 300) ? { says: text(p.says, 300) } : {}) });
  }
  if (pics.length < least) return fail(least === most ? `${c.kind} takes ${least} pictures: before, then after` : `${c.kind} takes ${least} to ${most} pictures`);
  // Desktop and phone: the first a desktop's unless it says, the others phones'.
  if (c.kind === "sizes") pics.forEach((p, i) => (p.frame ||= i ? "phone" : "desktop"));
  if (c.kind === "options" && pics.filter((p) => p.pick).length > 1) return fail("pick at most one option: the one you'd go with");
  return { compare: { ...head, pictures: pics, ...(c.kind === "options" && text(c.action, 30) ? { action: text(c.action, 30) } : {}) } };
}

// A diagram: a page's diagram widget, checked as one (widgets.ts).
function diagramOf(d: ShapeGiven["diagram"]): { error?: string; diagram?: TurnShape["diagram"]; notes?: string[] } {
  const mermaid = d && typeof d === "object" && d.mermaid != null;
  if (!mermaid && (!d || typeof d !== "object" || !Array.isArray(d.nodes) || !d.nodes.length)) return fail("diagram needs nodes: [{ id?, title, text?, state? }] and edges: [{ from, to }], or mermaid: a Mermaid diagram's source");
  const out = { errors: [] as string[], notes: [] as string[] };
  const kept = cleanData("diagram", mermaid ? { mermaid: d.mermaid } : { nodes: d.nodes, edges: d.edges || [] }, out, { at: "diagram" });
  if (out.errors.length) return fail(out.errors.slice(0, 3).join(" "));
  return { diagram: { ...(text(d.title, 120) ? { title: text(d.title, 120) } : {}), ...kept }, notes: noteLines(out.notes) };
}

// A chart: a page's chart widget, checked as one (widgets.ts). A series with more numbers than x has labels draws only as
// many, so it's told.
const OWN_ROWS: Record<string, string> = { boxes: "{ name, min, q1, median, q3, max, far? }", parts: "{ name, value?, in? }", flows: "{ from, to, value }", spans: "{ name, start, end? }" };
function chartOf(c: ShapeGiven["chart"]): { error?: string; chart?: TurnShape["chart"]; notes?: string[] } {
  const dots = chartIsDots(c?.kind);
  const own = chartRows(c?.kind);
  const none = (v: unknown) => !Array.isArray(v) || !v.length;
  if (own && none(c?.[own])) return fail(`a ${c?.kind} needs ${own}: [${OWN_ROWS[own]}] (ab_artifact_guide, topic charts)`);
  if (!own && (!c || typeof c !== "object" || none(c.series) || (!dots && c.kind !== "histogram" && none(c.x)))) return fail(dots ? `a ${c?.kind} needs series: [{ name, points: [[x, y], ..] }]` : "chart needs x: [labels] and series: [{ name, values: [numbers] }]");
  const out = { errors: [] as string[], notes: [] as string[] };
  const { title, ...data } = c!;
  const kept = cleanData("chart", data, out, { at: "chart" });
  if (out.errors.length) return fail(out.errors.slice(0, 3).join(" "));
  const n = kept.x?.length;
  // A chart's series are each a line's.
  const series = kept.series as ChartSeries[] | undefined;
  if (n && !dots && !own) for (const s of series || []) if ((s.values?.length || 0) > n) out.notes.push(`"${s.name}" has ${s.values!.length} values for ${n} x labels: only the first ${n} show.`);
  return { chart: { ...(text(title, 120) ? { title: text(title, 120) } : {}), ...kept, series }, notes: noteLines(out.notes) };
}

// A button: { label, says } (says: what a click sends; the label when it doesn't say), or only its label.
function actOf(v: unknown): ShapeAct | null {
  const a = typeof v === "string" ? { label: v } : v && typeof v === "object" ? (v as { label?: unknown; says?: unknown }) : null;
  const label = text(a?.label, labelMax(a?.label, 40));
  return label ? { label, says: text(a.says, LIMITS.do * 3) || label } : null;
}
// The ways a row can go, one or a list: the first apart from the rest (types/shapes.ts, TurnCall).
function waysOf(v: unknown): [first: ShapeAct | null, more: ShapeAct[]] {
  const acts: ShapeAct[] = [];
  for (const x of Array.isArray(v) ? v : [v]) {
    const a = actOf(x);
    if (a && !acts.some((b) => b.label === a.label)) acts.push(a);
  }
  const [first = null, ...more] = acts.slice(0, LIMITS.ways);
  return [first, more];
}
// Rows an agent sent: a list, each checked by `one` (null: it's turned away, saying `need`). More than `most` are turned
// away too: a step left out is one the person never hears of.
function rowsOf<T>(v: unknown, most: number, need: string, one: (x: any) => T | null): { error?: string; rows?: T[] } {
  if (!Array.isArray(v) || !v.length) return fail(need);
  if (v.length > most) return fail(`${most} is the most there, and you sent ${v.length}: ${need}`);
  const rows: T[] = [];
  for (const x of v) {
    const r = one(x && typeof x === "object" ? x : typeof x === "string" ? { text: x } : {});
    if (!r) return fail(need);
    rows.push(r);
  }
  return { rows };
}
const callsOf = (v: unknown) =>
  rowsOf<TurnCall>(v, LIMITS.calls, "calls must be a list of { what, chose, other? }: in what case, what you chose, and the other ways as [{ label, says }]", (x) => {
    const what = text(x.what, 120);
    const chose = text(x.chose, LIMITS.row);
    if (!what || !chose) return null;
    const [other, more] = waysOf(x.other);
    return { what, chose, ...(other ? { other } : {}), ...(more.length ? { more } : {}) };
  });
const openOf = (v: unknown) =>
  rowsOf<OpenItem>(v, LIMITS.open, 'open must be a list of { text, whose: "you" or "me", do? }', (x) => {
    const t = text(x.text, LIMITS.row);
    if (!t || !oneOf(WHOSE, x.whose)) return null;
    const [act, more] = x.whose === "me" ? waysOf(x.do) : [null, []];
    return { text: t, whose: x.whose, ...(act ? { do: act } : {}), ...(more.length ? { more } : {}) };
  });
function moveOf(m: ShapeGiven["move"]): { error?: string; move?: Move } {
  if (!m || typeof m !== "object") return fail("move must be { where?, steps, then? }");
  const r = rowsOf(m.steps, LIMITS.moves, "steps must be a list of { text, copy?, link? }: what they do, in order", (x) => {
    const t = text(x.text, 200);
    if (!t) return null;
    const link = webUrl(x.link);
    return { text: t, ...(copyText(x.copy) ? { copy: copyText(x.copy) } : {}), ...(link ? { link } : {}) };
  });
  if (r.error) return r;
  return { move: { ...(text(m.where, 120) ? { where: text(m.where, 120) } : {}), steps: r.rows, ...(text(m.then, LIMITS.row) ? { then: text(m.then, LIMITS.row) } : {}), done: actOf(m.done) || { label: "Done, go on", says: "Done, go on" } } };
}
function flowOf(f: ShapeGiven["flow"]): { error?: string; flow?: Flow } {
  const r = rowsOf(f?.steps, LIMITS.flow, 'a flow needs steps: [{ who?, text, state?: "on", "done" or "if", note? }], in order', (x) => {
    const t = text(x.text, LIMITS.row);
    if (!t) return null;
    return { ...(text(x.who, 30) ? { who: text(x.who, 30) } : {}), text: t, ...(oneOf(FLOW_STATES, x.state) ? { state: x.state } : {}), ...(text(x.note, 200) ? { note: text(x.note, 200) } : {}) };
  });
  if (r.error) return r;
  if (r.rows.length < 2) return fail("a flow takes 2 steps or more");
  return { flow: { ...(text(f.title, 120) ? { title: text(f.title, 120) } : {}), steps: r.rows } };
}
function casesOf(c: ShapeGiven["cases"]): { error?: string; cases?: Cases } {
  const r = rowsOf(c?.cases, LIMITS.cases, 'cases needs cases: [{ when, then, tone?: "ok" or "bad" }]', (x) => {
    const w = text(x.when, 120);
    const t = text(x.then, LIMITS.row);
    if (!w || !t) return null;
    return { when: w, then: t, ...(oneOf(TONES, x.tone) ? { tone: x.tone } : {}) };
  });
  if (r.error) return r;
  const fixes = (Array.isArray(c.fixes) ? c.fixes : []).slice(0, LIMITS.fixes).map((x) => ({ label: text(x?.label, 60), copy: copyText(x?.copy) })).filter((x) => x.label && x.copy);
  return { cases: { ...(text(c.title, 120) ? { title: text(c.title, 120) } : {}), cases: r.rows, ...(fixes.length ? { fixes } : {}) } };
}
function partsOf(p: ShapeGiven["parts"]): { error?: string; parts?: Parts } {
  if (!text(p?.title, 120)) return fail("parts needs a title: the whole they make up, \"The project folder\"");
  const r = rowsOf(p.parts, LIMITS.parts, "parts needs parts: [{ label, value, note? }], value a number 0 or more", (x) => {
    const label = text(x.label, 60);
    const value = num(x.value);
    if (!label || value == null || value < 0) return null;
    return { label, value, ...(text(x.note, 120) ? { note: text(x.note, 120) } : {}) };
  });
  if (r.error) return r;
  if (r.rows.length < 2) return fail("parts takes 2 parts or more");
  return { parts: { title: text(p.title, 120), ...(text(p.unit, 12) ? { unit: text(p.unit, 12) } : {}), parts: r.rows } };
}
function wordingOf(w: ShapeGiven["wording"]): { error?: string; wording?: Wording } {
  const r = rowsOf(w?.items, LIMITS.words, "wording needs items: [{ label?, from?, to }]: the words before (none when they're new) and after", (x) => {
    const to = text(x.to, LIMITS.row);
    if (!to) return null;
    return { ...(text(x.label, 30) ? { label: text(x.label, 30) } : {}), ...(text(x.from, LIMITS.row) ? { from: text(x.from, LIMITS.row) } : {}), to };
  });
  if (r.error) return r;
  const back = actOf(w.back);
  return { wording: { ...(text(w.title, 120) ? { title: text(w.title, 120) } : {}), items: r.rows, ...(text(w.why, LIMITS.row) ? { why: text(w.why, LIMITS.row) } : {}), ...(back ? { back } : {}) } };
}
// A recording: by now on the thread (ab_shape sent it up first), or at an https address.
function clipOf(c: ShapeGiven["clip"]): { error?: string; clip?: Clip } {
  const file = typeof c?.file === "string" && (/^\/api\/files\/[\w-]+$/.test(c.file) || webUrl(c.file)) ? c.file : null;
  if (!file) return fail("a clip needs its file: a path on this machine, or an https address, of a recording");
  const name = text(c.name, 200) || file.split(/[/?#]/).filter(Boolean).pop() || "";
  const kind = oneOf(["audio", "video"], c.kind) ? (c.kind as Clip["kind"]) : clipKind(name);
  if (!kind) return fail("a clip's file must be a recording: MP3, WAV, M4A, AAC, OGG, Opus or FLAC; MP4, MOV or WebM");
  const r = rowsOf(c.cues, LIMITS.cues, "a clip needs cues: [{ at, text }], at in seconds from its start", (x) => {
    const at = num(x.at);
    const t = text(x.text, 200);
    if (at == null || at < 0 || !t) return null;
    return { at: Math.round(at * 10) / 10, text: t };
  });
  if (r.error) return r;
  return { clip: { file, name, kind, ...(text(c.title, 120) ? { title: text(c.title, 120) } : {}), cues: r.rows.sort((a, b) => a.at - b.at) } };
}

// Whether a reply has something to answer on it: what the page draws with a button that sends its agent your pick
// (web/components/thread/reply-choices.ts). Not what's yours to do elsewhere (an open `you`), or a call with no other way.
export const toAnswer = (sh: TurnShape | null | undefined): boolean =>
  !!sh &&
  !!(
    sh.replies?.length ||
    sh.move ||
    sh.drafts?.length ||
    sh.cards?.some((c) => c.actions?.length) ||
    sh.slots?.times?.length ||
    sh.compare?.kind === "options" ||
    sh.verdict?.calls?.some((c) => c.other) ||
    sh.verdict?.open?.some((o) => o.whose === "me")
  );

// What it sent ({ verdict, line, gist }, { checks }, { replies }, { draft }, { cards }, { slots }, { stages },
// { items, source? }, { compare }, { diagram }, { chart }), checked and trimmed, as { shape } with the parts it sent
// (and `notes`, what was left out of it); or { error } saying what's wrong, so it can send it again right: a text past
// its limit is (tooLong), never cut.
export function shapeOf(b: ShapeGiven): ShapeResult {
  tooLong.length = 0;
  const shape: TurnShape = {};
  const notes: string[] = [];
  if (b.verdict != null) {
    if (!oneOf(VERDICTS, b.verdict)) return fail(`verdict must be one of ${VERDICTS.join(", ")}`);
    const line = text(b.line, LIMITS.line);
    if (!line) return fail("line is required: how it went, in one line");
    let stage: VerdictStage | undefined;
    if (b.stage != null) {
      if (!oneOf(STAGES, b.stage)) return fail(`stage must be one of ${STAGES.join(", ")}`);
      if (b.stage === "done" && (b.verdict === "needs_you" || b.verdict === "blocked" || b.verdict === "partly")) {
        notes.push(`stage "done" doesn't apply when verdict is ${b.verdict}: kept as idle.`);
        stage = "idle";
      } else {
        stage = b.stage;
      }
    }
    // `gist`: from older plugins, kept and not drawn: the reply itself shows under the line.
    const gist = list(b.gist, LIMITS.gist).map((g) => g.slice(0, 240));
    shape.verdict = { kind: b.verdict, line, ...(stage ? { stage } : {}), ...(gist.length ? { gist } : {}) };
    // The calls it made and what's still open: rows on its reply, sent with its verdict. A `stands` from an agent told
    // of it before it went is let go: nothing draws it.
    if (b.calls != null) {
      const r = callsOf(b.calls);
      if (r.error) return r;
      shape.verdict.calls = r.rows;
    }
    if (b.open != null) {
      const r = openOf(b.open);
      if (r.error) return r;
      shape.verdict.open = r.rows;
    }
    // Its line is what their bell says when a long turn ends (server/news.ts), which keeps only what fits there.
    if (line.length > LIMITS.bell) notes.push(`Its line is ${line.length} characters: their bell keeps only the first sentence or clause of a line over ${LIMITS.bell}. Send it again shorter if that would lose the point.`);
  }
  if (b.checks != null) {
    if (!Array.isArray(b.checks) || !b.checks.length) return fail("checks must be a list of { status, label, detail? }");
    const checks: ShapeCheck[] = [];
    for (const c of b.checks.slice(0, LIMITS.checks)) {
      if (!CHECKS.includes(c?.status) && c?.status !== "passed") return fail(`a check's status must be one of ${CHECKS.join(", ")}`);
      const label = text(c.label, LIMITS.label);
      if (!label) return fail("each check needs a label");
      // `do`: what to send to have it check that (a button on the row).
      checks.push({ status: c.status, label, ...(text(c.detail, LIMITS.detail) ? { detail: text(c.detail, LIMITS.detail) } : {}), ...(text(c.do, LIMITS.do) ? { do: text(c.do, LIMITS.do) } : {}) });
    }
    shape.checks = checks;
  }
  // What the person might say next, from Claude Desktop's next-step box and older plugins: what's next, on the page.
  if (b.replies != null) {
    if (!Array.isArray(b.replies)) return fail("replies must be a list of what the person might say");
    const replies = [...new Set(b.replies.map((r) => text(r, LIMITS.reply)).filter(Boolean))].slice(0, LIMITS.replies);
    if (!replies.length) return fail("replies must have at least one");
    shape.replies = replies;
  }
  if (b.draft != null) {
    const r = draftOf(b.draft);
    if (r.error) return r;
    shape.drafts = [r.draft];
  }
  if (b.cards != null) {
    if (!Array.isArray(b.cards) || !b.cards.length) return fail("cards must be a list of { title, … }");
    if (b.pick != null && !oneOf(PICKS, b.pick)) return fail(`pick must be one of ${PICKS.join(", ")}`);
    const cards: Card[] = [];
    for (const c of b.cards.slice(0, LIMITS.cards)) {
      const r = cardOf(c);
      if (r.error) return r;
      cards.push(r.card);
    }
    shape.cards = cards;
    // Always with its cards, so cards sent again don't keep the last ones' pick.
    shape.cardsPick = oneOf(PICKS, b.pick) ? b.pick : "several";
  }
  if (b.slots != null) {
    const r = slotsOf(b.slots);
    if (r.error) return r;
    shape.slots = r.slots;
  }
  if (b.stages != null) {
    const r = pathOf(b.stages);
    if (r.error) return r;
    shape.path = r.path;
  }
  if (b.items != null) {
    const r = highlightOf(b);
    if (r.error) return r;
    Object.assign(shape, r.marks ? { marks: r.marks } : { excerpts: r.excerpts });
  }
  if (b.compare != null) {
    const r = compareOf(b.compare);
    if (r.error) return r;
    shape.compare = r.compare;
  }
  if (b.diagram != null) {
    const r = diagramOf(b.diagram);
    if (r.error) return r;
    shape.diagram = r.diagram;
    notes.push(...r.notes);
  }
  if (b.chart != null) {
    const r = chartOf(b.chart);
    if (r.error) return r;
    shape.chart = r.chart;
    notes.push(...r.notes);
  }
  const kinds = { move: moveOf, flow: flowOf, cases: casesOf, parts: partsOf, wording: wordingOf, clip: clipOf } as const;
  for (const k of Object.keys(kinds) as (keyof typeof kinds)[]) {
    if (b[k] == null) continue;
    const r = (kinds[k] as (v: unknown) => { error?: string } & Partial<TurnShape>)(b[k]);
    if (r.error) return fail(r.error);
    (shape as Record<string, unknown>)[k] = r[k];
  }
  if (tooLong.length) return fail(`Nothing was kept: ${tooLong[0]}. Send it again shorter, or hand a long text over as a file (ab_file).`);
  if (!Object.keys(shape).length) return fail("Nothing to show: send a verdict and its line, checks, replies, a draft, cards, slots, stages, items, a compare, a diagram, a chart, a move, or a flow, cases, parts, wording or a clip.");
  return { shape, ...(notes.length ? { notes } : {}) };
}

// A draft added to the turn's others: one like it (the same kind and subject or title) replaced, three at most.
// A turn's shape with its suggested replies but those its verdict offers already (a call's other ways, or what's left
// that its agent does once they say), which says why: each choice is offered once.
export function oneOfEach(shape: TurnShape): TurnShape {
  const same = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[.!\s]+$/, "");
  const open = (shape.verdict?.open || []).filter((o) => o.whose === "me");
  const acts = [...(shape.verdict?.calls || []).flatMap((c) => [c.other, ...(c.more || [])]), ...open.flatMap((o) => [o.do, ...(o.more || [])])].filter(Boolean);
  const sent = new Set([...acts.flatMap((a) => [same(a.says), same(a.label)]), ...open.map((o) => same(o.text))]);
  if (!shape.replies?.length || !sent.size) return shape;
  const { replies, ...rest } = shape;
  const kept = replies.filter((r) => !sent.has(same(r)));
  return kept.length ? { ...rest, replies: kept } : rest;
}

export function withDraft(had: Draft[] | null | undefined, draft: Draft): Draft[] {
  const same = (d: Draft) => d.kind === draft.kind && (d.subject || d.title || d.to) === (draft.subject || draft.title || draft.to);
  return [...(had || []).filter((d) => !same(d)), draft].slice(-LIMITS.drafts);
}
