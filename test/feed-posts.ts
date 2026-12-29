#!/usr/bin/env node
// Posts on the feed (plugin/shared/feed-posts.ts, server/api/feed-posts.ts): the reducer, how quiet posts from one
// source fold into one card, where feedOf puts them; then, on a real server, a key per source posting over MCP and
// plain JSON, the same id changing a post in place, a pick and a reply going back to the poster, muting, archiving,
// and nobody else seeing a person's posts; and a post from a thread coming with that thread, whose box is under it, so
// that what's written there goes to the thread and shows under the post once. Run: node test/feed-posts.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { applyFeedPost, takesReplies, type FeedPost } from "../plugin/shared/feed-posts.ts";
import { uuidv7 } from "../plugin/shared/ids.ts";
import { feedOf, foldPosts, type FeedFPost } from "../server/feed.ts";
import { DatabaseSync } from "./harness-sql.ts";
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
  assert.ok(!("to" in p.said[0]), "one that went to no thread says none");
  for (const to of ["t1", "t2", "t1"]) applyFeedPost(s, { t: "fpost.reply", fid: "f1", rid: "r2", by: { user: "u1" }, text: "Both of you", to }, at(9));
  assert.deepEqual(p.said.map((r) => [r.id, r.to]), [["r1", undefined], ["r2", ["t1", "t2"]]], "one that went to two threads is there once, with both");
  applyFeedPost(s, { t: "fpost.pick", fid: "f1", value: "back", by: { user: "u1" }, to: "t1" }, at(9));
  assert.deepEqual([p.picked?.value, p.picked?.to], ["back", ["t1"]], "and a pick keeps the thread that hears it");
  assert.ok(!("routine" in p), "one from before a post kept its routine says nothing of that");
  const daily = { id: "r1", name: "Daily" };
  applyFeedPost(s, { t: "fpost.put", fid: "f2", owner: "u1", by: { agent: "a1", post: "p1" }, key: "day", routine: null, fields: { title: "Monday" } }, at(10));
  assert.equal(s.feed_posts.f2.routine, null, "one posted for its person is no routine's");
  applyFeedPost(s, { t: "fpost.put", fid: "f2", routine: daily, fields: { title: "Tuesday" } }, at(11));
  applyFeedPost(s, { t: "fpost.put", fid: "f2", fields: { title: "Tuesday, fixed" } }, at(12));
  assert.deepEqual(s.feed_posts.f2.routine, daily, "until a run of one changes the post, which stays that routine's");
});

