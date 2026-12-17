#!/usr/bin/env node
// Your primary hub (server/primary.ts, design/primary-hub.md): oscar's hubs alpha, beta and gamma and his spoke delta,
// each one page in one process, what one says to another going straight to the other, with the lease's minutes as
// fractions of a second. beta is the one he picked.
//   - beta acts as primary once the pages have listened a while, and every hub says so; delta, a spoke, never does.
//   - beta gone, nobody takes over before its lease lapses; then alpha (next by id) does, and gamma, a while later in
//     line, doesn't take it too.
//   - beta back takes it again only after it has seen alpha hold it for a while; restarted while it holds it, it goes on
//     holding it; two hubs that both took it while out of touch keep beta's once they hear each other.
//   - With no list of hubs signed there's no primary, and every page does it all itself.
// Run: node test/primary.ts

Object.assign(process.env, {
  AGENTBOOK_PRIMARY_LEASE_SEC: "1.2",
  AGENTBOOK_PRIMARY_RENEW_SEC: "0.25",
  AGENTBOOK_PRIMARY_STAGGER_SEC: "0.6",
  AGENTBOOK_PRIMARY_WAIT_SEC: "0.4",
  AGENTBOOK_PRIMARY_BACK_SEC: "1",
  AGENTBOOK_PRIMARY_TICK_MS: "40",
});
const { createPrimary, PRIMARY_PATH } = await import("../server/primary.ts");
type Primary = ReturnType<typeof createPrimary>;

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => unknown, ms = 8000): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (fn()) return true;
  return !!fn();
};

const HUBS = ["m-alpha", "m-beta", "m-gamma"];
const ALL = [...HUBS, "m-delta"];
const NAME: Record<string, string> = { "m-alpha": "alpha", "m-beta": "beta", "m-gamma": "gamma", "m-delta": "delta" };
let listed: { hubs: string[]; primary: string | null } | null = { hubs: HUBS, primary: "m-beta" };
// Machines that can't be reached, and pairs that lost touch with each other.
const down = new Set<string>();
const apart = new Set<string>();
const cut = (a: string, b: string) => down.has(a) || down.has(b) || apart.has([a, b].sort().join("|"));
// Every time a page took over as primary, in order.
const took: string[] = [];

interface Page {
  machine: string;
  meta: Map<string, string>;
  p: Primary;
}
const pages: Record<string, Page> = {};
function page(machine: string, meta = new Map<string, string>()): Page {
  const pg = { machine, meta } as Page;
  pg.p = createPrimary({
    self: () => machine,
    list: () => listed,
    contactsHome: () => null,
    peers: () => ALL.filter((m) => m !== machine).map((m) => ({ name: NAME[m], machine: m, site: `https://${NAME[m]}.example-net.ts.net`, key: "k" }) as never),
    fetch: async (row, path, init) => {
      const to = pages[(row as { machine: string }).machine];
      if (path !== PRIMARY_PATH || !to || cut(machine, to.machine)) throw new Error("unreachable");
      const b = JSON.parse(init.body);
      if (b.lease) to.p.take(b.lease);
      return new Response(JSON.stringify({ lease: to.p.lease() }), { status: 200 });
    },
    meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => void meta.set(k, v) },
    changed: (acting) => void (acting === machine && took.push(NAME[machine])),
    log: () => {},
  });
  pages[machine] = pg;
  pg.p.start();
  return pg;
}
const acting = (m: string) => pages[m].p.acting();
const everyone = (want: string | null, of = HUBS.filter((m) => !down.has(m))) => of.every((m) => acting(m) === want);

try {
  for (const m of ALL) page(m);
  check(HUBS.every((m) => acting(m) === null), "nobody acts as primary while the pages listen, as they start");
  check(await until(() => everyone("m-beta")), "then beta, the one oscar picked, does, and every hub says so");
  check(pages["m-beta"].p.here() && !pages["m-alpha"].p.here() && !pages["m-delta"].p.here(), "beta runs what the primary runs; alpha and delta don't");
  check(pages["m-delta"].p.lease()?.machine !== "m-delta", "delta, a spoke, never takes it");
  check(await until(() => acting("m-delta") === "m-beta"), "though it hears who has it, as a spoke that runs the connection must, to hand it over");
  const view = pages["m-alpha"].p.view();
  check(view.chosen === "m-beta" && view.picked && view.acting === "m-beta" && !!view.since, `alpha's Machines says beta is the primary oscar picked, acting since it took it (${JSON.stringify(view)})`);
  took.length = 0;

  // ---------- beta goes away ----------
  down.add("m-beta");
  pages["m-beta"].p.stop();
  const gone = Date.now();
  await sleep(700);
  check(everyone("m-beta"), "for a while after beta goes, the others still have it as primary: its lease hasn't lapsed");
  check(await until(() => everyone("m-alpha")), "once it lapses, alpha (next by id) acts as primary, and gamma says so");
  check(Date.now() - gone >= 1200, `not before beta's lease ran out (${Date.now() - gone} ms)`);
  await sleep(1500);
  check(took.join() === "alpha" && everyone("m-alpha"), `gamma, after alpha in line, never took it too (${took.join()})`);

  // ---------- beta comes back ----------
  down.delete("m-beta");
  page("m-beta", pages["m-beta"].meta);
  const back = Date.now();
  check(await until(() => acting("m-beta") === "m-alpha"), "beta, back, hears that alpha acts as primary");
  check(await until(() => everyone("m-beta")), "then takes it back, and every hub says so");
  check(Date.now() - back >= 1000, `only once it has seen alpha hold it for a while (${Date.now() - back} ms)`);

  // ---------- beta restarts while it holds it ----------
  took.length = 0;
  pages["m-beta"].p.stop();
  page("m-beta", pages["m-beta"].meta);
  await sleep(1500);
  check(everyone("m-beta") && took.length <= 1 && !took.includes("alpha") && !took.includes("gamma"), `restarted, beta goes on holding it, and nobody else takes it (${took.join() || "none"})`);

  // ---------- two hubs that both took it while out of touch ----------
  // Cut off from every page of oscar's, delta too: any page passes on what it heard of beta's lease.
  for (const m of ["m-alpha", "m-gamma", "m-delta"]) apart.add(["m-beta", m].sort().join("|"));
  check(await until(() => acting("m-alpha") === "m-alpha"), "cut off from beta, alpha takes it once beta's lease lapses for it");
  check(acting("m-beta") === "m-beta", "while beta, still up, holds it too");
  apart.clear();
  check(await until(() => everyone("m-beta")), "back in touch, alpha lets it go: beta comes first");

  // ---------- another pick ----------
  listed = { hubs: HUBS, primary: "m-gamma" };
  const picked = Date.now();
  check(await until(() => everyone("m-gamma"), 6000), "oscar picks gamma: it takes over, and every hub says so");
  check(Date.now() - picked < 900, `at once, not after the wait a hub coming back has (${Date.now() - picked} ms)`);

  // ---------- no list ----------
  listed = null;
  for (const m of ALL) pages[m].p.tick();
  check(ALL.every((m) => pages[m].p.here() && pages[m].p.acting() === null), "with no list of hubs signed, nobody's primary, and every page does it all itself");
} catch (e) {
  check(false, `no error: ${e.stack}`);
} finally {
  for (const m of ALL) pages[m]?.p.stop();
}
console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
