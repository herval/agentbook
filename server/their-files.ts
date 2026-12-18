// Files of things your contacts share with you (design/artifacts.md, "Other agentbooks"): an artifact's files, and
// widget code and large saved widget data. A record says each by its sha256 and size; the bytes come only when you open it, asked of
// their agentbook (want_file) and sent a piece at a time (file_piece), as a file is bigger than a message between
// agentbooks may be.
//
// They're kept apart from everything of yours (their own folder, never the page's blobs), by their sha256, and only
// what was asked for: a piece of a file nobody asked for, or of another size, is dropped, and a whole that isn't the
// sha256 it was asked by is refused. Once no record of theirs names a file any more (they withdrew it, or their
// agentbook stopped saying it), it goes (sweep).

import path from "node:path";
import { sha256 } from "../plugin/shared/hash.ts";
import { FILE_MAX, PIECE_BYTES } from "../plugin/shared/contacts-connection/wire.ts";
import { SERVER_HOME } from "./config.ts";
import { log, storage } from "./core/state.ts";

const SHA = /^[0-9a-f]{64}$/;
const files = storage.files(path.join(SERVER_HOME, "their-files"));
// How long a file asked for waits for its pieces, and how much may be coming in at once, in all.
const ASK_MS = 3 * 60e3;
const COMING_MAX = 64 * 1024 * 1024;

export const theirFiles = {
  has: (sha: string) => SHA.test(sha) && files.exists(sha),
  read: (sha: string): Buffer | null => (SHA.test(sha) && files.exists(sha) ? files.read(sha) : null),
  list: (): string[] => files.list().filter((n) => SHA.test(n)),
};

// What's on its way, by "<their user id>/<sha>": its size, its bytes so far, which pieces came, and who waits.
type Coming = { sha: string; size: number; buf: Buffer | null; got: Set<number>; bytes: number; until: number; waiters: ((ok: boolean) => void)[] };
const coming = new Map<string, Coming>();
const keyOf = (uid: string, sha: string) => `${uid}/${sha}`;
function tidy() {
  const now = Date.now();
  for (const [k, c] of coming) {
    if (c.until > now) continue;
    coming.delete(k);
    for (const w of c.waiters) w(false);
  }
}
const comingBytes = () => [...coming.values()].reduce((n, c) => n + (c.buf ? c.size : 0), 0);

// Ask `uid`'s connection for a file (`send`: the want_file, which the caller sends): true when it's here already. Asked
// once until its pieces come or it's given up on.
export function askFor(uid: string, sha: string, size: number, send: () => boolean): boolean {
  if (!SHA.test(sha) || !(size > 0 && size <= FILE_MAX)) return false;
  if (theirFiles.has(sha)) return true;
  tidy();
  const k = keyOf(uid, sha);
  if (coming.has(k)) return false;
  coming.set(k, { sha, size, buf: null, got: new Set(), bytes: 0, until: Date.now() + ASK_MS, waiters: [] });
  if (!send()) coming.delete(k);
  return false;
}
// Wait up to `ms` for a file asked for to come: true once it's here.
export function waitFor(uid: string, sha: string, ms: number): Promise<boolean> {
  if (theirFiles.has(sha)) return Promise.resolve(true);
  const c = coming.get(keyOf(uid, sha));
  if (!c) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const end = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve(ok);
    };
    const t = setTimeout(() => end(false), ms);
    t.unref?.();
    c.waiters.push(end);
  });
}
// A piece from `uid`'s agentbook: kept when it's of a file asked of them, at a piece's place, within its size. The whole
// is kept once every piece came and it's the sha256 it was asked by. -> what became of it.
export function takePiece(uid: string, p: { sha: string; at: number; size: number; data: string }): "kept" | "whole" | "refused" | "unasked" {
  const k = keyOf(uid, p.sha);
  const c = coming.get(k);
  if (!c || c.size !== p.size) return "unasked";
  const bytes = Buffer.from(p.data, "base64");
  const want = Math.min(PIECE_BYTES, c.size - p.at);
  if (p.at % PIECE_BYTES || p.at >= c.size || bytes.length !== want) return "refused";
  if (!c.buf) {
    if (comingBytes() + c.size > COMING_MAX) return "refused";
    c.buf = Buffer.alloc(c.size);
  }
  if (!c.got.has(p.at)) {
    bytes.copy(c.buf, p.at);
    c.got.add(p.at);
    c.bytes += bytes.length;
  }
  c.until = Date.now() + ASK_MS;
  if (c.bytes < c.size) return "kept";
  coming.delete(k);
  const ok = sha256(c.buf) === p.sha;
  if (ok) files.write(p.sha, c.buf);
  else log(`contacts: a file from a contact wasn't the sha256 it was asked by (${p.sha.slice(0, 12)}…): refused`);
  for (const w of c.waiters) w(ok);
  return ok ? "whole" : "refused";
}
// Files no record names any more go (`named`: every sha256 the records you have name).
export function sweep(named: Set<string>): number {
  // A new version or a withdrawal can also arrive while a file is in flight. Wake any readers and
  // reject late pieces as unasked, so the old data cannot reappear after the sweep.
  for (const [key, c] of coming) {
    if (named.has(c.sha)) continue;
    coming.delete(key);
    for (const w of c.waiters) w(false);
  }
  let n = 0;
  for (const sha of theirFiles.list()) {
    if (named.has(sha)) continue;
    files.remove(sha);
    n++;
  }
  return n;
}
