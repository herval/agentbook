#!/usr/bin/env node
// A hub has a thread's files whatever happens to the machine they came from (design/hubs-and-spokes.md): its uplink
// sends a file's bytes before the ops that name it, so an op the hub acknowledged comes with its bytes, and one it
// couldn't take them for goes again later, as any push does. After it connects, every file the machine has goes too
// (one the hub missed, or from before). And the machine keeps its own copy (file-keep.ts) until every hub has it.
// Run: node test/hub-files.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRelay } from "../server/relay.ts";
import { createWork } from "../server/work.ts";
import { createStore } from "../plugin/shared/store.ts";
import { createUplink } from "../plugin/cli/uplink.ts";
import { createFileKeep } from "../plugin/cli/file-keep.ts";
import type { Transport } from "../plugin/cli/uplink.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hub-files-"));
const FILES = path.join(HOME, "cli", "files");
const accounts = { byId: (id: string) => (id === "u1" ? { id: "u1", username: "oscar" } : null), deviceById: () => null };
const sha = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");

// A hub's page: its relay, the bytes it keeps, and whether its blobs route answers now.
function hub(name: string, { asks = true } = {}) {
  const relay = createRelay({ home: path.join(HOME, name), accounts, work: createWork() });
  const D = relay.device(`d-${name}`, { name: "laptop", user_id: "u1" });
  const bytes = new Map<string, Buffer>();
  const h = { relay, D, bytes, up: true, puts: 0, order: [] as string[] };
  const transport: Transport = {
    name,
    hello: async (b) => relay.hello(D, b),
    push: async (b: { ops?: { kind: string; args: { blob?: string } }[] }) => {
      for (const o of b.ops || []) if (o.args?.blob) h.order.push(`op:${o.args.blob}`);
      return relay.ingest(D, structuredClone(b));
    },
    commands: () => new Promise(() => {}),
    result: async () => ({}),
    blobPut: async (s, b) => {
      if (!h.up) throw Object.assign(new Error(`${name} isn't running`), { reset: false });
      const buf = Buffer.isBuffer(b) ? b : fs.readFileSync(b.path);
      h.puts++;
      h.order.push(`bytes:${s}`);
      bytes.set(s, buf);
    },
    ...(asks ? { blobsMissing: async (shas: string[]) => shas.filter((s) => !bytes.has(s)) } : {}),
  };
  return { ...h, transport, get h() { return h; } };
}

const cli = createStore({ file: path.join(HOME, "cli", "agentbook.db"), filesDir: FILES, legacy: false, acks: true });
// What its own page keeps, for bytes whose copy here went.
const ownPage = new Map<string, Buffer>();
const bytesOf = async (s: string) => {
  const f = cli.whole("files").find((x) => x?.blob === s && x.stored);
  if (f) {
    try {
      return fs.readFileSync(cli.files.path(f.stored));
    } catch {}
  }
  return ownPage.get(s) || null;
};
const addFile = (name: string, text: string) => {
  const buf = Buffer.from(text);
  fs.mkdirSync(FILES, { recursive: true });
  fs.writeFileSync(path.join(FILES, name), buf);
  ownPage.set(sha(buf), buf);
  const op = cli.commit({ t: "file.add", post: "s1", from: "agent", name, size: buf.length, stored: name, blob: sha(buf) });
  return { id: op.fid, sha: sha(buf), p: path.join(FILES, name) };
};

