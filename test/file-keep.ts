#!/usr/bin/env node
// agentbook-cli doesn't keep its threads' files for good (plugin/cli/file-keep.ts): one a month old goes from the
// machine once its server has it, and one its server doesn't have goes up first.
// Run: node test/file-keep.ts

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../plugin/shared/store.ts";
import { createFileKeep, UPLOAD_MAX } from "../plugin/cli/file-keep.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-file-keep-"));
const FILES = path.join(HOME, "cli", "files");
const store = createStore({ file: path.join(HOME, "cli", "agentbook.db"), filesDir: FILES, legacy: false, acks: true });
const sha = (buf: Buffer) => crypto.createHash("sha256").update(buf).digest("hex");
const up = new Map<string, Buffer>(); // sha -> bytes, as the server keeps them
let reachable = true;
const blobPut = async (bytes: Buffer | { path: string; size: number }) => {
  if (!reachable) return null;
  const buf = Buffer.isBuffer(bytes) ? bytes : fs.readFileSync(bytes.path);
  up.set(sha(buf), buf);
  return sha(buf);
};
const keep = createFileKeep({ store, blobPut });
const DAY = 86400e3;
// A file of a thread's, `days` old: an agent's that went up as it was made (`blob`), or one that didn't.
const file = (name: string, { days, blob = false, bytes = Buffer.from(`${name} `.repeat(50)), fid = null }: { days: number; blob?: boolean; bytes?: Buffer; fid?: string | null }) => {
  const stored = `${name}-stored`;
  fs.writeFileSync(path.join(FILES, stored), bytes);
  const op = store.commit({ t: "file.add", post: "s1", from: fid ? "human" : "agent", name, size: bytes.length, stored, ...(fid ? { fid } : {}), ...(blob ? { blob: sha(bytes) } : {}) });
  const id = op.fid;
  const f = store.state.files.find((x) => x.id === id);
  f.at = new Date(Date.now() - days * DAY).toISOString();
  return { id, p: path.join(FILES, stored), f };
};
const here = (x: { p: string }) => fs.existsSync(x.p);

try {
  store.commit({ t: "session.hello", proc: "p1", session_id: "s1", agent: "claude", label: "wren", kind: "claude-code" });
  const old = file("old-sent", { days: 40, blob: true });
  const fresh = file("fresh-sent", { days: 10, blob: true });
  const notUp = file("old-not-sent", { days: 35 });
  const human = file("their-upload", { days: 45, blob: true, fid: "u_abc123" });
  const big = file("big-video", { days: 50, bytes: Buffer.alloc(0) });
  fs.truncateSync(big.p, UPLOAD_MAX + 1);

  check((await keep.sweep()).kept === 0 && here(old) && up.size === 0, "before a server has this machine, nothing goes, and nothing goes up");

  store.setAcked(store.state.seq);
  const first = await keep.sweep();
  check(!here(old) && !here(human), "a month-old file its server has goes from the machine, an agent's and one someone sent");
  check(!!store.state.files.find((x) => x.id === old.id), "while the thread keeps its record of it (the page opens it from the server)");
  check(here(fresh), "a newer one stays");
  check(here(notUp) && up.has(sha(fs.readFileSync(notUp.p))) && store.state.files.find((x) => x.id === notUp.id)?.blob === sha(fs.readFileSync(notUp.p)), "one its server doesn't have goes up first, and stays until the server has said so");
  check(here(big) && first.sent === 1, "one over what the server takes at once stays here");
  check(first.kept === 2 && first.freed > 0, `it says what went (${JSON.stringify(first)})`);

  await keep.sweep();
  check(here(notUp), "until its file.blob op is acknowledged, it stays");
  store.setAcked(store.state.seq);
  await keep.sweep();
  check(!here(notUp), "then it goes too");

  // One that couldn't go up as it was made goes with the next sweep, whatever its age, but not while it may still be going.
  const yesterday = file("yesterday-not-sent", { days: 1 });
  const justNow = file("just-made", { days: 0 });
  await keep.sweep();
  check(store.state.files.find((x) => x.id === yesterday.id)?.blob === sha(fs.readFileSync(yesterday.p)) && here(yesterday), "a day-old one its server doesn't have goes up too, and stays here (it's not a month old)");
  check(!store.state.files.find((x) => x.id === justNow.id)?.blob, "one made minutes ago is left to go up as it was made");

  reachable = false;
  const offline = file("while-offline", { days: 31 });
  store.setAcked(store.state.seq);
  const r = await keep.sweep();
  check(here(offline) && r.sent === 0 && !store.state.files.find((x) => x.id === offline.id)?.blob, "a server out of reach takes nothing, and the file stays");
  reachable = true;

  // A copy of one its agent made, or of one its driver keeps itself (OpenClaw's), goes as soon as its server and every
  // hub have it, once every page this machine sends threads to keeps their bytes. One someone sent stays its month:
  // its agent was handed this copy's path. So does one a pipeline's step handed over: the next step was.
  const made = file("agent-made", { days: 2, blob: true });
  const passed = file("handed-over", { days: 2, blob: true });
  const longAgo = file("handed-over-long-ago", { days: 40, blob: true });
  const handed = ({ id }: { id: string }) => [passed.id, longAgo.id].includes(id);
  const sent = file("sent-to-agent", { days: 2, blob: true, fid: "u_def456" });
  const tb = Buffer.from("openclaw's clip ".repeat(50));
  fs.writeFileSync(path.join(FILES, "openclaw-clip"), tb);
  const theirs = store.commit({ t: "file.add", post: "s1", from: "human", name: "clip.mp4", size: tb.length, stored: "openclaw-clip", remote: { source: "/gateway/clip.mp4", seq: null, type: "video", title: "clip.mp4" }, blob: sha(tb) });
  store.state.files.find((x) => x.id === theirs.fid).at = new Date(Date.now() - 2 * DAY).toISOString();
  const theirsHere = () => fs.existsSync(path.join(FILES, "openclaw-clip"));
  store.setAcked(store.state.seq);
  await createFileKeep({ store, blobPut, everyPageKeepsBytes: () => false }).sweep();
  check(here(made) && theirsHere(), "while a linked page that isn't a hub opens files by asking this machine, a 2-day-old agent's copy stays");
  await createFileKeep({ store, blobPut, everyPageKeepsBytes: () => true, hubsHave: () => false }).sweep();
  check(here(made) && theirsHere(), "and while a hub lacks it");
  const early = await createFileKeep({ store, blobPut, everyPageKeepsBytes: () => true, handed }).sweep();
  check(!here(made) && !theirsHere() && early.kept >= 2, "once every page keeps bytes and every hub has it, the copy of one its agent made goes, and of one OpenClaw keeps");
  check(here(sent) && here(passed), "one someone sent its agent stays until it's a month old, and so does one a pipeline's step handed over");
  check(!here(longAgo), "and then that goes too");
} catch (e) {
  check(false, `crashed: ${e.stack}`);
} finally {
  store.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
