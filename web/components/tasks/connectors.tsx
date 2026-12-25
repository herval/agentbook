// Connectors: other tools whose work comes in as tasks, whose numbers your dashboards show, or that your agents use
// (#/connectors, and the card beside Tasks). What they say in words (each kind's name, what it's for, how its card and form say things),
// what's open on the page (a form, Remove pressed once, a sign-in with GitHub under way), and what their buttons do.
import { Fragment, useState } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { create } from "zustand";
import { getJSON, post } from "../../lib/api.ts";
import { hiddenAgent, repoName, seniority, startable } from "../../lib/agents.ts";
import { webUrl } from "../../lib/format.ts";
import { connectorsHref, go } from "../../lib/route.ts";
import { signedOut } from "../../lib/session.ts";
import { agentOf, getApp, setApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentSeen, ApiUsage, ConnectorKind, ConnectorRow, GhApp, GhInstalls, GhSignin, GhSigninPoll, McpShort } from "../../lib/types.ts";
import type { WorkspaceIssueSync } from "../../../plugin/shared/types.ts";
import { Icon } from "../Icon.tsx";
import { MCP_MARKS } from "./mcp-marks.ts";
import type { McpWhich } from "./mcp.ts";

/* ---------- connectors: other tools whose work comes in as tasks ---------- */

export type ConnectorCategory = "tools" | "tasks" | "data" | "cloud" | "apis";
export const CATEGORY_LABELS: Record<ConnectorCategory, string> = { tools: "Tools", tasks: "Tasks & code", data: "Data", cloud: "Cloud", apis: "APIs" };

export const KIND_NAMES: Record<string, string> = { linear: "Linear", github: "GitHub", datadog: "Datadog", boat: "boat", exe: "exe.dev", sprites: "Fly.io", openai: "OpenAI", gemini: "Gemini", jev: "Jev" };
// A cloud's, on Add machine: what its machines cost while nothing runs on them.
export const KIND_ABOUT: Record<string, string> = {
  boat: "Sandboxes that sleep when idle, billed while on",
  exe: "VMs that stay on, billed by the month",
  sprites: "Sandboxes that sleep when idle, billed by use",
};

export function categoryOf(x: ConnCtx, kind: string): ConnectorCategory {
  const k = kindOf(x, kind);
  if (kind === "mcp") return "tools";
  if (k?.apis?.length) return "apis";
  if (k?.machines || kind === "boat") return "cloud";
  if ((k?.data && !k?.tasks) || kind === "datadog") return "data";
  return "tasks";
}

