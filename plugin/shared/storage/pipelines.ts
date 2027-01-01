// Local to the machine responsible for the launch. The transition and the
// optimistic version check are one write, before any start or message.
import { transaction, type DatabaseSync } from "./sqlite.ts";
import { uuidv7 } from "../ids.ts";
import type { Delivery } from "../flow-steps.ts";
import type { FlowTree } from "../pipelines.ts";
import { summary, type PipelineRecord as Run, type PipelineScheduleRecord as Schedule, type PipelineStatus, type PipelineSummary } from "../pipelines.ts";

export type Writer = Pick<Run, "id" | "version" | "post" | "agent" | "lid" | "turnRequested"> & { cwd: string };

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
    `create table pipeline_memos (
      scope text primary key, generation integer not null, memo text not null
    );
    create table pipeline_receipts (
      attempt text primary key, scope text not null, generation integer not null, data text not null
    );
    create index pipeline_open on pipeline_runs(root, json_extract(summary,'$.pipeline'), json_extract(summary,'$.automation'), updated desc)
      where json_extract(summary,'$.status') in ('running','waiting');`,
    `create table flow_versions (
      flow text not null, generation integer not null, digest text not null, active integer not null,
      primary key (flow, generation, digest)
    );
    create table flow_starts (
      flow text not null, occurrence text not null, run text not null, primary key(flow, occurrence)
    );`,
    `create table pipeline_writers (ticket text primary key, data text not null);
    create index pipeline_worktrees on pipeline_runs(id) where json_type(data,'$.tree') = 'object';`,
    `create table pipeline_pending (id text primary key, visit integer not null, data text not null);`,
    `create table flow_code_trees (id text primary key, root text not null, flow text not null, at text not null, tree text not null);`,
    `create index pipeline_started on pipeline_runs(json_extract(summary, '$.started') desc, id desc);`,
    `alter table flow_starts add column claimed integer;`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // The runs to look after: those running, and those over whose agent may yet start on them.
  active() {
    return this.#db.prepare("select id, root, json_extract(summary, '$.status') = 'running' running from pipeline_runs where active = 1").all() as { id: string; root: string; running: number }[];
  }

  // A worker can keep writing after reporting its result, including while the
  // run is waiting on an approval. The saved visit outlives that transition.
  hold(ticket: string, { id, version, post, agent, lid, turnRequested }: Writer | Run, cwd: string) {
    const writer: Writer = { id, version, post, agent, lid, turnRequested, cwd };
    this.#db.prepare("insert into pipeline_writers values(?,?)").run(ticket, JSON.stringify(writer));
    return writer;
  }
  writers() {
    return this.#db.prepare("select ticket, data from pipeline_writers order by rowid").all()
      .map((row) => ({ ticket: String(row.ticket), writer: JSON.parse(String(row.data)) as Writer }));
  }
  release(ticket: string) {
    this.#db.prepare("delete from pipeline_writers where ticket = ?").run(ticket);
  }
  trees(root?: string, flow?: string) {
    return this.#db.prepare(`select id from pipeline_runs where json_type(data,'$.tree') = 'object'
      and (? = '' or root = ?) and (? = '' or json_extract(summary,'$.pipeline') = ?)`)
      .all(root || "", root || "", flow || "", flow || "").map((row) => String(row.id));
  }
  keepCodeTree(id: string, root: string, flow: string, tree: FlowTree) {
    this.#db.prepare("insert into flow_code_trees values(?,?,?,?,?)").run(id, root, flow, new Date().toISOString(), JSON.stringify(tree));
  }
  codeTrees(root: string, flow: string) {
    return this.#db.prepare("select id, at, tree from flow_code_trees where root=? and flow=?").all(root, flow)
      .map((row) => ({ id: String(row.id), at: String(row.at), tree: JSON.parse(String(row.tree)) as FlowTree }));
  }
  forgetCodeTree(id: string) {
    this.#db.prepare("delete from flow_code_trees where id=?").run(id);
  }

  settled(id: string) {
    this.#db.prepare("update pipeline_runs set active = 0 where id = ?").run(id);
  }

  // A run one of a checkout's automations started that isn't over.
  open(root: string, pipeline: string, automation: string): string | undefined {
    const row = this.#db.prepare(`select id from pipeline_runs where root = ?
      and json_extract(summary, '$.pipeline') = ? and json_extract(summary, '$.automation') = ?
      and json_extract(summary, '$.status') in ('running', 'waiting')
      order by json_extract(summary, '$.status') = 'running' desc, updated desc, id desc limit 1`).get(root, pipeline, automation);
    return row && String(row.id);
  }

  // The runs with a thread of their own, which has the run's id: how far each is.
  threads() {
    return this.#db.prepare("select id, version, json_extract(summary, '$.status') status from pipeline_runs where json_extract(summary, '$.thread') is not null").all() as { id: string; version: number; status: PipelineStatus }[];
  }

  get(id: string, includeMissed = false): Run | null {
    const row = this.#db.prepare("select data from pipeline_runs where id = ?").get(id);
    const r: Run = row && JSON.parse(String(row.data));
    return r && (includeMissed || !r.noStart) ? r : null;
  }

  // Machine-wide history outlives its workspace and uses an immutable cursor.
  // The home page already owns the occurrence rows of upgraded routines.
  sizes() {
    return this.#db.prepare(`select root, sum(octet_length(data)+octet_length(summary)) as bytes
      from pipeline_runs group by root`).all().map(({ root, bytes }) => ({ root: String(root), bytes: Number(bytes) }));
  }
  history(before = "", filter = "") {
    const [time, id = ""] = before.split("/");
    const rows = this.#db.prepare(`select summary, root, workspace from pipeline_runs
      where (json_extract(summary, '$.started'), id) < (?, ?)
        and coalesce(json_extract(summary, '$.pipeline'), '') not like 'routine:%'
        and (? = '' or json_extract(summary, '$.status') = ?)
      order by json_extract(summary, '$.started') desc, id desc limit 51`).all(time || "Z", id, filter, filter);
    const runs = rows.slice(0, 50).map((row) => ({ root: String(row.root), workspace: String(row.workspace), s: JSON.parse(String(row.summary)) as PipelineSummary }));
    const last = runs.at(-1)?.s;
    return { runs, next: rows.length > runs.length ? `${last.started}/${last.id}` : undefined };
  }

  // A checkout's, whichever workspace each was started from: one of those can be deleted, with another of the same
  // repository going on.
  list(root: string, before = "", filter = "") {
    // ISO timestamps can tie. Keep the last ID in the cursor too, and apply
    // the status filter before paging so older decisions don't disappear.
    const [time, id = ""] = before.split("/");
    const rows = this.#db.prepare(`select summary from pipeline_runs
      where root = ? and (updated, id) < (?, ?) and json_type(summary,'$.noStart') is null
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

  // The successor carries the notification key. Replaying its course after a restart emits
  // the same (replaces, id) pair. Never retire an approval before admission has committed.
  stage(flow: string, generation: number, digest: string) {
    this.#db.prepare("insert or ignore into flow_versions values(?,?,?,0)").run(flow, generation, digest);
  }
  prior(flow: string, occurrence: string) {
    const row = this.#db.prepare("select run from flow_starts where flow=? and occurrence=?").get(flow, occurrence);
    return row && this.get(String(row.run));
  }
  // A checkout's consumed instant survives changes to version, worker or
  // schedule id. Like upcoming(), tolerate a correction of a day or more.
  // Replace only the claim in that case. Both runs remain in history.
  private slot(s: Schedule) {
    return JSON.stringify([s.root, s.pipeline, s.automation]);
  }
  occurred(s: Schedule) {
    return !!this.#db.prepare("select 1 from flow_starts where flow=? and occurrence=? and (claimed is null or claimed < ?)").get(this.slot(s), s.next, Date.now() + 864e5);
  }
  private claimSlot(s: Schedule, id: string) {
    const now = Date.now();
    const result = this.#db.prepare(`insert into flow_starts (flow, occurrence, run, claimed) values(?,?,?,?)
      on conflict(flow, occurrence) do update set run=excluded.run, claimed=excluded.claimed where claimed >= ?`)
      .run(this.slot(s), s.next, id, now, now + 864e5);
    if (!result.changes) throw Error("The scheduled start already ran.");
  }
  private recordMiss(s: Schedule, reason: string, failed: boolean) {
    if (!s.definition || this.occurred(s)) return;
    const id = s.claim || uuidv7();
    this.claimSlot(s, id);
    this.save({
      id, version: 1, root: s.root, workspace: s.workspace, pipeline: s.pipeline, v: s.v,
      automation: s.automation, name: s.name, input: s.input, agent: s.agent, agents: s.agents,
      status: failed ? "failed" : "skipped", noStart: reason, error: reason,
      started: s.next, updated: s.next, stage: s.definition.graph.start[0].stage, definition: s.definition,
      visits: [], lid: "", turnRequested: s.next,
    }, false);
  }
  missed(s: Schedule, next: Schedule, reason: string, failed: boolean) {
    transaction(this.#db, () => {
      this.recordMiss(s, reason, failed);
      this.keep(next);
    });
  }
  admit(r: Run, previous?: Run, clock?: { schedule: Schedule; next: string }, claim?: { generation: number; digest: string; occurrence: string }) {
    transaction(this.#db, () => {
      if (claim) {
        const { generation, digest, occurrence } = claim;
        const newer = this.#db.prepare("select 1 from flow_versions where flow=? and active=1 and (generation>? or (generation=? and digest<>?))").get(r.pipeline, generation, generation, digest);
        const activated = !newer && this.#db.prepare("update flow_versions set active=1 where flow=? and generation=? and digest=?").run(r.pipeline, generation, digest);
        if (!activated || !activated.changes) throw Error("The flow version changed. Reapply the flow on the machine.");
        this.#db.prepare("insert into flow_starts (flow,occurrence,run) values(?,?,?)").run(r.pipeline, occurrence, r.id);
      }
      if (clock) {
        const s = clock.schedule;
        const row = this.#db.prepare("select data from pipeline_schedules where root=? and pipeline=? and automation=?").get(s.root, s.pipeline, s.automation);
        const current: Schedule | undefined = row && JSON.parse(String(row.data));
        if (current?.id !== s.id || current.claim !== r.id || current.next !== s.next)
          throw Error("The schedule changed before the start.");
        this.claimSlot(s, r.id);
        this.keep({ ...current, next: clock.next, claim: undefined, last: { at: s.next, run: r.id } });
      }
      if (r.automation && this.open(r.root, r.pipeline, r.automation) !== previous?.id) throw Error("An earlier run changed before the start.");
      if (previous) {
        const current = this.get(previous.id);
        if (current?.version !== previous.version || current.status !== "waiting") throw Error("The previous approval changed.");
        if (previous.status !== "waiting" || previous.root !== r.root || previous.pipeline !== r.pipeline || !r.automation || previous.automation !== r.automation)
          throw Error("No matching approval.");
        const old = structuredClone(previous);
        old.status = "replaced";
        old.updated = r.started;
        old.visits.at(-1).finished = old.updated;
        old.version++;
        old.replacedBy = r.id;
        this.save(old);
        r.replaces = old.id;
      }
      this.save(r);
    });
  }

  schedules(): Schedule[] {
    return this.#db.prepare("select pipeline, data from pipeline_schedules").all().map((row) => ({ ...JSON.parse(String(row.data)), pipeline: String(row.pipeline) }));
  }

  memo(scope: string) {
    const row = this.#db.prepare("select generation, memo from pipeline_memos where scope = ?").get(scope);
    return { generation: Number(row?.generation || 0), memo: (row ? JSON.parse(String(row.memo)) : {}) as Record<string, unknown> };
  }

  // Dispatch is over. A lost response or restart can now replay this exact
  // request, without invoking a module or a connector twice.
  pending(id: string, visit: number): Delivery | null {
    const row = this.#db.prepare("select data from pipeline_pending where id=? and visit=?").get(id, visit);
    return row ? JSON.parse(String(row.data)) : null;
  }
  enqueue(delivery: Delivery) {
    const { id, visit, version } = delivery.body;
    const saved = this.#db.prepare(`insert into pipeline_pending(id,visit,data)
      select id,?,? from pipeline_runs where id=? and version=?`).run(visit, JSON.stringify(delivery), id, version);
    if (!saved.changes) throw Error("The step stopped before delivery.");
  }
  dropDelivery(id: string, visit: number) {
    this.#db.prepare("delete from pipeline_pending where id=? and visit=?").run(id, visit);
  }

  // A local-only step commits its result and memo together. A server-backed step
  // also records the remote receipt here before anyone gets the next visit.
  finishCode(r: Run, visit: number, scope: string, generation: number, memo?: Record<string, unknown>) {
    const attempt = JSON.stringify([r.id, r.v, r.visits[visit].stage, visit]);
    const data = JSON.stringify({ visit: r.visits[visit], memo });
    return transaction(this.#db, () => {
      const had = this.#db.prepare("select data from pipeline_receipts where attempt = ?").get(attempt);
      if (had) {
        if (had.data !== data) throw Error("The saved result differs from the new result.");
        return false;
      }
      if (memo) {
        const current = this.memo(scope);
        if (generation !== current.generation) throw Error("Another run changed the memo. Review before retrying.");
        if (JSON.stringify(current.memo) !== JSON.stringify(memo))
          this.#db.prepare("insert into pipeline_memos values(?,?,?) on conflict(scope) do update set generation=excluded.generation, memo=excluded.memo")
            .run(scope, generation + 1, JSON.stringify(memo));
      }
      this.#db.prepare("insert into pipeline_receipts values(?,?,?,?)").run(attempt, scope, generation, data);
      this.dropDelivery(r.id, visit);
      this.save(r);
      return true;
    });
  }

  // One automation of a pipeline has one schedule in a checkout, whichever workspace turned it on.
  keep(s: Schedule) {
    this.#db.prepare(`insert into pipeline_schedules(root,pipeline,automation,workspace,data) values(?,?,?,?,?)
      on conflict(root,pipeline,automation) do update set workspace=excluded.workspace, data=excluded.data`).run(s.root, s.pipeline, s.automation, s.workspace, JSON.stringify(s));
  }

  // What's on for a pipeline now, in place of what was.
  replace(was: Schedule[], now: Schedule[]) {
    transaction(this.#db, () => {
      for (const s of was) {
        if (s.claim) this.recordMiss(s, "The schedule changed before the start.", false);
        this.#db.prepare("delete from pipeline_schedules where root = ? and pipeline = ? and automation = ?").run(s.root, s.pipeline, s.automation);
      }
      now.forEach((s) => this.keep(s));
    });
  }

  // Those of a pipeline that was deleted. Of a workspace, the ones from before agentbook kept pipelines: any other goes
  // with its pipeline, which another workspace can have by then.
  forget(what: "workspace" | "pipeline", id: string) {
    this.#db.prepare(`delete from pipeline_schedules where ${what} = ?${what === "workspace" ? " and json_extract(data, '$.definition') is null" : ""}`).run(id);
  }
}
