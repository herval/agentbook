// Your other machines, linked to this one (../mesh.ts): every machine on your account links to each other one whose
// page it reaches, by its certificate. Then each machine takes what you sign on the other's page, by itself
// (plugin/cli/page-keys.ts), or once you OK that page on its own (Sign, in Machines: keys.vouch).

import { createMesh, type MeshStatus, type Unlinked } from "../mesh.ts";
import { ACCOUNT, pageAts } from "../config.ts";
import { HOME } from "../../plugin/shared/home.ts";
import { machineName } from "../../plugin/shared/ids.ts";
import { accounts, blobs, commit, log, relay, state, storage, store } from "../core/state.ts";
import { idHere, ownMachine, recordHere, recordRef, refOf, sayFlowsBlocked, sayHubs, sayOwnMachine, sayPrimary, upgrade } from "../core/machines.ts";
import { purgeRecords } from "../purge.ts";
import { tidyApps } from "./app-data.ts";
import { createRecords, RECORDS_PATH } from "../records.ts";
import { bytesFor, startPageBytes } from "../page-bytes.ts";
import { CALLS_PATH, CONNECTORS_PATH, RENEW_PATH, createHubConnectors } from "../hub-connectors.ts";
import type { McpCall } from "../../plugin/shared/mcp-servers.ts";
import { sayHubAsk } from "./mcp-calls.ts";
import { PRESETS_PATH, createHubPresets } from "../hub-presets.ts";
import { VAULT_PATH, createHubVault } from "../hub-vault.ts";
import { createContactsCopy, CONTACTS_CHECK_PATH, CONTACTS_COPY_PATH, HANDOVER_PATH } from "../contacts-copy.ts";
import { createPrimary, PRIMARY_PATH, type PrimaryView } from "../primary.ts";
import { cloud, connectors, dashboards, mcp, search, secrets, vault } from "../core/services.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res, Viewer } from "../core/http.ts";
import { byName, deviceFor, ownerOf, viewerName } from "../core/refs.ts";
import { keysOf, sayIfSpoke, siteHere } from "../core/commands.ts";
import type { Answer, Reply, SignedBody } from "../core/types.ts";
import { deviceOf, logRefused } from "./cli.ts";
import { groupCame } from "./groups.ts";
import { emptied, forgetPipeline } from "./workspaces.ts";
import { firstAccountMade } from "./people.ts";
import { terminals } from "./terminals.ts";
import { meshChanged, PeerTables, type PeerRow } from "../../plugin/shared/storage/peers.ts";
import { BYTES_PATH, HUBS_PATH } from "../../plugin/shared/mesh-link.ts";
import { bookOf } from "../../plugin/shared/presets.ts";
import { canonical, hubsEnvelope, isHubsEnvelope, type HubList } from "../../plugin/shared/signed.ts";
import type { Device } from "../relay.ts";
import { pushLive } from "../core/services.ts";
import { fillAllAgents, foldersByAgent } from "./agents-on.ts";
import * as marks from "./marks.ts";
import { createProfile, PROFILE_FIELDS, PROFILE_PATH, type ProfileField } from "../profile.ts";
import { onPresenceKey, presence } from "./presence.ts";
import { onSite } from "./site-hooks.ts";
import { AccountTables } from "../storage/accounts.ts";
import { hasPicture, pictureBytes, prunePictures, savePicture } from "../avatars.ts";
import { allAgents } from "./agents.ts";
import type { SavedPipeline } from "../../plugin/shared/saved-pipelines.ts";
import type { Avatar, Workspace } from "../../plugin/shared/types.ts";
import { connection, quietly } from "./contacts-connection.ts";

const mesh = createMesh({
  storage,
  accounts,
  adopt: (id, old, as) => relay.adopt(id, old, as),
  ats: pageAts,
  home: HOME,
  account: ACCOUNT,
  adopted: firstAccountMade,
  dropped: (name) => void unlinkHere(name),
  hubs: { newest: newestHubs, take: takeHubs },
  log,
});

// Another machine of your account's says hello over iroh, with its certificate, signed with its key.
route("POST", "/api/cli/mesh/link", async (req, res) => {
  const text = (await readBody(req, true)).toString("utf8");
  const r = await mesh.linked(req.headers.authorization, text, (req.socket as { irohKey?: string }).irohKey);
  if ("error" in r) {
    logRefused(`mesh: link refused (${r.status}: ${r.error})`, req);
    return fail(res, r.status, r.error);
  }
  ok(res, r);
});

