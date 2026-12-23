// What you set on a thread or an agent on a page, kept so it travels to your other machines' pages (server/records.ts,
// server/api/marks.ts): a thread archived, hidden or dismissed from Needs you; an agent hidden or renamed, its picture and its
// bio, and which of its scheduler's jobs post to the feed. Each page keeps these on its own copy of the machine's store (session.flag, agent.hidden, agent.rename,
// agent.avatar, agent.profile, agent.job_feed), which nothing sends anywhere; this record of them, one per thread or agent, goes page
// to page as the other records do. A picture goes as its hash and type: a page without its bytes asks another page of yours for them.
//
// By the thread's or agent's machine and its id there (`local`), which is the same on every page, each mark with when
// it was set: two pages that set different marks keep both, and the later wins for the same one.
//
// A thread's pull requests travel the same way, two marks each, by its link lowercased: `pr:` the link (how it came
// to be linked, and whether you unlinked it), when a page found it on a branch or you linked or unlinked it there;
// `gh:` where it stands on GitHub, when a page read it, as you, with your GitHub connector there. Both are kept on
// each page's own copy of the machine's store, and connectors never leave the page they're set up on: without these,
// a page with no GitHub connector showed no pull request's state, and a link made on one page stayed there. Two apart,
// so a page reading where one stands never undoes an unlink made on another meanwhile.
//
// The store applies the op with applyMark():
//   mark.set { id, machine, of, local, set }: these marks (`set`: each with its value and when), merged with the ones
//   it has by when each was set.

import { BIO_MAX } from "./agent-profile.ts";
import { isAvatarBird } from "./avatar-birds.ts";
import { emojiOf } from "./pictures.ts";
import { prOfUrl } from "./prs.ts";
import type { Avatar, Iso, PostPr, PrCard, PrHow, State, ThreadMark } from "./types.ts";

export type MarkOp = { t: "mark.set"; id: string; machine: string; of: ThreadMark["of"]; local: string; set: ThreadMark["set"] };

// The marks a thread or an agent travels with, by what the page sets: a thread's on session.flag, an agent's on
// agent.hidden, agent.rename, and agent.avatar or agent.profile (the picture you or it set, not the one its runtime
// gives it; a machine never sends either).
export const MARKS = { post: ["archived", "hidden", "dismissed"], agent: ["hidden", "name", "avatar", "bio"] } as const;
type Value = boolean | string | Avatar | PrLink | PrCard | null;
// A thread's pull request as its link mark has it.
export type PrLink = Omit<PostPr, "gh" | "read">;
// A thread's pull request's marks, by its link: its link, and where it stands.
export const prMark = (url: string) => `pr:${String(url).toLowerCase()}` as const;
export const ghMark = (url: string) => `gh:${String(url).toLowerCase()}` as const;
// An agent's job's mark: whether its runs post to the feed (routine-feed.ts), by the job's id.
export const feedMark = (job: string) => `feed:${job}` as const;
const isFeedMark = (f: string) => f.startsWith("feed:") && f.length > 5 && f.length <= 505;
const isPrMark = (f: string) => (f.startsWith("pr:") || f.startsWith("gh:")) && !!prOfUrl(f.slice(3));
const HOWS: PrHow[] = ["opened", "worked", "you", "agent", "branch"];
// A card as GitHub said a pull request stood goes whole, but not a big one (as a machine's post.pr, protocol.ts).
const CARD_MAX = 32 * 1024;
// A pull request's link as it's kept: its link and number, how it came to be linked, and whether it was unlinked.
export function linkOf(x: Partial<PostPr> | null | undefined): PrLink | undefined {
  const pr = x && typeof x === "object" && typeof x.url === "string" ? prOfUrl(x.url) : null;
  if (!pr || !HOWS.includes(x.how)) return undefined;
  return { url: x.url, number: pr.number, repo: pr.repo, at: typeof x.at === "string" && x.at.length <= 40 ? x.at : null, how: x.how, ...(x.off !== undefined ? { off: !!x.off } : {}) };
}
// A pull request's mark's value as it's kept, for its link. Undefined when it isn't one for that mark.
function prOf(f: string, v: unknown): PrLink | PrCard | undefined {
  const url = f.slice(3);
  if (f.startsWith("gh:")) {
    const c = v as PrCard;
    return c && typeof c === "object" && !Array.isArray(c) && Number(c.number) === prOfUrl(url)?.number && JSON.stringify(c).length <= CARD_MAX ? c : undefined;
  }
  const x = linkOf(v as PostPr);
  return x && prMark(x.url) === f ? x : undefined;
}
// When a mark was set, for one set before marks traveled whose time nobody kept (an agent's): older than any
// that's known, so a known one wins.
export const LONG_AGO = "2000-01-01T00:00:00.000Z";

