// A Sheet's rows in its frame (./live.ts): a workbook, changed by plugin/shared/sheet-edits.ts. An edit's answer has what
// the formulas come to.

import { SHAPE, inOrder, rowFrom, shapeFrom } from "../../plugin/shared/sheet.ts";
import { bookFrom, rowsIn } from "../../plugin/shared/sheet-book.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";
import { EditError, applyEdits } from "../../plugin/shared/sheet-edits.ts";
import type { Done, Edit } from "../../plugin/shared/sheet-edits.ts";
import { indexOf } from "../../plugin/shared/sheet-refs.ts";
import { Live, call } from "./live.ts";
import type { Changes } from "./live.ts";

export { call };
// What changed on the server. Rows that didn't are the same objects still.
function take(was: Book, c: Changes): Book {
  if (!c.rows.length && !Object.keys(c.ids).length) return was;
  let { shape } = was;
  const by = new Map<string, [id: string, data: unknown][]>();
  for (const [path, data] of c.rows) {
    const at = path.indexOf("/");
    if (path !== SHAPE) (by.get(path.slice(0, at)) || by.set(path.slice(0, at), []).get(path.slice(0, at))!).push([path.slice(at + 1), data]);
    else if (!("error" in shapeFrom(data))) shape = shapeFrom(data) as Book["shape"];
  }
  const rows: Book["rows"] = new Map();
  for (const t of shape.tabs) {
    const had = rowsIn(was, t.id);
    const ids = c.ids[t.id];
    if (!by.has(t.id) && !ids) {
      rows.set(t.id, had);
      continue;
    }
    const at = indexOf(had);
    let now = [...had];
    let moved = false;
    for (const [id, data] of by.get(t.id) || []) {
      const y = at.get(id);
      const row = rowFrom(id, data);
      if (y == null) now.push(row);
      else now[y] = row;
      moved ||= y == null || had[y].at !== row.at;
    }
    if (ids) {
      const has = new Set(ids);
      now = now.filter((r) => has.has(r.id));
    }
    rows.set(t.id, moved ? now.sort(inOrder) : now);
  }
  return { shape, rows };
}
export class Store extends Live<Book, Edit, Done> {
  constructor(then: () => void, say: (message: string) => void) {
    super(
      {
        rows: "_sheet/rows.json",
        op: "sheet",
        from: (rows) => (rows.length ? bookFrom(rows) : { shape: { locale: "en-US", tabs: [] }, rows: new Map() }),
        take,
        ids: (book) => [...book.rows].map(([t, rows]): [string, string[]] => [t, rows.map((r) => r.id)]),
        make(book, edits) {
          const done = applyEdits(book, edits);
          return { done, now: done.book };
        },
        refuses: EditError,
      },
      then,
      say,
    );
  }
  get book(): Book {
    return this.now;
  }
}