// A machine linked to this one asks for your passkeys here, for its own to take what you sign on this page.
route("GET", "/api/cli/mesh/site", (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const uid = ownerOf(D)?.id;
  if (!uid) return fail(res, 403, "That machine is nobody's here.");
  const r = mesh.site(D, uid);
  "error" in r ? fail(res, r.status, r.error) : ok(res, r);
});
// A machine of yours linked to this one, for its row in Machines: its page, whether this machine takes what you sign
// there (`takes`), whether it takes what you sign here (`signs`), whether they talk over iroh and how that goes now
// (`path`: direct, or through the relay), and, for one this machine sends nothing to, why (`why`). Null for one that
// isn't linked.
export function linkedOf(req: Viewer, name: string): { url: string | null; takes: boolean; signs: boolean; iroh: boolean; path: "direct" | "relay" | null; linked_at: string | null; why?: string } | null {
  const p = mesh.list().find((x) => x.name === name);
  if (!p) return null;
  const why = mesh.whyOf(name);
  const own = mesh.machine() ? deviceFor(req, mesh.machine()) : null;
  const D = deviceFor(req, name);
  const sitesOf = (M: Device | null) => (M && relay.infoOf(M)?.machine?.gate?.signed?.sites) || [];
  return { url: p.site, takes: !!p.site && sitesOf(own).some((x) => (x.machine ? x.machine === p.machine : x.origin === p.site)), signs: !!siteHere(sitesOf(D)), iroh: p.iroh, path: p.path, linked_at: mesh.linkedAt(name), ...(why ? { why } : {}) };
}
// Your account's machines this page isn't linked with yet, and why, for Machines.
export const notLinked = (): Unlinked[] => mesh.others();
// The names of the machines on your account, this one's too, as this page has them.
export const accountNames = (): Set<string> => new Set(mesh.machines().map((m) => machineName(m.name)));
// Why this machine isn't on iroh, when it should be (not installed), for Machines.
export const irohWhyHere = (): string | null => mesh.irohWhy();
// How this page's machine links your machines (the relay, iroh, and what wants a look), for Machines and the nav.
export const meshStatus = (): MeshStatus => mesh.status();
// Pages show what changed: the relay answered or didn't, or a link stopped trying.
meshChanged.on("status", () => pushLive());
meshChanged.on("changed", () => pushLive());
// A fresh certificate for this machine from the relay, now (the public site takes one of the last day: ./public-site.ts).
export const renewNow = (): Promise<void> => mesh.refresh();
// The page's address changed (movePage in main.ts).
export const pageMoved = (): Promise<void> => mesh.moved();
// Retry, on Machines: a fresh certificate from the relay, and a hello to each of your machines, now.
route("POST", "/api/mesh/retry", async (req, res) => {
  if (!req.user || req.user.id !== ACCOUNT?.person) return fail(res, 403, "Only this page's own person links its machines.");
  log(`mesh: trying again to link your machines, as @${viewerName(req)} said`);
  const s = await mesh.retry();
  ok(res, { status: s, not_linked: mesh.others() });
});
// Sign, in Machines: this machine takes what you sign on the page of `name`, a machine linked to it, from now on. Its gate
// takes that signed by a passkey of yours it keeps (428 with what to sign), or, from its own page, as it takes
// anything from it while it keeps none and its server is itself.
route("POST", "/api/mesh/:name/vouch", async (req, res, { params }) => {
  const own = mesh.machine() ? deviceFor(req, mesh.machine()) : null;
  if (!own) return fail(res, 409, "This page's own machine isn't connected to it as yours.");
  if (!relay.online(own)) return fail(res, 409, `${own.name} is offline.`);
  const site = await mesh.siteOf(params.name);
  if ("error" in site) return fail(res, site.status, site.error);
  const g = relay.infoOf(own)?.machine?.gate;
  const b = await readBody<SignedBody>(req).catch((): SignedBody => ({}));
  const { name, ...page } = site;
  const envelope = { v: 1, kind: "keys.vouch", machine: g?.signed?.machine ?? null, name, site: page, at: new Date().toISOString() };
  let vouch: { envelope: unknown; sig?: unknown } = { envelope };
  if (g?.signed?.keys?.length) {
    if (!b?.signed) return fail(res, 428, `${own.name} takes what's signed on ${name}'s page once your passkey signs that here.`, { sign: envelope, keys: keysOf(req.user.id) });
    const e = b.signed.envelope;
    const said = e?.site as Partial<typeof page> | undefined;
    if (e?.kind !== "keys.vouch" || said?.origin !== page.origin || said?.machine !== page.machine) return fail(res, 400, "That's signed for something else.");
    vouch = { envelope: e, sig: b.signed.sig };
  }
  const r = (await relay.command(own, "keys.vouch", { vouch }, { by: viewerName(req), wait: 20e3 })) as Answer;
  if (r?.error) return fail(res, r.status || 409, r.error);
  log(`mesh: ${own.name} takes what's signed on ${site.origin} (${site.keys.length} key${site.keys.length === 1 ? "" : "s"}), as @${viewerName(req)} said`);
  ok(res, { takes: site.origin, keys: site.keys.length });
});

// ---------- your hubs (design/hubs-and-spokes.md) ----------
// Every machine sends its threads to your hubs and to no other: each keeps the list you last signed (its gate), and
// this page hands it to its own machine, which checks it, and on to every machine linked to this one.

