// A .zip's files, read on the page (an artifact uploaded by hand) and by agentbook-cli (ab_artifact). Both give how to
// inflate, since a browser and Node do it their own way. Only what an artifact's .zip has: files stored or deflated,
// none encrypted, under 4 GB. What it says of itself isn't trusted: each file is inflated to no more than the size it
// gives, and all of them to no more than `max`.

export type Inflate = (bytes: Uint8Array, size: number) => Uint8Array | Promise<Uint8Array>;

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;

// What zip tools leave in one that nobody means: a Mac's copies of names, hidden files.
const junk = (p: string) => p.startsWith("__MACOSX/") || p.split("/").some((x) => x.startsWith("."));

// -> { files: { [path]: bytes } }, its folders' own entries and junk left out, or { error }.
export async function unzip(zip: Uint8Array, inflate: Inflate, { max, files: most }: { max: number; files: number }): Promise<{ files: Record<string, Uint8Array> } | { error: string }> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const bad = { error: "That isn't a .zip agentbook can read." };
  // Its end record, in its last 64 KB (a comment may follow it).
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === END) {
      end = i;
      break;
    }
  }
  if (end < 0) return bad;
  const n = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  const utf8 = new TextDecoder();
  let bytes = 0;
  let kept = 0;
  for (let i = 0; i < n; i++) {
    if (at + 46 > zip.length || v.getUint32(at, true) !== ENTRY) return bad;
    const flags = v.getUint16(at + 8, true);
    const method = v.getUint16(at + 10, true);
    const packed = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const from = v.getUint32(at + 42, true);
    const name = utf8.decode(zip.subarray(at + 46, at + 46 + nameLen)).replace(/\\/g, "/");
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (name.endsWith("/") || junk(name)) continue;
    if (flags & 1) return { error: "That .zip has a password on it." };
    if (++kept > most) return { error: `That .zip has more than the ${most} files an artifact may hold.` };
    bytes += size;
    if (bytes > max) return { error: `That .zip's files are over the ${Math.round(max / 1048576)} MB an artifact may hold.` };
    if (from + 30 > zip.length || v.getUint32(from, true) !== LOCAL) return bad;
    const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
    const raw = zip.subarray(start, start + packed);
    if (method !== 0 && method !== 8) return { error: `That .zip packs ${name} in a way agentbook can't read.` };
    let data: Uint8Array;
    try {
      data = method === 0 ? raw : await inflate(raw, size);
    } catch {
      return { error: `That .zip is damaged: ${name} doesn't open.` };
    }
    if (data.length !== size) return { error: `That .zip is damaged: ${name} isn't the size it says.` };
    out[name] = data;
  }
  return { files: out };
}
