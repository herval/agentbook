// Browser access is a short-lived rendezvous, never a durable command queue.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { browserAction, maxScreenshot, screenshotResult, usesChrome } from "../plugin/shared/browser.ts";
import { RUNTIMES } from "../plugin/shared/runtimes.ts";
import { browserChannels } from "../server/browser.ts";

for (const raw of [
  { action: "frames", tab: -1 }, { action: "screenshot" }, { action: "screenshot", tab: 1, frame: "1" },
  { action: "read", tab: 1, frame: 0 }, { action: "read", tab: 1, frame: null }, { action: "highlight", tab: 1, frame: "", ref: "abc" },
  { action: "open", url: "https://example.org/", frame: "bad" }, { action: "click", tab: 2, frame: "not-a-document", ref: "x" },
  null, false, [], { action: "script" }, { action: "read", tab: 0 }, { action: "read", tab: 1, offset: -2 },
  { action: "open", url: "javascript:alert(1)" }, { action: "open", url: "https://name:pass@example.org" },
  { action: "open", url: "file:///etc" }, { action: "scroll", tab: 1, direction: "north" },
  { action: "click", tab: 2, ref: "#save" }, { action: "fill", tab: 1, ref: "name", text: "x".repeat(4001) },
]) assert.equal(browserAction(raw), null);
assert.deepEqual(browserAction({ action: "read", tab: 7, post: "foreign", code: "anything" }), { action: "read", tab: 7, offset: 0 });
assert.deepEqual(browserAction({ action: "open", url: "https://example.org" }), { action: "open", url: "https://example.org/" });
console.log("PASS  Chrome accepts only typed, bounded actions and discards caller-supplied routing");

for (const raw of [
  { action: "group" }, { action: "group", tabs: [] }, { action: "group", tabs: [1, 1] }, { action: "group", tabs: [0] },
  { action: "group", tabs: [1.5] }, { action: "group", tabs: "1" }, { action: "group", tabs: Array.from({ length: 101 }, (_, i) => i + 1) },
  { action: "group", group: 4 }, { action: "group", group: -1, title: "A" }, { action: "group", group: 2 ** 31, title: "A" }, { action: "group", tabs: [1], color: "black" },
  { action: "group", tabs: [1], title: "x".repeat(81) }, { action: "group", tabs: [1], title: "a\nb" }, { action: "group", tabs: [1], collapsed: "yes" },
  { action: "group", tabs: [1], frame: "fc117ca0-58f1-4080-a240-de494443f0e6" },
  { action: "ungroup" }, { action: "ungroup", tabs: [] }, { action: "close", tabs: [2, 2] }, { action: "close", tab: 2 },
]) assert.equal(browserAction(raw), null, JSON.stringify(raw));
assert.deepEqual(browserAction({ action: "group", tabs: [3, 4], title: "Reading", color: "blue", post: "x" }), { action: "group", tabs: [3, 4], title: "Reading", color: "blue" });
assert.deepEqual(browserAction({ action: "group", group: 9, collapsed: true }), { action: "group", tabs: [], group: 9, collapsed: true });
assert.deepEqual(browserAction({ action: "group", tabs: [5], group: 9 }), { action: "group", tabs: [5], group: 9 });
assert.deepEqual(browserAction({ action: "ungroup", tabs: [5, 6], group: 9 }), { action: "ungroup", tabs: [5, 6] });
assert.deepEqual(browserAction({ action: "close", tabs: [7] }), { action: "close", tabs: [7] });
console.log("PASS  Group, ungroup and close take distinct tab numbers and a bounded title and color");

assert.equal(Object.keys(RUNTIMES).filter(usesChrome).join(), "claude-code,codex,openclaw,hermes,dsh,antigravity,grok,acp,claude-agent");
assert(!usesChrome("gemini") && !usesChrome("") && !usesChrome(undefined));
console.log("PASS  Every agent with agentbook's tools can use Chrome, and one without them or of an unknown kind can't");

const frame = "fc117ca0-58f1-4080-a240-de494443f0e6";
for (const args of [
  { action: "read", tab: 5, frame, offset: 0 }, { action: "scroll", tab: 5, frame, direction: "up" },
  { action: "click", tab: 5, frame, ref: "a" }, { action: "highlight", tab: 5, frame, ref: "b" },
  { action: "fill", tab: 5, frame, ref: "a", text: "A" }, { action: "screenshot", tab: 5 }, { action: "frames", tab: 5 },
]) assert.deepEqual(browserAction({ ...args, post: "other" }), args);
console.log("PASS  No invalid frame can fall back to the root document");

