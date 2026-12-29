// Pages, versions, snapshots, and dashboard metadata. Types only, which Node strips: nothing here runs.

import type { AgentOn } from "../agents-on.ts";
import type { By, Iso, Visibility } from "./common.ts";
import type { Picture } from "./agents.ts";
import type { NoteComment } from "./notes.ts";
import type { PanelQuery, Widget } from "./widgets.ts";
import type { Rule } from "../filter-rules.ts";
import type { LiveStates } from "../live-state.ts";
import type { Role } from "../roles.ts";

// An artifact's or a doc's public copy on the public site (server/api/public-site.ts), as its owner last had it there:
// changed only as they press Publish, put it on their profile, or turn its link off. `id`, `rev` and `sha`: the copy, on
// the site. `v`: the version that's public, and `title` the one it had. `url`: its link; `page`: its address on their
// profile, once it has been on it. `off`: when its link was turned off, until the site has said that it's gone.
export interface PublicCopy {
  id: string;
  rev: number;
  sha: string;
  v: number;
  title: string;
  listed: boolean;
  url: string;
  page: string | null;
  at: Iso;
  off?: Iso;
}
export type PageColor = "purple" | "teal" | "red" | "amber" | "blue" | "pink" | "green" | "gray";
// A grid of saved widgets and optional queries (pages.ts), or an artifact with files.
export interface Page {
  id: string;
  // The machine it belongs to (design/hubs-and-spokes.md): its id on its person's agentbook account. A hub's page
  // keeps every machine's; a spoke's, its own only. Null: the page's own machine (or one not on an account).
  machine?: string | null;
  // The machine whose page an artifact was made on: where an app's rows are, when `machine` has no page of its own
  // (server/core/machines.ts, firesHere).
  home?: string | null;
  // When it last changed, on any page (design/hubs-and-spokes.md): pages send each other a record's changes, and the
  // later one wins. `alias`: its id on the page it came from, when that id was another record's here.
  changed?: string;
  alias?: string;
  title: string;
  emoji: string;
  // A picture it shows in place of its emoji, as an avatar's (agents.ts): its hash and type, its bytes in the server's
  // avatars folder. Null or missing: its emoji.
  picture?: Picture | null;
  // Its public copy. Its owner's alone to know (server/policy.ts).
  site?: PublicCopy | null;
  color: PageColor | null;
  about: string;
  visibility: Visibility;
  // Whether the people who keep it see its threads' work.
  show_work?: boolean;
  by: By;
  owner?: string | null;
  contributors: PageContributor[];
  // The agents on it (agents-on.ts).
  agents?: AgentOn[];
  widgets: Widget[];
  version: number;
  created: Iso;
  updated: Iso;
  // When it last moved up the feed (a routine's quiet refresh doesn't move it).
  moved?: Iso;
  archived: Iso | null;
  // Set by its first version, with `moved` and `recent`.
  last?: PageLast;
  // Its latest versions that weren't quiet, newest last.
  recent?: { v: number; at: Iso; by: By }[];
  // Original pages omit kind. Dashboard grids can mix saved and query widgets. File artifacts have no widgets.
  kind?: "dashboard" | "artifact";
  dash?: PageDash;
  files?: ArtifactFiles;
  // The version its files last changed in: what a frame open on it loads, and what a save by hand has to have seen. A
  // version of its rows or its title leaves them be. Missing: from before there were any of rows.
  files_v?: number;
  // Its rows, for an app that keeps some, as they were last kept in a version (server/api/app-history.ts).
  rows?: PageRows;
  // An artifact copied from claude.ai (ab_artifact keep): the link it came from.
  from?: string;
  // What's said on it (comments.ts), for the people who keep it.
  comments?: NoteComment[];
  // What readers set in its html widgets, by the widget's id (live-state.ts).
  states?: LiveStates;
}
// An artifact's files, by their path in it ("index.html", "js/app.js"): each one's bytes are a blob, by their sha256,
// so a version is a list of hashes rather than a copy (plugin/shared/artifacts.ts).
export interface ArtifactFile {
  sha: string;
  size: number;
  type: string;
}
export type ArtifactFiles = Record<string, ArtifactFile>;
// An app's rows as they were at one moment: a blob, gzipped, and how many. Never among its files, which its page reads.
export interface PageRows {
  sha: string;
  size: number;
  n: number;
}
// A person its owner put on a page (a username), and what they may do with it (roles.ts; none says change it), with
// every agent of theirs. Its owner isn't listed.
export interface PageContributor {
  user: string;
  role?: Role;
  at?: Iso;
  // Who added them: a username.
  by?: string | null;
}
// Its latest version, in brief.
export interface PageLast {
  v: number;
  at: Iso;
  by: By;
  summary: string;
  changes: PageChange[];
  // The version it restored.
  restored: number | null;
  // Made by hand.
  hand: boolean;
}
// A dashboard's variables and the range it opens on.
export interface PageDash {
  vars: DashVar[];
  range: string;
  // Queries with a name, which several of its panels may ask (a panel's query says which: `dataset`).
  datasets?: Record<string, DashQuery>;
}
export interface DashQuery {
  title: string;
  description?: string;
  query: PanelQuery;
}
export interface DashVar {
  id: string;
  label: string;
  // What it's picked from; none when it's typed instead, as its rule lets (filter-rules.ts).
  values: string[];
  rule?: Rule;
  default: string | string[];
  multi?: boolean;
  all?: false;
}
// What a version changed: a widget added, changed or removed, or the page's title, icon, description, variables,
// range or layout.
export interface PageChange {
  w: string;
  kind: "added" | "changed" | "removed";
  id?: string;
  // An artifact's file that changed, by its path.
  file?: string;
  text?: string;
  what?: "title";
  from?: string;
  to?: string;
  // A table's rows that changed, the ones that matter most first; `more` is how many others did.
  rows?: PageRowChange[];
  more?: number;
}
// A table's row, found by its first cell (`key`): added, removed, or changed in its `col` (the first column that
// did, a status before one that didn't), from one cell to another, with each one's status.
export interface PageRowChange {
  kind: "added" | "removed" | "changed";
  key: string;
  col?: string;
  from?: string;
  to?: string;
  was?: string;
  status?: string;
}
// One version of a page, with a copy of it as it then was.
export interface PageVersion {
  id: string;
  page: string;
  v: number;
  at: Iso;
  by: By;
  summary: string;
  changes: PageChange[];
  restored: number | null;
  hand: boolean;
  // A routine's refresh, which didn't move the page up the feed.
  quiet?: true;
  // Only its rows changed (server/api/app-history.ts).
  rows_only?: true;
  snapshot: PageSnapshot;
}
export interface PageSnapshot {
  title: string;
  emoji: string;
  about: string;
  widgets: Widget[];
  dash?: PageDash;
  files?: ArtifactFiles;
  rows?: PageRows;
}
// A thread its person put on a page by hand, moved from another, or took off one (`page` null, `was` the one it left).
export interface PagePost {
  page: string | null;
  was: string | null;
  by: By | null;
  at: Iso;
  // Its agent heard so.
  told: boolean;
}