// Brand marks for known connectors, falling back to category icons for future or custom kinds.
const BRAND_SVG: Record<string, ReactNode> = {
  github: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 2.25a9.75 9.75 0 0 0-3.08 19c.49.09.67-.21.67-.47v-1.68c-2.72.59-3.29-1.31-3.29-1.31-.44-1.13-1.09-1.43-1.09-1.43-.89-.61.07-.6.07-.6.98.07 1.5 1.01 1.5 1.01.87 1.49 2.29 1.06 2.85.81.09-.63.34-1.06.62-1.31-2.17-.25-4.46-1.09-4.46-4.84 0-1.07.38-1.94 1.01-2.63-.1-.25-.44-1.24.1-2.59 0 0 .82-.26 2.68 1a9.35 9.35 0 0 1 4.88 0c1.86-1.26 2.68-1 2.68-1 .54 1.35.2 2.34.1 2.59.63.69 1.01 1.56 1.01 2.63 0 3.76-2.29 4.59-4.47 4.83.35.3.66.9.66 1.81v2.69c0 .26.18.56.67.47A9.75 9.75 0 0 0 12 2.25Z" />
    </svg>
  ),
  linear: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M3.15 13.72a9.16 9.16 0 0 0 7.13 7.13L3.15 13.72Zm-.43-2.69 10.25 10.25a9.3 9.3 0 0 0 2.09-.56L3.28 8.94a9.3 9.3 0 0 0-.56 2.09Zm1.49-3.95L16.92 19.8a9.3 9.3 0 0 0 1.48-1.15L5.35 5.6a9.3 9.3 0 0 0-1.14 1.48Zm2.8-2.67L19.6 17a9.2 9.2 0 0 0-12.6-12.6Z" />
    </svg>
  ),
  datadog: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M4.5 19.5V11h3v8.5h-3Zm5.25 0V6.5h3v13h-3Zm5.25 0v-9.5h3v9.5h-3Z" />
      <circle cx="16.5" cy="6.2" r="2.1" fill="currentColor" />
    </svg>
  ),
  // Not exe.dev's own mark: a shell prompt, for the VMs you ssh into.
  exe: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M5 7.5 9.5 12 5 16.5M12 17h7" />
    </svg>
  ),
  // Not the providers' own marks: a spark for OpenAI, a four-point star for Gemini, a balance for Jev's decisions.
  openai: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M12 3.5 19.4 7.75v8.5L12 20.5l-7.4-4.25v-8.5L12 3.5Zm0 4.5v8M8.5 10l7 4m0-4-7 4" />
    </svg>
  ),
  gemini: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 2.5c.6 4.9 4.6 8.9 9.5 9.5-4.9.6-8.9 4.6-9.5 9.5-.6-4.9-4.6-8.9-9.5-9.5 4.9-.6 8.9-4.6 9.5-9.5Z" />
    </svg>
  ),
  jev: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" d="M12 4v16M7 20h10M5 7h14M5 7l-2.5 6a3 3 0 0 0 5 0L5 7Zm14 0-2.5 6a3 3 0 0 0 5 0L19 7Z" />
    </svg>
  ),
  // Not Fly.io's own mark: a moon, for a machine that sleeps.
  sprites: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z" />
    </svg>
  ),
  // Sociallite's own, in its two colors.
  sociallite: (
    <svg viewBox="0 0 44 40" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="3.35" strokeLinecap="round" strokeLinejoin="round">
        <path fill="none" d="M22.2 22C10.8 21.2 1.6 16.4 3.2 10.9C4.7 5.9 14.4 8.4 22.2 22C16.3 8.4 19.4 1.7 24.9 2.9C30.3 4.1 29.4 14.1 22.2 22Z" />
        <path fill="currentColor" fillRule="evenodd" stroke="none" d="M17 26L29 18C34.2 14.8 39.3 16.3 41.4 20C43.9 24.4 42 29.2 37.2 31.6L23.3 37.1Z M36.9 22.6a2.1 2.1 0 1 0-4.2 0 2.1 2.1 0 1 0 4.2 0Z" />
        <path fill="#d6f84c" d="M25.1 35C21.6 37.6 15.2 37.7 12.4 33.4C9.9 29.8 11.3 24.9 16 22.5C19.9 20.5 23.7 22.1 26.1 25.7C28.2 29.4 28.1 32.6 25.1 35Z" />
      </g>
    </svg>
  ),
  // Browser MCP's own: a robot's face, in lines.
  browsermcp: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 8.4V4.8H8.4M6.6 8.4h10.8a1.8 1.8 0 0 1 1.8 1.8v7.2a1.8 1.8 0 0 1-1.8 1.8H6.6a1.8 1.8 0 0 1-1.8-1.8v-7.2a1.8 1.8 0 0 1 1.8-1.8ZM3 13.8h1.8M19.2 13.8H21M14.7 12.9v1.8M9.3 12.9v1.8" />
    </svg>
  ),
  boat: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M12 4v8M12 4l6 5.5H12M4.5 14h15l-1.8 4.2a2 2 0 0 1-1.84 1.2H8.14a2 2 0 0 1-1.84-1.2L4.5 14Z" />
    </svg>
  ),
};

// The mark of a kind, or of an MCP server agentbook knows, by its id.
const markOf = (kind: string | null | undefined): ReactNode =>
  !kind ? null : (BRAND_SVG[kind] ?? (Object.hasOwn(MCP_MARKS, kind) ? (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d={MCP_MARKS[kind]} />
    </svg>
  ) : null));