const b = browserChannels();
assert("error" in await b.ask("owner", "thread", { action: "open", url: "https://example.org/" }));
assert("error" in await b.ask("owner", "thread", { action: "read", tab: 2, offset: 0 }));
const first = b.next("owner", "thread", "panel");
const tool = b.ask("owner", "thread", { action: "click", tab: 2, ref: "abc" });
const received = await first;
assert("request" in received && received.request);
const id = received.request.id;
assert("error" in await b.next("owner", "thread", "second"));
assert("error" in await b.next("other", "thread", "panel"));
assert("error" in await b.ask("owner", "thread", { action: "tabs" }));
for (const [user, thread, client, ticket] of [
  ["other", "thread", "panel", id],
  ["owner", "different", "panel", id],
  ["owner", "thread", "second", id],
  ["owner", "thread", "panel", "old-id"],
]) assert(!b.respond(user, thread, client, "claim", ticket));
const respond = (op: string, value?: string) => b.respond("owner", "thread", "panel", op, id, value);
assert(!respond("answer", "before claim"));
assert(respond("claim"));
assert(!respond("claim"));
assert(!respond("answer", "x".repeat(64001)));
assert(respond("answer", "done"));
assert(!respond("answer", "replay"));
assert.deepEqual(await tool, { text: "done" });
console.log("PASS  Another owner, panel, thread, stale request and a replay cannot claim a click");

const second = b.ask("owner", "thread", { action: "tabs" });
const next = await b.next("owner", "thread", "panel");
assert("request" in next && next.request && next.request.id !== id);
assert(!respond("claim"));
assert(respond("close"));
assert("error" in await second);
const fresh = b.ask("owner", "thread", { action: "tabs" });
const now = await b.next("owner", "thread", "new-panel");
assert("request" in now && now.request);
assert(b.respond("owner", "thread", "new-panel", "refuse", now.request.id, "Declined"));
assert.deepEqual(await fresh, { error: "Declined", status: 403 });
console.log("PASS  Stop releases the caller, a fresh panel handles launch races and declines");

const devices = browserChannels();
const watching = devices.next("owner", "first", "profile-a/panel");
const waiting = devices.next("owner", "idle", "profile-a/second");
const other = devices.next("owner", "second", "profile-b/another");
const queued = devices.ask("owner", "first", { action: "click", tab: 2, ref: "abc" });
const pending = await watching;
assert("request" in pending && pending.request);
devices.revoke("profile-a");
assert("error" in await queued);
assert.deepEqual(await waiting, { request: null });
assert(!devices.respond("owner", "first", "profile-a/panel", "claim", pending.request.id));
const kept = devices.ask("owner", "second", { action: "tabs" });
const available = await other;
assert("request" in available && available.request);
assert(devices.respond("owner", "second", "profile-b/another", "refuse", available.request.id, "Declined"));
assert.deepEqual(await kept, { error: "Declined", status: 403 });
console.log("PASS  Disconnect releases pending polls and approvals across a profile and keeps the other profile active");

const pictures = browserChannels();
const shot = pictures.next("a", "b", "panel");
const imageAnswer = pictures.ask("a", "b", { action: "screenshot", tab: 9 });
const imageRequest = await shot;
assert("request" in imageRequest && imageRequest.request);
const imageReply = (op: string, value = "") => pictures.respond("a", "b", "panel", op, imageRequest.request!.id, value);
const payload = { tab: 9, width: 800, height: 600, data: "/9j/" + "A".repeat(96_000) };
const encoded = JSON.stringify(payload);
assert(!imageReply("answer", encoded));
assert(imageReply("claim"));
for (const invalid of [
  "bad json", "{}", "null", { ...payload, width: 1601 }, { ...payload, height: -1 }, { ...payload, data: "file:///bad" },
  { ...payload, tab: 5 }, { ...payload, data: "<svg/>" }, { ...payload, data: "/9j/" + "a".repeat(maxScreenshot) },
]) {
  const raw = typeof invalid === "string" ? invalid : JSON.stringify(invalid);
  assert.equal(screenshotResult(raw, 9), null);
  assert(!imageReply("answer", raw));
}
assert(imageReply("answer", encoded));
assert.deepEqual(await imageAnswer, { text: encoded });
assert(!imageReply("answer", encoded));
console.log("PASS  Only a claimed screenshot gets a bounded JPEG response for the requested tab");

const short = browserChannels({ deadline: 50, startup: 20, poll: 10 });
const missing = short.ask("a", "b", { action: "tabs" });
await wait(80);
assert("error" in await missing);
const expired = short.ask("a", "b", { action: "tabs" });
const ticket = await short.next("a", "b", "c");
assert("request" in ticket && ticket.request);
await wait(100);
assert("error" in await expired);
assert(!short.respond("a", "b", "c", "claim", ticket.request.id));
console.log("PASS  An absent panel and a late approval both fail closed");
