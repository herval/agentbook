// Local to the machine responsible for the launch. The transition and the
// optimistic version check are one write, before any start or message.
import type { DatabaseSync } from "./sqlite.ts";
import { summary, type PipelineRecord as Run, type PipelineSummary } from "../pipelines.ts";

export class PipelineHistory {
  static id = "pipelines";
  static schema = [
    `create table pipeline_runs (
      id text primary key, root text not null, workspace text not null, version integer not null,
      updated text not null, summary text not null, data text not null
    );
    create index pipeline_history on pipeline_runs(root, workspace, updated desc);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(id: string): Run | null {
    const row = this.#db.prepare("select data from pipeline_runs where id = ?").get(id);
    return row ? JSON.parse(String(row.data)) : null;
  }

  list(root: string, workspace: string, before = ""): PipelineSummary[] {
    const rows = this.#db.prepare("select summary from pipeline_runs where root = ? and workspace = ? and updated < ? order by updated desc, id desc limit 50").all(root, workspace, before || "Z");
    return rows.map((row) => JSON.parse(String(row.summary)));
  }

  save(r: Run) {
    const s = JSON.stringify(summary(r));
    const data = JSON.stringify(r);
    const write = r.version === 1
      ? this.#db.prepare("insert or ignore into pipeline_runs(id,root,workspace,version,updated,summary,data) values(?,?,?,?,?,?,?)").run(r.id, r.root, r.workspace, r.version, r.updated, s, data)
      : this.#db.prepare("update pipeline_runs set version=?,updated=?,summary=?,data=? where id=? and version=?").run(r.version, r.updated, s, data, r.id, r.version - 1);
    if (!write.changes) throw Error("The run changed. Refresh before trying again.");
  }
}
