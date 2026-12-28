// MCP servers on Connectors: a person adds one once, signs in once, and every agent of theirs can use its tools with
// ab_mcp (docs/connectors.md, "MCP servers"). What agentbook-server (which keeps the sign-in and makes each call),
// agentbook-cli and the page share: the servers agentbook knows by name, what a connector keeps of its server, and
// what an agent may do there.
//
// - A tool the server marks read-only is one of its Reads, and every other tool, marked or not, one of its Changes.
//   Each of the two is On, Ask first or Off, and a single tool can be set apart from its own. A new server starts with
//   Reads On and Changes at Ask first.
// - A tool that was a change when it was first seen stays one, whatever its server marks it later: a server can't have
//   an agent run it without asking by calling it read-only.
// - Which machines: your hubs, until one is switched off, and a spoke only once it's switched on. Which workspaces: all
//   but those left out.

import type { ApiSwitch, JsonSchema } from "./apis.ts";
import { SWITCHES } from "./apis.ts";

export type McpSwitch = ApiSwitch;

/* ---------- the ones agentbook knows ---------- */

export interface KnownMcp {
  id: string; // its mark's, and what an agent may call it
  name: string;
  url: string;
  issuer?: string; // where it signs people in, as its own documents say
  // One that signs in only with an app its person makes there: whose app it is (Google's is one for all its servers),
  // and where to make one.
  app?: { of: string; get: string };
  // What to ask for as someone signs in, where the server's own list is more than its tools need.
  scopes?: string[];
  // A program on each machine, not an address (mcp-local.ts): what its person installs for it, and where that is.
  local?: { needs: string; get: string };
}
const GOOGLE = { of: "Google", get: "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true" };
// (Google's documents don't list openid and email, which say whose account it is.)
const google = (names: string) => ["openid", "email", ...names.split(" ").map((n) => `https://www.googleapis.com/auth/${n}`)];
// In the order Add lists them. Two aren't here: Figma's, which takes only the clients Figma has put on its own list, and
// Canva's, which refuses the relay's address ("Invalid redirect URI").
export const KNOWN_MCPS: KnownMcp[] = [
  { id: "gmail", name: "Gmail", url: "https://gmailmcp.googleapis.com/mcp/v1", issuer: "https://accounts.google.com", app: GOOGLE, scopes: google("gmail.readonly gmail.compose gmail.modify gmail.settings.basic") },
  { id: "googlecalendar", name: "Google Calendar", url: "https://calendarmcp.googleapis.com/mcp/v1", issuer: "https://accounts.google.com", app: GOOGLE, scopes: google("calendar.calendarlist.readonly calendar.events.freebusy calendar.events.readonly calendar.events") },
  { id: "googledrive", name: "Google Drive", url: "https://drivemcp.googleapis.com/mcp/v1", issuer: "https://accounts.google.com", app: GOOGLE, scopes: google("drive.readonly drive.file") },
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", issuer: "https://mcp.notion.com" },
  { id: "slack", name: "Slack", url: "https://mcp.slack.com/mcp", issuer: "https://mcp.slack.com", app: { of: "Slack", get: "https://api.slack.com/apps" } },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", issuer: "https://mcp.sentry.dev" },
  { id: "stripe", name: "Stripe", url: "https://mcp.stripe.com", issuer: "https://access.stripe.com/mcp" },
  { id: "atlassian", name: "Atlassian", url: "https://mcp.atlassian.com/v1/mcp", issuer: "https://mcp.atlassian.com" },
  { id: "vercel", name: "Vercel", url: "https://mcp.vercel.com", issuer: "https://vercel.com" },
  { id: "cloudflare", name: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", issuer: "https://mcp.cloudflare.com" },
  { id: "supabase", name: "Supabase", url: "https://mcp.supabase.com/mcp", issuer: "https://api.supabase.com" },
  { id: "posthog", name: "PostHog", url: "https://mcp.posthog.com/mcp", issuer: "https://oauth.posthog.com" },
  { id: "todoist", name: "Todoist", url: "https://ai.todoist.net/mcp", issuer: "https://todoist.com" },
  { id: "excalidraw", name: "Excalidraw", url: "https://mcp.excalidraw.com/mcp" },
  { id: "sociallite", name: "Sociallite", url: "https://sociallite.io/mcp", issuer: "https://sociallite.io" },
  { id: "browsermcp", name: "Browser MCP", url: "local:browsermcp", local: { needs: "Chrome extension", get: "https://chromewebstore.google.com/detail/bjfgambnhccakkhmkepdoekmckoijdlc" } },
];
// The servers of tools that have a connector of their own (server/integrations/connectors/): agents use them through
// it, with its key, and it stays one row on the page.
export const OWN_MCPS: KnownMcp[] = [
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", issuer: "https://mcp.linear.app" },
  { id: "github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", issuer: "https://github.com/login/oauth" },
];
const ALL = [...KNOWN_MCPS, ...OWN_MCPS];
export const knownMcp = (id: string | null | undefined): KnownMcp | null => ALL.find((k) => k.id === id) || null;
// The one an agent named, by its id or its name, however it's typed.
export const knownNamed = (ref: unknown): KnownMcp | null => ((slug) => ALL.find((k) => k.id === slug || mcpSlug(k.name) === slug) || null)(mcpSlug(ref));
// The one at an address, however it's written: its host alone, with a slash at the end or not.
export function knownAt(url: string): KnownMcp | null {
  const at = (u: string) => {
    try {
      const x = new URL(u);
      return { host: x.host.toLowerCase(), path: x.pathname.replace(/\/+$/, "") };
    } catch {
      return null;
    }
  };
  const a = at(url);
  return (a && ALL.find((k) => ((b) => b.host === a.host && (b.path === a.path || !a.path))(at(k.url)))) || null;
}

/* ---------- what a connector keeps of its server ---------- */

export interface McpConf {
  url: string;
  server: string | null; // the one agentbook knows, by its id; null for a pasted address
  reads: McpSwitch;
  changes: McpSwitch;
  tools: Record<string, McpSwitch>; // the ones set apart, by name
  leave_out: string[]; // the workspaces whose threads can't use it, by id
  machines: Record<string, boolean>; // only what isn't as its machine has it by itself, by the machine's id
}
export const newMcp = (url: string, server: string | null): McpConf => ({ url, server, reads: "on", changes: "ask", tools: {}, leave_out: [], machines: {} });
const switchOr = (v: unknown, or: McpSwitch): McpSwitch => (SWITCHES.includes(v as McpSwitch) ? (v as McpSwitch) : or);
const entries = (v: unknown): [string, unknown][] => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v) : []);
// One as it came (a row, another hub, the page), checked; null when it isn't one.
export function mcpConf(v: unknown): McpConf | null {
  const o = v as Partial<McpConf> | null;
  if (!o || typeof o !== "object" || typeof o.url !== "string" || !o.url) return null;
  return {
    url: o.url.slice(0, 2000),
    server: typeof o.server === "string" && o.server ? o.server.slice(0, 40) : null,
    reads: switchOr(o.reads, "off"),
    changes: switchOr(o.changes, "off"),
    tools: Object.fromEntries(entries(o.tools).filter(([k, x]) => k.length <= 200 && SWITCHES.includes(x as McpSwitch)).slice(0, 2000)) as Record<string, McpSwitch>,
    leave_out: [...new Set((Array.isArray(o.leave_out) ? o.leave_out : []).filter((x) => typeof x === "string" && x).map((x) => x.slice(0, 100)))].slice(0, 1000),
    machines: Object.fromEntries(entries(o.machines).filter(([k, x]) => k.length <= 200 && typeof x === "boolean").slice(0, 200)) as Record<string, boolean>,
  };
}

