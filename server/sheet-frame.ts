// A Sheet as its frame gets it (plugin/shared/sheet.ts says how it's kept): its index.html with its editor (web/sheet/) put
// in as it's served, so every Sheet has the newest one. Its rows are asked for after that, at SHEET_DIR/rows.json
// (./api/sheets.ts), and then what changes.

import { sheetShell } from "../plugin/shared/sheet.ts";
import { webAssets } from "./web-assets.ts";

// Where the editor's files are, beside the Sheet's own: a file of its can't have the name.
export const SHEET_DIR = "_sheet/";
export const SHEET_DATA = `${SHEET_DIR}rows.json`;
export async function sheetAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${SHEET_DIR}sheet.js` && path !== `${SHEET_DIR}sheet.css`) return null;
  return (await webAssets()).get(`sheet/${path.slice(SHEET_DIR.length)}`) || null;
}
export const sheetDocument = (title: string): string => sheetShell(title).replace(/<head>/i, () => `<head><link rel="stylesheet" href="${SHEET_DIR}sheet.css"><link rel="preload" href="${SHEET_DATA}" as="fetch" crossorigin><script src="${SHEET_DIR}sheet.js" defer></script>`);
