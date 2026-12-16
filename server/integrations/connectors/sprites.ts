// Fly.io Sprites, as a connector: your own Fly.io account, where agentbook makes machines for you
// (design/sprites-machines.md). Each is a Sprite, a Linux VM with a disk of its own, that installs agentbook and joins
// your agentbook account through the relay, as an exe.dev one does (exe-setup.ts), so it never has to reach this
// server. It holds itself awake while it works (plugin/cli/hold.ts) and Fly suspends it when it lets go; agentbook
// wakes it when something waits for it (cloud.ts), and deletes it with its machine. It fills no Tasks and answers no
// dashboards. The token stays on the server, never on a Sprite.
//
// The API is Sprites 2's (api.sprites.dev/openapi.json?version=2026-12-01): the token as a bearer token and the version
// in a header, answered in JSON, or as a list of events, one JSON a line, for what takes a while. Such a list is a 200
// even when it ends in an error. AGENTBOOK_SPRITES_API_URL points elsewhere (the tests' stand-in).

import type { KindField } from "../connectors.ts";
import type { Sandbox } from "./boat.ts";

export const kind = "sprites";
export const name = "Fly.io";
export const STATES: Record<string, string> = {};
export const DEFAULT_STATES: string[] = [];
export const OPTIONAL = true;
export const machines = true;
export const KEY = "Sprites token";
export const ABOUT =
  "Your Fly.io account. agentbook makes machines on it, each a Sprite of yours that installs agentbook and joins your account, sleeps when it's idle and wakes when you send it something. Make a token on Fly's dashboard: your organization, then Sprites. It needs full access, which reaches every Sprite in that organization, so use an organization just for this.";

// What a new machine gets. None is over 16 GB: Fly can't keep the memory of a bigger one while it sleeps.
export const SIZES: Record<string, { cpus: number; ram: number }> = {
  small: { cpus: 2, ram: 4 },
  default: { cpus: 4, ram: 8 },
  large: { cpus: 8, ram: 16 },
};
// Dollars a month one machine may cost, before Fly stops it.
export const LIMITS = ["10", "25", "50", "100"];
export const FIELDS: Record<string, KindField & { hint?: string; unit?: string }> = {
  size: { of: Object.keys(SIZES), default: "default", label: "Size of a new machine" },
  idle: { of: ["5", "15", "30", "60"], default: "15", label: "An idle machine sleeps after", unit: "minutes" },
  limit: { of: LIMITS, default: "25", label: "A new machine costs at most", unit: "dollars a month" },
};

const API = () => (process.env.AGENTBOOK_SPRITES_API_URL || "https://api.sprites.dev/v1").replace(/\/$/, "");
const VERSION = "2026-12-01";
// A Sprite's name as Fly takes it and as agentbook makes them: a machine's name fits, but for "--".
export const SPRITE_NAME = /^(?!.*--)[a-z0-9][a-z0-9-]{0,62}$/;

// Why Fly said no, by its code: `what` was asked of it.
const WHY: Record<string, (what: string) => string> = {
  unauthorized: () => "Fly.io doesn't take this token any more. Make a new one on its dashboard and paste it on Connectors.",
  forbidden: (what) => `This Sprites token isn't allowed to ${what}. Make one with full access on Fly's dashboard.`,
  not_found: () => "Fly.io has no such Sprite in this organization. It may have been deleted there.",
  already_exists: () => "There's a Sprite with that name in your organization already. Give the machine another name.",
  name_being_deleted: () => "Fly.io is still deleting a Sprite with that name. Try again in a minute.",
  org_limit_exceeded: () => "Fly.io won't start it: as many Sprites as your plan allows are running. Let one sleep, or raise your plan.",
  concurrent_sprite_limit_exceeded: () => "Fly.io won't start it: as many Sprites as your plan allows are running. Let one sleep, or raise your plan.",
  sprite_spend_limit_reached: () => LIMIT_WHY,
  exec_timeout: (what) => `The Sprite took too long to ${what}.`,
  payment_required: () => "Fly.io won't start it: the organization's credit is used up, or it needs a card.",
};
const LIMIT_WHY = "Fly.io stopped it: it reached its spend limit for this month. Raise the limit on its page, or it can start again next month.";
// Ones worth asking again after a while, by themselves.
const LATER = new Set(["rate_limited", "sprite_creation_rate_limited", "name_being_deleted", "control_plane_unavailable"]);

