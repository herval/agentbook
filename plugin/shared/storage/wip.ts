// What git last said of each project's branches (plugin/cli/wip.ts): how each stood against main, and how much each
// worktree hadn't committed, so a start doesn't ask git about every one of them again. This machine's own checkouts,
// so with no scope: one row per branch and per worktree, written over when it's asked again. storage.use(WipTables).

import type { DatabaseSync } from "./sqlite.ts";

// How a branch stands against main, for the two commits it was worked out for: main's (`base`) and its own (`sha`).
export interface Standing {
  base: string;
  sha: string;
  commits: { sha: string; landed: boolean }[];
  behind: number;
  moved: boolean | null;
  fork: { sha: string; at: string; subject: string } | null;
}
// How many files a worktree hadn't committed at `at` (ms), and whether a session was working in it then.
export interface Dirty {
  n: number;
  live: boolean;
  at: number;
}

export class WipTables {
  static id = "wip";
  static schema = [
    `create table wip_standing (root text not null, branch text not null, data text not null, primary key (root, branch));
     create table wip_dirty (root text not null, worktree text not null, n integer not null, live integer not null, at integer not null, primary key (root, worktree));`,
  ];

  #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // A project's branches.
  standings(root: string): Map<string, Standing> {
    const rows = this.#db.prepare("select branch, data from wip_standing where root = ?").all(root) as { branch: string; data: string }[];
    return new Map(rows.map((r) => [r.branch, JSON.parse(r.data)]));
  }
  keepStanding(root: string, branch: string, standing: Standing): void {
    this.#db.prepare("insert into wip_standing (root, branch, data) values (?, ?, ?) on conflict (root, branch) do update set data = excluded.data").run(root, branch, JSON.stringify(standing));
  }
  forgetStanding(root: string, branch: string): void {
    this.#db.prepare("delete from wip_standing where root = ? and branch = ?").run(root, branch);
  }

  // Its worktrees, by their real path.
  dirty(root: string): Map<string, Dirty> {
    const rows = this.#db.prepare("select worktree, n, live, at from wip_dirty where root = ?").all(root) as { worktree: string; n: number; live: number; at: number }[];
    return new Map(rows.map((r) => [r.worktree, { n: r.n, live: !!r.live, at: r.at }]));
  }
  keepDirty(root: string, worktree: string, { n, live, at }: Dirty): void {
    this.#db.prepare("insert into wip_dirty (root, worktree, n, live, at) values (?, ?, ?, ?, ?) on conflict (root, worktree) do update set n = excluded.n, live = excluded.live, at = excluded.at").run(root, worktree, n, live ? 1 : 0, at);
  }
  forgetDirty(root: string, worktree: string): void {
    this.#db.prepare("delete from wip_dirty where root = ? and worktree = ?").run(root, worktree);
  }
}
