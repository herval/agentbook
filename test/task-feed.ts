// A task's card on the feed: what moves it up (task-changes.ts), the reopening its reducer keeps, and where feedOf
// puts it. Run: node test/task-feed.ts
import assert from "node:assert/strict";
import test from "node:test";
import { applyTask } from "../plugin/shared/reducers/tasks.ts";
import { taskChanges, taskMoved } from "../plugin/shared/task-changes.ts";
import type { State, Task } from "../plugin/shared/types.ts";
import { feedOf, type FeedTask } from "../server/feed.ts";

const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
const stateOf = (): State => ({ seq: 0, tasks: {}, groups: {}, sessions: {}, messages: [] }) as unknown as State;
const op = <T>(o: T) => ({ ...o, seq: 1 }) as never;

test("a task's changes, oldest first: added, sent, a thread started later, linked, a page, a person, a PR, done", () => {
  const t: Partial<Task> = {
    at: at(0),
    owner: "u1",
    sent: [{ launch: "l1", agent: "a1", post: "p1", at: at(1) }],
    posts: [
      { post: "p1", at: at(1), by: "sent" },
      { post: "p2", at: at(3), by: "sent" },
      { post: "p3", at: at(4), by: "you", user: "u1" },
    ],
    pages: [
      { page: "pg0", at: at(0), by: "you" },
      { page: "pg1", at: at(5), by: "agent" },
    ],
    people: [{ user: "u2", at: at(6), by: null }],
    ship: { events: [{ seq: 1, at: at(7), kind: "pr", pr: "opened", text: "opened", url: "u" }, { seq: 2, at: at(8), kind: "pr", pr: "good", text: "checks pass" }, { seq: 3, at: at(9), kind: "order", text: "ordered" }] } as Task["ship"],
    done: true,
    done_at: at(10),
    done_by: "agent",
    done_post: "p2",
  };
  const kinds = taskChanges(t).map((c) => c.kind);
  assert.deepEqual(kinds, ["added", "sent", "started", "linked", "page", "joined", "pr", "done"], "the thread sent to isn't a change of its own, nor the page it was added on, nor checks or the order");
  assert.equal(taskMoved(t), at(10));
});

test("an agent's to-do is added by its thread; a connector's by the connector", () => {
  assert.deepEqual(taskChanges({ at: at(0), from: "p9" })[0], { at: at(0), kind: "added", post: "p9", by: "agent" });
  assert.equal(taskChanges({ at: at(0), source: { connector: "linear" } })[0].by, "sync");
});

test("reopening is kept, by whom, and moves the card; ticking off again does too", () => {
  const s = stateOf();
  applyTask(s, op({ t: "task.add", tid: "t1", owner: "u1", text: "Do it", rank: 0 }), at(0));
  applyTask(s, op({ t: "task.done", tid: "t1", done: true, user: "u1" }), at(2));
  applyTask(s, op({ t: "task.done", tid: "t1", done: false, user: "u1" }), at(4));
  assert.deepEqual(s.tasks.t1.reopened, { at: at(4), by: "you", post: null, user: "u1" });
  assert.equal(taskMoved(s.tasks.t1), at(4));
  // Reopening an open one isn't a reopening.
  applyTask(s, op({ t: "task.done", tid: "t1", done: false, user: "u1" }), at(5));
  assert.equal(s.tasks.t1.reopened.at, at(4));
  applyTask(s, op({ t: "task.done", tid: "t1", done: true, by: "p1" }), at(6));
  assert.equal(taskMoved(s.tasks.t1), at(6));
  // Its connector reopening it.
  applyTask(s, op({ t: "task.sync", tid: "t1", done: false }), at(8));
  assert.deepEqual(s.tasks.t1.reopened, { at: at(8), by: "sync", post: null, user: null });
});

test("feedOf: tasks on your feed alone, by when they moved, under Tasks and Archived, narrowed by their agents", () => {
  const tasks: FeedTask[] = [
    { id: "t1", text: "Old one", at: at(0), moved: at(9), agent: "a1" },
    { id: "t2", text: "New one", at: at(5), moved: at(5), sent: [{ agent: "a2" }] },
    { id: "t3", text: "A thread's own", at: at(6), moved: at(6), scope: "thread" },
    { id: "t4", text: "Archived card", at: at(7), moved: at(7), feed_archived: true },
  ];
  const v = { sessions: [], agents: [], pages: [], tasks } as never;
  const scope = { agent: [], workspace: [], page: [], group: [] };
  const keys = (o: object) => feedOf(v, { filter: "all", q: "", scope, ...o }).list.map((it) => it.key);
  assert.deepEqual(keys({ feed: true }), ["task:t1", "task:t2"]);
  assert.deepEqual(keys({}), [], "not on a profile or a group's list");
  assert.deepEqual(keys({ feed: true, filter: "tasks" }), ["task:t1", "task:t2"]);
  assert.deepEqual(keys({ feed: true, filter: "archived" }), ["task:t4"]);
  assert.deepEqual(keys({ feed: true, filter: "working" }), []);
  assert.deepEqual(keys({ feed: true, order: "inbox" }), []);
  assert.deepEqual(keys({ feed: true, sort: "oldest" }), ["task:t2", "task:t1"]);
  assert.deepEqual(keys({ feed: true, scope: { ...scope, agent: ["a2"] } }), ["task:t2"], "the agent it was sent to counts");
  assert.deepEqual(keys({ feed: true, q: "old" }), ["task:t1"]);
  const f = feedOf(v, { scope, feed: true, filter: "tasks", q: "" });
  assert.equal(f.counts.states.tasks, 2);
  assert.deepEqual(f.menus.agent, { a1: 1, a2: 1 });
});
