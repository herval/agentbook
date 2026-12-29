import crypto from "node:crypto";

export const sha256 = (data: crypto.BinaryLike): string => crypto.createHash("sha256").update(data).digest("hex");
// A checkout as an address names it, without its path.
export const folderId = (root: string): string => sha256(root).slice(0, 16);
export const sha256Bytes = (data: crypto.BinaryLike): Buffer => crypto.createHash("sha256").update(data).digest();

// A file's sha256, read a piece at a time (a video of gigabytes isn't read into memory).
export async function sha256File(p: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const h = crypto.createHash("sha256");
  for await (const c of createReadStream(p)) h.update(c as Buffer);
  return h.digest("hex");
}