export function BrandIcon({ kind }: { kind?: string | null }) {
  const known = markOf(kind);
  return <span className="src-ico" aria-hidden="true">{known || <Icon name="plug" />}</span>;
}

export const TASK_CONNECTOR_KINDS = new Set(["linear", "github"]);
export const taskConnectorsOf = (list: ConnectorRow[] | undefined): ConnSeen[] =>
  ((list || []) as ConnSeen[]).filter((c) => !c.off && TASK_CONNECTOR_KINDS.has(c.kind));

export function BrandMark({ kind }: { kind: string }) {
  const known = markOf(kind);
  return <span className={`brand-ico${known ? ` brand-ico--${kind}` : ""}`}>{known || <Icon name="plug" />}</span>;
}

export function ConnectorBrand({ kind, cat, size = "" }: { kind: string; cat?: ConnectorCategory; size?: "" | "sm" }) {
  const known = markOf(kind);
  const fallback = cat === "cloud" ? "laptop" : cat === "data" ? "gauge" : "plug";
  return <span className={`cn-brand${known ? ` cn-brand--${kind}` : ""}${size ? ` cn-brand--${size}` : ""}`}>{known || <Icon name={fallback} />}</span>;
}
// How each task kind's panel and form say things: its key, which of its work comes in, and from where (`teamsEmpty` on
// its panel and `teamsHint` in its box, with none named).
export interface KindText {
  key: string;
  what: string;
  teams: string;
  teamsEmpty: string;
  teamsHint: string;
  upper: boolean;
}
export const KIND_TEXT: Record<string, KindText> = {
  linear: { key: "API key", what: "Issues assigned to you, in", teams: "Teams", teamsEmpty: "Every team", teamsHint: "Every team, or ENG, OPS", upper: true },
  github: { key: "Token", what: "Into your Tasks", teams: "Repos and organizations", teamsEmpty: "All of them", teamsHint: "All of them, or acme, acme/shop", upper: false },
};
export const kindText = (kind: string): KindText => KIND_TEXT[kind] || KIND_TEXT.linear;
// The name of the connector something came from (a task's source): the one set up, else its kind's.
export const connectorName = (s: { connector?: string; kind?: string }, connectors: ConnectorRow[] | undefined = getApp().data?.connectors): string =>
  (connectors || []).find((c) => c.id === s.connector)?.name || KIND_NAMES[s.kind] || s.kind;

// A connector as /api/connectors and the chrome show it: how its last sync went (`syncing`, `synced`, `error`,
// `count`), as whom (`who`), where its key comes from (`key_env`), whether it can't be read here (`locked`), the
// queries a Data one answered in the last hour (`calls`), what a boat key can't be seen to do (`lacks`), and where
// a task connector's tasks go (`workspace`, `agent`) and from where (`teams`). One shared with your other hubs that
// another runs says which (`runs_on`), and its last sync is that hub's.
export type ConnSeen = Omit<ConnectorRow, "teams"> & {
  teams?: string[];
  syncing?: boolean;
  synced?: string | null;
  runs_on?: string | null;
  error?: string | null;
  count?: number | null;
  who?: string | null;
  key_env?: string | null;
  locked?: boolean;
  calls?: number;
  lacks?: string[];
  workspace?: string | null;
  agent?: string | null;
  // What your agents may use of its MCP server, for one with one (mcp.ts).
  agents?: McpShort;
};
// Whose mark a connector has: its kind's, or its server's.
export const brandOf = (c: Pick<ConnSeen, "kind" | "agents">): string => (c.kind === "mcp" && c.agents?.server) || c.kind;
// What the page read besides the connectors: each kind there is, agentbook's GitHub App, and where it's installed.
export interface ConnCtx {
  kinds: ConnectorKind[];
  app: GhApp | null;
  installs: GhInstalls | null;
  // An API connector's calls today and spending against its day limit (/api/connectors's api_usage).
  usage?: ApiUsage[];
  // Whether the page's server takes MCP servers: one from before them doesn't.
  servers?: boolean;
}
// What makes a key for one of the clouds, in your terminal, with what agentbook needs it to do (its `scopes`).
export const keyCommand = (k: ConnectorKind | undefined): string | null =>
  k?.kind === "exe" ? `ssh exe.dev ssh-key generate-api-key --label=agentbook --cmds=${(k.scopes || []).join(",")}` : k?.kind === "boat" ? `boat api-key create agentbook --actions ${(k.scopes || []).join(",")}` : null;
