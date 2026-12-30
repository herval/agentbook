// What's said on a page, a dashboard, an app, a canvas or slides: comments by the people who keep it, those on it to comment, and
// their agents, each on one of its widgets, screens or slides (`place`) or on all of it (plugin/shared/comments.ts). They work as
// a note's do (notes.ts): one that names an agent starts a thread for it, on the page, and what's said under it goes to
// that thread. Only an agent of whoever says it can be named, and it may do what they may: someone who can only comment
// gets no change made by asking for one here.

import { changedWith, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { openIn } from "../../plugin/shared/comments.ts";
import { COMMENT_MAX } from "../../plugin/shared/notes.ts";
import { boardsOf, CANVAS_JSON, screenName } from "../../plugin/shared/canvas.ts";
import { DASH_JSON, dashSays } from "../../plugin/shared/dash-page.ts";
import { DECK_JSON, deckSays, slideFile, slideName } from "../../plugin/shared/deck.ts";
import { DESIGN_JSON, componentsIn, designSays } from "../../plugin/shared/design-system.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import type { NoteComment, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { accounts, blobs, commit, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Asker } from "../core/types.ts";
import { isOwner, postRef, viewerName } from "../core/refs.ts";
import { actingAs } from "../core/acting.ts";
import { answersIn, begunBy, botIn, commentTarget, commentThread, commentTo, noteThingId, saidBy, viewerBrief } from "./notes.ts";
import type { BriefOpts, CommentTo, Talk } from "./notes.ts";
import { agentsByMachine } from "./mentions.ts";
import { pageMay, agentMayNot, notThere } from "../core/may.ts";
import { pageLink, pageOr404, pageOwner, pageReachable, pageRoot } from "./pages.ts";
import { mentionedOn } from "./agents-on.ts";
import type { Device } from "../relay.ts";

const OPEN_MAX = 200; // open comments on one page

const isFiles = (p: Page) => p.kind === "artifact";
// A canvas's screens, by their files, a deck's slides, the datasets of a dashboard with a layout of its own and a design
// system's components, by their ids; none for any other type.
export function screensOf(p: Page): { file: string; title: string }[] {
  if (!isFiles(p)) return [];
  const type = typeOfPage(p);
  const f = type === "canvas" ? p.files![CANVAS_JSON] : null;
  const deck = type === "slides" ? p.files![DECK_JSON] : null;
  if (deck) {
    const text = (sha: string | undefined) => (sha && blobs.read(sha)?.toString("utf8")) || "";
    const says = deckSays(text(deck.sha), Object.keys(p.files || {}));
    return "error" in says ? [] : says.slides.map((id, i) => ({ file: id, title: `${i + 1}. ${slideName(text(p.files?.[slideFile(id)]?.sha), i + 1)}`.replace(/^(\d+)\. Slide \1$/, "Slide $1") }));
  }
  const d = type === "dashboard" ? p.files![DASH_JSON] : null;
  if (d) {
    const says = dashSays(blobs.read(d.sha)?.toString("utf8") || "");
    return "error" in says ? [] : Object.entries(says.datasets).map(([file, x]) => ({ file, title: x.title }));
  }
  if (type === "design system") {
    const says = designSays(blobs.read(p.files![DESIGN_JSON].sha)?.toString("utf8") || "");
    const there = componentsIn(Object.keys(p.files!));
    return [...new Set([...("error" in says ? [] : says.components.filter((c) => there.includes(c))), ...there])].map((c) => ({ file: c, title: c }));
  }
  if (!f) return [];
  try {
    return (boardsOf(JSON.parse(blobs.read(f.sha)?.toString("utf8") || "")) || []).map((b) => ({ file: b.file, title: b.title || screenName(b.file) }));
  } catch {
    return [];
  }
}
// What on it a comment can be on, by its id in it: a widget's id, a screen's file, a slide's id, a dataset's id, or a component's name. -> its name, or null when it has none.
function placeName(p: Page, place: string): string | null {
  const w = p.widgets.find((x) => x.id === place);
  if (w) return w.title || w.id;
  return screensOf(p).find((x) => x.file === place)?.title ?? null;
}

// What a comment says to an agent, after its words: what it's on, and how to answer.
function brief(p: Page, c: NoteComment, o: User, { reply = false, agent = null }: BriefOpts = {}): string {
  const who = o.display_name || o.username;
  const type = typeOfPage(p);
  const may = pageMay(agent ? actingAs(o, { agent, post: null, launch: null }) : o, p);
  if (!atLeast(may, "comment")) return viewerBrief(`the ${type} "${p.title}"`, `page "${p.id}", comment "${c.id}"`, "ab_page_read", pageLink(p.id), who, c, reply);
  const on = c.place ? `on its ${type === "canvas" ? "screen" : type === "slides" ? "slide" : type === "design system" ? "component" : p.kind === "dashboard" ? "panel" : isFiles(p) ? "dataset" : "widget"} "${c.quote}" (${c.place})` : "on all of it";
  const answer = `Answer in the comment with ab_note_comment (page "${p.id}", comment "${c.id}"), briefly: it shows beside the ${type}.`;
  if (reply) return `[A reply in comment ${c.id} on the ${type} "${p.title}" (${p.id}), ${on}. ${answer}]`;
  // Its person can only comment on it, and so can it.
  if (!atLeast(may, "edit"))
    return `[${who} asked you this in a comment on the ${type} "${p.title}" on agentbook (page "${p.id}", comment "${c.id}"), ${on}. ${pageLink(p.id)}\nRead it with ab_page_read. ${atLeast(pageMay(o, p), "edit") ? `You're a Commenter there: you can comment on it, not change it. If what they ask is a change, say in the comment what it would be, and that ${who} can make you an Editor under Share there. ${answer}]` : `It's @${accounts.byId(pageOwner(p))?.username || "someone"}'s: ${who} can comment on it, not change it, and neither can you. If what they ask is a change, say in the comment what it would be, for the people who keep it to make. ${answer}]`}`;
  const change = changedWith(p);
  return `[${who} asked you this in a comment on the ${type} "${p.title}" on agentbook (page "${p.id}", comment "${c.id}"), ${on}. ${pageLink(p.id)}\nRead it with ab_page_read, and change it with ${change} if that's what they ask. ${answer}]`;
}
const talkOn = (p: Page, o: User): Talk => ({
  on: { kind: "page", id: p.id, title: p.title },
  brief: (c, opts) => brief(p, c, o, opts),
  thread: (cid, x) => commit({ t: "page.thread", pid: p.id, cid, ...x }),
  start: (D) => {
    const root = pageRoot(p.id, D);
    return { page: p.id, ...(root ? { page_root: root } : {}) };
  },
});

// A comment of yours, on one of its widgets or screens (`place`) or all of it.
route("POST", "/api/pages/:id/comments", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "comment");
  if (!p) return;
  const b = await readBody<{ text?: string; cid?: string; mid?: string; place?: string; to?: CommentTo; roles?: unknown }>(req);
  const text = agentsByMachine(req.user, str(b.text, COMMENT_MAX).trim());
  if (!text) return fail(res, 400, "Write something.");
  const place = str(b.place, 200);
  const quote = place ? placeName(p, place) : "";
  if (quote == null) return fail(res, 404, "That isn't on it any more.");
  const cid = noteThingId(b.cid, "c");
  if (!p.comments?.some((c) => c.id === cid)) {
    if (openIn(p.comments).length >= OPEN_MAX) return fail(res, 409, `It has ${OPEN_MAX} open comments: resolve some first.`);
    commit({ t: "page.comment", pid: p.id, cid, mid: noteThingId(b.mid, "m"), ...(place ? { place, quote } : {}), text, by: { user: viewerName(req) } });
  }
  const to = commentTarget(b.to);
  mentionedOn(req, "page", p.id, text, to, b.roles);
  if (!to) return ok(res, { comment: cid });
  await commentTo(req, res, talkOn(p, req.user), state.pages[p.id].comments.find((x) => x.id === cid), text, to, false);
});
// A reply in one: it goes to its thread too, when that's one of theirs, or to the agent or thread it names.
route("POST", "/api/pages/:id/comments/:cid", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "comment");
  if (!p) return;
  const c = p.comments?.find((x) => x.id === params.cid);
  if (!c) return fail(res, 404, "No such comment");
  const b = await readBody<{ text?: string; mid?: string; to?: CommentTo; roles?: unknown }>(req);
  const text = agentsByMachine(req.user, str(b.text, COMMENT_MAX).trim());
  if (!text) return fail(res, 400, "Write something.");
  const mid = noteThingId(b.mid, "m");
  if (!c.msgs.some((m) => m.id === mid)) commit({ t: "page.reply", pid: p.id, cid: c.id, mid, text, by: { user: viewerName(req) } });
  const to = commentTarget(b.to);
  const was = commentThread(c);
  const theirs = !!was && isOwner(req, postRef(was)?.D as Device);
  mentionedOn(req, "page", p.id, text, to || (theirs ? { thread: was } : null), b.roles);
  if (!to && !theirs && !botIn(req, c, null)) return ok(res, { comment: c.id });
  await commentTo(req, res, talkOn(p, req.user), c, text, to, true);
});
route("POST", "/api/pages/:id/comments/:cid/resolve", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "comment");
  if (!p) return;
  const c = p.comments?.find((x) => x.id === params.cid);
  if (!c) return fail(res, 404, "No such comment");
  if (!atLeast(pageMay(req.user, p), "edit") && !begunBy(req, c)) return fail(res, 403, "Only the people who keep it resolve someone else's comment.");
  const b = await readBody<{ resolved?: boolean }>(req);
  commit({ t: "page.resolve", pid: p.id, cid: params.cid, resolved: b.resolved !== false, by: { user: viewerName(req) } });
  ok(res);
});

