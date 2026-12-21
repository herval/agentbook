import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import type { PairedBrowser } from "../../plugin/shared/chrome.ts";

export type BrowserRow = PairedBrowser & { user_id: string; origin: string; extension: string };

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
  remove(user: string, id: string) {
    return !!this.#db.prepare("delete from browsers where id = ? and user_id = ?").run(id, user).changes;
  }
}
