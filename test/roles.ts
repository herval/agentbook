#!/usr/bin/env node
// What someone may do with an artifact someone else put them on (plugin/shared/roles.ts, server/core/may.ts): view it,
// comment on it, or edit it. A doc, a page, a dashboard and an app of olga's, with someone on each as each, a contact of
// hers who isn't on them, and a stranger; and an agent of each person's, on a machine of their own, which they put on it too. Every way there is of
// changing one is tried as each of them: who may do it does, and who may not is refused and changes nothing.
// Then: a role missing is edit, and an unknown one view; docs inside docs; her private threads, which open only to who can
// edit; and a comment by someone who can only comment, which changes no text whoever's agent answers it.
// Run: node test/roles.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { atLeast, roleKept, roleOf, stronger } from "../plugin/shared/roles.ts";
import type { May, Role } from "../plugin/shared/roles.ts";
import { pageRole } from "../plugin/shared/pages.ts";
import { stateOf } from "./harness-state.ts";
import { spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string, more = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  const t = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t > ms) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
};

/* ---------- the roles, on their own ---------- */

check(roleOf({}) === "edit" && (["edit", "comment", "view"] as Role[]).every((role) => roleOf({ role }) === role), "no role is edit, as everyone on something had before there were roles");
check(roleOf({ role: "editor" }) === "edit" && pageRole({ contributors: [{ user: "ben", role: "editor", at: "", by: null } as never] }, "ben") === "edit", "nor is it less for someone whose entry says editor, from before that");
check(["boss", "", "Edit", "manage", 7, {}].every((role) => roleOf({ role } as { role: Role }) === "view"), "one this agentbook doesn't know is view, never more");
check(pageRole({ contributors: [{ user: "ann", at: "" }, { user: "bo", at: "", role: "owner" as Role }] }, "ann") === "edit" && pageRole({ contributors: [{ user: "bo", at: "", role: "owner" as Role }] }, "bo") === "view" && pageRole({ contributors: [] }, "ann") === null, "a page reads its people's so too");
check(stronger("view", "comment") === "comment" && stronger("edit", "view") === "edit" && atLeast("manage", "edit") && !atLeast("view", "comment") && !atLeast(null, "view") && JSON.stringify([roleKept("edit"), roleKept("view")]) === '[{},{"role":"view"}]', "the stronger of two, what each takes in, and edit isn't written down");

/* ---------- the server, as several people and their agents ---------- */

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-roles-"));
const PORT = testPort(7790, 10);
const SETUP = "roles-setup-token";
const BASE = `http://127.0.0.1:${PORT}`;
const env = { PATH: process.env.PATH, HOME, AGENTBOOK_SERVER_HOME: path.join(HOME, "server"), AGENTBOOK_SERVER_PORT: String(PORT), AGENTBOOK_SERVER_HOST: "127.0.0.1", AGENTBOOK_TEST_PEOPLE: SETUP };
const server = spawnTied(path.join(REPO, "bin", "agentbook-server"), [], { env, stdio: ["ignore", "ignore", "pipe"] });
let serverErr = "";
server.stderr.on("data", (d) => (serverErr += d));
const jar: Record<string, string> = {};
type Got = { status: number; json: Json; text: string };
async function call(who: string, method: string, p: string, body?: unknown): Promise<Got> {
  const raw = body instanceof Uint8Array;
  const r = await fetch(BASE + p, { method, headers: { ...(jar[who] ? { cookie: jar[who] } : {}), ...(body === undefined ? {} : { "content-type": raw ? "application/octet-stream" : "application/json" }) }, body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) });
  const sc = r.headers.get("set-cookie");
  if (sc) jar[who] = sc.split(";")[0];
  const text = await r.text();
  let json: Json = {};
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, json, text };
}
const post = (who: string, p: string, body: unknown = {}) => call(who, "POST", p, body);
const get = (who: string, p: string) => call(who, "GET", p);
// A machine of `who`'s, logged in with a code they approve: what it sends and asks, with its token. Until it listens, it
// counts as off, and what's sent to it waits there.
let over = false;
async function machine(who: string) {
  const start = (await post("", "/api/devices/start", { name: `${who}mac` })).json;
  await post(who, "/api/devices/approve", { code: start.code });
  const token = (await get("", `/api/devices/poll?poll=${encodeURIComponent(start.poll)}`)).json.token;
  const auth = { authorization: `Bearer ${token}` };
  let seq = 0;
  const json = (r: Response) => r.json().catch(() => ({})) as Promise<Json>;
  const ops = (list: [string, object][]) => fetch(`${BASE}/api/cli/ops`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ ops: list.map(([kind, args]) => ({ kind, seq: ++seq, at: new Date().toISOString(), args })) }) }).then(json);
  await ops([
    ["agent.hello", { agent: "claude", agent_name: "Claude", kind: "claude-code" }],
    ["post.hello", { proc: `${who}-proc`, session_id: `${who}-thread`, agent: "claude", agent_name: "Claude", kind: "claude-code", label: `${who}s`, prompt: `SECRET-${who} thread` }],
  ]);
  // What's sent to it, taken as it comes and answered, as a machine that's on does: from when it's first asked for.
  const sent: Json[] = [];
  let on: Promise<void> | null = null;
  const take = async () => {
    while (!over) {
      const { commands = [] } = await fetch(`${BASE}/api/cli/commands?wait=5`, { headers: auth }).then(json).catch(() => ({}) as Json);
      for (const c of commands as Json[]) {
        sent.push(c);
        await fetch(`${BASE}/api/cli/results`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ cid: c.cid, result: { ok: true, ...(c.args?.lid ? { lid: c.args.lid } : {}) } }) }).catch(() => null);
      }
    }
  };
  return {
    ops,
    sent,
    listen: () => void (on ||= take()),
    ask: (what: string, body: object, from: object = { post: `${who}-thread` }) => fetch(`${BASE}/api/cli/ask/${what}`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ agent: "claude", ...from, ...body }) }).then(json),
    put: async (text: string) => {
      const buf = Buffer.from(text);
      const sha = crypto.createHash("sha256").update(buf).digest("hex");
      await fetch(`${BASE}/api/cli/blobs/${sha}`, { method: "PUT", headers: auth, body: buf });
      return { sha, size: buf.length };
    },
  };
}