// This page's own machine, as connected here: the one whose name its daemon said.
function ownDevice(): Device | null {
  const name = mesh.machine();
  return name ? byName(relay.devices.values(), name) : null;
}
// What a machine's gate says of your hubs: the machines it sends to (ids on the relay), when you signed that list
// (null: the ones it sent to before there were hubs), and the list as you signed it. Null before it keeps any.
type GateHubs = { machines: string[]; at: string | null; list?: HubList };
// Only a list you signed counts: with none, your machines share as before there were hubs (threads only, every page).
const gateHubs = (D: Device | null): GateHubs | null => {
  const h = D ? (relay.infoOf(D)?.machine?.gate?.hubs as GateHubs | undefined) : null;
  return h?.list?.sig ? h : null;
};
// The newest list this page's machine keeps, signed, to hand on.
function newestHubs(): HubList | null {
  const h = gateHubs(ownDevice());
  return h?.list?.sig ? h.list : null;
}
// A list from another machine of yours, for this page's machine to take, as its gate checks it: signed only, since it
// comes to its machine as from its own page, which a machine that keeps no passkeys takes at its word. -> whether it
// took it. One at a time: two machines linking at once (this page to one, another to this page, as it starts) each
// hand on the same list, and handed on twice, its gate would refuse the second.
let hubsTaking: Promise<unknown> = Promise.resolve();
function takeHubs(list: HubList): Promise<boolean> {
  const p = hubsTaking.then(() => takeHubsNow(list));
  hubsTaking = p.catch(() => {});
  return p;
}
// When the newest list this page's machine took from here was signed: its own word of it (relay info) comes after.
let handed: string | null = null;
const tookHubs = (at: string) => void (!(Date.parse(handed || "") >= Date.parse(at)) && (handed = at));
async function takeHubsNow(list: HubList): Promise<boolean> {
  if (!list?.sig) return false;
  const D = ownDevice();
  // Every hello hands on the newest list its machine keeps, mostly the one this machine keeps too: that one's
  // nothing to take, and handed on, its gate would refuse it, and say so in its Activity each time a machine links.
  const kept = Math.max(Date.parse(gateHubs(D)?.at || "") || 0, Date.parse(handed || "") || 0);
  if (kept && !(Date.parse(list.envelope.at) > kept)) return false;
  if (!D || !relay.online(D)) return hubsWait(list, null);
  const keys = signsWith(D);
  const r = (await relay.command(D, "mesh.hubs", { list }, { wait: 15e3 })) as Answer;
  if (r?.error && /doesn't keep/.test(r.error)) return hubsWait(list, keys);
  if (r?.error && !/no newer/.test(r.error)) log(`mesh: ${D.name} didn't take your hubs: ${r.error}`);
  const took = !r?.error && !r?.queued;
  if (took) tookHubs(list.envelope.at);
  if (took) setTimeout(dropOthers, 1000).unref();
  return took;
}
// A list that came before this page's machine could take it: while it isn't connected here yet (as when it starts with
// its page, which links to your other machines first), or before it keeps your passkeys on the page the list was
// signed on (new to your account). Dropped, it would stay with no list, every machine its hub, until you signed
// another. The newest waits, in memory (a restart links again, and the list comes again), and goes to it once it could
// take it: it says hello, or the passkeys it keeps change (`keys`: as they were when it refused it; null: it wasn't
// here). Handed on to your other machines once it's taken, as one taken at once is. -> false: not taken yet.
let hubsWaiting: { list: HubList; keys: string | null } | null = null;
let hubsRetrying = false;
const signsWith = (D: Device): string => JSON.stringify(relay.infoOf(D)?.machine?.gate?.signed ?? null);
function hubsWait(list: HubList, keys: string | null): false {
  if (!hubsWaiting || Date.parse(list.envelope.at) > Date.parse(hubsWaiting.list.envelope.at)) hubsWaiting = { list, keys };
  return false;
}
async function hubsAgain(): Promise<void> {
  const w = hubsWaiting;
  const D = ownDevice();
  if (!w || hubsRetrying || !D || !relay.online(D) || (w.keys !== null && w.keys === signsWith(D))) return;
  hubsWaiting = null;
  hubsRetrying = true;
  try {
    if (!(await takeHubs(w.list))) return;
    log(`mesh: ${D.name} took the list of hubs you signed on ${w.list.envelope.at}, which came before it could`);
    mesh.spreadHubs(w.list);
  } finally {
    hubsRetrying = false;
    // Its keys may have changed while it checked this one, unheard here (hubsHeard came while this was going).
    if (hubsWaiting) void hubsAgain();
  }
}
// Your machines' roles, for Machines: each machine on your account (by its id on the relay, and its name), a hub or a
// spoke as this page's machine has them; with no list yet, every machine with a page is a hub, as before there were
// hubs. `signed`: when you signed the list (null: you haven't yet). `here`: this page's own machine's role. `can`: you
// change them here (on a hub's page only: a spoke's page hands nothing on that the others would take).
export interface HubsView {
  signed: string | null;
  here: "hub" | "spoke";
  can: boolean;
  machines: { id: string; name: string; hub: boolean; page: boolean }[];
  // Your primary hub (server/primary.ts): the one you picked, and the one acting as primary now. Null with no list.
  primary: PrimaryView | null;
}
// Set once the primary is made, below.
let primaryView: () => PrimaryView | null = () => null;
export function hubsView(): HubsView | null {
  const self = mesh.self();
  if (!self) return null;
  const h = gateHubs(ownDevice());
  const peers = storage.use(PeerTables);
  const page = (id: string) => id === self || !!peers.byMachine(id)?.site;
  const all = [{ id: self, name: mesh.machine() || "this machine" }, ...mesh.machines().filter((m) => m.id !== self).map((m) => ({ id: m.id, name: peers.byMachine(m.id)?.name || m.name }))];
  const machines = all.map((m) => ({ ...m, page: page(m.id), hub: h ? h.machines.includes(m.id) : page(m.id) }));
  const here = machines[0].hub ? "hub" : "spoke";
  return { signed: h?.at || null, here, can: here === "hub", machines, primary: h ? primaryView() : null };
}
// This page's own machine, for what belongs to it (core/machines.ts); what was made before records had machines says
// whose it is, once its machine says hello here (its id known).
sayOwnMachine(() => ({ id: mesh.self(), name: mesh.machine() }));
sayHubs(() => gateHubs(ownDevice())?.machines || null);
let upgraded = false;
meshChanged.on("hello", (name: string) => {
  if (name && name === mesh.machine()) void hubsAgain();
  if (upgraded || !name || name !== mesh.machine() || !mesh.self()) return;
  upgraded = true;
  upgrade();
});
// Whether this page's machine is a spoke, by a list it keeps (with none, it's as before there were hubs: not one).
const spokeHere = (): boolean => !!gateHubs(ownDevice()) && hubsView()?.here === "spoke";
sayIfSpoke(spokeHere);
// This page's machine became a spoke: every other machine's threads this page kept go, with their work and the bytes
// only they sent (as deleting a machine's data does: relay.destroy), so its disk has nothing but its own. Each one
// stays linked and listed in Machines, and has nothing more sent here (they send only to hubs). -> how many went.
function dropOthers(): number {
  if (!spokeHere()) return 0;
  const gone: string[] = [];
  const posts = new Set<string>();
  const agents = new Set<string>();
  for (const row of storage.use(PeerTables).list()) {
    const d = accounts.deviceFor({ name: row.name });
    if (!d) continue;
    const went = relay.destroy(d.id);
    for (const p of went.posts) posts.add(p);
    for (const a of went.agents) agents.add(a);
    terminals.forget(d.id);
    search.dropDevice(d.id);
    gone.push(d.id);
  }
  const bytes = blobs.forgetDevices(gone);
  // And every record that belongs to another machine (core/machines.ts), with the links to the threads that went.
  const self = ownMachine();
  const records = purgeRecords({ store, keep: (m) => m === null || m === self, posts, agents });
  const shared = connectors.dropShared(self);
  const keys = ACCOUNT?.person && vault.ready ? vault.dropShared(ACCOUNT.person, self) : 0;
  search.rebuildServerScope();
  dashboards.tidyAll(store.state.pages);
  tidyApps();
  const what = [gone.length && `${gone.length} other machine${gone.length === 1 ? "" : "s"}' threads`, bytes && `${bytes} file${bytes === 1 ? "" : "s"} only they sent`, shared && `${shared} connector${shared === 1 ? "" : "s"} your hubs sent`, keys && `${keys} Vault key${keys === 1 ? "" : "s"} your hubs sent`, ...Object.entries(records).filter(([, n]) => n).map(([k, n]) => `${n} of their ${k}`)].filter(Boolean);
  if (what.length) log(`mesh: this page's machine is a spoke now, so it dropped ${what.join(", ")}`);
  pushLive();
  return gone.length;
}
// ---------- records, page to page (server/records.ts) ----------
// Only once you've signed which machines are hubs: until then no record leaves the page it's on, as before.
const listedHubs = () => gateHubs(ownDevice())?.machines || null;
const isHub = (m: string) => !!listedHubs()?.includes(m);
export const historyPath = "/api/cli/mesh/flow-runs";
export function readsHistory(name: string) {
  const row = mesh.get(name);
  return row?.site && row.key && row.machine && isHub(row.machine);
}
export async function requestHistory(name: string, body: object) {
  const row = mesh.get(name);
  if (!row?.site || !row.key || !row.machine || !isHub(ownMachine())) return;
  const response = await mesh.peerFetch(row, historyPath, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10e3),
  });
  if (response.ok && mesh.get(name)?.key === row.key && isHub(ownMachine())) return response.json();
}
// A task from Linear or GitHub ticked or unticked on another page of yours: its issue closes (or opens again) from
// this one, the hub that runs its connector (or the page it's on, for one that isn't shared), as ticking it here does.
// Not at once: a page that has its connector too closes it itself, and that comes here soon after, closed, so this one
// does nothing (it does only what the task is now and its issue isn't: connectors.ts, ticked). Only what a person or an
// agent did: a task a sync ticked (its issue done there, or no longer yours) isn't closed from here.
const TICKED_THERE_MS = Number(process.env.AGENTBOOK_TICKED_THERE_MS || 20e3);
function tickedThere(id: string) {
  const t = state.tasks[id];
  if (!t?.source || t.source.gone || (t.done ? t.done_by === "sync" : !t.source.closed) || !connectors.runs(t.source.connector)) return;
  setTimeout(() => {
    const now = state.tasks[id];
    if (now?.source && now.done === t.done && now.done_by !== "sync") void connectors.ticked(id);
  }, TICKED_THERE_MS).unref?.();
}
// What another page of yours deleted for good: this one can know more of your machines, and more pipelines.
const deleted = (kind: string, was: { id: string }) => {
  if (kind === "pipelines") forgetPipeline(was as SavedPipeline);
  if (kind === "workspaces") emptied(was as Workspace, forgetPipeline);
};
const records = createRecords({ peers: () => storage.use(PeerTables).list(), fetch: (row, p, init) => mesh.peerFetch(row, p, init), isHub, listed: () => !!listedHubs(), marked: marks.took, taken: (kind, id) => kind === "tasks" && tickedThere(id), deleted });
sayFlowsBlocked(records.flowsBlocked);
// Agents are held to what they're on (core/acting.ts, as main.ts says) once every hub keeps those lists. What came
// meanwhile from one that didn't fills them first.
export const agentsKept = () => {
  if (!records.agentsKept()) return false;
  fillAllAgents({ again: true });
  foldersByAgent();
  return true;
};
// Whether marks travel (api/marks.ts, started by main.ts): once you've signed which machines are hubs, as records.
export const hubsListed = () => !!listedHubs();
// What changed while this page was off, and to pages linked since.
setTimeout(() => records.soon(0), 5000).unref();
meshChanged.on("changed", () => records.soon());
// This page's machine said something of itself (relay info, server/main.ts): a list you signed newly kept there, so
// records start going, or go to the hubs it adds.
let hubsAt: string | null = null;
export function hubsHeard(D: Device): void {
  if (!D || D.id !== ownDevice()?.id) return;
  void hubsAgain();
  const at = gateHubs(D)?.at || null;
  if (at === hubsAt) return;
  hubsAt = at;
  if (!at) return;
  marks.before();
  records.soon(1000);
  hubConnectors.soon(1000);
  hubPresets.soon(1000);
  contactsCopy.soon(1000);
  // Another list may pick another primary.
  primary.tick();
  connection.checkSoon();
}
// ---------- connectors, hub to hub (server/hub-connectors.ts) ----------
// Once you've signed which machines are hubs, and only between them.
const hubConnectors = createHubConnectors({ peers: () => storage.use(PeerTables).list(), fetch: (row, p, init) => mesh.peerFetch(row, p, init), isHub, share: () => connectors.share(), log });
// Once the modules are all loaded (connectors is made in core/services.ts, which loads this one on the way).
setImmediate(() =>
  connectors.hubs({
    self: () => {
      const m = ownMachine();
      return m && isHub(m) ? m : null;
    },
    others: () => storage.use(PeerTables).list().filter((r) => r.site && r.machine && r.machine !== ownMachine() && isHub(r.machine)).length,
    isHub,
    nameOf: (m) => storage.use(PeerTables).byMachine(m)?.name || null,
    person: () => ACCOUNT?.person || null,
    told: () => hubConnectors.soon(),
    primary: () => primary.acting(),
    renew: (machine, id, keys_at) => hubConnectors.renew(machine, id, keys_at),
  }),
);
setTimeout(() => hubConnectors.soon(0), 5000).unref();
meshChanged.on("changed", () => hubConnectors.soon());
meshChanged.on("hello", () => {
  hubConnectors.forget();
  hubConnectors.soon();
});
// Another hub of yours sends this one your connectors, and who runs each.
route("POST", CONNECTORS_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return fail(res, 403, "Only another page of yours linked to this one sends it connectors.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  if (!isHub(row.machine)) return fail(res, 403, "Only one of your hubs sends connectors: a spoke's are its own.");
  const r = connectors.takeShared(await readBody(req).catch(() => null), row.name);
  "error" in r ? fail(res, r.status, r.error) : ok(res, r);
});
// Another hub of yours found an MCP server's sign-in run out, and this one renews it: it answers with the new keys.
route("POST", RENEW_PATH, async (req, res) => {
  const row = ownPage(req, res);
  if (!row) return;
  if (!isHub(row.machine)) return fail(res, 403, "Only one of your hubs asks for a connector's keys.");
  const b = await readBody<{ id?: unknown; keys_at?: unknown }>(req);
  try {
    ok(res, { connector: await connectors.renewFor(str(b.id, 100), b.keys_at ? str(b.keys_at, 40) : null) });
  } catch (e) {
    fail(res, e.status || 502, e.message);
  }
});
// And what this page's log has of one, for that hub's page.
route("POST", CALLS_PATH, async (req, res) => {
  const row = ownPage(req, res);
  if (!row) return;
  if (!isHub(row.machine)) return fail(res, 403, "Only one of your hubs asks for a connector's log.");
  const b = await readBody<{ id?: unknown }>(req);
  const { calls, today } = mcp.calls(ACCOUNT.person, str(b.id, 100));
  ok(res, { calls: calls.map((c) => ({ ...c, post: refOf(c.post) })), today });
});
// Whether a machine linked to this page is on.
const isOn = (row: Pick<PeerRow, "name">) => ((D) => !!D && relay.online(D))(byName(relay.devices.values(), row.name));
// A server's calls from every one of your hubs that's on, newest first, for its log.
export async function callsEverywhere(uid: string, id: string): Promise<{ calls: McpCall[]; today: number }> {
  const mine = mcp.calls(uid, id);
  if (uid !== ACCOUNT?.person || !listedHubs()) return mine;
  const theirs = await hubConnectors.calls(id, isOn);
  const calls = [...mine.calls, ...theirs.calls.map((c) => ({ ...c, post: idHere(c.post) }))].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
  return { calls, today: mine.today + theirs.today };
}
// A spoke's page asks one of your hubs for its agents (mcp-calls.ts): the one acting as your primary, or else another that's
// on. One hub only: a call sent to two could run twice.
sayHubAsk(async (what, body, ms) => {
  const acting = primary.acting();
  const rows = storage.use(PeerTables).list().filter((r) => r.site && r.key && r.machine && isHub(r.machine));
  const row = rows.find((r) => r.machine === acting && isOn(r)) || rows.find(isOn) || rows.find((r) => r.machine === acting) || rows[0];
  if (!row) return { error: "This machine is a spoke, and isn't linked to a hub.", status: 503 };
  try {
    const r = await mesh.peerFetch(row, `/api/cli/ask/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    const b = (await r.json().catch(() => ({}))) as Reply;
    return r.ok ? b : { error: b.error || `${row.name}'s page answered ${r.status}`, status: r.status };
  } catch (e) {
    return { error: `Couldn't reach ${row.name}: ${e.cause?.message || e.message}`, status: 503 };
  }
});

// ---------- your composer's presets, hub to hub (server/hub-presets.ts) ----------
// Once you've signed which machines are hubs, and only between them, as connectors go: this page's person's.
const hubPresets = createHubPresets({
  peers: () => storage.use(PeerTables).list(),
  fetch: (row, p, init) => mesh.peerFetch(row, p, init),
  isHub,
  book: () => {
    const m = ownMachine();
    return m && isHub(m) && ACCOUNT?.person ? bookOf(state.prefs?.[ACCOUNT.person]) : null;
  },
  merge: (theirs) => void commit({ t: "preset.merge", user: ACCOUNT.person, ...theirs }),
  names: { refOf, idHere, recordRef, recordHere },
  log,
});
store.onChange((op) => op.t.startsWith("preset.") && hubPresets.soon());
setTimeout(() => hubPresets.soon(0), 5000).unref();
meshChanged.on("changed", () => hubPresets.soon());
meshChanged.on("hello", (name: string) => {
  hubPresets.forget(name);
  hubPresets.soon();
});
// Another hub of yours sends this one your presets.
route("POST", PRESETS_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return fail(res, 403, "Only another page of yours linked to this one sends it presets.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  if (!isHub(row.machine)) return fail(res, 403, "Only one of your hubs sends presets: a spoke's are its own.");
  const r = hubPresets.take(await readBody(req).catch(() => null), row.name);
  if (!r) return fail(res, 409, "This page's machine isn't one of your hubs: presets go to hubs only.");
  if (r.took) log(`presets: took your presets from ${row.name}'s page`);
  ok(res, r);
});

// ---------- your Vault, hub to hub (server/hub-vault.ts) ----------
// Once you've signed which machines are hubs, and only between them, as connectors go: this page's person's keys.
const vaultShare = () => {
  const m = ownMachine();
  return m && isHub(m) && ACCOUNT?.person && vault.ready ? vault.share(ACCOUNT.person, m, (id) => recordRef("workspaces", id)) : null;
};
const hubVault = createHubVault({ peers: () => storage.use(PeerTables).list(), fetch: (row, p, init) => mesh.peerFetch(row, p, init), isHub, share: vaultShare, log });
// Once the modules are all loaded, as connectors' are (vault is made in core/services.ts, which loads this one).
setImmediate(() => vault.onChange(() => hubVault.soon()));
setTimeout(() => hubVault.soon(0), 5000).unref();
meshChanged.on("changed", () => hubVault.soon());
meshChanged.on("hello", (name: string) => {
  hubVault.forget(name);
  hubVault.soon();
});
// Another hub of yours sends this one your keys: each kept here sealed with this page's secret key, and its
// machines told, so agentbook-cli drops what it held and the next command has the new one.
route("POST", VAULT_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return fail(res, 403, "Only another page of yours linked to this one sends it keys.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  if (!isHub(row.machine)) return fail(res, 403, "Only one of your hubs sends keys: a spoke's page keeps none.");
  const self = ownMachine();
  if (!self || !isHub(self)) return fail(res, 409, "This page's machine isn't one of your hubs: keys go to hubs only.");
  if (!vault.ready) return fail(res, 503, vault.problem || "This page keeps no vault: it has no secret key.");
  const body = await readBody(req).catch(() => null);
  const took = vault.takeShared(ACCOUNT.person, body, { from: row.name, machine: row.machine, here: (ref) => recordHere("workspaces", ref) });
  if (took.length) for (const M of relay.devices.values()) if (ownerOf(M)?.id === ACCOUNT.person) relay.nudge(M);
  ok(res, { took: took.length });
});

// ---------- your contacts connection, from its home to every hub (server/contacts-copy.ts) ----------
// Once you've signed which machines are hubs, and only to them. Without a list, any machine of yours takes the
// connection once the one it ran on is gone, as before; with one, your primary hub runs it (below).
const contactsCopy = createContactsCopy({
  people: connection.people,
  accounts,
  contacts: () => state.contacts || {},
  commit,
  quietly,
  account: () => ACCOUNT,
  connection,
  secrets: () => secrets,
  meta: { get: (k) => store.tables.meta(k), set: (k, v) => store.tables.setMeta(k, v) },
  self: ownMachine,
  peers: () => storage.use(PeerTables).list(),
  fetch: (row, p, init) => mesh.peerFetch(row, p, init),
  isHub,
  presence,
  sealed: { rows: () => onSite.sealedRows(), take: (rows) => onSite.takeSealed(rows) },
  changed: pushLive,
  log,
});
onPresenceKey.push(() => contactsCopy.soon());
// ---------- your primary hub (server/primary.ts) ----------
// The hub that runs your contacts connection, your connectors' syncs and the background reads of your pull requests;
// while the one you picked is offline, another hub acts as primary.
const primary = createPrimary({
  self: ownMachine,
  list: () => {
    const h = gateHubs(ownDevice());
    return h ? { hubs: h.machines, primary: h.list?.envelope.primary || null } : null;
  },
  contactsHome: () => connection.home(),
  peers: () => storage.use(PeerTables).list(),
  fetch: (row, p, init) => mesh.peerFetch(row, p, init),
  meta: { get: (k) => store.tables.meta(k), set: (k, v) => store.tables.setMeta(k, v) },
  changed: (acting, was) => {
    const name = (m: string | null) => (!m ? "no machine" : m === ownMachine() ? "this machine" : storage.use(PeerTables).byMachine(m)?.name || m);
    log(`primary: ${name(acting)} acts as your primary now${was ? `, not ${name(was)}` : ""}`);
    connection.checkSoon();
    pushLive();
  },
  log,
});
primaryView = () => primary.view();
sayPrimary(() => primary.here());
primary.start();
meshChanged.on("hello", () => primary.announce());
// Another hub of yours says who it knows acts as primary: this one answers with who it knows.
route("POST", PRIMARY_PATH, async (req, res) => {
  if (!ownPage(req, res)) return;
  const b = await readBody<{ lease?: unknown }>(req).catch((): { lease?: unknown } => ({}));
  if (b.lease) primary.take(b.lease);
  ok(res, { lease: primary.lease() });
});
connection.takeover({
  listed: () => !!listedHubs(),
  primaryHere: () => primary.here(),
  kept: () => contactsCopy.kept(),
  sent: () => contactsCopy.sent(),
  handOverFrom: (home) => contactsCopy.handOverFrom(home),
  tookFrom: (home) => contactsCopy.tookFrom(home),
});
connection.onUp(() => contactsCopy.soon(1000));
store.onChange((op) => op.t === "contact" && contactsCopy.soon());
// What came through the connection changes your people's tables, not ops: looked at every couple of minutes, and sent
// only once something did.
setInterval(() => contactsCopy.soon(0), 120e3).unref();
meshChanged.on("changed", () => contactsCopy.soon());
meshChanged.on("hello", () => {
  contactsCopy.forget();
  contactsCopy.soon();
});
// Your page's own machines only: another machine of this page's person's, linked to this one.
function ownPage(req: Req, res: Res): PeerRow | null {
  const D = deviceOf(req, res);
  if (!D) return null;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return void fail(res, 403, "Only another page of yours linked to this one asks this."), null;
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return void fail(res, 403, "That machine isn't this page's person's."), null;
  return row;
}
// The home sends this hub a copy of your contacts connection.
route("POST", CONTACTS_COPY_PATH, async (req, res) => {
  const row = ownPage(req, res);
  if (!row) return;
  const self = ownMachine();
  if (!self || !isHub(self)) return fail(res, 403, "Only your hubs keep a copy of your contacts connection: this machine isn't one.");
  if (connection.status().state === "up") return fail(res, 409, "Your contacts connection runs on this machine.");
  if (connection.home() !== row.machine) {
    connection.checkSoon();
    return fail(res, 409, `This page hasn't heard that ${row.name} runs your contacts connection: asking the relay now.`);
  }
  const r = contactsCopy.take(await readBody(req).catch(() => null), row.machine!);
  if ("error" in r) return fail(res, r.status, r.error);
  // This machine, your primary, has what it needs to run your contacts connection now.
  if (primary.here()) connection.checkSoon();
  ok(res, r);
});
// A hub you're moving your contacts connection to asks its home for it: the connection stops here, and the hub gets
// everything it left.
route("POST", HANDOVER_PATH, async (req, res) => {
  const row = ownPage(req, res);
  if (!row) return;
  if (primary.acting() !== row.machine) {
    primary.announce();
    return fail(res, 409, `This page doesn't know ${row.name} as your primary: only your primary takes your contacts connection.`);
  }
  if (connection.status().state !== "up") return fail(res, 409, "Your contacts connection doesn't run on this machine.");
  try {
    ok(res, { copy: await contactsCopy.handOver() });
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});
// Another machine of yours runs your contacts connection now: this page asks the relay again, and stops its own.
route("POST", CONTACTS_CHECK_PATH, (req, res) => {
  if (!ownPage(req, res)) return;
  connection.checkSoon();
  ok(res, {});
});

// Another page of yours sends this one records: taken from a hub's whatever machine they're of, from any other page
// its own machine's only. With no list signed here yet, none: the sender tries again later, once one is.
route("POST", RECORDS_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return fail(res, 403, "Only another page of yours linked to this one sends it records.");
  if (!listedHubs()) return fail(res, 409, "This page's machine keeps no list of hubs you signed yet: records travel once it does.");
  const b = await readBody<{ records?: unknown; kinds?: unknown }>(req).catch((): { records?: unknown; kinds?: unknown } => ({}));
  records.heard(row.name, b.kinds);
  ok(res, { took: records.take(b.records, { machine: row.machine, hub: isHub(row.machine), kinds: b.kinds }), kinds: records.kinds });
});

// ---------- your profile, page to page (server/profile.ts) ----------
// To every page linked to this one, a spoke's too, hubs listed or not: it's the same person on all of them.
const profile = createProfile({
  person: () => ACCOUNT?.person || null,
  profileOf: (uid) => {
    const u = storage.use(AccountTables).userById(uid);
    return u && !u.deleted ? { display_name: u.display_name, bio: u.bio, avatar: accounts.byId(uid)?.avatar || null, theme: state.prefs?.[uid]?.theme, invisible: state.prefs?.[uid]?.invisible } : null;
  },
  setProfile: (uid, p) => {
    if (p.display_name != null || p.bio != null) accounts.updateProfile(uid, { display_name: p.display_name, bio: p.bio });
    if (p.avatar !== undefined) accounts.setAvatar(uid, p.avatar);
    if (p.theme !== undefined) commit({ t: "prefs.set", user: uid, theme: p.theme });
    if (p.invisible !== undefined) commit({ t: "prefs.set", user: uid, invisible: p.invisible });
  },
  peers: () => storage.use(PeerTables).list(),
  fetch: (row, p, init) => mesh.peerFetch(row, p, init),
  meta: { get: (k) => store.tables.meta(k), set: (k, v) => store.tables.setMeta(k, v) },
  pictures: { has: hasPicture, read: pictureBytes, save: savePicture },
  took: (fields) => {
    if (fields.includes("avatar")) prunePictures(allAgents());
    if (fields.some((f) => f !== "theme" && f !== "invisible")) connection.profileChanged();
    if (fields.includes("invisible")) presence.hid(ACCOUNT!.person);
    pushLive();
  },
  log,
});
// You changed your name, bio, picture, theme or Invisible on this page (api/people.ts).
export const profileEdited = (fields: ProfileField[]) => profile.edited(fields);
// What changed while this page was off, to pages linked since, and to one whose machine is back (with newer code,
// maybe, that takes it now).
setTimeout(() => profile.soon(0), 5000).unref();
meshChanged.on("changed", () => profile.soon());
meshChanged.on("hello", (name: string) => profile.hello(name));
// Another page of yours sends this one your profile, as it is there.
route("POST", PROFILE_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const row = mesh.get(D.name);
  if (!row?.machine || !row.site) return fail(res, 403, "Only another page of yours linked to this one sends it your profile.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  const r = profile.take(await readBody(req).catch(() => null), row.name);
  "error" in r ? fail(res, r.status, r.error) : ok(res, { ...r, knows: PROFILE_FIELDS });
});

// ---------- pictures, page to page ----------
// A picture this page keeps (an agent's or yours, by its hash and type), for another page of yours that hasn't its
// bytes (api/marks.ts).
const PICTURE_PATH = "/api/cli/mesh/picture";
route("POST", PICTURE_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  if (!mesh.get(D.name)?.machine) return fail(res, 403, "Only another machine of yours linked to this one asks it for a picture.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  const b = await readBody<{ image?: unknown; type?: unknown }>(req).catch((): { image?: unknown; type?: unknown } => ({}));
  const buf = pictureBytes({ image: String(b.image || ""), type: String(b.type || "") });
  if (!buf) return fail(res, 404, "This page doesn't have that picture.");
  ok(res, { picture: buf.toString("base64") });
});
// A picture's bytes from your other pages, each asked in turn. -> them, or null when none has them.
export async function pictureFromPages(pic: Avatar): Promise<Buffer | null> {
  for (const row of storage.use(PeerTables).list().filter((r) => r.site && r.key && r.machine)) {
    try {
      const r = await mesh.peerFetch(row, PICTURE_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: pic.image, type: pic.type }), signal: AbortSignal.timeout(30e3) });
      const got = r.ok ? ((await r.json()) as { picture?: unknown }).picture : null;
      if (typeof got === "string") return Buffer.from(got, "base64");
    } catch {}
  }
  return null;
}

