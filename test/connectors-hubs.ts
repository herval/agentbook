#!/usr/bin/env node
// Connectors on every hub (server/hub-connectors.ts, integrations/connectors.ts): two hubs, alpha and beta, each its
// own connectors over its own database and secret key, in one process, against a stand-in Linear (fake-linear.ts).
// A Linear connector set up on alpha goes to beta, its key sealed there with beta's key, and only one hub runs its
// syncs (its lease): beta brings in no task while alpha runs it, and says alpha does. A setting changed on beta comes
// back to alpha, without its keys. Alpha gone, beta takes the lease once it lapses and brings in the same issues as the
// same tasks (their ids are the issue's). Two hubs that both took it: the one that had it first keeps it. Whichever hub
// is your primary (server/primary.ts) runs it, at once, whoever held it before. A sign-in is
// renewed once, by the hub that runs it, and the others get the new tokens. A connector removed on one goes from the
// others. A key named from a machine's environment, and someone else's connector, stay where they are; a page that
// isn't a hub sends and takes none, and one that became a spoke drops those the hubs sent it. The transport sends the
// keys again only once they changed, or once the other page said hello again.
// Run: node test/connectors-hubs.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { issue, startLinear } from "./fake-linear.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T, ms = 6000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const v = fn();
    if (v) return v;
  }
  return fn();
};

const KEY = "lin_api_hubs0123456789";
const ALICE_KEY = "lin_api_alice0123456789";
const linear = await startLinear({ key: KEY, others: { alice: ALICE_KEY } });
linear.issues.push(issue("ENG", 1, "Fix the login bug"), issue("ENG", 2, "Ship the cart", { state: "doing" }), issue("ENG", 3, "Someday: dark mode", { state: "backlog" }));

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-connectors-hubs-")));
Object.assign(process.env, {
  AGENTBOOK_HOME: BASE,
  AGENTBOOK_LINEAR_URL: linear.url,
  AGENTBOOK_LINEAR_CLIENT_ID: "test-client",
  AGENTBOOK_CONNECTOR_TICK_MS: "50",
  AGENTBOOK_CONNECTOR_MIN_EVERY: "1",
  AGENTBOOK_CONNECTOR_LEASE_SEC: "1.2",
  AGENTBOOK_CONNECTOR_LEASE_RENEW_SEC: "0.2",
  AGENTBOOK_CONNECTOR_LEASE_WAIT_SEC: "0.5",
  TEST_LINEAR_KEY: KEY,
});
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_SECRET_KEY"]) delete process.env[k];
const { createConnectors, issueTaskId } = await import("../server/integrations/connectors.ts");
const { createHubConnectors, CONNECTORS_PATH } = await import("../server/hub-connectors.ts");
const { createSecrets, newKey } = await import("../server/secrets.ts");
const { Storage } = await import("../plugin/shared/storage.ts");
const { ConnectorTables } = await import("../server/storage/connectors.ts");
const { applyRoutine } = await import("../plugin/shared/routines.ts");
type Connectors = ReturnType<typeof createConnectors>;
type Task = { id: string; owner: string; text: string; done: boolean; removed: boolean; rank: number; source: Record<string, unknown> };

// The hub acting as your primary (server/primary.ts), as both pages hear it; null: none known, and leases decide.
let primaryIs: string | null = null;
const ALPHA = "m-alpha";
const BETA = "m-beta";
const NAMES: Record<string, string> = { [ALPHA]: "alpha", [BETA]: "beta" };
const ME = "u1";
const accounts: Record<string, { id: string }> = { oscar: { id: ME }, alice: { id: "u2" } };

