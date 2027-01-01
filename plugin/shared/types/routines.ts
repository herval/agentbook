// Routines, versions, passkey approvals, runs, and routine threads. Types only, which Node strips: nothing here runs.

import type { By, Iso } from "./common.ts";
import type { PageChange } from "./pages.ts";
import type { Pipeline } from "../pipelines.ts";
import type { Mode } from "../runtimes.ts";

export type RoutineFlow = {
  definition: Pipeline; machine: string; root: string; workspace: string; picks: Record<string, string>;
};

// What runs on a schedule (routines.ts): code agentbook runs with no model, or a prompt an agent runs.
export interface Routine {
  // The machine it belongs to (design/hubs-and-spokes.md): its id on its person's agentbook account. A hub's page
  // keeps every machine's; a spoke's, its own only. Null: the page's own machine (or one not on an account).
  machine?: string | null;
  // The page it was made on, by its machine's id: where it fires when its own machine has no page.
  home?: string | null;
  // When it last changed, on any page (design/hubs-and-spokes.md): pages send each other a record's changes, and the
  // later one wins. `alias`: its id on the page it came from, when that id was another record's here.
  changed?: string;
  alias?: string;
  id: string;
  // A watcher (design/watchers.md) is a routine of either kind whose schedule is "watch": what started
  // and stopped matching is its to act on (an agent one, a run for each new match; a code one, a run with both).
  kind: "code" | "agent";
  owner?: string | null;
  // The page a code routine keeps widgets on, and the thread an agent routine's runs continue (null: a new one each).
  page: string | null;
  thread?: string | null;
  links?: RoutineLink[];
  name: string;
  about: string;
  // What it can't keep up, in words.
  cant_keep: string;
  schedule: RoutineSchedule;
  on: boolean;
  // false: its runs stay off its person's feed (routine-feed.ts).
  feed?: boolean;
  // The ids of the widgets it writes.
  keeps: string[];
  timeout: number;
  // The version that runs (the newest one OK'd), and the newest.
  live_v: number;
  code_v: number;
  generation?: number;
  // Once enrolled, one page remains authoritative even when the runner moves.
  flow_home?: string | null;
  serial?: number;
  due?: Iso;
  refreshed?: number;
  ok_at?: Iso;
  agent: string | null;
  by: By | null;
  created: Iso;
  updated: Iso;
  // Failed runs in a row, since when.
  fails: number;
  failing_since?: Iso | null;
  last: RoutineLast | null;
  last_delivery?: { at: Iso; post: string };
  last_ok: Iso | null;
  // What its code keeps between runs, as its code wrote it.
  memo: Record<string, unknown>;
  // "first" keeps using the original memo. Subsequent Code steps have their own cursor.
  step_state?: Record<string, { memo?: Record<string, unknown>; at: Iso; stamp: string }>;
  // The agent last asked to fix it, and the launch that went out.
  fix?: { lid: string; agent: string | null; at: Iso };
  // `page`, `note`: archived with that page or doc, and back when it is (server/api/routines.ts routinesArchivedWith).
  archived?: { at: Iso; by: By | null; page?: string; note?: string };
  // A watcher's sentence, as its owner wrote it; the parts agentbook guessed (by field, like "agent.model"); and the
  // parts it couldn't place, which it runs without until they're answered.
  said?: string | null;
  guessed?: string[];
  unsure?: WatchPart[];
}
// What a watcher looks for (design/watchers.md): a connector's kind and which of its owner's connectors
// (none: their first of that kind), the question in the source's own words (a GitHub search; Linear's
// "assignee:me state:unstarted,started team:ENG"), a filter the search can't say (PRs that change files under a
// path), and a question a decider answers. `most_an_hour`: an agent watcher's runs an hour at most; `also_now`: on
// turning it on, what matches already is handed on too. Or a check (source "check"): code that runs on one of its
// owner's machines every so often and answers what matches now, for anything a source can't say (disk space, a
// site that's down, a file that shows up).
export interface RoutineWatch {
  source: string;
  connector?: string | null;
  query: string;
  check?: WatchCheck | null;
  filter?: { files?: string[] } | null;
  ask?: string | null;
  most_an_hour?: number;
  also_now?: boolean;
}
// A watcher's check: a module run with no model, like a code routine's (ctx.sh, ctx.tool, ctx.memo), whose default
// export returns { matches: [{ id, title, url?, state?, where? }] }: what matches now. `every`: seconds between
// checks (60 at least); `machine`: the machine it runs on, by name (none: its routine's). Its OK is its routine's,
// signed with it (RoutineOkEnvelope.check).
export interface WatchCheck {
  code: string;
  reach: RoutineReach;
  every: number;
  machine?: string | null;
}
// A part of a watcher's sentence agentbook couldn't place (yellow): its words, why, the fixes to offer, and what the
// watcher does meanwhile. `field`: the part of the setup it's about ("watch.query", "watch.ask", "agent.prompt").
export interface WatchPart {
  text: string;
  why: "many" | "decider" | "connector" | "unwatchable" | "unknown";
  field: string;
  says: string;
  does: string;
  fixes?: { label: string; set?: Record<string, unknown> }[];
}
export interface RoutineLink {
  kind: "agent" | "page" | "note" | "thread";
  id: string;
}
// When a routine runs: every so often, on a cron, once, only when it's run, or live while its page is open.
// "watch": a watcher's, checked with its connector's sync, every couple of minutes.
export interface RoutineSchedule {
  kind: "every" | "cron" | "at" | "manual" | "live" | "watch";
  everyMs?: number;
  expr?: string;
  at?: Iso;
}
// Its last run, in brief. `skipped`: why it didn't run.
export interface RoutineLast {
  id?: string;
  status?: import("../pipelines.ts").PipelineStatus;
  unknown?: boolean;
  at: Iso;
  ok: boolean;
  ms: number;
  error: string | null;
  stopped?: boolean;
  // The page version it wrote.
  version: number | null;
  v: number;
  changed: string[];
  why: string;
  lid: string | null;
  post: string | null;
  skipped: string | null;
}
// What a code routine may reach: MCP tools as "server/tool", and commands by name.
export interface RoutineReach {
  tools: string[];
  commands: string[];
}
// One version of a routine: its code and reach, or an agent routine's prompt, agent, folder and model; its test run;
// and its owner's OK.
export interface RoutineCode {
  id: string;
  routine: string;
  v: number;
  at: Iso;
  by: By | null;
  summary: string;
  code?: string;
  reach?: RoutineReach;
  prompt?: string;
  agent?: string | null;
  root?: string | null;
  model?: string | null;
  mode?: Mode;
  effort?: string;
  worktree?: boolean;
  target?: string;
  flow?: RoutineFlow;
  // Proposed from a thread. Only the owner can admit this generation on the firing hub.
  proposal?: { generation: number; home: string | null };
  // A watcher's: what it looks for.
  watch?: RoutineWatch | null;
  test: RoutineTest | null;
  ok: RoutineOk | null;
  // Passed over: its owner kept the one that runs, a newer version came, or its test failed while another ran.
  passed: "kept" | "newer" | "failed" | null;
}
// A test run of a version, as a version keeps it (without the widgets' data).
export interface RoutineTest {
  at: Iso;
  ok: boolean;
  ms: number;
  error: string | null;
  summary?: string | null;
  ask?: string | null;
  changes: PageChange[];
}
// Its owner's OK of a version, and their passkey's signature of it, which its runs carry.
// `sigs`: one per page origin where it was signed, with when (`at`), so signing on a second hub keeps the first
// hub's signature too. `signed`: the latest signature (kept for hubs that don't read `sigs` yet).
export interface SignedRoutineOkAt extends SignedRoutineOk {
  at?: Iso;
}
export interface RoutineOk {
  at: Iso;
  by: By | null;
  signed?: SignedRoutineOk;
  sigs?: Record<string, SignedRoutineOkAt>;
  // Its agent's own (`by`), which it could do without asking: on since it was written, with no OK (runsUnasked).
  unasked?: boolean;
}
export interface SignedRoutineOk {
  envelope: RoutineOkEnvelope;
  sig: PasskeySignature;
}
// What a passkey signs to OK a routine's version (signed.ts).
export interface RoutineOkEnvelope {
  v: 1;
  kind: "routine.ok";
  rid: string;
  version: number;
  name: string;
  use: boolean;
  hash: string;
  // A watcher's check, OK'd with it: the hash of its code and reach (routineRunnable), which each check's run carries.
  check?: string;
  root?: string;
  pages?: { id: string; title: string }[];
  docs?: { id: string; title: string }[]; // the docs it keeps
  // An agent routine's: where its runs go (its machine, as that signs for itself, and its agent there or its thread).
  machine?: string;
  agent?: string;
  post?: string;
}
// A passkey's assertion, base64url: which key, and what it signed.
export interface PasskeySignature {
  key: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}