// ---------- an artifact's files, a doc's and a group's, page to page (server/page-bytes.ts) ----------
startPageBytes({ peers: () => storage.use(PeerTables).list(), fetch: (row, p, init) => mesh.peerFetch(row, p, init), isHub, online: (name) => ((D) => !!D && relay.online(D))(byName(relay.devices.values(), name)), came: (kind, id) => (kind === "groups" ? groupCame(id) : search.hearServer(kind === "pages" ? { t: "page.bytes", pid: id } : { t: "note.bytes", nid: id })) });
route("POST", BYTES_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  const machine = mesh.get(D.name)?.machine;
  if (!machine) return fail(res, 403, "Only your own linked machines get files.");
  if (!ACCOUNT?.person || ownerOf(D)?.id !== ACCOUNT.person) return fail(res, 403, "That machine isn't this page's person's.");
  const b = await readBody<{ sha?: unknown }>(req).catch((): { sha?: unknown } => ({}));
  const buf = bytesFor(machine, String(b.sha || ""));
  if (!buf) return fail(res, 404, "This page doesn't have that file.", { lacks: true });
  res.writeHead(200, { "content-type": "application/octet-stream", "content-length": buf.length, "cache-control": "no-store" });
  res.end(buf);
});

// Another machine of yours hands this page your hubs, over iroh: this page's machine takes them if they're newer and
// you signed them, and tells the rest.
route("POST", HUBS_PATH, async (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  if (!mesh.get(D.name)) return fail(res, 403, "Only a machine linked to this one hands it your hubs.");
  const b = await readBody<{ list?: HubList }>(req).catch((): { list?: HubList } => ({}));
  if (!isHubsEnvelope(b?.list?.envelope)) return fail(res, 400, "That isn't a list of hubs.");
  ok(res, { took: await mesh.hubsIn(b.list, D.name) });
});
// Which of your machines are hubs (`hubs`: their ids on the relay), signed once by your passkey for all of them. This
// page's machine takes it first (428 with what to sign, when it keeps your passkeys), then every machine linked to it.
// Only on a hub's page: a spoke's page has none of the others' threads, nor do they take what it hands them unsigned.
route("POST", "/api/mesh/hubs", async (req, res) => {
  if (!req.user || req.user.id !== ACCOUNT?.person) return fail(res, 403, "Only this page's own person says which of their machines are hubs.");
  const b = await readBody<SignedBody & { hubs?: unknown; primary?: unknown }>(req).catch((): SignedBody & { hubs?: unknown; primary?: unknown } => ({}));
  const self = mesh.self();
  const own = ownDevice();
  if (!self || !own) return fail(res, 409, "This page's machine isn't on your agentbook account, so it has no other machines to say this of.");
  if (!relay.online(own)) return fail(res, 409, `${own.name} is off: try again once it's back.`);
  const view = hubsView();
  if (!view?.can) return fail(res, 409, `${own.name} is a spoke: say which machines are hubs on a hub's page.`);
  const known = new Set([self, ...mesh.machines().map((m) => m.id)]);
  if (!Array.isArray(b.hubs) || !b.hubs.every((id) => typeof id === "string" && known.has(id))) return fail(res, 400, "Name your machines by their ids on your account.");
  // Your primary: the one asked for, or the one you picked before while it's still a hub.
  if (b.primary !== undefined && b.primary !== null && (typeof b.primary !== "string" || !(b.hubs as string[]).includes(b.primary))) return fail(res, 400, "Your primary has to be one of your hubs.");
  const before = gateHubs(own)?.list?.envelope.primary || null;
  const pick = typeof b.primary === "string" ? b.primary : before && (b.hubs as string[]).includes(before) ? before : null;
  const want = hubsEnvelope(b.hubs as string[], undefined, pick);
  if (!want.hubs.length) return fail(res, 400, "Keep at least one hub: it's where your machines' threads are kept.");
  // Signed always: your other machines take it only signed, whether or not this one keeps your passkeys.
  const keys = keysOf(req.user.id);
  if (!keys.length) return fail(res, 409, "Make a passkey first, in Settings → Passkeys: your machines take a list of hubs only when your passkey signs it.");
  if (!b.signed) return fail(res, 428, "Your machines take this once your passkey signs it.", { sign: want, keys });
  const e = b.signed.envelope as unknown;
  if (!isHubsEnvelope(e) || canonical(e.hubs) !== canonical(want.hubs) || (e.primary || null) !== (want.primary || null) || Math.abs(Date.now() - Date.parse(e.at)) > 5 * 60e3) return fail(res, 409, "That's signed for another list, or too long ago: try again.");
  const list: HubList = { envelope: e, sig: b.signed.sig as HubList["sig"] };
  const r = (await relay.command(own, "mesh.hubs", { list }, { by: viewerName(req), wait: 15e3 })) as Answer;
  if (r?.error) return fail(res, r.status || 409, r.error);
  if (r?.queued) return fail(res, 409, `${own.name} didn't answer in time: try again.`);
  tookHubs(list.envelope.at);
  mesh.spreadHubs(list);
  setTimeout(dropOthers, 1000).unref();
  const names = Object.fromEntries([[self, own.name], ...mesh.machines().map((m) => [m.id, m.name])]);
  log(`mesh: your hubs are ${list.envelope.hubs.map((id) => names[id] || id).join(", ")} now${list.envelope.primary ? `, ${names[list.envelope.primary] || list.envelope.primary} your primary` : ""}, as @${viewerName(req)} signed`);
  primary.tick();
  primary.announce();
  pushLive();
  ok(res, { hubs: list.envelope.hubs, at: list.envelope.at, primary: list.envelope.primary || null });
});

