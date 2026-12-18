#!/usr/bin/env node
// Who's online (server/presence.ts), in one process, with a clock the test moves and agentbook-relay as a function:
// alice's and bob's pages, each other's contacts.
//   - Nothing is sent while nobody looks, nor for someone with no contacts elsewhere. A page on the screen pings, once
//     for several pages, and bob sees alice online until her last ping runs out, or the relay stops answering.
//   - Invisible: no ping, the last one taken back at once and never outrun by one on its way; alice still sees bob.
//   - Her key is changed as a contact goes: the id they had is nobody's. Another hub of hers pings with the key it was
//     sent; a machine that isn't sent it as it changes doesn't ping.
//   - Two people on one agentbook see each other without the relay.
//   - A relay from before this is left alone for ten minutes. More contacts than one request takes go in several.
// What travels between agentbooks, and each page's settings: test/people.ts, test/contacts-copy.ts, test/profile.ts.
// Run: node test/presence.ts

import { createPresence, presenceId, type PresenceAsk } from "../server/presence.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- the relay, and the pages ----------
let clock = 1_000_000;
const relay = {
  until: new Map<string, number>(),
  asked: [] as PresenceAsk[],
  status: 200,
  // Holds its next answer until it's called.
  slow: null as Promise<void> | null,
  async take(b: PresenceAsk) {
    const slow = relay.slow;
    relay.slow = null;
    if (slow) await slow;
    relay.asked.push(b);
    if (relay.status !== 200) return { status: relay.status, body: { error: "not_found" } };
    if (b.key && b.on) relay.until.set(presenceId(b.key), clock + 150e3);
    else if (b.key) relay.until.delete(presenceId(b.key));
    return { status: 200, body: { online: (b.ask || []).filter((x) => (relay.until.get(x) ?? 0) > clock) } };
  },
};
interface Opts {
  home?: boolean;
  keeps?: boolean;
}
function page(me: string, { home = true, keeps = true }: Opts = {}) {
  const meta = new Map<string, string>();
  const p = {
    contacts: new Map<string, string[]>(),
    // Each contact's presence id, as their agentbook gave it; undefined: someone on this page.
    ids: new Map<string, string | null>(),
    invisible: new Set<string>(),
    changed: 0,
    moved: 0,
    home,
    keeps,
    lines: [] as string[],
  };
  const presence = createPresence({
    person: () => me,
    invisible: (u) => p.invisible.has(u),
    contacts: (u) => p.contacts.get(u) || [],
    idOf: (u) => (p.ids.has(u) ? p.ids.get(u)! : undefined),
    home: () => p.home,
    keeps: () => p.keeps,
    meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => void meta.set(k, v) },
    relay: relay.take,
    changed: () => void p.changed++,
    moved: () => void p.moved++,
    log: (l) => void p.lines.push(l),
    now: () => clock,
  });
  // Everything on its way, done.
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await presence.flush();
      await new Promise((r) => setImmediate(r));
    }
  };
  const look = async (uid = me) => {
    presence.here(uid);
    await settle();
  };
  return Object.assign(p, { presence, settle, look });
}
const asks = () => relay.asked.splice(0);

const alice = page("alice");
const bob = page("bob");
await alice.look();
check(!asks().length, "someone with no contacts elsewhere isn't said to be online to anyone");
alice.contacts.set("alice", ["bob"]);
bob.contacts.set("bob", ["alice"]);
alice.ids.set("bob", bob.presence.id());
bob.ids.set("alice", alice.presence.id());
check(/^[\w-]{43}$/.test(alice.presence.id()!) && alice.presence.id() === presenceId(alice.presence.key()!) && alice.presence.id() !== bob.presence.id(), "each has a key of their own, and gives out its hash");

// ---------- looking ----------
await bob.look();
let a = asks();
check(a.length === 1 && a[0].key === bob.presence.key() && a[0].on === true && same(a[0].ask, [alice.presence.id()]) && same(bob.presence.of("bob"), []), "bob looks: one request says he's online and asks about alice, who isn't");
await alice.look();
check(same(alice.presence.of("alice"), ["bob"]) && alice.changed === 1, "alice looks: bob's online, and her page is told");
asks();
await alice.look();
await alice.look();
check(!asks().length, "a second page of hers, looking too, sends nothing more");
clock += 45e3;
await bob.look();
check(same(bob.presence.of("bob"), ["alice"]) && bob.changed === 1, "45 seconds on, bob's page asks again: alice is online");
clock += 45e3;
await bob.look();
check(bob.changed === 1, "and nothing is told while nothing changes");
clock += 100e3;
await bob.look();
check(same(bob.presence.of("bob"), []) && bob.changed === 2, "she stopped looking two and a half minutes ago: not online any more");

// ---------- a relay that stops answering ----------
await alice.look();
clock += 45e3;
await bob.look();
check(same(bob.presence.of("bob"), ["alice"]), "alice is back");
relay.status = 500;
clock += 45e3;
await bob.look();
check(same(bob.presence.of("bob"), ["alice"]), "the relay fails once: she stays online a while");
clock += 110e3;
await bob.look();
check(same(bob.presence.of("bob"), []) && bob.lines.length === 1, `but not for good, and the log says so once (${bob.lines.join(" | ")})`);
relay.status = 404;
clock += 45e3;
await bob.look();
asks();
clock += 45e3;
await bob.look();
clock += 300e3;
await bob.look();
check(!asks().length, "a relay from before this is left alone");
relay.status = 200;
clock += 300e3;
await alice.look();
await bob.look();
check(asks().length === 2 && same(bob.presence.of("bob"), ["alice"]), "and asked again ten minutes later: now it knows");

