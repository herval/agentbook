// A Sheet's rows in its frame: all of them as it opens (server/sheet-frame.ts), then those that change, asked for when
// agentbook's page says some did. Without a rev they don't change: an older version, or one shown where its rows aren't.
//
// An edit (plugin/shared/sheet-edits.ts) shows at once: `book` is the workbook the server has (`#base`) with the edits it
// hasn't answered made in it again, in order. They're sent one at a time, and the answer has what changed, with what the
// formulas come to. Every edit comes with the ones that undo it, which is what undo and redo send.

import { rowsMark } from "../../plugin/shared/app-rows.ts";
import { SHAPE, inOrder, rowFrom, shapeFrom } from "../../plugin/shared/sheet.ts";
import { bookFrom, rowsIn } from "../../plugin/shared/sheet-book.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";
import { EditError, applyEdits } from "../../plugin/shared/sheet-edits.ts";
import type { Done, Edit } from "../../plugin/shared/sheet-edits.ts";
import { indexOf } from "../../plugin/shared/sheet-refs.ts";

export interface Changes {
  rev: number;
  rows: [path: string, data: unknown][];
  // The rows a tab has now, where they aren't the ones this has.
  ids: Record<string, string[]>;
}
// The frame's own line to agentbook (server/app-bridge.ts).
const bridge = (window as { agentbookFrame?: { call(op: string, args?: object, ms?: number): Promise<unknown> } }).agentbookFrame;
export const call = <T>(op: string, args: object = {}, ms?: number): Promise<T> => (bridge ? (bridge.call(op, args, ms) as Promise<T>) : Promise.reject(new Error("alone")));

interface Waiting {
  key: string;
  edits: Edit[];
  back: Edit[]; // what undoes them
}
const UNDO_MAX = 200;
export class Store {
  rev = 0;
  live = false;
  canEdit = false;
  book: Book = { shape: { locale: "en-US", tabs: [] }, rows: new Map() };
  #base: Book = this.book;
  #waiting: Waiting[] = [];
  #sending = false;
  #undo: Edit[][] = [];
  #redo: Edit[][] = [];
  // What to do once some changed, and what to say when an edit can't be made.
  #then: () => void;
  #say: (message: string) => void;
  #asking = false;
  #again = false;
  constructor(then: () => void, say: (message: string) => void) {
    this.#then = then;
    this.#say = say;
  }