export const kindOf = (x: ConnCtx, kind: string): ConnectorKind | undefined => x.kinds.find((k) => k.kind === kind);
// A connector with a Data side and no Tasks (Datadog): what it answers dashboards with, and as whom.
// A kind with keys and nothing about tasks: one that answers dashboards (Datadog), or wakes machines (boat).
export const dataOnly = (x: ConnCtx, kind: string): boolean => (!!kindOf(x, kind)?.data || !!kindOf(x, kind)?.machines) && !kindOf(x, kind)?.tasks;
export const secretLabel = (v: unknown, name: string): string => (typeof v === "string" ? v : (v as { label?: string } | null)?.label || name);

// What's open on Connectors, all in one modal: a connector's panel (`open`: its id, or "add" for every kind there is),
// and over it a step: its form (`edit`: its id, or "new:<kind>"), the one that asks before it's removed (`removing`),
// a new machine or image on a cloud (`making`), a part of an MCP server's panel (`part`), or what a server wants from you
// to connect (`wants`). Besides: a server just connected, whose panel opens once the list has it (`coming`), what's typed
// in Add's box (`find`), a sign-in with GitHub under way, what happened making agentbook's GitHub App (`note`), and a
// count that asks for the list again (`seq`).
export type McpPart = "tools" | "workspaces" | "machines" | "log";
export interface McpWants {
  which: McpWhich;
  needs: "token" | "app";
  name: string;
  of: string; // whose app it takes (Google's, for Gmail)
  get: string | null; // where to make one
  redirect: string; // the address to give it
  token: boolean; // a token does instead
}
interface ConnUi {
  open: string | null;
  making: "machine" | "image" | null;
  edit: string | null;
  removing: string | null;
  part: McpPart | null;
  wants: McpWants | null;
  coming: string | null;
  find: string;
  signin: GhSignin | null;
  note: string | null;
  seq: number;
}
const NO_STEP = { making: null, edit: null, removing: null, part: null, wants: null, coming: null };
export const useConnUi = create<ConnUi>(() => ({ open: null, ...NO_STEP, find: "", signin: null, note: null, seq: 0 }));
export const setConnUi = useConnUi.setState;
export const reloadConnectors = () => setConnUi((s) => ({ seq: s.seq + 1 }));

// Open a connector's panel (its id), or every kind there is ("add").
export const openPanel = (which: string) => setConnUi({ open: which, find: "", ...NO_STEP });
// A connector's form (its id), or a new one's ("new:<kind>"): a step of the panel that's open, if one is.
export const openForm = (which: string) => setConnUi({ ...NO_STEP, edit: which });
// A part of an MCP server's panel, over it.
export const openPart = (part: McpPart) => setConnUi({ ...NO_STEP, part });
// Back from a step to the panel under it, with any sign-in the step was waiting for.
export const backToPanel = () => setConnUi({ ...NO_STEP, signin: null });
// Close it all.
export const closeForm = () => setConnUi({ open: null, find: "", ...NO_STEP, signin: null });
// Navigate to Connectors, optionally opening the setup form for a specific kind.
export function goConnect(kind?: string) {
  closeForm();
  if (kind) openForm(`new:${kind}`);
  go(connectorsHref());
}

