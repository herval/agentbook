// Turn shapes reported by agents' ab_* tools (shapes.ts). Types only, which Node strips: nothing here runs.

import type { ChartSeries, WidgetData } from "./widgets.ts";

// How an agent's turn went, as it said with its ab_* tools (shapes.ts): kept on the thread until the reply that ends
// the turn takes it.
export interface TurnShape {
  verdict?: Verdict;
  checks?: ShapeCheck[];
  replies?: string[];
  drafts?: Draft[];
  cards?: Card[];
  // How its cards are picked.
  cardsPick?: "several" | "one";
  slots?: Slots;
  path?: { stages: PathStage[] };
  marks?: { text: string; note?: string }[];
  excerpts?: Excerpts;
  compare?: Compare;
  diagram?: Pick<WidgetData, "nodes" | "edges" | "mermaid" | "title">;
  chart?: Omit<WidgetData, "series"> & { series?: ChartSeries[] };
  // Steps only the person can do now, in the reply (ab_move).
  move?: Move;
  // What ab_shape drew: how something works, step by step; what happens in each case; a whole in its parts; words
  // that changed; a recording with the moments to check.
  flow?: Flow;
  cases?: Cases;
  parts?: Parts;
  wording?: Wording;
  clip?: Clip;
}
export type VerdictKind = "done" | "found" | "needs_you" | "partly" | "blocked" | "nothing";
export type VerdictStage = "idle" | "done";
// A turn's verdict: its kind, its line, and whether the thread's planned work is done (`stage`: "done" vs "idle").
// `gist`, `next` and `sections` are from older plugins.
export interface Verdict {
  kind: VerdictKind;
  line: string;
  stage?: VerdictStage;
  gist?: string[];
  next?: string[];
  sections?: { heading: string; lead: string; body: string; number?: string; yours?: boolean }[];
  // How far the work got: its stops in order, Branch, Main and Pushed from its git (`git`), the rest its agent's.
  stands?: Stand[];
  // What its agent decided on its own, each with the other way.
  calls?: TurnCall[];
  // What's left once the turn ends: the person's, or its agent's once they say.
  open?: OpenItem[];
}
// A button on a reply: its label, and what a click sends the agent.
export interface ShapeAct {
  label: string;
  says: string;
}
// A stop the work reached (`ok`) or hasn't yet: "Main" at 94f25ed, "Running" with "needs a restart". The first one it
// hasn't reached shows its `do`.
export interface Stand {
  stop: string;
  ok: boolean;
  ref?: string;
  note?: string;
  do?: ShapeAct;
  git?: true;
}
// A call its agent made: in what case (`what`), what it chose, and the other way, a click away.
export interface TurnCall {
  what: string;
  chose: string;
  other?: ShapeAct;
}
export interface OpenItem {
  text: string;
  whose: "you" | "me";
  do?: ShapeAct;
}
// Steps only the person can do, where (`where`), each with what to copy or where to go; `then`, what its agent does
// after; one button for when they're done.
export interface Move {
  where?: string;
  steps: { text: string; copy?: string; link?: string }[];
  then?: string;
  done: ShapeAct;
}
// How something works, as numbered steps down the page, each with who does it: `on` lit (the one that matters),
// `done` ticked, `if` only in some cases (`note` says which).
export interface Flow {
  title?: string;
  steps: { who?: string; text: string; state?: "on" | "done" | "if"; note?: string }[];
}
// What happens in each case, the good ones green and the bad red; `fixes`, what to type to change it.
export interface Cases {
  title?: string;
  cases: { when: string; then: string; tone?: "ok" | "bad" }[];
  fixes?: { label: string; copy: string }[];
}
// One whole in its parts, each sized in `unit`: disk, money, time, credits.
export interface Parts {
  title: string;
  unit?: string;
  parts: { label: string; value: number; note?: string }[];
}
// Words that changed, old over new (`from`, struck out; none when it's new), why, and the way back.
export interface Wording {
  title?: string;
  items: { label?: string; from?: string; to: string }[];
  why?: string;
  back?: ShapeAct;
}
// A recording on the thread (`file`, its address there) with the moments to check, by the second.
export interface Clip {
  file: string;
  name: string;
  kind: "audio" | "video";
  title?: string;
  cues: { at: number; text: string }[];
}
// What a turn didn't check, or what failed. A check that passed comes from older plugins.
export interface ShapeCheck {
  status: "failed" | "not_checked" | "passed";
  label: string;
  detail?: string;
  // What to send to have it check that.
  do?: string;
}
export type DraftKind = "email" | "pull_request" | "invite" | "message" | "handover";
// A draft an agent made for the person: an email, a pull request, an invite, a message, or a handover (work for another
// of their agents: `to` names it, `body` is what it starts with, `title` what it's for); the fields are its kind's.
export interface Draft {
  kind: DraftKind;
  action: string | null;
  body: string;
  // An email's people (a list), where a message goes (a line), or the agent a handover goes to (its id or name).
  to?: string | string[];
  cc?: string[];
  from?: string | null;
  subject?: string;
  title?: string;
  branch?: string | null;
  base?: string | null;
  repo?: string | null;
  when?: string;
  minutes?: number | null;
  attendees?: string[];
  where?: string | null;
  via?: string | null;
}
// A place, a product, a price against a limit.
export interface Card {
  title: string;
  text?: string;
  image?: string;
  url?: string;
  facts?: string[];
  badge?: string;
  price?: { value: number; unit: string; limit?: number; series?: number[]; from?: string; to?: string };
  actions?: { label: string; says?: string }[];
}
// Times to pick from.
export interface Slots {
  title: string;
  minutes: number | null;
  with: string | null;
  action: string | null;
  times: { at: string; best?: true }[];
}
// A stage of what a turn went through: `dead` says why it was a dead end.
export interface PathStage {
  text: string;
  minutes?: number;
  dead?: string;
}
// Passages from what an agent read, word for word.
export interface Excerpts {
  source: string;
  title: string;
  items: { text: string; mark?: string; where?: string; label?: string; note?: string }[];
}
export type CompareKind = "before_after" | "options" | "sizes" | "numbers";
// Pictures with a job (before and after, options, a desktop and a phone), or numbers that moved.
export interface Compare {
  kind: CompareKind;
  title?: string;
  numbers?: { label: string; from: number; to: number; unit?: string; better?: "up" | "down" }[];
  pictures?: { picture: string; label?: string; text?: string; pick?: true; frame?: "desktop" | "phone"; says?: string }[];
  action?: string;
}
