#!/usr/bin/env node
// What of a question fits in a compact row's box, and what opens first (web/lib/row-ask.ts).
// Run: node test/row-ask.ts

import assert from "node:assert/strict";
import { argLines } from "../plugin/shared/mcp-servers.ts";
import { rowAsk, rowReply, startOf } from "../web/lib/row-ask.ts";
import type { TurnShape } from "../plugin/shared/types.ts";

const q = (kind: string, extra: { detail?: string; preview?: string } = {}) => ({ kind, detail: "", preview: "", ...extra });
const opts = (...labels: string[]) => labels.map((label) => ({ label }));
const long = "x".repeat(300);

assert.deepEqual(rowAsk(q("permission", { detail: "Apply the plan", preview: "terraform apply" }), opts("Allow", "Deny")), { how: "buttons", open: "" }, "a command you can read whole is allowed on the row");
for (const [why, preview] of [["a long command", long], ["one of several lines", "cd /tmp\nrm -rf build"]]) assert.deepEqual(rowAsk(q("permission", { preview }), opts("Allow", "Deny")), { how: "", open: "Show all" }, `${why} has no Allow where it's folded`);
assert.deepEqual(rowAsk(q("approve", { detail: long }), opts("Use v2", "Keep v1")), { how: "", open: "Show all" }, "nor has an approval with more to say");
assert.deepEqual(rowAsk(q("approve"), opts("Signed in", "Not now")), { how: "buttons", open: "" });
assert.deepEqual(rowAsk(q("choice"), opts("Merge now", "Merge after the next release", "Not yet")), { how: "buttons", open: "" });
assert.deepEqual(rowAsk(q("choice"), [{ label: "Outline", detail: "matches the system icons" }, { label: "Filled" }]), { how: "buttons", open: "Compare" }, "what each option means is a press away");
assert.deepEqual(rowAsk(q("choice"), opts("a", "b", "c", "d", "e")), { how: "", open: "Pick from 5" });
assert.deepEqual(rowAsk(q("choice"), opts("a", long)), { how: "", open: "Pick from 2" });
assert.deepEqual(rowAsk(q("choice", { preview: long }), opts("a", "b")), { how: "", open: "Show all" });
assert.deepEqual(rowAsk(q("multi"), opts("a", "b", "c")), { how: "", open: "Pick from 3" });
assert.deepEqual(rowAsk(q("text"), []), { how: "text", open: "" });
assert.deepEqual(rowAsk(q("text", { detail: long }), []), { how: "", open: "Answer" });
assert.deepEqual(rowAsk(q("file"), []), { how: "file", open: "" });
assert.deepEqual(rowAsk(q("secret"), []), { how: "", open: "Add the key" });
const change = (kind: string, what: "remove" | "replace") => ({ ...q(kind), vault: { do: what, names: ["A_KEY"] } });
assert.deepEqual(rowAsk(change("approve", "remove"), opts("Remove", "Keep")), { how: "", open: "Show all" }, "folded, a change to your Vault has no Remove");
assert.deepEqual(rowAsk(change("secret", "replace"), []), { how: "", open: "Replace the key" });
const field = (label: string) => ({ label, kind: "text" as const });
assert.deepEqual(rowAsk({ ...q("form"), fields: [field("a"), field("b")] }, []), { how: "", open: "Fill in 2 fields" }, "a form is in the box whole, and folded says how many fields");

// A call to an MCP server on Connectors: what it would send is read before it's allowed, however short.
const mcp = (args: Record<string, unknown>) => ({ ...q("approve", { preview: JSON.stringify(args) }), mcp: { call: "k1", connector: "c1", name: "Gmail", server: "gmail", account: null, tool: "send_message", args } });
assert.deepEqual(rowAsk(mcp({ to: "maria@ledgerly.com" }), opts("Allow", "Always allow", "Deny")), { how: "", open: "Show all" }, "folded, a call to an MCP server has no Allow");
assert.deepEqual(rowAsk(mcp({}), opts("Allow", "Always allow", "Deny")), { how: "buttons", open: "" }, "but one that sends nothing is all there");
const says = (v: unknown) => argLines({ to: v })[0].says;
assert.deepEqual([says("Hi Maria,\n\tsee you at 4"), says(["a@acme.com", "b@acme.com"]), says(3), says(""), says({ day: "Mon" })], ["Hi Maria,\n\tsee you at 4", "a@acme.com\nb@acme.com", "3", '""', '{\n  "day": "Mon"\n}'], "what it would send is in words, by argument");
assert.equal(says("maria\u202emoc.ylregdel@\u202c, bob\u200b@acme.com \u{e0041}"), "maria\\u202emoc.ylregdel@\\u202c, bob\\u200b@acme.com \\u{e0041}", "what's hidden in it, or turns it around, is there to see");
assert.equal(says(["a\u2066b"]) + says({ x: "\u202e" }), 'a\\u2066b{\n  "x": "\\u202e"\n}', "in a list and in JSON too");
assert.equal(says("می\u200cخواهم 👩\u200d💻"), "می\u200cخواهم 👩\u200d💻", "and what a language or an emoji is written with stays");

assert.equal(startOf("cd /srv/app\nrm -rf build"), "cd /srv/app…", "a command that opens first says how it starts");
assert.equal(startOf(long).length, 81);

const shape = (x: object) => x as TurnShape;
const act = { label: "Go", says: "Go" };
assert.equal(rowReply(null), "Read reply");
assert.equal(rowReply(shape({ verdict: { kind: "needs_you", line: "Which?" }, replies: ["A", "B"] })), "Pick from 2", "the replies it suggests are lines to tick, in the reply");
assert.equal(rowReply(shape({ move: { steps: [{ text: "a" }, { text: "b" }], done: act } })), "2 steps");
assert.equal(rowReply(shape({ cards: [{ title: "a", actions: [act] }, { title: "b", actions: [act] }, { title: "only to read" }] })), "Pick from 2");
assert.equal(rowReply(shape({ drafts: [{ kind: "email", subject: "Hi" }] })), "Read reply", "a draft is read before it's sent");
assert.equal(rowReply(shape({ verdict: { kind: "needs_you", line: "x", open: [{ text: "Push", whose: "me" }, { text: "Log in", whose: "you" }] } })), "Read reply", "one line to tick is no list, and yours isn't one to tick");
assert.equal(rowReply(shape({ verdict: { kind: "needs_you", line: "x", open: [{ text: "Push", whose: "me" }, { text: "Open a PR", whose: "me" }] } })), "Pick from 2", "what's next for its agent counts, however it was said");

console.log("ok  a compact row's box: what's answered on it, and what opens first");
