// Your Vault on every one of your hubs (design/vault.md, design/hubs-and-spokes.md): a key added, replaced, noted or
// removed on one hub's page goes to the others, so an agent on any hub has it whichever hub's page you saved it on
// (a key an agent asked for is saved on the page you answered on). Never to a spoke: an agent there could read it.
//
// - What goes (vault.ts, share): this page's person's keys, their values opened, and the names removed lately. The
//   link between two machines of yours (iroh) is encrypted, and each hub seals the values with its own secret key as
//   it takes them (takeShared), the copy that changed later winning, name by name.
// - Sent soon after a key changes here, by your hand or as another hub told it, to each of your hubs linked to this
//   one; again only once something changed since that page last took it, or once it said hello again (it may have
//   restarted with an older copy). One that couldn't be reached gets it a minute later, three times, then as it's next
//   heard from. What was sent is remembered by a hash, so no value stays in memory here.

import crypto from "node:crypto";
import { canonical } from "../plugin/shared/signed.ts";
import type { PeerRow } from "../plugin/shared/storage/peers.ts";
import type { SharedVault } from "./vault.ts";

export const VAULT_PATH = "/api/cli/mesh/vault";

interface Deps {
  // Your other machines' pages, linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // Whether a machine is a hub, as the list this page's machine keeps says.
  isHub: (machine: string) => boolean;
  // What this page tells the others now (null while it isn't a hub, or keeps no vault).
  share: () => SharedVault | null;
  log: (line: string) => void;
}

export function createHubVault(d: Deps) {
  // The pages that take it: your other hubs' that have one, linked over iroh.
  const pages = () => d.peers().filter((r) => r.site && r.key && r.machine && d.isHub(r.machine));
  // What each page last took from this one (a hash of it), since this page started.
  const sent = new Map<string, string>();
  const busy = new Set<string>();
  const again = new Set<string>();
  const missed: Record<string, number> = {};
  async function sendTo(row: PeerRow): Promise<void> {
    const s = d.share();
    if (!s) return;
    const sig = crypto.createHash("sha256").update(canonical(s)).digest("base64url");
    if (sent.get(row.name) === sig) return;
    if (busy.has(row.name)) return void again.add(row.name);
    busy.add(row.name);
    try {
      const r = await d.fetch(row, VAULT_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s), signal: AbortSignal.timeout(30e3) });
      if (r.status >= 500) throw new Error(`its page answered ${r.status}`);
      delete missed[row.name];
      // Older code (404), or not a hub there yet (403, until the signed list reaches it): it goes again as a key next
      // changes here, or that page says hello.
      if (!r.ok) return void d.log(`vault: ${row.name}'s page didn't take this page's keys (${r.status})`);
      sent.set(row.name, sig);
    } catch (e) {
      const n = (missed[row.name] = (missed[row.name] || 0) + 1);
      d.log(`vault: couldn't send ${row.name}'s page this page's keys (${e.cause?.message || e.message}): ${n <= 3 ? "again in a minute" : "again once it's back"}`);
      if (n <= 3) soon(60e3);
    } finally {
      busy.delete(row.name);
      if (again.delete(row.name)) soon(0);
    }
  }
  // Sent once, soon (`ms`): a sooner send than the one due takes its place.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = 0;
  function soon(ms = 1000): void {
    if (timer && due <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    due = Date.now() + ms;
    timer = setTimeout(() => {
      timer = null;
      for (const row of pages()) void sendTo(row);
    }, ms);
    timer.unref?.();
  }
  // A page said hello again (it restarted, or linked anew): it gets the keys again, as it may not have them.
  const forget = (name?: string) => (name ? sent.delete(name) : sent.clear());
  return { sendTo, soon, forget };
}
