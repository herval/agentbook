// Local to the machine responsible for the launch. The transition and the
// optimistic version check are one write, before any start or message.
import { transaction, type DatabaseSync } from "./sqlite.ts";
import { summary, type PipelineRecord as Run, type PipelineScheduleRecord as Schedule, type PipelineStatus, type PipelineSummary } from "../pipelines.ts";

export class PipelineHistory {
  static id = "pipelines";
  static schema = [
    `create table pipeline_runs (
      id text primary key, root text not null, workspace text not null, version integer not null,
      updated text not null, summary text not null, data text not null, active integer not null
    );
    create index pipeline_active on pipeline_runs(active) where active = 1;
    create index pipeline_history on pipeline_runs(root, workspace, updated desc, id desc);`,
    `create table pipeline_schedules (
      root text not null, path text not null, automation text not null, workspace text not null, data text not null,
      primary key (root, path, automation)
    );`,
    // Which agent does a step, where its person picked one of several of its kind. The files don't say: others read those.
    // And what a file calls each agent that ever had a step: a machine forgets one that's removed.
    `create table pipeline_picks (
      root text not null, path text not null, stage text not null, agent text not null,
      primary key (root, path, stage)
    );
    create table pipeline_agents (id text primary key, harness text not null, name text not null);`,
    // Pipelines are kept in their page's database since (saved-pipelines.ts), with who does their steps: a schedule is one
    // of those pipelines'. On a row from before, `pipeline` is the file's path.
    `alter table pipeline_schedules rename column path to pipeline;
    drop table pipeline_picks;
    drop table pipeline_agents;
    drop index pipeline_history;
    create index pipeline_history on pipeline_runs(root, updated desc, id desc);`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // The runs to look after: those running, and those over whose agent may yet start on them.
  active() {
    return this.#db.prepare("select id, root, json_extract(summary, '$.status') = 'running' running from pipeline_runs where active = 1").all() as { id: string; root: string; running: number }[];
  }

  settled(id: string) {
    this.#db.prepare("update pipeline_runs set active = 0 where id = ?").run(id);
  }

  // A run one of a checkout's automations started that isn't over.
  open(root: string, pipeline: string, automation: string): string | undefined {
    const row = this.#db.prepare(`select id from pipeline_runs where root = ?
      and json_extract(summary, '$.pipeline') = ? and json_extract(summary, '$.automation') = ?
      and json_extract(summary, '$.status') in ('running', 'waiting') limit 1`).get(root, pipeline, automation);
    return row && String(row.id);
  }

  // The runs with a thread of their own, which has the run's id: how far each is.
  threads() {
    return this.#db.prepare("select id, version, json_extract(summary, '$.status') status from pipeline_runs where json_extract(summary, '$.thread') is not null").all() as { id: string; version: number; status: PipelineStatus }[];
  }

  get(id: string): Run | null {
    const row = this.#db.prepare("select data from pipeline_runs where id = ?").get(id);
    return row ? JSON.parse(String(row.data)) : null;
  }

  // A checkout's, whichever workspace each was started from: one of those can be deleted, with another of the same
  // repository going on.
  list(root: string, before = "", filter = "") {
    // ISO timestamps can tie. Keep the last ID in the cursor too, and apply
    // the status filter before paging so older decisions don't disappear.
    const [time, id = ""] = before.split("/");
    const rows = this.#db.prepare(`select summary from pipeline_runs
      where root = ? and (updated, id) < (?, ?)
      and (? = '' or json_extract(summary, '$.status') = ?)
      order by updated desc, id desc limit 51`).all(root, time || "Z", id, filter, filter);
    const runs: PipelineSummary[] = rows.slice(0, 50).map((row) => JSON.parse(String(row.summary)));
    const last = runs.at(-1);
    return { runs, next: rows.length > runs.length ? `${last.updated}/${last.id}` : undefined };
  }

  save(r: Run, lookAfter = r.status === "running") {
    const s = JSON.stringify(summary(r));
    const data = JSON.stringify(r);
    const active = Number(lookAfter);
    const write = r.version === 1
      ? this.#db.prepare("insert or ignore into pipeline_runs(id,root,workspace,version,updated,summary,data,active) values(?,?,?,?,?,?,?,?)").run(r.id, r.root, r.workspace, r.version, r.updated, s, data, active)
      : this.#db.prepare("update pipeline_runs set version=?,updated=?,summary=?,data=?,active=? where id=? and version=?").run(r.version, r.updated, s, data, active, r.id, r.version - 1);
    if (!write.changes) throw Error("The run changed. Refresh before trying again.");
  }

  // What the machine learned about a step that's still going, which changes nothing the page has: no new version.
  note(r: Run) {
    this.#db.prepare("update pipeline_runs set data = ? where id = ? and version = ?").run(JSON.stringify(r), r.id, r.version);
  }

  schedules(): Schedule[] {
    return this.#db.prepare("select pipeline, data from pipeline_schedules").all().map((row) => ({ ...JSON.parse(String(row.data)), pipeline: String(row.pipeline) }));
  }

  // One automation of a pipeline has one schedule in a checkout, whichever workspace turned it on.
  keep(s: Schedule) {
    this.#db.prepare(`insert into pipeline_schedules(root,pipeline,automation,workspace,data) values(?,?,?,?,?)
      on conflict(root,pipeline,automation) do update set workspace=excluded.workspace, data=excluded.data`).run(s.root, s.pipeline, s.automation, s.workspace, JSON.stringify(s));
  }

  // What's on for a pipeline now, in place of what was.
  replace(was: Schedule[], now: Schedule[]) {
    transaction(this.#db, () => {
      for (const s of was) this.#db.prepare("delete from pipeline_schedules where root = ? and pipeline = ? and automation = ?").run(s.root, s.pipeline, s.automation);
      now.forEach((s) => this.keep(s));
    });
  }

  // Those of a pipeline that was deleted. Of a workspace, the ones from before agentbook kept pipelines: any other goes
  // with its pipeline, which another workspace can have by then.
  forget(what: "workspace" | "pipeline", id: string) {
    this.#db.prepare(`delete from pipeline_schedules where ${what} = ?${what === "workspace" ? " and json_extract(data, '$.definition') is null" : ""}`).run(id);
  }
}
