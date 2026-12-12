#!/usr/bin/env node
// Thread bird names: pool integrity (BIRDS), uniform hashing (bird), and names no other thread has (freeName).
// Run: node test/birds.ts

import { BIRDS, namesThread, wholeName } from "../plugin/shared/ids.ts";
import { bird } from "../plugin/lib/common.ts";
import { freeName, pinsOf, pinTexts } from "../plugin/shared/reducers/sessions.ts";
import { namesNear } from "../server/names.ts";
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
check(freeName(mk([["s0", "kestrel"]]), { label: "kestrel" }, "s1") === "kestrel 2", "a bird another thread has gets a number, not another bird");
check(freeName(mk([["s0", "kestrel", { state: "done" }], ["s2", "kestrel 2", { archived: true }]]), { label: "kestrel" }, "s1") === "kestrel 3", "ended and archived threads keep their names: a new thread doesn't take one");
check(freeName(mk([["s0", "kestrel"], ["s3", "kestrel 3"]]), { label: "kestrel" }, "s1") === "kestrel 2", "the first number no thread has");
check(freeName(mk([]), { label: "kestrel" }, "s1", ["kestrel", "kestrel 2"]) === "kestrel 3", "names its person's other machines have are taken too");
check(freeName(mk([["s1", "kestrel"]]), { label: "kestrel" }, "s1") === "kestrel", "its own thread saying hello again doesn't take its name from itself");
check(freeName(mk([["s0", "kestrel"]]), { label: "kestrel", named: true }, "s1") === "kestrel", "a hand-picked label stays even when taken");
check(freeName(mk([["s0", "my thread"]]), { label: "my thread" }, "s1") === "my thread", "a label that isn't a bird stays as it is");
check(wholeName("kite 2", "Claude") === "Claude kite 2" && wholeName(null, "Codex") === "Codex" && wholeName("Juno", "Juno") === "Juno", "a thread's whole name is its agent's, then its bird");
check(namesThread("kite 2", "kite 2", "Claude") && namesThread("claude KITE 2", "kite 2", "Claude") && !namesThread("kite", "kite 2", "Claude") && !namesThread("Codex kite 2", "kite 2", "Claude"), "an agent names a thread by its bird or its whole name, nothing else");

// A thread's words name other threads by their birds, or by their whole names ("Claude firecrest"); each name is
// pinned to the thread it meant as it's written, so a bird that comes back later, or another agent's, can't take it.
const agents = { claude: { id: "claude", name: "Claude" }, codex: { id: "codex", name: "Codex" } } as unknown as State["agents"];
const at = (s: string) => `2026-12-01T${s}:00.000Z`;
const pinState = {
  agents,
  sessions: Object.fromEntries(
    (
      [
        ["fc-old", "firecrest", "claude", { state: "done", updated: at("09:00") }],
        ["fc-now", "firecrest", "claude", { state: "idle", updated: at("08:00") }],
        ["fc-codex", "firecrest", "codex", { state: "idle", updated: at("10:00") }],
        ["osp-done", "osprey", "claude", { state: "done", updated: at("07:00") }],
        ["osp-later", "osprey", "claude", { state: "done", updated: at("07:30") }],
        ["me", "hawfinch", "claude", { state: "idle", updated: at("10:00") }],
      ] as Array<[string, string, string, Partial<Session>]>
    ).map(([id, label, agent, extra]) => [id, { id, label, agent, ...extra } as Session]),
  ),
};
const pins = pinsOf(pinState, "me", ["Claude firecrest lands first; Codex firecrest after. osprey is done, hawfinch waits."]);
check(pins?.["Claude firecrest"] === "fc-now", "a whole name is pinned to that agent's open thread, not a done one with the same bird", JSON.stringify(pins));
check(pins?.["Codex firecrest"] === "fc-codex", "another agent's thread with the same bird keeps its own", JSON.stringify(pins));
check(pins?.osprey === "osp-later", "with none open, a bird is pinned to the latest thread that had it", JSON.stringify(pins));
check(!pins?.hawfinch && !pins?.firecrest, "its own name, and a bird already read as part of a whole name, aren't pinned", JSON.stringify(pins));
check(pinsOf(pinState, "me", ["firecrests and /tmp/osprey stay words"]) === null, "a bird inside a word or a path names nothing");
check(JSON.stringify(pinTexts({ t: "session.shape", shape: { verdict: "done", line: "Claude firecrest merged", cards: [{ title: "osprey" }] } } as { t: string })) === JSON.stringify(["done", "Claude firecrest merged", "osprey"]), "a turn's shape is read by its text");
check(pinTexts({ t: "session.flag" }) === null, "an op with no words names nothing");

// The server: a pinned name means its thread, whatever the guess around it says.
const viewed = Object.values(pinState.sessions).map((s) => ({ ...s, started: at("06:00") }));
const from = { id: "me", label: "hawfinch", agent: "claude", started: at("06:00"), state: "idle", updated: at("10:00") };
const guessed = namesNear(viewed, from).get("firecrest")?.id;
check(guessed === "fc-codex", "unpinned, the server guesses the latest firecrest", guessed);
const pinnedNames = namesNear(viewed, { ...from, pins: { firecrest: "fc-now", "Claude firecrest": "fc-now" } });
check(pinnedNames.get("firecrest")?.id === "fc-now" && pinnedNames.get("Claude firecrest")?.label === "firecrest", "pinned, a name links to the thread it meant", JSON.stringify([...pinnedNames]));
check(!namesNear(viewed, { ...from, pins: { kite: "gone" } }).has("kite"), "a pin to a thread the person can't see names nothing");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
