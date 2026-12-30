#!/usr/bin/env node
// What a spoke's agents may do with Tasks on a hub's page (server/api/cli.ts, spokeAsk): only with its own machine's, in
// whatever shape the ask names one. In one process, each ask through the route a machine's agentbook-cli calls.
// Run: node test/spoke-asks.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-spoke-asks-")));
process.env.AGENTBOOK_HOME = BASE;
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR"]) delete process.env[k];
const { commit, relay, state, storage } = await import("../server/core/state.ts");
const { AccountTables } = await import("../server/storage/accounts.ts");
const { PeerTables } = await import("../plugin/shared/storage/peers.ts");
const { sayHubs, sayOwnMachine } = await import("../server/core/machines.ts");
const { routes } = await import("../server/core/http.ts");
await import("../server/api/cli.ts");
const { newGoal } = await import("../plugin/shared/goals.ts");

type Loose = Record<string, any>;
const [HUB, SPOKE] = ["m-alpha", "m-gamma"];
sayOwnMachine(() => ({ id: HUB, name: "alpha" }));
sayHubs(() => [HUB]);
storage.use(AccountTables).insertUser({ id: "u1", username: "oscar", password: "x", role: "admin", created: new Date().toISOString() } as never);
storage.use(AccountTables).approveRequest("code", { id: "d-gamma", user_id: "u1", token_hash: "x", created: new Date().toISOString() }, () => ({ name: "gamma", replaces: [] }));
storage.use(PeerTables).put({ name: "gamma", machine: SPOKE, key: "k-gamma", site: null });

// One ask of gamma's, as it comes over iroh: its connection has proved its key.
async function ask(what: string, body: Loose): Promise<Loose> {
  const at = `/api/cli/ask/${what}`;
  const r = routes.find((x) => x.method === "POST" && x.re.test(at))!;
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: "POST", url: at, headers: { "content-type": "application/json" }, socket: { irohKey: "k-gamma", remoteAddress: "127.0.0.1" } });
  return new Promise((resolve, reject) => {
    let status = 0;
    const res = { req, headersSent: false, setHeader: () => res, getHeader: () => undefined, removeHeader: () => {}, on: () => res, once: () => res, writeHead: (code: number) => ((status = code), res), end: (text?: unknown) => resolve({ status, ...JSON.parse(String(text || "{}")) }) } as Loose;
    Promise.resolve(r.handler(req as never, res as never, { params: r.re.exec(at)!.groups || {}, query: new URLSearchParams() } as never)).catch(reject);
  });
}

try {
  // Gamma's thread, which leads by a goal, so it books work.
  await ask("tasks", { post: "lead" });
  const D = [...relay.devices.values()].find((x) => x.name === "gamma")!;
  const says = (op: Loose) => (D.store.ingest as (op: Loose) => unknown)({ at: new Date().toISOString(), ...op });
  says({ t: "agent.hello", agent: "claude", agent_name: "Claude Code", kind: "claude-code" });
  says({ t: "session.hello", proc: "p-lead", session_id: "lead", agent: "claude", agent_name: "Claude Code", kind: "claude-code", label: "lead", named: true, root: "/w" });
  says({ t: "session.goal", post: "lead", goal: newGoal("Every machine is patched", "you", new Date().toISOString()) });
  const lead = relay.idOf(D, "lead");
  const me = { post: "lead", agent: "claude" };
  // One of the hub's, that gamma's agent was put on: so it isn't that which keeps it from the task.
  for (const [tid, machine] of [["k-hub", HUB], ["k-own", SPOKE]]) {
    commit({ t: "task.add", tid, owner: "u1", machine, text: machine === HUB ? "Patch alpha" : "Patch gamma", from: lead } as never);
    commit({ t: "task.agents", tid, set: [{ agent: relay.idOf(D, "claude"), role: "edit" }] } as never);
  }
  const own = [await ask("tasks/book", { ...me, book: [{ task: "k-own", on: "3d" }] }), await ask("tasks/book", { ...me, book: { task: " k-own ", on: "4d" } })];
  check(own.every((r) => r.status === 200) && !!state.tasks["k-own"].day, "its own task it books for a day, in either shape an ask takes", JSON.stringify(own));
  const theirs = [
    await ask("tasks/book", { ...me, book: [{ task: "k-hub", on: "3d" }] }),
    await ask("tasks/book", { ...me, book: { task: "k-hub", on: "3d" } }),
    await ask("tasks/book", { ...me, book: [{ task: " k-hub ", on: "3d" }] }),
    await ask("tasks/book", { ...me, book: [{ task: ["k-hub"], on: "3d" }] }),
    await ask("threads", { ...me, do: "start", task: "k-hub" }),
    await ask("threads", { ...me, do: "start", task: "k-hub\n" }),
    await ask("threads", { ...me, do: "start", task: ["k-hub"] }),
  ];
  check(theirs.every((r) => r.status === 404 || r.status === 403) && !state.tasks["k-hub"].day, "the hub's it neither moves nor starts, however that's named", JSON.stringify(theirs));
  check(theirs.slice(0, 4).every((r) => /another machine's/.test(r.error)), "and hears whose that is", JSON.stringify(theirs.map((r) => r.error)));
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
