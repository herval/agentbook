#!/usr/bin/env node
// What of a question fits in a compact row's box, and what opens first (web/lib/row-ask.ts).
// Run: node test/row-ask.ts

import assert from "node:assert/strict";
import { rowAsk, rowReply, startOf } from "../web/lib/row-ask.ts";
import type { TurnShape } from "../plugin/shared/types.ts";

const q = (kind: string, extra: { detail?: string; preview?: string } = {}) => ({ kind, detail: "", preview: "", ...extra });
const opts = (...labels: string[]) => labels.map((label) => ({ label }));
const long = "x".repeat(300);

assert.deepEqual(rowAsk(q("permission", { detail: "Apply the plan", preview: "terraform apply" }), opts("Allow", "Deny")), { how: "buttons", open: "" }, "a command you can read whole is allowed on the row");
for (const [why, preview] of [["a long command", long], ["one of several lines", "cd /tmp\nrm -rf build"]]) assert.deepEqual(rowAsk(q("permission", { preview }), opts("Allow", "Deny")), { how: "", open: "See it all" }, `${why} has no Allow until it's read`);
assert.deepEqual(rowAsk(q("approve", { detail: long }), opts("Use v2", "Keep v1")), { how: "", open: "See it all" }, "nor has an approval with more to say");
assert.deepEqual(rowAsk(q("approve"), opts("Signed in", "Not now")), { how: "buttons", open: "" });
assert.deepEqual(rowAsk(q("choice"), opts("Merge now", "Merge after the next release", "Not yet")), { how: "buttons", open: "" });
assert.deepEqual(rowAsk(q("choice"), [{ label: "Outline", detail: "matches the system icons" }, { label: "Filled" }]), { how: "buttons", open: "Compare" }, "what each option means is a press away");
assert.deepEqual(rowAsk(q("choice"), opts("a", "b", "c", "d", "e")), { how: "", open: "Pick from 5" });
assert.deepEqual(rowAsk(q("choice"), opts("a", long)), { how: "", open: "Pick from 2" });
assert.deepEqual(rowAsk(q("choice", { preview: long }), opts("a", "b")), { how: "", open: "See it all" });
assert.deepEqual(rowAsk(q("multi"), opts("a", "b", "c")), { how: "", open: "Pick from 3" });
assert.deepEqual(rowAsk(q("text"), []), { how: "text", open: "" });
assert.deepEqual(rowAsk(q("text", { detail: long }), []), { how: "", open: "Answer" });
assert.deepEqual(rowAsk(q("file"), []), { how: "file", open: "" });
assert.deepEqual(rowAsk(q("secret"), []), { how: "", open: "Add the key" });

assert.equal(startOf("cd /srv/app\nrm -rf build"), "cd /srv/app…", "a command that opens first says how it starts");
assert.equal(startOf(long).length, 81);

const shape = (x: object) => x as TurnShape;
const act = { label: "Go", says: "Go" };
assert.deepEqual(rowReply(null), { open: "Read it", inside: false });
assert.deepEqual(rowReply(shape({ verdict: { kind: "needs_you", line: "Which?" }, replies: ["A", "B"] })), { open: "Read it", inside: false }, "the replies it suggests are the answers");
assert.deepEqual(rowReply(shape({ move: { steps: [{ text: "a" }, { text: "b" }], done: act } })), { open: "2 steps", inside: true });
assert.deepEqual(rowReply(shape({ cards: [{ title: "a", actions: [act] }, { title: "b", actions: [act] }, { title: "only to read" }] })), { open: "Pick from 2", inside: true });
assert.deepEqual(rowReply(shape({ drafts: [{ kind: "email", subject: "Hi" }], replies: ["Send it"] })), { open: "Read it", inside: true }, "a draft is read before it's sent");
assert.deepEqual(rowReply(shape({ verdict: { kind: "needs_you", line: "x", open: [{ text: "Push", whose: "me" }] }, replies: ["Not now"] })), { open: "Read it", inside: true }, "lines to tick are in the reply");

console.log("ok  a compact row's box: what's answered on it, and what opens first");
