// Local to the machine responsible for the launch. The transition and the
// optimistic version check are one write, before any start or message.
import type { DatabaseSync } from "./sqlite.ts";
import { summary, type PipelineRecord as Run, type PipelineSummary } from "../pipelines.ts";

export class PipelineHistory {
  static id = "pipelines";
  static schema = [
    `create table pipeline_runs (
      id text primary key, root text not null, workspace text not null, version integer not null,
      updated text not null, summary text not null, data text not null, active integer not null
    );
    create index pipeline_active on pipeline_runs(active) where active = 1;
    create index pipeline_history on pipeline_runs(root, workspace, updated desc, id desc);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  active() {
    return this.#db.prepare("select id, workspace, root from pipeline_runs where active = 1").all() as { id: string; workspace: string; root: string }[];
  }

  get(id: string): Run | null {
    const row = this.#db.prepare("select data from pipeline_runs where id = ?").get(id);
    return row ? JSON.parse(String(row.data)) : null;
  }

  list(root: string, workspace: string, before = "", filter = "") {
    // ISO timestamps can tie. Keep the last ID in the cursor too, and apply
    // the status filter before paging so older decisions don't disappear.
    const [time, id = ""] = before.split("/");
    const rows = this.#db.prepare(`select summary from pipeline_runs
      where root = ? and workspace = ? and (updated, id) < (?, ?)
      and (? = '' or json_extract(summary, '$.status') = ?)
      order by updated desc, id desc limit 51`).all(root, workspace, time || "Z", id, filter, filter);
    const runs: PipelineSummary[] = rows.slice(0, 50).map((row) => JSON.parse(String(row.summary)));
    const last = runs.at(-1);
    return { runs, next: rows.length > runs.length ? `${last.updated}/${last.id}` : undefined };
  }

  save(r: Run) {
    const s = JSON.stringify(summary(r));
    const data = JSON.stringify(r);
    const active = Number(r.status === "running");
    const write = r.version === 1
      ? this.#db.prepare("insert or ignore into pipeline_runs(id,root,workspace,version,updated,summary,data,active) values(?,?,?,?,?,?,?,?)").run(r.id, r.root, r.workspace, r.version, r.updated, s, data, active)
      : this.#db.prepare("update pipeline_runs set version=?,updated=?,summary=?,data=?,active=? where id=? and version=?").run(r.version, r.updated, s, data, active, r.id, r.version - 1);
    if (!write.changes) throw Error("The run changed. Refresh before trying again.");
  }
}
