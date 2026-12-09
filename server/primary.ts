// Your primary hub (design/primary-hub.md): the one hub that runs what must run once for your whole account, your door
// (contacts on other agentbooks), your connectors' syncs and sign-in renewals, and the background reads of your pull
// requests. You pick it in the hub list you sign; while it's offline, another hub acts as primary.
//
// - Who's primary now is a lease, { machine, since, until }, that its holder renews each minute and sends to your
//   other pages over the mesh (a spoke's too, which never holds it), each answering with the one it knows, so both
//   end up with the same.
// - Once nobody has renewed it for five minutes, the hubs take it in order: your pick at once, the others in the order
//   of their ids, each a minute after the one before, so two don't take it together.
// - Your pick takes it back once it has seen another hub hold it for two minutes (it's back, and stays). One you just
//   picked takes it at once.
// - Two hubs that both hold it (they lost touch) keep the one earlier in that order: the other lets it go as it hears.
// - A page that just started, or a machine that just woke, listens a while before it takes a lease nobody holds, so
//   it hears who does first. Its own lease, kept across a restart, it goes on renewing.
// - With no list of hubs signed, there's no primary: every page does these itself, as before there were hubs.

import type { PeerRow } from "../plugin/shared/storage/peers.ts";

export const PRIMARY_PATH = "/api/cli/mesh/primary";

export type PrimaryLease = { machine: string; since: string; until: string };
// What Machines shows: the hub you picked (`picked`: false when none is in your list, and this is the one used
// meanwhile), the one acting as primary now, and since when.
export type PrimaryView = { chosen: string | null; picked: boolean; acting: string | null; since: string | null };