// ---------- unlinking ----------
// `name` isn't linked to this machine any more, here: its row goes (this machine stops sending it threads, taking its
// commands, and taking what's signed on its page) and so does its token on this page (it sends nothing more here, as
// after Disconnect). What it sent stays as it was. Only a linked machine: one only logged in here, with the same name,
// is never touched. -> whether it was linked.
function unlinkHere(name: string): boolean {
  const row = mesh.forget(name);
  if (!row) return false;
  records.forget(name);
  // Its routines stop firing: they ran its agents, or on its page. They stay, off, until they're moved to another
  // machine (design/hubs-and-spokes.md).
  const theirs = row.machine ? Object.values(store.state.routines || {}).filter((r) => r.machine === row.machine && r.on) : [];
  for (const r of theirs) store.commit({ t: "routine.on", rid: r.id, on: false });
  if (theirs.length) log(`mesh: ${theirs.length} routine${theirs.length === 1 ? "" : "s"} of ${JSON.stringify(row.name)} off, as it's unlinked`);
  const d = accounts.deviceNamed(row.name);
  if (d) {
    accounts.revokeDevice(d.id, d.user_id);
    const D = relay.devices.get(d.id);
    // The cloud VM it runs in is no longer this server's to wake or stop: it stays there, as it was.
    if (state.machine_cloud?.[d.id]) {
      commit({ t: "machine.cloud", device: d.id });
      if (D) cloud.forget(D);
    }
    if (D) relay.forget(D);
    terminals.forget(d.id);
    pushLive();
  }
  return true;
}
// Unlinks `name`: the relay takes it off your account (so all your machines drop it), then its page is told, with this
// machine's token there, as that token goes once this page unlinks it. -> whether that page heard; one that didn't
// drops this machine as it next hears from the relay.
export async function unlink(name: string, by: string): Promise<{ unlinked: string; told: boolean } | null> {
  const row = mesh.get(name);
  if (!row) return null;
  await mesh.takeOff(row);
  const told = await mesh.tell(row);
  unlinkHere(row.name);
  log(`mesh: unlinked ${JSON.stringify(row.name)}, as @${by} said${told ? ", and its page did too" : `: its page didn't hear, so it drops this machine as it next hears from the relay`}`);
  return { unlinked: row.name, told };
}
// What every hub has of a machine, as it says (its info, or asked now, waiting for them a minute at most while it's
// on): the hubs it hasn't sent everything yet, how many changes each lacks, and when each last had all of it.
type Sent = Record<string, { behind: number; all_at: string | null }>;
async function sentOf(D: Device, wait: boolean): Promise<{ sent: Sent | null; asked: boolean }> {
  if (relay.online(D)) {
    const r = (await relay.read(D, "read.sent", { wait }, { wait: 75e3 })) as { data?: { sent?: Sent } };
    if (r?.data?.sent) return { sent: r.data.sent, asked: true };
  }
  return { sent: (relay.infoOf(D)?.machine?.sent as Sent | undefined) || null, asked: false };
}
// What your hubs lack of a machine linked to this one, once it has had a minute to send it (while it's on), in words;
// or null, when they have everything.
export async function lackOf(D: Device): Promise<{ short: string; sent: Sent } | null> {
  if (!mesh.get(D.name)) return null;
  const { sent, asked } = await sentOf(D, true);
  const short = Object.entries(sent || {}).filter(([, x]) => x.behind > 0);
  if (!short.length) return null;
  const said = short.map(([hub, x]) => `${hub} lacks ${x.behind} change${x.behind === 1 ? "" : "s"}${x.all_at ? ` since ${x.all_at.slice(0, 16).replace("T", " ")} UTC` : ""}`).join("; ");
  return { short: `${asked ? `${D.name} hasn't sent everything to your hubs yet` : `${D.name} is off, and hadn't sent everything to your hubs`}: ${said}.`, sent };
}
// Unlinks a machine once your hubs have everything it sends them, so its threads, work and files stay on each of them:
// first it sends what it hasn't yet, while it's on. One that still lacks some (it's off, or didn't finish in a minute)
// is unlinked only when you say so again (`sure`), as what it kept back goes with it.
async function unlinkSent(D: Device | null, name: string, by: string, sure: boolean): Promise<{ unlinked: string; told: boolean } | { short: string; sent: Sent }> {
  const lack = !sure && D ? await lackOf(D) : null;
  if (lack) return { short: `${lack.short} Unlinked now, ${name} keeps the only copy.`, sent: lack.sent };
  return unlink(name, by);
}
// Whether a machine is the one this page runs on; and whether this page knows which is (a server started apart from its
// agentbook-cli doesn't).
export const isOwn = (D: Device): boolean => ownDevice()?.id === D.id;
export const knowsOwn = (): boolean => !!mesh.machine();
// Unlink, from a linked machine's row in Machines.
route("POST", "/api/mesh/:name/unlink", async (req, res, { params }) => {
  const D = deviceFor(req, params.name);
  if (!D || ownerOf(D)?.id !== req.user.id || !mesh.get(D.name)) return fail(res, 404, `${params.name} isn't a machine of yours linked to this one.`);
  const b = await readBody<{ sure?: boolean }>(req).catch((): { sure?: boolean } => ({}));
  const r = await unlinkSent(D, D.name, viewerName(req), !!b.sure);
  if (r && "short" in r) return fail(res, 409, r.short, { sure: true, sent: r.sent });
  ok(res, r);
});
// Remove, on a machine this page isn't linked with (Machines, Not linked): the relay takes it off your account. By its
// id there, as several may have one name.
route("POST", "/api/mesh/not-linked/:id/remove", async (req, res, { params }) => {
  if (!req.user || req.user.id !== ACCOUNT?.person) return fail(res, 403, "Only this page's own person takes its machines off.");
  const r = await mesh.remove(params.id);
  if ("error" in r) return fail(res, r.status, r.error);
  ok(res, r);
});
// The other page unlinks this machine, with its token here: this page does the same, and asks the relay, which has
// most likely taken this machine off your account (then it drops every machine it was linked to).
route("POST", "/api/cli/mesh/unlink", (req, res) => {
  const D = deviceOf(req, res);
  if (!D) return;
  if (!mesh.get(D.name)) return fail(res, 403, "Only a machine linked to this one unlinks itself from it.");
  unlinkHere(D.name);
  log(`mesh: ${JSON.stringify(D.name)} unlinked this machine, so this one unlinked it too`);
  ok(res, {});
  void mesh.refresh();
});
// A linked machine's page refused this machine, and still did a while later (plugin/cli/main.ts): it dropped this
// machine while this one was off, or lost it. The relay says which.
meshChanged.on("refused", (r: { name: string; key: string }) => void mesh.refused(r));
// A linked machine connected here (POST /api/cli/hello): still on your account?
meshChanged.on("hello", (name: string) => void mesh.check(name));
// A person came to this page: it links to the machines that wouldn't link to a page with nobody on it.
meshChanged.on("person", () => void mesh.nudge());

// This machine's name, as its daemon has it: with it, the page links to your other machines.
export const setMachine = (name: string) => mesh.setMachine(name);
// The machines it's linked to.
export const meshPeers = () => mesh.list();
// From agentbook unlink on this machine: `sure` (--yes) unlinks one whose hubs lack some of it.
export async function unlinkMesh(name: string, sure = false) {
  const row = mesh.get(name);
  if (!row) throw Object.assign(new Error(`${name} isn't linked to this machine.`), { status: 404 });
  const d = accounts.deviceNamed(row.name);
  const r = await unlinkSent((d && relay.devices.get(d.id)) || null, row.name, "this machine's owner", sure);
  if (r && "short" in r) throw Object.assign(new Error(`${r.short} agentbook unlink ${row.name} --yes goes on anyway.`), { status: 409 });
  return r || Promise.reject(Object.assign(new Error(`${name} isn't linked to this machine.`), { status: 404 }));
}
