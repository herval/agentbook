#!/usr/bin/env node
// The faces of pages, groups and notes: an emoji, or a picture in its place, set and shown as an agent's avatar is,
// only by whoever may change it, and kept while one shows it. Run: node test/faces.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort, spawnAgentbook } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-faces-"));
const port = await freePort(6300);
const url = `http://127.0.0.1:${port}`;
const env = { ...process.env, AGENTBOOK_HOME: dir, AGENTBOOK_PORT: String(port), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", CLAUDE_CONFIG_DIR: path.join(dir, "claude") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_SERVER", "AGENTBOOK_URL", "AGENTBOOK_PROC", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_OWNER"]) delete env[k];
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk1sAAAAASUVORK5CYII=", "base64");
const png2 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let log = "";
const server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
const request = (p: string, body?: unknown, as = "") =>
  fetch(url + p, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(as ? { cookie: as } : {}), ...(body === undefined ? {} : { "content-type": Buffer.isBuffer(body) ? "image/png" : "application/json" }) },
    ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) }),
  });
const json = async (p: string, body: unknown, as: string): Promise<Json> => {
  const r = await request(p, body, as);
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const until = async <T>(f: () => Promise<T>, ms = 10000): Promise<T> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await f().catch((): null => null);
    if (r) return r;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Timed out");
};
const pass = (s: string) => console.log(`PASS  ${s}`);
const person = async (username: string) => (await request("/api/auth/test-person", { username })).headers.get("set-cookie").split(";")[0];

try {
  await until(() => fetch(url + "/api/health").then((r) => r.ok));
  const owner = await person("owner");
  const viewer = await person("viewer");
  assert.equal((await json("/api/hello", { proc: "box-1", agent: "Claude", session_id: "thread-1", cwd: dir }, owner)).status, 200);
  const page = (await json("/api/pages", { title: "Plans", emoji: "🗺️" }, owner)).id;
  const note = (await json("/api/notes", { title: "Notes", emoji: "📝" }, owner)).id;
  const group = await json("/api/groups", { name: "Crew", emoji: "🚢" }, owner);
  const kinds: [string, string][] = [["pages", page], ["notes", note], ...(group.status === 200 ? [["groups", group.id] as [string, string]] : [])];
  assert(page && note, "made a page and a note");

  for (const [kind, id] of kinds) {
    const set = await json(`/api/${kind}/${id}/avatar`, png, owner);
    assert.equal(set.status, 200, `${kind}: ${JSON.stringify(set)}`);
    assert.equal(set.picture.type, "image/png");
    const pic = await request(`/api/${kind}/${id}/avatar?v=${set.picture.image}`, undefined, owner);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get("content-type"), "image/png");
    assert(Buffer.from(await pic.arrayBuffer()).equals(png));
    // Someone who can't see it doesn't get its picture, nor changes it.
    assert.equal((await request(`/api/${kind}/${id}/avatar?v=${set.picture.image}`, undefined, viewer)).status, 404);
    assert.equal((await json(`/api/${kind}/${id}/avatar`, png2, viewer)).status, 404);
  }
  pass(`a picture takes the place of the emoji of a page, a note${kinds.length === 3 ? " and a group" : ""}, shown only to whoever sees it`);

  const views = await json(`/api/pages/${page}`, undefined, owner);
  assert.equal((views.page || views).picture?.type, "image/png");
  pass("the page carries its picture as an avatar's (its hash and type)");

  // Another picture in its place; then an emoji takes the picture's place, and none goes back to the emoji.
  const next = (await json(`/api/pages/${page}/avatar`, png2, owner)).picture;
  const shown = await request(`/api/pages/${page}/avatar?v=${next.image}`, undefined, owner);
  assert(Buffer.from(await shown.arrayBuffer()).equals(png2));
  const emoji = await json(`/api/pages/${page}/avatar`, { emoji: "🧭" }, owner);
  assert.equal(emoji.status, 200);
  assert.equal(emoji.picture, null);
  assert.equal(emoji.emoji, "🧭");
  assert.equal((await request(`/api/pages/${page}/avatar`, undefined, owner)).status, 404);
  const back = await json(`/api/notes/${note}/avatar`, { avatar: null }, owner);
  assert.equal(back.picture, null);
  assert.equal(back.emoji, "📝");
  assert.equal((await json(`/api/notes/${note}/avatar`, { emoji: "not an emoji at all" }, owner)).status, 400);
  pass("an emoji takes a picture's place, none goes back to the emoji, and a bad emoji is refused");
} catch (e) {
  console.log(log.slice(-4000));
  throw e;
} finally {
  server.kill();
}
