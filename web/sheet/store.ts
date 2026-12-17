// A Sheet's rows in its frame: all of them as it opens (server/sheet-frame.ts), then those that change, asked for when
// agentbook's page says some did. Without a rev they don't change: an older version, or one shown where its rows aren't.

import { rowsMark } from "../../plugin/shared/app-rows.ts";
import { SHAPE } from "../../plugin/shared/sheet.ts";
import { bookFrom } from "../../plugin/shared/sheet-book.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";

export interface Changes {
  rev: number;
  rows: [path: string, data: unknown][];
  // The rows a tab has now, where they aren't the ones this has.
  ids: Record<string, string[]>;
}
// The frame's own line to agentbook (server/app-bridge.ts).
const bridge = (window as { agentbookFrame?: { call(op: string, args?: object, ms?: number): Promise<unknown> } }).agentbookFrame;
export const call = <T>(op: string, args: object = {}, ms?: number): Promise<T> => bridge!.call(op, args, ms) as Promise<T>;

const tabOf = (path: string) => path.slice(0, path.indexOf("/"));
export class Store {
  rev = 0;
  live = false;
  book: Book = { shape: { locale: "en-US", tabs: [] }, rows: new Map() };
  #raw = new Map<string, unknown>();
  // What to do once some changed.
  #then: () => void;
  #asking = false;
  #again = false;
  constructor(then: () => void) {
    this.#then = then;
  }

  async open(): Promise<void> {
    const r = await fetch("_sheet/rows.json");
    if (!r.ok) throw new Error("rows");
    const got = (await r.json()) as { rev?: number; rows: [string, unknown][] };
    this.#raw = new Map(got.rows);
    this.rev = got.rev || 0;
    this.live = !!got.rev;
    this.book = bookFrom(this.#raw);
    if (this.live) void this.#watch();
  }
  // Told of changes from now on; and once a minute anyway, as a word can get lost.
  async #watch(): Promise<void> {
    addEventListener("message", (e) => {
      if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "changed") void this.ask();
    });
    setInterval(() => document.visibilityState === "visible" && void this.ask(), 60e3);
    if ((await call("db.watch").catch(() => null)) == null) this.live = false;
    else void this.ask();
  }
  // Which rows each tab has, as the server marks them.
  marks(): Record<string, string> {
    const by = new Map<string, string[]>();
    for (const path of this.#raw.keys()) if (path !== SHAPE) (by.get(tabOf(path)) || by.set(tabOf(path), []).get(tabOf(path))!).push(path.slice(path.indexOf("/") + 1));
    return Object.fromEntries([...by].map(([t, ids]) => [t, rowsMark(ids.sort())]));
  }
  async ask(): Promise<void> {
    if (this.#asking) return void (this.#again = true);
    this.#asking = true;
    try {
      this.take(await call<Changes>("sheet.since", { since: this.rev, marks: this.marks() }));
    } catch {
      // Asked again at the next word of a change.
    } finally {
      this.#asking = false;
      if (this.#again) {
        this.#again = false;
        void this.ask();
      }
    }
  }
  take(c: Changes | null): void {
    if (!c || c.rev < this.rev) return;
    this.rev = c.rev;
    if (!c.rows.length && !Object.keys(c.ids).length) return;
    for (const [path, data] of c.rows) this.#raw.set(path, data);
    for (const [tab, ids] of Object.entries(c.ids)) {
      const has = new Set(ids);
      for (const path of [...this.#raw.keys()]) if (path !== SHAPE && tabOf(path) === tab && !has.has(path.slice(tab.length + 1))) this.#raw.delete(path);
    }
    this.book = bookFrom(this.#raw);
    this.#then();
  }
}
