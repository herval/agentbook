#!/usr/bin/env node
// Posts on the feed (plugin/shared/feed-posts.ts, server/api/feed-posts.ts): the reducer, how quiet posts from one
// source fold into one card, where feedOf puts them; then, on a real server, a key per source posting over MCP and
// plain JSON, the same id changing a post in place, a pick and a reply going back to the poster, muting, archiving,
// and nobody else seeing a person's posts. Run: node test/feed-posts.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { applyFeedPost, takesReplies, type FeedPost } from "../plugin/shared/feed-posts.ts";
import { feedOf, foldPosts, type FeedFPost } from "../server/feed.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();

test("the reducer: a post changes in place, moves up only when it ends or asks, and the first pick stands", () => {
  const s = { feed_posts: {}, feed_sources: {} } as { feed_posts: Record<string, FeedPost>; feed_sources: Record<string, never> };
  applyFeedPost(s, { t: "fpost.put", fid: "f1", owner: "u1", by: { agent: "a1", post: "p1" }, key: "deploy", fields: { title: "Rolling out", state: "running", progress: { done: 1, of: 5 } } }, at(0));
  const p = s.feed_posts.f1;
  assert.equal(p.moved, at(0));
  applyFeedPost(s, { t: "fpost.put", fid: "f1", fields: { progress: { done: 3, of: 5 } } }, at(2));
  assert.equal(p.moved, at(0), "progress alone keeps its place");
  assert.equal(p.edits, 1);
  applyFeedPost(s, { t: "fpost.put", fid: "f1", fields: { state: "done" } }, at(4));
  assert.equal(p.moved, at(4), "ending moves it up");
  applyFeedPost(s, { t: "fpost.put", fid: "f1", fields: { buttons: [{ label: "Ship", value: "ship" }, { label: "Wait", value: "wait" }] } }, at(5));
  assert.equal(p.moved, at(5), "asking moves it up");
  applyFeedPost(s, { t: "fpost.pick", fid: "f1", value: "ship", by: { user: "u1" } }, at(6));
  applyFeedPost(s, { t: "fpost.pick", fid: "f1", value: "wait", by: { user: "u2" } }, at(7));
  assert.equal(p.picked?.value, "ship", "the first pick stands");
  applyFeedPost(s, { t: "fpost.put", fid: "f1", fields: { buttons: [{ label: "Roll back", value: "back" }] } }, at(8));
  assert.equal(p.picked, null, "new buttons ask again");
  applyFeedPost(s, { t: "fpost.reply", fid: "f1", rid: "r1", by: { user: "u1" }, text: "Nice" }, at(9));
  applyFeedPost(s, { t: "fpost.reply", fid: "f1", rid: "r1", by: { user: "u1" }, text: "Nice" }, at(9));
  assert.equal(p.said.length, 1, "a reply is kept once");
});

test("takesReplies: any post but a poll", () => {
  assert.equal(takesReplies({}), true);
  assert.equal(takesReplies({ poll: {} as never }), false);
});

const fp = (id: string, fold: string, m: number, o: Partial<FeedFPost> = {}): FeedFPost => ({ id, fold, title: id, text: "", moved: at(m), created: at(m), notify: "quiet", asks: false, pinned: false, mine: true, group: null, poster: { name: "x", agent: null, thread: null, label: null, source: "s1" }, ...o }) as FeedFPost;

test("foldPosts: quiet posts from one source within the hour make one card, the newest on top", () => {
  const out = foldPosts([fp("a3", "s:s1", 50), fp("b1", "s:s2", 45), fp("a2", "s:s1", 30), fp("a1", "s:s1", 0), fp("loud", "s:s1", 20, { notify: "feed" })]);
  assert.deepEqual(
    out.map((p) => [p.id, (p.folded || []).map((f) => f.id)]),
    [
      ["a3", ["a2", "a1"]],
      ["b1", []],
      ["loud", []],
    ],
  );
  const far = foldPosts([fp("n", "s:s1", 200), fp("o", "s:s1", 0)]);
  assert.equal(far.length, 2, "more than an hour apart, two cards");
});

