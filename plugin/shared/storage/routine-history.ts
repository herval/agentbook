// The state is a cache. routine_runs, including rows no longer in that cache, is the history.
import { index, transaction, type DatabaseSync } from "./sqlite.ts";
import type { Routine, RoutineRun } from "../types.ts";
import type { FlowCard } from "../api.ts";

const RECENT = 200;
const time = "json_extract(data, '$.at')";
const standalone = "json_extract(data,'$.pending') is not 1 and json_extract(data,'$.post') is null and json_extract(data,'$.lid') is null";
export const resultIndex = `create index run_cards on routine_runs(scope, routine, ${time} desc, id) where ${standalone};`;
export const routineHistoryIndexes = [
  index("routine_time", "routine_runs", `routine, ${time}, id`),
  index("run_time", "routine_runs", `${time}, id`),
  index("run_ord", "routine_runs", "ord"),
  index("run_delivery", "routine_runs", `routine, json_extract(data, '$.post'), ${time}`),
  index("run_pending", "routine_runs", "json_extract(data, '$.pending')"),
].join("\n");

export class RoutineHistory {
  #db: DatabaseSync;
  #scope: string;
  constructor(db: DatabaseSync, scope: string) {
    this.#db = db;
    this.#scope = scope;
  }

  // Old writers deleted rows past 200. Recover only the events still covered by an existing
  // checkpoint, without advancing a schedule, incrementing failures or changing a memo.
  recover() {
    const db = this.#db, scope = this.#scope;
    const counts = { restored: 0, duplicates: 0, missing: 0 };
    transaction(db, () => {
      const exists = db.prepare("select 1 from meta where scope = ? and key = 'run_history'");
      if (exists.get(scope)) return;
      const checkpoint = Number(db.prepare("select value from meta where scope = ? and key = 'checkpoint'").get(scope)?.value || 0);
      const removed = new Set<string>();
      const insert = db.prepare("insert or ignore into routine_runs(scope, id, routine, ord, data) values(?, ?, ?, ?, ?)");
      const find = db.prepare("select page from routines where scope = ? and id = ?");
      const events = db.prepare(`select seq, op from events where scope = ? and seq <= ?
        and (instr(op, '"t":"routine.run"') or instr(op, '"t":"routine.remove"')) order by seq desc`);
      for (const row of events.iterate(scope, checkpoint)) {
        const { t, rid, run } = JSON.parse(String(row.op));
        if (t === "routine.remove") removed.add(rid);
        if (t !== "routine.run") continue;
        const r = !removed.has(rid) && find.get(scope, rid);
        if (!r || !run?.at || typeof run.ok !== "boolean") {
          counts.missing++;
          continue;
        }
        const id = run.id || `${rid}#${row.seq}`;
        const data = JSON.stringify({ ...run, id, routine: rid, page: r.page });
        if (insert.run(scope, id, rid, Number(row.seq) - checkpoint - 1, data).changes) counts.restored++;
        else counts.duplicates++;
      }
      db.prepare("insert into meta(scope, key, value) values(?, 'run_history', ?)").run(scope, JSON.stringify(counts));
    });
    return counts;
  }