// One hub: its connectors, over its own database and secret key, with a state of its own that its tasks go in.
function makeHub(machine: string, file: string, key = newKey()) {
  const tasks: Record<string, Task> = {};
  // Its watchers (routines, design/tasks-from-watchers.md) are kept in it too, as the server's state keeps them.
  const state = { tasks, workspaces: {}, routines: {}, routine_code: [], routine_runs: [] } as unknown as Parameters<typeof createConnectors>[0]["state"];
  const commit = (op: Json) => {
    if (String(op.t).startsWith("routine.")) applyRoutine(state as never, op as never, new Date().toISOString());
    else if (op.t === "task.add") tasks[op.tid] = { id: op.tid, owner: op.owner, text: op.text, done: false, removed: false, rank: op.rank, source: op.source };
    else if (op.t === "task.sync" && tasks[op.tid]) {
      const t = tasks[op.tid];
      if (op.text) t.text = op.text;
      if (op.done !== undefined) Object.assign(t, { done: op.done, done_by: "sync" });
      t.source = { ...t.source, ...op.source };
    } else if (op.t === "task.remove") delete tasks[op.tid];
    return op;
  };
  const secrets = createSecrets(key);
  const storage = Storage.at(path.join(BASE, file));
  const logs: string[] = [];
  const c = createConnectors({ state, commit, log: (l) => void logs.push(l), storage, secrets, ownerOf: (u) => (u ? accounts[u] || null : accounts.oscar), workspaceOf: () => null, changed: () => {} });
  const hub = { on: true, told: 0 };
  c.hubs({ self: () => (hub.on ? machine : null), others: () => 1, isHub: (m) => m === ALPHA || m === BETA, nameOf: (m) => NAMES[m] || null, person: () => ME, told: () => void hub.told++, primary: () => primaryIs });
  return { c, tasks, secrets, storage, logs, hub, key, machine };
}
type Hub = ReturnType<typeof makeHub>;
// What one hub tells another, as it goes (through JSON).
const send = (from: Hub, to: Hub) => to.c.takeShared(JSON.parse(JSON.stringify(from.c.share())), NAMES[from.machine]);
// The two told each other everything every so often, as linked hubs are.
let pumping: ReturnType<typeof setInterval> | null = null;
const link = (a: Hub, b: Hub) => {
  unlink();
  pumping = setInterval(() => {
    send(a, b);
    send(b, a);
  }, 100);
};
const unlink = () => pumping && (clearInterval(pumping), (pumping = null));
const row = (h: Hub, id = "linear") => h.storage.use(ConnectorTables).get(id);
const seen = (h: Hub) => h.c.list(ME).connectors;
const issueId = (n: string) => linear.issues.find((i) => i.identifier === n).id;