export const markId = (of: ThreadMark["of"], machine: string, local: string) => `${of}:${machine}:${local}`;

const fieldsOf = (of: unknown): readonly string[] => (of === "post" || of === "agent" ? MARKS[of] : []);
const isField = (of: unknown, f: string) => fieldsOf(of).includes(f) || (of === "post" ? isPrMark(f) : of === "agent" && isFeedMark(f));
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// An avatar as it travels: a picture by its hash and type, an emoji, a bird, or none (null).
export function avatarOf(v: unknown): Avatar | null | undefined {
  if (v === null) return null;
  const a = v as Avatar;
  if (!a || typeof a !== "object") return undefined;
  if (a.bird !== undefined) return isAvatarBird(a.bird) ? { bird: a.bird } : undefined;
  if (typeof a.emoji === "string") return emojiOf(a.emoji) === a.emoji ? { emoji: a.emoji } : undefined;
  return typeof a.image === "string" && /^[0-9a-f]{20}$/.test(a.image) && TYPES.includes(String(a.type)) ? { image: a.image, type: a.type } : undefined;
}
// A mark's value as it's kept, or undefined when it isn't one for that field.
function valueOf(f: string, v: unknown): Value | undefined {
  if (isPrMark(f)) return prOf(f, v);
  if (f === "name") return typeof v === "string" && v.trim() ? v : undefined;
  if (f === "bio") return typeof v === "string" && v.length <= BIO_MAX ? v : undefined;
  if (f === "avatar") return avatarOf(v);
  // When what you dismissed happened, or "" once it's back on Needs you.
  if (f === "dismissed") return typeof v === "string" && v.length <= 40 ? v : undefined;
  return typeof v === "boolean" ? v : undefined;
}
const valid = (of: unknown, f: string, x: unknown): x is { v: Value; at: Iso } => {
  if (!isField(of, f) || !x || typeof x !== "object") return false;
  const { v, at } = x as { v?: unknown; at?: unknown };
  return typeof at === "string" && !!at && valueOf(f, v) !== undefined;
};
// Which of two values of one mark set at the same time stays: either, but the same on every page.
const tie = (a: unknown, b: unknown) => (JSON.stringify(a) >= JSON.stringify(b) ? a : b);
// Whether a mark (`x`) replaces the one kept (`was`): there's none, or it was set later, or at the same time with the
// value that stays.
export const replaces = (was: { v: unknown; at: Iso } | null | undefined, x: { v: unknown; at: Iso }): boolean => !was || x.at > was.at || (x.at === was.at && tie(was.v, x.v) !== was.v);

// Two copies of one record merged, each mark from the copy that set it later; `changed`, the latest of them.
// -> the merged record, and the marks `got` changed here (what to apply to the store of its machine).
export function mergeMarks(here: ThreadMark | null | undefined, got: ThreadMark): { mark: ThreadMark; changed: string[] } {
  const set: ThreadMark["set"] = { ...(here?.set || {}) };
  const changed: string[] = [];
  for (const [f, x] of Object.entries(got.set || {})) {
    if (!valid(got.of, f, x)) continue;
    const v = valueOf(f, x.v);
    if (!replaces(set[f], { v, at: x.at })) continue;
    set[f] = { v, at: x.at };
    changed.push(f);
  }
  const changedAt = Object.values(set).reduce((at, x) => (x.at > at ? x.at : at), "");
  const base: Omit<ThreadMark, "set" | "changed"> = here ? { id: here.id, machine: here.machine, of: here.of, local: here.local } : { id: got.id, machine: got.machine, of: got.of, local: got.local };
  return { mark: { ...base, set, changed: changedAt || here?.changed || got.changed || "" }, changed };
}

export function applyMark(state: State, op: MarkOp, now: Iso): void {
  if (!op.id || !op.machine || !op.local || !fieldsOf(op.of).length) return;
  const here = state.thread_marks[op.id];
  const { mark } = mergeMarks(here, { id: op.id, machine: op.machine, of: op.of, local: op.local, set: op.set || {}, changed: now });
  state.thread_marks[op.id] = mark;
}
