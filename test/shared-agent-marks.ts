#!/usr/bin/env node
// An agent two of a person's machines reach (an OpenClaw gateway's) is one agent on the page, and what its person sets
// on it is set on both machines' copies. Each machine has a mark of its own for it (server/api/marks.ts): when the two
// say otherwise, the later one counts, and the other says so too from then on. They used to take turns setting theirs
// over each other's each time either machine said anything, so an agent disabled on the page came back within seconds.
// Run: node test/shared-agent-marks.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shared-marks-"));
for (const k of Object.keys(process.env)) if (k.startsWith("AGENTBOOK_")) delete process.env[k];
process.env.AGENTBOOK_HOME = home;
process.env.AGENTBOOK_SERVER_HOME = path.join(home, "server");

const { commit, relay, state, storage } = await import("../server/core/state.ts");
const { PeerTables } = await import("../plugin/shared/storage/peers.ts");
const { machineOfDevice } = await import("../server/core/machines.ts");
const { agentRef, markAll, postRef } = await import("../server/core/refs.ts");
const { hear, startMarks } = await import("../server/api/marks.ts");
const { markId } = await import("../plugin/shared/marks.ts");

const pass = (what: string) => console.log(`PASS  ${what}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const AGENT = "openclaw-scout";
const T0 = "2026-12-19T21:56:05.813Z";

try {
  const machines = ["tower", "laptop"].map((name, i) => {
    storage.use(PeerTables).put({ name, machine: `m-${name}`, key: `k-${name}`, linked: T0 } as never);
    const D = relay.device(`d-${name}`, { name, user_id: "owner" });
    D.store.commit({ t: "agent.hello", agent: AGENT, agent_name: "Scout", kind: "openclaw", host: "tower" });
    D.store.commit({ t: "session.hello", proc: `openclaw:${i}`, session_id: "chat-1", agent: AGENT, agent_name: "Scout", kind: "openclaw" });
    relay.idOf(D, AGENT);
    relay.idOf(D, "chat-1");
    return D;
  });
  const [tower, laptop] = machines;
  assert.deepEqual(machines.map(machineOfDevice), ["m-tower", "m-laptop"]);
  assert.equal(relay.twins(tower, AGENT).length, 2, "both machines' Scout is one agent");
  startMarks(() => true);

  // How many times each copy is set while both machines go on saying things.
  let sets = 0;
  for (const D of machines) D.store.onChange((op: { t?: string }) => void (op.t === "agent.hidden" && sets++));
  const talk = async (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) for (const D of machines) hear(D);
  };
  const markOf = (machine: string, of: "agent" | "post", local: string) => state.thread_marks[markId(of, machine, local)]?.set;
  const hidden = () => machines.map((D) => !!D.store.state.agents[AGENT].hidden);

  // The laptop's mark says it was enabled, long ago; its person disables it now, on the tower's.
  commit({ t: "mark.set", id: markId("agent", "m-laptop", AGENT), machine: "m-laptop", of: "agent", local: AGENT, set: { hidden: { v: false, at: T0 } } });
  const ref = agentRef(relay.idOf(tower, AGENT));
  const other = ref.D === tower ? "m-laptop" : "m-tower";
  if (other === "m-tower") commit({ t: "mark.set", id: markId("agent", "m-tower", AGENT), machine: "m-tower", of: "agent", local: AGENT, set: { hidden: { v: false, at: T0 } } });
  markAll(ref, "agent", { t: "agent.hidden", hidden: true });
  assert.deepEqual(hidden(), [true, true]);
  await talk(3500);
  assert.deepEqual(hidden(), [true, true]);
  assert.equal(sets, 2, `each copy is set once, not over and over (${sets})`);
  pass("an agent both machines reach stays disabled, whatever the other machine's older mark says");

  assert.equal(markOf(other, "agent", AGENT).hidden.v, true);
  assert.equal(markOf("m-tower", "agent", AGENT).hidden.at, markOf("m-laptop", "agent", AGENT).hidden.at);
  pass("the older mark says so too, so a page with older code settles on it as well");

  markAll(agentRef(ref.id), "agent", { t: "agent.hidden", hidden: false });
  await talk(2500);
  assert.deepEqual(hidden(), [false, false]);
  assert.equal(sets, 4);
  pass("enabled again, it stays enabled");

  // A thread of that agent's: the same.
  const thread = postRef(relay.idOf(tower, "chat-1"));
  const rest = thread.D === tower ? "m-laptop" : "m-tower";
  commit({ t: "mark.set", id: markId("post", rest, "chat-1"), machine: rest, of: "post", local: "chat-1", set: { hidden: { v: true, at: T0 }, dismissed: { v: "x", at: T0 } } });
  markAll(thread, "post", { t: "session.flag", hidden: false });
  await talk(2500);
  assert.deepEqual(machines.map((D) => !!D.store.state.sessions["chat-1"].hidden), [false, false]);
  assert.deepEqual(machines.map((D) => D.store.state.sessions["chat-1"].dismissed), ["x", "x"]);
  pass("so does what's set on one of its threads, and what only one machine's mark says is still set on both");
  void laptop;
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log("\nAll passed.");
process.exit(0);
