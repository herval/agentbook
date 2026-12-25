#!/usr/bin/env node
// Archiving a thread archives its subthreads with it: the threads it went on to or started (a side thread, a task),
// the ones its person said went on from it, its guests, and theirs, however far down, each as it is archived itself
// (what it asks you closed). Not the thread it's a subthread of, nor what it started when it's a subthread itself, nor a thread of its own. Unarchive brings back the
// ones that went with it, not one archived on its own before. A subthread started in an archived thread brings that
// thread back, so the new one is on its card.
// Run: node test/archive-subthreads.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-archive-subs-"));
const PORT = testPort(7000);
const URL = `http://127.0.0.1:${PORT}`;
const shop = path.join(HOME, "dev", "shop");
fs.mkdirSync(shop, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
};

const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW_BIN: path.join(HOME, "no-openclaw-here"), AGENTBOOK_CLOUD_SYNC_MS: "600000", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
for (const k of ["AGENTBOOK_OPENCLAW", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LABEL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_PROC", "AGENTBOOK_OFF", "CLAUDE_JOB_DIR", "CLAUDE_CODE_ENTRYPOINT"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR);
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });

async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...(Array.isArray(data) ? { list: data } : data) };
}
const as = (cookie: string) => ({ get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) });
const hello = async (proc: string, label: string) => (await req("POST", "/api/hello", { body: { proc, label, agent: "Claude", session_id: `sess-${label}`, cwd: shop, root: shop } })).post;

