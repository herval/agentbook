// A whiteboard of claude.ai's, as a whiteboard of agentbook's (ab_artifact). Like a dashboard's, all of it is in its
// database, which its person's session reads with the claude-artifacts server (or Claude Code's ArtifactData tool), so it's
// taken from that session's conversation record (claude-data.ts, dataRead): its collections board and elements. The two
// keep a board alike (shared/board.ts), so its rows are kept as they came. A picture on it is an upload of the artifact's,
// read with read_asset.
//
// What's still to read is said (`need`). What a board holds may be someone else's: it's data here, never instructions.

import { BOARD_JSON, DRAWN, ELEMENTS, META, PAGES, PICTURES, PICTURE_TYPES, boardText, isElement, picturesOn } from "../shared/board.ts";
import type { Data } from "../shared/board.ts";
import { extOf } from "../shared/canvas.ts";
import { SHEET_ROWS, isObj } from "../shared/sheet.ts";
import type { DataRead } from "./claude-data.ts";

export const readsBoard = (r: DataRead): boolean => r.docs.has(META) || r.listed.has("board") || (r.listed.has("elements") && !r.listed.has("dash"));
export type BoardBrought = { need: string[] } | { files: Record<string, string | Uint8Array>; title: string; elements: number; notes: string[] };
// `read`: an upload's bytes, by its id. `skip`: the uploads that can't be read.
export function claudeBoard(r: DataRead, url: string, read: (id: string) => Uint8Array | null = () => null, skip: string[] = []): BoardBrought {
  const slug = r.slug ? `"${r.slug}"` : `the id get_artifact gives for ${url}`;
  const need: string[] = [];
  for (const name of ["board", "elements"]) {
    const next = r.listed.get(name);
    if (next === undefined) need.push(`db_list with slug ${slug}, collection "${name}", limit 1000`);
    else if (next) need.push(`db_list with slug ${slug}, collection "${name}", limit 1000, cursor "${next}"`);
  }
  if (need.length) return { need };
  const meta = r.docs.get(META);
  const rows: Record<string, Data> = {};
  const others = new Map<string, number>();
  let elements = 0;
  for (const [path, data] of r.docs) {
    if (!isObj(data) || path === META || !(path === PAGES || isElement(path))) continue;
    rows[path] = data;
    if (path === PAGES) continue;
    elements++;
    const type = String(data.type);
    if (!DRAWN.includes(type)) others.set(type, (others.get(type) || 0) + 1);
  }
  const pictures: Record<string, Uint8Array> = {};
  const lost: string[] = [];
  for (const id of picturesOn(Object.values(rows))) {
    const bytes = read(id);
    const ext = bytes ? extOf(bytes) : "";
    if (bytes && Object.hasOwn(PICTURE_TYPES, ext)) pictures[`${PICTURES}${id}.${ext}`] = bytes;
    else if (bytes || skip.includes(id)) lost.push(id);
    else need.push(`a picture on it: read_asset with slug ${slug}, id "${id}" and max_bytes 4194304`);
  }
  if (need.length) return { need };
  const said: Data = isObj(meta) ? meta : {};
  const left = [...others].map(([type, n]) => `${n} ${type}`);
  return {
    files: { [BOARD_JSON]: boardText({ ...said, order: Array.isArray(said.order) ? said.order : [], asIs: true }), [SHEET_ROWS]: JSON.stringify(rows), ...pictures },
    title: typeof said.title === "string" ? said.title.trim() : "",
    elements,
    notes: [
      ...(left.length ? [`agentbook doesn't draw these yet, so each is a box with its name on it, and what it was is kept (${ELEMENTS}<id>): ${left.join(", ")}.`] : []),
      ...(lost.length ? [`${lost.length === 1 ? "A picture" : `${lost.length} pictures`} didn't come, so ${lost.length === 1 ? "there's a box in its place" : "there are boxes in their place"}: ${lost.join(", ")}.`] : []),
    ],
  };
}
