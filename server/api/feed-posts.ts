// Posts on people's feeds (plugin/shared/feed-posts.ts): what ab_feed_post makes, from a thread's agent through its
// machine (askFor's "fposts/put" and "fposts/read", ./cli.ts) or from anything with a key of its person's, over this
// server's own MCP address (/api/source/mcp) or plain JSON (/api/source/posts). The page shows them on the feed (feedOf,
// ../feed.ts), where people pick a button or reply; both go back to whoever posted it.

import crypto from "node:crypto";
import { ATTACHABLE, cleanData } from "../../plugin/shared/widgets.ts";
import { goingOn, wroteIn } from "../../plugin/shared/routine-feed.ts";
import { asks, BUTTON_VALUE_MAX, pinnedAt, FEED_POST_DESCRIPTION, FEED_POST_SCHEMA, FEED_READ_DESCRIPTION, FEED_READ_SCHEMA, foldOf, MAX_BLOCKS, MAX_BUTTONS, MAX_FACTS, MAX_IMAGES, MAX_STEPS, NOTIFY, pickWords, POST_STATES, POSTS_AN_HOUR, REPLY_MAX, takesReplies, TEXT_MAX, TITLE_MAX } from "../../plugin/shared/feed-posts.ts";
import type { FeedPost, FeedSource, PostBy, PostFields, PostSaidBy, PostStep } from "../../plugin/shared/feed-posts.ts";
import type { Iso, RoutineRef } from "../../plugin/shared/types.ts";
import type { PostRef } from "../core/types.ts";
import type { User } from "../accounts.ts";
import type { FileRef } from "../blobs.ts";
import { linkTo } from "../core/links.ts";
import type { Res, Viewer } from "../core/http.ts";
import { accounts, blobs, commit, relay, state, store } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { live, pushLive } from "../core/services.ts";
import { bellSources } from "../core/bell.ts";
import { agentRef, isOwner, postRef, postsToFeed, runNow, tookOver } from "../core/refs.ts";
import { steer } from "../core/commands.ts";
import { PUBLIC_URL } from "../config.ts";
import { seesGroup, uidInGroup } from "./groups.ts";
import { groupList } from "./agent-threads.ts";
import { bringIn, guestPost, guestRecord, standsIn } from "./guests.ts";
import { pollRow } from "./polls.ts";
import { withAnswers } from "./post-answers.ts";
import { threadBehind } from "./views.ts";
import type { PushMemo } from "./views.ts";
import { outcome, owes } from "../../plugin/shared/polls.ts";
import { BOT_PICTURES_MOST, sendWebPicture } from "./queries.ts";
import { isUuid, labelMax, uuidv7 } from "../../plugin/shared/ids.ts";

/* ---------- who sees one, and who posted it ---------- */

// A post this person sees: theirs, or one posted to a group they're in. Not a muted source's.
export function postSeen(uid: string | null | undefined, p: FeedPost | null | undefined): boolean {
  if (!uid || !p) return false;
  if (p.by.source && state.feed_sources?.[p.by.source]?.muted) return false;
  return p.owner === uid || (!!p.group && !!state.groups?.[p.group] && uidInGroup(state.groups[p.group], uid));
}
// Who posted it, as its card says: a key's name, an agent's (with its thread's name), or a person's (`user`, their
// username).
export function posterOf(p: Pick<FeedPost, "by">): { name: string; agent: string | null; thread: string | null; label: string | null; source: string | null; user?: string | null } {
  if (p.by.user) {
    const u = accounts.byId(p.by.user);
    return { name: u?.display_name || u?.username || "Someone", agent: null, thread: null, label: null, source: null, user: u?.username || null };
  }
  if (p.by.source) return { name: state.feed_sources?.[p.by.source]?.name || "A source", agent: null, thread: null, label: null, source: p.by.source };
  const a = p.by.agent ? agentRef(p.by.agent) : null;
  const t = p.by.post ? postRef(p.by.post) : null;
  return { name: a?.a.name || "An agent", agent: p.by.agent || null, thread: t?.id || p.by.post || null, label: t?.s.label || null, source: null };
}
// Who said something under it, or picked: "you" for the poster, a person's name, or another poster's.
function saidName(by: PostSaidBy, me: PostBy): string {
  if (by.user) {
    const u = accounts.byId(by.user);
    return u?.display_name || u?.username || "someone";
  }
  if ((me.source && by.source === me.source) || (me.post && by.post === me.post)) return "you";
  return by.source ? state.feed_sources?.[by.source]?.name || "a source" : agentRef(by.agent || "")?.a.name || "an agent";
}
// Thread `post`, then each one it's under: the one it took over, the one that started it, or the one it's a guest in.
function lineOf(post: string | null | undefined, over = tookOver()): PostRef[] {
  const line: PostRef[] = [];
  for (let p = post ? postRef(post) : null; p && !line.some((x) => x.id === p!.id); ) {
    line.push(p);
    p = postRef(over.get(p.id) || (p.s.started_from ? relay.idOf(p.D, p.s.started_from) : guestRecord(p.id)?.host || ""));
  }
  return line;
}
// The routine whose run `by`'s thread is on, or a thread it's under is (runNow): what it posts then is the run's. Not once
// its person wrote there since. One that took another over does that one's work, so the run is that one's to say.
function runBehind(by: PostBy): RoutineRef | null {
  const over = tookOver();
  let wrote: Iso | undefined;
  for (const p of lineOf(by.post, over)) {
    if ((p.s.wrote || "") > (wrote || "")) wrote = p.s.wrote;
    const run = over.has(p.id) ? null : runNow(p, wrote);
    // (A job of an agent's own scheduler is that agent's, and so is whether its runs post.)
    if (run) return run.why === "cron" && relay.idOf(p.D, p.s.agent) !== by.agent ? null : run;
  }
  return null;
}
// The posts of `o`'s that `by` made, or that are as good as its own: the same key's or agent's; and, whichever agent does
// it, the same thread's work, or the same routine's (`run`). So a run two agents had a hand in has one post, not one each.
// The nearest first: from the same thread, then the same agent, then the newest.
function postsBy(o: User, by: PostBy, run = runBehind(by)): FeedPost[] {
  const over = tookOver();
  const work = (post: string | null | undefined) => (post ? over.get(post) || post : null);
  const same = (p: FeedPost) => !p.poll && (by.source ? p.by.source === by.source : !!by.agent && !!p.by.agent && (p.by.agent === by.agent || (!!run && p.routine?.id === run.id) || (!!by.post && work(p.by.post) === work(by.post))));
  const near = (p: FeedPost) => (by.post && p.by.post === by.post ? 0 : p.by.agent === by.agent ? 1 : 2);
  return Object.values(state.feed_posts || {})
    .filter((p) => p.owner === o.id && same(p))
    .sort((a, b) => near(a) - near(b) || b.updated.localeCompare(a.updated));
}