test("the reducer: a post another thread changes is that one's from then on, and its buttons ask again", () => {
  const s = { feed_posts: {}, feed_sources: {} } as { feed_posts: Record<string, FeedPost>; feed_sources: Record<string, never> };
  const [mon, tue, wed] = ["p1", "p2", "p3"].map((post) => ({ agent: "a1", post }));
  const buttons = [{ label: "Post to Slack", value: "slack" }];
  applyFeedPost(s, { t: "fpost.put", fid: "f1", owner: "u1", by: mon, key: "day", fields: { title: "Monday", buttons } }, at(0));
  const p = s.feed_posts.f1;
  applyFeedPost(s, { t: "fpost.pick", fid: "f1", value: "slack", by: { user: "u1" } }, at(1));
  applyFeedPost(s, { t: "fpost.put", fid: "f1", fields: { buttons } }, at(2));
  assert.equal(p.picked?.value, "slack", "the same buttons from the same thread keep the pick");
  assert.equal(p.moved, at(0));
  applyFeedPost(s, { t: "fpost.put", fid: "f1", by: tue, fields: { title: "Tuesday", buttons } }, at(3));
  assert.deepEqual([p.by, p.picked, p.moved], [tue, null, at(3)], "another's are a question of its own, which moves the post up");
  assert.deepEqual(p.before, [{ ...mon, until: at(3) }], "the one that heard the pick is kept, for what came of that");
  applyFeedPost(s, { t: "fpost.reply", fid: "f1", rid: "r1", by: tue, text: "Fixed a typo" }, at(4));
  applyFeedPost(s, { t: "fpost.put", fid: "f1", by: wed, fields: { title: "Wednesday" } }, at(5));
  assert.deepEqual([p.by, p.before?.length], [wed, 1], "one nobody told anything isn't");
  applyFeedPost(s, { t: "fpost.reply", fid: "f1", rid: "r2", by: { user: "u1" }, text: "Which page led?" }, at(6));
  applyFeedPost(s, { t: "fpost.put", fid: "f1", by: mon, fields: { title: "Thursday" } }, at(7));
  assert.deepEqual(p.before?.map((b) => [b.post, b.until]), [["p1", at(3)], ["p3", at(7)]], "and one that heard a comment is");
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
  // From a run of a routine that doesn't post: in search and on its group's page, and nowhere else.
  const quiet = { ...(v as object), fposts: [...fposts, fp("p5", "a:a1", 40, { notify: "feed", quiet: true }), fp("p6", "a:a1", 50, { notify: "feed", quiet: true, group: "g1" })] } as never;
  const f = (o: object) => feedOf(quiet, { filter: "all", q: "", scope, ...o });
  assert.deepEqual(f({ feed: true }).list.map((it) => it.key), ["fpost:p2", "fpost:p1", "fpost:p4"]);
  assert.equal(f({ feed: true }).counts.posts, 3);
  assert.deepEqual(f({ feed: true, q: "p5" }).list.map((it) => it.key), ["fpost:p5"]);
  assert.deepEqual(f({ scope: { ...scope, group: ["g1"] } }).list.map((it) => it.key), ["fpost:p6", "fpost:p4"]);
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
const as = (cookie: string) => ({ cookie, get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
let rpcId = 0;
const mcp = (key: string, method: string, params?: object) => req("POST", "/api/source/mcp", { key, body: { jsonrpc: "2.0", id: ++rpcId, method, params } });
const call = async (key: string, name: string, args: object) => {
  const r = await mcp(key, "tools/call", { name, arguments: args });
  return { error: !!r.result?.isError, text: String(r.result?.content?.[0]?.text || r.error?.message || "") };
};

let server: ReturnType<typeof spawnAgentbook>;
let oscar: ReturnType<typeof as>;
let alice: ReturnType<typeof as>;
before(async () => {
  server = spawnAgentbook({ env, stdio: "ignore" });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) break;
    } catch {}
    await sleep(100);
  }
  oscar = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  alice = as((await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);
});
after(() => void server.kill());

test("on a server: a key per source posts over MCP and JSON, picks and replies come back, others see nothing", async () => {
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

  // A button's value is what its poster is sent, so it's kept whole, and one too long is refused, never cut.
  const whole = `Fix both. ${"Look at each check first. ".repeat(20)}Don't merge.`;
  const long = await req("POST", "/api/source/posts", { key, body: { id: "long", title: "Two are red", notify: "quiet", buttons: [{ label: "Fix both", value: whole }] } });
  assert.equal(long.status, 200, JSON.stringify(long));
  assert.equal((await oscar.post(`/api/posts/${long.post}/pick`, { value: whole })).status, 200);
  assert.equal(JSON.parse((await call(key, "ab_feed_read", { id: "long" })).text).picked.value, whole);
  const over = await call(key, "ab_feed_post", { title: "x", buttons: [{ label: "Go", value: "x".repeat(2001) }] });
  assert.ok(over.error && /The value of "Go" is 2001 characters: up to 2000/.test(over.text), over.text);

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
});

const proc = (id: string) => ({ get: (p: string) => req("GET", `/api/procs/${id}${p}`), post: (p: string, body: object) => req("POST", `/api/procs/${id}${p}`, { body }) });
// What one of its threads was told that has these words.
const told = async (a: ReturnType<typeof proc>, words: string) => {
  for (let i = 0; i < 60; i++) {
    const hit = ((await a.get("/events?ack=1")).events || []).map((e: Json) => String(e.event?.text || "")).find((t: string) => t.includes(words));
    if (hit) return hit as string;
    await sleep(100);
  }
  return "";
};
test("on a server: a post from a thread comes with that thread, and what its box there sends is under the post once", async () => {
  for (const [id, label] of [["a", "osprey"], ["b", "heron"]]) await req("POST", "/api/hello", { body: { proc: `box-${id}`, label, agent: "Claude", session_id: `sess-${id}`, cwd: HOME } });
  const osprey = proc("box-a");
  const heron = proc("box-b");
  const { post: id } = await osprey.post("/fposts", { id: "brief", title: "Daily brief", text: "The Emu War, or the Pig War?" });
  const page = await oscar.get(`/api/posts/${id}`);
  assert.equal(page.thread?.id, "sess-a", "its page has the thread behind it");
  assert.ok(page.thread.effective && Array.isArray(page.thread.questions), "as its card does, not as a row");
  assert.equal((await alice.get(`/api/posts/${id}`)).status, 404);

  // On the feed too, even once the thread itself isn't there.
  await oscar.post("/api/sessions/sess-a/flag", { archived: true });
  const feed = await oscar.get("/api/q/feed?feed=1");
  assert.ok(feed.list.includes(`fpost:${id}`) && !feed.list.includes("thread:sess-a"), JSON.stringify(feed.list));
  assert.equal(feed.records["thread:sess-a"]?.archived, true, "an archived thread comes with its post");

  // Written in its box there: to the thread, with which post it's about, and under the post.
  const rid = uuidv7();
  const sent = await oscar.post("/api/sessions/sess-a/messages", { text: "The Emu War", fpost: id, rid });
  assert.equal(sent.status, 200, JSON.stringify(sent));
  assert.match(await told(osprey, "The Emu War"), /A reply on your post "Daily brief".*What you answer here shows them under the post\. ab_feed_post/);
  // The same words to another thread too: they're under the post once.
  assert.equal((await oscar.post("/api/sessions/sess-b/messages", { text: "The Emu War", fpost: id, rid })).status, 200);
  assert.match(await told(heron, "The Emu War"), /"Daily brief"/);
  const said = async () => (await oscar.get(`/api/posts/${id}`)).post.said.map((r: Json) => [r.id, r.text, r.you, r.files]);
  assert.deepEqual(await said(), [[rid, "The Emu War", true, []]]);
  // Where each one went is kept, and is the page's own business.
  const kept = () => {
    const db = new DatabaseSync(path.join(HOME, "storage.db"));
    const row = db.prepare("select data from feed_posts where id = ?").get(id) as Json | undefined;
    db.close();
    return JSON.parse(row?.data || "{}").said?.find((r: Json) => r.id === rid)?.to;
  };
  for (let i = 0; i < 60 && kept()?.length !== 2; i++) await sleep(200);
  assert.deepEqual(kept(), ["sess-a", "sess-b"]);
  assert.ok(!("to" in (await oscar.get(`/api/posts/${id}`)).post.said[0]));

  // A file goes to the thread and shows under the post.
  const up = await fetch(`${URL}/api/upload?draft=1&name=map.txt`, { method: "POST", headers: { "content-type": "application/octet-stream", cookie: oscar.cookie }, body: "x" }).then((r) => r.json() as Promise<Json>);
  assert.equal((await oscar.post("/api/sessions/sess-a/messages", { text: "", files: [up.id], fpost: id, rid: uuidv7() })).status, 200, JSON.stringify(up));
  assert.deepEqual((await said())[1]?.[3], [{ id: up.id, name: "map.txt", size: 1 }]);

  // Under a post that isn't there, nothing is sent.
  assert.equal((await oscar.post("/api/sessions/sess-a/messages", { text: "Nowhere", fpost: "nope", rid: uuidv7() })).status, 404);
  await sleep(300);
  assert.ok(!((await osprey.get("/events?ack=1")).events || []).some((e: Json) => String(e.event?.text || "").includes("Nowhere")));
});

test("on a server: someone else in the post's group gets it without the thread behind it, and a file that isn't here is its name", async () => {
  await oscar.post("/api/people/alice/contact", { act: "ask" });
  await alice.post("/api/people/oscar/contact", { act: "yes" });
  const g = (await oscar.post("/api/groups", { name: "Wars" })).id;
  assert.equal((await oscar.post(`/api/groups/${g}/members`, { user: "alice" })).status, 200);
  await oscar.post(`/api/groups/${g}/threads`, { post: "sess-b" });
  const put = await req("POST", "/api/procs/box-b/fposts", { body: { id: "wars", title: "Which war?", to: g } });
  const id = put.post as string;
  const up = await fetch(`${URL}/api/upload?draft=1&name=map.txt`, { method: "POST", headers: { "content-type": "application/octet-stream", cookie: oscar.cookie }, body: "x" }).then((r) => r.json() as Promise<Json>);
  const file = async (cookie: string) => (await fetch(`${URL}/api/files/${up.id}`, { headers: { cookie } })).status;
  assert.equal(await file(alice.cookie), 404);
  assert.equal((await oscar.post("/api/sessions/sess-b/messages", { text: "This one", files: [up.id], fpost: id, rid: uuidv7() })).status, 200);

  assert.match(await told(proc("box-b"), "This one"), /shows them under the post \(the others in its group see only what you say there with ab_feed_post's reply\)\. ab_feed_post \(id "wars"\) changes it/);

  const hers = await alice.get(`/api/posts/${id}`);
  assert.equal(hers.post?.title, "Which war?", JSON.stringify([put, hers]));
  assert.equal(hers.thread, null, "she gets no thread of his to write to");
  assert.ok(hers.post.replies, "she replies to the post itself");
  assert.deepEqual(hers.post.said.map((r: Json) => [r.text, r.you, r.user]), [["This one", false, "oscar"]]);
  assert.equal(await file(alice.cookie), 200, "and opens what's under it");
  const bob = as((await req("POST", "/api/auth/test-person", { body: { username: "bob" } })).cookie);
  assert.equal(await file(bob.cookie), 404, "as nobody outside the group does");

  // On another agentbook of oscar's the reply is there, and the file's bytes aren't.
  const db = new DatabaseSync(path.join(HOME, "storage.db"));
  db.prepare("delete from uploads where id = ?").run(up.id);
  db.close();
  assert.deepEqual((await oscar.get(`/api/posts/${id}`)).post.said[0].files, [{ id: up.id, name: "map.txt", size: 1, away: true }]);
});
