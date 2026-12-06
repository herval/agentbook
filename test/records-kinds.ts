#!/usr/bin/env node
// Which records a page sends another (server/records.ts), in one process with a stand-in for the other page: a page
// from before workspaces traveled (it doesn't say which kinds it takes) gets only what changes, as before; once it says
// it takes workspaces too (newer code), it gets every record again, once, the workspaces it never had included. And a
// copy of a workspace this page deleted, handed on by a hub that got it just before, doesn't bring it back.
// Run: node test/records-kinds.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-records-kinds-")));
process.env.AGENTBOOK_HOME = BASE;
// Sent only when the test says: never by itself, on a timer.
process.env.AGENTBOOK_RECORDS_SOON_MS = String(1e9);
for (const k of ["AGENTBOOK_SERVER_HOME", "AGENTBOOK_FILES", "AGENTBOOK_URL", "AGENTBOOK_PLUGIN_DIR"]) delete process.env[k];
const { commit, state } = await import("../server/core/state.ts");
const { sayHubs, sayOwnMachine } = await import("../server/core/machines.ts");
const { createRecords, RECORDS_PATH } = await import("../server/records.ts");

const ME = "m-alpha";
const PEER = { name: "beta", machine: "m-beta", key: "k-beta", site: "https://beta.example", added: new Date().toISOString() };
sayOwnMachine(() => ({ id: ME, name: "alpha" }));
sayHubs(() => [ME, PEER.machine]);

// The other page: what it was sent, and what it answers (`says`: the kinds it takes; undefined, an older page's).
let says: string[] | undefined;
let got: { kind: string; id: string; gone?: boolean }[][] = [];
const records = createRecords({
  peers: () => [PEER],
  isHub: () => true,
  listed: () => true,
  fetch: async (_row, p, init) => {
    if (p !== RECORDS_PATH) return new Response("{}", { status: 404 });
    got.push(JSON.parse(init.body).records);
    return new Response(JSON.stringify({ took: 0, ...(says ? { kinds: says } : {}) }), { status: 200 });
  },
});
const sent = () => got.flat();
const send = async () => {
  got = [];
  await records.sendTo(PEER);
  return sent();
};

try {
  // ---------- an older page ----------
  commit({ t: "task.add", tid: "plans", owner: "u1", text: "Plans" });
  commit({ t: "workspace.add", wid: "wapp", name: "app", folders: [{ machine: "alpha", path: "/dev/app" }], owner: "u1" });
  check(state.workspaces.wapp?.machine === ME, `a workspace added for this machine's folder is this machine's (${state.workspaces.wapp?.machine})`);
  says = undefined;
  const first = await send();
  check(first.some((r) => r.kind === "tasks" && r.id === "plans") && first.some((r) => r.kind === "workspaces" && r.id === "wapp"), `with no cursor yet, it gets every record (${first.map((r) => r.id)})`);
  commit({ t: "task.add", tid: "later", owner: "u1", text: "Later" });
  const next = await send();
  check(next.length === 1 && next[0].id === "later", `an older page then gets only what changed (${next.map((r) => r.id)})`);

  // ---------- it gets newer code, and says it takes workspaces ----------
  says = ["pages", "notes", "routines", "groups", "tasks", "workspaces"];
  commit({ t: "task.add", tid: "news", owner: "u1", text: "News" });
  const told = await send();
  check(told.length === 1 && told[0].id === "news", "the answer to what changed says it takes workspaces now");
  const again = await send();
  check(again.some((r) => r.kind === "workspaces" && r.id === "wapp") && again.some((r) => r.id === "plans"), `so it gets every record again, the workspace it had dropped too (${again.map((r) => r.id)})`);
  const then = await send();
  check(then.length === 0, `once (${then.map((r) => r.id)})`);
  check(!records.heard("beta", says), "and hearing it again changes nothing");

  // ---------- a workspace deleted here, and a stale copy of it ----------
  commit({ t: "workspace.remove", wid: "wapp" });
  const gone = await send();
  check(gone.length === 1 && gone[0].gone && gone[0].kind === "workspaces", `deleted, it goes as gone (${JSON.stringify(gone)})`);
  const copy = { kind: "workspaces", id: "wapp", record: { id: "wapp", name: "app", folders: [{ machine: "alpha", path: "/dev/app" }], owner: "u1", machine: ME, changed: "2000-01-01T00:00:00.000Z" }, rows: {} };
  check(records.take([copy], { machine: PEER.machine, hub: true }) === 0 && !state.workspaces.wapp, "a copy from before it was deleted, handed on by a hub, doesn't bring it back");
  const later = { ...copy, record: { ...copy.record, changed: new Date(Date.now() + 60e3).toISOString() } };
  check(records.take([later], { machine: PEER.machine, hub: true }) === 1 && !!state.workspaces.wapp, "one changed after it was deleted does");
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}

if (failures) console.log(`\n${failures} failed`);
else console.log("\nAll checks passed");
process.exit(failures ? 1 : 0);
