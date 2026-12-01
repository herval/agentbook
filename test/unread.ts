// Unread state derivation, server-only read/unread ops, and Feed unread filter + Inbox ordering.
import assert from "node:assert/strict";
import test from "node:test";
import { applyServer } from "../plugin/shared/reducers/server.ts";
import type { State } from "../plugin/shared/types.ts";
import { feedOf, feedParams } from "../server/feed.ts";
import { notableOf, unreadStateOf } from "../server/unread.ts";

const baseState = (): State => ({ seq: 0 }) as unknown as State;

test("notableOf ignores streaming threads and viewer's own replies, flips on finished turn and prompts", () => {
  const working = {
    id: "t1",
    effective: "working",
    turn_ended: "2026-11-29T10:00:00.000Z",
    last_messages: [{ from: "human", by: "alex", at: "2026-11-29T10:05:00.000Z" }],
  };
  assert.deepEqual(notableOf(working, [], [], "alex"), { at: null, reason: null });

  const finished = {
    id: "t2",
    effective: "done",
    turn_ended: "2026-11-29T10:10:00.000Z",
    last_messages: [{ from: "agent", at: "2026-11-29T10:10:01.000Z" }],
  };
  assert.deepEqual(notableOf(finished, [], [], "alex"), { at: "2026-11-29T10:10:01.000Z", reason: "turn" });

  const asking = { id: "t3", effective: "needs", turn_ended: "2026-11-29T10:00:00.000Z" };
  const qs = [{ post: "t3", kind: "permission" as const, asked: "2026-11-29T10:12:00.000Z", answered: null }];
  assert.deepEqual(notableOf(asking, qs, [], "alex"), { at: "2026-11-29T10:12:00.000Z", reason: "permission" });

  const shared = {
    id: "t4",
    effective: "idle",
    last_messages: [{ from: "human", by: "sam", at: "2026-11-29T10:15:00.000Z" }],
  };
  assert.deepEqual(notableOf(shared, [], [], "alex"), { at: "2026-11-29T10:15:00.000Z", reason: "reply" });
});

test("unreadStateOf respects unread_since watermark, manual_unread, and Needs you orthogonality", () => {
  const since = "2026-11-29T10:00:00.000Z";
  const oldNotable = { at: "2026-11-29T09:00:00.000Z", reason: "turn" as const };
  assert.equal(unreadStateOf({ id: "t1", effective: "done" }, oldNotable, undefined, since).unread, false);

  const freshNotable = { at: "2026-11-29T11:00:00.000Z", reason: "turn" as const };
  assert.equal(unreadStateOf({ id: "t1", effective: "done" }, freshNotable, undefined, since).unread, true);
  assert.equal(unreadStateOf({ id: "t1", effective: "done" }, freshNotable, { read_at: "2026-11-29T11:01:00.000Z" }, since).unread, false);
  assert.equal(unreadStateOf({ id: "t1", effective: "done" }, freshNotable, { read_at: "2026-11-29T11:01:00.000Z", manual_unread: true }, since).unread, true);

  // An open Needs you prompt predating unread_since stays unread until read_at advances past it.
  const openNeed = { at: "2026-11-29T09:30:00.000Z", reason: "permission" as const };
  assert.equal(unreadStateOf({ id: "t2", effective: "needs" }, openNeed, undefined, since).unread, true);
  assert.equal(unreadStateOf({ id: "t2", effective: "needs" }, openNeed, { read_at: "2026-11-29T09:35:00.000Z" }, since).unread, false);
});

test("server reducer handles thread.read, thread.unread, and thread.read_all", () => {
  const st = baseState();
  applyServer(st, { t: "thread.unread", user: "u1", post: "p1" }, "2026-11-29T10:00:00.000Z");
  assert.equal(st.thread_reads?.u1?.p1?.manual_unread, true);

  applyServer(st, { t: "thread.read", user: "u1", post: "p1" }, "2026-11-29T10:05:00.000Z");
  assert.equal(st.thread_reads?.u1?.p1?.manual_unread, undefined);
  assert.equal(st.thread_reads?.u1?.p1?.read_at, "2026-11-29T10:05:00.000Z");

  applyServer(st, { t: "thread.unread", user: "u1", post: "p2" }, "2026-11-29T10:06:00.000Z");
  applyServer(st, { t: "thread.read_all", user: "u1", posts: ["p2"] }, "2026-11-29T10:10:00.000Z");
  assert.equal(st.thread_reads?.u1?.p2?.manual_unread, undefined);
  assert.equal(st.thread_reads?.u1?.p2?.read_at, "2026-11-29T10:10:00.000Z");
});

test("feedOf filters unread threads and orders Inbox with Needs you floated above unread updates", () => {
  const view = {
    agents: [{ id: "a1", mine: true }],
    sessions: [
      { id: "done-read", agent: "a1", effective: "done", unread: false, started: "2026-11-29T10:00:00.000Z" },
      { id: "update-new", agent: "a1", effective: "done", unread: true, notable_at: "2026-11-29T12:00:00.000Z", started: "2026-11-29T12:00:00.000Z" },
      { id: "need-older", agent: "a1", effective: "needs", unread: true, notable_at: "2026-11-29T11:00:00.000Z", started: "2026-11-29T11:00:00.000Z" },
    ],
  };
  const params = feedParams({ filter: "unread", order: "inbox", feed: "1" });
  const f = feedOf(view, params);
  assert.deepEqual(
    f.list.map((x) => x.key),
    ["thread:need-older", "thread:update-new"],
  );
  assert.equal(f.counts.states.unread, 2);
});

test("the Needs you inbox excludes read-only contact cards from its thread count", () => {
  const view = { agents: [], sessions: [{ id: "local", effective: "needs" }] };
  const theirs = [{ id: "remote", type: "thread" as const, state: "needs" }];
  const params = feedParams({ filter: "needs", feed: "1" });
  assert.equal(feedOf(view, params, { theirs }).counts.threads, 2);
  const inbox = feedOf(view, { ...params, order: "inbox" }, { theirs });
  assert.equal(inbox.counts.threads, 1);
  assert.deepEqual(inbox.list.map((item) => item.key), ["thread:local"]);
});
