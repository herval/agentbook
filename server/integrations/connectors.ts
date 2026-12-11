// Connectors: other tools whose work comes into agentbook. Each is one person's own, not a workspace's or an
// agent's: it signs in with their own API key and fills their Tasks. Everyone's are kept where the page is
// (agentbook-server), in its database (the `connectors` table), each with its owner, and each person sets up and
// changes their own on the Connectors page. Their secrets (an API key, a GitHub sign-in's refresh token) are sealed
// there with agentbook-server's secret key (secrets.ts), which is never in its data folder: without it, nothing
// that needs one is kept, and one kept with a key that isn't here says so. A key can also be "$LINEAR_API_KEY",
// read from agentbook's environment, which stays as it is.
//
// A connector, as the page sends it and its row keeps it (but for its secrets, in columns of their own):
//
//   { "id": "linear", "kind": "linear", "name": "Linear", "api_key": "lin_api_…", "owner": "alice",
//     "states": ["unstarted", "started"], "teams": ["ENG"], "workspace": "agentbook", "agent": "claude",
//     "close": true, "every": 120 }
//
// - owner: whose it is, and whose Tasks it fills (an account here; this machine's owner when it's left out).
//   Only they see it on the Connectors page, sync it, change it or remove it.
// - states, teams: which issues (Linear's kinds of state: triage, backlog, unstarted, started; team keys). For
//   GitHub: "issues" (assigned to you) and "reviews" (pull requests waiting for your review), none for nothing
//   into Tasks; teams are repos ("owner/name") and organizations.
// - workspace, agent: what its tasks are for, so sending one picks them (a workspace's id, name or repo).
// - close: ticking a task closes its issue there, and unticking puts it back (unless it's false).
// - every: seconds between syncs (120). off: true leaves it be.
//
// They used to be kept in <data folder>/connectors.json, in plain: on start, that file is moved into the database,
// sealed, and removed. One that can't be (it isn't valid, or has keys and there's no secret key here) stays, its
// connectors working as it says, beside the database's, and nothing is changed until it's moved.
//
// Linear and GitHub are the kinds. A sync brings each open issue in as a task with a `source` (the issue: its key,
// link, title and state), its title the task's (a long one cut, the rest in its body, as titled() does), changes a
// task whose issue was renamed (unless you edited its title, or that rest, here), and ticks
// one whose issue is done, canceled or no longer yours. Deleting such a task here keeps the issue out until it
// leaves the connector's issues. A GitHub connector's token is also how agentbook reads GitHub as its owner
// (keyFor): their workspaces' pull requests.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SERVER_HOME } from "../config.ts";
import { ENV as KEY_ENV, isSealed } from "../secrets.ts";
import type { createSecrets } from "../secrets.ts";
import { titled } from "../../plugin/shared/text.ts";
import { LONG_AGO } from "../../plugin/shared/marks.ts";
import { githubRepo } from "../../plugin/shared/prs.ts";
import type { Frame } from "../../plugin/shared/dashboards.ts";
import type { Storage } from "../../plugin/shared/storage.ts";
import type { PanelQuery, State, TaskSource } from "../../plugin/shared/types.ts";
import type { TaskOp } from "../../plugin/shared/ops.ts";
import type { RoutineOp } from "../../plugin/shared/routines.ts";
import { versionOf } from "../../plugin/shared/routines.ts";
import { linearQuery, repoPreset, PRESETS } from "../../plugin/shared/watch.ts";
import type { RoutineTasksThen, RoutineWatch } from "../../plugin/shared/types.ts";
import { createWatching } from "./watching.ts";
import { ConnectorTables } from "../storage/connectors.ts";
import type { ConnectorRow } from "../storage/connectors.ts";
import * as github from "./connectors/github.ts";
import { appConfig, refresh as refreshApp } from "./github-app.ts";
import * as linear from "./connectors/linear.ts";
import { refresh as refreshLinear } from "./linear-app.ts";
import * as datadog from "./connectors/datadog.ts";
import * as boat from "./connectors/boat.ts";
import * as exe from "./connectors/exe.ts";
import * as openai from "./connectors/openai.ts";
import * as gemini from "./connectors/gemini.ts";
import * as jev from "./connectors/jev.ts";
import type { ApiDef } from "./connectors/api-kit.ts";

// A connector's secrets, by their field.
type Secret = "api_key" | "refresh_token" | "app_key";
// A connector as it's kept (normal()), its secrets opened.
export interface Connector {
  id: string;
  kind: string;
  name: string;
  api_key: string;
  owner: string | null;
  states: string[];
  teams: string[];
  workspace: string | null;
  agent: string | null;
  close: boolean;
  every: number;
  off: boolean;
  via: "app" | null;
  refresh_token: string | null;
  expires_at: string | null;
  app_key: string;
  settings: Record<string, string>;
  // When its settings last changed, and its keys (a sign-in renewed, a key pasted), on whichever page: of two hubs'
  // copies, the later of each is kept (hub sharing, below). And the machine it was made on, when that's another one.
  changed: string | null;
  keys_at: string | null;
  made: string | null;
  // From its row: its place, what's sealed that couldn't be opened, and why ("none", "other" or "broken").
  ord?: number;
  sealed?: Partial<Record<Secret, string>>;
  locked?: string;
}
// A connector as its kind gets it, ready to use: with its key.
export interface ConnectorConf extends Connector {
  key: string;
}
// An issue (or a pull request) a kind brings into Tasks, in agentbook's words: a task's source is made of it.
export interface SourceItem {
  id: string;
  key: string;
  title: string;
  url: string;
  state: string | null;
  state_type: string | null;
  state_id: string | null;
  team: string | null;
  updated: string | null;
  // Still yours there (assigned to you, waiting for your review).
  mine: boolean;
  priority?: number;
}
// A watcher's question as a kind gets it (design/tasks-from-watchers.md): its id (the routine's), the question in the
// source's words, and a files filter. Its answer: what matches (the newest WATCH_CAP), how many there are, why each
// matched when a filter decided, the items a filter turned away (with why, for Test), or what went wrong.
export interface WatchAsk {
  id: string;
  query: string;
  files?: string[] | null;
}
export interface WatchAnswer {
  items?: SourceItem[];
  total?: number;
  why?: Record<string, string>;
  misses?: SourceItem[];
  missed?: Record<string, string>;
  error?: string;
}
// What a kind gets to say why an item left a watcher.
export interface WatchGone {
  name: string;
  query: string;
}
// A setting a kind takes (FIELDS): one of `of`, or a text; `default` when it's left out.
export interface KindField {
  of?: string[];
  default: string;
  label?: string;
  about?: string;
}
// A panel's query as a Data side gets it: its range and interval (ms), and the variables it uses, picked.
export interface DataQuery extends PanelQuery {
  from: number;
  to: number;
  interval: number;
  vars: Record<string, string | string[]>;
}
export interface DataAnswer {
  frames: Frame[];
  notes?: string[];
  ms?: number;
}
// A kind's Data side: its languages (what an agent is told each is), its budget per language an hour, how many
// queries at once, and asking it.
export interface DataSide {
  langs: Record<string, string>;
  budget?: Record<string, number>;
  at_once?: number;
  query(c: ConnectorConf, q: DataQuery): Promise<DataAnswer>;
  discover(c: ConnectorConf, what: Record<string, unknown>): Promise<Record<string, unknown>>;
  link?(c: ConnectorConf, q: DataQuery): string | null;
}
export interface ConnectorKind {
  kind: string;
  name: string;
  STATES?: Record<string, string>;
  DEFAULT_STATES?: string[];
  OPTIONAL?: boolean;
  KEY?: string;
  // Its secrets besides its key, by field, with what each is called.
  SECRETS?: Partial<Record<Secret, string>>;
  // People sign in to it with agentbook's app for it, rather than pasting a key (Linear's: linear-app.ts).
  SIGNIN?: boolean;
  FIELDS?: Record<string, KindField>;
  SCOPES?: string[];
  ABOUT?: string;
  // It runs machines (boat, exe.dev), rather than filling Tasks.
  machines?: boolean;
  scopes?(list: string[]): string[];
  // Who the key signs in as, in words; what it can't be seen to do.
  check(key: string, conf?: ConnectorConf): Promise<string>;
  lacks?(key: string, conf?: ConnectorConf): Promise<string[]>;
  lookup?(c: ConnectorConf, ids: string[]): Promise<SourceItem[]>;
  // Watchers' questions, all of a connector's at once, and why an item left one.
  query?(c: ConnectorConf, asks: WatchAsk[]): Promise<Record<string, WatchAnswer>>;
  watchGone?(item: SourceItem | undefined, w: WatchGone): string;
  closes?(source: TaskSource): boolean;
  close?(c: ConnectorConf, id: string): Promise<{ item: SourceItem | null; was: string | null }>;
  reopen?(c: ConnectorConf, id: string, was?: string | null): Promise<SourceItem>;
  data?: DataSide;
  // The APIs it offers your agents (ab_api) and agentbook's own features, each switched in its settings
  // (design/api-connectors.md), and the models its key can use.
  APIS?: Record<string, ApiDef>;
  models?(key: string): Promise<string[]>;
}

