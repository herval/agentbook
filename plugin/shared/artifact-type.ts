// What type an artifact is (design/unified-artifacts.md): a doc is a note, and the rest are a page record's, by its kind
// and, for an app's files (kind "artifact"), by the one that marks them: a canvas lays out screens (canvas.json), slides
// are a deck (deck.json), a sheet is a workbook (sheet.json), and a dashboard with a layout of its own names its datasets
// (dashboard.json). An app has none.
//
// This is the one place that says so: the page, the server and agentbook-cli all ask here. No Node here.

import { CANVAS_JSON } from "./canvas.ts";
import { DASH_JSON } from "./dash-page.ts";
import { DECK_JSON } from "./deck.ts";
import { SHEET_JSON } from "./sheet.ts";

export type FilesType = "canvas" | "slides" | "sheet" | "dashboard" | "app";
export type PageType = "page" | FilesType;

// The files that mark a type, first one there wins.
const MARKS: [string, FilesType][] = [
  [CANVAS_JSON, "canvas"],
  [DECK_JSON, "slides"],
  [SHEET_JSON, "sheet"],
  [DASH_JSON, "dashboard"],
];
// An artifact's, by its files: a map of them by their paths, or a contact's list of them.
export function typeOfFiles(files: Record<string, unknown> | { path?: unknown }[] | null | undefined): FilesType {
  const has = Array.isArray(files) ? (p: string) => files.some((f) => f?.path === p) : (p: string) => !!files?.[p];
  return MARKS.find(([p]) => has(p))?.[1] ?? "app";
}
// A page record's.
export const typeOfPage = (p: { kind?: string; files?: Record<string, unknown> | { path?: unknown }[] } | null | undefined): PageType => (p?.kind === "dashboard" ? "dashboard" : p?.kind === "artifact" ? typeOfFiles(p.files) : "page");
