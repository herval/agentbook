// Subthreads on the feed (server/feed.ts's feedOf): a side thread, a thread another started and a guest have no card
// of their own where their parent's card could be, wherever the parent is in the list and whatever they're doing; the
// parent's card stands where the newest of them would and goes as the busiest does. Run: node test/subthread-feed.ts
import assert from "node:assert/strict";
import test from "node:test";
import { feedOf, pageOf, type FeedLaunch, type FeedParams, type FeedThread } from "../server/feed.ts";

const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
const scope = { agent: [], workspace: [], page: [], group: [] };
const t = (id: string, o: Partial<FeedThread> = {}): FeedThread => ({ id, agent: "a1", title: id, effective: "idle", started: at(0), updated: at(0), ...o });
const feed = (sessions: FeedThread[], o: Partial<FeedParams> = {}, launches: FeedLaunch[] = []) =>
  feedOf({ sessions, agents: [{ id: "a1" }, { id: "a2" }], launches } as never, { filter: "all", q: "", scope, feed: true, ...o });
const keys = (f: ReturnType<typeof feed>) => f.list.map((it) => it.key);

// An old parent, a newer thread in between, and the parent's side thread, task and guest, the newest of all.
const parent = t("egret", { started: at(0), updated: at(1) });
const other = t("quail", { started: at(5), updated: at(5) });
const side = t("side", { started: at(10), updated: at(11), started_from: "egret" });
const task = t("task", { started: at(12), updated: at(12), started_from: "egret" });
const guest = t("guest", { agent: "a2", started: at(14), updated: at(14), guest_of: "egret" });

test("a subthread has no card of its own, and its parent's card stands where the newest of them would", () => {
  const f = feed([parent, other, side, task, guest]);
  assert.deepEqual(keys(f), ["thread:egret", "thread:quail"]);
  assert.equal(f.counts.threads, 2);
  assert.equal(f.menus.ctx.feed, 2, "the feed's count is its cards");
  assert.deepEqual(keys(feed([parent, other, side], { sort: "oldest" })), ["thread:egret", "thread:quail"], "oldest first: by the parent's own start");
});

test("not even when its parent is past the first page", () => {
  const many = Array.from({ length: 30 }, (_, i) => t(`t${i}`, { started: at(20 + i) }));
  const late = t("late", { started: at(40), started_from: "egret" });
  const f = feed([parent, ...many, late]);
  const first = pageOf(f, { n: 20 }).shown.map((it) => it.key);
  assert.ok(!first.includes("thread:late") && first.includes("thread:egret"), "its parent comes up where it would have been");
  assert.ok(!keys(f).includes("thread:late"));
});

test("not when it needs you: its parent's card is under Needs you instead", () => {
  const asking = { ...side, effective: "needs" };
  assert.deepEqual(keys(feed([parent, other, asking])), ["thread:egret", "thread:quail"]);
  assert.deepEqual(keys(feed([parent, other, asking], { filter: "needs" })), ["thread:egret"]);
  assert.equal(feed([parent, other, asking], { filter: "needs" }).counts.states.needs, 1);
  assert.deepEqual(keys(feed([parent, other, asking], { filter: "idle" })), ["thread:quail"], "nor under Idle, though it is itself");
  assert.deepEqual(keys(feed([parent, other, asking], { sort: "needs" }))[0], "thread:egret");
});

test("a running one puts its parent under Running; an unread one, under Unread", () => {
  assert.deepEqual(keys(feed([parent, other, { ...guest, effective: "working" }], { filter: "working" })), ["thread:egret"]);
  assert.deepEqual(keys(feed([parent, other, { ...side, unread: true }], { filter: "unread" })), ["thread:egret"]);
});

test("its latest change moves its parent by activity", () => {
  assert.deepEqual(keys(feed([parent, other, { ...side, updated: at(30) }], { sort: "activity" })), ["thread:egret", "thread:quail"]);
  assert.deepEqual(keys(feed([parent, other], { sort: "activity" })), ["thread:quail", "thread:egret"]);
});

test("a subthread's own subthreads go under the topmost", () => {
  const deeper = t("deeper", { started: at(50), started_from: "side", effective: "needs" });
  assert.deepEqual(keys(feed([parent, other, side, deeper])), ["thread:egret", "thread:quail"]);
  assert.deepEqual(keys(feed([parent, other, side, deeper], { filter: "needs" })), ["thread:egret"]);
});

