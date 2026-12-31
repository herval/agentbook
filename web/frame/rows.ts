// What a whiteboard and a Sheet have alike in their frames, whose editors are @open-relics/react's: rows that are all here
// as one opens, then those that change, asked for when agentbook's page says some did. Without a rev they don't change: an
// older version, or one shown where its rows aren't.
//
// What's changed here goes to the server as edits, and the answer has all that changed since. One call at a time, as each
// says which rows are here by then.

import { rowsMark } from "../../plugin/shared/app-rows.ts";

export type Row = Record<string, unknown>;
interface Changes {
  rev: number;
  rows: [path: string, data: Row][];
  // The rows a collection has now, where they aren't the ones this has.
  ids: Record<string, string[]>;
}
// The frame's own line to agentbook (server/app-bridge.ts).
const bridge = (window as { agentbookFrame?: { call(op: string, args?: object, ms?: number): Promise<unknown> } }).agentbookFrame;
export const call = <T>(op: string, args: object = {}, ms?: number): Promise<T> => (bridge ? (bridge.call(op, args, ms) as Promise<T>) : Promise.reject(new Error("alone")));
// An editor of theirs takes back a change that's refused, and says why.
const refused = (why: string): Error => Object.assign(new Error(why), { name: "Refused" });
const inPath = (path: string): [collection: string, id: string] => ((at) => [path.slice(0, at), path.slice(at + 1)])(path.indexOf("/"));

export class Rows {
  now: ReadonlyMap<string, Row> = new Map();
  again = 3000; // ms until what didn't get there is sent again
  #of: "board" | "sheet"; // its calls are board.since and board.edit
  #first: string; // the row that says how the others are put together, which is never gone
  #rev = 0;
  #then = () => {};
  #line: Promise<unknown> = Promise.resolve();
  #asks = false;
  #saves = 0; // how many are on their way
  #late = false; // something else changed meanwhile
  constructor(of: "board" | "sheet", first: string) {
    this.#of = of;
    this.#first = first;
  }
  // What `now` is as of.
  get rev(): number {
    return this.#rev;
  }
  async open(): Promise<void> {
    const r = await fetch(`_${this.#of}/rows.json`);
    if (!r.ok) throw new Error("rows");
    const got = (await r.json()) as { rev?: number; rows: [string, Row][] };
    this.#rev = got.rev || 0;
    this.now = new Map(got.rows);
  }
  // `then` hears of what changes from now on; and it's asked for once a minute anyway, as a word can get lost. -> who's
  // looking, when they may change it.
  async watch(then: () => void): Promise<{ id?: string; name?: string } | null> {
    if (!this.#rev) return null;
    this.#then = then;
    addEventListener("message", (e) => {
      if (e.source === parent && e.data?.agentbook === 1 && e.data.type === "changed") this.ask();
    });
    setInterval(() => document.visibilityState === "visible" && this.ask(), 60e3);
    if ((await call("db.watch").catch(() => null)) == null) return null;
    this.ask();
    const user = await call<{ me?: { id?: string; name?: string }; can?: Record<string, boolean> } | null>("use", { name: "user" }).catch(() => null);
    return user?.can?.["data.write"] ? user.me || {} : null;
  }
  // One that hasn't gone out yet says as much.
  ask(): void {
    if (this.#asks) return;
    this.#asks = true;
    void this.#next(async () => {
      this.#asks = false;
      if (await this.#call("since")) this.#tell();
    }).catch(() => {}); // asked again at the next word of a change
  }
  // While something changed here is on its way, all that changed comes with the answer to that: without it, an older cell would
  // go over what was just typed.
  #tell(): void {
    this.#late = this.#saves > 0;
    if (!this.#late) this.#then();
  }
  // Once the server has it, `now` is what there is with it. One it may have made, its answer lost, goes again by the same key,
  // and is made once.
  async save(change: object, say: (text: string) => void): Promise<void> {
    const key = crypto.getRandomValues(new Uint32Array(3)).join("-");
    this.#saves++;
    try {
      for (;;) {
        try {
          return void (await this.#next(() => this.#call("edit", { key, ...change })));
        } catch (e) {
          const { code, message } = e as { code?: string; message?: string };
          if (code !== "unavailable" || /^Couldn't/.test(message || "")) throw refused(message || "Couldn't save.");
        }
        say("Not saved yet: agentbook is offline.");
        await new Promise((r) => setTimeout(r, this.again));
      }
    } catch (e) {
      // The editor puts back what was there before this one, which has nothing of what others changed meanwhile.
      if (this.#late) setTimeout(() => this.#then());
      throw e;
    } finally {
      this.#saves--;
      this.#late = false;
    }
  }
  #next<T>(run: () => Promise<T>): Promise<T> {
    const on = this.#line.then(run);
    this.#line = on.catch(() => {});
    return on;
  }
  // -> whether anything changed.
  async #call(op: string, more: object = {}): Promise<boolean> {
    const has = new Map<string, string[]>();
    for (const path of this.now.keys()) {
      const [of, id] = inPath(path);
      if (path !== this.#first) (has.get(of) || has.set(of, []).get(of)!).push(id);
    }
    const marks = Object.fromEntries([...has].map(([of, ids]) => [of, rowsMark(ids.sort())]));
    return this.#take(await call<Changes | null>(`${this.#of}.${op}`, { ...more, since: this.#rev, marks }));
  }
  #take(c: Changes | null): boolean {
    if (!c || c.rev < this.#rev) return false;
    this.#rev = c.rev;
    const now = new Map([...this.now, ...c.rows]);
    const has = new Map(Object.entries(c.ids).map(([of, ids]) => [of, new Set(ids)]));
    for (const path of now.keys()) {
      const [of, id] = inPath(path);
      if (path !== this.#first && has.get(of)?.has(id) === false) now.delete(path);
    }
    if (!c.rows.length && now.size === this.now.size) return false;
    this.now = now;
    return true;
  }
}
