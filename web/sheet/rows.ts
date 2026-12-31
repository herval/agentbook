// What someone changed in a Sheet, as @open-relics/react's editor hands it over and as the server takes it
// (server/sheet-rows.ts): there a cell comes whole, as another person may have put something else in it by then.

import { mergeRow } from "@open-relics/react/editor/standalone/sheet";
import type { RowChanges } from "@open-relics/react/editor/standalone/sheet";
import { isObj, merged } from "../../plugin/shared/app-rows.ts";
import { SHAPE, isFormula } from "../../plugin/shared/sheet.ts";
import type { Row } from "../frame/rows.ts";

type Change = { set: Row; new?: true; when?: object } | null;
// `rows`: as they are here, which the change was made in.
export function savedFrom(change: RowChanges, rows: ReadonlyMap<string, Row>): { rows: Record<string, Change>; shape?: { was?: Row; now: Row } } {
  const out: Record<string, Change> = {};
  let shape: { was?: Row; now: Row } | undefined;
  for (const [path, c] of Object.entries(change)) {
    const was = rows.get(path);
    if (path === SHAPE) {
      const now = mergeRow(was, c) as Row | undefined;
      if (now) shape = { was, now };
    } else if (!c) out[path] = null;
    else if ("put" in c) out[path] = { set: c.put as Row, new: true };
    else {
      const { cells, ...set } = c.set;
      const had = isObj(was?.cells) ? was.cells : {};
      const whole = isObj(cells) && Object.fromEntries(Object.keys(cells).map((id) => [id, isFormula(cells[id]) ? merged({}, cells[id] as unknown as Row) : (merged(had, { [id]: cells[id] })[id] ?? null)]));
      out[path] = { set: { ...set, ...(whole ? { cells: whole } : {}) }, ...(c.when ? { when: c.when } : {}) };
    }
  }
  return { rows: out, ...(shape ? { shape } : {}) };
}
