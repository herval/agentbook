// What apps keep (server/api/app-data.ts): each app's rows, a JSON object at a path (plugin/shared/app-rows.ts), and the
// files its page was given (assets), whose bytes are blobs. storage.use(AppTables).
//
// `rev` goes up by one with every row an app writes or drops (app_revs), and never back: a row with the same rev hasn't
// changed, and what changed since a rev is what's above it.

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
    // Before this, a rev was one more than the highest among every app's rows, so dropping the newest gave its rev again.
    // `saved`: the rev its rows had as they were last kept in a version (server/api/app-history.ts).
    `create table app_revs (app text primary key, rev integer not null, saved integer not null default 0);
     insert into app_revs (app, rev, saved) select app, max(rev), max(rev) from app_rows group by app;
     drop index app_rows_rev`,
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
  // Those written after `rev`. What went since isn't among them.
  since(app: string, rev: number): { path: string; body: string }[] {
    return (this.#db.prepare("select path, body from app_rows where app = ? and rev > ? order by path").all(app, rev) as unknown as { path: string; body: string }[]).map((r) => ({ ...r }));
  }
  // How many rows an app has, and their bytes together.
  size(app: string): { rows: number; bytes: number } {
    const r = this.#db.prepare("select count(*) n, coalesce(sum(size), 0) b from app_rows where app = ?").get(app) as { n: number; b: number };
    return { rows: Number(r.n), bytes: Number(r.b) };
  }
  // The rev of its last change, and the one its rows had as they were last kept in a version.
  rev(app: string): { rev: number; saved: number } {
    const r = this.#db.prepare("select rev, saved from app_revs where app = ?").get(app) as { rev: number; saved: number } | undefined;
    return { rev: Number(r?.rev ?? 0), saved: Number(r?.saved ?? 0) };
  }
  #next(app: string): number {
    return Number((this.#db.prepare("insert into app_revs (app, rev) values (?, 1) on conflict (app) do update set rev = rev + 1 returning rev").get(app) as { rev: number }).rev);
  }
  saved(app: string, rev: number): void {
    this.#db.prepare("update app_revs set saved = ? where app = ?").run(rev, app);
  }
  // The apps whose rows changed since they were last kept in a version.
  unsaved(): string[] {
    return (this.#db.prepare("select app from app_revs where rev > saved").all() as { app: string }[]).map((r) => r.app);
  }
  put(app: string, path: string, body: string, at: string, by: string): number {
    const rev = this.#next(app);
    const parent = path.slice(0, path.lastIndexOf("/"));
    this.#db.prepare("insert into app_rows (app, path, parent, body, size, at, by, rev) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (app, path) do update set body = excluded.body, size = excluded.size, at = excluded.at, by = excluded.by, rev = excluded.rev").run(app, path, parent, body, Buffer.byteLength(body), at, by, rev);
    return rev;
  }
  remove(app: string, path: string): boolean {
    const gone = Number(this.#db.prepare("delete from app_rows where app = ? and path = ?").run(app, path).changes) > 0;
    if (gone) this.#next(app);
    return gone;
  }
  // Several writes as one: all of them, or none when one throws.
  together<T>(fn: () => T): T {
    return transaction(this.#db, fn);
  }
  // One app's rows under another name (a look at it tries them out: ab_artifact_check), and everything of one, gone.
  copy(from: string, to: string): void {
    this.#db.prepare("insert or replace into app_rows (app, path, parent, body, size, at, by, rev) select ?, path, parent, body, size, at, by, rev from app_rows where app = ?").run(to, from);
    this.#db.prepare("insert or replace into app_revs (app, rev, saved) select ?, rev, saved from app_revs where app = ?").run(to, from);
  }
  forget(app: string): void {
    this.#db.prepare("delete from app_rows where app = ?").run(app);
    this.#db.prepare("delete from app_assets where app = ?").run(app);
    this.#db.prepare("delete from app_revs where app = ?").run(app);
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
    for (const t of ["app_rows", "app_revs"]) this.#db.prepare(`delete from ${t} where substr(app, 1, ?) = ?`).run(prefix.length, prefix);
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
