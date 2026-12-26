// An artifact's files, where the agent works (`disk`): an HTML file, a folder, a .zip or a .relic (an Open Relics package), a PowerPoint file as the deck
// it becomes, an Excel file or a CSV as the Sheet it does, or a .glb as the 3D model it does, read whole for a write (ab_artifact_write) or an import (ab_artifact). A folder's hidden files, its node_modules, files that look like
// secrets and names an artifact can't have are left out, and named (`skipped`).

import path from "node:path";
import zlib from "node:zlib";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, artifactPath, mb } from "../shared/artifacts.ts";
import { READ_FILES, boardFiles } from "../shared/canvas.ts";
import { GLB_FILE, modelFromGlb } from "../shared/model.ts";
import { PACKAGE_FILE } from "../shared/relic.ts";
import { PPTX_LIMITS, pptxDeck } from "../shared/pptx.ts";
import { SHEET_FILE } from "../shared/sheet.ts";
import { sheetFromFile } from "../shared/sheet-import.ts";
import { unzip } from "../shared/unzip.ts";
import { secretFileRefusal } from "./redact.ts";
import type { Disk } from "./tools/tool.ts";

// Folders a page's files never come from.
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const inflate = (b: Uint8Array, size: number) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) });

// A file the person attached to a thread: agentbook-cli keeps it in its own folder, which is otherwise all secrets,
// but this one came from the server it would go to. Its name still has to pass.
const ATTACHED = /(?:^|\/)\.agentbook\/(?:accounts\/[^/]+\/)?cli\/files\/[^/]+$/;
export const refusal = (where: string) => secretFileRefusal(ATTACHED.test(where) ? path.basename(where) : where);

export type Read = { files: Record<string, Buffer>; skipped?: string[]; notes?: string[] } | { error: string };

export async function filesFromDisk(disk: Disk, where: string): Promise<Read> {
  const secret = refusal(path.resolve(where));
  if (secret) return { error: secret };
  const st = await disk.stat(where);
  if (st) {
    if (st.size > ARTIFACT_BYTES) return { error: `${where} is ${mb(st.size)}, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.` };
    if (PACKAGE_FILE.test(where)) {
      const r = await unzip(await disk.read(where), inflate, { max: ARTIFACT_BYTES, files: READ_FILES });
      if ("error" in r) return r;
      const kept = Object.entries(r.files).filter(([p]) => artifactPath(p) && !secretFileRefusal(`/${p}`));
      const skipped = Object.keys(r.files).filter((p) => !kept.some(([k]) => k === p));
      return { files: Object.fromEntries(kept.map(([p, b]) => [p, Buffer.from(b)])), ...(skipped.length ? { skipped } : {}) };
    }
    if (/\.pptx$/i.test(where)) {
      const r = await unzip(await disk.read(where), inflate, PPTX_LIMITS);
      const deck = "error" in r ? r : pptxDeck(r.files, path.basename(where).replace(/\.pptx$/i, ""));
      if ("error" in deck) return { error: `${where}: ${deck.error}` };
      return { files: Object.fromEntries(Object.entries(deck.files).map(([p, b]) => [p, Buffer.from(b)])), notes: deck.notes };
    }
    if (SHEET_FILE.test(where)) {
      const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
      const r = await sheetFromFile(path.basename(where), await disk.read(where), inflate, { locale, timeZone });
      if ("error" in r) return { error: `${where}: ${r.error}` };
      return { files: Object.fromEntries(Object.entries(r.files).map(([p, text]) => [p, Buffer.from(text)])), notes: r.notes };
    }
    if (/\.blend$/i.test(where)) return { error: `${where} is Blender's own file, which only Blender reads. Export a .glb from it (ab_artifact_guide, topic 3d, has the command), and give that.` };
    if (GLB_FILE.test(where)) {
      const r = modelFromGlb(await disk.read(where), path.basename(where));
      if ("error" in r) return r;
      return { files: Object.fromEntries(Object.entries(r.files).map(([p, b]) => [p, Buffer.from(b)])) };
    }
    if (!/\.html?$/i.test(where)) return { error: `${where} isn't an HTML file, a .relic, a .zip, a .pptx, an .xlsx, a .csv or a .glb. Give one of those, or the folder its index.html is in.` };
    return { files: { [ARTIFACT_INDEX]: await disk.read(where) } };
  }
  if (!disk.list) return { error: `The files where you work can't be listed from here: give the HTML file's path, or its html.` };
  const top = await disk.list(where);
  if (!top) return { error: `Nothing at ${where}.` };
  const files: Record<string, Buffer> = {};
  const skipped: string[] = [];
  let bytes = 0;
  const walk = async (dir: string, rel: string, entries: { name: string; dir: boolean }[]): Promise<string | null> => {
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) {
        skipped.push(p);
        continue;
      }
      if (e.dir) {
        const inner = await disk.list!(full);
        const why = inner ? await walk(full, p, inner) : null;
        if (why) return why;
        continue;
      }
      if (!artifactPath(p) || secretFileRefusal(full)) {
        skipped.push(p);
        continue;
      }
      if (Object.keys(files).length >= READ_FILES) return tooMany;
      const size = (await disk.stat(full))?.size ?? 0;
      bytes += size;
      if (bytes > ARTIFACT_BYTES) return `${where}'s files are over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`;
      files[p] = await disk.read(full);
    }
    return null;
  };
  const tooMany = `${where} has more than the ${ARTIFACT_FILES} files an artifact may hold.`;
  const why = (await walk(where, "", top)) || (Object.keys(files).length > ARTIFACT_FILES && !boardFiles(Object.keys(files)) ? tooMany : null);
  return why ? { error: why } : { files, ...(skipped.length ? { skipped } : {}) };
}
