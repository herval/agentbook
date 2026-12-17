// The phones with agentbook's app that a person paired with this page (server/api/phones.ts), and what each was
// already told of (server/phone-push.ts). storage.use(PhoneTables).
//
// phones: { id, user_id, name, platform ("ios" or "android"), key (the id of its passkey, in `passkeys`), created,
//   session (its sign-in's token, hashed, as auth_sessions has it), push (where its notifications go and the key
//   they're sealed with, sealed: secrets.ts; null while it takes none) }.
// phone_told: what went to a person's phones, by its key (question:<id>, needs:<thread>:<when>, …), kept 7 days, so a
//   page that restarts doesn't say it twice, and can take it back once it's seen to (`open`).

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import type { Iso } from "../../plugin/shared/types.ts";

// (A type, not an interface: a row node:sqlite reads is cast to it.)
export type PhoneRow = {
  id: string;
  user_id: string;
  name: string;
  platform: string;
  key: string;
  created: Iso;
  session: string | null;
  push: string | null;
  // When its sign-in was last used (auth_sessions), or null once that's over.
  seen: Iso | null;
};

export class PhoneTables {
  static id = "phones";
  static schema = [
    `create table phones (id text primary key, user_id text not null, name text not null, platform text not null, key text not null unique, created text not null, session text, push text);
     create index phones_user on phones (user_id);
     create table phone_told (user_id text not null, key text not null, at text not null, open integer not null default 1, primary key (user_id, key));`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }
  #rows(where: string, ...args: string[]): PhoneRow[] {
    return (this.#db.prepare(`select p.*, s.last_seen seen from phones p left join auth_sessions s on s.token_hash = p.session ${where} order by p.created`).all(...args) as PhoneRow[]).map((r) => ({ ...r }));
  }

  // A person's phones, the first paired first.
  of(uid: string): PhoneRow[] {
    return this.#rows("where p.user_id = ?", uid);
  }
  get(uid: string, id: string): PhoneRow | null {
    return this.#rows("where p.user_id = ? and p.id = ?", uid, id)[0] || null;
  }
  // The phone whose passkey is `key`.
  byKey(key: string): PhoneRow | null {
    return this.#rows("where p.key = ?", key)[0] || null;
  }
  // The phone signed in with this token (hashed).
  bySession(hash: string): PhoneRow | null {
    return this.#rows("where p.session = ?", hash)[0] || null;
  }
  // Who has a phone that takes notifications.
  told(): string[] {
    return (this.#db.prepare("select distinct user_id from phones where push is not null").all() as { user_id: string }[]).map((r) => r.user_id);
  }
  add(r: Omit<PhoneRow, "seen">): void {
    this.#db.prepare("insert into phones (id, user_id, name, platform, key, created, session, push) values (?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.user_id, r.name, r.platform, r.key, r.created, r.session, r.push);
  }
  setSession(id: string, hash: string | null): void {
    this.#db.prepare("update phones set session = ? where id = ?").run(hash, id);
  }
  setPush(id: string, sealed: string | null): void {
    this.#db.prepare("update phones set push = ? where id = ?").run(sealed, id);
  }
  remove(id: string): void {
    this.#db.prepare("delete from phones where id = ?").run(id);
  }

  // Whether `key` is new to a person's phones; it's theirs to have been told from now on.
  tell(uid: string, key: string, at: Iso): boolean {
    return Number(this.#db.prepare("insert into phone_told (user_id, key, at) values (?, ?, ?) on conflict do nothing").run(uid, key, at).changes) > 0;
  }
  // What they were told that's still up, by its key.
  up(uid: string): string[] {
    return (this.#db.prepare("select key from phone_told where user_id = ? and open = 1").all(uid) as { key: string }[]).map((r) => r.key);
  }
  // Seen to: no longer up.
  down(uid: string, key: string): void {
    this.#db.prepare("update phone_told set open = 0 where user_id = ? and key = ?").run(uid, key);
  }
  forgetTold(before: Iso): void {
    this.#db.prepare("delete from phone_told where at < ?").run(before);
  }
}
