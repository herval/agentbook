// An MCP server on Connectors (docs/connectors.md, "MCP servers"), as the page knows it: what agents may do there, which the
// page's server says (server/api/connect.ts) and its panel sets; and connecting one, or signing in to one again. Kept while
// the page is open, so each step of a panel opens with what's known.
import { useEffect } from "react";
import { create } from "zustand";
import { getJSON, post } from "../../lib/api.ts";
import { plural, webUrl } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import type { McpLog, McpSeen, McpShort } from "../../lib/types.ts";
import type { McpSwitch } from "../../../plugin/shared/mcp-servers.ts";
import type { RowState } from "../people/SetRows.tsx";
import { openForm, reloadConnectors, setConnUi } from "./connectors.tsx";
import type { McpWants } from "./connectors.tsx";

const at = (id: string) => `/api/connect/${encodeURIComponent(id)}`;

/* ---------- what's known of each ---------- */

const useSeen = create<Record<string, McpSeen>>(() => ({}));
// How many times each was set: an answer asked for before the last one says how it was, and isn't taken.
const turns = new Map<string, number>();

async function load(id: string, fresh = false) {
  const turn = turns.get(id) || 0;
  const r = await getJSON<{ server: McpSeen }>(`${at(id)}${fresh ? "?fresh=1" : ""}`).catch(() => null);
  if (!r?.server || (turns.get(id) || 0) !== turn) return;
  const was = useSeen.getState()[id];
  useSeen.setState({ [id]: r.server });
  // What its row counts came just now, or what's wrong with it did.
  if (was && (was.listed !== r.server.listed || was.error !== r.server.error || was.signed_out !== r.server.signed_out)) reloadConnectors();
}
// One, for its panel: as it was last seen, then as its server has its tools now. `stamp`: what changes when it does
// elsewhere (another tab, another of your hubs).
export function useMcp(id: string, stamp?: string | null): McpSeen | undefined {
  useEffect(() => void load(id).then(() => load(id, true)), [id, stamp]);
  return useSeen((s) => s[id]);
}
export const lookAgain = (id: string) => load(id, true);
// Its log, as it was last seen and then as it is now, for its panel's count and the log itself.
const useLogs = create<Record<string, McpLog | { error: string }>>(() => ({}));
export function useMcpLog(id: string): { log: McpLog | null; error: string } {
  useEffect(() => {
    void getJSON<McpLog>(`${at(id)}/log`)
      .catch(() => null)
      .then((r) => useLogs.setState((s) => ({ [id]: r || (s[id] && "calls" in s[id] ? s[id] : { error: "Couldn't load the log." }) })));
  }, [id]);
  const l = useLogs((s) => s[id]);
  return { log: l && "calls" in l ? l : null, error: l && "error" in l ? l.error : "" };
}

// One thing of it set: the page shows it at once (`now`), then as its server has it. post() says why it couldn't be.
async function set(id: string, body: object, now: (s: McpSeen) => McpSeen) {
  turns.set(id, (turns.get(id) || 0) + 1);
  const turn = turns.get(id);
  const was = useSeen.getState()[id];
  if (was) useSeen.setState({ [id]: now(was) });
  await post(at(id), body).catch(() => toast("Couldn't save: agentbook didn't answer."));
  if (turns.get(id) !== turn) return;
  await load(id);
  reloadConnectors();
}
export const setGroup = (id: string, group: "reads" | "changes", to: McpSwitch) => set(id, { [group]: to }, (s) => ({ ...s, [group]: to }));
export const setTool = (id: string, tool: string, to: McpSwitch) => set(id, { tool, to }, (s) => ({ ...s, tools: s.tools.map((t) => (t.name === tool ? { ...t, switch: to, apart: to !== (t.reads ? s.reads : s.changes) } : t)) }));
export const setWorkspace = (id: string, workspace: string, on: boolean) => set(id, { workspace, on }, (s) => ({ ...s, workspaces: s.workspaces.map((w) => (w.id === workspace ? { ...w, on } : w)) }));
export const setMachine = (id: string, machine: string, on: boolean) => set(id, { machine, on }, (s) => ({ ...s, machines: s.machines.map((m) => (m.id === machine ? { ...m, on } : m)) }));

// How it's doing in a word, for its row: how many of its tools agents may use, or what's wrong.
export function mcpState(a: McpShort | undefined): RowState {
  if (!a) return { text: "" };
  return wrongWith(a) || { text: !a.listed ? "Connected" : a.on ? `${plural(a.on, "tool")} on` : "All tools off" };
}
export const wrongWith = (a: Pick<McpShort, "signed_out" | "lacks" | "error">): RowState | null => (a.signed_out ? { text: "Signed out", tone: "sun" } : a.lacks ? { text: "Needs more access", tone: "sun" } : a.error ? { text: "Can't connect", tone: "bad" } : null);

/* ---------- connecting one ---------- */

// Which: one agentbook knows, an address, or one of yours to sign in to again.
export type McpWhich = { server: string } | { url: string } | { id: string };
interface Answer {
  connector?: { id: string; name: string; account: string | null };
  url?: string;
  kind?: string;
  needs?: "token" | "app";
  name?: string;
  of?: string;
  get?: string | null;
  redirect?: string;
  token?: boolean;
}
// Connect it, with what its form was given if it asked for anything: off to its company's page to sign in, or a form for
// what it wants from you, or its panel. -> what went wrong (`error`), for the screen that asked to say, or that the
// screen that asked is done (`away`): the browser is on its way to the company's page, or the panel to its place.
export async function connect(which: McpWhich, given: { token?: string; client_id?: string; client_secret?: string } = {}): Promise<{ error?: string; away?: true }> {
  const r = await post<Answer>("/api/connect", { ...which, ...given }, { quiet: true }).catch(() => null);
  if (!r) return { error: "agentbook didn't answer." };
  if (!r.ok) return { error: r.data.error || "agentbook couldn't connect." };
  const d = r.data;
  if (d.url) {
    const there = webUrl(d.url);
    if (!there) return { error: "That sign-in page has no web address." };
    window.location.assign(there);
    return { away: true };
  }
  if (d.needs) {
    setConnUi({ wants: { which, needs: d.needs, name: d.name, of: d.of || d.name, get: d.get || null, redirect: d.redirect || "", token: !!d.token } satisfies McpWants });
    return {};
  }
  // Linear and GitHub, by their servers' addresses: their own forms.
  if (d.kind) {
    openForm(`new:${d.kind}`);
    return {};
  }
  const c = d.connector;
  if (!c) return { error: "agentbook couldn't connect." };
  void load(c.id);
  setConnUi({ coming: c.id });
  reloadConnectors();
  toast("id" in which ? `Signed in to ${c.name}.` : `${c.name} connected${c.account ? ` as ${c.account}` : ""}.`);
  return { away: true };
}
// What was pressed to connect one can be pressed again: at once, or, on a screen that's done, once leaving would be over.
// It can be there still: Back from the company's page, or agentbook for Mac, which opens that page in the browser.
export const pressable = (r: { away?: true }, off: () => void): void => (r.away ? void setTimeout(off, 8000) : off());
// Its name changed. -> why it couldn't be.
export async function rename(id: string, name: string): Promise<string | null> {
  const r = await post(at(id), { name }, { quiet: true }).catch(() => null);
  if (!r?.ok) return r?.data.error || "Couldn't save: agentbook didn't answer.";
  turns.set(id, (turns.get(id) || 0) + 1);
  await load(id);
  reloadConnectors();
  return null;
}
