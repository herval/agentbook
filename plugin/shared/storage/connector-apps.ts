// An ab_mcp call can be hidden inside a batch of runtime tools. Keep a step for the
// view independently of the transcript, on the machine that made the call. Only
// the label goes into post.steps. Reopening never repeats the original operation.
import { MAX_RESULT } from "../mcp-app-resource.ts";
import type { McpReply } from "../mcp-servers.ts";
import type { McpAppLabel, McpAppResult } from "../mcp-apps.ts";
import type { DatabaseSync } from "./sqlite.ts";

const KEEP_MS = 30 * 86400e3; // the connector log's lifetime
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_CARDS = 256;
const PREFIX = "connector-app:";
const since = () => new Date(Date.now() - KEEP_MS).toISOString();
export const connectorStep = (step: string) => step.startsWith(PREFIX);

export class ConnectorApps {
  static id = "connector_apps";
  static schema = [
    `create table connector_apps (id text primary key, post text not null, at text not null, server text not null, tool text not null, title text, snapshot text not null, bytes integer not null);
     create index connector_apps_post on connector_apps (post, at)`,
  ];
  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
    this.prune();
  }

  prune() {
    this.#db.prepare("delete from connector_apps where at < ?").run(since());
    this.#db.exec(`delete from connector_apps where id in (
      select id from (select id, row_number() over w as n, sum(bytes) over w as total
        from connector_apps window w as (order by at desc, id desc))
      where n > ${MAX_CARDS} or total > ${MAX_BYTES})`);
  }

  forget(post: string) {
    this.#db.prepare("delete from connector_apps where post = ?").run(post);
  }

  keep(post: string, reply: McpReply, input: Record<string, unknown>): boolean {
    if (!reply.app || reply.failed || reply.app.result.isError) return false;
    const snapshot = JSON.stringify({ input, result: reply.app.result });
    const bytes = Buffer.byteLength(snapshot);
    if (bytes > MAX_RESULT) return false;
    this.#db.prepare("insert into connector_apps (id, post, at, server, tool, title, snapshot, bytes) values (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(reply.app.id, post, new Date().toISOString(), reply.server, reply.tool, reply.app.title || null, snapshot, bytes);
    this.prune();
    return true;
  }

  labels(post: string): { id: string; at: string; label: McpAppLabel }[] {
    const rows = this.#db.prepare("select id, at, server, tool, title from connector_apps where post = ? and at >= ? order by at, id").all(post, since()) as { id: string; at: string; server: string; tool: string; title: string | null }[];
    return rows.map(({ id, at, server, tool, title }) => ({
      id: PREFIX + id, at, label: { server, title: server, tool, ...(title ? { toolTitle: title } : {}) },
    }));
  }

  get(post: string, step: string): { id: string; input: Record<string, unknown>; result: McpAppResult } | null {
    if (!connectorStep(step)) return null;
    const id = step.slice(PREFIX.length);
    const row = this.#db.prepare("select snapshot from connector_apps where post = ? and id = ? and at >= ?").get(post, id, since()) as { snapshot: string } | undefined;
    return row ? { id, ...JSON.parse(row.snapshot) } : null;
  }
}