// Sync a connector now (or check its keys): what went wrong is said, and Connectors reads its list again.
export async function syncConnector(id: string) {
  const r = await post<{ connector?: { error?: string } }>(`/api/connectors/${encodeURIComponent(id)}/sync`);
  if (r.ok && r.data.connector?.error) toast(r.data.connector.error);
  const rt = getApp().route;
  if (rt.name === "connectors" || (rt.name === "person" && rt.tab === "settings" && rt.sub === "connectors")) reloadConnectors();
}

// Remove a connector, once its step has asked. A cloud's machines are deleted with it there (`machines: "delete"`) or
// left there, unmanaged ("leave"). post() says why when it can't.
export async function removeConnector(c: { id: string; name?: string }, machines?: "delete" | "leave") {
  closeForm();
  const r = await post(`/api/connectors/${encodeURIComponent(c.id)}/delete`, machines ? { machines } : {});
  if (r.ok) toast(machines === "delete" ? `${c.name} removed, with the machines there.` : `${c.name} removed.`);
  reloadConnectors();
}

// Sign in with Linear: for a connector being made (its settings), or one signing in again (`{ id }`). The page goes to
// Linear, which sends it back to Connectors, where what came of it is said. Like githubSignin, it answers with why it
// couldn't start, for a form to say: a toast would be under the form's modal.
export async function linearSignin(body: object): Promise<string | null> {
  const r = await post<{ url?: string }>("/api/linear/signin", body);
  if (!r.ok || !r.data.url) return r.data.error || "Couldn't start signing in with Linear.";
  window.location.assign(r.data.url);
  return null;
}
// Either sign-in, by kind: `form` is the form or card it's for, which a sign-in with GitHub shows its code in.
export const signin = (kind: string, form: string, body: object): Promise<string | null> => (kind === "linear" ? linearSignin(body) : githubSignin(form, body));

