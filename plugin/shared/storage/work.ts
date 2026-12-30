// A thread's work (its steps, pictures, changes), under its store's scope: what agentbook-cli sent its server of each
// post's work (work_sent, plugin/cli/work.ts) and the tokens it counted, and what the page keeps of a machine's posts' work (work_steps, work;
// server/work.ts). storage.use(WorkTables, scope).

import { scoped, transaction } from "./sqlite.ts";
import type { DatabaseSync } from "./sqlite.ts";
import type { SpentKept } from "../tokens.ts";
import type { Tally } from "../tally.ts";

// What agentbook-cli sent its server of a post's work (plugin/cli/work.ts): its steps, its plan, its turn, its
// pictures and its changes, each as it was sent, so only what changed goes next time.
export interface WorkSent {
  steps: string[];
  plan: string | null;
  turn: number | null;
  images: Record<string, number>;
  changes: Record<string, string>;
  changesAt?: string;
}

// What a thread came to before the part of it agentbook-cli follows, as it last counted that (plugin/cli/counts.ts): of a
// Claude Code thread, the lines of its transcript (`file`, its name) that begin before byte `to`.
export interface Counted {
  tally: Tally;
  file?: string;
  to?: number;
}

// How every runtime's adapter names the step that starts a subagent (plugin/cli/transcript.ts, runtimes/codex/items.ts).
// Few steps are one, so there's an index of only those, and another name for them needs another index.
export const SUBAGENT = "Subagent: ";
const STARTS_ONE = `instr(data, '"title":"${SUBAGENT}')`;

export class WorkTables {
  static id = "work";
  static schema = [
    [
      scoped("work_sent", "post text not null, data text not null", "post"),
      scoped("work_steps", "post text not null, i integer not null, data text not null", "post, i"),
      scoped("work", "post text not null, key text not null, data text not null, at text not null", "post, key"),
    ].join("\n"),
    `create index work_steps_subagents on work_steps (scope, post, i) where ${STARTS_ONE};`,
  ];

  #db: DatabaseSync;
  #scope: string;
  constructor(db: DatabaseSync, scope = "cli") {
    this.#db = db;
    this.#scope = scope;
  }
  #q(sql: string) {
    return this.#db.prepare(sql);
  }

  /* ---------- what agentbook-cli sent of a post's work (work_sent) ---------- */

  // What was sent of a post's work, as it was kept, or null when nothing was.
  sent(post: string): WorkSent | null {
    const r = this.#q("select data from work_sent where scope = ? and post = ?").get(this.#scope, post) as { data: string } | undefined;
    return r ? JSON.parse(r.data) : null;
  }
  keepSent(post: string, sent: WorkSent): void {
    this.#q("insert into work_sent (scope, post, data) values (?, ?, ?) on conflict (scope, post) do update set data = excluded.data").run(this.#scope, post, JSON.stringify(sent));
  }
  sentPosts(): string[] {
    return (this.#q("select post from work_sent where scope = ?").all(this.#scope) as { post: string }[]).map((r) => r.post);
  }
  // What was sent of a post's work forgotten, or of every post's (no `post`): it's all sent again.
  forgetSent(post: string | null = null): void {
    if (post === null) this.#q("delete from work_sent where scope = ?").run(this.#scope);
    else this.#q("delete from work_sent where scope = ? and post = ?").run(this.#scope, post);
  }

  /* ---------- the tokens agentbook-cli counted (work, under its own scope) ---------- */

  // The tokens a post used, as this machine last kept them, or null.
  spent(post: string): SpentKept | null {
    return (this.work(post, "spent")?.data as SpentKept | undefined) || null;
  }
  keepSpent(post: string, spent: SpentKept): void {
    this.saveWork(post, "spent", spent);
  }
  spentPosts(): string[] {
    return (this.#q("select post from work where scope = ? and key = 'spent'").all(this.#scope) as { post: string }[]).map((r) => r.post);
  }
  // Since when this machine counts them: since it's first asked.
  countingSince(now = new Date().toISOString()): string {
    const had = this.work("", "counting")?.data as { since: string } | undefined;
    if (!had) this.saveWork("", "counting", { since: now });
    return had?.since || now;
  }

  /* ---------- the steps agentbook-cli counted (work, under its own scope) ---------- */

  counted(post: string): Counted | null {
    return (this.work(post, "counted")?.data as Counted | undefined) || null;
  }
  keepCounted(post: string, counted: Counted): void {
    this.saveWork(post, "counted", counted);
  }

  /* ---------- what the page keeps of a post's work (work_steps, work) ---------- */

  // A post's steps from `from` on, and its plan and turn: the steps it had past them, or past `total`, go. All or
  // none.
  saveSteps(post: string, { from = 0, total = 0, steps = [], plan = null, turn = 0 }: { from?: number; total?: number; steps?: unknown[]; plan?: unknown; turn?: number }, at = new Date().toISOString()): void {
    transaction(this.#db, () => {
      this.#q("delete from work_steps where scope = ? and post = ? and (i >= ? or i >= ?)").run(this.#scope, post, from, total);
      const add = this.#q("insert into work_steps (scope, post, i, data) values (?, ?, ?, ?) on conflict (scope, post, i) do update set data = excluded.data");
      steps.forEach((s, k) => add.run(this.#scope, post, from + k, JSON.stringify(s)));
      this.saveWork(post, "plan", { plan, turn }, at);
    });
  }
  steps(post: string): unknown[] {
    return (this.#q("select data from work_steps where scope = ? and post = ? order by i").all(this.#scope, post) as { data: string }[]).map((r) => JSON.parse(r.data));
  }
  // Those of them that start a subagent, without reading the others.
  subagentSteps(post: string): unknown[] {
    return (this.#q(`select data from work_steps where scope = ? and post = ? and ${STARTS_ONE} order by i`).all(this.#scope, post) as { data: string }[]).map((r) => JSON.parse(r.data));
  }
  // The rest of a post's work, by key ("plan", "images:<step>", "picture:<url>", "changes:<scope>", "spent"): written over.
  saveWork(post: string, key: string, data: unknown, at = new Date().toISOString()): void {
    this.#q("insert into work (scope, post, key, data, at) values (?, ?, ?, ?, ?) on conflict (scope, post, key) do update set data = excluded.data, at = excluded.at").run(this.#scope, post, key, JSON.stringify(data), at);
  }
  // One of it: { data, at }, or null.
  work(post: string, key: string): { data: unknown; at: string } | null {
    const r = this.#q("select data, at from work where scope = ? and post = ? and key = ?").get(this.#scope, post, key) as { data: string; at: string } | undefined;
    return r ? { data: JSON.parse(r.data), at: r.at } : null;
  }
  // Every post's, whose key starts with `prefix` ("images:"): their data.
  workWith(prefix: string): unknown[] {
    return (this.#q("select data from work where scope = ? and substr(key, 1, ?) = ?").all(this.#scope, prefix.length, prefix) as { data: string }[]).map((r) => JSON.parse(r.data));
  }
}
