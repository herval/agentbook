// A whiteboard's rows in its frame (web/sheet/live.ts): a board, changed by the edits of plugin/shared/board.ts. An edit
// says only the fields that changed.

import { BoardError, ELEMENTS, META, PAGES, applyBoard, boardFrom, isElement, remember } from "../../plugin/shared/board.ts";
import type { Board, BoardDone, BoardEdit, Data } from "../../plugin/shared/board.ts";
import { Live } from "../sheet/live.ts";
import type { Changes } from "../sheet/live.ts";

// What changed on the server. An element that didn't is the same object still.
export function take(was: Board, c: Changes): Board {
  let { meta, pages } = was;
  let elements: Map<string, Data> | null = null;
  for (const [path, data] of c.rows) {
    if (path === META) meta = data as Data;
    else if (path === PAGES) pages = data as Data;
    else if (isElement(path)) (elements ||= new Map(was.elements)).set(path.slice(ELEMENTS.length), data as Data);
  }
  if (c.ids.board && !c.ids.board.includes("pages") && Object.keys(pages).length) pages = {};
  if (c.ids.elements) {
    const has = new Set(c.ids.elements);
    for (const id of (elements || was.elements).keys()) if (!has.has(id)) (elements ||= new Map(was.elements)).delete(id);
  }
  return meta === was.meta && pages === was.pages && !elements ? was : { meta, pages, elements: elements || was.elements };
}
export class Store extends Live<Board, BoardEdit, BoardDone> {
  constructor(then: () => void, say: (message: string) => void) {
    const known = new Set<string>(); // the wrong elements there were, for an undo or a paste
    super(
      {
        rows: "_board/rows.json",
        op: "board",
        from: boardFrom,
        take(was, c) {
          const now = take(was, c);
          if (now !== was) for (const [id, d] of was.elements) if (now.elements.get(id) !== d) remember(known, id, d);
          return now;
        },
        ids: (b) => [
          ["elements", [...b.elements.keys()]],
          ["board", Object.keys(b.pages).length ? ["pages"] : []],
        ],
        make(b, edits) {
          const done = applyBoard(b, edits, known);
          return { done, now: done.board };
        },
        refuses: BoardError,
      },
      then,
      say,
    );
  }
}
