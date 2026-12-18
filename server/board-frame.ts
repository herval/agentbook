// A whiteboard as its frame gets it (plugin/shared/board.ts says how it's kept): its index.html with the board (web/board/)
// put in as it's served, so every whiteboard has the newest one. Its rows are asked for after that, at BOARD_DATA
// (./api/boards.ts), and then what changes.

import { boardShell } from "../plugin/shared/board.ts";
import { webAssets } from "./web-assets.ts";

// Where the board's files are, beside the whiteboard's own.
const DIR = "_board/";
export const BOARD_DATA = `${DIR}rows.json`;
export async function boardAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${DIR}board.js` && path !== `${DIR}board.css`) return null;
  return (await webAssets()).get(`board/${path.slice(DIR.length)}`) || null;
}
export const boardDocument = (title: string): string => boardShell(title).replace(/<head>/i, () => `<head><link rel="stylesheet" href="${DIR}board.css"><link rel="preload" href="${BOARD_DATA}" as="fetch" crossorigin><script src="${DIR}board.js" defer></script>`);