/* ---------- what a poster sends, checked ---------- */

const PIN_MAX = 7 * 864e5;
// '30m', '2h', '1d', or an ISO time, up to a week from now; 'off' or '' takes it off. Undefined: not said.
function pinUntil(v: unknown, now = Date.now()): string | null | undefined | Error {
  if (v === undefined) return undefined;
  if (v === null || v === false || v === "" || v === "off") return null;
  const s = String(v).trim();
  const m = /^(\d{1,4})\s*([mhd])$/i.exec(s);
  const until = m ? now + Number(m[1]) * { m: 60e3, h: 3600e3, d: 864e5 }[m[2].toLowerCase()] : Date.parse(s);
  if (!Number.isFinite(until) || until <= now) return new Error("pin is a while ('2h', '1d') or a time to come, or 'off'.");
  return new Date(Math.min(until, now + PIN_MAX)).toISOString();
}
const isUrl = (u: string) => /^https?:\/\/\S+$/i.test(u);
// What a poster sends, as a post's fields, and what's wrong with it. `create`: it makes one (a title is needed).
export function postFields(b: Record<string, unknown>, { create = false } = {}): { fields: PostFields; errors: string[]; notes: string[] } {
  const errors: string[] = [];
  const notes: string[] = [];
  const f: PostFields = {};
  if (b.title !== undefined) f.title = str(b.title, TITLE_MAX).trim();
  if (create && !f.title) errors.push("A new post needs a title.");
  if (b.text !== undefined) f.text = str(b.text, TEXT_MAX);
  if (b.state !== undefined) {
    if (b.state === null || b.state === "") f.state = null;
    else if ((POST_STATES as unknown[]).includes(b.state)) f.state = b.state as PostFields["state"];
    else errors.push(`state is one of ${POST_STATES.join(", ")}.`);
  }
  if (b.progress !== undefined) {
    const g = b.progress as { done?: unknown; of?: unknown; left?: unknown } | null;
    if (!g) f.progress = null;
    else {
      const done = Number(g.done);
      const of = Number(g.of);
      if (!(of >= 1) || !(done >= 0)) errors.push("progress is { done, of }: of at least 1, done 0 or more.");
      else f.progress = { done: Math.min(done, of), of, left: g.left ? str(g.left, 60) : null };
    }
  }
  if (b.steps !== undefined) {
    const list = Array.isArray(b.steps) ? b.steps : [];
    f.steps = list.slice(-MAX_STEPS).map((x): PostStep => (typeof x === "string" ? { text: str(x, 300), state: "done" } : { text: str((x as PostStep)?.text, 300), state: ["done", "run", "next", "failed"].includes((x as PostStep)?.state) ? (x as PostStep).state : "done" })).filter((x) => x.text);
    if (list.length > MAX_STEPS) notes.push(`Kept its last ${MAX_STEPS} steps.`);
  }
  if (b.facts !== undefined) {
    const pairs: [unknown, unknown][] = Array.isArray(b.facts) ? (b.facts as [unknown, unknown][]) : b.facts && typeof b.facts === "object" ? Object.entries(b.facts) : [];
    f.facts = pairs.slice(0, MAX_FACTS).map(([k, v]): [string, string] => [str(k, 60), str(v, 200)]).filter(([k]) => k);
  }
  if (b.blocks !== undefined) {
    const list = Array.isArray(b.blocks) ? b.blocks.slice(0, MAX_BLOCKS) : [];
    f.blocks = [];
    list.forEach((x, i) => {
      const blk = (x || {}) as { type?: string; title?: unknown; data?: unknown };
      if (!ATTACHABLE.includes(blk.type as never)) return void errors.push(`blocks[${i}]: type is one of ${ATTACHABLE.join(", ")}.`);
      const out = { errors: [] as string[], notes: [] as string[] };
      const data = cleanData(blk.type, blk.data || {}, out, { at: `blocks[${i}].data` });
      errors.push(...out.errors);
      notes.push(...out.notes);
      f.blocks.push({ type: blk.type, title: blk.title ? str(blk.title, 120) : null, data: data as Record<string, unknown> });
    });
  }
  if (b.images !== undefined) {
    const list = Array.isArray(b.images) ? b.images.slice(0, MAX_IMAGES) : [];
    f.images = [];
    for (const x of list) {
      const url = typeof x === "string" ? x : str((x as { url?: unknown })?.url, 2000);
      if (!isUrl(url) && !/^\/api\/files\/[^/\s]+$/.test(url)) {
        errors.push(`An image is a web address (https://…)${typeof x === "string" || (x as { path?: unknown })?.path ? ", or a picture of a thread's machine" : ""}: ${String(url || (x as { path?: unknown })?.path || "").slice(0, 80)}`);
        continue;
      }
      f.images.push({ url, caption: typeof x === "object" && (x as { caption?: unknown })?.caption ? str((x as { caption?: unknown }).caption, 120) : null });
    }
  }
  if (b.link !== undefined) {
    const l = str(b.link, 2000).trim();
    if (l && !isUrl(l)) errors.push("link is a web address (https://…).");
    else f.link = l || null;
  }
  if (b.tone !== undefined) f.tone = b.tone === "good" || b.tone === "bad" ? b.tone : null;
  if (b.buttons !== undefined) {
    const list = Array.isArray(b.buttons) ? b.buttons : [];
    if (list.length > MAX_BUTTONS) errors.push(`Up to ${MAX_BUTTONS} buttons.`);
    const seen = new Set<string>();
    f.buttons = [];
    for (const x of list.slice(0, MAX_BUTTONS)) {
      const said = (x as { label?: unknown })?.label;
      const label = str(said, labelMax(said, 40)).trim();
      const value = String((x as { value?: unknown })?.value ?? label).trim() || label;
      if (!label) continue;
      // Its value is what the poster hears when it's picked, often a whole instruction: kept whole, or refused.
      if (value.length > BUTTON_VALUE_MAX) {
        errors.push(`The value of "${label}" is ${value.length} characters: up to ${BUTTON_VALUE_MAX}.`);
        continue;
      }
      if (seen.has(value)) {
        errors.push(`Two buttons say "${value}": each needs a value of its own.`);
        continue;
      }
      seen.add(value);
      f.buttons.push({ label, value, ...((x as { primary?: unknown })?.primary ? { primary: true } : {}) });
    }
  }
  if (b.notify !== undefined) {
    if ((NOTIFY as unknown[]).includes(b.notify)) f.notify = b.notify as PostFields["notify"];
    else errors.push(`notify is one of ${NOTIFY.join(", ")}.`);
  }
  const pin = pinUntil(b.pin);
  if (pin instanceof Error) errors.push(pin.message);
  else if (pin !== undefined) f.pin_until = pin;
  return { fields: f, errors, notes };
}

