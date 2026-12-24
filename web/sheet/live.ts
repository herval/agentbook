// What a Sheet (./store.ts) and a whiteboard (web/board/store.ts) have alike in their frames: rows that are all here as it
// opens, then those that change, asked for when agentbook's page says some did. Without a rev they don't change: an older
// version, or one shown where its rows aren't.
//
// An edit shows at once: `now` is what the server has (`#base`) with the edits it hasn't answered made in it again, in
// order. They're sent one at a time, and the answer has what changed. Every edit comes with the ones that undo it, which
// is what undo and redo send.

import { rowsMark } from "../../plugin/shared/app-rows.ts";

export interface Changes {
  rev: number;
  rows: [path: string, data: unknown][];
  // The rows a collection has now, where they aren't the ones this has.
  ids: Record<string, string[]>;
}
// The frame's own line to agentbook (server/app-bridge.ts).
const bridge = (window as { agentbookFrame?: { call(op: string, args?: object, ms?: number): Promise<unknown> } }).agentbookFrame;
export const call = <T>(op: string, args: object = {}, ms?: number): Promise<T> => (bridge ? (bridge.call(op, args, ms) as Promise<T>) : Promise.reject(new Error("alone")));

interface Waiting<E> {
  key: string;
  edits: E[];
  back: E[]; // what undoes them
  steps: E[][] | null; // which steps they were the last of, when it's an undo or a redo
}
// How one kind is made of its rows, and changed.
export interface How<T, E, D extends { back: E[] }> {
  rows: string; // where all of them are, beside its page
  op: string; // "sheet": its calls are sheet.since and sheet.edit
  from(rows: [string, unknown][]): T;
  // With what changed on the server in it; itself when nothing of it did.
  take(was: T, c: Changes): T;
  ids(of: T): Iterable<[collection: string, ids: string[]]>;
  make(of: T, edits: E[]): { done: D; now: T };
  refuses: new (message: string) => Error; // what `make` throws when an edit can't be made
}
const UNDO_MAX = 200;
export class Live<T, E, D extends { back: E[] }> {
  rev = 0;
  live = false;
  canEdit = false;
  me: { id?: string; name?: string } = {}; // who's looking, once it's known
  now: T;
  #how: How<T, E, D>;
  #base: T;
  #waiting: Waiting<E>[] = [];
  #sending = false;
  #undo: E[][] = [];
  #redo: E[][] = [];
  #refused: E[] | null = null; // the last step of theirs that was
  // What to do once some changed, and what to say when an edit can't be made.
  #then: () => void;
  #say: (message: string) => void;
  #asking = false;
  #again = false;
  constructor(how: How<T, E, D>, then: () => void, say: (message: string) => void) {
    this.#how = how;
    this.now = this.#base = how.from([]);
    this.#then = then;
    this.#say = say;
  }

  async open(): Promise<void> {
    const r = await fetch(this.#how.rows);
    if (!r.ok) throw new Error("rows");
    const got = (await r.json()) as { rev?: number; rows: [string, unknown][] };
    this.rev = got.rev || 0;
    this.live = !!got.rev;
    this.now = this.#base = this.#how.from(got.rows);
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
    const user = await call<{ me?: { id?: string; name?: string }; can?: Record<string, boolean> } | null>("use", { name: "user" }).catch(() => null);
    if (!user?.can?.["data.write"]) return;
    this.me = user.me || {};
    this.canEdit = true;
    this.#then();
  }
  // Which rows each collection has, as the server marks them.
  marks(): Record<string, string> {
    return Object.fromEntries([...this.#how.ids(this.#base)].filter(([, ids]) => ids.length).map(([of, ids]) => [of, rowsMark([...ids].sort())]));
  }
  async ask(): Promise<void> {
    if (this.#asking || this.#sending) return void (this.#again = true);
    this.#asking = true;
    try {
      this.take(await call<Changes>(`${this.#how.op}.since`, { since: this.rev, marks: this.marks() }));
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
  take(c: Changes | null): boolean {
    if (!c || c.rev < this.rev) return false;
    this.rev = c.rev;
    const now = this.#how.take(this.#base, c);
    if (now === this.#base) return false;
    this.#base = now;
    return this.#made();
  }
  // As it's shown: the server's, with the edits it hasn't answered.
  #made(): true {
    let now = this.#base;
    for (const w of this.#waiting) {
      try {
        ({ now } = this.#how.make(now, w.edits));
      } catch {
        // It's refused as it's sent, and said then.
      }
    }
    this.now = now;
    this.#then();
    return true;
  }

  /* ---------- edits ---------- */

  // Made here and on their way to the server; null when they can't be. `undoes`: which way an undo or a redo goes.
  edit(edits: E[], undoes: "" | "undo" | "redo" = ""): D | null {
    if (!this.canEdit || !edits.length) return null;
    let made: { done: D; now: T };
    try {
      made = this.#how.make(this.now, edits);
    } catch (e) {
      if (!(e instanceof this.#how.refuses)) throw e;
      this.#say(`Couldn't ${undoes || "save"}: ${e.message[0].toLowerCase()}${e.message.slice(1)}`);
      return null;
    }
    const { done } = made;
    if (!done.back.length) return done;
    if (undoes === "undo") this.#redo.push(done.back);
    else this.#undo.push(done.back);
    if (!undoes) this.#redo = [];
    if (this.#undo.length > UNDO_MAX) this.#undo.shift();
    this.now = made.now;
    this.#waiting.push({ key: crypto.getRandomValues(new Uint32Array(3)).join("-"), edits, back: done.back, steps: undoes === "undo" ? this.#undo : undoes ? this.#redo : null });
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
  undo(): D | null {
    return this.#step(this.#undo, "undo");
  }
  redo(): D | null {
    return this.#step(this.#redo, "redo");
  }
  #step(steps: E[][], undoes: "undo" | "redo"): D | null {
    const step = steps.pop();
    if (!step) return null;
    const done = this.edit(step, undoes);
    if (!done) this.#keep(steps, step);
    return done;
  }
  // One that's refused is there to try again, as what's in its way may go. Refused once more, it isn't: those before it have
  // their turn.
  #keep(steps: E[][], step: E[]): void {
    if (step !== this.#refused) steps.push(step);
    this.#refused = step;
    this.#then();
  }
  // The first that's waiting. One that the server may have made, its answer lost, goes again by the same key, and is made
  // once.
  async #send(): Promise<void> {
    if (this.#sending || this.#asking || !this.#waiting.length) return;
    this.#sending = true;
    const [first] = this.#waiting;
    let wait = 0;
    try {
      const c = await call<Changes>(`${this.#how.op}.edit`, { key: first.key, edits: first.edits, since: this.rev, marks: this.marks() });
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
        if (first.steps) this.#keep(first.steps, first.edits);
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
