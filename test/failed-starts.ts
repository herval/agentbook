#!/usr/bin/env node
// How long a start that couldn't start stays on the page: the page lists a machine's starts from publicState, which
// kept every start for 10 minutes. A failed one went with them, Retry and all, while its server could still send it
// again for two days.
// Run: node test/failed-starts.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Storage } from "../plugin/shared/storage.ts";
import { createStore, FAILED_START_KEPT_MS, publicState } from "../plugin/shared/store.ts";
import { RelayTables } from "../server/storage/relay.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-failed-starts-"));
const store = createStore({ file: path.join(HOME, "agentbook.db"), filesDir: path.join(HOME, "files"), legacy: false });
try {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const start = (lid: string, at: string, error: string | null, more = {}) => {
    store.ingest({ t: "launch.add", lid, agent: "claude", root: HOME, prompt: lid, ...more });
    if (error) store.ingest({ t: "launch.fail", lid, error });
    store.state.launches[lid].at = at; // as if it went then
  };
  start("going", ago(60e3), null);
  start("went", ago(20 * 60e3), null);
  start("failed", ago(20 * 60e3), "Claude Code isn't installed here (no `claude` command).");
  start("archived", ago(20 * 60e3), "fatal: the remote end hung up unexpectedly");
  store.ingest({ t: "launch.archive", lid: "archived" });
  start("woken", ago(20 * 60e3), "Couldn't resume it.", { post: "s1", resume: true });
  start("old", ago(FAILED_START_KEPT_MS + 60e3), "fatal: the remote end hung up unexpectedly");
  const listed = new Set(publicState(store.state).launches.map((l) => l.id));

  check(listed.has("going") && !listed.has("went"), "a start is listed for 10 minutes, as before");
  check(listed.has("failed"), "one that couldn't start is still listed after that, for its Retry");
  check(!listed.has("archived"), "but not once it's archived");
  check(!listed.has("woken"), "nor one of a thread's, which that thread shows");
  check(!listed.has("old"), `nor after ${FAILED_START_KEPT_MS / 86400e3} days, when its server no longer has what Retry sends`);

  // The ones a machine refused, by what it answered: each launch's last try.
  const storage = Storage.at(path.join(HOME, "relay.db")).hold();
  const tables = storage.use(RelayTables);
  let n = 0;
  const sent = (lid: string, at: string, result?: object, device = "d1") => {
    const cid = `c${n++}`;
    tables.queueCommand({ cid, device, kind: "post.start", args: { lid, agent: "claude", prompt: 'Fix "error" in the log' }, at });
    if (result) tables.finishCommand(device, cid, result);
  };
  sent("no", ago(50e3), { error: "Its folder isn't trusted." });
  sent("yes", ago(50e3), { ok: true });
  sent("then-yes", ago(50e3), { error: "Busy." });
  sent("then-yes", ago(40e3), { ok: true });
  sent("then-waits", ago(50e3), { error: "Busy." });
  sent("then-waits", ago(40e3));
  sent("then-no", ago(50e3), { error: "Busy." });
  sent("then-no", ago(40e3), { error: "Still busy." });
  sent("null", ago(50e3), { error: null, said: "no \"error\"" });
  sent("before", ago(90e3), { error: "Busy." });
  sent("elsewhere", ago(50e3), { error: "Busy." }, "d2");
  const refused = tables.refusedStarts("d1", ago(60e3));
  check(refused.map((c) => `${c.args.lid}: ${c.result.error}`).sort().join() === "no: Its folder isn't trusted.,then-no: Still busy.", `a machine's refused starts are the last try of each, when that's what failed (${refused.map((c) => c.args.lid).join()})`);
  storage.release();
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  store.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