  async open(): Promise<void> {
    const r = await fetch("_sheet/rows.json");
    if (!r.ok) throw new Error("rows");
    const got = (await r.json()) as { rev?: number; rows: [string, unknown][] };
    this.rev = got.rev || 0;
    this.live = !!got.rev;
    this.book = this.#base = bookFrom(got.rows);
    if (this.live) void this.#watch();
  }
  // Told of changes from now on; and once a minute anyway, as a word can get lost.
  async #watch(): Promise<void> {
    addEventListener("message", (e) => {
      if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "changed") void this.ask();
    });
    setInterval(() => document.visibilityState === "visible" && void this.ask(), 60e3);
    if ((await call("db.watch").catch(() => null)) == null) return void (this.live = false);
    void this.ask();
    const user = await call<{ can?: Record<string, boolean> } | null>("use", { name: "user" }).catch(() => null);
    if (!user?.can?.["data.write"]) return;
    this.canEdit = true;
    this.#then();
  }
  // Which rows each tab has, as the server marks them.
  marks(): Record<string, string> {
    return Object.fromEntries([...this.#base.rows].filter(([, rows]) => rows.length).map(([t, rows]) => [t, rowsMark(rows.map((r) => r.id).sort())]));
  }
  async ask(): Promise<void> {
    if (this.#asking || this.#sending) return void (this.#again = true);
    this.#asking = true;
    try {
      this.take(await call<Changes>("sheet.since", { since: this.rev, marks: this.marks() }));
    } catch {
      // Asked again at the next word of a change.
    } finally {
      this.#asking = false;
      this.#next();
    }
  }
  #next(): void {
    if (this.#waiting.length) return void this.#send();
    if (!this.#again) return;
    this.#again = false;
    void this.ask();
  }
  // What changed on the server. Rows that didn't are the same objects still.
  take(c: Changes | null): boolean {
    if (!c || c.rev < this.rev) return false;
    this.rev = c.rev;
    if (!c.rows.length && !Object.keys(c.ids).length) return false;
    let { shape } = this.#base;
    const by = new Map<string, [id: string, data: unknown][]>();
    for (const [path, data] of c.rows) {
      const at = path.indexOf("/");
      if (path !== SHAPE) (by.get(path.slice(0, at)) || by.set(path.slice(0, at), []).get(path.slice(0, at))!).push([path.slice(at + 1), data]);
      else if (!("error" in shapeFrom(data))) shape = shapeFrom(data) as Book["shape"];
    }
    const rows: Book["rows"] = new Map();
    for (const t of shape.tabs) {
      const had = rowsIn(this.#base, t.id);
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
    this.#base = { shape, rows };
    return this.#made();
  }
  // The workbook as it's shown: the server's, with the edits it hasn't answered.
  #made(): true {
    let { book } = { book: this.#base };
    for (const w of this.#waiting) {
      try {
        book = applyEdits(book, w.edits).book;
      } catch {
        // It's refused as it's sent, and said then.
      }
    }
    this.book = book;
    this.#then();
    return true;
  }

  /* ---------- edits ---------- */

  // Made here and on their way to the server; null when they can't be. `undoes`: which way an undo or a redo goes.
  edit(edits: Edit[], undoes: "" | "undo" | "redo" = ""): Done | null {
    if (!this.canEdit || !edits.length) return null;
    let done: Done;
    try {
      done = applyEdits(this.book, edits);
    } catch (e) {
      if (!(e instanceof EditError)) throw e;
      this.#say(`Couldn't ${undoes || "save"}: ${e.message[0].toLowerCase()}${e.message.slice(1)}`);
      return null;
    }
    if (!done.back.length) return done;
    if (undoes === "undo") this.#redo.push(done.back);
    else this.#undo.push(done.back);
    if (!undoes) this.#redo = [];
    if (this.#undo.length > UNDO_MAX) this.#undo.shift();
    this.book = done.book;
    this.#waiting.push({ key: crypto.getRandomValues(new Uint32Array(3)).join("-"), edits, back: done.back });
    this.#then();
    void this.#send();
    return done;
  }
  get undoes(): boolean {
    return this.#undo.length > 0;
  }
  get redoes(): boolean {
    return this.#redo.length > 0;
  }
  undo(): Done | null {
    const back = this.#undo.pop();
    return back ? this.edit(back, "undo") : null;
  }
  redo(): Done | null {
    const again = this.#redo.pop();
    return again ? this.edit(again, "redo") : null;
  }
  // The first that's waiting. One that the server may have made, its answer lost, goes again by the same key, and is made
  // once.
  async #send(): Promise<void> {
    if (this.#sending || this.#asking || !this.#waiting.length) return;
    this.#sending = true;
    const [first] = this.#waiting;
    let wait = 0;
    try {
      const c = await call<Changes>("sheet.edit", { key: first.key, edits: first.edits, since: this.rev, marks: this.marks() });
      this.#waiting.shift();
      if (!this.take(c)) this.#made();
    } catch (e) {
      const { code, message } = e as { code?: string; message?: string };
      if (code === "unavailable" && !/^Couldn't/.test(message || "")) {
        wait = 3000;
        this.#say("Not saved yet: agentbook is offline.");
      } else {
        this.#waiting.shift();
        for (const list of [this.#undo, this.#redo]) if (list.includes(first.back)) list.splice(list.indexOf(first.back), 1);
        this.#say(message || "Couldn't save.");
        this.#made();
      }
    }
    if (wait) await new Promise((r) => setTimeout(r, wait));
    this.#sending = false;
    this.#next();
  }
  get saving(): boolean {
    return this.#waiting.length > 0;
  }
}