/* ---------- agents (ab_page_read, ab_note_comment) ---------- */

// Said by someone who can't change it, it says so: what they ask for there is theirs to ask, not to have done.
export const pageCommentsForAgent = (p: Page, o: User, me: Asker) =>
  atLeast(pageMay(o, p), "comment") ? openIn(p.comments).map((c) => ({ id: c.id, ...(c.place ? { on: c.place, title: c.quote } : { on: "all of it" }), messages: c.msgs.map((m) => ({ who: m.name || saidBy(m.by, me, o, (u) => pageMay(u, p)), text: m.text, at: m.at })) })) : [];
export function pageCommentForAgent(o: User, me: Asker, b) {
  const id = str(b.page, 120);
  const p = state.pages[id];
  if (!p || !pageReachable(p, o)) return notThere(o, "page", id, "ab_page_list");
  const own = agentMayNot(o, { kind: "page", id: p.id, title: p.title }, (u) => pageMay(u, p), "comment");
  // A Viewer answers in the comments that are its own to answer.
  const asked = own && p.comments?.find((x) => x.id === str(b.comment, 60));
  if (!atLeast(pageMay(o, p), "comment") && !(asked && answersIn(asked, me))) return own || { error: `"${p.title}" is @${accounts.byId(pageOwner(p))?.username || "someone"}'s, and ${o.display_name || o.username} can view it, not comment on it, and so can you: tell ${o.display_name || o.username} what you'd say.`, status: 403 };
  const text = str(b.text, COMMENT_MAX).trim();
  if (!text) return { error: "text is what you say.", status: 400 };
  const by = { agent: me.agent, post: me.post };
  const mid = noteThingId(null, "m");
  if (b.comment) {
    const c = p.comments?.find((x) => x.id === str(b.comment, 60));
    if (!c) return { error: `It has no comment "${b.comment}". ab_page_read lists them.`, status: 404 };
    commit({ t: "page.reply", pid: p.id, cid: c.id, mid, text, by });
    if (!commentThread(c) && me.post) commit({ t: "page.thread", pid: p.id, cid: c.id, post: me.post });
    return { comment: c.id, url: pageLink(p.id) };
  }
  const place = str(b.place, 200);
  const quote = place ? placeName(p, place) : "";
  if (quote == null) return { error: `It has no "${place}": ab_page_read lists its widgets, and its files.`, status: 404 };
  if (openIn(p.comments).length >= OPEN_MAX) return { error: `It has ${OPEN_MAX} open comments: that's plenty.`, status: 409 };
  const cid = noteThingId(null, "c");
  commit({ t: "page.comment", pid: p.id, cid, mid, ...(place ? { place, quote } : {}), text, by, post: me.post });
  return { comment: cid, url: pageLink(p.id) };
}
