// What apps keep (server/api/app-data.ts): each app's rows, a JSON object at a path (plugin/shared/app-rows.ts), and the
// files its page was given (assets), whose bytes are blobs. storage.use(AppTables).
//
// `rev` goes up by one with every row written, in any app: a row with the same rev hasn't changed.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import { transaction } from "../../plugin/shared/storage/sqlite.ts";

export interface KeptRow {
  path: string;
  body: string;
  at: string;
  by: string;
  rev: number;
}
export interface AssetRow {
  id: string;
  sha: string;
  type: string;
  size: number;
  at: string;
  by: string;
}

export class AppTables {
  static id = "apps";
  static schema = [
    `create table app_rows (app text not null, path text not null, parent text not null, body text not null, size integer not null, at text not null, by text not null, rev integer not null, primary key (app, path));
     create index app_rows_parent on app_rows (app, parent);
     create index app_rows_rev on app_rows (rev);
     create table app_assets (app text not null, id text not null, sha text not null, type text not null, size integer not null, at text not null, by text not null, primary key (app, id))`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  row(app: string, path: string): KeptRow | null {
    const r = this.#db.prepare("select path, body, at, by, rev from app_rows where app = ? and path = ?").get(app, path) as unknown as KeptRow | undefined;
    return r ? { ...r } : null;
  }
  // A collection's rows (those right in it), or with no collection named, all of the app's.
  rows(app: string, parent: string | null = null): KeptRow[] {
    const q = parent == null ? this.#db.prepare("select path, body, at, by, rev from app_rows where app = ? order by path").all(app) : this.#db.prepare("select path, body, at, by, rev from app_rows where app = ? and parent = ? order by path").all(app, parent);
    return (q as unknown as KeptRow[]).map((r) => ({ ...r }));
  }
  paths(app: string): { path: string; size: number }[] {
    return (this.#db.prepare("select path, size from app_rows where app = ? order by path").all(app) as unknown as { path: string; size: number }[]).map((r) => ({ ...r }));
  }
  // How many rows an app has, and their bytes together.
  size(app: string): { rows: number; bytes: number } {
    const r = this.#db.prepare("select count(*) n, coalesce(sum(size), 0) b from app_rows where app = ?").get(app) as { n: number; b: number };
    return { rows: Number(r.n), bytes: Number(r.b) };
  }
  put(app: string, path: string, body: string, at: string, by: string): number {
    const rev = Number((this.#db.prepare("select coalesce(max(rev), 0) + 1 n from app_rows").get() as { n: number }).n);
    const parent = path.slice(0, path.lastIndexOf("/"));
    this.#db.prepare("insert into app_rows (app, path, parent, body, size, at, by, rev) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (app, path) do update set body = excluded.body, size = excluded.size, at = excluded.at, by = excluded.by, rev = excluded.rev").run(app, path, parent, body, Buffer.byteLength(body), at, by, rev);
    return rev;
  }
  remove(app: string, path: string): boolean {
    return Number(this.#db.prepare("delete from app_rows where app = ? and path = ?").run(app, path).changes) > 0;
  }
  // Several writes as one: all of them, or none when one throws.
  together<T>(fn: () => T): T {
    return transaction(this.#db, fn);
  }
  // One app's rows under another name (a look at it tries them out: ab_artifact_check), and everything of one, gone.
  copy(from: string, to: string): void {
    this.#db.prepare("insert or replace into app_rows (app, path, parent, body, size, at, by, rev) select ?, path, parent, body, size, at, by, rev from app_rows where app = ?").run(to, from);
  }
  forget(app: string): void {
    this.#db.prepare("delete from app_rows where app = ?").run(app);
    this.#db.prepare("delete from app_assets where app = ?").run(app);
  }
  // What one person kept for themselves in every app (data/users/<their id>/…), gone with their account.
  forgetPerson(self: string): void {
    const own = `data/users/${self}`;
    this.#db.prepare("delete from app_rows where path = ? or substr(path, 1, ?) = ?").run(own, own.length + 1, `${own}/`);
  }
  apps(): string[] {
    return (this.#db.prepare("select app from app_rows union select app from app_assets").all() as { app: string }[]).map((r) => r.app);
  }
  // Every app whose name starts with `prefix`, gone.
  forgetAll(prefix: string): void {
    this.#db.prepare("delete from app_rows where substr(app, 1, ?) = ?").run(prefix.length, prefix);
  }

  asset(app: string, id: string): AssetRow | null {
    const r = this.#db.prepare("select id, sha, type, size, at, by from app_assets where app = ? and id = ?").get(app, id) as unknown as AssetRow | undefined;
    return r ? { ...r } : null;
  }
  assets(app: string): AssetRow[] {
    return (this.#db.prepare("select id, sha, type, size, at, by from app_assets where app = ? order by at, id").all(app) as unknown as AssetRow[]).map((r) => ({ ...r }));
  }
  addAsset(app: string, a: AssetRow): void {
    this.#db.prepare("insert into app_assets (app, id, sha, type, size, at, by) values (?, ?, ?, ?, ?, ?, ?)").run(app, a.id, a.sha, a.type, a.size, a.at, a.by);
  }
  removeAsset(app: string, id: string): boolean {
    return Number(this.#db.prepare("delete from app_assets where app = ? and id = ?").run(app, id).changes) > 0;
  }
}