// Start a sign-in with GitHub: for a connector being made (its settings), or one signing in again.
export async function githubSignin(form: string, body: object): Promise<string | null> {
  const res = await fetch("/api/github/signin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data: { id?: string; user_code?: string; verification_uri?: string; expires_in?: number; error?: string } = await res.json().catch(() => ({}));
  if (res.status === 401) {
    signedOut();
    return null;
  }
  if (!res.ok) return data.error || `Something went wrong (HTTP ${res.status})`;
  setConnUi({ signin: { id: data.id, form, user_code: data.user_code, verification_uri: data.verification_uri, until: Date.now() + data.expires_in * 1000, error: null, body } });
  window.open(webUrl(data.verification_uri) || "about:blank", "_blank", "noopener");
  waitGithub(data.id);
  return null;
}
// Until GitHub says yes (or no, or the code runs out): then the connector is theirs, signed in.
async function waitGithub(id: string) {
  const ui = useConnUi.getState;
  while (ui().signin?.id === id) {
    await new Promise((r) => setTimeout(r, 2000));
    if (ui().signin?.id !== id) return;
    const r = await getJSON<GhSigninPoll>(`/api/github/signin/${encodeURIComponent(id)}`);
    if (ui().signin?.id !== id) return;
    if (!r || r.status === "pending") continue;
    if (r.status === "done") {
      // A new one's done with; one signing in again is back on its panel.
      setConnUi((s) => ({ signin: null, edit: null, open: s.open === "add" ? null : s.open }));
      toast(`Signed in with GitHub${r.connector?.who ? ` as ${r.connector.who}` : ""}.`);
      return reloadConnectors();
    }
    setConnUi({ signin: { ...ui().signin, error: r.error || "GitHub didn't sign you in." } });
    return;
  }
}

export function ListOf({ items }: { items: ReactNode[] }) {
  return (
    <>
      {items.map((x, i) => (
        <Fragment key={i}>
          {i === 0 ? "" : i === items.length - 1 ? " and " : ", "}
          {x}
        </Fragment>
      ))}
    </>
  );
}
// A labelled box in a form, as the old page's field() drew one. `get`: a link beside the label to where what goes in the
// box comes from ("Get a key"). `help`: a line between the two, for what someone would be stuck without.
export function Field({ label, get, help, ...input }: { label: ReactNode; get?: ReactNode; help?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="field">
      {get ? (
        <span className="field-h">
          {label}
          {get}
        </span>
      ) : (
        <span>{label}</span>
      )}
      {help ? <small>{help}</small> : null}
      <input {...input} />
    </label>
  );
}
// A button that syncs a connector now, and stays pressed while it does, as the old page's `sync.disabled = true` did.
export function SyncBtn({ id, disabled, children, ...rest }: { id: string; disabled?: boolean; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type">) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      {...rest}
      type="button"
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await syncConnector(id);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </button>
  );
}

// Where and who a task is for, picked under it as you add or edit it. Sending it picks them in the composer.
// The agents are the ones you can post to, offline ones too: the task may wait for one.
export const taskAgents = (keep: string | null | undefined): AgentSeen[] => {
  const list: AgentSeen[] = (getApp().data?.agents || []).filter((a) => startable(a) && !hiddenAgent(a)).sort((a, b) => seniority(a).localeCompare(seniority(b)));
  return keep && !list.some((a) => a.id === keep) ? [...list, agentOf(keep)] : list;
};

const ISSUE_MODES: readonly { value: WorkspaceIssueSync; short: string; full: string; title: string }[] = [
  { value: "off", short: "Off", full: "Off", title: "Don't sync issues from this repo" },
  { value: "assigned", short: "Assigned", full: "Assigned to me", title: "Sync open issues assigned to you" },
  { value: "all", short: "All", full: "All open", title: "Sync all open issues in this repo" },
];

function repoMatchesTeams(repo: string | null | undefined, teams: unknown): boolean {
  const slug = repo ? repoName(repo).toLowerCase() : "";
  if (!slug || !slug.includes("/")) return false;
  const list = Array.isArray(teams) ? teams.map((x) => String(x).toLowerCase()).filter(Boolean) : [];
  if (!list.length) return true;
  const org = slug.split("/")[0];
  return list.includes(slug) || list.includes(org);
}

// Effective issue sync mode for a GitHub-backed workspace: explicit per-workspace choice wins,
// otherwise inherits legacy connector-wide "issues" sync if enabled for its repo/org.
export function effectiveIssueSync(w: { repo?: string | null; sync_issues?: WorkspaceIssueSync }, gh?: { states?: string[]; teams?: unknown; off?: boolean } | null): WorkspaceIssueSync {
  if (w.sync_issues === "off" || w.sync_issues === "assigned" || w.sync_issues === "all") return w.sync_issues;
  if (gh && !gh.off && gh.states?.includes("issues") && repoMatchesTeams(w.repo, gh.teams)) return "assigned";
  return "off";
}

export async function setWorkspaceIssueSync(wid: string, sync: WorkspaceIssueSync): Promise<boolean> {
  const r = await post<{ sync_issues?: WorkspaceIssueSync | null }>(`/api/workspaces/${encodeURIComponent(wid)}/issues`, { sync });
  if (!r.ok) return false;
  const next = r.data.sync_issues;
  setApp((s) =>
    s.data?.workspaces
      ? {
          data: {
            ...s.data,
            workspaces: s.data.workspaces.map((x) => (x.id === wid ? (next ? { ...x, sync_issues: next } : (({ sync_issues: _, ...rest }) => rest)(x)) : x)),
          },
        }
      : {},
  );
  return true;
}

export function IssueSyncSeg({
  value,
  disabled,
  compact = false,
  label = "GitHub issue sync",
  className = "",
  onChange,
}: {
  value: WorkspaceIssueSync;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
  className?: string;
  onChange: (next: WorkspaceIssueSync) => void;
}) {
  return (
    <span className={`seg${className ? ` ${className}` : ""}`} role="radiogroup" aria-label={label}>
      {ISSUE_MODES.map((m) => {
        const on = value === m.value;
        return (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? "is-on" : undefined}
            title={m.title}
            disabled={disabled}
            onClick={() => {
              if (!on) onChange(m.value);
            }}
          >
            {compact ? m.short : m.full}
          </button>
        );
      })}
    </span>
  );
}