interface FlyError {
  code?: string;
  message?: string;
}
type Event = Record<string, unknown> & { type?: string; error?: FlyError | string };
function wrong(what: string, status: number, e: FlyError, retry: number | null = null): Error {
  const code = e.code || (status === 401 ? "unauthorized" : status === 402 ? "payment_required" : status === 403 ? "forbidden" : status === 404 ? "not_found" : "");
  const said = String(e.message || "").slice(0, 300);
  const message = WHY[code] ? WHY[code](what) : said ? `Fly.io said: ${said}` : `Fly.io answered HTTP ${status}.`;
  return Object.assign(new Error(message), { status, code, said, later: LATER.has(code) || status === 429 || status >= 502, retry });
}
// An error body, in any of the shapes Fly answers one: { error: { code, message } }, { error, code, message }, { errors }.
const errorIn = (b: Record<string, unknown> | null): FlyError => {
  const e = b?.error;
  if (e && typeof e === "object") return e as FlyError;
  if (b?.errors) return { message: JSON.stringify(b.errors) };
  return { code: typeof b?.code === "string" ? b.code : undefined, message: String(b?.message || e || "") };
};

interface Options {
  body?: unknown;
  what?: string;
  timeoutMs?: number;
}
// What it answers, as a list: one thing for JSON, or each of its events.
async function api(token: string, method: string, route: string, { body, what = "do that", timeoutMs = 30e3 }: Options = {}): Promise<Event[]> {
  let res: Response;
  let text: string;
  try {
    res = await fetch(API() + route, { method, headers: { authorization: `Bearer ${token}`, "sprites-api-version": VERSION, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    text = await res.text();
  } catch (e) {
    throw Object.assign(new Error(`Can't reach Fly.io (${e.name === "TimeoutError" ? "it took too long" : e.cause?.code || e.message}).`), { later: true });
  }
  const events: Event[] = [];
  try {
    if (text.trim()) events.push(JSON.parse(text));
  } catch {
    for (const line of text.split("\n")) {
      try {
        if (line.trim()) events.push(JSON.parse(line));
      } catch {}
    }
  }
  if (!res.ok) throw wrong(what, res.status, errorIn(events.at(-1) || { message: text.trim() }), Number(res.headers.get("retry-after")) || null);
  const failed = events.find((e) => e.type === "error");
  if (failed) throw wrong(what, 502, errorIn(failed));
  return events;
}

/* ---------- Sprites ---------- */

interface SpendLimit {
  amount_cents?: number;
  month_spend_cents?: number | null;
  reached?: boolean;
}
interface Sprite {
  name: string;
  status?: string;
  organization?: string;
  labels?: string[] | null;
  stop_reason?: { reason?: string } | null;
  last_error_message?: string | null;
  config?: { max_cpus?: number; max_ram_gb?: number } | null;
  spend_limit?: SpendLimit | null;
}
// As agentbook shows any provider's machine (boat.ts's Sandbox). `why`: what keeps it from being woken, when
// something does.
const STOPPED = new Set(["warm", "suspended", "cold"]);
const sizeOf = (c: Sprite["config"]) => Object.entries(SIZES).find(([, s]) => s.cpus === c?.max_cpus && s.ram === c?.max_ram_gb)?.[0] || null;
const spriteOf = (s: Sprite): Sandbox => {
  const st = String(s.status || "");
  return {
    id: s.name,
    name: s.name,
    state: st === "running" ? "on" : STOPPED.has(st) ? "stopped" : st || "unknown",
    gone: st === "deleting",
    size: sizeOf(s.config),
    labels: Object.fromEntries((s.labels || []).map((l) => [l, ""])),
    setup: null,
    setup_error: null,
    ...(s.stop_reason?.reason === "spend_limit" ? { why: LIMIT_WHY } : st === "error" ? { why: `Fly.io couldn't run it${s.last_error_message ? `: ${String(s.last_error_message).slice(0, 300)}` : ""}.` } : {}),
  };
};
const at = (id: string) => {
  if (!SPRITE_NAME.test(id)) throw new Error(`${id} isn't a Sprite's name.`);
  return `/sprites/${id}`;
};

// Whose organization the token reaches, to show on the Connectors page.
export async function check(token: string): Promise<string> {
  const [list] = await api(token, "GET", "/sprites?max_results=1", { what: "list your Sprites" });
  return typeof list?.org === "string" && list.org ? `${list.org} on Fly.io` : "Fly.io";
}
export async function sandboxes(token: string): Promise<Sandbox[]> {
  const all: Sandbox[] = [];
  let next: string | null = null;
  do {
    const [page] = await api(token, "GET", `/sprites?max_results=200${next ? `&continuation_token=${encodeURIComponent(next)}` : ""}`, { what: "list your Sprites" });
    all.push(...((page?.sprites || []) as Sprite[]).filter((s) => s?.name).map(spriteOf));
    next = page?.has_more && typeof page.next_continuation_token === "string" ? page.next_continuation_token : null;
  } while (next);
  return all;
}
const read = async (token: string, id: string) => (await api(token, "GET", at(id), { what: "read that Sprite" }))[0] as unknown as Sprite;
export const sandbox = async (token: string, id: string): Promise<Sandbox> => spriteOf(await read(token, id));

// A spend limit on one: Fly stops it for the rest of the month when it gets there.
export async function setLimit(token: string, id: string, dollars: number): Promise<void> {
  await api(token, "PUT", at(id), { body: { spend_limit: { amount_cents: Math.round(dollars * 100) } }, what: "set a spend limit" });
}
// What it cost this month at Fly's list price, and its limit, in dollars. `spent` is null until Fly has counted.
export interface Spend {
  spent: number | null;
  limit: number | null;
  reached: boolean;
}
export async function spend(token: string, id: string): Promise<Spend> {
  const l = (await read(token, id)).spend_limit;
  return { spent: l?.month_spend_cents == null ? null : l.month_spend_cents / 100, limit: l?.amount_cents == null ? null : l.amount_cents / 100, reached: !!l?.reached };
}

// Make one: its spend limit is set before it ever runs, and one that can't have a limit is deleted. It's held awake
// for an hour, the most Fly allows, while it sets itself up: once agentbook-cli is there, it holds itself.
export const HOLD_MS = 3600e3;
export async function create(token: string, { name: id, size = "default", limit = 25 }: { name: string; size?: string; limit?: number }): Promise<Sandbox> {
  const s = SIZES[size] || SIZES.default;
  await api(token, "POST", "/sprites", { body: { name: id, start: false, labels: ["agentbook"], config: { max_cpus: s.cpus, max_ram_gb: s.ram, auto_idle: "suspend" } }, what: "make a Sprite", timeoutMs: 120e3 });
  try {
    await setLimit(token, id, limit);
    await resume(token, id);
    await hold(token, id, HOLD_MS);
  } catch (e) {
    await remove(token, id).catch(() => {});
    // Only an organization still on Sprites 1 has none to set.
    if (/spend limits are not available/i.test(e.said || "")) throw Object.assign(new Error("Your Fly.io organization still makes Sprites 1 machines, which can't have a spend limit. Press Turn on Sprites 2 on its Sprites page there, then try again."), { status: 409 });
    throw e;
  }
  return spriteOf(await read(token, id));
}
export async function hold(token: string, id: string, ms: number): Promise<void> {
  await api(token, "POST", `${at(id)}/keep-awake`, { body: { duration_ms: Math.min(HOLD_MS, ms) }, what: "keep it awake" });
}
// Fly answers once it runs: a second or three, with its programs as they were when it was suspended.
export async function resume(token: string, id: string): Promise<true> {
  await api(token, "POST", `${at(id)}/start`, { body: {}, what: "wake it", timeoutMs: 120e3 });
  return true;
}
// Delete one for good, with its disk. One Fly doesn't have any more is deleted already.
export async function remove(token: string, id: string): Promise<true> {
  try {
    await api(token, "DELETE", at(id), { what: "delete it", timeoutMs: 60e3 });
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  return true;
}

/* ---------- a command on one, and its files ---------- */

// As its own user, in their home. It starts a Sprite that's asleep.
async function run(token: string, id: string, command: string, { what = "run a command on it", timeoutMs = 60e3 }: { what?: string; timeoutMs?: number } = {}): Promise<{ out: string; err: string; code: number | null }> {
  const events = await api(token, "POST", `${at(id)}/exec`, { body: { command: `cd; ${command}`, timeout_ms: timeoutMs, stream: false, max_output_bytes: 4 * 1024 * 1024 }, what, timeoutMs: timeoutMs + 15e3 });
  const end = events.findLast((e) => e.type === "exec");
  return { out: String(end?.stdout || ""), err: String(end?.stderr || ""), code: typeof end?.exit_status === "number" ? end.exit_status : null };
}
const PATH = /^[A-Za-z0-9._/-]+$/;
const pathOk = (path: string) => {
  if (!PATH.test(path)) throw new Error(`${path} can't be a file's path here.`);
  return path;
};
// A text file under its home: its text, or null when it isn't there.
export async function readFile(token: string, id: string, path: string): Promise<string | null> {
  const r = await run(token, id, `cat ${pathOk(path)} 2>/dev/null || { echo __agentbook_none__; }`, { what: "read its log" });
  return r.out.trim() === "__agentbook_none__" ? null : r.out;
}
// Run a script on it in the background: it's written to `path`, started with bash, and the command comes back at once.
export async function start(token: string, id: string, path: string, script: string): Promise<void> {
  await hold(token, id, HOLD_MS);
  const b64 = Buffer.from(script, "utf8").toString("base64");
  const r = await run(token, id, `umask 077 && echo ${b64} | base64 -d > ${pathOk(path)} && { setsid nohup bash ${path} </dev/null >/dev/null 2>&1 & echo started; }`, { what: "start its setup" });
  if (!r.out.includes("started")) throw new Error(`Setup didn't start on ${id}: ${(r.err || r.out).trim().slice(0, 200) || `exit ${r.code}`}`);
}
