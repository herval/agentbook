import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import type { PairedBrowser } from "../../plugin/shared/chrome.ts";

export type BrowserRow = PairedBrowser & { user_id: string; origin: string; extension: string };

// What a person was asked to allow a thread in one of their Chromes. `act`: "" for tabs of the thread's own, or the button
// (a WorkNeed). `says`: the question's words, as JSON. `at`: when it was asked, or answered.
export interface AllowRow {
  id: string;
  user_id: string;
  post: string;
  browser: string;
  act: string;
  says: string;
  answer: "yes" | "no" | null;
  at: string;
}

// Separate from web sign-ins and machine keys. Only the hash of a random
// Chrome credential is stored, with the exact hub and extension that paired.
export class BrowserTables {
  static id = "browsers";
  static schema = [
    `create table browsers (
       id text primary key, user_id text not null, origin text not null, extension text not null,
       token_hash text not null unique, name text not null, created text not null, seen text not null
     );
     create index browsers_user on browsers(user_id);`,
    `create table browser_allows (
       id text primary key, user_id text not null, post text not null, browser text not null, act text not null,
       says text not null, answer text, at text not null, unique (post, browser, act)
     );`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  of(user: string): PairedBrowser[] {
    return this.#db.prepare("select id, name, created, seen from browsers where user_id = ? order by created").all(user) as unknown as PairedBrowser[];
  }
  add(row: BrowserRow, hash: string) {
    this.#db.prepare("insert into browsers (id, user_id, origin, extension, token_hash, name, created, seen) values (?,?,?,?,?,?,?,?)")
      .run(row.id, row.user_id, row.origin, row.extension, hash, row.name, row.created, row.seen);
  }
  registered(hash: string) {
    return !!this.#db.prepare("select 1 from browsers where token_hash = ?").get(hash);
  }
  get(hash: string, origin: string, extension: string): BrowserRow | null {
    return this.#db.prepare("select id, user_id, origin, extension, name, created, seen from browsers where token_hash = ? and origin = ? and extension = ?")
      .get(hash, origin, extension) as unknown as BrowserRow || null;
  }
  seen(row: BrowserRow) {
    if (Date.parse(row.seen) < Date.now() - 60_000) this.#db.prepare("update browsers set seen = ? where id = ?").run(new Date().toISOString(), row.id);
  }
  allow(post: string, browser: string, act: string): AllowRow | null {
    return this.#db.prepare("select * from browser_allows where post = ? and browser = ? and act = ?").get(post, browser, act) as unknown as AllowRow || null;
  }
  allowById(id: string): AllowRow | null {
    return this.#db.prepare("select * from browser_allows where id = ?").get(id) as unknown as AllowRow || null;
  }
  putAllow(r: AllowRow) {
    // A button nobody answered about, or that was never pressed after a yes, is over in a month.
    this.#db.prepare("delete from browser_allows where act != '' and at < ?").run(new Date(Date.now() - 30 * 86400e3).toISOString());
    this.#db.prepare("insert or replace into browser_allows (id, user_id, post, browser, act, says, answer, at) values (?,?,?,?,?,?,?,?)")
      .run(r.id, r.user_id, r.post, r.browser, r.act, r.says, r.answer, r.at);
  }
  answerAllow(id: string, answer: "yes" | "no", at: string) {
    this.#db.prepare("update browser_allows set answer = ?, at = ? where id = ?").run(answer, at, id);
  }
  dropAllow(id: string) {
    this.#db.prepare("delete from browser_allows where id = ?").run(id);
  }
  dropAllows(post: string) {
    this.#db.prepare("delete from browser_allows where post = ?").run(post);
  }
  remove(user: string, id: string) {
    this.#db.prepare("delete from browser_allows where browser = ? and user_id = ?").run(id, user);
    return !!this.#db.prepare("delete from browsers where id = ? and user_id = ?").run(id, user).changes;
  }
}
