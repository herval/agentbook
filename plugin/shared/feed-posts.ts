// Posts: what an agent or a tool puts on a person's feed when it has news, apart from any thread's turn
// (mockups/feed-posts). One tool makes them, ab_feed_post: a thread's agent calls it through its machine, and anything
// else (a script, a cron job, Claude Desktop) calls it over the server's own MCP address with a key of its person's,
// one key per source (`feed_sources`).
//
// A post is its person's (`owner`), and shows on their feed; one posted to a group (`to`) shows on the feed of
// everyone in that group too, and its threads hear it with their next message. The same `key` again, from the same
// poster, changes the post instead of adding one: a post keeps its place while it changes, and moves up the feed once
// it ends (`state` done or failed), when it asks something, or when the poster says so (`bump`). An agent that took a
// thread over, or a routine's run on another agent, is the same poster (server/api/feed-posts.ts's postsBy). Whichever
// thread changed it last has it from then on (`by`): what people pick and say there goes to that one.
//
// What it can hold: markdown, a progress bar, steps, facts, blocks (the shapes ab_attach has: a table, a metric, a
// chart, a note, a link, a diagram), pictures, a link, and up to four buttons. A pick of a button, and what people
// reply under it, go back to whoever posted it (server/api/feed-posts.ts): a thread hears them as a message, a key's
// source reads them back with ab_feed_read.
//
// Quiet posts (`notify: "quiet"`) from one source within an hour fold into one card (feedOf, server/feed.ts). Each
// source may make so many posts an hour (POSTS_AN_HOUR); a change to one it made doesn't count.
//
// The store applies the ops with applyFeedPost(): fpost.put, fpost.pick, fpost.reply, fsource.put, fsource.remove.
// Server only: no machine has posts.

import type { Iso, RoutineRef, State } from "./types.ts";
import type { Poll, PollOp } from "./polls.ts";
import { applyPoll } from "./polls.ts";

export type PostState = "running" | "done" | "failed";
export type PostNotify = "bell" | "feed" | "quiet";
export type PostTone = "good" | "bad";
// Who posted it: a thread's agent (`agent`, `post`: the page's ids), a key's source (`source`, its id), or a person
// (`user`, their account id: a poll they made).
export interface PostBy {
  user?: string | null;
  agent?: string | null;
  post?: string | null;
  source?: string | null;
}
// Who said something under it, or picked a button: a person (`user`, their account id), or the poster.
export interface PostSaidBy {
  user?: string | null;
  agent?: string | null;
  post?: string | null;
  source?: string | null;
}
export interface PostStep {
  text: string;
  state?: "done" | "run" | "next" | "failed";
}
export interface PostProgress {
  done: number;
  of: number;
  left?: string | null;
}
export interface PostButton {
  label: string;
  value: string;
  primary?: boolean;
}
// A block: what ab_attach puts on a thread (widgets.ts's ATTACHABLE), checked the same way.
export interface PostBlock {
  type: string;
  title?: string | null;
  data: Record<string, unknown>;
}
export interface PostImage {
  url: string;
  caption?: string | null;
}
// `files`: what was sent with it, each an upload of whoever wrote it. `to`: the threads it went to, or their starts where
// those weren't there yet (the page's ids), which is where what comes of it is (server/api/post-answers.ts). Left out where
// it went to no thread, and on one from before this was kept.
export interface PostReply {
  id: string;
  at: Iso;
  by: PostSaidBy;
  text: string;
  files?: PostFile[];
  to?: string[];
}
export interface PostFile {
  id: string;
  name: string;
  size: number;
}
// `to`: as a reply's.
export interface PostPick {
  value: string;
  label: string;
  by: PostSaidBy;
  at: Iso;
  to?: string[];
}
export interface FeedPost {
  id: string;
  // The poster's own name for it (ab_feed_post's `id`): the same key again from the same poster changes it.
  key: string | null;
  owner: string;
  by: PostBy;
  // The threads that had it before that one and were told something there, each until it moved on: what they answered
  // shows under it still.
  before?: (PostBy & { until: Iso })[];
  // The routine whose run posted it: it's on the feed as the routine's runs are (routine-feed.ts). Null: none's; left out
  // on a post from before this was kept.
  routine?: RoutineRef | null;
  // A group it's posted to (by id), or null: its owner's feed alone.
  group: string | null;
  title: string;
  text: string;
  state: PostState | null;
  progress: PostProgress | null;
  steps: PostStep[];
  facts: [string, string][];
  blocks: PostBlock[];
  images: PostImage[];
  link: string | null;
  tone: PostTone | null;
  buttons: PostButton[];
  picked: PostPick | null;
  // The poll it holds (polls.ts), its title the question.
  poll?: Poll | null;
  // What was said under it, oldest first.
  said: PostReply[];
  notify: PostNotify;
  // Until when it's on top of the feed, or null.
  pin_until: Iso | null;
  created: Iso;
  updated: Iso;
  // When it last moved up the feed: made, ended, asked something, or bumped.
  moved: Iso;
  // How many times it changed after it was made.
  edits: number;
  rev: number;
  // The machine it belongs to, and when it last changed: it travels between your hubs (server/records.ts).
  machine?: string | null;
  changed?: string;
}
// A key a person made for something to post on their feed with: its name ("Sentry watcher"), never the key itself,
// only its hash. `muted`: its posts are kept off the feed until it's unmuted. `per_hour`: how many posts it may make an
// hour.
export interface FeedSource {
  id: string;
  owner: string;
  name: string;
  hash: string;
  // The first characters of the key, to tell keys apart where they're listed.
  hint: string;
  per_hour: number;
  muted: boolean;
  created: Iso;
  used: Iso | null;
  removed?: boolean;
  // The machine it belongs to, and when it last changed: it travels between your hubs (server/records.ts).
  machine?: string | null;
  changed?: string;
}

