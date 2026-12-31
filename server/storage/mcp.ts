// The MCP servers on Connectors, as this page's agents have used them (server/integrations/mcp.ts). storage.use(McpTables).
//
// mcp_lists: when a server's tools were last listed, and what it calls itself.
// mcp_tools: those tools, in its order: what each says it does and takes, whether the server marks it read-only now
// (`reads`) and did when this page first saw it (`first`), and when what it says it does last changed. One its server
// drops stays, `gone`, so it can't come back as another kind than it first was.
// mcp_calls: each call an agent made, kept 30 days, seen only by the connector's owner: when, the tool, the thread and
// its agent, how long it took and how it ended ("ok"; "failed", when the tool said it went wrong; "error", "timeout" or
// "signed_out"; "off" or "asked", when it wasn't made; "used", one that asked and was said yes to, once that call is
// made, which has a row of its own; "sent", one its thread's machine is making, until that says how it ended). Never what
// was sent, nor what came back.

import { prepared, transaction } from "../../plugin/shared/storage/sqlite.ts";
import type { DatabaseSync } from "../../plugin/shared/storage/sqlite.ts";
import type { McpTool } from "../../plugin/shared/mcp-client.ts";

export type McpToolRow = {
  ui?: McpTool["ui"];
  connector: string;
  name: string;
  title: string | null;
  does: string;
  takes: string;
  reads: number;
  first: number;
  changed: string | null;
  ord: number;
  gone: number;
};
export type McpOutcome = "ok" | "failed" | "error" | "timeout" | "signed_out" | "off" | "asked" | "used" | "sent";
export type McpCallRow = {
  id: string;
  owner: string;
  connector: string;
  at: string;
  tool: string;
  post: string | null;
  agent: string | null;
  ms: number;
  outcome: McpOutcome;
};

export class McpTables {
  static id = "mcp";
  static schema = [
    "create table mcp_lists (connector text primary key, at text not null, title text); create table mcp_tools (connector text not null, name text not null, title text, does text not null, takes text not null, reads integer not null, first integer not null, changed text, ord integer not null, gone integer not null, primary key (connector, name)); create table mcp_calls (id text primary key, owner text not null, connector text not null, at text not null, tool text not null, post text, agent text, ms integer not null, outcome text not null); create index mcp_calls_connector on mcp_calls (connector, at)",
    // Refresh pre-Apps catalogs without losing the original read-only marks.
    "alter table mcp_tools add column ui text; alter table mcp_calls add column app text; update mcp_lists set at = '1970-01-01T00:00:00.000Z'",
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  list(connector: string): { at: string; title: string | null } | null {
    const r = prepared(this.#db, "select at, title from mcp_lists where connector = ?").get(connector) as { at: string; title: string | null } | undefined;
    return r ? { ...r } : null;
  }
  // A server's tools, in its order, those it dropped too.
  tools(connector: string): McpToolRow[] {
    const rows = prepared(this.#db, "select * from mcp_tools where connector = ? order by gone, ord").all(connector) as (Omit<McpToolRow, "ui"> & { ui: string | null })[];
    return rows.map(({ ui, ...r }) => ui ? { ...r, ui: JSON.parse(ui) } : r);
  }
  // Its tools as they are now: all of its rows, for the ones there were.
  setTools(connector: string, at: string, title: string | null, rows: McpToolRow[]): void {
    transaction(this.#db, () => {
      this.#db.prepare("insert into mcp_lists (connector, at, title) values (?, ?, ?) on conflict (connector) do update set at = excluded.at, title = excluded.title").run(connector, at, title);
      this.#db.prepare("delete from mcp_tools where connector = ?").run(connector);
      const add = this.#db.prepare("insert into mcp_tools (connector, name, title, does, takes, reads, first, changed, ord, gone, ui) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const r of rows) add.run(connector, r.name, r.title, r.does, r.takes, r.reads, r.first, r.changed, r.ord, r.gone, r.ui ? JSON.stringify(r.ui) : null);
    });
  }

  addCall(r: McpCallRow, app: string | null = null): void {
    this.#db.prepare("insert into mcp_calls (id, owner, connector, at, tool, post, agent, ms, outcome, app) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.owner, r.connector, r.at, r.tool, r.post, r.agent, r.ms, r.outcome, app);
  }
  // The hub keeps only the original binding, never the arguments, result or HTML.
  appCall(owner: string, post: string, id: string) {
    return this.#db.prepare("select connector, tool, app from mcp_calls where id = ? and owner = ? and post = ? and outcome = 'ok' and app is not null").get(id, owner, post) as { connector: string; tool: string; app: string } | undefined;
  }
  // The yes a question got, used by the call it was for (`r`, by the id the question carries): false when one was made with
  // it before. A question that another of your hubs asked isn't here yet, and is from then on.
  use(r: Omit<McpCallRow, "ms" | "outcome">): boolean {
    return this.#db.prepare("insert into mcp_calls (id, owner, connector, at, tool, post, agent, ms, outcome) values (?, ?, ?, ?, ?, ?, ?, 0, 'used') on conflict (id) do update set outcome = 'used' where outcome = 'asked'").run(r.id, r.owner, r.connector, r.at, r.tool, r.post, r.agent).changes > 0;
  }
  // The same, not used after all: its server never ran it. `of`: only when it was for this one's tool, from its thread.
  unuse(id: string, of?: Pick<McpCallRow, "connector" | "tool" | "post">): void {
    if (of) this.#db.prepare("update mcp_calls set outcome = 'asked' where id = ? and outcome = 'used' and connector = ? and tool = ? and post is ?").run(id, of.connector, of.tool, of.post);
    else this.#db.prepare("update mcp_calls set outcome = 'asked' where id = ? and outcome = 'used'").run(id);
  }
  // A call its thread's machine made, over: its row, or null when none of that thread's was under way with that id.
  ended(r: Pick<McpCallRow, "id" | "owner" | "post" | "outcome" | "ms">): McpCallRow | null {
    const row = this.#db.prepare("update mcp_calls set outcome = ?, ms = ? where id = ? and owner = ? and post is ? and outcome = 'sent' returning *").get(r.outcome, r.ms, r.id, r.owner, r.post) as McpCallRow | undefined;
    return row ? { ...row } : null;
  }
  // A connector's calls that reached its server since a time.
  made(connector: string, since: string): number {
    return (this.#db.prepare("select count(*) n from mcp_calls where connector = ? and at >= ? and outcome in ('ok', 'failed', 'error', 'timeout', 'sent')").get(connector, since) as { n: number }).n;
  }
  // Its last calls, newest first.
  calls(owner: string, connector: string, limit: number): McpCallRow[] {
    return (this.#db.prepare("select * from mcp_calls where owner = ? and connector = ? order by at desc, id desc limit ?").all(owner, connector, limit) as McpCallRow[]).map((r) => ({ ...r }));
  }
  // Calls older than `calls` go.
  prune(calls: string): void {
    this.#db.prepare("delete from mcp_calls where at < ?").run(calls);
  }
  // The connectors there's anything of.
  connectors(): string[] {
    return (this.#db.prepare("select connector from mcp_lists union select connector from mcp_calls").all() as { connector: string }[]).map((r) => r.connector);
  }
  // A connector removed: its tools and its log.
  drop(connector: string): void {
    for (const t of ["mcp_lists", "mcp_tools", "mcp_calls"]) this.#db.prepare(`delete from ${t} where connector = ?`).run(connector);
  }
}