/* ---------- making and changing one ---------- */

const POST_ID = () => `fp${Date.now().toString(36)}${crypto.randomBytes(4).toString("hex")}`;
export const postLink = (id: string) => linkTo("post", id);
type Answer = { error: string; status: number } | Record<string, unknown>;
// ab_feed_post, from a poster (`by`) of `o`'s: its post made, or changed, or a reply of its own said under it.
export function postPut(o: User, by: PostBy, b: Record<string, unknown>, now = Date.now()): Answer {
  const key = b.id != null && b.id !== "" ? str(b.id, 120).trim() : null;
  const run = by.source ? null : runBehind(by);
  const p = key ? postsBy(o, by, run).find((x) => x.key === key) : null;
  const given = Object.keys(b).some((k) => !["id", "reply", "to", "bump"].includes(k) && b[k] !== undefined);
  const replying = b.reply !== undefined;
  if (replying) {
    if (!p) return { error: key ? `You have no post "${key}". ab_feed_read lists yours.` : "reply goes under a post of yours: give its id.", status: 404 };
    if (!str(b.reply, REPLY_MAX).trim()) return { error: "reply is what you say.", status: 400 };
  }
  const { fields, errors, notes } = postFields(b, { create: !p });
  if (errors.length) return { error: `Nothing was posted:\n${errors.join("\n")}`, status: 400 };
  const say = () => replying && commit({ t: "fpost.reply", fid: p.id, rid: `r${crypto.randomBytes(5).toString("hex")}`, by, text: str(b.reply, REPLY_MAX).trim() });
  if (p && replying && !given && b.to === undefined && !b.bump) {
    say();
    pushLive();
    return { id: p.key || p.id, post: p.id, replied: true };
  }
  // To a group of its person's, or back to their feed alone.
  if (b.to !== undefined) {
    const gid = b.to === null || b.to === "" || b.to === "me" ? null : str(b.to, 120);
    const g = gid ? state.groups?.[gid] : null;
    if (gid && (!g || g.archived || !seesGroup(o, g))) return { error: `You can't post to a group "${gid}".${groupList(o)}`, status: 404 };
    fields.group = gid;
  }
  if (!p) {
    // So many an hour from each source: its key's own number, or POSTS_AN_HOUR for an agent.
    const fold = foldOf({ by });
    const perHour = by.source ? state.feed_sources?.[by.source]?.per_hour || POSTS_AN_HOUR : POSTS_AN_HOUR;
    const lastHour = Object.values(state.feed_posts || {}).filter((x) => x.owner === o.id && foldOf(x) === fold && now - Date.parse(x.created) < 3600e3);
    if (lastHour.length >= perHour) {
      const next = Math.min(...lastHour.map((x) => Date.parse(x.created))) + 3600e3;
      return { error: `That's ${perHour} posts in the last hour, as many as it may make. Change one you made (the same id) instead, or post again after ${new Date(next).toISOString().slice(11, 16)} UTC.`, status: 429 };
    }
  }
  const fid = p?.id || POST_ID();
  // Whose it is from now on, and so who hears what's picked and said there: the thread that changed it last. Not one
  // under the thread whose it is (one that has its work, or that it started): what's written to that one gets there.
  const moves = !!p && !!by.post && !lineOf(by.post).some((x) => x.id === p.by.post);
  commit({ t: "fpost.put", fid, ...(p ? (moves ? { by } : {}) : { owner: o.id, by, key }), ...(run || (!p && by.post) ? { routine: run } : {}), fields, ...(b.bump ? { bump: true } : {}) });
  say();
  const after = state.feed_posts[fid];
  // A group hears it as one of its lines, as it's posted there; its threads hear that with their next message.
  if (after.group && (!p || p.group !== after.group)) commit({ t: "group.news", gid: after.group, kind: "post", text: `${posterOf(after).name} posted "${after.title}" to the group's feeds${after.text ? `: ${after.text.split("\n")[0].slice(0, 200)}` : ""}`, post: by.post || null });
  pushLive();
  return { id: after.key || after.id, post: fid, created: !p, url: postLink(fid), ...(notes.length ? { notes } : {}) };
}
// ab_feed_read: one of the poster's posts, with its pick and replies, or its latest, briefly.
export function postRead(o: User, by: PostBy, b: Record<string, unknown>): Answer {
  const mine = postsBy(o, by);
  const brief = (p: FeedPost) => ({ id: p.key || p.id, title: p.title, state: p.state, updated: p.updated, ...(p.buttons.length ? { picked: p.picked ? p.picked.label : null } : {}), replies: p.said.filter((r) => saidName(r.by, by) !== "you").length, url: postLink(p.id) });
  if (b.id == null || b.id === "") return { posts: mine.sort((x, y) => y.updated.localeCompare(x.updated)).slice(0, 20).map(brief) };
  const key = str(b.id, 120);
  const p = mine.find((x) => x.key === key || x.id === key);
  if (!p) return { error: `You have no post "${key}". Without an id, ab_feed_read lists yours.`, status: 404 };
  return {
    ...brief(p),
    text: p.text,
    ...(p.group ? { group: p.group } : {}),
    ...(p.buttons.length ? { buttons: p.buttons.map((x) => x.label), picked: p.picked ? { label: p.picked.label, value: p.picked.value, by: saidName(p.picked.by, by), at: p.picked.at } : null } : {}),
    said: p.said.map((r) => ({ who: saidName(r.by, by), text: r.text, ...(r.files ? { files: r.files.map((f) => f.name) } : {}), at: r.at })),
  };
}

