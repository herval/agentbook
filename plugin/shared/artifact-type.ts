// What type an artifact is (design/unified-artifacts.md): a doc is a note, and the rest are a page record's. A grid of
// widgets is a dashboard, and one kept as files (kind "artifact") is what the file that marks them says: a canvas lays
// out screens (canvas.json), slides are a deck (deck.json), a sheet is a workbook (sheet.json), a whiteboard is a board
// (board.json), a dashboard with a layout of its own names its datasets (dashboard.json), a design system names itself
// and its parts (design-system.json), and a 3D model says what its meshes and its scene are (model.json, beside one of
// those: other tools' files have that name too). A page, HTML of its own, has none. (Its type was "app" until 2026-12-21: only old
// addresses still say so, web/lib/route.ts.)
//
// This is the one place that says so: the page, the server and agentbook-cli all ask here. No Node here.

import { BOARD_JSON } from "./board.ts";
import { CANVAS_JSON } from "./canvas.ts";
import { DASH_JSON } from "./dash-page.ts";
import { DECK_JSON } from "./deck.ts";
import { DESIGN_JSON } from "./design-system.ts";
import { MODEL_JSON, isModel } from "./model.ts";
import { SHEET_JSON } from "./sheet.ts";

export type PageType = "page" | "canvas" | "slides" | "sheet" | "whiteboard" | "dashboard" | "design system" | "3D model";

// The files that mark a type, first one there wins.
const MARKS: [string, PageType][] = [
  [CANVAS_JSON, "canvas"],
  [DECK_JSON, "slides"],
  [SHEET_JSON, "sheet"],
  [BOARD_JSON, "whiteboard"],
  [DASH_JSON, "dashboard"],
  [DESIGN_JSON, "design system"],
];
// An artifact's, by its files: a map of them by their paths, or a contact's list of them.
export function typeOfFiles(files: Record<string, unknown> | { path?: unknown }[] | null | undefined): PageType {
  const has = Array.isArray(files) ? (p: string) => files.some((f) => f?.path === p) : (p: string) => !!files?.[p];
  const marked = MARKS.find(([p]) => has(p))?.[1];
  if (marked || !has(MODEL_JSON)) return marked ?? "page";
  return isModel(Array.isArray(files) ? files.map((f) => String(f?.path)) : Object.keys(files!)) ? "3D model" : "page";
}
// A page record's. (`type`: what its files made it, on a row that comes without them: server/side.ts's briefArtifact.)
export const typeOfPage = (p: { kind?: string; type?: PageType; files?: Record<string, unknown> | { path?: unknown }[] } | null | undefined): PageType => (p?.kind === "artifact" ? p.type || typeOfFiles(p.files) : "dashboard");
// The tool an agent changes one with.
const TOOLS: Partial<Record<PageType, string>> = { sheet: "ab_sheet", whiteboard: "ab_artifact_data (ab_artifact_guide, topic whiteboard)" };
export const changedWith = (p: Parameters<typeof typeOfPage>[0]): string =>
  p?.kind === "dashboard" ? "ab_dashboard_write" : p?.kind !== "artifact" ? "ab_page_write" : TOOLS[typeOfPage(p)] || "ab_artifact_write";
// Whether an artifact is its rows, which its type reads as it opens: a Sheet or a whiteboard. A page's rows are what
// people put in it.
export const isItsRows = (p: Parameters<typeof typeOfPage>[0]): boolean => ["sheet", "whiteboard"].includes(typeOfPage(p));
