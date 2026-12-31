// Follows and server-only store records (prefs, bell news, cloud sandboxes, images, shared machines). Types only.

import type { Role } from "../roles.ts";
import type { ThemeId } from "../themes.ts";
import type { Iso } from "./common.ts";
import type { VerdictKind } from "./shapes.ts";
import type { PrLineKind } from "./threads.ts";

/* ---------- follows ---------- */

// Following is your feed only: nobody asks, nobody's told, and it lets nobody see anything.
// An agent whose threads you have in your feed, or (`off`) one you turned off while you follow its owner.
export interface AgentFollow {
  agent: string;
  user: string;
  at: Iso;
  off?: true;
}
// What follows.seed left, under the key "seeded", from before follows were your feed only.
export interface FollowsSeeded {
  at: Iso;
}
export type AgentFollows = Record<string, AgentFollow> & { seeded?: FollowsSeeded };
// A person whose things you have in your feed: a contact of yours.
export interface PersonFollow {
  person: string;
  user: string;
  at: Iso;
}
// Two people who are each other's contact (`at`: since when), or one asking the other to be (`ask`: who asks, since
// `ask_at`), by the two account ids in order (`a` < `b`): each can put the other on things of theirs.
export interface Contact {
  a: string;
  b: string;
  at?: Iso;
  ask?: string;
  ask_at?: Iso;
  // What they said with their ask.
  note?: string;
  // Once they're contacts: who asked.
  by?: string;
}
// Someone (an account id) on a thread, or on an agent: what they may do (roles.ts), who put them there (a username) and
// when. One with no role is from before there were any here: a Commenter (threadRoleOf).
export interface OnThread {
  user: string;
  role?: Role;
  by: string | null;
  at: Iso;
}
// The people a thread's owner put on it: they see it, and its work. `started`: it was given the people it starts with
// (thread.start), which happens once, so someone taken off it stays off.
export interface ThreadPeople {
  post: string;
  people: OnThread[];
  started?: true;
}
// The people an agent's owner shares it with, by the page's id of the agent: they see what it's called and its profile,
// and each thread it starts from then on starts with them on it.
export interface AgentPeople {
  agent: string;
  people: OnThread[];
}
// The people picked for a thread before there was one, by the page's id of its launch: instead of its agent's, none of
// them too.
export interface LaunchPeople {
  launch: string;
  people: { user: string; role: Role }[];
  by: string | null;
}
// A person's page updates archived off their feed: page -> when it last moved up the feed then (or "").
export type FeedArchived = Record<string, string>;

/* ---------- the server's own ---------- */

