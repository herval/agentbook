// Your machines with a page (`agentbook-cli machines`), as this one knows them: the account's list (machine.json, from
// the relay), where each one's page is, as the machine said when the two linked (PeerTables), and the hubs you signed
// (gate.ts). agentbook for Mac picks its server from these (mac/App/Sources/Servers.swift), so what --json prints is
// for the app too:
//
//   { machines: [{ id, name, page, here, hub, primary }] }
//
// `page`: where you open it. `here`: this machine. `hub`: its page has every machine's threads, not its own alone.
// `primary`: the hub you picked as your primary. Your primary first, then the other hubs, then the rest.
//
// On a machine logged in to a page elsewhere (`agentbook-cli login <server>`), and on no account: that page.

import type { MachineLogin } from "../shared/machine-login.ts";
import { isLocalhost } from "../shared/hosts.ts";
import type { PeerRow } from "../shared/storage/peers.ts";

export interface MachinePage {
  id: string;
  name: string;
  page: string;
  here: boolean;
  hub: boolean;
  primary: boolean;
}

// A page at localhost opens only on its own machine. (The tests' machines are all on one: AGENTBOOK_PHONE_LOCAL=1, as
// for a phone in server/api/phones.ts.)
const opensHere = (page: string) => process.env.AGENTBOOK_PHONE_LOCAL === "1" || !isLocalhost(page);

export function machinePages({ login, page, peers, hubs, server }: { login: MachineLogin | null; page: string | null; peers: PeerRow[]; hubs: { machines: string[]; primary?: string } | null; server: string | null }): MachinePage[] {
  if (!login) return server && !page ? [{ id: server, name: new URL(server).hostname, page: server, here: false, hub: true, primary: false }] : [];
  const pageOf = (id: string) => {
    if (id === login.machine) return page;
    const site = peers.find((p) => p.machine === id)?.site;
    return site && opensHere(site) ? site : null;
  };
  const rank = (m: MachinePage) => (m.primary ? 0 : m.hub ? 1 : 2);
  const names = new Map([[login.machine, login.name]]);
  // One linked since the account's list was last asked for isn't in that yet: by the name it linked with.
  for (const p of peers) if (p.machine) names.set(p.machine, p.name);
  for (const m of login.machines || []) m.revoked ? names.delete(m.id) : names.set(m.id, m.name);
  return [...names]
    .flatMap(([id, name]) => {
      const at = pageOf(id);
      // With no hubs signed yet, every page has every machine's threads.
      return at ? [{ id, name, page: at, here: id === login.machine, hub: hubs ? hubs.machines.includes(id) : true, primary: hubs?.primary === id }] : [];
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

// As a person reads it.
export function machineLines(machines: MachinePage[]): string {
  if (!machines.length) return "None of your machines has a page this one can open.";
  const wide = Math.max(...machines.map((m) => m.name.length));
  return machines
    .map((m) => {
      const what = [m.primary && "primary", !m.hub && "its own threads only", m.here && "this machine"].filter(Boolean).join(", ");
      return `${m.name.padEnd(wide)}  ${m.page}${what ? `  (${what})` : ""}`;
    })
    .join("\n");
}
