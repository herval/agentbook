// A Sheet as its frame gets it (plugin/shared/sheet.ts says how it's kept): its index.html with the grid (web/sheet/) put
// in as it's served, so every Sheet has the newest one. Its rows are asked for after that, at SHEET_DIR/rows.json
// (./api/sheets.ts), and then what changes.

import { sheetShell } from "../plugin/shared/sheet.ts";
import { webAssets } from "./web-assets.ts";

// Where the grid's files are, beside the Sheet's own: a file of its can't have the name.
export const SHEET_DIR = "_sheet/";
export const SHEET_DATA = `${SHEET_DIR}rows.json`;
export async function sheetAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${SHEET_DIR}sheet.js` && path !== `${SHEET_DIR}sheet.css`) return null;
  return (await webAssets()).get(`sheet/${path.slice(SHEET_DIR.length)}`) || null;
}
const inScript = (v: unknown) => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
// `note`: why nobody changes it here, when nobody can.
export const sheetDocument = (title: string, note = ""): string => sheetShell(title).replace(/<head>/i, () => `<head><link rel="stylesheet" href="${SHEET_DIR}sheet.css"><script type="application/json" id="agentbook-sheet">${inScript({ note })}</script><link rel="preload" href="${SHEET_DATA}" as="fetch" crossorigin><script src="${SHEET_DIR}sheet.js" defer></script>`);
