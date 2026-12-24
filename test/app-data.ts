#!/usr/bin/env node
// What an app keeps, and what its page asks agentbook for (design/unified-artifacts.md, "App"): the rules on its rows
// (plugin/shared/app-rows.ts), the server as several people (server/api/app-data.ts), an agent's ab_artifact_data, and
// claude.use in a real browser (server/app-bridge.ts, web/components/pages/app-use.ts): two people with it open, a
// page that saves itself, a canvas's screen, a file saved, and a look at it that changes nothing.
// Run: node test/app-data.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { levelsAt, mayRead, mayWrite, appSays, pathProblem, runQuery, queryFrom, merged, rowsMark } from "../plugin/shared/app-rows.ts";
import type { AppSays, RowsWho } from "../plugin/shared/app-rows.ts";
import dataTool from "../plugin/cli/tools/artifact-data.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

/* ---------- rules, paths and queries, on their own ---------- */

const rules = (...r: object[]) => (appSays(JSON.stringify({ capabilities: { db: { rules: r } } }), "relic.json") as AppSays).rules;
const wrong = (...r: object[]) => (appSays(JSON.stringify({ capabilities: { db: { rules: r } } }), "relic.json") as { error?: string }).error || "";
const who = (level: RowsWho["level"], self = "u_me"): RowsWho => ({ level, self });
check(mayRead([], "tasks/t1", who("view")) && !mayWrite([], "tasks/t1", who("view")) && mayWrite([], "tasks/t1", who("interact")), "with no rules, whoever sees an app reads, and writing takes more");
check(mayWrite([], "data/users/u_me/x", who("interact")) && !mayRead([], "data/users/u_you/x", who("owner")) && !mayWrite([], "data/users/u_you/x", who("owner")), "data/users/<id> is each person's own, from the owner too");
const votes = rules({ path: "votes", read: "view", write: "owner" }, { path: "votes/{self}", write: "interact" });
check(mayRead(votes, "votes/u_you", who("view")) && mayWrite(votes, "votes/u_me", who("interact")) && !mayWrite(votes, "votes/u_you", who("admin")) && mayWrite(votes, "votes/u_you", who("owner")), "everyone reads the votes, each writes their own, and only the owner another's");
const box = rules({ path: "ideas", read: "admin", write: "self" }, { path: "ideas/{self}", read: "view", write: "interact" });
check(!mayRead(box, "ideas/u_you", who("interact")) && mayRead(box, "ideas/u_you", who("admin")) && !mayWrite(box, "ideas/u_you", who("owner")) && mayWrite(box, "ideas/u_me", who("interact")), "a suggestion box: each writes only theirs, editors read them all, and the owner changes nobody's");
const locked = rules({ path: "", write: "admin" }, { path: "data/users/{self}", write: "interact" }, { path: "log", read: "admin" });
check(!mayWrite(locked, "tasks/t1", who("interact")) && mayWrite(locked, "data/users/u_me/x", who("interact")) && !mayRead(locked, "log/1", who("view")) && mayRead(locked, "tasks/t1", who("view")), "a deeper rule takes the place of one above, and leaves what it doesn't say");
check(levelsAt(rules({ path: "a", read: "owner", write: "admin" }), "a/b", "u")!.read === "admin", "whoever writes reads");
check(/both read and write/.test(wrong({ path: "v", read: "view" }, { path: "v/{self}", write: "interact" })) && /last part/.test(wrong({ path: "v/{self}/x" })) && /self is for/.test(wrong({ path: "v", read: "view", write: "self" })) && /interact at the least/.test(wrong({ path: "v", write: "view" })) && /isn't JSON/.test((appSays("{", "relic.json") as { error: string }).error), "a rule that can't hold is refused, with why");
check(!pathProblem("a/b", true) && /collection/.test(pathProblem("a", true)!) && /a row/.test(pathProblem("a/b", false)!) && !!pathProblem("a//b") && !!pathProblem("../x") && !!pathProblem("a/b c"), "a path says whether it's a row or a collection");
const R = [{ id: "a", data: { n: 3, tags: ["x"] } }, { id: "b", data: { n: 1 } }, { id: "c", data: { n: 2, tags: ["x", "y"] } }, { id: "d", data: { s: "1" } }];
const ids = (q: object) => runQuery(R, queryFrom(q)).map((r) => r.id).join("");
check(ids({}) === "abcd" && ids({ order: ["n"] }) === "bcad" && ids({ order: ["n", "desc"], limit: 2 }) === "ac" && ids({ where: [["n", ">=", 2]] }) === "ac" && ids({ where: [["tags", "array-contains", "y"]] }) === "c" && ids({ where: [["n", "in", [1, 2]]] }) === "bc" && ids({ where: [["n", "!=", 1]] }) === "ac" && ids({ where: [["s", "<", 5]] }) === "", "a query filters, orders and cuts as claude.ai's does");
check(JSON.stringify(merged({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { b: 3 }, l: [9] })) === '{"a":{"b":3,"c":2},"l":[9]}', "an update merges objects and replaces lists");

check(rowsMark(["a", "b"]) !== rowsMark(["b", "a"]) && rowsMark(["ab"]) !== rowsMark(["a", "b"]) && rowsMark([]) === rowsMark([]) && new Set(Array.from({ length: 5000 }, (_, i) => rowsMark([`r${i}`, "x"]))).size === 5000, "a mark tells rows in another order, or others, apart");

/* ---------- the server, as several people ---------- */

const QUIET = 1500;
process.env.AGENTBOOK_ROWS_QUIET_MS = String(QUIET);
const t = await start("app-data", 7430, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const person = async (username: string) => (await req("POST", "/api/auth/test-person", { body: { username, display_name: username[0].toUpperCase() + username.slice(1) } })).cookie as string;
const PAGE = `<!doctype html><html><head><title>Board</title></head><body><h1 id="title">Board</h1><ul id="list"></ul><img id="pic" alt=""><script>
(async () => {
  const db = await claude.use("db");
  const user = await claude.use("user");
  window.got = { db: !!db, user: !!user, sample: await claude.use("sample"), room: await claude.use("room") };
  if (!db) { document.getElementById("title").textContent = "No data here"; return; }
  window.db = db; window.user = user; window.seen = [];
  window.me = await user.me();
  db.collection("tasks").orderBy("at").onSnapshot((s) => {
    seen.push(s.docChanges().map((c) => c.type + ":" + c.doc.id).join(","));
    const ul = document.getElementById("list"); ul.textContent = "";
    for (const d of s.docs) { const li = document.createElement("li"); li.textContent = d.data().text; ul.append(li); }
  }, (e) => { window.broke = e.code; });
})();
</script></body></html>`;
try {
  const alice = await person("alice");
  const bob = await person("bob");
  const befriend = async (as: string, name: string) => {
    await req("POST", "/api/people/oscar/contact", { cookie: as, body: { act: "ask" } });
    await req("POST", `/api/people/${name}/contact`, { cookie, body: { act: "yes" } });
  };
  await befriend(alice, "alice");
  await befriend(bob, "bob");
  const no = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Wrong", files: { "index.html": b64(PAGE), "agentbook.json": b64('{"capabilities":{"db":{"rules":[{"path":"v","write":"self"}]}}}') } } });
  check(no.status === 400 && /agentbook\.json/.test(no.text), "an app whose rules can't hold isn't saved", no.text);
  const said = { capabilities: { db: { rules: [{ path: "votes", read: "view", write: "owner" }, { path: "votes/{self}", write: "interact" }, { path: "secret", read: "owner", write: "owner" }] }, user: {} } };
  const made = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Board", files: { "index.html": b64(PAGE), "agentbook.json": b64(JSON.stringify(said)) } } });
  const id = made.id as string;
  check(made.status === 200 && id, "an agent makes an app that keeps rows", made.text);
  const use = async (op: string, args: object, as = cookie) => await req("POST", `/api/pages/${id}/use`, { cookie: as, body: { op, args } });
  check((await use("use", { name: "db" }, alice)).status === 404, "someone who can't see it gets nothing");
  await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "bob", role: "view" } });
  const added = await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "alice" } });
  check(added.status === 200, "alice helps keep it", added.text);
  const meOf = async (as: string) => (await use("use", { name: "user" }, as)).value;
  const [o, a, b] = [await meOf(cookie), await meOf(alice), await meOf(bob)];
  check(o.me.isOwner && o.me.canEdit && a.me.canEdit && !a.me.isOwner && !b.me.canEdit && a.can["data.write"] === true && b.can["data.write"] === false && new Set([o.me.id, a.me.id, b.me.id]).size === 3 && /^u_\w{22}$/.test(o.me.id) && !JSON.stringify(b).includes("bob@"), "each is told who they are in it, and what they may do", JSON.stringify([o.me, a.me, b.me]).slice(0, 400));
  check((await use("use", { name: "sample" })).value === null && (await use("use", { name: "assets" }, bob)).value === null && !!(await use("use", { name: "assets" }, alice)).value, "what agentbook hasn't is null, as is adding files for someone who only looks");

  check((await use("db.set", { path: "tasks/one", data: { text: "Ship it", at: 1, tags: { a: 1 } } })).value === null && (await use("db.get", { path: "tasks/one" }, bob)).value.data.text === "Ship it", "a row the owner writes, whoever sees the app reads");
  check((await use("db.set", { path: "tasks/two", data: {} }, bob)).error?.code === "not_granted" && (await use("db.get", { path: "tasks/two" })).value === null, "but someone who only looks writes none");
  await use("db.update", { path: "tasks/one", data: { tags: { b: 2 } } }, alice);
  check(JSON.stringify((await use("db.get", { path: "tasks/one" })).value.data.tags) === '{"a":1,"b":2}', "an update keeps what it doesn't name");
  check((await use("db.update", { path: "tasks/none", data: { x: 1 } })).error?.code === "invalid_argument" && (await use("db.set", { path: "tasks", data: {} })).error?.code === "invalid_argument" && (await use("db.set", { path: "tasks/x", data: [1] })).error?.code === "invalid_argument" && (await use("db.set", { path: "tasks/x", data: { big: "x".repeat(300_000) } })).error?.code === "invalid_argument", "a row that isn't there, a collection's path, a list and one too big are refused");
  await use("db.set", { path: "secret/s", data: { x: 1 } });
  check((await use("db.get", { path: "secret/s" }, alice)).value === null && (await use("db.query", { path: "secret" }, alice)).value.rows.length === 0, "a row the rules keep from someone is as if it weren't there");
  await use("db.set", { path: `votes/${a.me.id}`, data: { for: "blue" } }, alice);
  check((await use("db.set", { path: `votes/${o.me.id}`, data: { for: "red" } }, alice)).error && (await use("db.query", { path: "votes" }, bob)).value.rows.length === 1, "each person's own vote is theirs to write, and everyone's to read");
  const mine = `data/users/${a.me.id}`;
  await use("db.set", { path: `${mine}/note`, data: { text: "private" } }, alice);
  check((await use("db.query", { path: mine }, alice)).value.rows.length === 1 && (await use("db.query", { path: mine })).value.rows.length === 0, "what's a person's own, the owner doesn't read either");
  const l1 = (await use("db.acquire", { path: "seats/1", holder: "x", ttlMs: 60000 })).value;
  const l2 = (await use("db.acquire", { path: "seats/1", holder: "y" }, alice)).value;
  check(l1.acquired && l2.acquired === false && !!l2.expiresAt && (await use("db.acquire", { path: "seats/1", holder: "x" })).value.acquired, "one holder at a time, who can hold on");
  const ps = (await use("user.profiles", { ids: [b.me.id, o.me.id, "u_nobody"] }, alice)).value;
  await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "bob", remove: true } });
  const gonePs = (await use("user.profiles", { ids: [b.me.id] }, alice)).value;
  await req("POST", `/api/pages/${id}/contributors`, { cookie, body: { user: "bob", role: "view" } });
  check(ps[b.me.id].name === "Bob" && gonePs[b.me.id].name === "" && ps[o.me.id].name === "Oscar" && (await use("user.profiles", { ids: [b.me.id] })).value[b.me.id].name === "Bob" && ps.u_nobody.name === "" && /^data:image/.test(ps.u_nobody.avatarUrl), "a person is named only to someone who knows them", JSON.stringify([ps, gonePs]).slice(0, 400));
  check((await use("user.search", { q: "ali" })).value.map((x: { name: string }) => x.name).join() === "Alice", "and found by name");

  /* ---------- only what changed ---------- */
  const ask = async (args: object, as = cookie) => (await use("db.query", { path: "list", order: ["n"], ...args }, as)).value as { rows: { id: string; rev: number }[]; rev: number; ids?: string[] };
  const named = (r: { rows: { id: string }[] }) => r.rows.map((x) => x.id).join("");
  for (const [i, k] of ["a", "b", "c"].entries()) await use("db.set", { path: `list/${k}`, data: { n: i } });
  const first = await ask({ since: 0 });
  const mark = rowsMark(["a", "b", "c"]);
  const still = await ask({ since: first.rev, mark });
  check(named(first) === "abc" && !first.ids && named(still) === "" && !still.ids && still.rev === first.rev, "asked again with nothing changed, no row is sent", JSON.stringify([first, still]));
  await use("db.set", { path: "list/b", data: { n: 1, x: 1 } });
  const one = await ask({ since: first.rev, mark });
  check(named(one) === "b" && !one.ids && one.rev > first.rev, "one row changed, one row is sent", JSON.stringify(one));
  await use("db.set", { path: "list/a", data: { n: 9 } });
  const moved = await ask({ since: one.rev, mark });
  check(named(moved) === "a" && moved.ids?.join("") === "bca", "one that moves comes with the new order", JSON.stringify(moved));
  await use("db.delete", { path: "list/c" });
  const less = await ask({ since: moved.rev, mark: rowsMark(["b", "c", "a"]) });
  check(named(less) === "" && less.ids?.join("") === "ba" && less.rev > moved.rev, "one deleted is gone from the order, and its rev isn't given again", JSON.stringify(less));
  check(named(await ask({ since: less.rev + 100, mark })) === "ba", "a rev from after a backup was put back gets every row");
  const held = (await use("db.get", { path: "list/b" })).value;
  check((await use("db.get", { path: "list/b", since: held.rev })).value.same === true && (await use("db.get", { path: "list/a", since: held.rev })).value.data.n === 9, "a row asked again is sent only if it changed");
  for (const k of ["a", "b"]) await use("db.delete", { path: `list/${k}` });

  /* ---------- an agent ---------- */
  const tool = (args: object) => req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: id, ...args } });
  const all = await tool({});
  check(all.status === 200 && all.me === o.me.id && all.level === "owner" && all.collections.some((c: { path: string; rows: number }) => c.path === "tasks" && c.rows === 1) && !all.text.includes(mine) && all.rules.length === 3, "an agent reads what an app keeps, as its person: not what's another's own", all.text);
  const put = await tool({ writes: [{ path: "tasks/two", data: { text: "Write it up", at: 2 } }, { path: "tasks/one", data: { done: true }, merge: true }] });
  check(put.wrote === 2 && (await tool({ path: "tasks", where: [["done", "==", true]] })).rows.map((r: { path: string }) => r.path).join() === "tasks/one", "writes rows, and asks for some of them", put.text);
  check((await tool({ writes: [{ path: "tasks/three", data: { at: 3 } }, { path: "nope", data: {} }] })).status === 400 && (await tool({ path: "tasks/three" })).row === null, "a batch with one that can't be is refused whole");
  // As ab_artifact_data itself has it, which sends a whiteboard's pictures with its elements: a page's rows may be called that too.
  const sent: string[] = [];
  const call = async (method: string, p: string, body?: unknown) => {
    sent.push(JSON.stringify(body));
    const r = await req(method, `/api/procs/box-1${p}`, { body });
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const byTool = (writes: object[]) => Promise.resolve(dataTool.run({ artifact: id, writes } as never, { call, disk: localDisk, where: t.project } as never)).then((r) => r as { content: { text?: string }[]; isError?: boolean }, (e: Error) => ({ content: [{ text: e.message }], isError: true }));
  fs.mkdirSync(path.join(t.project, "img"), { recursive: true });
  fs.writeFileSync(path.join(t.project, "img", "cu.png"), "the agent's own");
  const metals = await byTool([{ path: "elements/fe", data: { name: "Iron", src: "img/fe.png" } }, { path: "elements/cu", data: { name: "Copper", src: "img/cu.png" } }]);
  const shown = (await tool({ path: "elements" })).rows as { path: string; data: Record<string, unknown> }[];
  check(!metals.isError && shown?.map((r) => r.data.src).join() === "img/cu.png,img/fe.png" && !sent.some((b) => b.includes('"pictures"')), "a page's rows in a collection called elements name its own pictures, wherever those are", metals.content[0].text);
  await byTool(shown.map((r) => ({ path: r.path, delete: true })));
  check((await req("GET", `/api/procs/box-1/pages/${id}`)).keeps?.rows >= 4, "and reading the app says it keeps some");

  /* ---------- in the browser: two people ---------- */
  const tab = await t.openTab();
  await tab.go(`#/pages/${id}`);
  const f1 = (await t.frame(/api\/artifact/))!;
  const list = (f: { js: (s: string) => Promise<unknown> }) => f.js(`[...document.querySelectorAll("li")].map((x) => x.textContent).join("|")`);
  check(await until(async () => (await list(f1)) === "Ship it|Write it up", 8000), "the app's page reads its rows", String(await f1.js("JSON.stringify([window.got, window.broke, window.seen])")));
  check((await f1.js("JSON.stringify(window.got)")) === '{"db":true,"user":true,"sample":null,"room":null}', "with what agentbook has, and null for the rest", String(await f1.js("JSON.stringify(window.got)")));
  const tab2 = await t.openTab(alice);
  await tab2.go(`#/pages/${id}`);
  const f2 = (await t.frame(/api\/artifact/, [f1.id]))!;
  await until(async () => (await list(f2)) === "Ship it|Write it up", 8000);
  check((await f2.js("me.name + me.isOwner + me.canEdit")) === "Alicefalsetrue", "each knows who's looking");
  await f2.js(`db.collection("tasks").add({ text: "From alice", at: 3 })`);
  check(await until(async () => /From alice/.test(String(await list(f2))), 3000), "a row one adds shows to them");
  check(await until(async () => /From alice/.test(String(await list(f1))), 3000), "and to the other, without a reload");
  check((await f1.js("seen.at(-1)"))?.startsWith("added:"), "as what changed", String(await f1.js("JSON.stringify(seen)")));
  await tool({ writes: [{ path: "tasks/one", delete: true }] });
  check(await until(async () => (await list(f1)) === "Write it up|From alice" && (await list(f2)) === "Write it up|From alice", 3000), "an agent's change reaches both", String(await list(f1)));
  check(/TypeError.*segments/.test(String(await f1.js(`(() => { try { db.doc("tasks"); } catch (e) { return String(e); } })()`))) && (await f1.js(`db.doc("secret/s").get().then((s) => s.exists)`)) === true && (await f2.js(`db.doc("secret/s").get().then((s) => s.exists + "/" + typeof s.data())`)) === "false/undefined", "a wrong path throws at once, and a hidden row doesn't exist", JSON.stringify([await f1.js(`(() => { try { db.doc("tasks"); } catch (e) { return String(e); } })()`), await f1.js(`db.doc("secret/s").get().then((s) => s.exists)`), await f2.js(`db.doc("secret/s").get().then((s) => s.exists + "/" + typeof s.data())`)]));
  check((await f2.js(`db.doc("secret/s").set({ x: 2 }).then(() => "wrote", (e) => e.code)`)) === "invalid_argument", "a refused write says so by its code");
  check((await f2.js(`relic.use("db").then((x) => x.doc("secret/s").set({ x: 2 })).then(() => "wrote", (e) => e.code)`)) === "not_granted", "and by the standard's own to relic.use");
  check((await f2.js(`Promise.all([relic.use("self"), relic.use("artifact"), relic.use("sample")]).then((x) => x.map((y) => !!y).join())`)) === "true,true,false", "relic.use has the same abilities, and calls the page itself self");
  check((await f1.js(`user.profiles(["${a.me.id}"]).then((p) => p["${a.me.id}"].name)`)) === "Alice" && (await f1.js(`user.can("people.add")`)) === false, "a person's id shows as their name");
  const off = await f1.js(`(async () => { let n = 0; const stop = db.doc("tasks/two").onSnapshot(() => n++); await new Promise((r) => setTimeout(r, 400)); stop(); await db.doc("tasks/two").update({ n: 1 }); await new Promise((r) => setTimeout(r, 500)); return n; })()`);
  check(off === 1, "one that stopped listening hears no more", String(off));

  /* ---------- files, and a file saved ---------- */
  const up = await f1.js(`claude.use("assets").then((x) => x.upload(new Blob([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0))], { type: "image/png" }))).then((r) => { document.getElementById("pic").src = "/_blob/" + r.id; return r.id; }, (e) => "no: " + e.code)`);
  check(/^[0-9a-f]{32}$/.test(String(up)) && (await until(() => f1.js(`document.getElementById("pic").naturalWidth === 1`), 4000)), "a picture its page is given shows by the id it keeps", String(up));
  check((await f1.js(`claude.use("assets").then((x) => x.list()).then((r) => r.assets.length + "/" + r.usage.files)`)) === "1/1" && (await f1.js(`claude.use("assets").then((x) => x.upload(new Blob(["x"], { type: "application/x-sh" }))).catch((e) => e.code)`)) === "unsupported_type" && (await f1.js(`claude.use("assets").then((x) => x.delete("${up}")).then((r) => r.deleted)`)) === true, "they're listed, and taken out; a kind that can't be kept is refused");
  await tab.js(`(() => { window.saved = []; const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.saved.push(this.download); else c.call(this); }; })()`);
  void f1.js(`claude.use("downloads").then((d) => d.save({ filename: "votes.csv", data: "a,b" })).then((r) => { window.dl = r.status; }, (e) => { window.dl = e.code; })`);
  check(await until(async () => (await tab.js("window.saved.join()")) === "votes.csv" || (await tab.js(`(() => { const b = [...document.querySelectorAll(".toast button")].find((x) => x.textContent.trim() === "Save"); if (b) b.click(); return false; })()`)), 5000), "a file its page makes is saved, by your click", String(await tab.js("document.querySelector('.toast')?.textContent")));
  check(await until(async () => (await f1.js("window.dl")) === "saved", 3000), "and it hears that it was");
  check((await f1.js(`claude.use("downloads").then((d) => d.save({ filename: "x.sh", data: "a" })).catch((e) => e.code)`)) === "rejected_extension", "never a program");

  /* ---------- it saves itself ---------- */
  const v = async () => (await req("GET", `/api/pages/${id}`, { cookie })).version as number;
  const v1 = await v();
  const kept = await f1.js(`(async () => { window.mark = "still"; const a = await claude.use("artifact"); const r = await a.publish({ "data/state.json": JSON.stringify({ n: 1 }) }); const s = await a.publish({ "data/state.json": JSON.stringify({ n: 2 }) }); return r.version + "/" + s.version; })()`);
  check(kept === `${v1 + 1}/${v1 + 2}` && (await v()) === v1 + 2, "its page saves files of its own, as versions", String(kept));
  await sleep(600);
  check((await f1.js("window.mark")) === "still", "and stays as it is");
  const f2b = await t.frame(/api\/artifact/, [f1.id, f2.id]);
  check(f2b && (await until(async () => (await list(f2b)) === "Write it up|From alice", 6000)), "while the other's reloads to it, with the rows as they were");
  check((await f1.js(`claude.use("artifact").then((a) => a.publish({ "data/state.json": { content: "{}", ifMatch: null } })).catch((e) => e.code + ":" + e.paths[0].path)`)) === "conflict:data/state.json", "a file changed since is a conflict that names it");
  check((await use("artifact.publish", { html: "<p>hi", base: await v() })).error?.code === "invalid_content" && (await use("artifact.publish", { html: "<!doctype html><p>hi", base: await v() }, bob)).error?.code === "not_writer" && (await use("artifact.publish", { html: "<!doctype html><p>hi", base: 1 })).error?.code === "conflict", "what isn't a page, someone who only looks, and an old base are refused");
  const links = await f1.js(`claude.use("artifact").then((a) => a.metadata(["${t.URL}/#/pages/${id}", "nothing"])).then((m) => Object.values(m).map((x) => x.title + ":" + x.type).join("|"))`);
  check(links === "Board:page|:null", "another thing's link gets its title", String(links));
  void f1.js(`claude.use("artifact").then((a) => a.publish(${JSON.stringify(PAGE.replace('id="title">Board', 'id="title">Board two'))}))`);
  const f1b = await t.frame(/api\/artifact/, [f1.id, f2.id, f2b!.id]);
  check(f1b && (await until(async () => (await f1b.js(`document.getElementById("title").textContent`)) === "Board two", 6000)), "a whole new page reloads the one that saved it");
  await tab.shot("app-data");

  /* ---------- its rows in its versions ---------- */
  type V = { v: number; summary: string; rows_only?: boolean; restored?: number; by: object; changes: { w: string; text: string }[] };
  const detail = async () => (await req("GET", `/api/pages/${id}`, { cookie })) as unknown as { version: number; files_v: number; moved: string; rows?: { n: number }; history: V[] };
  const rowsOfAll = async () => (await tool({ path: "tasks", order: ["at"] })).rows.map((r: { data: { text: string } }) => r.data.text).join("|");
  const settled = (was: number) => until(async () => (await detail()).version > was, QUIET * 4);
  // Before the page saved itself, or after: on a busy machine either comes first.
  const ofRows = (d: { history: V[] }) => d.history.find((h) => h.rows_only);
  await until(async () => !!ofRows(await detail()), QUIET * 4);
  const d0 = await detail();
  check(/changed$/.test(ofRows(d0)?.summary || "") && d0.history.every((h) => !JSON.stringify(h).includes("data/users")), "its rows, quiet for a while, are kept in a version", JSON.stringify(d0.history.slice(0, 3)));
  const before = await rowsOfAll();
  await f1b!.js("window.mark = 'still'");
  await tool({ writes: [{ path: "tasks/two", delete: true }, { path: "tasks/new", data: { text: "Later", at: 9 } }] });
  await use("db.set", { path: `${mine}/note`, data: { text: "private, changed" } }, alice);
  check(await settled(d0.version), "a change to them makes another");
  const d1 = await detail();
  check(d1.version === d0.version + 1 && d1.history[0].summary === "2 rows changed" && d1.files_v === d0.files_v && d1.moved === d0.moved, "one version for the lot, that says how many, and nobody's own row is counted or moves it up the feed", JSON.stringify([d1.history[0], d1.files_v, d0.files_v, d1.moved, d0.moved]));
  await sleep(500);
  check((await f1b!.js("window.mark")) === "still", "the open page doesn't reload for a version of its rows");
  const back = await req("POST", `/api/pages/${id}/restore`, { cookie, body: { v: d0.version } });
  check(back.status === 200 && back.changed === true && (await rowsOfAll()) === before, "restoring the one before puts its rows back", `${back.text} ${before} / ${await rowsOfAll()}`);
  check(await until(async () => (await list(f1b!)) === before, 3000) && (await f1b!.js("window.mark")) === "still", "on the open page too, without a reload", String(await list(f1b!)));
  check((await use("db.get", { path: `${mine}/note` }, alice)).value.data.text === "private, changed", "what's a person's own stays as they have it");
  check((await detail()).history[0].restored === d0.version, "as a version that says so");
  await req("POST", `/api/pages/${id}/restore`, { cookie, body: { v: d1.version } });
  check((await rowsOfAll()) === "From alice|Later", "and a restore is undone the same way", await rowsOfAll());
  await tool({ writes: [{ path: "tasks/late", data: { text: "Not kept yet", at: 10 } }] });
  await req("POST", `/api/pages/${id}/restore`, { cookie, body: { v: d0.version } });
  const d2 = await detail();
  check(d2.history[1].rows_only && d2.history[0].restored === d0.version && (await rowsOfAll()) === before, "rows not kept yet are kept before a restore takes them", JSON.stringify(d2.history.slice(0, 2)));
  await req("POST", `/api/pages/${id}/restore`, { cookie, body: { v: v1 } });
  check((await rowsOfAll()) === before && (await detail()).files_v === (await detail()).version, "restoring a version with other files leaves the rows as they are");
  await req("POST", `/api/pages/${id}/restore`, { cookie, body: { v: d0.version } });

  /* ---------- an old version, a canvas's screen, and a look ---------- */
  await tab2.go("#/");
  await tab.go(`#/pages/${id}/at/${v1}`);
  const old = await t.frame(/api\/artifact/, [f1.id, f2.id, f2b!.id, f1b!.id]);
  check(old && (await until(async () => (await old.js(`document.getElementById("title").textContent`)) === "No data here", 12000)), "an older version shown gets nothing");
  const screen = `<!doctype html><title>One</title><p>One</p><script>claude.use("db").then(async (db) => { const had = await db.doc("count/opened").get(); await db.doc("count/opened").set({ n: had.exists ? had.data().n + 1 : 1 }); db.doc("count/go").onSnapshot((s) => { if (s.exists) db.doc("count/heard").set({ n: s.data().n }); }); });</script>`;
  const canvas = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Flow", files: { "canvas.json": b64(JSON.stringify({ boards: { "one.html": { x: 0, y: 0, w: 600, h: 400 } } })), "one.html": b64(screen) } } });
  const row = async (path: string) => (await req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: canvas.id, path } })).row?.n;
  const seen = await req("POST", "/api/procs/box-1/artifacts/check", { body: { artifact: canvas.id } });
  check(seen.status === 200 && /Nothing went wrong/.test(seen.text) && (await row("count/opened")) === undefined, "a look at it runs its page on a copy of its rows: nothing it writes stays", seen.text?.slice(0, 500));
  await tab.go(`#/pages/${canvas.id}`);
  check(await until(async () => (await row("count/opened")) === 1, 8000), "a canvas's screen reads and writes the canvas's rows");
  await req("POST", "/api/procs/box-1/artifacts/data", { body: { artifact: canvas.id, writes: [{ path: "count/go", data: { n: 7 } }] } });
  check(await until(async () => (await row("count/heard")) === 7, 5000), "and hears of a change to them");

  /* ---------- an account deleted ---------- */
  const gone = await req("POST", "/api/people/alice/delete", { cookie, body: {} });
  const left = (await tool({})).collections.map((c: { path: string }) => c.path);
  const dbs = fs.readdirSync(t.HOME, { recursive: true, encoding: "utf8" }).filter((f) => /\.db$/.test(f));
  const count = (file: string) => {
    const db = new DatabaseSync(path.join(t.HOME, file), { readOnly: true });
    try {
      return Number((db.prepare("select count(*) n from app_rows where path like 'data/users/%'").get() as { n: number }).n);
    } catch {
      return null; // not the file with the apps' rows
    } finally {
      db.close();
    }
  };
  const alone = dbs.map(count).filter((n) => n != null);
  check(gone.status === 200 && left.includes("votes") && left.includes("tasks") && alone.join() === "0", "someone's account deleted, what they put where others read it stays, and what was theirs alone goes", JSON.stringify([gone.text, dbs, alone]));
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
