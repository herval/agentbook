#!/usr/bin/env node
// What a machine says of itself goes to every page it sends to, and is made once for all of them (plugin/cli/uplink.ts,
// every and madeOnce): they ask at the same moment, and what's made is let go of right after, so a change shows at each
// page's next look, whether anything announced it or not. A page added later looks when the others do, and one that
// stops leaves the others going.
// Run: node test/shared-status.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../plugin/shared/store.ts";
import { createUplink, madeOnce } from "../plugin/cli/uplink.ts";

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shared-status-")));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 8000): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (fn()) return true;
  return false;
};

// ---------- made once, and never old ----------
{
  let v = 1;
  let made = 0;
  const get = madeOnce(() => (made++, { v }));
  check(get() === get() && made === 1, "asked for twice in one go: made once");
  v = 2;
  await null;
  check(get().v === 2 && made === 2, "a moment later, it's made again, with what changed since");
  await null;
  let bad = true;
  const fails = madeOnce(() => {
    if (bad) throw new Error("no");
    return "made";
  });
  let threw = false;
  try {
    fails();
  } catch {
    threw = true;
  }
  bad = false;
  check(threw && fails() === "made", "one that couldn't be made isn't kept");
}

// ---------- three pages of one machine ----------
const store = createStore({ file: path.join(BASE, "agentbook.db"), filesDir: path.join(BASE, "files"), legacy: false, acks: true });
store.commit({ t: "session.hello", proc: "p1", session_id: "s1", agent: "claude", label: "wren", kind: "claude-code" });
let version = 1;
let made = 0;
let asked = 0;
const machine = madeOnce(() => (made++, { version }));
const pageFor = (name: string, peer: string | null) => {
  const got: { at: number; version: number }[] = [];
  const transport = {
    name,
    hello: async () => ({ cursor: 0, empty: false }),
    push: async (b) => {
      if (b.info?.machine) got.push({ at: Date.now(), version: b.info.machine.version });
      return { acked: b.ops.at(-1)?.seq };
    },
    commands: () => new Promise<never>(() => {}),
    result: async () => ({}),
    ask: async () => ({}),
  };
  const up = createUplink({ store, transport: transport as never, info: () => (asked++, { machine: { ...machine(), sent: name } }), onCommand: async () => ({}), epoch: "e", peer, whole: true });
  return { up, got, last: () => got.at(-1)?.version };
};
const own = pageFor("own", null);
const beta = pageFor("beta", "beta");
const gamma = pageFor("gamma", "gamma");
own.up.start();
await sleep(130); // not the same moment as the first
beta.up.start();
gamma.up.start();
check(await until(() => [own, beta, gamma].every((p) => p.last() === 1)), "each page gets what the machine says of itself");
await sleep(2100);
made = asked = 0;
version = 2;
const from = Date.now();
check(await until(() => [own, beta, gamma].every((p) => p.last() === 2)), "a change nothing announced gets to each");
const took = [own, beta, gamma].map((p) => p.got.at(-1).at - from);
check(Math.max(...took) - Math.min(...took) < 200, `at the same look, though they started apart (${took.join(", ")} ms)`);
check(asked === 3 && made === 1, `made once for the three of them (asked ${asked} times, made ${made})`);
version = 3;
for (const p of [own, beta, gamma]) p.up.infoChanged();
const said = Date.now();
check(await until(() => [own, beta, gamma].every((p) => p.last() === 3)) && Date.now() - said < 1500, `one that's announced goes at once (${Date.now() - said} ms)`);
await sleep(300);
made = asked = 0;
version = 4;
for (const p of [own, beta, gamma]) p.up.infoChanged();
store.commit({ t: "message.add", post: "s1", from: "agent", text: "done" });
check((await until(() => [own, beta, gamma].every((p) => p.last() === 4))) && made < asked && made <= 2, `and with a thread's change too, made once for all (asked ${asked} times, made ${made})`);
own.up.stop();
version = 5;
check((await until(() => beta.last() === 5 && gamma.last() === 5)) && own.last() === 4, "one page stopped: the others still hear, and it doesn't");
beta.up.stop();
gamma.up.stop();

fs.rmSync(BASE, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