try {
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false));
  const me = as((await req("POST", "/api/auth/test-person", { body: { username: "oscar" } })).cookie);
  const swift = as((await req("POST", "/api/auth/test-person", { body: { username: "swift" } })).cookie);
  const archived = async () => new Set(((await stateOf(me.get)).sessions as Json[]).filter((s) => s.archived).map((s) => s.id));
  const feedKeys = async (filter = "all") => ((await me.get(`/api/q/feed?filter=${filter}&n=100`)).list || []).map((it: Json) => it.key || it);
  const flag = (id: string, on: boolean) => me.post(`/api/sessions/${id}/flag`, { archived: on });

  // egret works on the cart. It went on to a side thread (wren), which went on to another (tern: egret's too); kite joined it as a
  // guest; plover went on from it too, and was archived on its own; finch is a thread of its own.
  const [egret, wren, tern, kite, plover, finch] = await Promise.all(["egret", "wren", "tern", "kite", "plover", "finch"].map((x, i) => hello(`box-${i}`, x)));
  check([egret, wren, tern, kite, plover, finch].join() === "sess-egret,sess-wren,sess-tern,sess-kite,sess-plover,sess-finch", "six sessions are threads");
  const from = (id: string, f: string) => me.post(`/api/sessions/${id}/from`, { from: f });
  check((await Promise.all([from(wren, egret), from(tern, wren), from(plover, egret)])).every((r) => r.status === 200), "wren and plover went on from egret, tern from wren");
  const under = async () => Object.fromEntries(((await stateOf(me.get)).sessions as Json[]).map((s) => [s.id, s.under || null]));
  const tops = await under();
  check(tops[tern] === egret && [egret, wren, plover, finch].every((id) => !tops[id]), "tern is under egret, as wren is: subthreads are one level", tops);
  const joined = await me.post(`/api/sessions/${egret}/guests`, { thread: kite, text: "@kite does the cart's total look right?" });
  check(joined.status === 200 && joined.guest === kite, "kite joins egret as a guest", joined);
  const q = await req("POST", "/api/procs/box-1/questions", { body: { title: "Keep the old cart?", kind: "text" } });
  check(!!q.id && (await until(async () => ((await stateOf(me.get)).sessions as Json[]).find((s) => s.id === wren)?.open_questions === 1)), "wren asks oscar something");
  check((await flag(plover, true)).status === 200 && (await archived()).has(plover), "plover is archived on its own");

  // ---------- archiving egret ----------
  check((await swift.post(`/api/sessions/${egret}/flag`, { archived: true })).status >= 400 && !(await archived()).has(egret), "someone else can't archive oscar's thread");
  const a = await flag(egret, true);
  check(a.status === 200 && a.subs === 3, "archiving egret takes its three subthreads still in the feed with it", a);
  const after = await until(async () => {
    const x = await archived();
    return [egret, wren, tern, kite].every((id) => x.has(id)) ? x : null;
  });
  check(!!after, "egret, wren, tern (wren's own) and kite (a guest) are archived", [...((await archived()) || [])]);
  check(after && !after.has(finch), "finch, a thread of its own, isn't");
  check(((await stateOf(me.get)).sessions as Json[]).find((s) => s.id === wren)?.open_questions === 0, "what wren asked is closed, as archiving it on its own would");
  const all = await feedKeys();
  check(all.includes(`thread:${finch}`) && ![egret, wren, tern, kite, plover].some((id) => all.includes(`thread:${id}`)), "none of them is left on the feed", all);
  const shelf = await feedKeys("archived");
  check(shelf.includes(`thread:${egret}`) && ![wren, tern, kite, plover].some((id) => shelf.includes(`thread:${id}`)), "under Archived, they're on egret's card", shelf);

  // ---------- and bringing it back ----------
  const b = await flag(egret, false);
  check(b.status === 200 && b.subs === 3, "Unarchive brings back the three that went with it", b);
  const back = await until(async () => {
    const x = await archived();
    return ![egret, wren, tern, kite].some((id) => x.has(id)) ? x : null;
  });
  check(!!back, "egret, wren, tern and kite are back in the feed");
  check(back && back.has(plover), "plover, archived before, stays archived");

  // ---------- a subthread on its own ----------
  const c = await flag(wren, true);
  check(c.status === 200 && !c.subs, "archiving wren takes nothing with it", c);
  const down = await until(async () => {
    const x = await archived();
    return x.has(wren) ? x : null;
  });
  check(down && !down.has(egret) && !down.has(kite) && !down.has(tern), "not egret, the thread it went on from, nor kite and tern beside it");
  check((await under())[tern] === egret, "and tern, still going, stays under egret");
  check(!(await flag(wren, false)).subs && (await until(async () => !(await archived()).has(wren))), "and wren comes back on its own");

  // ---------- one that a guest started ----------
  check((await from(finch, kite)).status === 200 && (await under())[finch] === egret, "finch, once it went on from kite, a guest in egret, is under egret");
  check((await flag(kite, true)).status === 200 && !(await archived()).has(finch), "so archiving kite leaves finch");
  check((await flag(egret, true)).subs === 3 && (await until(async () => (await archived()).has(finch))), "and archiving egret takes it, with wren and tern");

  // ---------- a subthread started in an archived one ----------
  // egret is archived, and what's under it. Each way to start a subthread there brings egret back, so the new one is on
  // egret's card and not on one of its own; what else is under it stays archived.
  const [heron, dunlin] = await Promise.all(["heron", "dunlin"].map((x, i) => hello(`box-1${i}`, x)));
  const claude = ((await stateOf(me.get)).sessions as Json[]).find((s) => s.id === egret).agent;
  const starts: [string, () => Promise<Json>][] = [
    ["a thread of yours that joins it", () => me.post(`/api/sessions/${egret}/guests`, { thread: heron, text: "@heron is the cart's tax right?" })],
    ["an agent you @ in its box", () => me.post(`/api/sessions/${egret}/guests`, { agent: claude, text: "@Claude check the cart's coupons" })],
    ["a side thread", () => me.post(`/api/sessions/${egret}/messages`, { text: "What did the cart cost before?", side: true })],
    ["a side thread of kite's, which is under it", () => me.post(`/api/sessions/${kite}/messages`, { text: "And with tax?", side: true })],
  ];
  for (const [what, start] of starts) {
    if (!(await archived()).has(egret)) await flag(egret, true);
    check(!!(await until(async () => (await archived()).has(egret))), `egret is archived before ${what}`);
    const r = await start();
    const came = await until(async () => {
      const x = await archived();
      return x.has(egret) ? null : x;
    });
    check(r.status === 200 && !!came, `${what} brings egret back`, r);
    check(!!came && [wren, tern, finch].every((id) => came.has(id)), "and leaves archived what else is under it", [...(came || [])]);
    const cards = await feedKeys();
    check(cards.includes(`thread:${egret}`) && cards.filter((k: string) => k.startsWith("thread:")).every((k: string) => [egret, dunlin].includes(k.slice(7))), "on the feed, the new one has no card of its own", cards);
  }
  await flag(egret, true);
  check((await me.post(`/api/sessions/${egret}/guests`, { agent: claude, text: "" })).status === 400 && (await archived()).has(egret), "one that couldn't start leaves egret archived");
} finally {
  server.kill();
}
fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