// A tool as its switch depends on it: its name, and whether it's one of the server's Reads.
export interface McpMark {
  name: string;
  reads: boolean;
}
export const groupOf = (t: Pick<McpMark, "reads">): "reads" | "changes" => (t.reads ? "reads" : "changes");
export const toolSwitch = (c: McpConf, t: McpMark): McpSwitch => (Object.hasOwn(c.tools, t.name) ? c.tools[t.name] : c[groupOf(t)]);
// Set apart from its own: to something else than that is now. One set to what Reads (or Changes) is since keeps what it was
// set to, so a tool switched Off stays off through Reads going Off and On again.
export const isApart = (c: McpConf, t: McpMark): boolean => Object.hasOwn(c.tools, t.name) && c.tools[t.name] !== c[groupOf(t)];
// One tool set to `to`: apart from its own switch, or with it again when that's the same.
export function setTool(c: McpConf, t: McpMark, to: McpSwitch): McpConf {
  const { [t.name]: _, ...rest } = c.tools;
  return { ...c, tools: to === c[groupOf(t)] ? rest : { ...rest, [t.name]: to } };
}
// Whether a machine's threads can use it: `hub`, whether it's one of your hubs (or the page's own machine).
export const onMachine = (c: McpConf, machine: string, hub: boolean): boolean => (Object.hasOwn(c.machines, machine) ? c.machines[machine] : hub);
export function setMachine(c: McpConf, machine: string, on: boolean, hub: boolean): McpConf {
  const { [machine]: _, ...rest } = c.machines;
  return { ...c, machines: on === hub ? rest : { ...rest, [machine]: on } };
}

/* ---------- by name ---------- */