// Who's who. `may`: what each of them may do with what olga puts them on; `kim`, a contact of hers, is on none of it and
// `sam` doesn't know her.
const ON: [string, May | null][] = [["sam", null], ["kim", null], ["vic", "view"], ["cam", "comment"], ["ed", "edit"], ["olga", "manage"]];
const DRAWN = "<!doctype html><title>Board</title><p>Hi";
const SAYS = JSON.stringify({ capabilities: { db: { rules: [{ path: "votes", read: "view", write: "owner" }, { path: "votes/{self}", write: "interact" }] }, user: {} } });
const b64 = (s: string) => Buffer.from(s).toString("base64");

try {
  const up = await until(async () => (await fetch(`${BASE}/api/health`).catch(() => null))?.ok);
  check(!!up, "agentbook-server starts", serverErr.slice(-400));
  for (const [who] of [...ON].reverse()) await post(who, "/api/auth/test-person", { test: SETUP, username: who, display_name: who[0].toUpperCase() + who.slice(1) });
  for (const who of ["ed", "cam", "vic", "kim"]) {
    await post(who, "/api/people/olga/contact", { act: "ask" });
    await post("olga", `/api/people/${who}/contact`, { act: "yes" });
  }
  const agents: Record<string, Awaited<ReturnType<typeof machine>>> = {};
  for (const [who] of ON) agents[who] = await machine(who);

  // One of each, with an agent's thread on them: the page is written by it, the others made by hand and put on it.
  const page = (await agents.olga.ask("pages/write", { write: { title: "Launch", widgets: [{ id: "list", type: "list", title: "Steps", data: { items: [{ text: "Book the room", ask: "ok" }] } }, { id: "live", type: "html", title: "Sum", data: { html: "<p>1" } }] } })).id as string;
  const dash = (await agents.olga.ask("dashboards/write", { write: { title: "Health", panels: [{ id: "n", type: "note", title: "What it is", data: { text: "Latency." } }] } })).id as string;
  const index = await agents.olga.put(DRAWN);
  const rules = await agents.olga.put(SAYS);
  const app = (await agents.olga.ask("artifacts/write", { write: { title: "Board", files: { "index.html": { ...index, type: "text/html" }, "agentbook.json": { ...rules, type: "application/json" } } } })).id as string;
  const doc = (await post("olga", "/api/notes", { title: "Plans", text: "The launch is on Monday.\n\nBring the cake." })).json.id as string;
  check(!!page && !!dash && !!app && !!doc, "olga has a page, a dashboard, an app and a doc", JSON.stringify({ page, dash, app, doc }));

  const put = (kind: "pages" | "notes", id: string, user: string, body: object = {}) => post("olga", `/api/${kind}/${id}/${kind === "pages" ? "contributors" : "people"}`, { user, ...body });
  for (const [kind, id] of [["pages", page], ["pages", dash], ["pages", app], ["notes", doc]] as ["pages" | "notes", string][]) {
    const got = [await put(kind, id, "vic", { role: "view" }), await put(kind, id, "cam", { role: "comment" }), await put(kind, id, "ed")];
    check(got.every((r) => r.status === 200) && got.map((r) => r.json.role).join() === "view,comment,edit", `${kind} ${id}: vic views it, cam comments on it, and ed, put on it with no role said, edits it`, got.map((r) => r.text).join(" "));
    check((await put(kind, id, "cam", { role: "boss" })).status === 400, "a role there isn't is refused");
    // Each puts their own agent on too (test/agents-on.ts), to do as much as they may.
    for (const who of ["vic", "cam", "ed", "olga"]) {
      const agent = (await stateOf(async (p) => (await get(who, p)).json)).agents.find((a: Json) => a.mine)?.id;
      const r = await post(who, `/api/${kind}/${id}/agents`, { agent });
      if (r.status !== 200) check(false, `${who} puts their agent on ${id}`, r.text);
    }
  }

  const pageOf = async (id: string) => (await get("olga", `/api/pages/${id}`)).json;
  const docOf = async () => (await get("olga", `/api/notes/${doc}`)).json;
  check((await pageOf(page)).contributors.map((c: Json) => `${c.user}:${c.role || "none"}`).join() === "vic:view,cam:comment,ed:none", "edit is kept as no role: an agentbook from before reads it as it always did", JSON.stringify((await pageOf(page)).contributors));

  // What each sees of it: everyone on it sees it private, with what they may do; nobody else does.
  const sees = async (what: "pages" | "notes", id: string) => {
    for (const [who, may] of ON) {
      const r = await get(who, `/api/${what}/${id}`);
      const edits = atLeast(may, "edit");
      const says = atLeast(may, "comment");
      check(may ? r.status === 200 && !!r.json.can_edit === edits && !!r.json.can_comment === says && (who === "olga" || r.json.role === may) : r.status === 404, `${who} ${may ? `sees ${id}, told they may ${may} it` : `doesn't see ${id}`}`, `${r.status} ${r.json.can_edit} ${r.json.can_comment} ${r.json.role}`);
    }
  };
  console.log("\n-- who sees each");
  for (const id of [page, dash, app]) await sees("pages", id);
  await sees("notes", doc);

  // Each way of changing one, tried as each person, the ones who may do least first. `need`: what it takes. `did`: what it
  // changed, asked of olga's; a refused one leaves that as it was.
  type Try = { name: string; need: May; go: (who: string) => Promise<Got | Json>; did?: () => Promise<unknown>; ok?: (r: Json) => boolean };
  const went = (r: Json) => ("status" in r && "text" in r ? r.status === 200 : !r.error);
  async function tryAll(what: string, tries: Try[], on: [string, May | null][] = ON) {
    console.log(`\n-- ${what}`);
    for (const t of tries) {
      const wrong: string[] = [];
      for (const [who, may] of on) {
        const before = t.did ? JSON.stringify(await t.did()) : "";
        const r = await t.go(who);
        const ok = (t.ok || went)(r);
        const wants = atLeast(may, t.need);
        const changed = t.did ? JSON.stringify(await t.did()) !== before : ok;
        if (ok !== wants) wrong.push(`${who} (${may || "not on it"}) ${ok ? "did it" : `was refused: ${JSON.stringify(r).slice(0, 220)}`}`);
        else if (!wants && changed) wrong.push(`${who} was refused, and it changed`);
      }
      check(!wrong.length, `${t.name}: ${t.need === "manage" ? "its owner alone" : `who may ${t.need}`}`, wrong.join("\n      "));
    }
  }
  let n = 0;
  const versions = (id: string) => async () => [(await pageOf(id)).version, (await pageOf(id)).title];
  const everyPage = (id: string): Try[] => [
    { name: "its title, by hand", need: "edit", go: (who) => post(who, `/api/pages/${id}/write`, { title: `By ${who} ${++n}` }), did: versions(id) },
    { name: "its icon", need: "edit", go: (who) => post(who, `/api/pages/${id}/avatar`, { emoji: ["🍎", "🍐", "🍊", "🍋", "🍌", "🍉"][n++ % 6] }) },
    { name: "an older version, restored", need: "edit", go: (who) => post(who, `/api/pages/${id}/restore`, { v: 1 }), did: async () => (await pageOf(id)).version },
    { name: "a thread of theirs put on it", need: "edit", go: (who) => post(who, `/api/pages/${id}/threads`, { post: `${who}-thread` }), ok: (r) => r.status === 200 },
    { name: "a thread started on it", need: "edit", go: async (who) => post(who, "/api/launch", { agent: (await stateOf(async (p) => (await get(who, p)).json)).agents.find((a: Json) => a.mine)?.id, page: id, prompt: "look at it" }) },
    { name: "a comment on it", need: "comment", go: (who) => post(who, `/api/pages/${id}/comments`, { text: `${who} says` }), did: async () => (await pageOf(id)).comments.length },
    { name: "an agent's comment (ab_note_comment)", need: "comment", go: (who) => agents[who].ask("notes/comment", { page: id, text: "an agent says" }), did: async () => (await pageOf(id)).comments.length },
    { name: "a reply", need: "comment", go: async (who) => post(who, `/api/pages/${id}/comments/${(await pageOf(id)).comments[0].id}`, { text: "and" }), did: async () => (await pageOf(id)).comments[0].msgs.length },
    { name: "who sees it", need: "manage", go: (who) => post(who, `/api/pages/${id}/visibility`, { visibility: "private" }) },
    { name: "its color", need: "manage", go: (who) => post(who, `/api/pages/${id}/color`, { color: "teal" }) },
    // Off again as it goes: kim is on none of them.
    { name: "someone put on it", need: "manage", go: async (who) => [await post(who, `/api/pages/${id}/contributors`, { user: "kim", role: "edit" }), await post("olga", `/api/pages/${id}/contributors`, { user: "kim", remove: true })][0] },
    { name: "what someone may do with it", need: "manage", go: async (who) => [await post(who, `/api/pages/${id}/contributors`, { user: "vic", role: "edit" }), await post("olga", `/api/pages/${id}/contributors`, { user: "vic", role: "view" })][0] },
  ];

  const oneRoutine = (id: string, routine: object): Try => ({
    name: "a routine on it, by an agent",
    need: "edit",
    // Taken off again: two can't keep the same widget.
    go: async (who) => {
      const r = await agents[who].ask("routines/write", { page: id, write: { name: `R ${who}`, ...routine } });
      if (!r.error) await agents[who].ask("routines/write", { page: id, write: { routine: r.routine?.id || r.id, remove: true } });
      return r;
    },
  });
  await tryAll("a page", [
    ...everyPage(page),
    oneRoutine(page, { code: "export default () => ({})", keeps: ["live"], schedule: "1h" }),
    { name: "its widgets, by an agent (ab_page_write)", need: "edit", go: (who) => agents[who].ask("pages/write", { write: { page, widgets: [{ id: "n", type: "note", title: "Note", data: { text: `${who} ${++n}` } }] } }), did: versions(page) },
    { name: "an OK on its list", need: "edit", go: (who) => post(who, `/api/pages/${page}/act`, { act: "ok", widget: "list", item: { text: "Book the room", i: 0 } }) },
    { name: "what's set in a live block, for everyone", need: "edit", go: (who) => post(who, `/api/pages/${page}/state/live`, { state: { n: ++n } }), did: async () => (await pageOf(page)).states?.live?.v, ok: (r) => r.json.kept === true },
  ]);
  // One of olga's on it: who may run it, and who may read its code.
  const rid = await (async () => {
    const r = await agents.olga.ask("routines/write", { page, write: { name: "Sums", code: "export default () => ({}) // CODE-olga", keeps: ["live"], schedule: "1h" } });
    return (r.routine?.id || r.id) as string;
  })();
  const act = async (who: string, what: string) => (await post(who, `/api/pages/${page}/routines/${rid}/${what}`, { on: false })).status;
  const acts = async (who: string) => Promise.all(["run", "fix", "on", "ok", "remove"].map((what) => act(who, what)));
  check(!!rid && [...(await acts("vic")), ...(await acts("cam"))].every((x) => x === 403) && ![403, 404].includes(await act("ed", "run")) && (await act("ed", "on")) === 403, "a routine of hers on it: who can edit it runs it, and who can't does nothing with it");
  const code = async (who: string) => JSON.stringify(await agents[who].ask("routines/read", { page, routine: rid })).includes("CODE-olga");
  check((await code("ed")) && !(await code("cam")) && !(await code("vic")) && !(await get("cam", `/api/pages/${page}/routines/${rid}`)).text.includes("CODE-olga"), "and reads its code, which the others don't");

  await tryAll("a dashboard", [
    ...everyPage(dash),
    { name: "its panels, by an agent (ab_dashboard_write)", need: "edit", go: (who) => agents[who].ask("dashboards/write", { write: { dashboard: dash, panels: [{ id: "n", type: "note", title: "What it is", data: { text: `${who} ${++n}` } }] } }), did: versions(dash) },
    { name: "its answers, looked at", need: "view", go: (who) => post(who, `/api/pages/${dash}/panels`, {}) },
  ]);
  const html = (who: string) => `${DRAWN} ${who} ${++n}`;
  const me = async (who: string) => (await post(who, `/api/pages/${app}/use`, { op: "use", args: { name: "user" } })).json.value?.me;
  await tryAll("an app", [
    ...everyPage(app),
    oneRoutine(app, { code: "export default () => ({ data: 1 })", schedule: "live 30s" }),
    { name: "its files, uploaded", need: "edit", go: (who) => post(who, `/api/pages/${app}/files`, { files: { "index.html": b64(html(who)), "agentbook.json": b64(SAYS) } }), did: versions(app) },
    { name: "its source, by hand", need: "edit", go: async (who) => post(who, `/api/pages/${app}/source`, { base: (await pageOf(app)).version, path: "notes.txt", text: html(who) }), did: versions(app) },
    { name: "its files, by an agent (ab_artifact_write)", need: "edit", go: async (who) => agents[who].ask("artifacts/write", { write: { artifact: app, base: (await pageOf(app)).version, files: { "index.html": { ...(await agents[who].put(html(who))), type: "text/html" } } } }), did: versions(app) },
    { name: "its own page, saving itself", need: "edit", go: async (who) => post(who, `/api/pages/${app}/use`, { op: "artifact.publish", args: { files: { "data/state.json": { b64: b64(html(who)) } }, base: (await pageOf(app)).version } }), did: versions(app), ok: (r) => r.status === 200 && !r.json.error },
    { name: "a row of its", need: "edit", go: (who) => post(who, `/api/pages/${app}/use`, { op: "db.set", args: { path: "tasks/one", data: { by: who } } }), did: async () => (await post("olga", `/api/pages/${app}/use`, { op: "db.get", args: { path: "tasks/one" } })).json.value, ok: (r) => r.status === 200 && !r.json.error },
    { name: "a row of its, by an agent (ab_artifact_data)", need: "edit", go: (who) => agents[who].ask("artifacts/data", { page: app, writes: [{ path: "tasks/two", data: { by: who } }] }), did: async () => (await post("olga", `/api/pages/${app}/use`, { op: "db.get", args: { path: "tasks/two" } })).json.value },
    { name: "its rows, read", need: "view", go: (who) => post(who, `/api/pages/${app}/use`, { op: "db.get", args: { path: "tasks/one" } }), ok: (r) => r.status === 200 && r.json.value?.data?.by === "olga" },
  ]);
  check((await me("ed"))?.canEdit === true && (await me("cam"))?.canEdit === false && (await me("vic"))?.canEdit === false, "the app's page is told who may edit it, and who may not");

  const firstComment = async () => (await docOf()).comments[0];
  let sid = "";
  await tryAll("a doc", [
    { name: "its words, by hand", need: "edit", go: (who) => post(who, `/api/notes/${doc}/write`, { text: `The launch is on Monday.\n\nBring the cake, says ${who} ${++n}.` }), did: async () => (await docOf()).text },
    { name: "its look and its instructions", need: "edit", go: (who) => post(who, `/api/notes/${doc}/write`, { guide: `Keep it short, ${who} ${++n}`, look: { font: "serif" } }), did: async () => (await docOf()).guide },
    { name: "its icon", need: "edit", go: (who) => post(who, `/api/notes/${doc}/avatar`, { emoji: ["🍎", "🍐", "🍊", "🍋", "🍌", "🍉"][n++ % 6] }) },
    { name: "a file put in it", need: "edit", go: (who) => call(who, "POST", `/api/notes/${doc}/files?name=a${++n}.txt`, new TextEncoder().encode("hello")), did: async () => Object.keys((await docOf()).files || {}).length },
    { name: "a doc made inside it", need: "edit", go: (who) => post(who, "/api/notes", { title: `In it ${who}`, parent: doc }) },
    { name: "a comment on its words", need: "comment", go: (who) => post(who, `/api/notes/${doc}/comments`, { text: `${who} says`, quote: "Monday" }), did: async () => (await docOf()).comments.length },
    { name: "an agent's comment (ab_note_comment)", need: "comment", go: (who) => agents[who].ask("notes/comment", { note: doc, text: "an agent says" }), did: async () => (await docOf()).comments.length },
    { name: "a reply", need: "comment", go: async (who) => post(who, `/api/notes/${doc}/comments/${(await firstComment()).id}`, { text: "and" }), did: async () => (await firstComment()).msgs.length },
    { name: "an agent's suggestion (ab_note_suggest)", need: "comment", go: (who) => agents[who].ask("notes/suggest", { note: doc, find: "Monday", replace: `Tuesday ${++n}` }), did: async () => (await docOf()).suggestions.length },
    { name: "a suggestion by hand", need: "comment", go: (who) => post(who, `/api/notes/${doc}/suggestions`, { find: "Monday", replace: `Friday ${++n}` }), did: async () => (await docOf()).suggestions.length },
    {
      name: "a suggestion accepted",
      need: "edit",
      go: async (who) => {
        sid = (await docOf()).suggestions.find((s: Json) => s.state === "open").id;
        return post(who, `/api/notes/${doc}/suggestions/${sid}`, { keep: false });
      },
      did: async () => (await docOf()).suggestions.filter((s: Json) => s.state === "open").length,
    },
    { name: "who sees it", need: "manage", go: (who) => post(who, `/api/notes/${doc}/visibility`, { visibility: "private" }) },
    { name: "someone put on it", need: "manage", go: async (who) => [await post(who, `/api/notes/${doc}/people`, { user: "kim" }), await post("olga", `/api/notes/${doc}/people`, { user: "kim", remove: true })][0] },
    { name: "what someone may do in it", need: "manage", go: async (who) => [await post(who, `/api/notes/${doc}/people`, { user: "vic", role: "edit" }), await post("olga", `/api/notes/${doc}/people`, { user: "vic", role: "view" })][0] },
    { name: "archiving it", need: "manage", go: (who) => post(who, `/api/notes/${doc}/archive`, { archived: false }) },
  ]);

  console.log("\n-- comments, resolved");
  for (const [kind, id] of [["pages", page], ["notes", doc]]) {
    const begun = async (who: string) => (await post(who, `/api/${kind}/${id}/comments`, { text: `${who} asks` })).json.comment as string;
    const [hers, theirs] = [await begun("olga"), await begun("cam")];
    const resolve = async (who: string, cid: string) => (await post(who, `/api/${kind}/${id}/comments/${cid}/resolve`, {})).status;
    check((await resolve("cam", hers)) === 403 && (await resolve("vic", theirs)) === 403 && (await resolve("cam", theirs)) === 200 && (await resolve("ed", hers)) === 200, `${kind}: who can comment resolves what they began, and who can edit any`);
  }

  console.log("\n-- a role changed, and public");
  const roleIn = async (who: string) => (await get(who, `/api/pages/${page}`)).json.role;
  await put("pages", page, "cam");
  check((await roleIn("cam")) === "comment", "put on it again with no role said, they keep the one they have");
  await put("pages", page, "cam", { role: "edit" });
  check((await roleIn("cam")) === "edit" && (await post("cam", `/api/pages/${page}/write`, { title: "Launch" })).status === 200, "let edit it, they do");
  await put("pages", page, "cam", { role: "comment" });
  check((await post("cam", `/api/pages/${page}/write`, { title: "No" })).status === 403, "and back to commenting, they don't");
  for (const [kind, id] of [["pages", page], ["notes", doc]] as ["pages" | "notes", string][]) {
    await post("olga", `/api/${kind}/${id}/visibility`, { visibility: "public" });
    const kim = await get("kim", `/api/${kind}/${id}`);
    const tries = [await post("kim", `/api/${kind}/${id}/comments`, { text: "hi" }), await post("kim", `/api/${kind}/${id}/write`, { title: "x" })];
    check(kim.status === 200 && !kim.json.can_comment && !kim.json.role && tries.every((r) => r.status === 403) && !(await agents.kim.ask("notes/comment", { [kind === "pages" ? "page" : "note"]: id, text: "hi" })).comment, `${kind}: public, a contact who isn't on it sees it and does no more, as before`);
    check((await get("cam", `/api/${kind}/${id}`)).json.can_comment === true && (await get("vic", `/api/${kind}/${id}`)).json.role === "view", "and whoever is on it keeps their role");
    await post("olga", `/api/${kind}/${id}/visibility`, { visibility: "private" });
  }

  console.log("\n-- docs inside docs");
  const child = (await post("olga", "/api/notes", { title: "Budget", parent: doc, text: "Ten thousand." })).json.id as string;
  const other = (await post("olga", "/api/notes", { title: "Guests", parent: doc, text: "Everyone." })).json.id as string;
  const mayIn = async (who: string, id: string) => {
    const r = (await get(who, `/api/notes/${id}`)).json;
    return r.can_edit ? "edit" : r.can_comment ? "comment" : r.id ? "view" : null;
  };
  check((await mayIn("vic", child)) === "view" && (await mayIn("cam", child)) === "comment" && (await mayIn("ed", child)) === "edit", "whoever is on a doc has the same role in the docs inside it");
  check((await put("notes", child, "vic", { role: "edit" })).status === 200 && (await mayIn("vic", child)) === "edit" && (await mayIn("vic", doc)) === "view" && (await mayIn("vic", other)) === "view", "let edit one of them, they edit that one, and only view the doc around it and the rest");
  check((await post("vic", `/api/notes/${child}/write`, { text: "Twelve thousand." })).status === 200 && (await post("vic", `/api/notes/${doc}/write`, { text: "x" })).status === 403, "so they write it, and not the other");
  const weaker = await put("notes", child, "cam", { role: "view" });
  check(weaker.status === 400 && /Plans/.test(weaker.text) && (await mayIn("cam", child)) === "comment", "nobody has less in one than in the doc it's in, which says so, and which", weaker.text);
  const rowOf = async (who: string) => (await get("olga", `/api/notes/${child}`)).json.people.find((p: Json) => p.user === who);
  check((await rowOf("cam"))?.from === doc && !(await rowOf("vic"))?.from && (await rowOf("vic"))?.least === "view", "its panel is told which doc each has it from", JSON.stringify(await rowOf("vic")));
  check((await get("kim", `/api/notes/${child}`)).status === 404 && (await put("notes", child, "kim", { role: "comment" })).status === 200 && (await mayIn("kim", child)) === "comment" && (await mayIn("kim", doc)) === null, "someone put on only the inner one sees only that");

  console.log("\n-- her private threads");
  // One writes the page, and one talks in a comment on the doc: each is on one of them alone.
  for (const at of ["page", "doc"]) await agents.olga.ops([["post.hello", { proc: `${at}-proc`, session_id: `olga-${at}`, agent: "claude", agent_name: "Claude", kind: "claude-code", label: `olga${at}`, prompt: `SECRET-${at} thread` }]]);
  await agents.olga.ask("pages/write", { write: { page, widgets: [{ id: "w", type: "note", title: "When", data: { text: "Monday" } }] } }, { post: "olga-page" });
  await agents.olga.ask("notes/comment", { note: doc, text: "Asked about it." }, { post: "olga-doc" });
  const seesThread = async (who: string, id: string) => (await get(who, `/api/sessions/${id}`)).status === 200;
  const finds = async (who: string, words: string) => JSON.stringify((await get(who, `/api/q/search?q=${encodeURIComponent(words)}`)).json.hits).includes(words) || (await stateOf(async (p) => (await get(who, p)).json)).sessions.some((s: Json) => JSON.stringify(s).includes(words));
  for (const [id, words, what] of [["olga-page", "SECRET-page", "the page"], ["olga-doc", "SECRET-doc", "the doc"]]) {
    const at = Object.fromEntries(await Promise.all(ON.map(async ([who]) => [who, `${await seesThread(who, id)}/${await finds(who, words)}`])));
    check(at.ed === "true/true" && at.olga === "true/true" && ["cam", "vic", "kim", "sam"].every((who) => at[who] === "false/false"), `her private thread on ${what} shows to who can edit it: not to who can view or comment, opened, on the feed or in a search`, JSON.stringify(at));
  }
  check(!(await get("cam", `/api/pages/${page}`)).text.includes("SECRET-page") && !(await get("vic", `/api/notes/${doc}`)).text.includes("SECRET-doc") && !JSON.stringify(await agents.cam.ask("pages/read", { page })).includes("SECRET-page"), "nor does what they're told of it name it");
  await put("pages", page, "vic", { role: "edit" });
  check(await seesThread("vic", "olga-page"), "let edit the page, vic sees it");
  await put("pages", page, "vic", { role: "view" });
  check(!(await seesThread("vic", "olga-page")), "and not once they only view it again");
  check(!(await seesThread("olga", "cam-thread")) && !(await seesThread("ed", "cam-thread")), "a commenter's own thread, which commented on it, doesn't show to the others");

  console.log("\n-- a comment doesn't get the text changed");
  agents.cam.listen();
  agents.olga.listen();
  const agentOf = async (who: string) => (await stateOf(async (p) => (await get(who, p)).json)).agents.find((a: Json) => a.mine)?.id as string;
  for (const [kind, id, title] of [["pages", page, "a page"], ["notes", doc, "a doc"]] as ["pages" | "notes", string, string][]) {
    const key = kind === "pages" ? "page" : "note";
    const now = async () => JSON.stringify(kind === "pages" ? await versions(page)() : [(await docOf()).version, (await docOf()).text]);
    const was = await now();
    const asked = await post("cam", `/api/${kind}/${id}/comments`, { text: "Change it to Friday", to: { agent: await agentOf("cam") } });
    const start = agents.cam.sent.filter((c) => JSON.stringify(c).includes("Change it to Friday")).at(-1);
    const told = JSON.stringify(start || {});
    check(asked.status === 200 && !!start && (kind === "pages" ? /can comment on it, not change it, and neither can you/ : /suggest the edit with ab_note_suggest/).test(told), `${title}: an agent they ask in a comment is one of theirs, and is told what it can do`, told.slice(0, 500) || asked.text);
    // What that agent does from there: with the launch the comment started, and the page it was started on.
    const lid = String(asked.json.lid || "").split("~").at(-1);
    await agents.cam.ops([["launch.add", { lid, agent: "claude", prompt: "x", ...(kind === "pages" ? { page: id } : {}) }]]);
    const writes = kind === "pages" ? [await agents.cam.ask("pages/write", { write: { page: id, title: "Friday" } }, { launch: lid }), await agents.cam.ask("routines/write", { page: id, write: { name: "Friday", code: "export default () => ({})", keeps: ["live"], schedule: "1h" } }, { launch: lid })] : [await agents.cam.ask("notes/write", { note: id, text: "Friday" }, { launch: lid })];
    check(writes.every((r) => r.error) && /ab_note_(comment|suggest)/.test(writes[0].error) && (await now()) === was, `and it can't write it: it's told to say it in a comment instead (${writes[0].error})`);
    const reach = [await post("cam", `/api/${kind}/${id}/comments`, { text: "You do it", to: { agent: await agentOf("olga") } }), await post("cam", `/api/${kind}/${id}/comments`, { text: "You then", to: { thread: kind === "pages" ? "olga-page" : "olga-doc" } })];
    check(reach.every((r) => r.status >= 400), "they can't give the work to her agent, nor to a thread of hers", reach.map((r) => r.text).join(" "));
    // In a comment her own agent is talking in, what they say stays there: her agent isn't woken with it.
    const hers = (await agents.olga.ask("notes/comment", { [key]: id, text: "Is it Monday?" }, { post: "olga-doc" })).comment;
    const reply = await post("cam", `/api/${kind}/${id}/comments/${hers}`, { text: "No, make it Friday" });
    check(reply.status === 200 && !JSON.stringify(agents.olga.sent).includes("make it Friday"), "nor does a reply of theirs go to the thread of hers that's talking there");
    const read = JSON.stringify(await agents.olga.ask(kind === "pages" ? "pages/read" : "notes/read", { [key]: id }));
    check(/@cam, who can comment, not change it/.test(read) && /an agent of @cam, who can comment, not change it/.test(read) && !/@ed, who can/.test(read), "her agent, reading it, is told who says it, and that they can't change it");
    check((await now()) === was, "nothing of it changed");
  }
  // A suggestion waits for someone who can edit it, whoever made it.
  const text = (await docOf()).text;
  const made = await post("cam", `/api/notes/${doc}/suggestions`, { find: "Monday", replace: "Friday", why: "Ed's away" });
  check(made.status === 200 && (await docOf()).text === text && (await post("cam", `/api/notes/${doc}/suggestions/${made.json.suggestion}`, { keep: true })).status === 403, "a suggestion of theirs isn't in it, and they can't accept it");
  check((await post("ed", `/api/notes/${doc}/suggestions/${made.json.suggestion}`, { keep: true })).status === 200 && (await docOf()).text === text.replace("Monday", "Friday"), "until someone who can edit it accepts it");

  console.log("\n-- what agents are told, and leaving");
  const listed = async (who: string) => (await agents[who].ask("pages/list", {})).pages.find((p: Json) => p.id === page);
  const inNotes = async (who: string) => (await agents[who].ask("notes/list", {})).notes.find((x: Json) => x.id === doc);
  check((await listed("vic")).role === "view" && !(await listed("vic")).can_comment && (await listed("cam")).role === "comment" && (await listed("cam")).can_comment === true && (await listed("ed")).can_edit === true && !(await listed("olga")).role, "ab_page_list says what its person may do with one that isn't theirs");
  check((await inNotes("vic")).role === "view" && (await inNotes("cam")).role === "comment" && (await inNotes("ed")).role === "edit" && !(await inNotes("olga")).role, "and ab_note_list");
  check((await post("olga", `/api/pages/${page}/leave`)).status === 400 && (await post("vic", `/api/pages/${page}/leave`)).status === 200 && (await get("vic", `/api/pages/${page}`)).status === 404, "anyone on a page leaves it, but its owner");
  check((await post("vic", `/api/notes/${doc}/leave`)).status === 200 && (await mayIn("vic", doc)) === null && (await mayIn("vic", child)) === "edit", "and a doc, keeping one inside it they were put on themselves");
} catch (e) {
  check(false, `crashed: ${(e as Error).stack}`);
} finally {
  over = true;
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
