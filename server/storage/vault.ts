// Each person's Vault (server/vault.ts): their named keys, each value sealed on its own (secrets.ts), and the log of
// every time one was handed to a command, or shown to its person. storage.use(VaultTables).
//
// vault: { id, owner, name, note, value (sealed), hint, created, updated (its value set), changed (its value or note,
//   which your other hubs go by), made (the machine whose page set it last, when that's another hub's: "" for here),
//   workspaces (whose threads may use it: a JSON list of their ids, "null" for all, "" for all when nobody ever said),
//   was (its name before it was last renamed, "" for none) }, one name per person.
// vault_log: one row per handout, kept 90 days: { key (its id), owner, at, data (who, where and what, as JSON) }.
// vault_gone: a key removed, by its name, and when, kept 30 days: your other hubs remove theirs as they hear it.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

// (A type, not an interface: a row node:sqlite reads is cast to it.)
export type VaultRow = {
  id: string;
  owner: string;
  name: string;
  note: string;
  value: string;
  hint: string;
  created: string;
  updated: string;
  changed: string;
  made: string;
  workspaces: string;
  was: string;
};
export type VaultLogRow = {
  key: string;
  at: string;
  data: string;
};

export class VaultTables {
  static id = "vault";
  static schema = [
    "create table vault (id text primary key, owner text not null, name text not null, note text not null default '', value text not null, hint text not null default '', created text not null, updated text not null, unique (owner, name))",
    "create table vault_log (n integer primary key autoincrement, key text not null, owner text not null, at text not null, data text not null)",
    "create index vault_log_key on vault_log (key, at)",
    `alter table vault add column changed text not null default '';
     alter table vault add column made text not null default '';
     update vault set changed = updated;
     create table vault_gone (owner text not null, name text not null, at text not null, primary key (owner, name));`,
    `alter table vault add column workspaces text not null default '';
     alter table vault add column was text not null default '';`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // A person's keys, by name.
  of(owner: string): VaultRow[] {
    return (this.#db.prepare("select * from vault where owner = ? order by name").all(owner) as VaultRow[]).map((r) => ({ ...r }));
  }
  get(owner: string, id: string): VaultRow | null {
    const r = this.#db.prepare("select * from vault where owner = ? and id = ?").get(owner, id) as VaultRow | undefined;
    return r ? { ...r } : null;
  }
  named(owner: string, name: string): VaultRow | null {
    const r = this.#db.prepare("select * from vault where owner = ? and name = ?").get(owner, name) as VaultRow | undefined;
    return r ? { ...r } : null;
  }
  count(owner: string): number {
    return (this.#db.prepare("select count(*) n from vault where owner = ?").get(owner) as { n: number }).n;
  }
  // A key kept as given (its value sealed already): a new one, or one already here written over.
  put(r: VaultRow): void {
    this.#db
      .prepare("insert into vault (id, owner, name, note, value, hint, created, updated, changed, made, workspaces, was) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do update set name = excluded.name, note = excluded.note, value = excluded.value, hint = excluded.hint, updated = excluded.updated, changed = excluded.changed, made = excluded.made, workspaces = excluded.workspaces, was = excluded.was")
      .run(r.id, r.owner, r.name, r.note, r.value, r.hint, r.created, r.updated, r.changed || r.updated, r.made || "", r.workspaces || "", r.was || "");
    this.#db.prepare("delete from vault_gone where owner = ? and name = ?").run(r.owner, r.name);
  }
  remove(owner: string, id: string): void {
    this.#db.prepare("delete from vault where owner = ? and id = ?").run(owner, id);
  }
  // Everything of a person's: their keys, their log and what they removed (their account deleted).
  forget(owner: string): void {
    this.#db.prepare("delete from vault where owner = ?").run(owner);
    this.#db.prepare("delete from vault_log where owner = ?").run(owner);
    this.#db.prepare("delete from vault_gone where owner = ?").run(owner);
  }

  // The keys a person removed, by name: name -> when.
  gone(owner: string): Record<string, string> {
    const rows = this.#db.prepare("select name, at from vault_gone where owner = ?").all(owner) as { name: string; at: string }[];
    return Object.fromEntries(rows.map((r) => [r.name, r.at]));
  }
  setGone(owner: string, name: string, at: string): void {
    this.#db.prepare("insert into vault_gone (owner, name, at) values (?, ?, ?) on conflict (owner, name) do update set at = excluded.at").run(owner, name, at);
  }
  pruneGone(before: string): void {
    this.#db.prepare("delete from vault_gone where at < ?").run(before);
  }

  // A key handed out: what the log keeps of it.
  logged(key: string, owner: string, at: string, data: unknown): void {
    this.#db.prepare("insert into vault_log (key, owner, at, data) values (?, ?, ?, ?)").run(key, owner, at, JSON.stringify(data));
  }
  // A key's log, newest first.
  log(key: string, limit = 100): VaultLogRow[] {
    return (this.#db.prepare("select key, at, data from vault_log where key = ? order by at desc, n desc limit ?").all(key, limit) as VaultLogRow[]).map((r) => ({ ...r }));
  }
  // Each of a person's keys' last handout to a command and how many in all: key -> { at, data, n }.
  lastOf(owner: string): Map<string, { at: string; data: string; n: number }> {
    const rows = this.#db.prepare("select key, max(at) at, count(*) n from vault_log where owner = ? and data ->> '$.how' is not 'reveal' group by key").all(owner) as { key: string; at: string; n: number }[];
    const out = new Map<string, { at: string; data: string; n: number }>();
    for (const r of rows) {
      const last = this.#db.prepare("select data from vault_log where key = ? and at = ? and data ->> '$.how' is not 'reveal' order by n desc limit 1").get(r.key, r.at) as { data: string } | undefined;
      out.set(r.key, { at: r.at, data: last?.data || "{}", n: r.n });
    }
    return out;
  }
  // What's older than `before` goes.
  prune(before: string): void {
    this.#db.prepare("delete from vault_log where at < ?").run(before);
  }
}