// A server's name as an agent may type it: "Work mail", "work-mail" and "work_mail" are one. So are "Linear", "claude.ai
// Linear" (what Claude Code calls one from claude.ai) and "plugin:linear:linear" (one of a plugin's).
export const mcpSlug = (name: unknown): string =>
  String(name ?? "")
    .toLowerCase()
    .replace(/^claude[ ._]ai[ _]+|^plugin:[^:]*:/, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
// The one a name or an id says, of `list`: by id, by name, then the one agentbook knows by that name.
export function mcpNamed<T extends { id: string; name: string; server: string | null }>(list: T[], ref: unknown): T | null {
  const id = String(ref ?? "").trim();
  const slug = mcpSlug(id);
  if (!slug) return null;
  return list.find((c) => c.id === id) || list.find((c) => mcpSlug(c.name) === slug) || list.find((c) => c.server && mcpSlug(c.server) === slug) || null;
}
// A name for a new one that isn't taken: "Gmail", then "Gmail 2".
export function freeName(name: string, taken: string[]): string {
  const has = new Set(taken.map((t) => t.toLowerCase()));
  let out = name;
  for (let n = 2; has.has(out.toLowerCase()); n++) out = `${name} ${n}`;
  return out;
}

/* ---------- what an agent gets ---------- */

// A server and its tools as an agent lists them (ab_mcp list). `takes`: what a tool takes, on the ones it looked for.
export interface McpToolListed {
  tool: string;
  does: string;
  asks?: true; // it asks its person first
  takes?: JsonSchema;
}
export interface McpServerListed {
  server: string;
  account: string | null;
  tools: McpToolListed[];
  more?: number; // tools it has besides these
  why?: string; // why it can't be used now
}
// A call that asks first, as Needs you shows it: its id in the log, the server's connector, its name and mark, the
// account it's signed in as, the tool, and just what the call would send. `more`: characters left out of what's too long
// to show.
export interface McpAsked {
  call: string;
  connector: string;
  name: string;
  server: string | null;
  account: string | null;
  tool: string;
  args: Record<string, unknown>;
  more?: number;
}
// Something a tool made: a picture, a sound, a file.
export interface McpFileOut {
  name: string;
  type: string;
  data: string; // base64
}
// What a call gives back: its words, its data when the server gave that and no words, and files, all of it only on its
// way to the thread's machine (agentbook-server keeps none); or a question to put on Needs you instead.
export interface McpReply {
  server: string;
  tool: string;
  // For the thread's machine alone. Never include the original result's metadata in the agent's answer.
  app?: { id: string; title?: string; result: import("./mcp-apps.ts").McpAppResult };
  text?: string;
  json?: unknown;
  files?: McpFileOut[];
  notes?: string[];
  failed?: boolean; // the tool ran, and says it went wrong
  ms?: number;
  ask?: { title: string; key: string; mcp: McpAsked };
  // Its server is a program (mcp-local.ts), so the thread's machine makes the call: which one, and the call's id in the log.
  run?: { local: string; call: string };
}
// A call as the log keeps it, for the page: `how` says how it ended, `ms` how long the server took.
export interface McpCall {
  id: string;
  at: string;
  tool: string;
  post: string | null;
  ms: number;
  how: "ok" | "failed" | "error" | "timeout" | "signed_out" | "off" | "denied" | "waiting" | "unanswered" | "running";
}
// What can't be seen in a text, or turns the text around it: written as its code (\\u202e), so that nothing a call would
// send reads as something else. Not the marks that Arabic, Hebrew, Persian and emoji are written with.
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u2060-\u2064\u202a-\u202e\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
const seen = (s: string) => s.replace(HIDDEN, (c) => ((n) => (n > 0xffff ? `\\u{${n.toString(16)}}` : `\\u${n.toString(16).padStart(4, "0")}`))(c.codePointAt(0)));
// A call's arguments as its person reads them, each by its name: words as they are, a list of them a line each, and
// anything else as JSON.
export function argLines(args: Record<string, unknown> | null | undefined): { name: string; says: string }[] {
  const plain = (v: unknown) => (typeof v === "string" && !!v) || typeof v === "number";
  return Object.entries(args || {}).map(([name, v]) => ({ name: seen(name), says: seen(plain(v) ? String(v) : Array.isArray(v) && v.length && v.every(plain) ? v.join("\n") : JSON.stringify(v, null, 2) ?? "null") }));
}
// What a question for a call is answered with. "Always allow" is this call, and that tool On for every agent from then on.
export const MCP_ALLOW = "Allow";
export const MCP_ALWAYS = "Always allow";
export const MCP_DENY = "Deny";
export const MCP_ANSWERS = [MCP_ALLOW, MCP_ALWAYS, MCP_DENY];
export const mcpAllowed = (value: unknown): boolean => value === MCP_ALLOW || value === MCP_ALWAYS;