interface Deps {
  // This page's machine (its id on your account).
  self: () => string | null;
  // The hubs you signed and the one you picked in that list; null with no list signed.
  list: () => { hubs: string[]; primary: string | null } | null;
  // With none picked: the machine that runs your door now (the relay's word), which is primary if it's a hub.
  doorHome: () => string | null;
  // Your other machines' pages linked to this one, and a call to one over iroh.
  peers: () => PeerRow[];
  fetch: (row: PeerRow, path: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<Response>;
  // This page's own settings, where it keeps its own lease across a restart.
  meta: { get: (k: string) => string | null; set: (k: string, v: string) => void };
  // Who acts as primary changed (null: nobody yet).
  changed: (acting: string | null, was: string | null) => void;
  log: (line: string) => void;
}

const sec = (name: string, d: number) => Number(process.env[name] || d) * 1000;
const KEPT = "primary_lease";

export function createPrimary(d: Deps) {
  const LEASE_MS = sec("AGENTBOOK_PRIMARY_LEASE_SEC", 300);
  const RENEW_MS = sec("AGENTBOOK_PRIMARY_RENEW_SEC", 60);
  const STAGGER_MS = sec("AGENTBOOK_PRIMARY_STAGGER_SEC", 60);
  const WAIT_MS = sec("AGENTBOOK_PRIMARY_WAIT_SEC", 90);
  const BACK_MS = sec("AGENTBOOK_PRIMARY_BACK_SEC", 120);
  const TICK_MS = Number(process.env.AGENTBOOK_PRIMARY_TICK_MS || 5000);

  const valid = (l: unknown): l is PrimaryLease => {
    const x = l as PrimaryLease;
    return !!x && typeof x === "object" && typeof x.machine === "string" && !!x.machine && [x.since, x.until].every((t) => typeof t === "string" && !Number.isNaN(Date.parse(t)));
  };
  let lease: PrimaryLease | null = (() => {
    try {
      const l = JSON.parse(d.meta.get(KEPT) || "null");
      return valid(l) ? l : null;
    } catch {
      return null;
    }
  })();
  let quietUntil = Date.now() + WAIT_MS;
  let lastTick = 0;
  // When your pick first saw another hub hold it, this time round.
  let sawOther: number | null = null;
  // The hub your list picked when this page last looked (undefined: it hasn't yet), to see you pick another.
  let picked: string | null | undefined;
  let told: string | null = null;

  const live = (l: PrimaryLease | null): boolean => !!l && Date.parse(l.until) > Date.now();
  // Your pick, then the other hubs by id: who takes it first.
  function order(): string[] {
    const L = d.list();
    if (!L) return [];
    const hubs = [...L.hubs].sort();
    const home = d.doorHome();
    const chosen = L.primary && hubs.includes(L.primary) ? L.primary : home && hubs.includes(home) ? home : hubs[0];
    return chosen ? [chosen, ...hubs.filter((h) => h !== chosen)] : [];
  }
  const rank = (m: string | null | undefined) => (m ? order().indexOf(m) : -1);
  const acting = (): string | null => (lease && live(lease) && rank(lease.machine) >= 0 ? lease.machine : null);
  function changed() {
    const now = acting();
    if (now === told) return;
    const was = told;
    told = now;
    d.changed(now, was);
  }

  // ---------- holding it ----------
  function claim(since: string | null) {
    const me = d.self();
    if (!me) return;
    const now = Date.now();
    const took = lease?.machine !== me || !live(lease);
    lease = { machine: me, since: since || new Date(now).toISOString(), until: new Date(now + LEASE_MS).toISOString() };
    d.meta.set(KEPT, JSON.stringify(lease));
    if (took) d.log("primary: this machine acts as your primary now");
    changed();
    announce();
  }
  function tick() {
    const me = d.self();
    if (!me || !d.list()) return changed();
    const now = Date.now();
    // A machine that slept (no tick for a while) listens again before it takes anything.
    if (lastTick && now - lastTick > 3 * TICK_MS) quietUntil = now + WAIT_MS;
    lastTick = now;
    const r = rank(me);
    if (r < 0) {
      // Not a hub (any more): it holds nothing.
      if (lease?.machine === me) {
        lease = null;
        d.meta.set(KEPT, "null");
      }
      return changed();
    }
    if (lease && live(lease) && lease.machine === me) {
      if (Date.parse(lease.until) - now <= LEASE_MS - RENEW_MS) claim(lease.since);
      return changed();
    }
    if (now < quietUntil) return changed();
    // You just picked this one: it takes over at once.
    const pick = d.list()?.primary ?? null;
    const fresh = picked !== undefined && pick !== picked;
    picked = pick;
    if (fresh && pick === me && lease && live(lease) && lease.machine !== me) {
      d.log("primary: you picked this machine, so it takes over as your primary now");
      return claim(null);
    }
    if (lease && live(lease)) {
      // Another hub holds it: only your pick takes it back, once it has seen that for a while.
      if (r === 0 && rank(lease.machine) !== 0) {
        sawOther ??= now;
        if (now - sawOther >= BACK_MS) {
          d.log(`primary: back, so this machine takes over as your primary again`);
          claim(null);
        }
      } else sawOther = null;
      return changed();
    }
    sawOther = null;
    // Nobody holds it: in order, a while apart.
    const from = lease ? Math.max(Date.parse(lease.until), quietUntil) : quietUntil;
    if (now - from >= r * STAGGER_MS) claim(null);
    else changed();
  }

  // ---------- between hubs ----------
  // Another hub's word on who holds it. -> whether this page's changed.
  function take(x: unknown): boolean {
    if (!valid(x) || rank(x.machine) < 0) return false;
    const me = d.self();
    if (x.machine === me) return false;
    const have = lease;
    let next = have;
    if (!live(x)) {
      if (!have || (have.machine === x.machine && x.until > have.until)) next = x;
    } else if (!live(have)) next = x;
    else if (have.machine === x.machine) next = x.until > have.until ? x : have;
    else if (rank(x.machine) < rank(have.machine)) next = x;
    if (next === have) {
      // Both hold it, and this one comes first: the other hears so.
      if (have && live(have) && have.machine === me && live(x)) announce();
      return false;
    }
    if (have?.machine === me && live(have)) d.log(`primary: ${x.machine} comes first, so this machine stops acting as your primary`);
    lease = next;
    if (have?.machine === me) d.meta.set(KEPT, JSON.stringify(lease));
    changed();
    return true;
  }
  // Every page of yours linked to this one, a spoke's too: one may run your door still, and hands it over only to the
  // hub it knows as primary.
  const pages = () => d.peers().filter((r) => r.site && r.machine && r.machine !== d.self());
  async function sendTo(row: PeerRow): Promise<void> {
    try {
      const r = await d.fetch(row, PRIMARY_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lease }), signal: AbortSignal.timeout(15e3) });
      if (!r.ok) return;
      const b = (await r.json().catch(() => null)) as { lease?: unknown } | null;
      if (b?.lease) take(b.lease);
    } catch {}
  }
  // What this page knows, to each of your other hubs: they answer with what they know.
  function announce() {
    if (!d.list()) return;
    for (const row of pages()) void sendTo(row);
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    start() {
      if (timer) return;
      timer = setInterval(tick, TICK_MS);
      timer.unref?.();
      setTimeout(tick, 0).unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    tick,
    take,
    announce,
    sendTo,
    lease: () => lease,
    acting,
    // Whether this page runs what your primary runs: it's the hub acting as primary; with no list signed, every page.
    here: () => (d.list() ? acting() === d.self() && !!d.self() : true),
    view: (): PrimaryView => {
      const L = d.list();
      const o = order();
      return { chosen: o[0] || null, picked: !!(L?.primary && o[0] === L.primary), acting: acting(), since: acting() ? lease!.since : null };
    },
  };
}
export type Primary = ReturnType<typeof createPrimary>;
