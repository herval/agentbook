#!/usr/bin/env node
// Unified full-text search: FTS5 query/snippet/ranking primitives, SearchStorage
// corruption recovery, /api/q/search across messages/threads/notes/pages/tasks/groups, what each person may see,
// ?around= message deep-linking, FTS5-backed feed search, and backup exclusion of search.db.
// Run: node test/search.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ftsQuery, plainSnippet } from "../plugin/shared/search.ts";
import { prAsked, prOfPage, prSaid } from "../plugin/shared/prs.ts";
import { SearchStorage } from "../server/storage/search.ts";
import { DatabaseSync } from "../plugin/shared/storage/sqlite.ts";
import { extractWidgetText, scoreHit } from "../server/search.ts";
import { backupData } from "../server/backup.ts";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-search-"));
const HUB_PORT = testPort(5900, 80);
const HUB = `http://127.0.0.1:${HUB_PORT}`;
const common = {
  ...process.env,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_HERMES: "0",
  HERMES_HOME: path.join(BASE, "hermes"),
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: path.join(BASE, "fake-claude"),
  CLAUDE_CONFIG_DIR: path.join(BASE, "claude"),
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_MACHINE", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete common[k];
fs.mkdirSync(common.FAKE_CLAUDE_DIR, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 6000) => {
  for (let t = 0; t < ms; t += 100) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  return null;
};
async function req(base: string, method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(base + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw: text, ...data };
}
const as = (cookie: string) => ({ cookie, get: (p: string) => req(HUB, "GET", p, { cookie }), post: (p: string, body?: unknown) => req(HUB, "POST", p, { cookie, body: body || {} }) });
const healthy = (base: string) => until(async () => (await fetch(base + "/api/health").catch(() => null))?.ok);

// ---------- unit tests: query formatting, snippet cleaning, ranking, storage ----------
{
  check(ftsQuery("book sao") === '("book" OR "book"*) AND ("sao" OR "sao"*)', "ftsQuery formats quoted exact + prefix terms");
  check(ftsQuery('a "x') === '"a" AND """x"', "1-char terms stay exact and quotes are escaped");
  check(ftsQuery("  -- ...") === null, "punctuation-only query returns null");
  check(plainSnippet("## **Heading** `code` snake_case __init__ *em*") === "Heading code snake_case __init__ em", "plainSnippet strips markdown while preserving snake_case and __init__");

  // A pull request asked for, and named in a text.
  const asked = (q: string) => JSON.stringify(prAsked(q));
  const link = '{"repo":"acme/core-api","number":71}';
  check(["https://github.com/acme/core-api/pull/71", "https://github.com/acme/core-api/pull/71/files?w=1#diff-1", "github.com/acme/core-api/pull/71", "acme/core-api#71"].every((q) => asked(q) === link), "a pull request is asked for by its link, at any of its tabs, or by its repo and number");
  check(["#71", "71", "PR 71", "pr #71", "pull request 71", "pull/71"].every((q) => asked(q) === '{"repo":null,"number":71}'), "or by its number");
  check(["", "71 rows", "importer 71", "v71", "https://example.com/acme/core-api/pull/71", "see https://github.com/acme/core-api/pull/71 again"].every((q) => prAsked(q) === null), "and not by words that only have a number in them");
  const page = (url?: string) => JSON.stringify(prOfPage(url));
  check(["", "/files?w=1#diff-1", "/commits/abc"].every((tab) => page("https://github.com/acme/core-api/pull/71" + tab) === link) && [undefined, "https://github.com/acme/core-api/pulls", "https://github.com/acme/core-api/issues/71", "https://example.com/?to=https://github.com/acme/core-api/pull/71"].every((url) => page(url) === "null"), "a browser's page is a pull request's by its own address alone");
  const any = { repo: null, number: 71 }, one = { repo: "Acme/Core-API", number: 71 };
  const names = (text: string, pr = any, here = true) => ((at) => at && text.slice(...at))(prSaid(text, pr, here));
  check(names("Opened https://github.com/acme/core-api/pull/71 today") === "https://github.com/acme/core-api/pull/71" && names("after #71 went in") === "#71" && names("see core-api#71.") === "core-api#71" && names("Is PR 71 in?") === "PR 71" && names("Merge pull request #71 from x") === "pull request #71", "a text names one by its link, #71, PR 71 or its repo's name");
  check(["71 tests pass", "#710 and #717171", "https://github.com/acme/core-api/pull/710", "#71ms"].every((t) => names(t) === null), "not by the number in anything else");
  check(!!names("on https://github.com/acme/core-api/pull/71", one, false) && !!names("core-api#71", one, false) && names("https://github.com/acme/web/pull/71 and web#71", one) === null && !!names("#71 is in", one) && names("#71 is in", one, false) === null, "asked for in one repo, another's doesn't count, nor a bare number in another repo's thread");
  const slow = Date.now();
  prSaid("a1-".repeat(20_000), any);
  check(Date.now() - slow < 200, `a long run of letters is read at once (${Date.now() - slow} ms)`);

  const now = 100 * 86_400_000;
  check(scoreHit(-5, -5, now, now) > scoreHit(-5, -5, 0, now), "recent hits outrank older hits with equal relevance");
  check(scoreHit(-5, -5, 0, now) > scoreHit(-1, -5, now, now), "high relevance beats recency");

  const wt = extractWidgetText([
    { id: "w1", type: "table", title: "Deployments", width: "full", stack: null, v: 1, at: "", by: { user: "h" }, data: { columns: ["Service", "Status"], rows: [["billing-api", { status: "ok", text: "Healthy" }]] } },
    { id: "w2", type: "doc", title: "Runbook", width: "half", stack: null, v: 1, at: "", by: { user: "h" }, data: { text: "Restart the **checkout** worker" } },
  ]);
  check(wt.includes("Deployments") && wt.includes("billing-api") && wt.includes("checkout"), "extractWidgetText collects widget titles, table cells, and doc text");

  const dbPath = path.join(BASE, "unit-search.db");
  const idx = new SearchStorage(dbPath);
  const longText = `${Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ")} needle ${Array.from({ length: 80 }, (_, i) => `tail${i}`).join(" ")}`;
  idx.upsertBatch([
    { scope: "device:d1", kind: "msg", parent: "thread:t1", item: "m1", at: now, role: 0, text: "Book the flight to São Paulo for ENG-123" },
    { scope: "device:d1", kind: "msg", parent: "thread:t1", item: "m2", at: now - 1000, role: 1, text: "Booked an ebook via deploy/fly-release.sh" },
    { scope: "device:d1", kind: "msg", parent: "thread:t2", item: "m3", at: now, role: 1, text: longText },
  ]);
  check(idx.query(ftsQuery("sao paulo")!).map((r) => r.item).join() === "m1", "unicode61 folds accents");
  const bookHits = idx.query(ftsQuery("book")!).map((r) => r.item);
  check(bookHits[0] === "m1" && bookHits.includes("m2"), "exact word ranks above prefix match");
  check(idx.query(ftsQuery("ENG-123")!).map((r) => r.item).join() === "m1", "quoted hyphenated ticket matches");
  check(idx.query(ftsQuery("deploy/fly-release.sh")!).map((r) => r.item).join() === "m2", "quoted file path matches");
  const snip = idx.snippet(longText, ftsQuery("needle")!);
  check(!!snip && snip.includes("needle") && snip.includes("…") && snip.split(/\s+/).length < 40, `snippet cuts long text around match (${snip})`);

  // Contentless delete + update + scope purge.
  idx.upsertBatch([{ scope: "device:d1", kind: "msg", parent: "thread:t1", item: "m1", at: now, role: 0, text: "Updated to Rio de Janeiro" }]);
  check(idx.query(ftsQuery("sao")!).length === 0 && idx.query(ftsQuery("rio")!).length === 1, "updating a doc removes old FTS tokens");
  idx.deleteParent("thread:t2");
  check(idx.query(ftsQuery("needle")!).length === 0, "deleteParent clears FTS tokens");
  idx.deleteScope("device:d1");
  check(idx.query(ftsQuery("rio")!).length === 0, "deleteScope clears every doc in scope");
  idx.close();

  // Corrupt search.db wipes and starts over cleanly.
  const badPath = path.join(BASE, "corrupt-search.db");
  fs.writeFileSync(badPath, "definitely not a sqlite database");
  const recovered = new SearchStorage(badPath);
  recovered.upsertBatch([{ scope: "server", kind: "note", parent: "note:n1", item: "", at: now, text: "walrus recovered" }]);
  check(recovered.query(ftsQuery("walrus")!).length === 1, "corrupt search.db is wiped and rebuilt cleanly");
  recovered.close();

  // A last insert rowid past 2^53 on the connection, as FTS5 leaves one when its own rows' rowids get there (brick's
  // search.db, or any index with Node 26's SQLite): writes still go through, and snippets still come back.
  const bigPath = path.join(BASE, "big-rowid-search.db");
  const big = new SearchStorage(bigPath);
  big.upsertBatch([{ scope: "server", kind: "note", parent: "note:n1", item: "", at: now, text: "narwhal first" }]);
  const other = new DatabaseSync(bigPath);
  other.exec("insert into cursors (rowid, scope) values (9007199254741000, 'seed')");
  other.close();
  let bigError: unknown = null;
  try {
    big.setCursor("device:d2", 64426, true);
    big.upsertBatch([{ scope: "server", kind: "note", parent: "note:n1", item: "", at: now, text: "narwhal second" }]);
    big.deleteParent("note:none");
  } catch (e) {
    bigError = e;
  }
  check(!bigError, `writes after a last insert rowid past 2^53 don't throw (${bigError})`);
  check(big.cursor("device:d2")?.seq === 64426 && big.query(ftsQuery("second")!).length === 1, "and what they wrote is kept");
  check(!!big.snippet("the narwhal swims", ftsQuery("narwhal")!), "and snippets still come back");
  big.close();
}

// ---------- server end-to-end tests ----------
const running: Agentbook[] = [];
try {
  const hubHome = path.join(BASE, "hub");
  running.push(spawnAgentbook({ env: { ...common, AGENTBOOK_PORT: String(HUB_PORT), AGENTBOOK_HOME: hubHome, AGENTBOOK_MACHINE: "hub" }, stdio: ["ignore", "ignore", "inherit"] }));
  check(!!(await healthy(HUB)), "hub starts");

  const oscar = as((await req(HUB, "POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  const alice = as((await req(HUB, "POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie);

  const cwd = path.join(BASE, "dev", "app");
  fs.mkdirSync(cwd, { recursive: true });
  const mkThread = async (id: string, label: string, title: string) => {
    const proc = `box-${id}`;
    await req(HUB, "POST", "/api/hello", { body: { proc, label, agent: "Claude", session_id: id, cwd, root: cwd, repo: "app" } });
    await req(HUB, "POST", `/api/procs/${proc}/post`, { body: { title } });
    return {
      say: (text: string) => req(HUB, "POST", `/api/procs/${proc}/messages`, { body: { from: "agent", text } }),
      asked: (text: string) => req(HUB, "POST", `/api/procs/${proc}/messages`, { body: { from: "human", text } }),
      linked: (url: string) => req(HUB, "POST", `/api/procs/${proc}/updates`, { body: { text: "Opened the pull request", link: url } }),
      result: (text: string) => req(HUB, "POST", `/api/procs/${proc}/updates`, { body: { text } }),
    };
  };

  // Seed thread messages (including a long thread for ?around= testing), note, page, task, group, and talk.
  const t1 = await mkThread("t-search", "heron", "Billing architecture");
  await t1.asked("Can we fix the **quasar** retry timeout?");
  await t1.say("Fixed the quasar timeout in `billing_worker.ts` for São Paulo.");
  await t1.result("Shipped quasar backoff patch");

  const tLong = await mkThread("t-long", "kite", "Long conversation");
  let midTarget = "";
  for (let i = 0; i < 65; i++) {
    const r = await tLong.say(i === 10 ? "Found the rare albatross token right here." : `Padding message number ${i}`);
    if (i === 10) midTarget = r.mid || r.id || "";
  }

  const note = await oscar.post("/api/notes", { title: "Launch checklist", text: "Verify **platypus** webhook signatures before release." });
  const aliceNote = await alice.post("/api/notes", { title: "Alice's diary", text: "Secret platypus recipe for alice only." });
  const sharedAliceNote = await alice.post("/api/notes", { title: "Alice's guide", text: "Shared narwhal handbook." });
  // Only a contact goes on it.
  await oscar.post("/api/people/alice/contact", { act: "ask" });
  await alice.post("/api/people/oscar/contact", { act: "yes" });
  await alice.post(`/api/notes/${sharedAliceNote.id}/people`, { user: "oscar", role: "view" });

  const page = await oscar.post("/api/pages", { title: "Ops Overview", about: "Production telemetry" });
  await oscar.post(`/api/pages/${page.id}/write`, {
    widgets: [{ id: "w1", type: "doc", title: "Alerts", data: { text: "Monitor the **ocelot** queue depth daily." } }],
  });
  const task = await oscar.post("/api/tasks", { text: "Rotate API keys", note: "Includes the **meerkat** staging cluster." });
  const group = await oscar.post("/api/groups", { name: "Platform Crew", brief: "Coordinating **flamingo** rollout." });
  const talk = await oscar.post("/api/talks", { text: "Discuss the **capybara** migration schedule." });

  // Search messages + deep-link href + markdown stripping.
  const qMsg = await oscar.get("/api/q/search?q=quasar");
  const msgHit = (qMsg.hits || []).find((h: Json) => h.kind === "message" && h.id === "t-search");
  check(qMsg.status === 200 && !!msgHit, "GET /api/q/search finds message hits");
  check(!!msgHit?.itemId && msgHit?.href === `#/threads/t-search?msg=${encodeURIComponent(msgHit.itemId)}`, `message hit links to ?msg= (${msgHit?.href})`);
  check(msgHit?.snippet && !msgHit.snippet.includes("**") && !msgHit.snippet.includes("`"), `message snippet strips markdown (${msgHit?.snippet})`);

  // Accent-folded message search.
  const qAccent = await oscar.get("/api/q/search?q=sao+paulo");
  check((qAccent.hits || []).some((h: Json) => h.id === "t-search"), "GET /api/q/search folds accents");

  // Notes, pages, tasks, groups, talks all searchable + visibility enforced.
  const qNote = await oscar.get("/api/q/search?q=platypus");
  check((qNote.hits || []).some((h: Json) => h.kind === "note" && h.id === note.id), "finds note body content");
  check(!(qNote.hits || []).some((h: Json) => h.id === aliceNote.id), "never leaks another user's note he isn't on");

  const qShared = await oscar.get("/api/q/search?q=narwhal");
  check((qShared.hits || []).some((h: Json) => h.kind === "note" && h.id === sharedAliceNote.id), "finds another user's note shared with him");

  const qPage = await oscar.get("/api/q/search?q=ocelot");
  check((qPage.hits || []).some((h: Json) => h.kind === "page" && h.id === page.id), "finds page widget content");

  const qTask = await oscar.get("/api/q/search?q=meerkat");
  check((qTask.hits || []).some((h: Json) => h.kind === "task" && h.id === task.id), "finds task note body");

  const qGroup = await oscar.get("/api/q/search?q=flamingo");
  check((qGroup.hits || []).some((h: Json) => h.kind === "group" && h.id === group.id), "finds group brief content");

  const qTalk = await oscar.get("/api/q/search?q=capybara");
  check((qTalk.hits || []).some((h: Json) => h.id === talk.id), "finds talk messages");

  // Alice cannot see oscar's threads, pages, tasks, or groups.
  const aliceSeesNothing = await Promise.all([
    alice.get("/api/q/search?q=quasar"),
    alice.get("/api/q/search?q=ocelot"),
    alice.get("/api/q/search?q=meerkat"),
    alice.get("/api/q/search?q=flamingo"),
  ]);
  check(aliceSeesNothing.every((r) => (r.hits || []).length === 0), "another user sees none of oscar's");

  // A group shows to the people in it.
  await oscar.post(`/api/groups/${group.id}/members`, { user: "alice" });
  const aliceBrief = await alice.get("/api/q/search?q=flamingo");
  check((aliceBrief.hits || []).some((h: Json) => h.id === group.id), "once she's in a group, she finds it by its brief, as its owner does");

  // Live edit updates index immediately.
  await oscar.post(`/api/notes/${note.id}/write`, { text: "Replaced with **pangolin** verification." });
  const afterEditOld = await oscar.get("/api/q/search?q=platypus");
  const afterEditNew = await oscar.get("/api/q/search?q=pangolin");
  check((afterEditOld.hits || []).length === 0 && (afterEditNew.hits || []).some((h: Json) => h.id === note.id), "editing a note updates the FTS index immediately");

  // ?around= deep-link returns a window containing an older message.
  const qLong = await oscar.get("/api/q/search?q=albatross");
  const longHit = (qLong.hits || []).find((h: Json) => h.id === "t-long");
  const targetId = longHit?.itemId || midTarget;
  check(!!targetId, "long thread hit returns its message id");
  const narrowLatest = await oscar.get(`/api/q/thread/t-long?n=20`);
  check(!(narrowLatest.messages || []).includes(`message:${targetId}`), "without ?around=, latest 20 omits the older hit");
  const aroundRes = await oscar.get(`/api/q/thread/t-long?n=20&around=${encodeURIComponent(targetId)}`);
  check((aroundRes.messages || []).includes(`message:${targetId}`), "with ?around=, thread query includes the matched message");

  // FTS5-backed /api/q/feed?q= finds matching thread with excerpt.
  const feedRes = await oscar.get("/api/q/feed?q=quasar");
  check((feedRes.list || []).includes("thread:t-search") && !!feedRes.found?.posts?.["t-search"]?.hit?.text, "FTS5-backed /api/q/feed?q= finds thread and returns hit excerpt");

  // What Chrome's thread list finds: threads by what's in them, a pull request's first.
  const PR = "https://github.com/acme/app/pull/71";
  const tPr = await mkThread("t-pr", "wren", "Retry policy");
  const linkedPr = await tPr.linked(PR);
  await (await mkThread("t-says", "robin", "Weekly review")).asked(`Is ${PR} ready to go?`);
  await (await mkThread("t-hash", "tern", "Release notes")).say("Everything after #71 is in the notes.");
  await (await mkThread("t-noise", "rook", "Flaky tests")).say("71 tests pass, 710 in all, and #710 is open.");
  const elsewhere = await mkThread("t-other", "swift", "Another repo");
  await elsewhere.say("Waiting on https://github.com/acme/web/pull/71.");
  const find = async (q: string, who = oscar): Promise<Json[]> => (await who.get(`/api/browser?${new URLSearchParams({ q })}`)).threads;
  const ids = (list: Json[]) => list.map((t) => t.id).join();
  const byLink = await until(async () => { const l = await find(`${PR}/files`); return l[0]?.pr && l.length === 3 ? l : null; }) || await find(`${PR}/files`);
  check(byLink[0]?.id === "t-pr" && byLink[0].pr?.number === 71 && ids(byLink.slice(1)).split(",").sort().join() === "t-hash,t-says", `a pull request's link finds the thread that has it, then the ones that name it (${ids(byLink)}; ${linkedPr.status})`);
  check(byLink.find((t) => t.id === "t-says")?.hit?.includes(PR) && byLink.find((t) => t.id === "t-hash")?.hit?.includes("#71"), `each with the words around it (${byLink.map((t) => t.hit).join(" | ")})`);
  const byNumber = await find("#71");
  check(byNumber[0]?.id === "t-pr" && ids(byNumber.slice(1)).split(",").sort().join() === "t-hash,t-other,t-says", `its number finds any repo's, and not a thread that only has the number (${ids(byNumber)})`);
  const bare = await find("71");
  check(bare[0]?.id === "t-pr" && bare.at(-1)?.id === "t-noise", `a number alone finds those first, then anything with it (${ids(bare)})`);
  const said = await find("rare albatross");
  check(said.length === 1 && said[0].id === "t-long" && said[0].title === "Long conversation" && said[0].hit?.includes("albatross") && said[0].agent, `words find a thread by an old message, with what its row shows (${JSON.stringify(said[0])})`);
  const title = await find("architecture billing");
  check(ids(title) === "t-search" && !title[0].hit, "and by its title, in any order, with no words quoted");
  check(ids(await find("architecture backoff")) === "t-search", "words in different messages of one thread find it too");
  check(ids(await find("https://github.com/acme/web/pull/71#discussion_r1")) === "t-other", "a link to a comment finds the pull request");
  check(!(await find("a")).length && !(await find("walrus")).length && !(await find("platypus")).length && !(await find("capybara")).length, "one letter, or what's only in a doc or a talk, finds none");
  check(!(await find("quasar", alice)).length && !(await find("#71", alice)).length && !(await find(PR, alice)).length, "another user finds none of oscar's");
  await oscar.post("/api/threads/t-says/people", { user: "alice" });
  await oscar.post("/api/sessions/t-hash/flag", { archived: true });
  const left = await find("#71");
  check(ids(left).split(",").sort().join() === "t-hash,t-other,t-pr" && !(await find(PR, alice)).length, `nor a thread someone else is on (${ids(left)})`);
  check(left.find((t) => t.id === "t-hash")?.archived === true && !left.find((t) => t.id === "t-pr")?.archived && !(await oscar.get("/api/browser")).threads.some((t: Json) => t.id === "t-hash"), "an archived one is found, and says so, though the list leaves it out");
  await oscar.post("/api/sessions/t-hash/off", { off: true });
  check(!(await find("#71")).some((t) => t.id === "t-hash"), "and not one he stopped following");

  // backupData skips search.db (rebuildable cache).
  const serverDir = path.join(hubHome, "server");
  check(fs.existsSync(path.join(serverDir, "search.db")), "search.db exists in SERVER_HOME");
  const backupDir = path.join(BASE, "backup");
  backupData({ from: serverDir, to: backupDir, storage: path.join(hubHome, "storage.db") });
  check(!fs.existsSync(path.join(backupDir, "search.db")), "backupData excludes rebuildable search.db");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  for (const p of running) p.kill();
}

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${BASE}, kept a day)`);
process.exit(failures ? 1 : 0);