  recent(routines: Record<string, Routine>) {
    const q = this.#db.prepare(`select id, ord, data from routine_runs where scope = ? and routine = ? order by ${time} desc, id desc limit ?`);
    const rows = Object.keys(routines).flatMap((rid) => q.all(this.#scope, rid, RECENT));
    // Never evict a dispatch whose delivery still needs to be reconciled.
    const pending = this.#db.prepare(`select id, ord, data from routine_runs where scope = ? and json_extract(data, '$.pending') = 1`).all(this.#scope);
    const seen = new Set(rows.map((r) => r.id));
    for (const r of pending) if (!seen.has(r.id)) rows.push(r);
    return rows;
  }

  settle(runs: RoutineRun[], written: Map<string, string>) {
    if (runs.length <= RECENT) return runs;
    const counts = new Map<string, number>();
    const keep = [];
    for (let i = runs.length - 1; i >= 0; i--) {
      const x = runs[i];
      const n = (counts.get(x.routine) || 0) + 1;
      counts.set(x.routine, n);
      if (n <= RECENT || x.pending) keep.push(x);
      else written.delete(`routine_runs ${x.id}`);
    }
    return keep.reverse();
  }

  remove(rid: string) {
    this.#db.prepare("delete from routine_runs where scope = ? and routine = ?").run(this.#scope, rid);
  }

  get(rid: string, id: string): RoutineRun | null {
    const row = this.#db.prepare("select data from routine_runs where scope = ? and routine = ? and id = ?").get(this.#scope, rid, id);
    return row ? JSON.parse(String(row.data)) : null;
  }

  requested(rid: string, request: string) {
    const row = this.#db.prepare("select id from routine_runs where scope=? and routine=? and json_extract(data, '$.request')=? limit 1")
      .get(this.#scope, rid, request);
    return row && String(row.id);
  }

  // Size of the serialized evidence, not the shared database, event log,
  // attached files or any other owner's rows. Read only on demand.
  bytes(ids: string[]) {
    const sum = this.#db.prepare("select sum(octet_length(data)) as bytes from routine_runs where scope=? and routine=?");
    return ids.reduce((n, id) => n + Number(sum.get(this.#scope, id).bytes || 0), 0);
  }

  // A peer can send the same twenty rows after they have left the in-memory cache, or
  // reuse an old rid#seq. Preserve both the existing identity and its paging boundary.
  find(id: string) {
    const row = this.#db.prepare("select data, ord from routine_runs where scope = ? and id = ?").get(this.#scope, id);
    return row && { data: String(row.data), ord: Number(row.ord) };
  }

  // A new row with an old or equal timestamp mustn't slide into an already open result set.
  page(ids: string[], cursor = "", limit = 50) {
    const empty = { runs: [] as RoutineRun[], next: "" };
    if (!ids.length) return empty;
    const [bound, at, ...tail] = cursor.split("/");
    const ceiling = bound ? Number(bound) : this.lastOrd();
    if (!Number.isSafeInteger(ceiling) || (cursor && (!at || !tail.length))) return empty;
    const n = Math.max(1, Math.min(200, Math.trunc(limit) || 50));
    const rows = this.#db.prepare(`select data from routine_runs where scope = ? and routine in (${ids.map(() => "?").join(",")})
        and (${time}, id) < (?, ?) and ord <= ? order by ${time} desc, id desc limit ?`)
      .all(this.#scope, ...ids, at || "Z", tail.join("/"), ceiling, n + 1);
    const runs: RoutineRun[] = rows.slice(0, n).map((row) => JSON.parse(String(row.data)));
    const last = runs.at(-1);
    return { runs, next: rows.length > n ? `${ceiling}/${last.at}/${last.id}` : "" };
  }

  // How many runs each routine has.
  counts(): Map<string, number> {
    const rows = this.#db.prepare("select routine, count(*) as n from routine_runs where scope = ? group by routine").all(this.#scope);
    return new Map(rows.map((r) => [String(r.routine), Number(r.n)]));
  }

  lastOrd() {
    return Number(this.#db.prepare("select max(ord) as n from routine_runs where scope = ?").get(this.#scope).n || 0);
  }

  // Fetch at most the current feed window. The SQL projection excludes log, error,
  // input and widget data even when the only surviving evidence is the status.
  results(routines: { id: string; name: string }[], options: { oldest: boolean; after?: string; id?: string; n: number; terms: string[] }) {
    const { oldest, after, id, n, terms } = options;
    const found: FlowCard[] = [];
    let total = 0;
    const summary = "substr(json_extract(data, '$.summary'),1,200)";
    const match = terms.map(() => ` and instr(lower(? || ' ' || coalesce(${summary},'')), ?) > 0`).join("");
    const where = `from routine_runs where scope = ? and routine = ? and ${standalone}${match}`;
    const count = this.#db.prepare("select count(*) as n " + where);
    const cmp = oldest ? ">" : "<";
    const bound = after ? `and (${time} ${cmp} ? or (${time} = ? and id > ?))` : "";
    const read = this.#db.prepare(`select id, ${time} as at, ${summary} as summary,
      case when json_extract(data,'$.unknown') then 'Unknown' when json_extract(data,'$.skipped') then 'Skipped'
      when json_extract(data,'$.ok') then 'Completed' else 'Failed' end as status
      ${where} ${bound} order by ${time} ${oldest ? "asc" : "desc"}, id limit ?`);
    for (const r of routines) {
      const args = [this.#scope, r.id, ...terms.flatMap((x) => [r.name, x.toLowerCase()])];
      const size = Number(count.get(...args).n);
      total += size;
      if (!size || !n) continue;
      for (const row of read.all(...args, ...(after ? [after, after, id || ""] : []), n))
        found.push({ id: String(row.id), at: String(row.at), routine: r.id, name: r.name, status: row.status as FlowCard["status"], ...(row.summary ? { summary: String(row.summary) } : {}) });
    }
    return { found, total };
  }

  watchCount(rid: string, after: string) {
    return Number(this.#db.prepare(`select count(*) as n from routine_runs where scope = ? and routine = ? and ${time} > ?
      and json_extract(data, '$.why') = 'watch' and json_extract(data, '$.skipped') is null`).get(this.#scope, rid, after).n);
  }

  // A live agent can outlast the working set. Look up only the matching
  // launch or continuation of a thread already visible to the owner.
  dispatched(rid: string, field: "post" | "lid", value: string, before = "Z"): RoutineRun | null {
    const key = field === "post" ? "$.post" : "$.lid";
    const row = this.#db.prepare(`select data from routine_runs where scope = ? and routine = ? and json_extract(data, '${key}') = ?
      and ${time} <= ? and (json_extract(data, '$.ok') = 1 or json_extract(data, '$.stopped') = 1) and json_extract(data, '$.skipped') is null order by ${time} desc limit 1`)
      .get(this.#scope, rid, value, before);
    return row ? JSON.parse(String(row.data)) : null;
  }

  delivery(rid: string, post: string, before = "Z") {
    return this.dispatched(rid, "post", post, before)?.at;
  }
}