// ---------- invisible ----------
// Her ping is on its way, slowly, as she goes invisible: what's sent after it lands after it.
clock += 45e3;
asks();
let go = () => {};
relay.slow = new Promise<void>((r) => (go = r));
alice.presence.here("alice");
alice.invisible.add("alice");
alice.presence.hid("alice");
go();
await alice.settle();
a = asks();
check(a.length === 2 && a[0].on === true && a[1].on === false && a[1].key === alice.presence.key() && !a[1].ask, "alice goes invisible: her last ping is taken back, after one still on its way");
await bob.look();
check(same(bob.presence.of("bob"), []), "bob doesn't see her");
clock += 45e3;
asks();
await alice.look();
a = asks();
check(a.length === 1 && a[0].key === undefined && a[0].on === undefined && same(alice.presence.of("alice"), ["bob"]), "she looks: nothing says she's online, and she still sees bob");
alice.invisible.delete("alice");
alice.presence.hid("alice");
await alice.settle();
check(asks()[0]?.on === true, "visible again: online at once");

// ---------- a contact goes ----------
const was = { key: alice.presence.key()!, id: alice.presence.id()! };
alice.contacts.set("alice", ["bob", "carol"]);
alice.ids.set("carol", null);
alice.contacts.set("alice", ["carol"]);
const moved = alice.moved;
alice.presence.left();
await alice.settle();
a = asks();
check(alice.presence.id() !== was.id && alice.moved === moved + 1, "bob isn't her contact any more: her key is new, and carol is to get its id");
check(a[0]?.key === was.key && a[0].on === false && a[1]?.key === alice.presence.key() && a[1].on === true && (relay.until.get(was.id) ?? 0) === 0, "the old one is taken back, and the new one says she's online");
clock += 45e3;
await bob.look();
check(same(bob.presence.of("bob"), []), "so bob, who kept the old id, sees nobody");

// Carol removes her while her connection is starting again: the key is changed as it's back, once.
alice.home = false;
const before = alice.presence.id();
alice.presence.left();
check(alice.presence.id() === before, "a contact goes while her connection is down: her key waits");
alice.presence.up();
check(alice.presence.id() === before, "until it's up");
alice.home = true;
alice.presence.up();
const after = alice.presence.id();
alice.presence.up();
await alice.settle();
check(after !== before && alice.presence.id() === after && (relay.until.get(before!) ?? 0) === 0, "then it's new, once, and the old one is taken back");

// ---------- another hub of hers ----------
const hub = page("alice", { home: false });
hub.contacts.set("alice", ["carol"]);
hub.ids.set("carol", null);
asks();
await hub.look();
check(hub.presence.id() === null && !asks().length, "a hub that wasn't sent her key makes none, and doesn't ping");
hub.presence.take(alice.presence.key());
await hub.settle();
check(hub.presence.id() === alice.presence.id() && asks()[0]?.key === alice.presence.key(), "sent it, the hub pings as her too");
hub.presence.take("junk");
hub.presence.take(undefined);
check(hub.presence.key() === alice.presence.key(), "a copy without one, or with junk, leaves it as it is");
hub.presence.left();
check(hub.presence.key() === alice.presence.key(), "and only the page her contacts connection runs on changes it");
hub.presence.take(alice.presence.key());
hub.home = true;
hub.presence.up();
check(hub.presence.key() === alice.presence.key(), "not later either, as the copy it was sent since is after the change");
hub.home = false;
hub.keeps = false;
clock += 45e3;
await hub.look();
check(hub.presence.id() === null && !asks().length, "made a spoke, which isn't sent it as it changes, it doesn't ping");

// ---------- two on one agentbook ----------
const shared = page("ann");
shared.contacts.set("ann", ["ben"]);
shared.contacts.set("ben", ["ann"]);
await shared.look("ann");
check(same(shared.presence.of("ann"), []), "ben isn't looking");
await shared.look("ben");
check(same(shared.presence.of("ann"), ["ben"]) && same(shared.presence.of("ben"), ["ann"]) && !asks().length, "he is: each sees the other online, and the relay hears nothing");
shared.invisible.add("ben");
shared.presence.hid("ben");
check(same(shared.presence.of("ann"), []) && same(shared.presence.of("ben"), ["ann"]), "ben goes invisible: not to ann");
check(!asks().length, "with nothing said to the relay of someone whose contacts connection this isn't");

// ---------- many contacts ----------
const many = page("mona");
const names = Array.from({ length: 170 }, (_, i) => `c${i}`);
many.contacts.set("mona", names);
for (const n of names) many.ids.set(n, presenceId(`key of ${n}`));
relay.until.set(many.ids.get("c169")!, clock + 150e3);
await many.look();
a = asks();
check(same(a.map((x) => x.ask!.length), [80, 80, 10]) && a.filter((x) => x.key).length === 1 && a.every((x) => JSON.stringify(x).length <= 4096), "170 contacts go in three requests, each within what the relay takes, and one of them says mona's online");
check(same(many.presence.of("mona"), ["c169"]), "the last of them is online");

console.log(failures ? `\n${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
