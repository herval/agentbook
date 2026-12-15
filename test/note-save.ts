#!/usr/bin/env node
// Saving a doc that changed since (server/api/note-save.ts): people and agents writing one at once, from versions the doc
// has moved on from. Nobody's words are written over: both changes are in it, and words both changed stay as one has them
// with the other's as a suggestion, or in a version kept aside. And its versions: read, and put back, by who can edit it.
// Run: node test/note-save.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-note-save-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5260, 10);
const URL = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const server = spawnAgentbook({ env, stdio: "ignore" });
try {
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${URL}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const person = async (username: string) => {
    const { cookie } = await req("POST", "/api/auth/test-person", { body: { username, display_name: username } });
    return { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body: object = {}) => req("POST", p, { cookie, body }) };
  };
  const olga = await person("olga");
  const ben = await person("ben");
  const [cara, vic] = [await person("cara"), await person("vic")];
  for (const [who, name] of [[ben, "ben"], [cara, "cara"], [vic, "vic"]] as const) {
    await olga.post(`/api/people/${name}/contact`, { act: "ask" });
    await who.post("/api/people/olga/contact", { act: "yes" });
  }
  const project = path.join(HOME, "dev", "app");
  fs.mkdirSync(project, { recursive: true });
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const agent = { read: (id: string) => req("GET", `/api/procs/box-1/notes/${id}`), write: (body: object) => req("POST", "/api/procs/box-1/notes", { body }) };

  const doc = (id: string, who = olga) => who.get(`/api/notes/${id}`);
  const save = (who: typeof olga, n: Json, text: string, more: object = {}) => who.post(`/api/notes/${n.id}/write`, { text, base: n.base, ...more });
  const open = (n: Json) => n.suggestions.filter((s: Json) => s.state === "open");
  const fresh = async (text: string, title = "Plan") => {
    const { id } = await olga.post("/api/notes", { title, text });
    for (const [user, role] of [["ben", "edit"], ["cara", "comment"], ["vic", "view"]]) await olga.post(`/api/notes/${id}/people`, { user, role });
    return doc(id);
  };
  const T = "# Plan\n\nWe open on Tuesday.\n\nTwo hundred people are on the list.\n\nThen we wait.\n";

  /* ---------- two people ---------- */

  let n = await fresh(T);
  check(/^[\w-]+@1\.\w+$/.test(n.base), "a doc says which version it is", n.base);
  await save(ben, n, T.replace("Tuesday", "Friday"));
  let r = await save(olga, n, T.replace("Then we wait.", "Then we write to them."));
  let now = await doc(n.id);
  check(r.status === 200 && now.text === T.replace("Tuesday", "Friday").replace("Then we wait.", "Then we write to them.") && r.now.text === now.text && !r.kept && r.id === now.base, "two people who each changed a paragraph: both are in it, and the one who saved last is told", [r, now.text]);
  check(now.last.merged && now.last.by.user === "olga" && !open(now).length && !now.met, "as a version of theirs, with nothing to settle", now.last);

  n = await fresh(T);
  await save(ben, n, T.replace("Two hundred people", "Three hundred people"));
  r = await save(olga, n, T.replace("on the list", "on our list"));
  now = await doc(n.id);
  check(now.text.includes("Three hundred people are on our list."), "different words of one paragraph: both are in it", now.text);

  n = await fresh(T);
  await save(ben, n, T.replace("Tuesday", "Friday"));
  r = await save(olga, n, T.replace("Tuesday", "Monday"));
  now = await doc(n.id);
  const s1 = open(now);
  check(now.text.includes("on Friday") && r.kept?.beside === 1 && s1.length === 1 && s1[0].find === "Friday" && s1[0].replace === "Monday" && s1[0].by.user === "olga" && s1[0].met, "the same word: the one that was there stays, and the other is a suggestion on it by who wrote it", [r, now.text, s1]);
  check(now.met?.length === 1 && now.comments.some((c: Json) => c.id === s1[0].comment && c.quote === "Friday"), "and its paragraph says two changes met there", now.met);
  // Their page goes on from what it sent until it has what's there.
  r = await olga.post(`/api/notes/${n.id}/write`, { base: "", was: { text: T.replace("Tuesday", "Monday") }, text: T.replace("Tuesday", "Sunday") });
  now = await doc(n.id);
  check(open(now).length === 1 && open(now)[0].replace === "Sunday" && now.text.includes("on Friday"), "typing on changes that suggestion, rather than adding another", [now.text, open(now)]);
  await ben.post(`/api/notes/${n.id}/suggestions/${open(now)[0].id}`, { keep: true });
  now = await doc(n.id);
  check(now.text.includes("on Sunday") && !now.met, "accepted, it's the doc's, and the paragraph isn't marked any more", [now.text, now.met]);

  n = await fresh(T);
  await ben.post(`/api/notes/${n.id}/write`, { base: n.base, title: "Launch plan" });
  await save(olga, n, T.replace("wait", "rest"), { title: "Plan", emoji: "🚀" });
  now = await doc(n.id);
  check(now.title === "Launch plan" && now.emoji === "🚀" && now.text.includes("we rest"), "a title one changed and an icon the other did: both", [now.title, now.emoji]);

  n = await fresh(T);
  await save(ben, n, T.replace("We open on Tuesday.\n\n", ""));
  await save(olga, n, T.replace("on Tuesday", "on Tuesday, at nine"));
  now = await doc(n.id);
  check(now.text.includes("We open on Tuesday, at nine."), "a paragraph one took out and the other changed stays, changed", now.text);

  /* ---------- what a save started from ---------- */

  n = await fresh(T);
  await save(ben, n, T.replace("Tuesday", "Friday"));
  r = await olga.post(`/api/notes/${n.id}/write`, { text: T.replace("wait", "rest"), base: "gone@1.x" });
  const asked = await doc(n.id);
  const again = await olga.post(`/api/notes/${n.id}/write`, { text: T.replace("wait", "rest"), base: "gone@1.x", was: { text: T } });
  now = await doc(n.id);
  check(r.status === 409 && r.need === "was" && asked.text.includes("we wait") && again.status === 200 && now.text.includes("Friday") && now.text.includes("we rest"), "a version that isn't kept any more: it asks what that said, and then puts the two together", [r, now.text]);
  r = await ben.post(`/api/notes/${n.id}/write`, { text: T, base: 1 });
  check(r.status === 409 && r.version === now.version && !r.need, "a page from before versions had ids is told to read it again, as it was", r);
  r = await olga.post(`/api/notes/${n.id}/write`, { text: "All of it, again.\n" });
  check((await doc(n.id)).text === "All of it, again.\n", "without saying, it goes in as it is");

  n = await fresh(T);
  const ids: string[] = [n.base];
  for (const [who, a, b] of [[olga, "Tuesday", "Tuesday the 5th"], [ben, "wait", "rest"], [olga, "Tuesday the 5th", "Tuesday the 6th"], [ben, "rest", "rest a day"]] as const) {
    const at = await doc(n.id, who);
    ids.push((await save(who, at, at.text.replace(a, b))).id);
  }
  now = await doc(n.id);
  check(now.versions.length === 3 && now.version === 5 && now.text.includes("the 6th") && now.text.includes("rest a day"), "two people taking turns for a few minutes are a version each, not one for every save", now.versions.map((v: Json) => [v.v, v.by]));
  check(new Set(ids).size === ids.length && now.base === ids.at(-1), "and each save has an id of its own", ids);

  /* ---------- an agent ---------- */

  const mk = await agent.write({ title: "Report", text: T });
  for (const [user, role] of [["ben", "edit"]]) await olga.post(`/api/notes/${mk.id}/people`, { user, role });
  n = await doc(mk.id);
  await save(olga, n, T.replace("Then we wait.", "Then we write to them."));
  r = await agent.write({ note: mk.id, text: T.replace("Two hundred", "Three hundred") });
  now = await doc(mk.id);
  check(now.text.includes("Three hundred") && now.text.includes("Then we write to them."), "an agent that writes the whole doc again, without having seen what its person changed, doesn't undo it", now.text);
  check(r.merged && /olga|you/i.test(r.merged.with.join()) && r.merged.beside === 0, "and is told it's the two put together, and whose change it was", r);

  await agent.read(mk.id);
  n = await doc(mk.id);
  await save(olga, n, n.text.replace("Tuesday", "Friday"));
  r = await agent.write({ note: mk.id, text: n.text.replace("Tuesday", "Wednesday") });
  now = await doc(mk.id);
  let mine = open(now);
  check(now.text.includes("on Friday") && r.merged?.beside === 1 && mine.length === 1 && mine[0].replace === "Wednesday" && mine[0].by.agent && now.met?.length === 1, "the same word as its person: the person's stays, and the agent's is a suggestion", [now.text, mine, r]);
  check((await agent.read(mk.id)).text.includes("Friday"), "which it sees when it reads it");

  // Twice in a row from its own copy, which never had its person's words: they stay both times.
  const m4 = await agent.write({ title: "Report four", text: T });
  n = await doc(m4.id);
  await save(olga, n, T.replace("Then we wait.", "Then we write to them."));
  const own = T.replace("Two hundred", "Three hundred");
  await agent.write({ note: m4.id, text: own });
  await agent.write({ note: m4.id, text: own.replace("Tuesday", "Wednesday") });
  now = await doc(m4.id);
  check(now.text === own.replace("Tuesday", "Wednesday").replace("Then we wait.", "Then we write to them.") && !open(now).length, "nor when it writes it twice without reading it again", [now.text, open(now)]);

  // It had written, and the person's page hadn't seen that yet.
  const m2 = await agent.write({ title: "Report two", text: T });
  n = await doc(m2.id);
  await agent.write({ note: m2.id, text: T.replace("Tuesday", "Wednesday").replace("wait", "rest") });
  r = await save(olga, n, T.replace("Tuesday", "Friday"));
  now = await doc(m2.id);
  mine = open(now);
  check(now.text.includes("on Friday") && now.text.includes("we rest") && mine.length === 1 && mine[0].by.agent && mine[0].replace === "Wednesday" && !r.kept, "a person's words go over an agent's, which are the suggestion then", [now.text, mine, r]);

  // What it copies back of the suggestions ab_note_read showed it.
  const m3 = await agent.write({ title: "Report three", text: T });
  n = await doc(m3.id);
  await olga.post(`/api/notes/${m3.id}/suggestions`, { find: "Tuesday", replace: "Friday" });
  const shown = await agent.read(m3.id);
  await agent.write({ note: m3.id, text: String(shown.text).replace("we wait", "we rest") });
  now = await doc(m3.id);
  check(shown.text.includes("{~~Tuesday~>Friday~~}") && now.text === T.replace("wait", "rest") && open(now).length === 1, "an open suggestion's marks, sent back in its text, aren't taken for its words", [shown.text, now.text]);

  /* ---------- what no suggestion can say ---------- */

  const TABLE = "# Costs\n\n| What | Cost |\n| --- | --- |\n| Hosting | 10 |\n| People | 20 |\n";
  n = await fresh(TABLE, "Costs");
  await save(ben, n, TABLE.replace("| 20 |", "| 30 |").replace("| 10 |", "| 11 |"));
  r = await save(olga, n, TABLE.replace("| 20 |", "| 25 |"));
  now = await doc(n.id);
  const left = now.met?.[0]?.left;
  check(now.text.includes("| 30 |") && now.text.includes("| 11 |") && r.kept?.left === 1 && left, "the same cell of a table: one stays, and the paragraph says where the other is", [now.text, r, now.met]);
  let v = await olga.get(`/api/notes/${n.id}/versions/${encodeURIComponent(left)}`);
  check(v.aside && v.by.user === "olga" && v.text.includes("| 25 |") && now.versions.some((x: Json) => x.id === left && x.aside), "which is a version of its own, as they wrote it", v);
  await olga.post(`/api/notes/${n.id}/met`, { md: now.met[0].md });
  check(!(await doc(n.id)).met, "looked at, it's marked no more");

  /* ---------- its versions ---------- */

  const list = await olga.get(`/api/notes/${n.id}/versions`);
  check(list.versions.length === 4 && list.now === now.base && list.versions.every((x: Json) => x.text === undefined), "they're listed, the latest first, without their text", list);
  const first = list.versions.at(-1);
  await save(olga, await doc(n.id), now.text.replace("Hosting", "Servers"));
  r = await olga.post(`/api/notes/${n.id}/restore`, { version: first.id });
  now = await doc(n.id);
  const back = now.versions[0];
  check(r.status === 200 && now.text === TABLE && back.back === 1 && back.id === now.base && (await olga.get(`/api/notes/${n.id}/versions`)).versions.length === 6, "one put back is a new version, and the ones between stay", [r, now.versions]);
  const rights = [];
  for (const who of [cara, vic, await person("stranger")]) for (const [m, p, b] of [["get", "versions"], ["get", `versions/${encodeURIComponent(first.id)}`], ["post", "restore", { version: first.id }], ["post", "write", { text: "x", base: now.base }], ["post", "write", { text: "x", base: "", was: { text: "y" } }], ["post", "met", { md: "x" }]] as const) rights.push((await (m === "get" ? who.get(`/api/notes/${n.id}/${p}`) : who.post(`/api/notes/${n.id}/${p}`, b as object))).status);
  const seen = await doc(n.id, cara);
  check(rights.length === 18 && rights.every((s) => s === 403 || s === 404) && (await doc(n.id)).text === TABLE && !seen.met, "only who can edit it reads them, puts one back or saves: nobody else's save is even put together", rights);

  /* ---------- a suggestion stays where it was ---------- */

  const TWICE = "Ana calls.\n\nBen calls.\n\nCara calls.\n";
  n = await fresh(TWICE);
  await save(ben, n, TWICE.replace("Ben calls", "Ben rings"));
  await save(olga, n, TWICE.replace("Ben calls", "Ben writes"));
  now = await doc(n.id);
  await save(ben, now, `Ben rings first.\n\n${now.text}`);
  now = await doc(n.id);
  const sid = open(now)[0];
  await ben.post(`/api/notes/${n.id}/suggestions/${sid.id}`, { keep: true });
  now = await doc(n.id);
  check(sid.nth === 1 && now.text === "Ben rings first.\n\nAna calls.\n\nBen writes.\n\nCara calls.\n", "the same words written before it don't move it", [sid, now.text]);
} finally {
  server.kill("SIGTERM");
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
