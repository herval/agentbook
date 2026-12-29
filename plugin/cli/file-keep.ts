// How much of its threads' files agentbook-cli keeps (cli/files/: what people sent, what agents made, what OpenClaw
// sent). Its server keeps them too, so they open while the machine is off. Once a file is a month old
// (AGENTBOOK_FILE_DAYS) and its server has it, the copy here goes. A copy of one its agent made (ab_file), or of one
// its driver keeps itself (OpenClaw's), goes as soon as its server and every hub have it, when every page this machine
// sends its threads to keeps their bytes (`everyPageKeepsBytes`): its agent has the original, and was never handed
// this copy's path, as it is one someone sent it. What a pipeline's step handed over stays its month too (`handed`):
// the next steps are told that path, maybe days later, once their person approves. One its server doesn't have yet goes
// up first, whatever its age (one that couldn't go as it was made), and its copy here goes on a later sweep, once the
// server has said so. One over what a page keeps (BLOB_MAX, 2 GB) stays here. Nor does one a hub of yours may not have yet (`hubsHave`): a hub keeps a thread's files whatever
// happens to this machine (design/hubs-and-spokes.md), so the copy here waits for every one of them.
//
// "Its server has it": the file has a blob (its bytes there, by sha256), and the op that said so has been
// acknowledged. A file its agent wrote about by its path still names that path in its conversation: after a month,
// that path may be gone, while the page still opens the file from the server.

import fs from "node:fs";
import path from "node:path";
import type { Store } from "../shared/store.ts";
import { BLOB_MAX } from "../shared/blob-size.ts";
import type { Bytes } from "./uplink.ts";

export const FILE_DAYS = Math.max(1, Number(process.env.AGENTBOOK_FILE_DAYS) || 30);
// What a page keeps (server/api/cli.ts, BLOB_MAX), and what one sweep sends up at most (one file at least, however big).
export const UPLOAD_MAX = BLOB_MAX;
const SWEEP_BYTES = 256 * 1024 * 1024;
// A file younger than this is still going up as it was made (daemon.ts, sendUp).
const SETTLING_MS = 10 * 60e3;

// `blobPut(bytes, type)`: its bytes onto the server (a file here, read a piece at a time), -> their sha256, or null
// when it can't be reached.
interface FileKeepOpts {
  store: Store;
  blobPut?: ((bytes: Bytes, type: string | null) => Promise<string | null>) | null;
  // Whether every hub this machine sends bytes to has this file's (daemon.ts).
  hubsHave?: (f: { id: string }) => boolean;
  // Whether every page this machine sends its threads to keeps their files' bytes (its own, and hubs): one that
  // doesn't (no hubs signed yet) opens a file by asking this machine for it.
  everyPageKeepsBytes?: () => boolean;
  // Whether another agent is told where the copy here of one an agent made is (daemon.ts).
  handed?: (f: { id: string; post?: string | null }) => boolean;
  log?: (line: string) => void;
  days?: number;
}
export function createFileKeep({ store, blobPut = null, hubsHave = () => true, everyPageKeepsBytes = () => false, handed = () => false, log = () => {}, days = FILE_DAYS }: FileKeepOpts) {
  // An op about a file its server hasn't acknowledged yet (store.tables.fileOpAfter): the one that made it or the one
  // that said the server has its bytes. One the log no longer keeps was acknowledged before it went.
  let running = null;

  // -> { kept, freed (bytes), sent }.
  async function sweep() {
    const out = { kept: 0, freed: 0, sent: 0 };
    const acked = store.acked?.() || 0;
    if (!acked) return out; // no server has this machine yet
    const before = Date.now() - days * 86400e3;
    const early = everyPageKeepsBytes();
    let up = 0;
    for (const f of store.whole("files")) {
      const at = Date.parse(f?.at || "") || 0;
      const due = at < before || (early && (f?.from === "agent" || !!f?.remote) && !handed(f));
      if (!f?.stored || f.pending || (f.blob ? !due : at > Date.now() - SETTLING_MS)) continue;
      const p = store.files.path(f.stored);
      let size;
      try {
        size = fs.statSync(p).size;
      } catch {
        continue; // not here (gone already, or never fetched from where its driver keeps it)
      }
      if (f.blob) {
        if (store.tables.fileOpAfter(acked, f.id) || !hubsHave(f)) continue;
        fs.rmSync(p, { force: true });
        out.kept++;
        out.freed += size;
        continue;
      }
      if (!blobPut || size > UPLOAD_MAX || (up && up + size > SWEEP_BYTES)) continue;
      const sha = await blobPut({ path: p, size }, f.type || null);
      if (!sha) break; // the server's out of reach: next time
      store.commit({ t: "file.blob", fid: f.id, blob: sha, size });
      out.sent++;
      up += size;
    }
    if (out.kept) log(`files its server and hubs have went from here: ${out.kept} (${Math.round(out.freed / 1048576)} MB)`);
    if (out.sent) log(`files its server didn't have went up to it: ${out.sent} (${Math.round(up / 1048576)} MB)`);
    return out;
  }

  return {
    // One at a time: a sweep asked for while one runs is that one.
    sweep: () => (running ||= sweep().finally(() => (running = null))),
  };
}