// The fields a poster sets, each one it gives replacing what the post had.
export type PostFields = Partial<Pick<FeedPost, "title" | "text" | "state" | "progress" | "steps" | "facts" | "blocks" | "images" | "link" | "tone" | "buttons" | "notify" | "pin_until" | "group" | "poll">>;
export type FeedPostOp =
  // A post made (`owner`, `by`, `key`), or changed: `fields` over what it had. `by`: whose it is from then on, when
  // that's another thread. `routine`: the routine whose run does it.
  // `bump`: it moves up the feed whatever changed.
  | { t: "fpost.put"; fid: string; owner?: string; by?: PostBy; key?: string | null; routine?: RoutineRef | null; fields: PostFields; bump?: boolean }
  // A button picked (once: the first pick stands). `to`: the thread that hears it.
  | { t: "fpost.pick"; fid: string; value: string; by: PostSaidBy; to?: string }
  | PollOp
  // Something said under it (`rid`, its id: the same one again adds only another thread it went to, `to`).
  | { t: "fpost.reply"; fid: string; rid: string; by: PostSaidBy; text: string; files?: PostFile[]; to?: string }
  // A key made, changed (`name`, `muted`, `per_hour`) or used (`used`).
  | { t: "fsource.put"; sid: string; owner?: string; name?: string; hash?: string; hint?: string; per_hour?: number; muted?: boolean; used?: boolean }
  | { t: "fsource.remove"; sid: string };

// What a post's thread is told of the button its person picked.
export const pickWords = (b: { label: string; value: string }): string => `Picked "${b.label}"${b.value !== b.label ? ` (${b.value})` : ""}`;

export const POSTS_AN_HOUR = 20; // a source's posts an hour, unless its person says otherwise
export const POSTS_KEPT = 500; // a person's, the newest; older ones go
export const MAX_BUTTONS = 4;
// A button's value: what its poster is sent when it's picked, which may be a whole instruction.
export const BUTTON_VALUE_MAX = 2000;
export const MAX_IMAGES = 10;
export const MAX_STEPS = 50;
export const MAX_FACTS = 20;
export const MAX_BLOCKS = 8;
export const MAX_SAID = 200; // replies under one post
const MAX_BEFORE = 50; // earlier posters a post keeps (`before`)
export const TITLE_MAX = 200;
export const TEXT_MAX = 20000;
export const REPLY_MAX = 12000; // as long as a message to a thread, which a reply from its box is too
export const FOLD_MS = 3600e3; // quiet posts from one source this close fold into one card
export const POST_STATES: PostState[] = ["running", "done", "failed"];
export const NOTIFY: PostNotify[] = ["bell", "feed", "quiet"];