try {
  cli.commit({ t: "session.hello", proc: "p1", session_id: "s1", agent: "claude", label: "wren", kind: "claude-code" });
  // One from before it was a hub, its copy here already gone: its own page still has it.
  const before = addFile("before.txt", "from before");
  fs.rmSync(before.p);

  const beta = hub("beta");
  const up = createUplink({ store: cli, transport: beta.transport, onCommand: async () => ({}), epoch: "e1", retryMs: 0, peer: "beta", whole: true, bytesOf });
  await up.push();
  await new Promise((r) => setTimeout(r, 50));
  check(beta.bytes.get(before.sha)?.toString() === "from before", "after it connects, a hub gets the bytes of files it had before, from its own page once the copy here went");
  check(up.status().bytes_whole === true, "and says every file's bytes are there");

  // Handed over while the hub is off: the op waits with its bytes.
  beta.h.up = false;
  const video = addFile("clip.mp4", "pretend this is a video");
  await up.push();
  check(!beta.bytes.has(video.sha) && !beta.D.store.state.files.some((f) => f.blob === video.sha), "a hub that can't take a file's bytes doesn't get the op naming them either");
  check((cli.held().beta || 0) < cli.state.seq, "and the machine's log keeps it for that hub");

  beta.h.up = true;
  await up.push();
  check(beta.bytes.get(video.sha)?.toString() === "pretend this is a video", "once it's back, the bytes go");
  check(beta.D.store.state.files.some((f) => f.blob === video.sha), "and the op with them");
  const order = beta.h.order.filter((x) => x.endsWith(video.sha));
  check(order[0] === `bytes:${video.sha}` && order.includes(`op:${video.sha}`), `bytes first, then the op (${order.map((x) => x.split(":")[0]).join(", ")})`);

  const puts = beta.h.puts;
  cli.commit({ t: "file.blob", fid: video.id, blob: video.sha, size: 23 });
  await up.push();
  check(beta.h.puts === puts, "bytes a hub has aren't sent again");

  // A hub on a page from before it said which it lacks: all of them go, and it keeps each once.
  const old = hub("old", { asks: false });
  const upOld = createUplink({ store: cli, transport: old.transport, onCommand: async () => ({}), epoch: "e1", retryMs: 0, peer: "old", whole: true, bytesOf });
  await upOld.push();
  await new Promise((r) => setTimeout(r, 50));
  check(old.bytes.has(video.sha) && old.bytes.has(before.sha), "a page from before still gets them");

  // A peer that isn't a hub (whole: false) gets no bytes.
  const plain = hub("plain");
  const upPlain = createUplink({ store: cli, transport: plain.transport, onCommand: async () => ({}), epoch: "e1", retryMs: 0, peer: "plain", whole: false, bytesOf });
  await upPlain.push();
  await new Promise((r) => setTimeout(r, 50));
  check(plain.bytes.size === 0 && upPlain.status().bytes_whole === undefined, "a peer that isn't a hub gets no bytes");

  // The machine's copy waits for every hub (file-keep.ts).
  const hubs = [up, upOld];
  const hubsHave = (f: { id: string }) => {
    const held = cli.held();
    return hubs.every((u) => {
      const st = u.status();
      return st.bytes_whole && st.peer in held && !cli.tables.fileOpAfter(held[st.peer], f.id);
    });
  };
  const keep = createFileKeep({ store: cli, blobPut: async (b) => sha(Buffer.isBuffer(b) ? b : fs.readFileSync(b.path)), hubsHave, days: 1 });
  cli.setAcked(cli.state.seq);
  const late = hub("late");
  late.h.up = false;
  const upLate = createUplink({ store: cli, transport: late.transport, onCommand: async () => ({}), epoch: "e1", retryMs: 0, peer: "late", whole: true, bytesOf });
  hubs.push(upLate);
  await upLate.push();
  for (const f of cli.state.files) f.at = new Date(Date.now() - 5 * 86400e3).toISOString();
  await keep.sweep();
  check(fs.existsSync(video.p), "a month-old file stays on the machine while a hub hasn't got it");
  late.h.up = true;
  // As it does every BATCH_MS while it runs (start()).
  for (let i = 0; i < 20 && !upLate.status().bytes_whole; i++) {
    await upLate.push();
    await new Promise((r) => setTimeout(r, 20));
  }
  check(late.bytes.has(video.sha) && upLate.status().bytes_whole, "the hub that was off gets it once it's back");
  await keep.sweep();
  check(!fs.existsSync(video.p), "and then the copy here goes");
  for (const u of [up, upOld, upPlain, upLate]) u.stop();
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  cli.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