let alpha = makeHub(ALPHA, "alpha.db");
const beta = makeHub(BETA, "beta.db");
try {
  // ---------- set up on alpha, on beta too ----------
  await alpha.c.save({ kind: "linear", api_key: KEY, every: 1 }, { uid: ME, by: "oscar" });
  const ids = await until(() => Object.keys(alpha.tasks).length === 2 && Object.keys(alpha.tasks));
  check(ids && ids.sort().join() === [issueTaskId(ME, "linear", issueId("ENG-1")), issueTaskId(ME, "linear", issueId("ENG-2"))].sort().join(), `alpha brings in its two issues, each as a task whose id is the issue's (${ids})`);
  check(alpha.c.runs("linear"), "alpha runs it: it took its lease, none being held");
  check(alpha.c.share().connectors.length === 1 && alpha.c.share().leases.linear?.machine === ALPHA, "alpha tells the other hubs of it, and that it runs it");
  link(alpha, beta);
  const there = await until(() => seen(beta)[0]);
  check(there?.kind === "linear" && there.key_set && /^Oscar/.test(there.who) && there.runs_on === "alpha", `beta has it, with its key, says alpha runs it, and shows who it signs in as from there (${JSON.stringify(there && { key_set: there.key_set, who: there.who, runs_on: there.runs_on })})`);
  const sealed = String(row(beta)?.api_key);
  check(sealed.startsWith("sealed:v1:") && "value" in beta.secrets.open(sealed, "connector linear api_key") && alpha.secrets.open(sealed, "connector linear api_key").why === "other", "beta keeps its key sealed with beta's own secret key, not alpha's");
  check(!fs.readFileSync(path.join(BASE, "beta.db")).includes(KEY), "beta's database has no key in plain");
  check(seen(alpha)[0].runs_on === null, "alpha says it runs it here");

  // ---------- one hub runs it ----------
  await sleep(1500);
  check(Object.keys(beta.tasks).length === 0 && !beta.c.runs("linear"), "beta brings in no task while alpha runs it");

  // A setting changed on beta comes back to alpha (its keys as they were), and alpha's next sync follows it.
  await beta.c.save({ id: "linear", states: ["unstarted", "started", "backlog"] }, { uid: ME, by: "oscar" });
  const third = await until(() => alpha.tasks[issueTaskId(ME, "linear", issueId("ENG-3"))]);
  check(third && seen(alpha)[0].states.includes("backlog") && seen(alpha)[0].key_set, "a setting changed on beta reaches alpha, which brings in what it now asks for");
  check(Object.keys(beta.tasks).length === 0, "and beta still syncs nothing itself");

  // ---------- alpha goes away: beta takes over ----------
  unlink();
  alpha.c.stop();
  const took = await until(() => beta.c.runs("linear") && Object.keys(beta.tasks).length === 3, 5000);
  check(took, "alpha gone, beta takes the lease once it lapses, and syncs");
  check(Object.keys(beta.tasks).sort().join() === Object.keys(alpha.tasks).sort().join(), "and brings in the same issues as the same tasks, so the two hubs' copies are one");

  // ---------- two hubs that both took it ----------
  const mine = beta.c.share().leases.linear;
  const earlier = new Date(Date.parse(mine.since) - 1000).toISOString();
  const later = new Date(Date.parse(mine.since) + 1000).toISOString();
  const until5 = new Date(Date.now() + 5000).toISOString();
  beta.c.takeShared({ leases: { linear: { machine: ALPHA, since: later, until: until5 } } }, "alpha");
  check(beta.c.runs("linear"), "beta keeps it from a hub that took it after beta did");
  beta.c.takeShared({ leases: { linear: { machine: ALPHA, since: earlier, until: until5 } } }, "alpha");
  check(!beta.c.runs("linear") && seen(beta)[0].runs_on === "alpha", "and gives it up to one that had it first");
  beta.c.takeShared({ leases: { linear: { machine: "m-gamma", since: "2001-01-01T00:00:00.000Z", until: until5 } } }, "alpha");
  check(seen(beta)[0].runs_on === "alpha", "a lease for a machine that isn't a hub isn't taken");
  await until(() => beta.c.runs("linear"), 7000);

  // ---------- a sign-in, renewed once ----------
  alpha = makeHub(ALPHA, "alpha.db", alpha.key);
  link(alpha, beta);
  linear.oauth.access.set("lin_oauth_first", "me");
  linear.oauth.refresh.set("lin_refresh_first", "me");
  await beta.c.signedIn(ME, "oscar", {}, { access_token: "lin_oauth_first", refresh_token: "lin_refresh_first", expires_at: new Date(Date.now() + 5 * 60e3).toISOString() }, "linear");
  const renewed = await until(() => seen(alpha)[0]?.via === "app" && row(alpha) && beta.c.share().connectors[0].keys.api_key !== "lin_oauth_first" && alpha.c.share()?.connectors[0]?.keys.api_key === beta.c.share().connectors[0].keys.api_key);
  await sleep(800);
  const refreshes = linear.oauth.seen.filter((p) => p.grant_type === "refresh_token");
  check(renewed && refreshes.length === 1, `the hub that runs it renews its sign-in once, and the other gets the new tokens (${refreshes.length} renewals)`);
  check(!alpha.c.runs("linear") && beta.c.runs("linear"), "alpha, back, leaves it to beta, which holds its lease");

  // ---------- your primary hub runs it ----------
  primaryIs = ALPHA;
  check(await until(() => alpha.c.runs("linear") && !beta.c.runs("linear") && seen(beta)[0]?.runs_on === "alpha", 4000), "alpha, made your primary, runs it at once though beta held its lease, and beta says alpha runs it");
  primaryIs = BETA;
  check(await until(() => beta.c.runs("linear") && !alpha.c.runs("linear"), 4000), "and beta, made primary again, takes it back");
  primaryIs = null;

  // ---------- removed on one, removed on the others ----------
  check(beta.c.remove("linear", ME), "removed on beta");
  check(await until(() => seen(alpha).length === 0), "and gone from alpha");
  await sleep(300);
  check(seen(beta).length === 0, "and not brought back to beta by alpha's copy");

  // ---------- what stays where it is ----------
  await alpha.c.save({ kind: "linear", api_key: "$TEST_LINEAR_KEY", every: 1 }, { uid: ME, by: "oscar", env: true });
  await alpha.c.save({ kind: "linear", api_key: ALICE_KEY, every: 1 }, { uid: "u2", by: "alice" });
  await sleep(400);
  check(alpha.c.share().connectors.length === 0 && seen(beta).length === 0 && beta.c.list("u2").connectors.length === 0, "a key named from alpha's environment, and someone else's connector, stay on alpha");
  check(alpha.c.runs(seen(alpha)[0].id), "and alpha runs its own environment's connector itself");
  unlink();
  beta.hub.on = false;
  check(beta.c.share() === null && "error" in beta.c.takeShared(alpha.c.share(), "alpha"), "a page that isn't a hub sends none, and takes none");
  beta.hub.on = true;

  // A spoke drops those the hubs sent it, and keeps its own.
  const another = await alpha.c.save({ kind: "linear", api_key: KEY, every: 1 }, { uid: ME, by: "oscar" });
  await beta.c.save({ kind: "linear", api_key: KEY, every: 1 }, { uid: ME, by: "oscar" });
  send(alpha, beta);
  const kept = beta.c.list(ME).connectors.map((x) => x.id);
  check(kept.includes(another.id) && kept.length === 2, `beta took alpha's other Linear connector beside its own (${kept})`);
  const future = new Date(Date.now() + 60e3).toISOString();
  beta.c.takeShared({ connectors: [{ id: "linear", kind: "linear", data: { kind: "linear", name: "Their Linear", owner: "oscar", made: ALPHA, changed: future, keys_at: future }, keys: { api_key: ALICE_KEY } }] }, "alpha");
  check(beta.c.list(ME).connectors.find((x) => x.id === "linear")?.name === "Linear" && String(row(beta, "linear")?.api_key).startsWith("sealed:") && beta.c.share().connectors.find((x) => x.id === "linear")?.keys.api_key === KEY, "another hub's connector of the same id, set up there on its own, doesn't take the place of beta's");
  check(beta.c.dropShared(BETA) === 1 && beta.c.list(ME).connectors.length === 1 && !beta.c.list(ME).connectors.some((x) => x.id === another.id), "and drops it as it becomes a spoke, keeping its own");

  // ---------- the transport ----------
  const bodies: Json[] = [];
  const t = createHubConnectors({
    peers: () => [{ name: "beta", machine: BETA, key: "k", site: "https://beta.example", added: "" }, { name: "gamma", machine: "m-gamma", key: "k", site: "https://gamma.example", added: "" }] as never,
    fetch: async (r, p, init) => {
      if (p === CONNECTORS_PATH) bodies.push({ to: r.name, ...JSON.parse(init.body) });
      return new Response("{}", { status: 200 });
    },
    isHub: (m) => m === BETA,
    share: () => ({ connectors: [{ id: "x", kind: "linear", data: { kind: "linear", name: "Linear" }, keys: { api_key: "k" } }], gone: {}, leases: {} }),
    log: () => {},
  });
  const row1 = { name: "beta", machine: BETA, key: "k", site: "https://beta.example", added: "" } as never;
  await t.sendTo(row1);
  await t.sendTo(row1);
  t.forget();
  await t.sendTo(row1);
  check(bodies.map((b) => b.connectors.length).join() === "1,0,1", `the keys go again only once they changed, or the page said hello again (${bodies.map((b) => b.connectors.length)})`);
  t.soon(0);
  await sleep(100);
  check(!bodies.some((b) => b.to === "gamma"), "and never to a page that isn't a hub");
} finally {
  unlink();
  alpha.c.stop();
  beta.c.stop();
  linear.close();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
