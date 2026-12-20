// The apps a person connected, Claude and ChatGPT (server/connected-apps.ts, design/connected-apps.md).
// storage.use(ConnectedAppTables).
//
// connected_apps: { id, owner, client (its OAuth client id), name, control (it may do things, not only read), created,
//   used (its last call), ended (why it can't call any more: it's connected again as another one; null while it can) }.
// app_tokens: an app's tokens, each as its SHA-256: { hash, app, kind ("access" or "refresh"), until (ms), used (ms: when
//   a refresh token was first traded for new ones; kept till `until`, so one used again much later is noticed) }.
// app_calls: each call, kept 30 days: { app, at, tool, error (what it was told went wrong, or null) }.
// app_address: the public address apps call, as it was turned on (one row, or none while it's off).
// app_opening: the app server's port, while its address is being turned on (one row, or none). One that's there as the
//   page starts is from a stop in the middle of that: the address may be on.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import type { Iso } from "../../plugin/shared/types.ts";

// (Types, not interfaces: a row node:sqlite reads is cast to them.)
export type ConnectedAppRow = {
  id: string;
  owner: string;
  client: string;
  name: string;
  control: number;
  created: Iso;
  used: Iso | null;
  ended: string | null;
};
export type AppTokenRow = {
  hash: string;
  app: string;
  kind: "access" | "refresh";
  until: number;
  used: number | null;
};
export type AppCallRow = {
  at: Iso;
  tool: string;
  error: string | null;
};

export class ConnectedAppTables {
  static id = "connected_apps";
  static schema = [
    `create table connected_apps (id text primary key, owner text not null, client text not null, name text not null, control integer not null default 0, created text not null, used text, ended text);
     create table app_tokens (hash text primary key, app text not null, kind text not null, until integer not null, used integer);
     create index app_tokens_app on app_tokens (app);
     create table app_calls (n integer primary key autoincrement, app text not null, at text not null, tool text not null, error text);
     create index app_calls_app on app_calls (app, at);
     create table app_address (one integer primary key check (one = 1), port integer not null, url text not null, target integer not null);
     create table app_opening (one integer primary key check (one = 1), target integer not null);`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  all(): ConnectedAppRow[] {
    return (this.#db.prepare("select * from connected_apps order by created").all() as ConnectedAppRow[]).map((r) => ({ ...r }));
  }
  get(id: string): ConnectedAppRow | null {
    const r = this.#db.prepare("select * from connected_apps where id = ?").get(id) as ConnectedAppRow | undefined;
    return r ? { ...r } : null;
  }
  add(r: ConnectedAppRow): void {
    this.#db.prepare("insert into connected_apps (id, owner, client, name, control, created, used, ended) values (?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.owner, r.client, r.name, r.control, r.created, r.used, r.ended);
  }
  setControl(id: string, control: boolean): void {
    this.#db.prepare("update connected_apps set control = ? where id = ?").run(control ? 1 : 0, id);
  }
  // It can't call any more, and why.
  end(id: string, why: string): void {
    this.#db.prepare("update connected_apps set ended = ? where id = ?").run(why, id);
    this.#db.prepare("delete from app_tokens where app = ?").run(id);
  }
  remove(id: string): void {
    this.#db.prepare("delete from connected_apps where id = ?").run(id);
    this.#db.prepare("delete from app_tokens where app = ?").run(id);
    this.#db.prepare("delete from app_calls where app = ?").run(id);
  }

  token(hash: string): AppTokenRow | null {
    const r = this.#db.prepare("select * from app_tokens where hash = ?").get(hash) as AppTokenRow | undefined;
    return r ? { ...r } : null;
  }
  // The access tokens good now.
  access(now: number): AppTokenRow[] {
    return (this.#db.prepare("select * from app_tokens where kind = 'access' and until > ?").all(now) as AppTokenRow[]).map((r) => ({ ...r }));
  }
  // Until when an app can still get new tokens: its last refresh token's end.
  lasts(app: string): number {
    return (this.#db.prepare("select coalesce(max(until), 0) n from app_tokens where app = ? and kind = 'refresh'").get(app) as { n: number }).n;
  }
  addToken(r: AppTokenRow): void {
    this.#db.prepare("insert into app_tokens (hash, app, kind, until, used) values (?, ?, ?, ?, ?)").run(r.hash, r.app, r.kind, r.until, r.used);
  }
  useToken(hash: string, now: number): void {
    this.#db.prepare("update app_tokens set used = ? where hash = ?").run(now, hash);
  }

  // A call an app made.
  called(app: string, c: AppCallRow): void {
    this.#db.prepare("insert into app_calls (app, at, tool, error) values (?, ?, ?, ?)").run(app, c.at, c.tool, c.error);
    this.#db.prepare("update connected_apps set used = ? where id = ?").run(c.at, app);
  }
  calls(app: string, most: number): AppCallRow[] {
    return (this.#db.prepare("select at, tool, error from app_calls where app = ? order by n desc limit ?").all(app, most) as AppCallRow[]).map((r) => ({ ...r }));
  }
  callsSince(app: string, since: Iso): number {
    return (this.#db.prepare("select count(*) n from app_calls where app = ? and at >= ?").get(app, since) as { n: number }).n;
  }
  // Tokens that ran out, and calls from before `before`.
  tidy(now: number, before: Iso): void {
    this.#db.prepare("delete from app_tokens where until <= ?").run(now);
    this.#db.prepare("delete from app_calls where at < ?").run(before);
  }

  address(): { port: number; url: string; target: number } | null {
    const r = this.#db.prepare("select port, url, target from app_address where one = 1").get() as { port: number; url: string; target: number } | undefined;
    return r ? { ...r } : null;
  }
  opening(): number | null {
    return (this.#db.prepare("select target from app_opening where one = 1").get() as { target: number } | undefined)?.target ?? null;
  }
  setOpening(target: number | null): void {
    this.#db.prepare("delete from app_opening").run();
    if (target !== null) this.#db.prepare("insert into app_opening (one, target) values (1, ?)").run(target);
  }
  // Off, it isn't being turned on either.
  setAddress(a: { port: number; url: string; target: number } | null): void {
    if (!a) {
      this.setOpening(null);
      return void this.#db.prepare("delete from app_address").run();
    }
    this.#db.prepare("insert into app_address (one, port, url, target) values (1, ?, ?, ?) on conflict (one) do update set port = excluded.port, url = excluded.url, target = excluded.target").run(a.port, a.url, a.target);
  }
}
