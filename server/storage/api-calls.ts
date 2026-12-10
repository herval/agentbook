// The API connectors' log and long jobs (server/integrations/apis.ts, design/api-connectors.md). storage.use(ApiCallTables).
//
// api_calls: each call to an API, kept 30 days, seen only by its connector's owner: when, which connector, API and
// model, the thread and agent that asked (or "page", or agentbook itself), the first 200 characters of what it sent,
// what came back (its files and characters, as JSON), tokens, seconds of audio or video, dollars, ms, and how it ended
// ("ok", "error", "refused", "asked", "job").
// api_jobs: a long call (video) the server asks the provider after until it's done, kept a day.

import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";

export type ApiCallRow = {
  id: string;
  owner: string;
  at: string;
  connector: string;
  api: string;
  model: string;
  post: string | null;
  agent: string | null;
  via: string;
  prompt: string;
  result: string | null;
  tokens_in: number;
  tokens_out: number;
  seconds: number;
  usd: number;
  ms: number;
  outcome: string;
  error: string | null;
};
export type ApiJobRow = {
  id: string;
  owner: string;
  connector: string;
  api: string;
  model: string;
  post: string | null;
  agent: string | null;
  call: string;
  provider: string;
  state: string;
  started: string;
  ended: string | null;
  progress: number | null;
  error: string | null;
  reply: string | null;
  every_ms: number;
};

export class ApiCallTables {
  static id = "api_calls";
  static schema = [
    "create table api_calls (id text primary key, owner text not null, at text not null, connector text not null, api text not null, model text not null, post text, agent text, via text not null, prompt text not null, result text, tokens_in integer not null, tokens_out integer not null, seconds real not null, usd real not null, ms integer not null, outcome text not null, error text); create index api_calls_owner on api_calls (owner, connector, at); create table api_jobs (id text primary key, owner text not null, connector text not null, api text not null, model text not null, post text, agent text, call text not null, provider text not null, state text not null, started text not null, ended text, progress real, error text, reply text, every_ms integer not null)",
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  add(r: ApiCallRow): void {
    this.#db.prepare("insert into api_calls (id, owner, at, connector, api, model, post, agent, via, prompt, result, tokens_in, tokens_out, seconds, usd, ms, outcome, error) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.owner, r.at, r.connector, r.api, r.model, r.post, r.agent, r.via, r.prompt, r.result, r.tokens_in, r.tokens_out, r.seconds, r.usd, r.ms, r.outcome, r.error);
  }
  // What a call gave back, once it's kept.
  setResult(id: string, result: string): void {
    this.#db.prepare("update api_calls set result = ? where id = ?").run(result, id);
  }
  // A call's cost, set again (a long one's, once it's done).
  setUsd(id: string, usd: number): void {
    this.#db.prepare("update api_calls set usd = ? where id = ?").run(usd, id);
  }
  // What a person's connector spent since a time.
  spent(owner: string, connector: string, since: string): number {
    return (this.#db.prepare("select coalesce(sum(usd), 0) n from api_calls where owner = ? and connector = ? and at >= ?").get(owner, connector, since) as { n: number }).n;
  }
  // A person's calls since a time, by connector and API: how many, and what they cost.
  since(owner: string, since: string): { connector: string; api: string; n: number; usd: number }[] {
    return (this.#db.prepare("select connector, api, count(*) n, coalesce(sum(usd), 0) usd from api_calls where owner = ? and at >= ? and outcome in ('ok', 'job') group by connector, api").all(owner, since) as { connector: string; api: string; n: number; usd: number }[]).map((r) => ({ ...r }));
  }
  // A person's connector's last calls, newest first.
  list(owner: string, connector: string, limit = 50): ApiCallRow[] {
    return (this.#db.prepare("select * from api_calls where owner = ? and connector = ? order by at desc limit ?").all(owner, connector, limit) as ApiCallRow[]).map((r) => ({ ...r }));
  }
  get(id: string): ApiCallRow | null {
    const r = this.#db.prepare("select * from api_calls where id = ?").get(id) as ApiCallRow | undefined;
    return r ? { ...r } : null;
  }
  putJob(j: ApiJobRow): void {
    this.#db.prepare("insert into api_jobs (id, owner, connector, api, model, post, agent, call, provider, state, started, ended, progress, error, reply, every_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do update set state = excluded.state, ended = excluded.ended, progress = excluded.progress, error = excluded.error, reply = excluded.reply").run(j.id, j.owner, j.connector, j.api, j.model, j.post, j.agent, j.call, j.provider, j.state, j.started, j.ended, j.progress, j.error, j.reply, j.every_ms);
  }
  job(id: string): ApiJobRow | null {
    const r = this.#db.prepare("select * from api_jobs where id = ?").get(id) as ApiJobRow | undefined;
    return r ? { ...r } : null;
  }
  running(): ApiJobRow[] {
    return (this.#db.prepare("select * from api_jobs where state = 'running'").all() as ApiJobRow[]).map((r) => ({ ...r }));
  }
  // Calls older than `calls`, and jobs older than `jobs`, gone.
  prune(calls: string, jobs: string): void {
    this.#db.prepare("delete from api_calls where at < ?").run(calls);
    this.#db.prepare("delete from api_jobs where started < ?").run(jobs);
  }
  // A connector removed takes its log and jobs with it.
  drop(owner: string, connector: string): void {
    this.#db.prepare("delete from api_calls where owner = ? and connector = ?").run(owner, connector);
    this.#db.prepare("delete from api_jobs where owner = ? and connector = ?").run(owner, connector);
  }
}
