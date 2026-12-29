// What this page has on the public site, and what it still has to send there (server/public-site.ts).
// storage.use(SiteTables).
//
//   site_copies  a sealed copy each artifact or doc has there for the people on it who are on other agentbooks. `item`:
//                "page:<id>" or "note:<id>". `key`: what opens it, sealed with this server's secret key when there is
//                one. `rev`, the last one made; `up`, the one that's there (0: none yet), with its bytes' hash (`sha`),
//                what it was made of (`made_of`), for whom (`readers`, account ids) and when (`at`). `why`: what kept the
//                latest from being made.
//   site_jobs    what's to be sent, in order: "publish" (its file, `file`, is in the server's site-out folder) and
//                "list", an artifact's public copy; "drop", a copy to delete; "seal", its sealed copy to bring up to
//                date. `due`: not before then (ms). `why`: what went wrong the last time. `stopped`: not tried again,
//                kept to be shown.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

export type SealedRow = { item: string; id: string; key: string; rev: number; up: number; sha: string | null; made_of: string | null; readers: string; at: string | null; why: string | null };
export type JobRow = { n: number; what: "publish" | "list" | "drop" | "seal"; item: string; id: string | null; rev: number; meta: string; file: string | null; tries: number; due: number; why: string | null; stopped: number };

export class SiteTables {
  static id = "public_site";
  static schema = [
    `create table site_copies (
       item text primary key, id text not null unique, key text not null, rev integer not null, up integer not null,
       sha text, made_of text, readers text not null, at text, why text
     );
     create table site_jobs (
       n integer primary key autoincrement, what text not null, item text not null, id text, rev integer not null,
       meta text not null, file text, tries integer not null, due integer not null, why text, stopped integer not null
     );
     create index site_jobs_item on site_jobs(item);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  /* ---------- sealed copies ---------- */

  sealed(item: string): SealedRow | null {
    const r = this.#db.prepare("select * from site_copies where item = ?").get(item) as SealedRow | undefined;
    return r ? { ...r } : null;
  }
  allSealed(): SealedRow[] {
    return (this.#db.prepare("select * from site_copies order by item").all() as SealedRow[]).map((r) => ({ ...r }));
  }
  putSealed(r: SealedRow): void {
    this.#db.prepare("insert or replace into site_copies (item, id, key, rev, up, sha, made_of, readers, at, why) values (?,?,?,?,?,?,?,?,?,?)").run(r.item, r.id, r.key, r.rev, r.up, r.sha, r.made_of, r.readers, r.at, r.why);
  }
  dropSealed(item: string): void {
    this.#db.prepare("delete from site_copies where item = ?").run(item);
  }

  /* ---------- what's to be sent ---------- */

  jobs(item?: string): JobRow[] {
    const rows = item ? this.#db.prepare("select * from site_jobs where item = ? order by n").all(item) : this.#db.prepare("select * from site_jobs order by n").all();
    return (rows as JobRow[]).map((r) => ({ ...r }));
  }
  job(n: number): JobRow | null {
    const r = this.#db.prepare("select * from site_jobs where n = ?").get(n) as JobRow | undefined;
    return r ? { ...r } : null;
  }
  addJob(j: Omit<JobRow, "n" | "tries" | "why" | "stopped">): number {
    return Number(this.#db.prepare("insert into site_jobs (what, item, id, rev, meta, file, tries, due, stopped) values (?,?,?,?,?,?,0,?,0)").run(j.what, j.item, j.id, j.rev, j.meta, j.file, j.due).lastInsertRowid);
  }
  setJob(n: number, c: Partial<Pick<JobRow, "id" | "rev" | "tries" | "due" | "why" | "stopped">>): void {
    const keys = Object.keys(c) as (keyof typeof c)[];
    if (keys.length) this.#db.prepare(`update site_jobs set ${keys.map((k) => `${k} = ?`).join(", ")} where n = ?`).run(...keys.map((k) => c[k] ?? null), n);
  }
  dropJob(n: number): void {
    this.#db.prepare("delete from site_jobs where n = ?").run(n);
  }
}
