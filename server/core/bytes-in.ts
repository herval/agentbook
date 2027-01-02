// A request's bytes into a file as they come, hashed on the way, so one of gigabytes is never in memory: a file you
// attach (api/files.ts), and one a machine keeps here (api/cli.ts). Up to BLOB_MAX.
import crypto from "node:crypto";
import fs from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BLOB_MAX, mbOf } from "../../plugin/shared/blob-size.ts";
import type { Req } from "./http.ts";

// `to`: where they go (blobs.incoming()); moving it in, or removing it, is the caller's. When they don't all come,
// nothing is left there, and the answer is why.
export async function bytesIn(req: Req, to: string): Promise<{ sha: string; size: number } | { error: string; status: number }> {
  // What's left of them is read and dropped: a browser hears an answer only once it has sent everything.
  const no = (error: string, status: number) => (req.resume(), { error, status });
  const tooBig = () => no(`Too big: the limit is ${mbOf(BLOB_MAX)}.`, 413);
  if (Number(req.headers["content-length"]) > BLOB_MAX) return tooBig();
  const h = crypto.createHash("sha256");
  let size = 0;
  try {
    await pipeline(
      req.iterator({ destroyOnReturn: false }),
      new Transform({
        transform(c: Buffer, _enc, done) {
          size += c.length;
          if (size > BLOB_MAX) return done(Object.assign(new Error("too big"), { tooBig: true }));
          h.update(c);
          done(null, c);
        },
      }),
      fs.createWriteStream(to, { mode: 0o600 }),
    );
  } catch (e) {
    fs.rmSync(to, { force: true });
    if (e.tooBig) return tooBig();
    return e.code === "ENOSPC" ? no("Couldn't keep the file: agentbook's disk is full.", 507) : no(`Couldn't read the whole file: ${e.message}`, 400);
  }
  return { sha: h.digest("hex"), size };
}