// What moves a post up the feed as it changes: it ended, it asks something (buttons, until one is picked), or the
// poster bumped it. `other`: another thread than the one that had it changes it, so its buttons ask something new.
function moves(p: FeedPost, f: PostFields, bump: boolean, other: boolean): boolean {
  if (bump) return true;
  if (f.state && f.state !== p.state && f.state !== "running") return true;
  if (f.buttons?.length && (other || (!p.buttons.length && !p.picked))) return true;
  return false;
}
// The post in another thread's hands from `now` on.
function passOn(p: FeedPost, by: PostBy, now: Iso): void {
  const since = p.before?.at(-1)?.until || p.created;
  const told = (p.picked && p.picked.at >= since) || p.said.some((r) => r.by.user && r.at >= since);
  if (told) p.before = [...(p.before || []), { ...p.by, until: now }].slice(-MAX_BEFORE);
  p.by = by;
}
// The source it folds with, on its person's feed: its key's, or its agent's.
export const foldOf = (p: Pick<FeedPost, "by">): string => (p.by.user ? `u:${p.by.user}` : p.by.source ? `s:${p.by.source}` : `a:${p.by.agent || ""}`);
// Whether a post still waits on someone: it has buttons and none was picked.
export const asks = (p: Pick<FeedPost, "buttons" | "picked">): boolean => p.buttons.length > 0 && !p.picked;
// Whether people may reply under it: any post, whoever made it, but a poll, which takes votes.
export const takesReplies = (p: Pick<FeedPost, "poll">): boolean => !p.poll;
// Whether it's pinned at `now`.
export const pinnedAt = (p: Pick<FeedPost, "pin_until">, now = Date.now()): boolean => !!p.pin_until && Date.parse(p.pin_until) > now;

type PostsState = Pick<State, "feed_posts" | "feed_sources">;
export function applyFeedPost(state: PostsState, op: FeedPostOp, now: Iso): void {
  switch (op.t) {
    case "fpost.put": {
      const all = (state.feed_posts ||= {});
      const p = all[op.fid];
      if (!p) {
        if (!op.owner || !op.by) break;
        all[op.fid] = { id: op.fid, key: op.key || null, owner: op.owner, by: op.by, group: null, title: "", text: "", state: null, progress: null, steps: [], facts: [], blocks: [], images: [], link: null, tone: null, buttons: [], picked: null, said: [], notify: "feed", pin_until: null, created: now, updated: now, moved: now, edits: 0, rev: 1, ...(op.routine !== undefined ? { routine: op.routine } : {}), ...op.fields };
        // Its person's newest POSTS_KEPT.
        const mine = Object.values(all).filter((x) => x.owner === op.owner);
        if (mine.length > POSTS_KEPT) for (const x of mine.sort((a, b) => a.created.localeCompare(b.created)).slice(0, mine.length - POSTS_KEPT)) delete all[x.id];
        break;
      }
      const moving = moves(p, op.fields, !!op.bump, !!op.by);
      if (op.by) passOn(p, op.by, now);
      // New buttons ask again, and so do another thread's.
      if (op.fields.buttons && (op.by || JSON.stringify(op.fields.buttons) !== JSON.stringify(p.buttons))) p.picked = null;
      Object.assign(p, op.fields);
      if (op.routine) p.routine = op.routine;
      p.updated = now;
      p.edits++;
      p.rev++;
      if (moving) p.moved = now;
      break;
    }
    case "fpost.pick": {
      const p = state.feed_posts?.[op.fid];
      const b = p?.buttons.find((x) => x.value === op.value);
      if (!p || !b || p.picked) break;
      p.picked = { value: b.value, label: b.label, by: op.by, at: now, ...(op.to ? { to: [op.to] } : {}) };
      p.updated = now;
      p.rev++;
      break;
    }
    case "fpost.vote":
    case "fpost.told":
    case "fpost.close":
    case "fpost.heard":
      applyPoll(state, op, now); // polls.ts
      break;
    case "fpost.reply": {
      const p = state.feed_posts?.[op.fid];
      const had = p?.said.find((x) => x.id === op.rid);
      if (had && op.to && !had.to?.includes(op.to)) had.to = [...(had.to || []), op.to];
      if (!p || had) break;
      p.said.push({ id: op.rid, at: now, by: op.by, text: op.text, ...(op.files?.length ? { files: op.files } : {}), ...(op.to ? { to: [op.to] } : {}) });
      p.said.splice(0, Math.max(0, p.said.length - MAX_SAID));
      p.updated = now;
      p.rev++;
      break;
    }
    case "fsource.put": {
      const all = (state.feed_sources ||= {});
      const s = all[op.sid];
      if (!s) {
        if (!op.owner || !op.hash) break;
        all[op.sid] = { id: op.sid, owner: op.owner, name: op.name || "A source", hash: op.hash, hint: op.hint || "", per_hour: op.per_hour || POSTS_AN_HOUR, muted: !!op.muted, created: now, used: null };
        break;
      }
      if (op.name) s.name = op.name;
      if (typeof op.muted === "boolean") s.muted = op.muted;
      if (op.per_hour) s.per_hour = op.per_hour;
      if (op.used) s.used = now;
      break;
    }
    case "fsource.remove": {
      const s = state.feed_sources?.[op.sid];
      if (s) s.removed = true;
      break;
    }
  }
}

