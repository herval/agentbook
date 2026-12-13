#!/usr/bin/env node
// A machine's view is made again only when something it shows changed (server/relay.ts, view): every page's push and
// request asks for it, and a machine with thousands of threads takes tens of milliseconds to make. Checked on the
// relay itself: asked again with nothing changed, it's the one it made; an op, what the machine says of itself, its
// going on or off, another machine going off, and time each make it again, with what changed in it.
// Run: node test/view-cache.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRelay } from "../server/relay.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-view-cache-"));
const accounts = { byId: (id: string) => (id === "u1" ? { id: "u1", username: "oscar" } : null), deviceById: () => null };
let heard = 0;
const relay = createRelay({ home: HOME, accounts, onChange: () => void heard++ });
const seqs = new Map<string, number>();
const send = (D, ops: [string, Record<string, unknown>][], info = null) =>
  relay.ingest(D, {
    ops: ops.map(([kind, args]) => {
      seqs.set(D.id, (seqs.get(D.id) || 0) + 1);
      return { kind, seq: seqs.get(D.id), at: new Date().toISOString(), args };
    }),
    info,
  });
const on = (D) => Object.assign(D, { seen: Date.now(), polled: Date.now(), polls: 1 });
const off = (D) => Object.assign(D, { seen: 0, polled: 0, polls: 0 });
const realNow = Date.now;

try {
  const A = on(relay.device("dA", { name: "laptop", user_id: "u1" }));
  const B = on(relay.device("dB", { name: "tower", user_id: "u1" }));
  send(A, [["post.hello", { proc: "claude-1", session_id: "s1", agent: "claude", label: "wren", prompt: "Fix the build" }]]);
  send(B, [["post.hello", { proc: "claude-2", session_id: "s2", agent: "claude", label: "kite", prompt: "Write the notes" }]]);

  const first = relay.view(A);
  check(relay.view(A) === first, "asked again with nothing changed, it's the view it made");
  send(B, [["post.hello", { proc: "claude-3", session_id: "s3", agent: "claude", label: "heron", prompt: "Another" }]]);
  check(relay.view(A) === first, "another machine's thread doesn't make it again");
  check(heard > 0, "what changed is still heard as ever (onChange)");
  // Between its polls, as a machine is: on (it polled a moment ago), none open.
  Object.assign(A, { polls: 0, polled: Date.now() });
  const polled = heard;
  await relay.takeCommands(A, 0, { closed: false });
  await relay.takeCommands(A, 0, { closed: false });
  check(heard > polled && relay.view(A) === first, "its long polls coming and going are heard, and don't make it again (a machine polls every second or two)");

  A.store.commit({ t: "session.flag", post: "s1", archived: true });
  const archived = relay.view(A);
  check(archived !== first && archived.sessions.find((s) => s.id === "s1")?.archived === true, "an op on it shows at once");

  send(A, [], { "post:s1": { live: { text: "running the tests" } } });
  const said = relay.view(A);
  check(said !== archived && JSON.stringify(said.live.s1 || null).includes("running the tests"), "what it says of itself shows at once");

  off(A);
  const gone = relay.view(A);
  check(gone !== said && !gone.live.s1, "going off shows at once: nothing's live on a machine that's off");
  on(A);
  check(relay.view(A) !== gone && JSON.stringify(relay.view(A).live.s1 || null).includes("running the tests"), "and coming back on");

  const before = relay.view(A);
  off(B);
  check(relay.view(A) !== before, "another machine going off makes it again (a thread they share shows from one that's on)");

  const settled = relay.view(A);
  Date.now = () => realNow() + 11_000;
  check(relay.view(A) !== settled, "and so does time: what shows for a while (a start, a question just answered) goes");
} finally {
  Date.now = realNow;
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