// A kind may fill Tasks (`pull`), answer a dashboard's queries (its Data side, `data`: dashboards-plan.md), or both;
// or offer APIs (OpenAI, Gemini, Jev: `APIS`, api-connectors.md).
// One that needs more than a key says so: SECRETS (another sealed field, like Datadog's application key) and FIELDS
// (settings, like its site).
export const KINDS: Record<string, ConnectorKind> = { linear, github, datadog, boat, exe, openai, gemini, jev };
// Where they were kept before the database.
const FILE = () => path.join(SERVER_HOME, "connectors.json");
// A connector's secrets, each sealed on its own, for that connector and field: its key, a sign-in's refresh token, and
// a kind's second key (Datadog's application key).
const SECRETS: Secret[] = ["api_key", "refresh_token", "app_key"];
const sealedFor = (id: string, field: Secret) => `connector ${id} ${field}`;
const EVERY = 120;
const MIN_EVERY = Number(process.env.AGENTBOOK_CONNECTOR_MIN_EVERY || 30);
const TICK_MS = Number(process.env.AGENTBOOK_CONNECTOR_TICK_MS || 5000);
const SYNC_DEBOUNCE_MS = Number(process.env.AGENTBOOK_CONNECTOR_DEBOUNCE_MS ?? (MIN_EVERY <= 1 ? 150 : 1200));
// A sign-in (with agentbook's GitHub App, or its Linear app) is renewed this long before it runs out, trying again at
// most this often when it won't be.
const RENEW_MS = Number(process.env.AGENTBOOK_GITHUB_RENEW_SEC || 1800) * 1000;
const RENEW_RETRY_MS = Number(process.env.AGENTBOOK_GITHUB_RENEW_RETRY_SEC || 60) * 1000;
// A connector shared with your other hubs runs on your primary hub (server/primary.ts), which holds its lease and
// renews it each minute, the lease carrying how its last sync went to the others. While no hub is known to act as
// primary, a lease that goes five minutes without renewing goes to another hub, and a page that just started waits a
// while to hear who has it first.
const LEASE_MS = Number(process.env.AGENTBOOK_CONNECTOR_LEASE_SEC || 300) * 1000;
const LEASE_RENEW_MS = Number(process.env.AGENTBOOK_CONNECTOR_LEASE_RENEW_SEC || 60) * 1000;
const LEASE_WAIT_MS = Number(process.env.AGENTBOOK_CONNECTOR_LEASE_WAIT_SEC || 90) * 1000;
// A removed connector is remembered this long, so a hub that was away doesn't bring it back.
const GONE_MS = 30 * 86400e3;

const words = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\s,]+/) : []).map((x) => String(x).trim()).filter(Boolean);

// A connector as it's given (the page's, connectors.json's, a row's data), anything in it.
type ConnectorInput = { [field: string]: unknown; settings?: Record<string, unknown> };
// A connector as it's kept, with what's left out filled in.
function normal(c: ConnectorInput): Connector {
  const k = KINDS[String(c.kind)];
  const fields: Record<string, KindField> = k?.FIELDS || {};
  return {
    id: String(c.id),
    kind: String(c.kind || ""),
    name: String(c.name || k?.name || c.kind || "Connector").slice(0, 60),
    api_key: typeof c.api_key === "string" ? c.api_key.trim() : "",
    owner: c.owner ? String(c.owner) : null,
    states: words(c.states).filter((s) => k?.STATES?.[s]),
    // Linear's team keys are upper case; GitHub's repos and organizations are as they're written.
    teams: k?.scopes ? k.scopes(words(c.teams)) : words(c.teams).map((s) => s.toUpperCase()),
    workspace: c.workspace ? String(c.workspace) : null,
    agent: c.agent ? String(c.agent) : null,
    close: c.close !== false,
    every: Math.max(MIN_EVERY, Number(c.every) || EVERY),
    off: !!c.off,
    // Signed in (with agentbook's GitHub App, or its Linear app) rather than a pasted key: its key runs out
    // (`expires_at`), and its refresh token renews it.
    via: c.via === "app" ? "app" : null,
    refresh_token: typeof c.refresh_token === "string" && c.refresh_token ? c.refresh_token : null,
    expires_at: typeof c.expires_at === "string" && c.expires_at ? c.expires_at : null,
    // A kind's second key, and its settings (FIELDS: one of `of`, or its default).
    app_key: typeof c.app_key === "string" ? c.app_key.trim() : "",
    settings: Object.fromEntries(Object.entries(fields).map(([f, d]) => [f, settingOf(c.settings?.[f], d)])),
    changed: isoOr(c.changed),
    keys_at: isoOr(c.keys_at),
    made: typeof c.made === "string" && c.made ? c.made : null,
  };
}
const isoOr = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
// A setting as it's given, as it's kept: one of the field's `of`, or a text, else its default.
function settingOf(v: unknown, d: KindField): string {
  if (typeof v === "string" && d.of?.includes(v)) return v;
  return typeof v === "string" && !d.of && v.trim() ? v.trim().slice(0, 200) : d.default;
}
// A key that ran out (a sign-in nobody could renew) signs nobody in.
const expired = (c: Connector) => !!c.expires_at && Date.parse(c.expires_at) <= Date.now();
const keyOf = (c: Connector) => (c.api_key.startsWith("$") ? process.env[c.api_key.slice(1)] || "" : c.api_key);
// The task an issue comes in as: its id made from whose it is and the issue, the same on every page, so two hubs that
// both bring it in (each syncing before it heard the other) make one task, not two (records.ts: the later wins). A
// task's id as taskId() makes them: "k" and up to 18 of [0-9a-z].
export const issueTaskId = (owner: string, kind: string, issue: string) => `k${crypto.createHash("sha256").update(`${owner}\0${kind}\0${issue}`).digest("hex").slice(0, 16)}`;

// connectors.json's connectors, each with an id of its own: its kind, then "linear-2" and so on.
function fromFile(raw: unknown): Connector[] {
  const list: unknown[] = Array.isArray(raw) ? raw : (raw as { connectors?: unknown[] } | null)?.connectors || [];
  const items = list.filter((c): c is ConnectorInput => c && typeof c === "object");
  const ids = new Set<string>();
  return items.map((c) => {
    let id = c.id ? String(c.id) : String(c.kind || "connector");
    for (let n = 2; ids.has(id); n++) id = `${c.id || c.kind}-${n}`;
    ids.add(id);
    return normal({ ...c, id });
  });
}

// What a connector's row keeps in `data`: everything but its id and secrets.
// What a row's `data` holds.
export type ConnectorData = Partial<Omit<Connector, "id" | Secret | "ord" | "sealed" | "locked">> & Pick<Connector, "kind" | "name">;
function dataOf(c: Connector): ConnectorData {
  const o: ConnectorData = { kind: c.kind, name: c.name };
  if (c.owner) o.owner = c.owner;
  if (c.states.length) o.states = c.states;
  if (c.teams.length) o.teams = c.teams;
  if (c.workspace) o.workspace = c.workspace;
  if (c.agent) o.agent = c.agent;
  o.close = c.close;
  if (c.every !== EVERY) o.every = c.every;
  if (c.off) o.off = true;
  if (c.via) Object.assign(o, { via: c.via, expires_at: c.expires_at });
  if (Object.keys(c.settings || {}).length) o.settings = c.settings;
  if (c.changed) o.changed = c.changed;
  if (c.keys_at) o.keys_at = c.keys_at;
  if (c.made) o.made = c.made;
  return o;
}

// A connector as the page sends it to be saved: what's set of it, each only when it's sent.
export interface ConnectorSave {
  id?: string;
  kind?: string | null;
  name?: string | null;
  api_key?: string | null;
  app_key?: string | null;
  workspace?: string | null;
  agent?: string | null;
  settings?: Record<string, string>;
  states?: string[];
  teams?: string[];
  close?: boolean;
  off?: boolean;
  every?: number;
}
// An op on a task that a connector commits (task.add, task.sync, task.remove).
// How a connector is doing: its last sync, who its key signs in as, and its sign-in's renewing.
interface Status {
  syncing: boolean;
  ran: number;
  synced: string | null;
  error: string | null;
  count: number | null;
  who: string | null;
  lacks?: string[];
  renew_error?: string | null;
  renewed?: number;
}
// A connector as it goes to your other hubs: what it keeps (with when its settings and keys last changed, and where it
// was made), and its keys opened. The link between two machines of yours is encrypted, and each hub seals them with
// its own secret key.
export interface SharedConnector {
  id: string;
  kind: string;
  data: ConnectorData;
  keys: Partial<Record<Secret, string>>;
}
// Which hub runs a connector's syncs and sign-in renewals, until when, since when it has, and how its last sync went
// there (for the others to show).
export interface Lease {
  machine: string;
  since: string;
  until: string;
  status?: LeaseStatus;
}
type LeaseStatus = Pick<Status, "synced" | "error" | "count" | "who">;
// What one hub sends another: its connectors, those removed (id -> when), and who runs each.
export interface Shared {
  connectors: SharedConnector[];
  gone: Record<string, string>;
  leases: Record<string, Lease>;
}
// This page as one of your hubs (api/mesh.ts): its machine (null while it isn't a hub, or no list of hubs is signed),
// how many other hubs it's linked with, whether a machine is a hub and its name, whose connectors travel (the page's
// person's), and a call when there's something new to tell the others (hub-connectors.ts).
export interface HubSide {
  self: () => string | null;
  others: () => number;
  isHub: (machine: string) => boolean;
  nameOf: (machine: string) => string | null;
  person: () => string | null;
  told: () => void;
  // The hub acting as your primary (server/primary.ts), which runs every shared connector; null while no hub is known
  // to, when each one's lease decides as before.
  primary?: () => string | null;
}
// A sign-in's tokens (github-app.ts, linear-app.ts).
export interface AppTokens {
  access_token: string;
  refresh_token?: string | null;
  expires_at?: string | null;
}

