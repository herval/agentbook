#!/usr/bin/env node
// Thread bird names: pool integrity (BIRDS), uniform hashing (bird), and collision-free allocation (freeName).
// Run: node test/birds.ts

import { BIRDS } from "../plugin/shared/ids.ts";
import { bird } from "../plugin/lib/common.ts";
import { freeName } from "../plugin/shared/reducers/sessions.ts";
import type { Session, State } from "../plugin/shared/types.ts";

let failures = 0;
const check = (cond: unknown, label: string, detail?: unknown): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && detail !== undefined ? ` (${detail})` : ""}`);
  if (!cond) failures++;
};

const ORIGINAL = [
  "osprey", "wren", "kite", "heron", "finch", "swift", "tern", "lark",
  "robin", "egret", "plover", "jay", "owl", "crane", "ibis", "rook",
  "gull", "petrel", "dove", "hawk", "raven", "swallow", "starling", "sparrow",
];

check(BIRDS.length >= 200, "pool has at least 200 birds", BIRDS.length);
check(new Set(BIRDS).size === BIRDS.length, "every bird name is unique", `${new Set(BIRDS).size}/${BIRDS.length}`);
const bad = BIRDS.filter((b) => !/^[a-z]{3,11}$/.test(b));
check(bad.length === 0, "every bird name is a short lowercase word", bad.join(", "));
const missing = ORIGINAL.filter((b) => !BIRDS.includes(b));
check(missing.length === 0, "all 24 original birds remain in the pool", missing.join(", "));

// Uniform hashing: every bird is hit and the spread across 20,000 keys has no single-byte modulo bias.
const counts = new Map<string, number>();
const N = 20_000;
for (let i = 0; i < N; i++) {
  const b = bird(`host-${i}`);
  counts.set(b, (counts.get(b) || 0) + 1);
}
const vals = BIRDS.map((b) => counts.get(b) || 0);
const avg = N / BIRDS.length;
const min = Math.min(...vals);
const max = Math.max(...vals);
check(counts.size === BIRDS.length && min > avg * 0.5 && max < avg * 1.6, "bird() hashes evenly across the whole pool", `min=${min} max=${max} avg=${avg.toFixed(1)}`);

const mk = (entries: Array<[string, string, Partial<Session>?]>): Pick<State, "sessions"> => ({
  sessions: Object.fromEntries(entries.map(([id, label, extra]) => [id, { id, label, state: "idle", ...extra } as Session])),
});

check(freeName(mk([]), { label: "kestrel" }, "s1") === "kestrel", "free preferred bird is kept");
check(freeName(mk([["s0", "kestrel"]]), { label: "kestrel" }, "s1") === BIRDS[(BIRDS.indexOf("kestrel") + 1) % BIRDS.length], "taken bird advances to the next free bird");
check(freeName(mk([["s0", "kestrel", { state: "done" }], ["s2", "kestrel", { archived: true }]]), { label: "kestrel" }, "s1") === "kestrel", "done and archived threads do not block a bird name");
check(freeName(mk([["s0", "kestrel"]]), { label: "kestrel", named: true }, "s1") === "kestrel", "a hand-picked label stays even when taken");

// All base birds taken, plus heron 2..5 taken: a thread preferring heron takes the next bird's `2`, not `heron 6`.
const full = mk([
  ...BIRDS.map((b, i): [string, string] => [`base-${i}`, b]),
  ["h2", "heron 2"],
  ["h3", "heron 3"],
  ["h4", "heron 4"],
  ["h5", "heron 5"],
]);
const nextAfterHeron = BIRDS[(BIRDS.indexOf("heron") + 1) % BIRDS.length];
check(freeName(full, { label: "heron" }, "new-1") === `${nextAfterHeron} 2`, "numbered fallback fills `2` across other birds before bumping to higher numbers");

// Once every bird has both base and `2`, it advances to `3` on the preferred bird.
const fullTwo = mk([
  ...BIRDS.map((b, i): [string, string] => [`base-${i}`, b]),
  ...BIRDS.map((b, i): [string, string] => [`two-${i}`, `${b} 2`]),
]);
check(freeName(fullTwo, { label: "heron" }, "new-2") === "heron 3", "advances to `3` on the preferred bird once every bird has `2`");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
