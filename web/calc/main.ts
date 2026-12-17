// The spreadsheet engine a Sheet's formulas are calculated with, Formualizer, as one module that the server loads
// (server/sheet-engine.ts, server/sheet-calc.ts): its JavaScript, with its WebAssembly given to `start`. It's built with the
// page's files (server/web-assets.ts) as the server can't read node_modules under Node's permission model, and the
// one-file build has none.

import * as glue from "formualizer/pkg/formualizer_wasm_bg.js";
import { Workbook } from "formualizer";

export function start(wasm: BufferSource): typeof Workbook {
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm), { "./formualizer_wasm_bg.js": glue as unknown as WebAssembly.ModuleImports });
  glue.__wbg_set_wasm(exports);
  (exports.__wbindgen_start as () => void)();
  return Workbook;
}
