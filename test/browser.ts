// Browser access is a short-lived rendezvous, never a durable command queue.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { browserAction } from "../plugin/shared/browser.ts";
import { browserChannels } from "../server/browser.ts";

for (const raw of [
  null, false, [], { action: "script" }, { action: "read", tab: 0 }, { action: "read", tab: 1, offset: -2 },
  { action: "open", url: "javascript:alert(1)" }, { action: "open", url: "https://name:pass@example.org" },
  { action: "open", url: "file:///etc" }, { action: "scroll", tab: 1, direction: "north" },
  { action: "click", tab: 2, ref: "#save" }, { action: "fill", tab: 1, ref: "name", text: "x".repeat(4001) },
]) assert.equal(browserAction(raw), null);
assert.deepEqual(browserAction({ action: "read", tab: 7, post: "foreign", code: "anything" }), { action: "read", tab: 7, offset: 0 });
assert.deepEqual(browserAction({ action: "open", url: "https://example.org" }), { action: "open", url: "https://example.org/" });
console.log("PASS  Chrome accepts only typed, bounded actions and discards caller-supplied routing");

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
