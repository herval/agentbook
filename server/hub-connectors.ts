// Your connectors on every one of your hubs (design/hubs-and-spokes.md): a GitHub, Linear or Datadog connector set up
// on one hub's page goes to the others, so each reads GitHub as you, answers your dashboards and closes your issues,
// and you set each one up once. Never to a spoke: an agent there could read its keys.
//
// - What goes (integrations/connectors.ts, share): this page's person's connectors, their settings and keys, those
//   removed lately, and which hub runs each (its lease). The keys go opened, over the iroh link between two machines of
//   yours, which is encrypted; each hub seals them with its own secret key as it takes them. A key named from a
//   machine's environment ("$LINEAR_API_KEY") stays on that machine.
// - Taken (takeShared): each one whose settings or keys changed there later than here, each kept from the copy that
//   changed it later; one removed there after it last changed here goes.
// - One hub runs each one's syncs and sign-in renewals, as its lease says, so they run once, not once a hub: the tasks
//   they bring travel as records do, and the new tokens a renewal gets come here as a change of its keys.
// - Sent soon after anything here changes (a connector, a lease renewed each minute), to each of your hubs linked to
//   this one; the keys again only once they changed since that page last took them, or once it said hello again.
//   One that couldn't be reached gets it a minute later, three times, then as it's next heard from.
// - An MCP server's sign-in found run out by a hub that doesn't renew it (integrations/mcp.ts): it asks the one that
//   does, which renews it and answers with the new keys. And each hub logs the calls it made, so a server's log is put
//   together from all of them as its owner looks at it.

import { canonical } from "../plugin/shared/signed.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { McpCall } from "../plugin/shared/mcp-servers.ts";
import type { Ref } from "./core/machines.ts";
import type { Shared } from "./integrations/connectors.ts";

// A call as another hub's log has it: its thread by its machine and its id there.
export type SentCall = Omit<McpCall, "post"> & { post: Ref | null };

export const CONNECTORS_PATH = "/api/cli/mesh/connectors";
export const RENEW_PATH = "/api/cli/mesh/connectors/renew";
export const CALLS_PATH = "/api/cli/mesh/connectors/calls";

interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // What this page tells the others now (null while it isn't a hub).
  share: () => Shared | null;
  log: (line: string) => void;
}

export function createHubConnectors(d: Deps) {
  // The pages that take them: your other hubs' that have one, linked over iroh.
  const pages = () => d.peers().filter((r) => r.site && r.key && r.machine && d.isHub(r.machine));
  // What of its connectors each page last took from this one (canonical), since this page started.
  const sent = new Map<string, string>();
  const busy = new Set<string>();
  const again = new Set<string>();
  const missed: Record<string, number> = {};
  async function sendTo(row: PeerRow): Promise<void> {
    const s = d.share();
    if (!s) return;
    if (busy.has(row.name)) return void again.add(row.name);
    busy.add(row.name);
    try {
      const sig = canonical(s.connectors);
      const body = JSON.stringify(sent.get(row.name) === sig ? { ...s, connectors: [] } : s);
      const r = await d.fetch(row, CONNECTORS_PATH, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30e3) });
      if (r.status >= 500) throw new Error(`its page answered ${r.status}`);
      delete missed[row.name];
      // Older code (404), or not a hub there yet (403, until the signed list reaches it): it's sent again as this page next changes something, or hears from it.
      if (!r.ok) return void d.log(`connectors: ${row.name}'s page didn't take this page's connectors (${r.status})`);
      sent.set(row.name, sig);
    } catch (e) {
      const n = (missed[row.name] = (missed[row.name] || 0) + 1);
      d.log(`connectors: couldn't send ${row.name}'s page this page's connectors (${e.cause?.message || e.message}): ${n <= 3 ? "again in a minute" : "again once it's back"}`);
      if (n <= 3) soon(60e3);
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon(0);
    }
  }
  // Sent once, soon (`ms`): a sooner send than the one due takes its place.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  function soon(ms = 2000): void {
    if (timer && due <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      for (const row of pages()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }
  const post = (row: PeerRow, path: string, body: unknown, ms: number) => d.fetch(row, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  // Ask the hub that runs a connector for its keys renewed, `keys_at` being this page's: the connector as that one has it
  // then. Throws when it can't be asked, or couldn't.
  async function renew(machine: string, id: string, keys_at: string | null): Promise<unknown> {
    const row = pages().find((r) => r.machine === machine);
    if (!row) throw new Error("not linked");
    const r = await post(row, RENEW_PATH, { id, keys_at }, 45e3);
    const b = (await r.json().catch(() => ({}))) as { connector?: unknown; error?: string };
    if (!r.ok) throw new Error(b.error || `HTTP ${r.status}`);
    return b.connector;
  }
  // What your other hubs' logs have of a connector: those that are on (`on`) and answer within `ms`.
  async function calls(id: string, on: (row: PeerRow) => boolean, ms = 4000): Promise<{ calls: SentCall[]; today: number }> {
    const got = await Promise.all(
      pages().filter(on).map(async (row) => {
        try {
          const r = await post(row, CALLS_PATH, { id }, ms);
          return r.ok ? ((await r.json()) as { calls?: SentCall[]; today?: number }) : null;
        } catch {
          return null;
        }
      }),
    );
    return { calls: got.flatMap((g) => (Array.isArray(g?.calls) ? g.calls : [])), today: got.reduce((n, g) => n + (Number(g?.today) || 0), 0) };
  }
  // A page said hello again (it restarted, or linked anew): it gets the keys again, as it may not have them.
  const forget = (name?: string) => (name ? sent.delete(name) : sent.clear());
  return { sendTo, soon, forget, renew, calls };
}