/* ---------- what people do with one: pick, reply, and it goes back to its poster ---------- */

// A post in a group: its threads hear who picked or replied, as a line, as they hear the post.
const groupHears = (u: User, p: FeedPost, what: string, text: string) => p.group && commit({ t: "group.news", gid: p.group, kind: "post", text: `${u.display_name || u.username} ${what} on "${p.title}": ${text.slice(0, 300)}`, post: p.by.post || null });
// What a person said under a post, kept there once by its id (`rid`), with each thread it went to (`to`: the thread, or its
// start).
function sayUnder(u: User, p: FeedPost, rid: string, text: string, files: FileRef[] = [], to?: string | null) {
  const had = state.feed_posts?.[p.id]?.said.find((r) => r.id === rid);
  if (had && (!to || had.by.user !== u.id || had.to?.includes(to))) return;
  commit({ t: "fpost.reply", fid: p.id, rid, by: { user: u.id }, text, ...(files.length ? { files: files.map(({ id, name, size }) => ({ id, name, size })) } : {}), ...(to ? { to } : {}) });
  if (!had) groupHears(u, p, "replied", text || files.map((f) => f.name).join(", "));
  pushLive();
}
// The note a message about a post comes with, for whoever posted it. What its thread answers shows under it to its
// person alone (post-answers.ts), so in a group the others hear only what's said there with `reply`.
const posterNote = (p: FeedPost, what: "A reply" | "Their pick") => {
  const id = p.key || p.id;
  const others = p.group ? " (the others in its group see only what you say there with ab_feed_post's reply)" : "";
  return `[${what} on your post "${p.title}" on their agentbook feed (post "${id}"). What you answer here shows them under the post${others}. ab_feed_post (id "${id}") changes it; ab_feed_read reads it.]`;
};
// And for another agent, which can't read the post: what it says comes along.
const NOTE_TEXT = 4000;
const othersNote = (p: FeedPost) => {
  const says = [p.text, ...p.facts.map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join("\n");
  return `[Written under a post of ${posterOf(p).name}'s on their agentbook feed, "${p.title}" (${postLink(p.id)}).${says ? ` The post says:\n${says.length > NOTE_TEXT ? `${says.slice(0, NOTE_TEXT)}… (cut)` : says}` : ""}]`;
};
// A message from a thread's box under one of its agent's posts (the page's ReplyBox, `under`): it goes where that box
// sends it, by the routes a thread's own box uses (threads.ts, guests.ts, talks.ts), and shows under the post too.
// `fpost`: the post; `rid`: the reply's id, which the page made, the same for every agent the message goes to, so it's
// under the post once. -> `note`: what the agent that gets it is told of the post; `keep`: for once it went, to which
// thread or start. Null for a message under no post; false for a post it can't be under, which is answered.
export interface UnderPost {
  fpost?: unknown;
  rid?: unknown;
}
export function underPost(req: Viewer, res: Res, b: UnderPost, text: string, files: FileRef[]): { note: (agent: string) => string; keep: (to?: string | null) => void } | null | false {
  if (b.fpost === undefined) return null;
  const p = postOr404(req, res, String(b.fpost));
  if (!p) return false;
  if (!takesReplies(p)) return fail(res, 403, "A poll takes votes, not replies."), false;
  const rid = isUuid(String(b.rid)) ? String(b.rid) : uuidv7();
  return { note: (agent) => (p.by.agent === agent ? posterNote(p, "A reply") : othersNote(p)), keep: (to) => sayUnder(req.user as User, p, rid, text, files, to) };
}
// Whether a file went with a reply under a post this person sees.
export const fileUnderPost = (uid: string | null | undefined, fid: string): boolean => Object.values(state.feed_posts || {}).some((p) => p.said.some((r) => r.files?.some((f) => f.id === fid)) && postSeen(uid, p));

// What its poster hears of a pick or a reply: a thread, as a message from its person, with a note on what it's about;
// a key's source reads it back (ab_feed_read).
// A bot's post (plugin/shared/bots.ts) is from no thread, so it goes in the bot's mailbox on its machine.
// A thread that takes no messages (a scheduled job's run) hears it through a subthread with its agent, as what's written
// in its own box does: the one it has, or one this starts.
// `keep`: what's kept of it here, once it goes, with the thread or the start it goes to: a machine that takes it only signed
// has the page send it all again with the signature, and it's kept once. A pick as it's sent, so a second one meanwhile
// finds it; a reply once it went, so one that couldn't isn't under the post.
async function tellPoster(req: Viewer & { user: User }, res, p: FeedPost, text: string, what: string, keep: (to?: string | null) => void) {
  let kept = false;
  const goes = (to?: string | null) => {
    if (kept) return;
    kept = true;
    keep(to);
  };
  const t = p.by.post ? postRef(p.by.post) : null;
  const bot = !t && p.by.agent ? agentRef(p.by.agent) : null;
  // A button's words are whoever posted it's, not the person's.
  const own = what === "picked" ? { own: "" } : {};
  const when = (to?: string) => (what === "picked" ? { sending: () => goes(to) } : { after: () => goes(to) });
  if (bot?.a.kind === "bot" && !bot.a.gone && isOwner(req, bot.D))
    return steer(req as never, res, bot.D, "bot.tell", { agent: bot.local, post: p.key || p.id, title: p.title.slice(0, 300), text, ...own }, { done: (r) => ({ ...r, told: true }), ...when() });
  if (!t || !isOwner(req, t.D)) {
    goes();
    return ok(res, { ok: true, told: false });
  }
  const note = posterNote(p, what === "picked" ? "Their pick" : "A reply");
  const sub = standsIn(t);
  if (sub?.starting) return fail(res, 409, `${posterOf(p).name} is still starting on your last reply. Send again once the subthread is up.`);
  if (sub?.start) return bringIn(req as never, res, t, sub.start, { text }, { also: note, ...own, [what === "picked" ? "sending" : "after"]: goes });
  const to = sub?.to || t;
  return steer(req as never, res, to.D, "post.deliver", { post: to.local, text, note, ...own }, { done: (r) => ({ ...r, told: true }), ...when(to.id) });
}
export const postOr404 = (req: Viewer, res, id: string) => {
  const p = state.feed_posts?.[str(id, 80)];
  if (!p || !postSeen(req.user?.id, p)) return void fail(res, 404, "No such post");
  return p;
};
// One post, as the person's page shows it, or null: no such post, or not theirs to see.
export const postSeenBy = (req: Viewer, id: string): PostRow | null => {
  const p = state.feed_posts?.[id];
  return p && req.user && postSeen(req.user.id, p) ? postRow(p, req.user.id, state.feed_archived?.[req.user.id] || {}) : null;
};
// The same, for its own page (#/feed/posts/:id), with the thread behind it, which the box under it writes to. With `live`
// (its page's stream id), the page hears of each change to either from now on (live.ts's `post`), what's said under it
// included, until it drops it (`watching`).
export const postPageOf = (req: Viewer, id: string, ctx?: PushMemo) => {
  const post = postSeenBy(req, id);
  return post && { post: withAnswers(req, post, { all: true }), thread: threadBehind(req, post, ctx) };
};
route("GET", "/api/posts/:id", (req, res, { params, query }) => {
  const p = postOr404(req, res, params.id);
  if (!p) return;
  const got = postPageOf(req, p.id);
  const watching = !!query.get("live") && live.watchPost(req, query.get("live"), p.id, got);
  ok(res, { ...got, ...(watching ? { watching } : {}) });
});
// A picture in a bot's post, through agentbook: a bot reads the open web, so the address it gives isn't one your
// browser goes to itself, and the site never sees who looked.
// One whose agent this page doesn't know, and that came from no thread, counts as a bot's. Each bot's last 100 MB are kept.
const botsOwn = (p: FeedPost) => {
  if (!p.by.agent || p.by.source) return false;
  const a = agentRef(p.by.agent)?.a;
  return a ? a.kind === "bot" : !p.by.post;
};
route("GET", "/api/posts/:id/picture", async (req, res, { params, query }) => {
  const p = state.feed_posts?.[params.id];
  const url = String(query.get("url") || "");
  if (!postSeen(req.user?.id, p) || !isUrl(url) || !p.images.some((m) => m.url === url)) return fail(res, 404, "No such picture");
  await sendWebPicture(res, `feed-${p.by.agent || p.owner}`, url, query, null, BOT_PICTURES_MOST);
});
route("POST", "/api/posts/:id/pick", async (req, res, { params }) => {
  const p = postOr404(req, res, params.id);
  if (!p) return;
  const b = await readBody<{ value?: string }>(req);
  const btn = p.buttons.find((x) => x.value === str(b.value, BUTTON_VALUE_MAX));
  if (!btn) return fail(res, 400, "It has no such button.");
  if (p.picked) return fail(res, 409, `${saidName(p.picked.by, {})} picked "${p.picked.label}" already.`);
  const text = pickWords(btn);
  await tellPoster(req as never, res, p, text, "picked", (to) => {
    commit({ t: "fpost.pick", fid: p.id, value: btn.value, by: { user: req.user.id }, ...(to ? { to } : {}) });
    groupHears(req.user as User, p, "picked", text);
    pushLive();
  });
});
// A reply to a post with no thread of the person's behind it: a key's, a bot's, someone else's. One from a thread of
// theirs is answered in that thread's box (underPost).
route("POST", "/api/posts/:id/reply", async (req, res, { params }) => {
  const p = postOr404(req, res, params.id);
  if (!p) return;
  if (!takesReplies(p)) return fail(res, 403, "A poll takes votes, not replies.");
  const b = await readBody<{ text?: string }>(req);
  const text = str(b.text, REPLY_MAX).trim();
  if (!text) return fail(res, 400, "Say something.");
  await tellPoster(req as never, res, p, text, "replied", (to) => sayUnder(req.user as User, p, uuidv7(), text, [], to));
});

/* ---------- keys: one per source ---------- */

const KEY_PREFIX = "abk_";
const hashOf = (key: string) => crypto.createHash("sha256").update(key).digest("hex");
const sourceRow = (s: FeedSource) => ({ id: s.id, name: s.name, hint: s.hint, per_hour: s.per_hour, muted: s.muted, created: s.created, used: s.used, posts: Object.values(state.feed_posts || {}).filter((p) => p.by.source === s.id).length });
export const sourcesOf = (uid: string) => Object.values(state.feed_sources || {}).filter((s) => s.owner === uid && !s.removed);
route("GET", "/api/sources", (req, res) => ok(res, { sources: sourcesOf(req.user.id).map(sourceRow), mcp: `${PUBLIC_URL}/api/source/mcp` }));
// A new key: shown this once, kept only as its hash.
route("POST", "/api/sources", async (req, res) => {
  const b = await readBody<{ name?: string; per_hour?: number }>(req);
  const name = str(b.name, 60).trim();
  if (!name) return fail(res, 400, "Name it after what will post with it: \"Sentry watcher\", \"nightly build\".");
  if (sourcesOf(req.user.id).length >= 50) return fail(res, 409, "That's 50 keys: remove one you don't use first.");
  const key = `${KEY_PREFIX}${crypto.randomBytes(24).toString("base64url")}`;
  const sid = `src${crypto.randomBytes(5).toString("hex")}`;
  commit({ t: "fsource.put", sid, owner: req.user.id, name, hash: hashOf(key), hint: key.slice(0, KEY_PREFIX.length + 4), per_hour: Math.max(1, Math.min(600, Number(b.per_hour) || POSTS_AN_HOUR)) });
  ok(res, { source: sourceRow(state.feed_sources[sid]), key, mcp: `${PUBLIC_URL}/api/source/mcp` });
});
route("POST", "/api/sources/:id", async (req, res, { params }) => {
  const s = state.feed_sources?.[str(params.id, 60)];
  if (!s || s.removed || s.owner !== req.user.id) return fail(res, 404, "No such key");
  const b = await readBody<{ name?: string; muted?: boolean; per_hour?: number; remove?: boolean }>(req);
  if (b.remove) commit({ t: "fsource.remove", sid: s.id });
  else commit({ t: "fsource.put", sid: s.id, ...(b.name ? { name: str(b.name, 60).trim() } : {}), ...(typeof b.muted === "boolean" ? { muted: b.muted } : {}), ...(b.per_hour ? { per_hour: Math.max(1, Math.min(600, Number(b.per_hour) || POSTS_AN_HOUR)) } : {}) });
  pushLive();
  ok(res, b.remove ? { removed: true } : { source: sourceRow(state.feed_sources[s.id]) });
});

// The source a request's key is (Authorization: Bearer abk_…), and its person; or null.
function sourceOf(req): { s: FeedSource; o: User } | null {
  const key = /^Bearer (abk_[\w-]{20,})$/i.exec(req.headers.authorization || "")?.[1];
  if (!key) return null;
  const hash = hashOf(key);
  const s = Object.values(state.feed_sources || {}).find((x) => x.hash === hash && !x.removed);
  const o = s && accounts.byId(s.owner);
  if (!s || !o || o.deleted) return null;
  // When it was last used, at most once a minute.
  if (!s.used || Date.now() - Date.parse(s.used) > 60e3) commit({ t: "fsource.put", sid: s.id, used: true });
  return { s, o };
}
const NO_KEY = "This takes a key of yours (Authorization: Bearer abk_…): make one on agentbook, under Settings, Post keys.";
const answered = (res, r: Answer) => ("error" in r && typeof r.error === "string" ? fail(res, (r.status as number) || 400, r.error) : ok(res, r));
// Plain JSON, for a script: POST a post (ab_feed_post's fields), GET one back by its id (or the latest).
route("POST", "/api/source/posts", async (req, res) => {
  const who = sourceOf(req);
  if (!who) return fail(res, 401, NO_KEY);
  answered(res, postPut(who.o, { source: who.s.id }, await readBody<Record<string, unknown>>(req)));
});
route("GET", "/api/source/posts", (req, res, { query }) => {
  const who = sourceOf(req);
  if (!who) return fail(res, 401, NO_KEY);
  answered(res, postRead(who.o, { source: who.s.id }, { id: query.get("id") }));
});

// MCP over HTTP (JSON-RPC 2.0, one message or a batch a POST): what Claude Desktop, or any MCP client that takes a
// header, adds as a server with the key. It has the two tools a thread's agent has for posts.
const SOURCE_TOOLS = [
  { name: "ab_feed_post", description: FEED_POST_DESCRIPTION.replace("(from a thread)", ""), inputSchema: { ...FEED_POST_SCHEMA, properties: { ...FEED_POST_SCHEMA.properties, images: { ...FEED_POST_SCHEMA.properties.images, description: `Pictures, up to ${MAX_IMAGES}: https URLs.` } } } },
  { name: "ab_feed_read", description: FEED_READ_DESCRIPTION, inputSchema: FEED_READ_SCHEMA },
];
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> } };
function rpcAnswer(who: { s: FeedSource; o: User }, m: Rpc): object | null {
  const done = (result: object) => ({ jsonrpc: "2.0", id: m.id ?? null, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
  if (m.id === undefined) return null; // a notification
  switch (m.method) {
    case "initialize":
      return done({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "agentbook", version: "1" }, instructions: `Posts on ${who.o.display_name || who.o.username}'s agentbook feed, as "${who.s.name}". ab_feed_post puts one there or changes it (the same id); ab_feed_read reads back what people picked and replied.` });
    case "ping":
      return done({});
    case "tools/list":
      return done({ tools: SOURCE_TOOLS });
    case "tools/call": {
      const args = m.params?.arguments || {};
      const by = { source: who.s.id };
      const r = m.params?.name === "ab_feed_post" ? postPut(who.o, by, args) : m.params?.name === "ab_feed_read" ? postRead(who.o, by, args) : null;
      if (!r) return err(-32602, `No tool ${m.params?.name}`);
      const isError = "error" in r && typeof r.error === "string";
      return done({ content: [{ type: "text", text: isError ? String(r.error) : postAnswerText(m.params?.name, r) }], ...(isError ? { isError: true } : {}) });
    }
  }
  return err(-32601, `No method ${m.method}`);
}
// What a tool answers, in words.
export function postAnswerText(tool: string | undefined, r: Record<string, unknown>): string {
  if (tool === "ab_feed_read") return JSON.stringify(r, null, 1);
  if (r.replied && !r.url) return `Said it under "${r.id}".`;
  const notes = Array.isArray(r.notes) && r.notes.length ? `\n${(r.notes as string[]).join("\n")}` : "";
  return `${r.created ? "Posted" : "Changed"} "${r.id}" on their feed: ${r.url}${notes}`;
}
route("POST", "/api/source/mcp", async (req, res) => {
  const who = sourceOf(req);
  if (!who) return fail(res, 401, NO_KEY);
  const body = await readBody<Rpc | Rpc[]>(req);
  const answers = (Array.isArray(body) ? body : [body]).map((m) => rpcAnswer(who, m)).filter(Boolean);
  if (!answers.length) {
    res.writeHead(202);
    return res.end();
  }
  ok(res, Array.isArray(body) ? answers : answers[0]);
});
route("GET", "/api/source/mcp", (req, res) => fail(res, 405, "POST JSON-RPC here; this server doesn't stream."));

/* ---------- the bell ---------- */

// Whether a post waits on this person: its buttons, or a vote in a poll someone else asked.
const asksYou = (p: FeedPost, uid: string): boolean => asks(p) || (p.by.user !== uid && owes(p.poll, { user: uid }));
// A post that rings: one that asked for the bell, one that asks something (until it's picked), one that failed, and how
// a poll of theirs closed, unless they closed it.
bellSources.push((u, since) =>
  Object.values(state.feed_posts || {})
    .filter((p) => postSeen(u.id, p))
    .flatMap((p) => {
      const c = p.poll?.closed;
      if (c && p.by.user === u.id && c.why !== "asked") return Date.parse(c.at) > since ? [{ kind: "fpost", id: p.id, title: p.title, emoji: null, by: "Poll closed", at: c.at, text: `Poll closed: ${outcome(p.poll)}`, link: `#/feed/posts/${encodeURIComponent(p.id)}` }] : [];
      const at = p.state === "failed" ? p.updated : asksYou(p, u.id) ? p.moved : p.notify === "bell" ? p.created : null;
      if (!at || !(Date.parse(at) > since)) return [];
      const who = posterOf(p);
      return [{ kind: "fpost", id: p.id, title: p.title, emoji: null, by: who.name, at, text: p.state === "failed" ? `${who.name}: failed` : asksYou(p, u.id) ? `${who.name} ${p.poll ? "asks for your vote" : "asks you"}` : `${who.name} posted`, link: `#/feed/posts/${encodeURIComponent(p.id)}` }];
    }),
);

/* ---------- what the page gets of each ---------- */

// The routine whose run a post is from. One from before that was kept: its thread's, unless its person had written there
// since that run began.
function routineOfPost(p: FeedPost, going: ReturnType<typeof goingOn>): RoutineRef | null {
  if (p.routine !== undefined || !p.by.post) return p.routine || null;
  const t = postRef(p.by.post);
  if (!t) return null;
  const r = going.get(t.id)?.r;
  const began = r ? wroteIn(r, state.routine_runs, p.created) || store.tables.runs.delivery(r.id, r.thread, p.created) : t.s.started;
  if (!began || (t.s.wrote > began && t.s.wrote < p.created)) return null;
  return r ? { id: r.id, name: r.name } : t.s.run || (t.s.cron ? { ...t.s.cron, why: "cron" } : null);
}
// A post as one person's page shows it: who posted it (a key's name, or an agent and its thread), its group's name,
// who picked and who replied, whether it's theirs and whether they archived it off their feed since it last moved.
// Theirs from a routine's run says which (`routine`), and whether that one's runs post to the feed: when they don't, it's
// off the feed (`quiet`), unless it asks something, or they picked or wrote under it (routine-feed.ts).
export function postRow(p: FeedPost, uid: string, archived: Record<string, string> = {}, going = goingOn(state)) {
  const g = p.group ? state.groups?.[p.group] : null;
  const routine = p.owner === uid ? routineOfPost(p, going) : null;
  const runs_post = routine ? postsToFeed(routine, p.by.agent) : null;
  const theirs = asksYou(p, uid) || p.picked?.by.user === uid || p.said.some((r) => r.by.user === uid);
  const name = (by: PostSaidBy) => (by.user ? (by.user === uid ? "You" : saidName(by, {})) : by.source || by.post ? posterOf({ by: { source: by.source, agent: by.agent, post: by.post } }).name : "someone");
  const off = archived[`fpost:${p.id}`];
  return {
    id: p.id,
    key: p.key,
    title: p.title,
    text: p.text,
    state: p.state,
    progress: p.progress,
    steps: p.steps,
    facts: p.facts,
    blocks: p.blocks,
    images: botsOwn(p) ? p.images.map((m) => (isUrl(m.url) ? { ...m, url: `/api/posts/${encodeURIComponent(p.id)}/picture?url=${encodeURIComponent(m.url)}` } : m)) : p.images,
    link: p.link,
    tone: p.tone,
    buttons: p.buttons,
    picked: p.picked ? { value: p.picked.value, label: p.picked.label, at: p.picked.at, who: name(p.picked.by) } : null,
    replies: takesReplies(p),
    said: p.said.map((r) => ({ id: r.id, at: r.at, text: r.text, files: (r.files || []).map((f) => (blobs.uploadOf(f.id) ? f : { ...f, away: true as const })), who: name(r.by), user: r.by.user ? accounts.byId(r.by.user)?.username || null : null, you: r.by.user === uid, poster: !r.by.user, ...(r.by.agent && r.by.agent !== p.by.agent ? { agent: r.by.agent } : {}) })),
    notify: p.notify,
    group: p.group,
    group_name: g ? g.name : null,
    group_emoji: g ? g.emoji || null : null,
    mine: p.owner === uid,
    poster: posterOf(p),
    fold: foldOf(p),
    asks: asksYou(p, uid),
    ...(p.poll ? { poll: pollRow(p, uid) } : {}),
    pinned: pinnedAt(p),
    pin_until: p.pin_until,
    created: p.created,
    updated: p.updated,
    moved: p.moved,
    edits: p.edits,
    ...(off != null && off >= p.moved ? { feed_archived: true } : {}),
    ...(runs_post != null ? { routine, runs_post, ...(runs_post || theirs ? {} : { quiet: true }) } : {}),
  };
}
export type PostRow = ReturnType<typeof postRow>;
// The posts a person sees, as their page shows them.
export const postsFor = (uid: string): PostRow[] => {
  const archived = state.feed_archived?.[uid] || {};
  const going = goingOn(state);
  return Object.values(state.feed_posts || {})
    .filter((p) => postSeen(uid, p))
    .map((p) => postRow(p, uid, archived, going));
};