test("feedOf: posts on your feed and under Posts, asking ones under Needs, archived under Archived, a group's on its page", () => {
  const fposts = [fp("p1", "a:a1", 10, { notify: "feed" }), fp("p2", "a:a1", 20, { notify: "feed", asks: true }), fp("p3", "a:a1", 30, { notify: "feed", feed_archived: true } as never), fp("p4", "a:a1", 5, { notify: "feed", group: "g1" })];
  const v = { sessions: [], agents: [], pages: [], tasks: [], fposts } as never;
  const scope = { agent: [], workspace: [], page: [], group: [] };
  const keys = (o: object) => feedOf(v, { filter: "all", q: "", scope, ...o }).list.map((it) => it.key);
  assert.deepEqual(keys({ feed: true }), ["fpost:p2", "fpost:p1", "fpost:p4"]);
  assert.deepEqual(keys({ feed: true, filter: "posts" }), ["fpost:p2", "fpost:p1", "fpost:p4"]);
  assert.deepEqual(keys({ feed: true, filter: "needs" }), ["fpost:p2"]);
  assert.deepEqual(keys({ feed: true, filter: "archived" }), ["fpost:p3"]);
  assert.deepEqual(keys({ scope: { ...scope, group: ["g1"] } }), ["fpost:p4"], "a group's page has its own posts");
  assert.deepEqual(keys({ feed: true, q: "p1" }), ["fpost:p1"]);
});

/* ---------- on a real server ---------- */

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-feed-posts-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(6500);
const URL = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID"]) delete env[k];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function req(method: string, p: string, { body, cookie, key }: { body?: unknown; cookie?: string; key?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const as = (cookie: string) => ({ get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
let rpcId = 0;
const mcp = (key: string, method: string, params?: object) => req("POST", "/api/source/mcp", { key, body: { jsonrpc: "2.0", id: ++rpcId, method, params } });
const call = async (key: string, name: string, args: object) => {
  const r = await mcp(key, "tools/call", { name, arguments: args });
  return { error: !!r.result?.isError, text: String(r.result?.content?.[0]?.text || r.error?.message || "") };
};

