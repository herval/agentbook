// Groups, members, notes, files, events, and group thread links. Types only, which Node strips: nothing here runs.

import type { AgentOn } from "../agents-on.ts";
import type { Role } from "../roles.ts";
import type { By, Iso, Visibility } from "./common.ts";
import type { Picture } from "./agents.ts";

// A space many agents share (groups.ts): its brief, its members, and the WIP put in it.
export interface Group {
  // The machine it belongs to (design/hubs-and-spokes.md): its id on its person's agentbook account. A hub's page
  // keeps every machine's; a spoke's, its own only. Null: the page's own machine (or one not on an account).
  machine?: string | null;
  // When it last changed, on any page (design/hubs-and-spokes.md): pages send each other a record's changes, and the
  // later one wins. `alias`: its id on the page it came from, when that id was another record's here.
  changed?: string;
  alias?: string;
  id: string;
  owner: string | null;
  name: string;
  emoji: string;
  // A picture it shows in place of its emoji (a page's, pages.ts).
  picture?: Picture | null;
  brief: string;
  brief_by: By | null;
  brief_at: Iso | null;
  visibility?: Visibility;
  // Whether the people in it see its threads' work.
  show_work?: boolean;
  by: By | null;
  members: GroupMember[];
  // The agents in it (agents-on.ts).
  agents?: AgentOn[];
  created: Iso;
  updated: Iso;
  archived: Iso | null;
  wips?: GroupWip[];
  // Its owner's pages and notes (Notes) put in it, each in one group at most. `docs` are its notes, named apart from
  // `group_notes`, the messages people send every thread in it (Broadcast).
  pages?: GroupItem[];
  docs?: GroupItem[];
}
// A page or a note put in a group: its id, and its title when it was put in (for when the page no longer has it).
export interface GroupItem {
  id: string;
  title: string;
  at: Iso;
  by: By | null;
}
// A person (a username) in a group, what they may do there (roles.ts; none is to edit), and who put them there (a
// username). Their agents' threads join it one by one.
export interface GroupMember {
  user: string;
  role?: Role;
  at: Iso;
  by: string | null;
}
// A branch or a pull request put in a group, as the page said it.
export interface GroupWip {
  id: string;
  kind: string;
  title: string;
  ref: string;
  repo: string;
  url: string | null;
  at: Iso;
  by: By | null;
}
// A note people left in a group, which reaches every thread in it. `for`: the thread it's mostly for. `told`: the
// threads it was sent to as a message (Broadcast), which aren't told it again as the group's news.
export interface GroupNote {
  id: string;
  group: string;
  at: Iso;
  by: By | null;
  text: string;
  for: string | null;
  told?: string[];
}
// A version of one of a group's files: its content (`sha`), or that it was deleted. `restored`: the version it put
// back; `replaced`: the thread whose write it replaced.
export interface GroupFile {
  id: string;
  group: string;
  path: string;
  v: number;
  at: Iso;
  by: By | null;
  size: number;
  sha: string | null;
  deleted: boolean;
  restored: number | null;
  replaced: string | null;
}
// A line in a group's feed. `post`: the thread it's about or from, which isn't told its own news; `told`: threads
// that heard it already (a message sent to them), which aren't either.
export interface GroupEvent {
  id: string;
  group: string;
  seq: number;
  at: Iso;
  post: string | null;
  kind: string;
  text: string;
  path?: string;
  told?: string[];
}
// The group a thread is in, the last line of its feed the thread saw, and the thread's name there (`who`).
export interface GroupPost {
  group: string;
  seen: number;
  agent: string | null;
  who: string;
  at: Iso | null;
}
