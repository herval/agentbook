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

// No panel: a paired Chrome's worker hears that a thread wants a browser, and serves the thread.
const running = setInterval(() => {}, 1000); // every timer below lets Node end
const back = browserChannels({ hear: 400 });
const tabs = { action: "tabs" } as const;
assert("error" in await browserChannels({ startup: 20 }).ask("owner", "thread", tabs), "no Chrome listens");
const hearing = [back.work("owner", "old", 60_000), back.work("owner", "lately", 5), back.work("other", "theirs", 0)];
const wants = back.ask("owner", "thread", tabs);
assert.deepEqual(await hearing[1], ["thread"]);
const serve = async (client: string) => {
  const r = await back.next("owner", "thread", client, true);
  assert("request" in r && r.request);
  assert(back.respond("owner", "thread", client, "claim", r.request.id) && back.respond("owner", "thread", client, "answer", r.request.id, client));
};
await serve("lately/worker");
assert.deepEqual(await wants, { text: "lately/worker" });
assert.deepEqual([await hearing[0], await hearing[2]], [[], []], "nobody else hears of the thread");
console.log("PASS  With no panel, the Chrome its person used last hears of the thread, and no one else's does");

const idle = back.next("owner", "thread", "lately/worker", true);
const over = back.next("owner", "thread", "panel");
assert.deepEqual(await idle, { request: null });
assert("error" in await back.next("owner", "thread", "lately/worker", true), "the worker can't take the thread back from a panel");
const toPanel = back.ask("owner", "thread", { action: "read", tab: 1, offset: 0 });
const taken = await over;
assert("request" in taken && taken.request?.command.action === "read");
back.respond("owner", "thread", "panel", "close", "");
assert("error" in await toPanel);
assert("error" in await back.ask("owner", "thread", { action: "click", tab: 1, ref: "a" }), "only a look at the tabs brings a Chrome in");
console.log("PASS  A panel takes the thread over from the worker, and the worker can't take a panel's");

const both = [back.work("owner", "lately", 90_000), back.work("owner", "old", 0)];
const again = back.ask("owner", "thread", tabs);
assert.deepEqual(await both[0], ["thread"], "a thread stays with the Chrome that served it");
const between = back.ask("owner", "second", tabs);
await wait(20);
assert.deepEqual(await both[1], ["second"], "another goes to the one used last");
back.revoke("lately");
back.revoke("old");
let leave = () => {};
const gone = back.work("owner", "gone", 0, (end) => { leave = end; });
leave();
assert.deepEqual(await gone, []);
void again; void between;
const late = back.work("owner", "late", 0);
assert.deepEqual(await late, []);
const missed = back.ask("owner", "third", tabs);
assert.deepEqual(await back.work("owner", "late", 0), ["third"], "asked between two calls, the next one brings the thread");
void missed;
console.log("PASS  A thread keeps its Chrome, and one that asks between two calls is heard");

// Chrome stops a worker while a call of its waits, or between two of them.
for (const between of [false, true]) {
  const dead = browserChannels({ startup: 200, deadline: 1500 });
  let stop = () => {};
  const waits = dead.next("owner", "thread", "a/old", true, (end) => { stop = end; });
  if (between) {
    void dead.ask("owner", "thread", tabs);
    const r = await waits;
    assert("request" in r && r.request);
    assert(dead.respond("owner", "thread", "a/old", "refuse", r.request.id, "x"));
  } else {
    stop();
    assert.deepEqual(await waits, { request: null });
  }
  const heard = dead.work("owner", "a", 0);
  const asked = dead.ask("owner", "thread", tabs);
  assert.deepEqual(await heard, ["thread"]);
  const r = await dead.next("owner", "thread", "a/new", true);
  assert("request" in r && r.request);
  assert(dead.respond("owner", "thread", "a/new", "refuse", r.request.id, "new"));
  assert.deepEqual(await asked, { error: "new", status: 403 });
  // A click is never kept for a worker to come.
  assert("error" in await dead.ask("owner", "thread", { action: "click", tab: 1, ref: "a" }));
}
console.log("PASS  A worker that Chrome stopped leaves its threads to the next one, and no click waits for that");

// A run or a panel that comes while the worker holds a look at the tabs answers that look itself.
{
  const both = browserChannels({ startup: 200, deadline: 1500 });
  const asked = both.ask("owner", "thread", tabs);
  const w = await both.next("owner", "thread", "a/worker", true);
  // Also when that Chrome isn't waiting to hear of work just then.
  assert.deepEqual(both.where("owner", "thread"), { browser: "a" });
  assert("request" in w && w.request);
  const p = await both.next("owner", "thread", "a/panel");
  assert("request" in p && p.request?.id === w.request.id);
  assert.deepEqual(both.where("owner", "thread"), { panel: true });
  assert(!both.respond("owner", "thread", "a/worker", "claim", w.request.id));
  assert(both.respond("owner", "thread", "a/panel", "claim", p.request.id));
  assert(both.respond("owner", "thread", "a/panel", "answer", p.request.id, "panel's tabs"));
  assert.deepEqual(await asked, { text: "panel's tabs" });
  console.log("PASS  A look at the tabs goes along to the panel that takes the thread over");
}

// Steps: checked at each end the same, ended by a button to allow with what was done before it, and by Stop.
{
  const own = browserChannels({ startup: 200, deadline: 1500 });
  const given = browserAction({ action: "steps", tab: 1, steps: [{ do: "click", role: "button", name: " Go " }, { do: "press", key: "Shift+Tab" }, { do: "drag", ref: "a", to: { css: "#b" } }] })!;
  assert.deepEqual(browserAction(JSON.parse(JSON.stringify(given))), given);
  for (const bad of [{ do: "click" }, { do: "click", ref: "a", css: "b" }, { do: "press", key: "Control+w" }, { do: "press", key: "x" }, { do: "type", ref: "a", text: "a\n" }, { do: "goto", url: "file:///etc/passwd" }, { do: "eval", text: "1" }, { do: "click", ref: "a", force: true }, { do: "wait", seconds: 60 }]) {
    assert.equal(browserAction({ action: "steps", tab: 1, steps: [bad] }), null, JSON.stringify(bad));
  }
  const begin = async (client: string) => {
    const asked = own.ask("owner", "thread", given, { granted: true });
    const r = await own.next("owner", "thread", client, true);
    assert("request" in r && r.request);
    return { asked, id: r.request.id };
  };
  const a = await begin("a/1");
  assert(!own.respond("owner", "thread", "a/1", "still", a.id), "not before the claim");
  assert(own.respond("owner", "thread", "a/1", "claim", a.id));
  assert(own.respond("owner", "thread", "a/1", "still", a.id));
  assert(!own.respond("owner", "thread", "a/1", "answer", a.id, '{"steps":[],"shot":{"tab":1,"width":9,"height":9,"data":"PHN2Zz4="}}'), "only a JPEG is a picture");
  assert(own.respond("owner", "thread", "a/1", "needs", a.id, '{"page":"x"}\n{"steps":[{"do":"click"}]}'));
  assert.deepEqual(await a.asked, { needs: '{"page":"x"}', done: { steps: [{ do: "click" }] } });
  const b = await begin("a/1");
  assert(own.respond("owner", "thread", "a/1", "claim", b.id));
  own.end("thread");
  assert("error" in await b.asked);
  assert(!own.respond("owner", "thread", "a/1", "still", b.id), "Stop ends them");
  console.log("PASS  Steps say what was done before a button that asks, and end with Stop");
}
clearInterval(running);