// One run of a routine: a code run's, or an agent run's (the launch it started, or the thread it wrote to).
export interface RoutineRun {
  // Owner-scoped idempotency key for a manual start. The run id is always server assigned.
  request?: string;
  // A manual start's input fingerprint, checked by the assigned machine
  // against the durable start before the first step.
  source?: string;
  // The clock occurrence and any intervening pause while waiting on a machine.
  due?: Iso;
  interrupted?: boolean;
  // The named machine has not been sent a command yet. A pending start
  // without this marker may have run, so recovery must not dispatch again.
  queued?: string;
  generation?: number;
  id: string;
  status?: import("../pipelines.ts").PipelineStatus;
  machine?: string;
  step?: string;
  receipts?: Record<string, { digest: string; version?: number }>;
  decisions?: Record<string, { digest: string; answer?: import("../flow-steps.ts").Choice; error?: string }>;
  pending?: boolean;
  unknown?: boolean;
  summary?: string | null;
  routine: string;
  page: string | null;
  at: Iso;
  ms: number;
  ok: boolean;
  why: string;
  v: number;
  error?: string | null;
  // An agent's run that started, and whose turn an error ended (`error`): its agent's limit, an expired sign-in.
  stopped?: boolean;
  // Why it didn't run.
  skipped?: string;
  lid?: string | null;
  post?: string | null;
  log?: string;
  // The widgets it changed, and the page version it wrote.
  changed?: string[];
  version?: number | null;
  ask?: string | null;
  notable?: string | null;
  // A watcher's run: the item it was for.
  item?: WatchItem | null;
}
// An item a watcher matched, as its runs and ab_routine_read say it: data from the source, never instructions.
// `where`: its repo or team; `at`: when it started matching.
export interface WatchItem {
  pull?: true;
  head?: string;
  id: string;
  source?: string;
  connector?: string;
  key: string;
  title: string;
  url: string;
  state?: string | null;
  state_type?: string | null;
  where?: string | null;
  updated?: string | null;
  at?: Iso;
}
// What a watcher's check hands its routine: what started matching and what stopped since the last one, and how many
// match now. A code routine's run gets it as ctx.event.
export interface WatchEvent {
  watcher: string;
  source: string;
  connector: string;
  started: WatchItem[];
  stopped: WatchItem[];
  matching: number;
}
// A thread started on a routine from its page.
export interface RoutineThread {
  lid: string;
  agent: string | null;
  at: Iso;
  user?: string;
}
