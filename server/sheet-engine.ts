// The engine that calculates a Sheet's formulas (web/calc/, built by ./web-assets.ts), loaded the first time one is:
// its JavaScript as a module made of its text, and its WebAssembly unpacked.

import zlib from "node:zlib";
import { webAssets } from "./web-assets.ts";
import { log } from "./core/state.ts";
import type { Patterns } from "./sheet-functions.ts";

// What of Formualizer's workbook is used here. Rows and columns count from 1.
export interface Workbook {
  addSheet(name: string): void;
  setValues(sheet: string, row: number, column: number, rows: unknown[][]): unknown;
  setValue(sheet: string, row: number, column: number, value: unknown): void;
  setFormula(sheet: string, row: number, column: number, formula: string): void;
  evaluateAllWithDelta(options: { maxDeltaRecords: number }): { changed: { sheet: string; startRow: number; endRow: number; startColumn: number; endColumn: number }[]; overflowSheets: string[] };
  evaluateCell(sheet: string, row: number, column: number): unknown;
  inspectCell(cell: { sheet: string; row: number; column: number }): { cell: { formula: string | null; value: unknown; spill: null | { role: "anchor"; extent: { startRow: number; endRow: number; startColumn: number; endColumn: number } } | { role: "member"; anchor: { row: number; column: number } } } };
  sheet(name: string): { getValue(row: number, column: number): unknown; readRange(top: number, left: number, bottom: number, right: number): unknown[][]; free(): void };
  registerFunction(name: string, fn: (...args: any[]) => any, options?: object): void;
  free(): void;
}
export interface Engine {
  new (options: object): Workbook;
  patterns: Patterns;
}

let loading: Promise<Engine | null> | null = null;
// Null when it isn't in this build: the page was built where Formualizer wasn't installed.
export function sheetEngine(): Promise<Engine | null> {
  return (loading ||= (async () => {
    const assets = await webAssets();
    const js = assets.get("calc/engine.js");
    const wasm = assets.get("calc/engine.wasm.br");
    if (!js || !wasm) return null;
    const { start } = (await import(`data:text/javascript;base64,${js.body.toString("base64")}`)) as { start(wasm: Uint8Array): Engine };
    return start(new Uint8Array(zlib.brotliDecompressSync(wasm.body)));
  })().catch((e) => {
    log(`sheets: couldn't load the engine for formulas (${(e as Error).message})`);
    loading = null;
    return null;
  }));
}