// host: { state, commit, storage (agentbook-server's, plugin/shared/storage.ts), secrets (secrets.ts),
//         ownerOf(username | null) -> account | null, workspaceOf(owner id, ref) -> id | null, log, changed() }
export interface ConnectorsHost {
  state: State;
  commit: (op: TaskOp | RoutineOp) => unknown;
  log: (line: string) => void;
  storage: Storage;
  secrets: ReturnType<typeof createSecrets>;
  ownerOf: (username: string | null) => { id: string } | null;
  workspaceOf: (owner: string, ref: string | null) => string | null;
  // A machines kind's connector looked after (cloud.ts's tend).
  tend?: (c: Connector, uid: string) => unknown;
  changed: () => void;
}
export function createConnectors(host: ConnectorsHost) {
  const { state, commit, log, storage, secrets } = host;
  const tables = storage.use(ConnectorTables);
  // error: connectors.json is still there, not moved in (why), and nothing is changed until it is; pending: its
  // connectors meanwhile, as it says them.
  const config: { list: Connector[]; error: string | null; pending: Connector[] } = { list: [], error: null, pending: [] };
  const status = new Map<string, Status>(); // id -> { syncing, ran, synced, error, count, who }
  const calls = new Map<string, number[]>(); // id (and "id lang") -> when it was asked, this last hour
  const busy = new Map<string, number>(); // id -> queries running
  const waiting = new Map<string, (() => void)[]>(); // id -> the ones waiting for a turn
  const statusOf = (id: string): Status => status.get(id) || status.set(id, { syncing: false, ran: 0, synced: null, error: null, count: null, who: null }).get(id);

  /* ---------- shared with your other hubs ---------- */
  // A person's connectors go to every one of their hubs (hub-connectors.ts), so each can read GitHub as them, answer
  // their dashboards and close their issues. One hub runs each one's syncs and sign-in renewals (its lease), so they
  // run once, not once a hub: the tasks they bring and the new tokens go to the others as they would from any page.
  // Unset until api/mesh.ts says this page is a hub: till then every connector runs here, as before.
  let hub: HubSide | null = null;
  const started = Date.now();
  const leases = new Map<string, Lease>(Object.entries(tables.hub<Record<string, Lease>>("leases", {})));
  const gone: Record<string, string> = tables.hub<Record<string, string>>("gone", {});
  // When each connector another hub sent first came here: one isn't taken up before a while, to hear who runs it.
  const arrived = new Map<string, number>();
  const keepLeases = () => tables.setHub("leases", Object.fromEntries(leases));
  const keepGone = () => tables.setHub("gone", gone);
  const me = () => hub?.self() || null;
  const told = () => hub?.told();
  const live = (l: Lease | undefined): l is Lease => !!l && Date.parse(l.until) > Date.now();
  // When it last changed, its settings or its keys.
  const stampOf = (c: Pick<Connector, "changed" | "keys_at">) => [c.changed || LONG_AGO, c.keys_at || LONG_AGO].sort().at(-1);
  // When a change made here now is: after `was`, should another page's clock be ahead.
  const nowAfter = (was?: string | null) => {
    const now = new Date().toISOString();
    return was && was >= now ? new Date(Date.parse(was) + 1).toISOString() : now;
  };
  // Whether it goes to your other hubs: this page's person's, with keys this page can read. Not one whose key is named
  // from this machine's environment ("$LINEAR_API_KEY"): that's this machine's.
  const travels = (c: Connector) => !!me() && !config.error && !c.locked && !c.api_key.startsWith("$") && !!KINDS[c.kind] && !!hub.person() && host.ownerOf(c.owner)?.id === hub.person();
  // Whether one hub runs it for all: not one that looks after machines, which each page does for its own (cloud.ts).
  const leased = (c: Connector) => travels(c) && !KINDS[c.kind].machines;
  // The hub acting as your primary, which runs every one that's shared (null: none known, and leases decide).
  const primary = () => hub?.primary?.() || null;
  // Whether this page runs its syncs and renewals: one it doesn't share, or whose lease it holds, while it's primary.
  function runsHere(c: Connector): boolean {
    if (!leased(c)) return true;
    const l = leases.get(c.id);
    const p = primary();
    return live(l) && l.machine === me() && (!p || p === me());
  }
  // The lease of the hub that runs it, when that's another.
  function elsewhere(c: Connector): Lease | null {
    const l = leases.get(c.id);
    return leased(c) && live(l) && l.machine !== me() ? l : null;
  }
  const statusNow = (id: string): LeaseStatus => (({ synced, error, count, who }) => ({ synced, error, count, who }))(statusOf(id));
  // Each tick: one this page can run that nobody holds is taken (after a while to hear who does, with other hubs
  // linked), and its own is renewed each minute.
  function claim(c: Connector) {
    const self = me();
    if (!self || !leased(c) || c.off || !keyOf(c)) return;
    const l = leases.get(c.id);
    const now = Date.now();
    const p = primary();
    // Your primary runs it whoever held it before; any other hub leaves it to the primary.
    if (p && p !== self) return;
    if (p === self && live(l) && l.machine !== self) return hold(c);
    if (live(l) && l.machine !== self) return;
    if (live(l) && Date.parse(l.until) - now > LEASE_MS - LEASE_RENEW_MS) return;
    if (!p && !live(l) && hub.others() > 0 && (now - started < LEASE_WAIT_MS || now - (arrived.get(c.id) || 0) < LEASE_WAIT_MS)) return;
    hold(c, live(l) ? l.since : null);
  }
  // This page runs it from now on (a new one set up here: the others hear so with it).
  function hold(c: Connector, since: string | null = null) {
    const self = me();
    if (!self || !leased(c)) return;
    const now = Date.now();
    leases.set(c.id, { machine: self, since: since || new Date(now).toISOString(), until: new Date(now + LEASE_MS).toISOString(), status: statusNow(c.id) });
    keepLeases();
    told();
  }
  // A change to one this page runs, made on another hub (its settings, a new key): synced now, as it would have been
  // where it was made.
  function soonSync(c: Connector | undefined) {
    if (!c || c.off || c.locked || !keyOf(c) || expired(c) || !runsHere(c)) return;
    const prev = pendingSync.get(c.id);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      pendingSync.delete(c.id);
      const cur = config.list.find((x) => x.id === c.id);
      if (cur && !cur.off && !cur.locked && keyOf(cur) && !expired(cur) && runsHere(cur)) Promise.resolve(running.get(cur.id)).then(() => sync(cur));
    }, SYNC_DEBOUNCE_MS);
    t.unref();
    pendingSync.set(c.id, t);
  }
  // How its last sync went, for the others to show, after one here.
  function synced(c: Connector) {
    const l = leases.get(c.id);
    if (!leased(c) || !live(l) || l.machine !== me()) return;
    l.status = statusNow(c.id);
    keepLeases();
    told();
  }
  const statusFrom = (x: unknown): LeaseStatus | null => {
    const o = x as Record<string, unknown>;
    if (!o || typeof o !== "object") return null;
    const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 500) : null);
    return { synced: isoOr(o.synced), error: str(o.error), count: typeof o.count === "number" ? o.count : null, who: str(o.who) };
  };
  // Another hub's word on who runs one. Taken when this page knows of nobody running it, when it's the same hub's for
  // longer, or when two hubs both took it (they'd lost touch): the one that had it first keeps it, the lower machine
  // id when they took it at once. Never another's word on this page's own. -> whether it's taken.
  function takeLease(id: string, x: unknown): boolean {
    const l = x as Lease;
    const self = me();
    if (!l || typeof l !== "object" || typeof l.machine !== "string" || l.machine === self || !hub.isHub(l.machine) || [l.since, l.until].some((t) => typeof t !== "string" || Number.isNaN(Date.parse(t)))) return false;
    const have = leases.get(id);
    const now = new Date().toISOString();
    const p = primary();
    // Your primary's word on its own lease wins; no other hub's wins over the primary's, or this page's while it's primary.
    if (p === self || (p && have?.machine === p && l.machine !== p && have.until > now)) return false;
    const take = !have || (p && l.machine === p && l.until > now) ? true : have.machine === l.machine ? l.until > have.until : have.until <= now ? l.until > now || l.until > have.until : l.until > now && (l.since < have.since || (l.since === have.since && l.machine < have.machine));
    if (!take) return false;
    const st = statusFrom(l.status);
    leases.set(id, { machine: l.machine, since: l.since, until: l.until, ...(st ? { status: st } : {}) });
    return true;
  }

  // A connector as its row keeps it, its secrets opened. One that can't be opened (no secret key here, or another
  // one) keeps what's sealed as it is (`sealed`) and says why (`locked`: "none", "other" or "broken").
  function fromRow(r: ConnectorRow): Connector {
    const c: Connector = { ...normal({ ...JSON.parse(r.data), id: r.id }), ord: r.ord };
    for (const f of SECRETS) {
      if (!r[f]) continue;
      if (!isSealed(r[f])) {
        c[f] = r[f];
        continue;
      }
      const o = secrets.open(r[f], sealedFor(r.id, f));
      if ("value" in o) c[f] = o.value;
      else {
        c.sealed = { ...c.sealed, [f]: r[f] };
        c.locked ||= o.why;
      }
    }
    return c;
  }
  const load = () => {
    const rows = tables.all().map(fromRow);
    const ids = new Set(rows.map((c) => c.id));
    config.list = [...rows, ...config.pending.filter((c) => !ids.has(c.id))];
    host.changed();
  };

  // Keep one, its secrets sealed: a "$NAME" key stays as it is, and what couldn't be opened stays as it was sealed.
  function put(c: Connector) {
    if (config.error) throw broken();
    const kept = Object.fromEntries(SECRETS.map((f) => [f, c[f] ? (f === "api_key" && c[f].startsWith("$") ? c[f] : secrets.seal(c[f], sealedFor(c.id, f))) : c.sealed?.[f] || null]));
    tables.put({ id: c.id, data: JSON.stringify(dataOf(c)), ...kept });
  }
  const drop = (id: string) => {
    if (config.error) throw broken();
    tables.remove(id);
  };

  // connectors.json, from before the database: moved in, sealed, and removed, once each of its connectors reads
  // back as it was. Ones already here (the same id: it was moved in before, or imported again) stay as they are.
  function moveIn() {
    let raw: string;
    try {
      raw = fs.readFileSync(FILE(), "utf8");
    } catch {
      return;
    }
    let list: Connector[];
    try {
      list = fromFile(JSON.parse(raw));
    } catch (e) {
      config.error = `${FILE()} isn't valid (${e.message}), so agentbook-server didn't move it into its database. Fix it, then restart agentbook-server.`;
      return log(`connectors: ${config.error}`);
    }
    // Without a secret key it stays, and its connectors still work, as it says.
    if (!secrets.ready && list.some((c) => (c.api_key && !c.api_key.startsWith("$")) || c.refresh_token)) {
      Object.assign(config, { pending: list, error: `${FILE()} keeps API keys in plain, and stays until agentbook-server can encrypt them: ${secrets.problem} Set ${KEY_ENV} where agentbook-server runs (\`agentbook-server secret-key\` makes one) and restart it: it moves them into its database, encrypted, and removes the file. Until then, connectors can't be changed.` });
      return log(`connectors: ${config.error}`);
    }
    const had = new Set(tables.ids());
    const fresh = list.filter((c) => !had.has(c.id));
    try {
      storage.transaction(() => {
        for (const c of fresh) put(c);
        for (const c of fresh) {
          const back = fromRow(tables.get(c.id));
          if (back.locked || SECRETS.some((f) => (back[f] || null) !== (c[f] || null))) throw new Error(`${c.id} didn't read back as it was`);
        }
      });
    } catch (e) {
      Object.assign(config, { pending: list, error: `agentbook-server couldn't move ${FILE()} into its database (${e.message}), so it's still there. Restart agentbook-server to try again. Until then, connectors can't be changed.` });
      return log(`connectors: ${config.error}`);
    }
    try {
      fs.rmSync(FILE());
      log(`connectors: moved ${fresh.length} from ${FILE()} into the database, their keys encrypted, and removed the file${fresh.length < list.length ? ` (${list.length - fresh.length} were here already)` : ""}`);
    } catch (e) {
      log(`connectors: moved ${fresh.length} from ${FILE()} into the database, but couldn't remove it: ${e.message}`);
    }
  }

  // What this page tells your other hubs: its connectors that travel, with their keys, those removed lately, and who
  // runs each. Null while it isn't a hub.
  function share(): Shared | null {
    const self = me();
    if (!self || config.error) return null;
    const now = Date.now();
    for (const [id, at] of Object.entries(gone)) if (now - Date.parse(at) > GONE_MS) delete gone[id];
    const list = config.list.filter(travels);
    return {
      connectors: list.map((c) => ({ id: c.id, kind: c.kind, data: { ...dataOf(c), made: c.made || self }, keys: Object.fromEntries(SECRETS.filter((f) => c[f]).map((f) => [f, c[f]])) })),
      gone: { ...gone },
      leases: Object.fromEntries(list.filter((c) => leased(c) && leases.has(c.id)).map((c) => [c.id, leases.get(c.id)])),
    };
  }
  // What another hub sent (`from`: its name): each connector whose settings or keys changed there later than here,
  // kept here with its keys sealed with this page's secret key; each removed there after it last changed here,
  // removed; and who runs each. -> how many changed here, or why none could be.
