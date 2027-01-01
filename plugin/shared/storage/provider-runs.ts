// Provider history is evidence, not a schedule. Scope every row to the actor
// and native job, and keep only the occurrence returned by the driver. Never
// retain credentials, the job's instructions or a session transcript here.
import { transaction, type DatabaseSync } from "./sqlite.ts";

type Row = {
  id: string; at: string; status?: string | null; summary?: string | null; error?: string | null;
  session?: string | null; took?: number | null; job?: string; post?: string | null;
  model?: string | null; delivered?: string | null; manual?: boolean; url?: string;
};
type Job = { source?: string; id: string; name?: string; builtin?: boolean };
const done = (r: Row) => !!r?.status && ["ok", "error", "skipped"].includes(r.status);

// A driver may learn more fields or start returning its raw response. Only
// persist fields used to show one result. In particular, never persist events.
function result(row: Row): Row {
  const out: Row = { id: row.id, at: row.at };
  for (const k of ["job", "status", "summary", "error", "session", "post", "model", "delivered"] as const) {
    const v = row[k];
    if (typeof v === "string" || v === null) out[k] = v;
  }
  if (row.took === null || Number.isFinite(row.took)) out.took = row.took;
  if (typeof row.manual === "boolean") out.manual = row.manual;
  if (typeof row.url === "string" && /^https:\/\/claude\.ai\/code\/[\w-]+$/.test(row.url)) out.url = row.url;
  return out;
}
type Page = { runs: Row[]; more?: boolean; total?: number | null; error?: string };

export class ProviderRuns {
  static id = "provider_runs";
  static schema = [
    `create table if not exists provider_runs (
      source text not null, job text not null, id text not null, at text not null, data text not null, primary key(source,job,id)
    );
    create index if not exists provider_runs_at on provider_runs(source,job,at desc,id desc);`,
    `create table provider_jobs (
      source text not null, job text not null, name text not null, primary key(source,job)
    );`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }
  remember(jobs: Job[]) {
    const put = this.#db.prepare(`insert into provider_jobs values(?,?,?)
      on conflict(source,job) do update set name=excluded.name where name<>excluded.name`);
    transaction(this.#db, () => {
      for (const j of jobs) if (j.source && !j.builtin && j.id && typeof j.name === "string")
        put.run(j.source, j.id, j.name.slice(0, 500));
    });
  }
  // Only the current provider identity may list retired jobs. Do not recreate
  // a definition or offer actions when the scheduler stopped listing a job.
  past(source: string, jobs: Job[]) {
    if (!source) return [];
    const listed = new Set(jobs.filter((x) => x.source === source).map((x) => x.id));
    const rows = this.#db.prepare(`select job, name, (select at from provider_runs r where r.source=j.source and r.job=j.job
      order by at desc,id desc limit 1) as last from provider_jobs j where source=?`).all(source);
    return rows.flatMap(({ job, name, last }) => last && !listed.has(String(job))
      ? [{ id: String(job), name: String(name), source, last: String(last), past: true, enabled: false, acts: [] }] : []);
  }
  get(source: string, job: string, id: string): Row | undefined {
    const row = this.#db.prepare("select data from provider_runs where source=? and job=? and id=?").get(source, job, id);
    if (row) return JSON.parse(String(row.data));
  }
  record(source: string, job: string, rows: Row[]) {
    let added = 0;
    const put = this.#db.prepare(`insert into provider_runs values(?,?,?,?,?)
      on conflict(source,job,id) do update set data=excluded.data`);
    transaction(this.#db, () => {
      for (const row of rows) {
        if (!row?.id || typeof row.id !== "string" || typeof row.at !== "string" || !Number.isFinite(Date.parse(row.at))) continue;
        const was = this.get(source, job, row.id);
        // A stale page can only fill holes in a confirmed final result.
        const patch = result(row);
        const next = result({ ...was, ...patch, at: was?.at || row.at });
        if (done(was) && !done(patch)) {
          for (const key of Object.keys(was)) if (was[key] != null) next[key] = was[key];
        }
        for (const k of ["summary", "error", "session", "took", "post", "model", "delivered"]) if (next[k] == null && was?.[k] != null) next[k] = was[k];
        if (!was) added++;
        if (!was || JSON.stringify(was) !== JSON.stringify(next)) put.run(source, job, row.id, next.at, JSON.stringify(next));
      }
    });
    return added;
  }
  // Offsets are the provider's, used only to hydrate the next batch. The
  // local continuation names the last row read, so new runs never move it.
  page(source: string, job: string, offset: number, current: Page, before?: string) {
    this.record(source, job, current.runs);
    const n = current.more && current.runs.length ? current.runs.length : 50;
    const totals = this.#db.prepare(`select count(*) n${before === "" ? ", sum(octet_length(data)) bytes" : ""} from provider_runs where source=? and job=?`).get(source, job);
    const count = Number(totals.n);
    const [at, ...id] = (before || "").split("/");
    const rows = before === undefined
      ? this.#db.prepare("select data from provider_runs where source=? and job=? order by at desc,id desc limit ? offset ?").all(source, job, n + 1, offset)
      : this.#db.prepare("select data from provider_runs where source=? and job=? and (at,id)<(?,?) order by at desc,id desc limit ?").all(source, job, at || "Z", id.join("/"), n + 1);
    const runs: Row[] = rows.slice(0, n).map((x) => JSON.parse(String(x.data)));
    const more = rows.length > n || !!current.more && !!current.runs.length;
    const last = runs.at(-1);
    const next = more && last && `${offset + current.runs.length}/${last.at}/${last.id}`;
    return { ...current, runs, available: count, total: current.total == null && current.more ? null : Math.max(count, current.total || 0),
      more, ...(before !== undefined && { next: next || "" }), ...(before === "" && { bytes: Number(totals.bytes || 0) }) };
  }
}