// A person's settings and when each last changed.
export interface Prefs {
  theme?: ThemeId;
  theme_at?: Iso;
  auto_archive?: boolean;
  auto_archive_at?: Iso;
  private_terminals?: boolean;
  private_terminals_at?: Iso;
  agent_thread_titles?: boolean;
  agent_thread_titles_at?: Iso;
  // To their contacts, never online (server/presence.ts).
  invisible?: boolean;
  invisible_at?: Iso;
  // The composer's presets, in the order they were saved, and when a thread last started from each (`preset_used`):
  // a saved one by its name (`bird`), an agent that starts the same way every time by `agent:<id>`, a thread of yours
  // by "~you".
  // `preset_gone`: the ones gone lately, by id with when, which your other hubs hear of (plugin/shared/presets.ts).
  presets?: Preset[];
  preset_used?: Record<string, Iso>;
  preset_gone?: Record<string, Iso>;
}
// A preset (the feed's composer): the picks a thread starts with, under a name (`bird`: a bird's, or the one its person
// gave it, presetNameFrom), which the threads it starts take with a number ("gannet 9"). As the composer keeps them:
// `agent` the agent's id on the page; `model`, `effort` and `mode` "" for its default; `ws` a workspace's id or "" for none; `branch` the branch menu's value ("" the
// folder's branch, "tree" a new worktree, or a branch's name); `where` "" your feed, a page's id or "group:<id>";
// `vis` who sees it ("" its agent's own setting). `id` is the same on every hub of yours; `rebirds`, how many times it
// was given another name: by its person, or as another hub's preset had its own (none: never).
export interface Preset {
  id?: string;
  bird: string;
  rebirds?: number;
  agent: string;
  model?: string;
  effort?: string;
  mode?: string;
  ws?: string;
  branch?: string;
  where?: string;
  vis?: string;
  made: Iso;
}
// A thread Auto-archive archived. `skipped`: one done already when it was turned on, left as it was.
export interface AutoArchived {
  user: string;
  at: Iso;
  why: string | null;
  title: string | null;
  skipped?: true;
}
// News for a person's bell (server/news.ts): a long turn ended, a goal reached or stopped at a limit, a pull request's
// line, or a result its agent flagged.
// `key` says what it's about, so it's said once.
export interface NewsItem {
  kind: "turn" | "goal" | "pr" | "flag";
  post: string;
  text: string;
  at: Iso;
  key?: string;
  verdict?: VerdictKind | null;
  mins?: number;
  pr?: { url: string; number: number | null; kind: PrLineKind };
  link?: string | null;
}
// The cloud sandbox a machine runs in: which connector of its owner's wakes it (boat's, exe.dev's or Fly.io's), and
// which sandbox. One agentbook made on boat (`made`) has the image it came from and the boat environment for its secrets
// (their names only).
export interface MachineCloud {
  connector: string;
  sandbox: string;
  at: Iso;
  // Which provider it runs on, by its connector's kind: "exe" (exe.dev), "sprites" (Fly.io), or boat when it has none.
  kind?: string;
  // An exe.dev or Fly.io machine agentbook made, waiting for its person to say yes to its code on the relay's page (`code`,
  // `url`), as `agentbook login` printed it there.
  login?: { code: string; url: string; at: Iso } | null;
  // Whether git there signs in to GitHub as its owner (on unless turned off).
  github?: boolean;
  made?: true;
  image?: string | null;
  v?: number | null;
  size?: string | null;
  env?: string | null;
  env_name?: string | null;
  secrets?: string[];
  // Its setup is running, or failed; an update to this image version is running; boat no longer has it.
  setting?: true;
  setup_error?: string;
  updating?: number;
  gone?: true;
}
// What a cloud machine of its owner's starts with, as a draft they edit; building it makes a version.
export interface Image {
  id: string;
  owner: string;
  connector: string | null;
  name: string;
  def: ImageDef;
  // Its newest version built, or being built.
  v: number;
  created: Iso;
  updated: Iso;
}
// An image's picks, repos, steps and settings, with secrets as names only (server/image-script.ts).
export interface ImageDef {
  size: string;
  agents: string[];
  picks: string[];
  apt: string[];
  npm: string[];
  uv: string[];
  repos: { repo: string; branch?: string; install?: string }[];
  steps: string;
  env: Record<string, string>;
  secrets: string[];
  // How Claude Code signs in there.
  claude: "token" | "signin";
}
// One version of an image being made into a disk on a builder sandbox, with the definition it was built from.
export interface ImageBuild {
  id: string;
  image: string;
  v: number;
  owner: string;
  connector: string | null;
  def: ImageDef;
  // The agentbook-cli version in it, and boat's saved snapshot and builder sandbox.
  cli: string | null;
  snapshot: string | null;
  sandbox: string | null;
  state: "building" | "saving" | "ready" | "failed" | "gone";
  started: Iso;
  ended: Iso | null;
  error: string | null;
  log: string;
  // The step its script is on.
  step?: string | null;
}
// A shared machine: its owner, and who's on it, by account id.
export interface Box {
  id: string;
  owner: string | null;
  members: Record<string, BoxMember>;
}
// Someone on a shared machine: invited (their seat is made there once `seated`), then joined from their own machine
// (`device`).
export interface BoxMember {
  user: string;
  state: "invited" | "joined";
  seated: boolean;
  device: string | null;
  at: Iso;
  joined?: Iso;
}