test("it goes by the topmost, whatever is between them", () => {
  const deeper = t("deeper", { started: at(50), started_from: "side", under: "egret" });
  assert.deepEqual(keys(feed([parent, other, { ...side, archived: true }, deeper])), ["thread:egret", "thread:quail"]);
  // The topmost archived, each still going has a card of its own: neither has a tab for the other.
  assert.deepEqual(keys(feed([{ ...parent, archived: true }, other, side, deeper])).sort(), ["thread:deeper", "thread:quail", "thread:side"]);
});

test("it has its own card where its parent can't have one", () => {
  // Its parent isn't in the view.
  assert.deepEqual(keys(feed([other, side])), ["thread:side", "thread:quail"]);
  // Its parent is on another shelf: archived, a subthread still going isn't.
  const archived = { ...parent, archived: true };
  assert.deepEqual(keys(feed([archived, other, side])), ["thread:side", "thread:quail"]);
  assert.deepEqual(keys(feed([archived, other, side], { filter: "archived" })), ["thread:egret"]);
  assert.deepEqual(keys(feed([parent, other, { ...side, archived: true }], { filter: "archived" })), ["thread:side"]);
  // Narrowed to the guest's agent, whose thread its parent isn't.
  assert.deepEqual(keys(feed([parent, other, guest], { scope: { ...scope, agent: ["a2"] } })), ["thread:guest"]);
  // A guest in a thread of a person's own, whose guests are its agents.
  assert.deepEqual(keys(feed([other, t("t-0123456789ab", { talk: true, agents: ["a1"] }), t("g2", { started: at(9), guest_of: "t-0123456789ab" })])).sort(), ["thread:g2", "thread:quail", "thread:t-0123456789ab"]);
  // Threads under each other.
  assert.deepEqual(keys(feed([t("x", { started_from: "y" }), t("y", { started_from: "x" })])).sort(), ["thread:x", "thread:y"]);
});

test("searching, the Inbox and subs=1 list each thread on its own", () => {
  assert.ok(keys(feed([parent, other, side], { q: "side" })).includes("thread:side"));
  assert.deepEqual(keys(feed([parent, other, side], { subs: true })), ["thread:side", "thread:quail", "thread:egret"]);
  assert.ok(keys(feed([parent, other, { ...side, effective: "needs" }], { order: "inbox" })).includes("thread:side"));
});

test("a side thread or a guest still starting is on its parent's card, not on top", () => {
  const launches: FeedLaunch[] = [
    { id: "l1", agent: "a1", side_of: "egret" },
    { id: "l2", agent: "a2", guest_of: "egret" },
    { id: "l3", agent: "a1" },
  ];
  assert.deepEqual(keys(feed([parent, other], {}, launches)), ["launch:l3", "thread:quail", "thread:egret"]);
  assert.deepEqual(keys(feed([other], {}, launches)), ["launch:l1", "launch:l2", "launch:l3", "thread:quail"], "its parent isn't on the feed");
});

test("a subthread that couldn't start has no card of its own, wherever its parent is", () => {
  const error = "It's outside the folders this machine shares.";
  const failed: FeedLaunch[] = [
    { id: "l1", agent: "a1", side_of: "egret", error },
    { id: "l2", agent: "a2", guest_of: "egret", error },
    { id: "l3", agent: "a1", started_from: "egret", error },
    { id: "l4", agent: "a1", error },
  ];
  assert.deepEqual(keys(feed([parent, other], {}, failed)), ["launch:l4", "thread:quail", "thread:egret"], "one of your own has, to try again");
  assert.deepEqual(keys(feed([{ ...parent, archived: true }, other], {}, failed)), ["launch:l4", "thread:quail"], "its parent archived");
  assert.deepEqual(keys(feed([other], {}, failed)), ["launch:l4", "thread:quail"], "its parent not there");
  assert.deepEqual(keys(feed([parent, other], {}, [{ id: "l3", agent: "a1", started_from: "egret" }])), ["thread:quail", "thread:egret"], "nor has one an agent asked for, still starting");
});