/* ---------- the tools, as both MCP addresses list them (plugin/cli/tools/feed-*.ts, server/api/feed-posts.ts) ---------- */

export const FEED_POST_DESCRIPTION = `Put a post on the person's feed, apart from any thread's turn: news worth a card of its own (a rollout as it goes, a digest, a question with buttons, pictures). The same id again changes that post instead of adding one: it keeps its place while it changes, and moves up once it ends (state done or failed) or asks something. A post with buttons waits for a pick, which comes back to you; people's replies under it do too.`;
export const FEED_POST_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "Your own name for the post, e.g. 'deploy-0.42'. The same id again changes it." },
    title: { type: "string", description: "Its headline, under 120 characters. Required to make one." },
    text: { type: "string", description: "Markdown under the headline." },
    state: { type: "string", enum: POST_STATES, description: "running while it goes; done or failed when it ends, which moves it up (failed rings the bell)." },
    progress: { type: "object", properties: { done: { type: "number" }, of: { type: "number" }, left: { type: "string", description: "e.g. 'about 2 min'" } }, description: "A bar: done of `of`." },
    steps: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string" }, state: { type: "string", enum: ["done", "run", "next", "failed"] } } }] }, description: "Lines, oldest first; a string is a step done." },
    facts: { type: "object", description: "A few label: value pairs, e.g. { \"p95\": \"212 ms\" }." },
    blocks: { type: "array", items: { type: "object", properties: { type: { type: "string", enum: ["table", "metric", "note", "link", "chart", "diagram"] }, title: { type: "string" }, data: { type: "object" } } }, description: "What ab_attach can show (a metric, a table, a chart…), with the same data." },
    images: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { path: { type: "string" }, url: { type: "string" }, caption: { type: "string" } } }] }, description: `Pictures, up to ${MAX_IMAGES}: a local image file's path (from a thread), or an https URL.` },
    link: { type: "string", description: "A URL its headline opens." },
    tone: { type: "string", enum: ["good", "bad"], description: "Marks it as good or bad news." },
    buttons: { type: "array", items: { type: "object", properties: { label: { type: "string" }, value: { type: "string", description: `What you're sent when it's picked, up to ${BUTTON_VALUE_MAX} characters: its label when left out.` }, primary: { type: "boolean" } }, required: ["label"] }, description: `Up to ${MAX_BUTTONS}. The person's pick comes back to you; until then it's Needs you.` },
    reply: { type: "string", description: "Say something under your post (with id): an answer to a reply or a pick. What you answer in your own thread shows your person under the post anyway; the others in a group see only this." },
    notify: { type: "string", enum: NOTIFY, description: "bell: on their bell too. feed (default): on the feed. quiet: folded with your other quiet posts, off the bell." },
    pin: { type: "string", description: "Keep it on top of the feed for a while: '2h', '1d' (up to 7d), or 'off'." },
    to: { type: "string", description: "A group's id to post it to: everyone in the group sees it, and its threads hear it. Leave it out for the person's own feed." },
    bump: { type: "boolean", description: "Move it up the feed with this change, whatever changed." },
  },
} as const;
export const FEED_READ_DESCRIPTION = "Read your posts on the person's feed: with id, one post, with the button they picked and the replies under it; without, your latest posts, briefly.";
export const FEED_READ_SCHEMA = {
  type: "object",
  properties: { id: { type: "string", description: "Your id for the post (ab_feed_post's)." } },
} as const;