// Connectors whose settings came in from another page this time (takeShared's).
  const setFrom = new Map<string, boolean>();
  function takeShared(body: unknown, from: string): { took: number } | { error: string; status: number } {
    const self = me();
    if (!self) return { error: "This page's machine isn't one of your hubs: connectors go to hubs only.", status: 409 };
    if (config.error) return { error: broken().message, status: 409 };
    if (!secrets.ready) return { error: secrets.problem, status: 503 };
    const b = (body && typeof body === "object" ? body : {}) as Partial<Record<keyof Shared, unknown>>;
    let took = 0;
    let goneMoved = false;
    for (const [id, at] of Object.entries(b.gone && typeof b.gone === "object" ? b.gone : {})) {
      const when = isoOr(at);
      if (!when || Date.now() - Date.parse(when) > GONE_MS || (gone[id] && gone[id] >= when)) continue;
      gone[id] = when;
      goneMoved = true;
      const c = config.list.find((x) => x.id === id);
      if (!c || !travels(c) || stampOf(c) >= when) continue;
      drop(id);
      status.delete(id);
      leases.delete(id);
      log(`connectors: removed ${c.name} (${id}), as ${from}'s page did`);
      took++;
    }
    if (goneMoved) keepGone();
    const changed: string[] = [];
    for (const x of Array.isArray(b.connectors) ? b.connectors : []) {
      const id = takeOne(x, from);
      if (id) changed.push(id);
    }
    took += changed.length;
    if (took) load();
    // A connector's settings, taken from another page, are what its moved watchers follow (as on save): made to match
    // on the page that runs it, which changes nothing where the watchers came over already matching.
    for (const id of changed) {
      const c = config.list.find((x) => x.id === id);
      if (c && setFrom.get(id) && runsHere(c)) shortcuts(c);
      setFrom.delete(id);
    }
    // Who runs each: what this page holds and the other says it does too (they'd lost touch) is told again, for the
    // one that lost to stop.
    let leaseMoved = false;
    let contested = false;
    for (const [id, l] of Object.entries(b.leases && typeof b.leases === "object" ? b.leases : {})) {
      const c = config.list.find((x) => x.id === id);
      if (!c || !leased(c)) continue;
      const had = leases.get(id);
      if (takeLease(id, l)) {
        leaseMoved = true;
        if (live(had) && had.machine === self) log(`connectors: ${c.name} (${id}) runs on ${hub.nameOf(leases.get(id).machine) || from} now, which took it first`);
      } else if (live(had) && had.machine === self && (l as Lease)?.machine !== self) contested = true;
    }
    if (leaseMoved) keepLeases();
    for (const id of changed) soonSync(config.list.find((c) => c.id === id));
    if (took || contested) told();
    return { took };
  }
  // One connector another hub sent: taken when it's this page's person's, and newer than this page's of that id in its
  // settings or its keys (each kept from the copy that changed it later). One of that id that's another connector here
  // stays as it is. -> its id, when it changed here.
  function takeOne(x: unknown, from: string): string | null {
    const s = x as SharedConnector;
    if (!s || typeof s !== "object" || typeof s.id !== "string" || !/^[\w.-]{1,100}$/.test(s.id) || !KINDS[s.kind] || !s.data || typeof s.data !== "object" || s.data.kind !== s.kind) return null;
    const keys = (s.keys && typeof s.keys === "object" ? s.keys : {}) as Partial<Record<Secret, unknown>>;
    if (SECRETS.some((f) => keys[f] != null && typeof keys[f] !== "string") || typeof keys.api_key !== "string" || !keys.api_key || keys.api_key.startsWith("$")) return null;
    const got = normal({ ...s.data, id: s.id, kind: s.kind, api_key: keys.api_key, refresh_token: keys.refresh_token, app_key: keys.app_key });
    const person = hub.person();
    if (!person || host.ownerOf(got.owner)?.id !== person || (gone[got.id] && gone[got.id] >= stampOf(got))) return null;
    const here = config.list.find((c) => c.id === got.id);
    // Another connector of that id here: another kind, someone else's, this machine's environment's, or one set up on
    // another machine than the one that one was (two hubs that each set one up before they shared them).
    if (here && (here.kind !== got.kind || host.ownerOf(here.owner)?.id !== person || here.api_key.startsWith("$") || (got.made && (here.made || me()) !== got.made))) {
      log(`connectors: ${from}'s page sent ${got.name} (${got.id}), and this page's of that id is another connector: kept this one, which goes to the others as it is (remove one of the two to share the other)`);
      return null;
    }
    const settings = !here || (got.changed || LONG_AGO) > (here.changed || LONG_AGO);
    if (settings) setFrom.set(got.id, true);
    const keysToo = !here || !!here.locked || (got.keys_at || LONG_AGO) > (here.keys_at || LONG_AGO);
    if (!settings && !keysToo) return null;
    const signIn = (c: Connector) => ({ api_key: c.api_key, refresh_token: c.refresh_token, app_key: c.app_key, via: c.via, expires_at: c.expires_at, keys_at: c.keys_at });
    const next: Connector = { ...(settings ? got : here), ...signIn(keysToo ? got : here), id: got.id };
    delete next.sealed;
    delete next.locked;
    put(next);
    if (keysToo) Object.assign(statusOf(got.id), { renew_error: null, error: null });
    if (!here) arrived.set(got.id, Date.now());
    log(`connectors: took ${here ? (settings && keysToo ? "the settings and keys" : settings ? "the settings" : "the keys") + " of " : ""}${got.name} (${got.id}) from ${from}'s page`);
    return got.id;
  }
  // This page's machine became a spoke: the connectors other hubs sent it go, as their threads do (api/mesh.ts,
  // dropOthers). -> how many.
  function dropShared(own: string | null): number {
    if (config.error) return 0;
    const theirs = config.list.filter((c) => c.made && c.made !== own);
    for (const c of theirs) {
      drop(c.id);
      status.delete(c.id);
      leases.delete(c.id);
    }
    if (theirs.length) {
      keepLeases();
      load();
    }
    return theirs.length;
  }

  const ownerOf = (c: Connector) => host.ownerOf(c.owner);
  const mine = (uid: string | null | undefined) => config.list.filter((c) => uid && ownerOf(c)?.id === uid);

  /* ---------- watchers (design/tasks-from-watchers.md) ---------- */

  const watching = createWatching({ state, commit, log, workspaceOf: host.workspaceOf, issueTaskId, mine: (uid) => mine(uid) });
  const thenOf = (rid: string): RoutineTasksThen | null => {
    const r = state.routines?.[rid];
    return (r && versionOf(state, rid, r.live_v)?.tasks) || null;
  };
  // A connector's Tasks settings, as watchers (its "moved" ones): a switch, a workspace's sync and the connector's
  // agent, workspace and "close it there" each make, change or turn off one of its owner's watchers. What a
  // connector had becomes watchers once (moveWatchers, below); after that, these are shortcuts: they run when
  // someone changes those settings, never on their own, so a watcher you changed or removed stays as you left it.
  const MOVED = "watchers_moved";
  const movedId = (c: Connector, what: string) => `watch-${c.id}-${what}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);
  interface Want {
    id: string;
    name: string;
    said: string;
    watch: RoutineWatch;
    tasks: RoutineTasksThen;
    off: string;
  }
  function wanted(c: Connector, uid: string): { want: Want[]; maybe: { id: string; off: string; repo?: string }[] } {
    const want: Want[] = [];
    const maybe: { id: string; off: string }[] = [];
    const then = { agent: c.agent, close: c.close };
    if (c.kind === "linear") {
      const states = c.states.length ? c.states : KINDS.linear.DEFAULT_STATES;
      const p = PRESETS.find((x) => x.id === "linear-mine");
      want.push({ id: movedId(c, "assigned"), name: p.name, said: p.said, watch: { source: "linear", connector: c.id, query: linearQuery({ assignee: "me", states, teams: c.teams }) }, tasks: { workspace: c.workspace, ...then }, off: "Linear sync turned off" });
      return { want, maybe };
    }
    if (c.kind !== "github") return { want, maybe };
    const where = c.teams.map((t) => (t.includes("/") ? `repo:${t}` : `org:${t}`)).join(" ");
    const reviews = PRESETS.find((x) => x.id === "gh-reviews");
    const issues = PRESETS.find((x) => x.id === "gh-assigned");
    const ws = Object.values(state.workspaces || {}).filter((w) => w.owner === uid && githubRepo(w.repo));
    const first = mine(uid).find((x) => x.kind === "github" && !x.off) || c;
    const repoWs = first.id === c.id ? ws : [];
    const offRepos = repoWs.filter((w) => w.sync_issues === "off").map((w) => githubRepo(w.repo).slug);
    const repoThen = { workspace: "repo", fallback: c.workspace, ...then };
    if (c.states.includes("reviews")) want.push({ id: movedId(c, "reviews"), name: reviews.name, said: reviews.said, watch: { source: "github", connector: c.id, query: `${reviews.watch.query} ${where}`.trim() }, tasks: repoThen, off: "PR review sync turned off" });
    else maybe.push({ id: movedId(c, "reviews"), off: "PR review sync turned off" });
    if (c.states.includes("issues")) {
      let q = `${issues.watch.query} ${where}`.trim();
      for (const slug of offRepos) if (q.length + slug.length + 7 <= 240) q += ` -repo:${slug}`;
      want.push({ id: movedId(c, "issues"), name: issues.name, said: issues.said, watch: { source: "github", connector: c.id, query: q }, tasks: repoThen, off: "Issue sync turned off" });
    } else maybe.push({ id: movedId(c, "issues"), off: "Issue sync turned off" });
    for (const w of ws) {
      const slug = githubRepo(w.repo).slug;
      const id = movedId(c, `repo-${slug}`);
      if (repoWs.includes(w) && (w.sync_issues === "all" || w.sync_issues === "assigned")) {
        const p = repoPreset(slug, w.sync_issues);
        want.push({ id, name: p.name, said: p.said, watch: { ...p.watch, connector: c.id }, tasks: { workspace: w.id, ...then }, off: `Issue sync turned off for ${slug}` });
      } else maybe.push({ id, off: `Issue sync turned off for ${slug}` });
    }
    return { want, maybe };
  }
  // A connector's moved watchers made to match its settings: written (and OK'd, as its owner's own), turned back on,
  // or turned off, each letting go of its tasks with the switch's words.
  function shortcuts(c: Connector) {
    const owner = ownerOf(c);
    if (!owner || !KINDS[c.kind]?.query) return;
    const by = { user: (owner as { username?: string }).username || c.owner || null };
    const { want, maybe } = wanted(c, owner.id);
    for (const w of want) {
      const r = state.routines[w.id];
      const v = r && versionOf(state, w.id, r.live_v);
      // A repo newly left out of "Issues assigned to me": its issues leave with the workspace's words.
      if (v?.watch) for (const slug of [...w.watch.query.matchAll(/-repo:(\S+)/g)].map((m) => m[1])) if (!v.watch.query.includes(`-repo:${slug}`)) watching.letGo(w.id, `Issue sync turned off for ${slug}`, slug);
      if (!r || JSON.stringify(v?.watch || null) !== JSON.stringify(w.watch) || JSON.stringify(v?.tasks || null) !== JSON.stringify(w.tasks)) {
        commit({ t: "routine.write", rid: w.id, kind: "tasks", owner: owner.id, page: null, by, name: w.name, said: w.said, schedule: { kind: "watch" }, keeps: [], watch: w.watch, tasks: w.tasks });
        const x = state.routines[w.id];
        if (x && x.code_v > (x.live_v || 0)) commit({ t: "routine.ok", rid: w.id, v: x.code_v, use: true, by });
      }
      if (state.routines[w.id]?.archived) commit({ t: "routine.restore", rid: w.id });
      if (state.routines[w.id] && !state.routines[w.id].on) commit({ t: "routine.on", rid: w.id, on: true });
    }
    // A workspace that's gone: its repo's watcher goes off too.
    const prefix = movedId(c, "repo-");
    for (const r of Object.values(state.routines)) {
      if (r.id.startsWith(prefix) && r.owner === owner.id && !want.some((w) => w.id === r.id) && !maybe.some((m) => m.id === r.id)) {
        const slug = /repo:(\S+)/.exec(versionOf(state, r.id, r.live_v)?.watch?.query || "")?.[1] || "its repo";
        maybe.push({ id: r.id, off: `Issue sync turned off for ${slug}` });
      }
    }
    for (const m of maybe) {
      const r = state.routines[m.id];
      if (!r || !r.on || r.archived) continue;
      watching.letGo(m.id, m.off);
      commit({ t: "routine.on", rid: m.id, on: false });
    }
  }
  // Once, for each connector: its Tasks settings become watchers. Its old settings stay for a release, unread but
  // by the shortcuts, so the version before this one finds them.
  function moveWatchers() {
    const moved = new Set(tables.hub<string[]>(MOVED, []));
    let n = 0;
    for (const c of config.list) {
      if (moved.has(c.id) || !KINDS[c.kind]?.query || c.locked) continue;
      try {
        shortcuts(c);
        moved.add(c.id);
        n++;
      } catch (e) {
        log(`connector ${c.id}: its Tasks settings didn't become watchers: ${e.message}`);
      }
    }
    if (n) tables.setHub(MOVED, [...moved]);
  }
  const markMoved = (id: string) => {
    const moved = new Set(tables.hub<string[]>(MOVED, []));
    if (!moved.has(id)) tables.setHub(MOVED, [...moved, id]);
  };

  /* ---------- syncing ---------- */

  const src = (c: Connector, i: SourceItem) => ({ connector: c.id, kind: c.kind, id: i.id, key: i.key, url: i.url, title: i.title, state: i.state, state_type: i.state_type, state_id: i.state_id, team: i.team, updated: i.updated });
  const FIELDS = ["connector", "key", "url", "title", "state", "state_type", "state_id", "team"] as const;

  // One sync at a time per connector: asking for one while it runs gets that one.
  const running = new Map<string, Promise<Status>>(); // id -> its sync
  const pendingSync = new Map<string, ReturnType<typeof setTimeout>>();
  function sync(c: Connector, opts?: { fresh?: boolean }) {
    if (!running.has(c.id)) running.set(c.id, syncing(c, opts).finally(() => running.delete(c.id)));
    return running.get(c.id);
  }
  async function syncing(c: Connector, { fresh = false } = {}): Promise<Status> {
    const st = statusOf(c.id);
    Object.assign(st, { syncing: true, ran: Date.now() });
    host.changed();
    try {
      const kind = KINDS[c.kind];
      if (!kind) throw new Error(`agentbook has no connector for "${c.kind}".`);
      if (c.locked) throw new Error(lockedWhy(c));
      const owner = ownerOf(c);
      if (!owner) throw new Error(c.owner ? `No account here is called ${c.owner}.` : "This agentbook has no account yet.");
      const key = keyOf(c);
      if (!key) throw new Error(c.api_key.startsWith("$") ? `${c.api_key.slice(1)} isn't set where agentbook runs.` : "It has no API key.");
      const conf: ConnectorConf = { ...c, key };
      // A kind that manages machines (boat) has nothing to pull: a sync is its key checked again, when its person asks
      // (`fresh`) or nothing's known of it yet (after a restart). `lacks`: what the key can't be seen to do.
      if (!st.who || (fresh && kind.machines)) st.who = await kind.check(key, conf);
      if (kind.lacks && (fresh || !st.lacks)) st.lacks = await kind.lacks(key, conf);
      // One that manages machines looks after them on its schedule (cloud.ts's tend, which paces itself).
      if (kind.machines && host.tend) await Promise.resolve(host.tend(c, owner.id)).catch((e) => log(`connector ${c.id}: ${e.message}`));
      // Its owner's watchers on it, asked all at once (watching.ts): null when none puts anything on Tasks (a GitHub
      // connector only there to read GitHub as you, or one that only answers dashboards).
      const count = kind.query ? await watching.check(c, conf, kind, owner.id) : null;
      Object.assign(st, { synced: new Date().toISOString(), error: null, count });
    } catch (e) {
      st.error = e.message;
      log(`connector ${c.id}: ${e.message}`);
    } finally {
      st.syncing = false;
      host.changed();
      synced(c);
    }
    return st;
  }

  // Ticking or unticking a task closes or reopens its issue, for a connector that does that: unticking opens
  // one closed from here, or done there. One at a time per task, each doing what the task is now, so ticking and
  // quickly unticking ends with the issue as it was.
  const queue = new Map<string, Promise<void>>();
  function ticked(tid: string) {
    const run = async () => {
      const t = state.tasks[tid];
      // Its owner's own connector: one of someone else's that got the same id never touches it.
      const c = t?.source && mine(t.owner).find((x) => x.id === t.source.connector);
      const kind = c && KINDS[c.kind];
      // Not every task closes something: a GitHub review is done there, not here. One closes when a watcher that holds
      // it says ticking closes it there (one from before watchers: when its connector did).
      const closes = t.source.watchers ? t.source.watchers.some((rid) => thenOf(rid)?.close) : c?.close;
      if (!kind || !closes || c.off || !keyOf(c) || (kind.closes && !kind.closes(t.source))) return;
      const conf = { ...c, key: keyOf(c) };
      const closedThere = ["completed", "canceled"].includes(t.source.state_type);
      try {
        if (t.done && !t.source.closed && !closedThere) {
          const r = await kind.close(conf, t.source.id);
          commit({ t: "task.sync", tid, source: { ...(r.item ? src(c, r.item) : {}), closed: new Date().toISOString(), was: r.was, error: null } });
        } else if (!t.done && (t.source.closed || t.source.state_type === "completed")) {
          const item = await kind.reopen(conf, t.source.id, t.source.was);
          commit({ t: "task.sync", tid, source: { ...src(c, item), closed: null, was: null, gone: null, error: null } });
        }
      } catch (e) {
        commit({ t: "task.sync", tid, source: { error: `Couldn't ${t.done ? "close" : "reopen"} it in ${c.name}: ${e.message}` } });
      }
    };
    const next = (queue.get(tid) || Promise.resolve()).then(run).catch((e) => log(`connector: task ${tid}: ${e.message}`));
    queue.set(tid, next);
    next.finally(() => queue.get(tid) === next && queue.delete(tid));
    return next;
  }

  // A sign-in is renewed before it runs out: new tokens for old, with the app's client ID. One that won't be renewed
  // (GitHub or Linear signed agentbook out, or the app changed) says so, and its person signs in again.
  const renewing = new Set<string>();
  async function renew(c: Connector) {
    const app = c.kind === "github" ? appConfig() : null;
    renewing.add(c.id);
    try {
      if (c.kind === "github" && !app) throw new Error("agentbook has no GitHub App any more. Sign in again once its admin sets one up, or use a token.");
      // The new tokens take the place of the old ones there: not asked for when they couldn't be kept here.
      if (config.error) throw broken();
      const t = c.kind === "github" ? await refreshApp(app, c.refresh_token) : await refreshLinear(c.refresh_token);
      const now = config.list.find((x) => x.id === c.id);
      if (!now) return;
      put({ ...now, api_key: t.access_token, refresh_token: t.refresh_token || now.refresh_token, expires_at: t.expires_at, keys_at: nowAfter(now.keys_at) });
      load();
      statusOf(c.id).renew_error = null;
      told();
    } catch (e) {
      // Kept apart from a sync's error: a sync that works with the old key until it runs out doesn't clear it.
      statusOf(c.id).renew_error = /signed agentbook out|Sign in/.test(e.message) ? e.message : `Couldn't renew its sign-in with ${kindName(c)}: ${e.message}`;
      log(`connector ${c.id}: ${e.message}`);
    } finally {
      renewing.delete(c.id);
      host.changed();
    }
  }

  // Each connector syncs when it's due: not one whose key can't be read here, until it can. One shared with your other
  // hubs only on the one that holds its lease, which takes it first, or renews it.
  moveIn();
  load();
  if (state.routines) moveWatchers();
  const timer = setInterval(() => {
    for (const c of config.list) {
      claim(c);
      if (!runsHere(c)) continue;
      if (c.via === "app" && c.refresh_token && c.expires_at && Date.parse(c.expires_at) - Date.now() < RENEW_MS && !renewing.has(c.id) && Date.now() - (statusOf(c.id).renewed || 0) > RENEW_RETRY_MS) {
        statusOf(c.id).renewed = Date.now();
        renew(c);
      }
      if (!c.off && !c.locked && !running.has(c.id) && !renewing.has(c.id) && !expired(c) && Date.now() - statusOf(c.id).ran >= c.every * 1000) sync(c);
    }
  }, TICK_MS);
  timer.unref();

  /* ---------- for the API ---------- */

  const kindName = (c: Connector) => KINDS[c.kind]?.name || c.kind;
  // Why a connector's key can't be read here, and what brings it back.
  const lockedWhy = (c: Connector) =>
    !c.locked
      ? null
      : c.locked === "none"
        ? `Its key is kept encrypted, and agentbook-server has no secret key to read it with (${KEY_ENV} isn't set, or isn't a key): its admin starts it with the one it was saved with.`
        : `${c.locked === "other" ? "Its key was saved with another secret key than the one agentbook-server has now" : "Its key can't be read here"}: ${c.via === "app" ? `sign in with ${kindName(c)} again` : "paste it again"}, or ask its admin to start agentbook-server with the ${KEY_ENV} it was saved with.`;
  const errorOf = (c: Connector, st = statusOf(c.id)) => lockedWhy(c) || st.error || st.renew_error || (expired(c) ? `Its sign-in with ${kindName(c)} ran out. Sign in again.` : null);

  // A connector for the page: everything but its key, and how it's doing.
  const HIDDEN: { api_key: undefined; refresh_token: undefined; app_key: undefined; sealed: undefined; ord: undefined } = { api_key: undefined, refresh_token: undefined, app_key: undefined, sealed: undefined, ord: undefined };
  // How it's doing: as this page's syncs say, or, for one another hub runs, as that hub said of its last.
  const shown = (c: Connector): Status => {
    const there = elsewhere(c);
    return there?.status ? { ...statusOf(c.id), ...there.status, syncing: false } : statusOf(c.id);
  };
  // The hub that runs it, by its name, when that's another (null: this page).
  const runsOn = (c: Connector) => {
    const there = elsewhere(c);
    return there ? hub.nameOf(there.machine) || there.machine : null;
  };
  const view = (c: Connector) => {
    const st = shown(c);
    const k = KINDS[c.kind];
    return { ...c, ...HIDDEN, locked: !!c.locked, key_set: !!keyOf(c) && !expired(c), key_env: c.api_key.startsWith("$") ? c.api_key : null, ...(k?.SECRETS ? { app_key_set: !!c.app_key } : {}), known: !!k, tasks: !!k?.query, watchers: k?.query ? Object.values(state.routines || {}).filter((r) => r.schedule?.kind === "watch" && !r.archived && r.owner === ownerOf(c)?.id && watching.connectorOf(ownerOf(c).id, versionOf(state, r.id, r.live_v || r.code_v)?.watch || { source: "", query: "" })?.id === c.id).map((r) => ({ id: r.id, name: r.name, on: r.on })) : undefined, data: !!k?.data, apis: !!k?.APIS, syncing: st.syncing, synced: st.synced, error: errorOf(c, st), count: st.count, who: st.who, runs_on: runsOn(c), ...(k?.lacks ? { lacks: st.lacks || [] } : {}), ...(k?.data ? { calls: callsIn(c.id) } : {}) };
  };

  // connectors.json isn't moved in yet: nothing is changed until it is (config.error says why, to the admin).
  const broken = () => Object.assign(new Error("Connectors can't be changed until agentbook-server's admin finishes moving them into its database."), { status: 409 });
  // No secret key: an API key can't be kept (one from the environment, "$NAME", can).
  const noKey = (owner: boolean) => Object.assign(new Error(owner ? `${secrets.problem} Set ${KEY_ENV} where it runs (\`agentbook-server secret-key\` makes one) and restart it.` : "agentbook-server can't keep API keys until its admin gives it a secret key."), { status: 503 });
  // Why a new key or sign-in can't be kept now, or null.
  const cantKeep = (owner = false) => (config.error ? (owner ? config.error : broken().message) : secrets.ready ? null : noKey(owner).message);

  // Everything below is one person's (`uid`, an account's id): their own connectors, never anyone else's.
  return {
    kinds: () => Object.values(KINDS).map((k) => ({ kind: k.kind, name: k.name, states: k.STATES, default_states: k.DEFAULT_STATES, optional: !!k.OPTIONAL, signin: !!k.SIGNIN, key: k.KEY || "API key", tasks: !!k.query, data: !!k.data, machines: !!k.machines, secrets: k.SECRETS || null, fields: k.FIELDS || null, scopes: k.SCOPES || null, about: k.ABOUT || null, apis: k.APIS ? Object.entries(k.APIS).map(([id, a]) => ({ id, name: a.name, about: a.about, gives: a.gives, long: !!a.long, ask_first: !!a.ask_first, try: !!a.try, files: Object.keys(a.files || {}), model: a.model, price: a.price })) : null })),
    // `owner`: the machine's, who sees what's wrong with the file, and where it is.
    list: (uid: string, { owner }: { owner?: boolean } = {}) => ({ connectors: mine(uid).map(view), error: cantKeep(owner) }),
    cantKeep,
    // The ones filling this person's Tasks, briefly, for the page's state.
    summary: (uid: string) => mine(uid).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, close: c.close, states: c.states, teams: c.teams, ...(({ syncing, synced, count }) => ({ syncing, synced, count }))(shown(c)), error: lockedWhy(c) || shown(c).error, runs_on: runsOn(c) })),
    // Add one of your own (it's `by`'s, a username), or change one of yours (`id`). A new API key is tried before
    // it's kept. A key named from agentbook's environment ("$LINEAR_API_KEY") is the machine owner's to use (`env`):
    // anyone else would be using whoever's key that is.
    async save(input: ConnectorSave, { uid, by, env = false }: { uid?: string; by?: string | null; env?: boolean } = {}) {
      if (config.error) throw broken();
      if (!env && String(input.api_key || "").trim().startsWith("$")) throw Object.assign(new Error("A key from agentbook's environment is for its machine's owner only. Paste a key of your own."), { status: 403 });
      const was = input.id ? mine(uid).find((c) => c.id === input.id) : null;
      if (input.id && !was) throw Object.assign(new Error("No such connector."), { status: 404 });
      const kind = KINDS[was?.kind || input.kind];
      if (!kind) throw Object.assign(new Error("agentbook has no connector of that kind."), { status: 400 });
      // Ids are unique across everyone's: a task names its connector by it.
      let id = was?.id || kind.kind;
      for (let n = 2; !was && config.list.some((c) => c.id === id); n++) id = `${kind.kind}-${n}`;
      // A key pasted in place of a sign-in is a key like any other: nothing to renew.
      const pasted: Partial<Pick<Connector, "api_key" | "via" | "refresh_token" | "expires_at">> = input.api_key?.trim() ? { api_key: input.api_key, via: null, refresh_token: null, expires_at: null } : { api_key: was?.api_key || "" };
      // A kind's second key: a new one pasted, or the one it has.
      const second = kind.SECRETS ? { app_key: input.app_key?.trim() ? input.app_key.trim() : was?.app_key || "" } : { app_key: "" };
      const next = normal({ ...(was || { owner: by || null }), ...input, id, kind: kind.kind, ...pasted, ...second, settings: { ...(was?.settings || {}), ...(input.settings || {}) } });
      // One whose key can't be read here keeps it as it was sealed, until another is pasted.
      if (!input.api_key?.trim() && was?.sealed) next.sealed = was.sealed;
      // Changed here now: its settings, and its keys when they're new (for your other hubs, which keep the later).
      next.changed = nowAfter(was?.changed);
      next.keys_at = !was || next.api_key !== was.api_key || next.app_key !== was.app_key || next.via !== was.via ? nowAfter(was?.keys_at) : was.keys_at;
      next.made = was?.made || null;
      if (!next.api_key && !next.sealed?.api_key) throw Object.assign(new Error(`Paste a ${kind.name} ${kind.KEY || "API key"}.`), { status: 400 });
      for (const f of SECRETS) {
        const label = kind.SECRETS?.[f];
        if (label && !next[f] && !next.sealed?.[f]) throw Object.assign(new Error(`Paste a ${kind.name} ${label}.`), { status: 400 });
      }
      let who: string | null = null;
      let lacking: string[] | null = null;
      const settingsMoved = JSON.stringify(next.settings) !== JSON.stringify(was?.settings || null);
      if (next.api_key !== was?.api_key || next.app_key !== (was?.app_key || "") || ((kind.data || kind.machines) && settingsMoved)) {
        // Before trying it: a key this server can't keep isn't asked about.
        if ((!next.api_key.startsWith("$") || next.app_key) && !secrets.ready) throw noKey(env);
        const key = keyOf(next);
        if (!key) throw Object.assign(new Error(`${next.api_key.slice(1)} isn't set where agentbook runs.`), { status: 400 });
        try {
          who = await kind.check(key, { ...next, key });
          if (kind.lacks) lacking = await kind.lacks(key, { ...next, key });
        } catch (e) {
          throw Object.assign(new Error(e.message), { status: 400 });
        }
      }
      put(next);
      load();
      told();
      const st = statusOf(id);
      if (who) st.who = who;
      if (lacking) st.lacks = lacking;
      if (was && (next.api_key !== was.api_key || next.app_key !== was.app_key || next.kind !== was.kind)) st.error = null;
      // Sync it now, with what changed (after one that's running, which started before): here, when this page runs it
      // (a new one, it does), else on the hub that does, as it hears of the change.
      const saved = config.list.find((c) => c.id === id);
      if (!was) hold(saved);
      // Its Tasks settings, sent: the watchers they stand for, made or changed (a new one's, once).
      if (KINDS[saved.kind]?.query && (!was || ["states", "teams", "agent", "workspace", "close"].some((k) => input[k] !== undefined))) {
        shortcuts(saved);
        markMoved(saved.id);
      }
      if (!saved.off && runsHere(saved)) Promise.resolve(running.get(id)).then(() => sync(saved));
      return view(saved);
    },
    remove(id: string, uid: string) {
      if (config.error) throw broken();
      const c = mine(uid).find((x) => x.id === id);
      if (!c) return false;
      const t = pendingSync.get(id);
      if (t) clearTimeout(t);
      pendingSync.delete(id);
      drop(id);
      load();
      status.delete(id);
      // Removed on your other hubs too: one that changes it later there brings it back.
      gone[id] = nowAfter(stampOf(c));
      keepGone();
      if (leases.delete(id)) keepLeases();
      told();
      return true;
    },
    async syncNow(id: string, uid: string) {
      const c = mine(uid).find((x) => x.id === id);
      if (!c) return null;
      // One that's running may have started before what you want it to see: this one starts after it.
      await running.get(id);
      await sync(c, { fresh: true });
      return view(c);
    },
    syncKind(uid: string, kind: string) {
      for (const c of mine(uid)) {
        if (c.kind !== kind || c.off || c.locked || !keyOf(c) || expired(c) || !runsHere(c)) continue;
        const prev = pendingSync.get(c.id);
        if (prev) clearTimeout(prev);
        const t = setTimeout(() => {
          pendingSync.delete(c.id);
          const cur = config.list.find((x) => x.id === c.id);
          if (cur && !cur.off && !cur.locked && keyOf(cur) && !expired(cur)) Promise.resolve(running.get(cur.id)).then(() => sync(cur));
        }, SYNC_DEBOUNCE_MS);
        t.unref();
        pendingSync.set(c.id, t);
      }
    },
    ticked,
    // Watchers (watching.ts): Test, each one's last check, the hooks api/routines.ts gives it, and the tasks each holds.
    watching,
    // A workspace's issue sync changed (or it's gone): the watchers it stands for, made or changed, then checked.
    repoSynced(uid: string) {
      for (const c of mine(uid)) if (c.kind === "github" && !c.locked) shortcuts(c);
      this.syncKind(uid, "github");
    },
    // A watcher of theirs changed, or was turned on or off: its connector checks it soon.
    watcherChanged(uid: string, source: string) {
      this.syncKind(uid, source);
    },
    // The ones of theirs a watcher can watch with, and who each signs in as: for the watcher form.
    watchable: (uid: string) => mine(uid).filter((c) => KINDS[c.kind]?.query).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, who: shown(c).who || null, usable: !c.off && !c.locked && !!keyOf(c) && !expired(c) })),
    // A connector of theirs, ready for a watcher's Test: its kind and its key, or null.
    confFor(uid: string, w: RoutineWatch): { conf: ConnectorConf; kind: ConnectorKind } | null {
      const c = watching.connectorOf(uid, w);
      if (!c || c.off || c.locked || !keyOf(c) || expired(c)) return null;
      return { conf: { ...c, key: keyOf(c) }, kind: KINDS[c.kind] };
    },
    // The key a person's own connector of a kind signs in with (their GitHub token), or null: one they have on,
    // with a key. Never anyone else's.
    // `via`: "app", only a sign-in with GitHub.
    keyFor(uid: string | null | undefined, kind: string, via: "app" | null = null) {
      const c = mine(uid).find((x) => x.kind === kind && !x.off && keyOf(x) && !expired(x) && (!via || x.via === via));
      return c ? keyOf(c) : null;
    },
    // The key of one connector of theirs, by its id and kind (or one of `kind`, a list), or null: off, gone or without
    // a key (a machine's boat or exe.dev connector, cloud.ts).
    keyById(uid: string | null | undefined, id: string, kind: string | string[]) {
      const c = mine(uid).find((x) => x.id === id && [kind].flat().includes(x.kind) && !x.off && !x.locked);
      return (c && keyOf(c)) || null;
    },
    // The same, with its kind and settings: { id, kind, key, settings } or null.
    byId(uid: string | null | undefined, id: string, kind: string | string[]) {
      const c = mine(uid).find((x) => x.id === id && [kind].flat().includes(x.kind) && !x.off && !x.locked);
      return c && keyOf(c) ? { id: c.id, kind: c.kind, key: keyOf(c), settings: c.settings } : null;
    },
    // Their connectors of a kind (or one of `kind`, a list), briefly: [{ id, kind, name, off }].
    ofKind: (uid: string, kind: string | string[]) => mine(uid).filter((c) => [kind].flat().includes(c.kind)).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, settings: c.settings })),
    // A person signed in with agentbook's GitHub App, or its Linear app (`kind`): their connector of that kind takes
    // the new tokens (the one they're signing in again, `settings.id`, or a new one with `settings`), and says who it
    // signs in as. Without an id, GitHub's goes to their GitHub connector (one is how agentbook reads GitHub as them);
    // Linear's to the one of theirs that signs in as the same person in the same workspace (a pasted key's, which the
    // sign-in replaces, keeping its settings), else a new one.
    async signedIn(uid: string, by: string | null, settings: { id?: string } & ConnectorSave, tokens: AppTokens, kindId: "github" | "linear" = "github") {
      if (config.error) throw broken();
      if (!secrets.ready) throw noKey(false);
      const kind = KINDS[kindId];
      const who = await kind.check(tokens.access_token);
      const same = (c: Connector) => c.kind === kindId && (kindId === "github" || statusOf(c.id).who === who);
      const was = (settings.id && mine(uid).find((c) => c.id === settings.id && c.kind === kindId)) || mine(uid).find(same) || null;
      let id = was?.id || kindId;
      for (let n = 2; !was && config.list.some((c) => c.id === id); n++) id = `${kindId}-${n}`;
      const base = was || { owner: by || null, states: kind.DEFAULT_STATES };
      const next = normal({ ...base, ...(was ? {} : settings), id, kind: kindId, api_key: tokens.access_token, via: "app", refresh_token: tokens.refresh_token, expires_at: tokens.expires_at });
      Object.assign(next, { changed: was ? was.changed : nowAfter(), keys_at: nowAfter(was?.keys_at), made: was?.made || null });
      put(next);
      load();
      told();
      Object.assign(statusOf(id), { who, error: null, renew_error: null, renewed: 0 });
      const saved = config.list.find((c) => c.id === id);
      if (!was) hold(saved);
      // A new one's Tasks settings, picked as it signed in: the watchers they stand for, made once.
      if (!was && KINDS[saved.kind]?.query) {
        shortcuts(saved);
        markMoved(saved.id);
      }
      if (!saved.off && runsHere(saved)) Promise.resolve(running.get(id)).then(() => sync(saved));
      return view(saved);
    },
    // A dashboard's sources (dashboards-plan.md): this person's connectors with a Data side.
    sources: (uid: string) => mine(uid).filter((c) => KINDS[c.kind]?.data).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, error: errorOf(c), langs: KINDS[c.kind].data.langs, calls: callsIn(c.id), budget: KINDS[c.kind].data.budget || null, site: c.settings?.site || null })),
    // Ask one of them (`ref`: its id, or its kind for the first of that kind): a query (`q`: { lang, text, from, to,
    // interval, vars }), what it has (`discover`, `what`), or the same query opened in it (`link`).
    async query(uid: string, ref: string, q: DataQuery) {
      const { c, kind, conf } = dataConn(uid, ref);
      return limited(c.id, kind, q.lang, () => kind.data.query(conf, q));
    },
    async discover(uid: string, ref: string, what: Record<string, unknown> | null) {
      const { c, kind, conf } = dataConn(uid, ref);
      return limited(c.id, kind, "discover", () => kind.data.discover(conf, what || {}));
    },
    link(uid: string, ref: string, q: DataQuery) {
      try {
        const { kind, conf } = dataConn(uid, ref);
        return kind.data.link ? kind.data.link(conf, q) : null;
      } catch {
        return null;
      }
    },
    // Which of this person's connectors a ref names, without asking it: { id, kind, name } or null.
    which(uid: string, ref: string) {
      const c = findData(uid, ref);
      return c ? { id: c.id, kind: c.kind, name: c.name } : null;
    },
    // A person's API connectors (design/api-connectors.md): each with its kind, on or off, and why it can't be used.
    apiConnectors: (uid: string) => mine(uid).filter((c) => KINDS[c.kind]?.APIS).map((c) => ({ id: c.id, kind: c.kind, name: c.name, off: c.off, settings: c.settings, error: errorOf(c), usable: !c.off && !c.locked && !!keyOf(c) })),
    // One of them ready to call (`ref`: its id, or its kind for the first of that kind): its keys opened. Throws with
    // why it can't be.
    apiConn(uid: string, ref: string) {
      const list = mine(uid).filter((c) => KINDS[c.kind]?.APIS);
      const c = list.find((x) => x.id === ref) || list.find((x) => x.kind === ref);
      if (!c) throw Object.assign(new Error(`No connector "${ref}" with APIs. ab_api list says which there are; one is set up on the Connectors page.`), { status: 404 });
      if (c.off) throw Object.assign(new Error(`${c.name} is turned off on the Connectors page.`), { status: 409 });
      if (c.locked) throw Object.assign(new Error(lockedWhy(c)), { status: 409 });
      const key = keyOf(c);
      if (!key) throw Object.assign(new Error(`${c.name} has no API key.`), { status: 409 });
      return { c, kind: KINDS[c.kind], conf: { ...c, key } as ConnectorConf };
    },
    // This page as one of your hubs (api/mesh.ts): from then on, its connectors are shared with the others, and each
    // runs on one of them.
    hubs(side: HubSide) {
      hub = side;
    },
    share,
    takeShared,
    dropShared,
    // Whether this page runs a connector's syncs (it holds its lease, or it isn't shared): false for one not here.
    runs(id: string) {
      const c = config.list.find((x) => x.id === id);
      return !!c && runsHere(c);
    },
    stop: () => {
      clearInterval(timer);
      for (const t of pendingSync.values()) clearTimeout(t);
      pendingSync.clear();
    },
  };

  /* ---------- the Data side ---------- */

  function findData(uid: string, ref: string) {
    const list = mine(uid).filter((c) => KINDS[c.kind]?.data);
    return list.find((c) => c.id === ref) || list.find((c) => c.kind === ref) || null;
  }
  // A person's connector that answers queries, ready to ask: its keys opened. Throws with why it can't be.
  function dataConn(uid: string, ref: string) {
    const c = findData(uid, ref);
    if (!c) throw Object.assign(new Error(`No connector "${ref}" with a Data side. ab_source lists the ones there are; one is set up on the Connectors page.`), { status: 404 });
    const kind = KINDS[c.kind];
    if (c.off) throw Object.assign(new Error(`${c.name} is turned off on the Connectors page.`), { status: 409 });
    if (c.locked) throw Object.assign(new Error(lockedWhy(c)), { status: 409 });
    const key = keyOf(c);
    if (!key) throw Object.assign(new Error(`${c.name} has no API key.`), { status: 409 });
    return { c, kind, conf: { ...c, key } };
  }
  // Each connector's calls in the last hour (what its row shows), and at most a few at a time: a slow source isn't
  // asked again and again while it's answering. A kind's budget per language (Datadog's spans: 300 an hour) is kept
  // to: past it, it answers with why instead of asking.
  function callsIn(id: string) {
    const list = (calls.get(id) || []).filter((t) => t > Date.now() - 3600e3);
    calls.set(id, list);
    return list.length;
  }
  async function limited<T>(id: string, kind: ConnectorKind, lang: string, fn: () => Promise<T>): Promise<T> {
    const cap = kind.data.budget?.[lang];
    const mineNow = (calls.get(`${id} ${lang}`) || []).filter((t) => t > Date.now() - 3600e3);
    if (cap && mineNow.length >= cap) throw Object.assign(new Error(`${kind.name} allows ${cap} ${lang} queries an hour, and agentbook has asked that many: it shows the last answer it got until the hour's up.`), { status: 429, budget: true });
    const at = kind.data.at_once || 4;
    while ((busy.get(id) || 0) >= at) await new Promise<void>((r) => (waiting.get(id) || waiting.set(id, []).get(id)).push(r));
    busy.set(id, (busy.get(id) || 0) + 1);
    const now = Date.now();
    calls.set(id, [...(calls.get(id) || []), now]);
    calls.set(`${id} ${lang}`, [...mineNow, now]);
    try {
      return await fn();
    } finally {
      busy.set(id, busy.get(id) - 1);
      waiting.get(id)?.shift()?.();
    }
  }
}