test("on a server: a key per source posts over MCP and JSON, picks and replies come back, others see nothing", async () => {
  const server = spawnAgentbook({ env, stdio: "ignore" });
  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(URL + "/api/health")).ok) break;
      } catch {}
      await sleep(100);
    }
    const oscar = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
    const alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);

    // A key, shown once.
    const made = await oscar.post("/api/sources", { name: "nightly build" });
    assert.equal(made.status, 200, JSON.stringify(made));
    const key = made.key as string;
    assert.match(key, /^abk_/);
    const listed = await oscar.get("/api/sources");
    assert.equal(listed.sources.length, 1);
    assert.ok(!JSON.stringify(listed).includes(key), "the key itself is never listed again");

    // No key, or a wrong one: nothing.
    assert.equal((await req("POST", "/api/source/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status, 401);
    assert.equal((await mcp("abk_" + "x".repeat(30), "tools/list")).status, 401);

    // MCP: initialize, the two tools, a post.
    const init = await mcp(key, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init.result?.serverInfo?.name, "agentbook");
    assert.equal((await req("POST", "/api/source/mcp", { key, body: { jsonrpc: "2.0", method: "notifications/initialized" } })).status, 202);
    const tools = (await mcp(key, "tools/list")).result.tools.map((t: { name: string }) => t.name);
    assert.deepEqual(tools, ["ab_feed_post", "ab_feed_read"]);
    const first = await call(key, "ab_feed_post", { id: "build-1", title: "Nightly build", state: "running", progress: { done: 1, of: 4 } });
    assert.ok(!first.error && /Posted "build-1"/.test(first.text) && /#\/feed\/posts\//.test(first.text), first.text);

    // The same id changes it: one card.
    const again = await call(key, "ab_feed_post", { id: "build-1", state: "done", progress: { done: 4, of: 4 }, facts: [["Tests", "812 passed"]], buttons: [{ label: "Ship it", value: "ship", primary: true }, { label: "Hold", value: "hold" }] });
    assert.ok(/Changed "build-1"/.test(again.text), again.text);
    await sleep(300);
    const feed = await oscar.get("/api/q/feed?feed=1");
    const keys = feed.list.filter((k: string) => k.startsWith("fpost:"));
    assert.equal(keys.length, 1, JSON.stringify(feed.list));
    const card = feed.records[keys[0]];
    assert.equal(card.title, "Nightly build");
    assert.equal(card.state, "done");
    assert.equal(card.poster.name, "nightly build");
    assert.equal(card.asks, true);
    assert.ok((await oscar.get("/api/q/feed?feed=1&filter=needs")).list.includes(keys[0]), "it asks: under Needs you");

    // Its page, and nobody else's.
    assert.equal((await oscar.get(`/api/posts/${card.id}`)).post.title, "Nightly build");
    assert.equal((await alice.get(`/api/posts/${card.id}`)).status, 404);
    assert.ok(!(await alice.get("/api/q/feed?feed=1")).list.some((k: string) => k.startsWith("fpost:")), "alice's feed hasn't it");
    assert.equal((await alice.post(`/api/posts/${card.id}/pick`, { value: "ship" })).status, 404);

    // A pick: the first stands, and the poster reads it back.
    assert.equal((await oscar.post(`/api/posts/${card.id}/pick`, { value: "nope" })).status, 400);
    assert.equal((await oscar.post(`/api/posts/${card.id}/pick`, { value: "ship" })).status, 200);
    assert.equal((await oscar.post(`/api/posts/${card.id}/pick`, { value: "hold" })).status, 409);
    const read = JSON.parse((await call(key, "ab_feed_read", { id: "build-1" })).text);
    assert.equal(read.post?.picked?.value ?? read.picked?.value, "ship", JSON.stringify(read));

    // Replies, without the source asking for them.
    assert.equal(card.replies, true);
    assert.equal((await oscar.post(`/api/posts/${card.id}/reply`, { text: "Ship the docs too" })).status, 200);
    assert.match(JSON.stringify(JSON.parse((await call(key, "ab_feed_read", { id: "build-1" })).text)), /Ship the docs too/);

    // Plain JSON, for a script; quiet ones fold into one card.
    for (const n of [1, 2, 3]) {
      const r = await req("POST", "/api/source/posts", { key, body: { title: `Check ${n} passed`, notify: "quiet" } });
      assert.equal(r.status, 200, JSON.stringify(r));
    }
    await sleep(300);
    const folded = await oscar.get("/api/q/feed?feed=1");
    const posts = folded.list.filter((k: string) => k.startsWith("fpost:"));
    assert.equal(posts.length, 2, "three quiet posts are one card, beside the build's");
    assert.equal(folded.records[posts[0]].folded?.length, 2);
    assert.equal(folded.counts.states.posts, 2);

    // Bad input is refused, with why.
    const bad = await call(key, "ab_feed_post", { title: "x", buttons: Array.from({ length: 9 }, (_, i) => ({ label: `b${i}`, value: `b${i}` })) });
    assert.ok(bad.error, bad.text);
    assert.ok((await call(key, "ab_feed_post", { title: "x", to: "no-such-group" })).error, "not a group you're in");

    // Archiving one: off the feed, under Archived.
    assert.equal((await oscar.post("/api/feed/archive", { fpost: card.id, archived: true })).status, 200);
    await sleep(300);
    assert.ok(!(await oscar.get("/api/q/feed?feed=1")).list.includes(keys[0]));
    assert.ok((await oscar.get("/api/q/feed?feed=1&filter=archived")).list.includes(keys[0]));
    assert.equal((await alice.post("/api/feed/archive", { fpost: card.id, archived: true })).status, 404);

    // Muting the source keeps its posts off; removing the key stops it posting.
    await oscar.post(`/api/sources/${made.source.id}`, { muted: true });
    await sleep(300);
    assert.ok(!(await oscar.get("/api/q/feed?feed=1")).list.some((k: string) => k.startsWith("fpost:")));
    await oscar.post(`/api/sources/${made.source.id}`, { remove: true });
    assert.equal((await mcp(key, "tools/list")).status, 401);
  } finally {
    server.kill();
  }
});
