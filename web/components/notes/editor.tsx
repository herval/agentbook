// A note's page edits its markdown as blocks (lib/notes-md.ts), each block's words a contenteditable of their own, with
// what agents suggest laid over them and the comments beside them: beside their words where there's room (A), else one
// list, what needs you first (B). What you type is saved a second after you stop, and every three while you go on; the
// server keeps your edits a few minutes apart as one version. What others change meanwhile comes in around your cursor
// (noteTake), and what you both changed is put together (plugin/shared/notes-merge.ts).
//
// The words are edited in place, as the old page did it: the note's blocks are drawn into one element (NoteDoc's,
// `NE.doc`) as HTML and read back from it, the cursor kept where it was, and what the browser would do to a selection
// across blocks done on the blocks instead. React draws everything around them (the head, the comments, the menus) from
// the note's store (store.ts), which this changes.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { agentName, DEFAULT_KIND, hiddenAgent, inactiveAgent, kindCaps, sortAgents, threadName, waits } from "../../lib/agents.ts";
import { getJSON, post } from "../../lib/api.ts";
import { clipText } from "../../lib/clip.ts";
import { getDraft, putBack, setDraft } from "../../lib/hooks.ts";
import { AGENT_MENTION, agentNamed, THREAD_MENTION, threadNamed } from "../../lib/mentions.tsx";
import type { Asks } from "../../lib/mentions.tsx";
import { cellHtml, choicesOf, COLORS, cutBlocks, dateWords, inlineHtml, inlineMd, joinBlocks, overlay, parseBlocks, sliceBlocks, unlay } from "../../lib/notes-md.ts";
import type { Block } from "../../lib/notes-md.ts";
import { mergeText, movedBlocks, movedOff } from "../../../plugin/shared/notes-merge.ts";
import { noteHref } from "../../lib/route.ts";
import { agentOf, allRows, getApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentRow, Thread } from "../../lib/types.ts";
import { forgetRoles, rolesPicked } from "../people/MentionRoles.tsx";
import { faceHtml } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { avatarHtml, groupMentionChip, groupNamed, iconHtml, mentioned, mentionChip, mentionRows, namedChip, noteMentionChip, noteNamed, slug, taskMentionChip, taskNamed, unseenChip, wsMentionChip, wsNamed } from "./html.ts";
import { docSrc, figureKey, fileHtml, imgHtml, staysPut, tableHtml, tocHtml } from "./rich.ts";
import { Mermaid } from "../visual/Mermaid.tsx";
import { Tex, texHtml } from "../visual/Tex.tsx";
import { NOTE_FILE_MAX } from "../../../plugin/shared/notes.ts";
import { readKept } from "../../lib/frame-store.ts";
import { answerFrame, liveFrame, tellStates, themed } from "../../lib/live-frames.ts";
import { askWords } from "../../../plugin/shared/holds-code.ts";
import { mayOpen, openTheirs, theirsOn } from "../../lib/open-theirs.ts";
import { getNote, loadNote, noteBox, noteById, noteCommentAgent, noteOpen, noteQuestion, noteRo, noteSays, onTake, openSugg, setNote, overKey } from "./store.ts";
import type { NoteComment, NoteFull, PopCtx, PopItem } from "./store.ts";
import { esc, fileSize, hueCss } from "../../lib/format.ts";

// A line you @'d an agent in, while the cursor's in it: who it'd ask, by its token in the words.
interface Ask {
  tok: string;
  name: string;
  agent: string;
  to: { agent: string } | { thread: string };
}
type EBlock = Block & { ask?: Ask };
// A place in the note's words: a node and an offset in it (and the block it's in).
interface At {
  node: Node;
  off: number;
  bt?: HTMLElement;
}

// Where the cursor, or what's selected, is in a block's words or a table's cell: from and to, as characters of them.
interface Spot {
  i: number;
  cell: { r: number; c: number } | null;
  from: number;
  to: number;
  words: string;
  top: number;
  blk: HTMLElement;
}
// The open note's editor: its blocks; the version they're from (`base`, its id; "" when only what it said is known), its
// words, title and icon (`saved`, `title0`, `emoji0`), and how much had happened on the note then (`rev`); what's waiting
// to be saved, since when, and what's on its way (`sent`); the element the blocks are drawn in, and its title's.
export const NE = {
  id: null as string | null,
  blocks: [] as EBlock[],
  base: "",
  rev: 0,
  saved: "",
  title0: "",
  emoji0: "",
  since: 0,
  sent: null as { text: string; title: string; emoji: string } | null,
  // What others changed, to be drawn around your cursor: where that was, and which of their blocks are new.
  fold: null as { at: Spot | null; to: number; fresh: Set<number> } | null,
  typing: false, // an accent, or a word of Japanese, half typed
  mdText: null as string | null,
  sugg: "",
  dirty: false,
  saving: false,
  timer: null as ReturnType<typeof setTimeout> | null,
  stale: false,
  drawn: false,
  cross: false,
  drag: null as { a?: At; bt?: HTMLElement; x: number; y: number; f?: number } | null,
  undo: null as { blocks: EBlock[]; i: number; off: number } | null,
  doc: null as HTMLElement | null,
  title: null as HTMLElement | null,
};
// The comment the pointer is over (its words are shaded deeper).
let hover: string | null = null;
const $$ = <E extends Element = HTMLElement>(sel: string, root: ParentNode = document): E[] => [...root.querySelectorAll<E>(sel)];
const docOf = () => (NE.doc?.isConnected ? NE.doc : null);
const noteNow = () => getNote().note;
const elOf = (t: EventTarget | null): HTMLElement | null => (t instanceof HTMLElement ? t : t instanceof Node ? t.parentElement : null);
// The agents you can @ in a note: yours that answer in a comment (shared/runtimes.ts).
const takesNotes = (kind: string | null | undefined) => !!kindCaps(kind || DEFAULT_KIND)?.writesPages;
const asksAgent = (a: AgentRow) => a.mine !== false && !hiddenAgent(a) && !inactiveAgent(a) && !!kindCaps(a.kind || DEFAULT_KIND)?.comments;
export const noteAgents = () => sortAgents((getApp().data?.agents || []).filter(asksAgent));
// Running threads of those agents, which a comment or a line can hand itself to.
const asksThread = (s: Thread) => !!s.agent && !s.talk && !s.hidden && s.mine !== false && s.state !== "done" && !s.archived && takesNotes(agentOf(s.agent).kind);
const noteThreads = () =>
  allRows()
    .filter(asksThread)
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
    .slice(0, 6);
export const noteNewId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
const textBlock = (b: EBlock) => !["hr", "sub", "raw", "table", "img", "toc", "file"].includes(b.t);
// Kept as it's typed, with no markdown in it: code, and the choices of a doc's chips.
const plainBlock = (b: EBlock) => b.t === "code" || b.t === "choices" || b.t === "ask";
// Code that's drawn as what it says, its source a click away: a formula, a diagram.
const drawnBlock = (b: EBlock) => b.t === "code" && /^(math|latex|tex|katex|mermaid)$/i.test(b.lang || "");
// Words that can be set in the middle or on the right.
const setBlock = (b: EBlock) => ["p", "h1", "h2", "h3", "quote", "callout"].includes(b.t);
// The note's markdown as you edited it in Markdown: what marks a suggestion can't come from typing.
const cleanMd = (s: unknown) => String(s || "").replace(/[\u0001-\u0004]/g, "");

/* ---------- the note as the server has it, and saving ---------- */

// The editor takes it whole when it's new to it. After that, what changed in it elsewhere (a person typing in it too, an
// agent writing it, an accepted suggestion) goes in around what you've typed since, the cursor staying on its words. When
// you both changed the same words, what you typed is saved first: the server says which stay.
let behind = 0;
function noteTake(n: NoteFull) {
  const fresh = NE.id !== n.id;
  if (fresh) {
    Object.assign(NE, { id: n.id, dirty: false, stale: false, base: n.base || "", rev: n.rev || 0, saved: n.text, title0: n.title, emoji0: n.emoji, sugg: overKey(n), drawn: false, undo: null, fold: null, blocks: parseBlocks(overlay(n.text, openSugg(n)).md) });
    setNote({ title: n.title, emoji: n.emoji });
    // What was set in a figure elsewhere, once the note is in the store.
    return void setTimeout(tellStates);
  }
  // Asked for before your last save was in: ask again, a few times (a server put back from a backup counts from lower).
  if ((n.rev || 0) < NE.rev && behind < 5) {
    behind++;
    return void setTimeout(() => NE.id === n.id && loadNote(), 300);
  }
  behind = 0;
  if (noteHeld()) return noteStale();
  setTimeout(tellStates);
  const same = n.text === NE.saved && overKey(n) === NE.sugg;
  if (!same && !noteFold(n)) return noteStale();
  Object.assign(NE, { base: n.base || "", rev: n.rev || 0, saved: n.text, sugg: overKey(n), stale: false });
  // Its title and icon, unless you changed them too.
  const { title, emoji } = getNote();
  if (title === NE.title0 && document.activeElement !== NE.title) {
    NE.title0 = n.title;
    setNote({ title: n.title });
  }
  if (emoji === NE.emoji0) {
    NE.emoji0 = n.emoji;
    setNote({ emoji: n.emoji });
  }
}
onTake(noteTake);
// Not now: a save is on its way, a word is half typed, or the cursor is in something that counts on the blocks as they are
// (a selection across them, a menu, a link being written, one dragged).
const noteHeld = () => NE.saving || NE.typing || NE.cross || !!NE.drag || !!getNote().pop || !!getNote().tb?.link || !!getNote().tb?.suggest || !!document.querySelector(".note-card .is-dragging");
let staleTimer: ReturnType<typeof setTimeout> | undefined;
function noteStale() {
  NE.stale = true;
  clearTimeout(staleTimer);
  staleTimer = setTimeout(() => {
    if (!NE.stale || !NE.id) return;
    if (noteHeld() || NE.dirty) noteStale();
    else void loadNote();
  }, 500);
}
// A block with nothing in it yet isn't in the text, so while two changes are put together it's held by a mark.
const EMPTY = "\uE0FF";
// `n` as it is now with what was typed since: false when both changed the same words.
function noteFold(n: NoteFull): boolean {
  const md = getNote().md;
  if (!md) noteSyncAll();
  const was = NE.blocks.map(plain);
  const typed = noteText();
  const held = NE.mdText ?? joinBlocks(was.map((b) => (textBlock(b) && !b.md?.trim() ? { ...b, md: EMPTY } : b)));
  const m = !NE.dirty && held === typed ? null : mergeText(NE.saved, held, n.text);
  if (m?.clashes.length) return false;
  const text = m ? m.text : n.text;
  if (md) return noteFoldMd(n, text.replaceAll(EMPTY, ""));
  const at = noteSpot();
  const now: EBlock[] = parseBlocks(overlay(text, openSugg(n)).md).map((b) => (b.md?.includes(EMPTY) ? { ...b, md: b.md.replaceAll(EMPTY, "") } : b));
  const plainNow = now.map(plain);
  const to = movedBlocks(was, plainNow);
  // A line with an agent @'d in it, and a toggle you opened, stay as they were.
  was.forEach((b, i) => {
    const x = now[to[i]];
    if (!x) return;
    const { ask } = NE.blocks[i];
    if (ask && plain(x).md?.includes(`@${ask.tok}`)) x.ask = ask;
    if (b.toggle && x.toggle && opened(NE.blocks[i])) openToggles.add(toggleKey(x));
  });
  const keyed = (b: Block) => joinBlocks([b]);
  const had = new Set(was.map(keyed));
  const fresh = new Set(plainNow.flatMap((b, i) => (had.has(keyed(b)) || !b.md?.trim() && textBlock(b) ? [] : [i])));
  Object.assign(NE, { blocks: now, undo: null, drawn: false, fold: { at, to: at ? to[at.i] : -1, fresh } });
  return true;
}
const plain = (b: EBlock): Block => {
  const { ask: _, ...x } = b;
  return { ...x, ...(x.md === undefined ? {} : { md: unlay(x.md) }), ...(x.rows ? { rows: x.rows.map((r) => r.map(unlay)) } : {}) };
};
// The same in Markdown: the text, the cursor where it was in it.
function noteFoldMd(n: NoteFull, text: string): boolean {
  const src = docOf()?.querySelector<HTMLTextAreaElement>("[data-note-src]");
  NE.blocks = parseBlocks(overlay(text, openSugg(n)).md);
  if (NE.mdText !== null) NE.mdText = text;
  if (!src || src.value === text) return true;
  const [from, to] = [src.selectionStart, src.selectionEnd].map((x) => movedOff(src.value, text, x));
  const top = src.scrollTop;
  src.value = text;
  if (document.activeElement === src) src.setSelectionRange(from, to);
  src.scrollTop = top;
  return true;
}
// The cursor in the doc, and the block it's in.
function noteSpot(): Spot | null {
  const el = elOf(document.activeElement)?.closest<HTMLElement>(".bt, .tc");
  const blk = el?.closest<HTMLElement>(".blk");
  const sel = getSelection();
  if (!el || !blk || !docOf()?.contains(blk) || !sel?.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const upTo = (node: Node, off: number) => {
    if (!el.contains(node)) return 0;
    const x = document.createRange();
    x.selectNodeContents(el);
    x.setEnd(node, off);
    return x.toString().length;
  };
  const tc = el.matches(".tc") ? { r: Number(el.dataset.r), c: Number(el.dataset.c) } : null;
  return { i: Number(blk.dataset.i), cell: tc, from: upTo(r.startContainer, r.startOffset), to: upTo(r.endContainer, r.endOffset), words: el.textContent || "", top: blk.getBoundingClientRect().top, blk };
}
// Back there after the blocks were drawn again: in the words it was in, the page not moving under it.
function noteSpotBack(at: Spot, i: number) {
  const bt = noteBt(i);
  const el = at.cell ? cellAt(i, at.cell.r, at.cell.c) || cellAt(i, 0, 0) : bt;
  if (!el) return;
  el.closest(".blk--drawn")?.classList.add("is-editing");
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  const words = el.textContent || "";
  const [from, to] = [at.from, at.to].map((x) => movedOff(at.words, words, x));
  const sel = getSelection()!;
  const r = rangeAt(el, from, to);
  if (from === to) r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
  const by = el.closest(".blk")!.getBoundingClientRect().top - at.top;
  if (Math.abs(by) > 1) scrollBy({ top: by, behavior: "instant" });
}
// A new note's page: nothing of the last one's.
export function noteFresh() {
  clearTimeout(NE.timer);
  clearTimeout(staleTimer);
  Object.assign(NE, { id: null, blocks: [], base: "", rev: 0, saved: "", title0: "", emoji0: "", sugg: "", since: 0, sent: null, fold: null, typing: false, mdText: null, dirty: false, saving: false, stale: false, drawn: false, cross: false, drag: null, undo: null });
  hover = null;
}
// A second after you stop, or three after you began.
export function noteDirty() {
  if (noteRo(noteNow())) return;
  if (!NE.dirty) NE.since = Date.now();
  NE.dirty = true;
  clearTimeout(NE.timer);
  NE.timer = setTimeout(noteSave, Math.min(900, Math.max(0, NE.since + 3000 - Date.now())));
}
const noteText = () => NE.mdText ?? joinBlocks(NE.blocks.map(plain));
interface Saved {
  version?: number;
  id?: string;
  rev?: number;
  now?: { text: string };
  kept?: { beside: number; left: number };
  need?: string;
}
export async function noteSave({ leaving = false } = {}) {
  clearTimeout(NE.timer);
  if (!NE.dirty || !NE.id) return;
  if (NE.saving && !leaving) return void (NE.timer = setTimeout(noteSave, 400));
  const id = NE.id;
  const { title: typed, emoji: icon } = getNote();
  const it = { text: noteText(), title: typed.trim() || "Untitled", emoji: icon || "📄" };
  // What it started from: a version, or what one said (one still on its way, when you leave before it's in).
  const was = NE.sent || { text: NE.saved, title: NE.title0, emoji: NE.emoji0 };
  const base = NE.sent ? "" : NE.base;
  const body = { text: it.text, ...(it.title !== was.title ? { title: it.title } : {}), ...(it.emoji !== was.emoji ? { emoji: it.emoji } : {}), base };
  const url = `/api/notes/${encodeURIComponent(id)}/write`;
  NE.dirty = false;
  // Leaving the page: it goes anyway, with what it started from (a page being closed may only send so much).
  if (leaving) {
    const all = JSON.stringify({ ...body, was });
    const fits = (s: string) => new Blob([s]).size < 60_000;
    const some = JSON.stringify(body);
    const send = fits(all) || !base ? all : fits(some) ? some : all;
    return void fetch(url, { method: "POST", keepalive: fits(send), headers: { "content-type": "application/json" }, body: send })
      .then((r) => r.ok || toast(`The last words you typed in "${it.title}" couldn't be saved.`))
      .catch(() => {});
  }
  NE.saving = true;
  NE.sent = it;
  const send = (x: object) => post<Saved>(url, x, { quiet: true }).catch(() => null);
  let r = await send(base ? body : { ...body, was });
  if (r && !r.ok && r.data.need === "was") r = await send({ ...body, was });
  if (NE.id !== id) return;
  Object.assign(NE, { saving: false, sent: null });
  // The server wasn't there (it's restarting, or you're offline): it goes as soon as it can.
  if (!r) {
    if (!NE.dirty) NE.since = Date.now();
    NE.dirty = true;
    clearTimeout(NE.timer);
    return void (NE.timer = setTimeout(noteSave, 4000));
  }
  if (!r.ok) {
    NE.dirty = true;
    return toast(r.data.error || "It couldn't be saved.");
  }
  const { now, kept } = r.data;
  // Put together with what someone else changed: what's there now comes in, around what you've typed since.
  Object.assign(NE, { base: now ? "" : r.data.id || "", rev: r.data.rev || NE.rev, saved: it.text, title0: it.title, emoji0: it.emoji });
  if (kept) toast(kept.beside ? "Someone changed the same words: theirs stayed, and yours are a suggestion beside them." : "Someone changed the same words: theirs stayed, and yours are in the doc's versions.");
  if (now || NE.stale) void loadNote();
}

/* ---------- the blocks ---------- */

const NB_PH = { h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", ul: "List", ol: "List", todo: "To-do", quote: "Quote", callout: "Something to point out", code: "Code", ask: "What to ask an agent about this doc", fn: "What it says", choices: "Status: To do | Doing:blue | Done:green" };
// A token in a note's words that names a page, a widget, a note, a group, a task, a workspace, one of your agents or a thread of theirs
// is a chip. An agent's or a thread's is a name in the words (data-m), a comment's words can be on it.
const noteSayChip = (tok: string, name: string, agent: string) => `<span class="mchip" contenteditable="false" data-m="${esc(tok)}" style="${hueCss(agent)}">@${esc(name)}</span>`;
function noteChip(tok: string): string | null {
  const low = tok.toLowerCase();
  if (low.startsWith("note:")) return noteNamed(low.slice(5)) ? noteMentionChip(noteNamed(low.slice(5)), { box: true }) : unseenChip("note", low.slice(5), { box: true });
  if (low.startsWith("group:")) return groupNamed(low.slice(6)) ? groupMentionChip(groupNamed(low.slice(6)), { box: true }) : unseenChip("group", low.slice(6), { box: true });
  if (low.startsWith("task:")) return taskNamed(low.slice(5)) ? taskMentionChip(taskNamed(low.slice(5)), { box: true }) : null;
  if (low.startsWith("ws:")) return wsNamed(low.slice(3)) ? wsMentionChip(wsNamed(low.slice(3)), { box: true }) : null;
  const [pid, wid] = tok.split("/");
  const n = mentioned(pid, wid);
  if (n && !n.gone) return mentionChip(n, { box: true });
  if (wid) return null;
  const a = noteAgents().find((x) => slug(x.name) === low);
  if (a) return noteSayChip(tok, a.name, a.id);
  const s = allRows().find((x) => x.mine !== false && x.label && slug(x.label) === low);
  return s ? noteSayChip(tok, threadName(s), s.agent) : unseenChip("page", low, { box: true });
}
// A suggestion's words, in the color of the agent that suggested them (a person's, plain); who can edit the doc accepts
// or rejects them in its comment.
function noteSuggAttr(sid: string) {
  const x = (noteNow()?.suggestions || []).find((s) => s.id === sid);
  const a = x?.by?.agent;
  const who = x?.by?.user ? (x.by.user === getApp().me?.username ? "You suggested" : `@${x.by.user} suggests`) : `${agentOf(a).name} suggests`;
  return ` contenteditable="false" style="${hueCss(a)}" title="${esc(who)} this${noteRo(noteNow()) ? "" : ": accept or reject it in its comment"}"`;
}
const inlineAs = { chip: noteChip, sugg: noteSuggAttr, tone: (name: string, v: string) => noteTone(name, v), file: (href: string) => docSrc(NE.id!, href) };
function noteBlockHtml(b: EBlock, i: number, n: number) {
  const ro = noteRo(noteNow());
  const g = `<div class="blk-g" contenteditable="false"><button class="blk-add" type="button" data-nb-add="${i}" tabindex="-1" title="Add a block below">${iconHtml("plus")}</button><button class="blk-grip" type="button" draggable="true" data-nb-grip="${i}" tabindex="-1" title="Drag to move it, click for more">${iconHtml("grip")}</button></div>`;
  const say = (md: string) => inlineHtml(md, inlineAs);
  const words = plainBlock(b) ? esc(b.md) : say(b.md);
  const bt = (tag = "div") => `<${tag} class="bt" contenteditable="${!ro}" spellcheck="${plainBlock(b) ? "false" : "true"}" data-ph="${esc(NB_PH[b.t] || "")}">${words}</${tag}>`;
  let inner: string;
  if (b.t === "ul" && b.toggle) inner = `<button class="bm bm--fold" type="button" data-nb-fold="${i}" contenteditable="false" aria-expanded="${opened(b)}" title="${opened(b) ? "Fold what's under it" : "Show what's under it"}">${iconHtml("down")}</button>${bt()}`;
  else if (b.t === "table") inner = tableHtml(b, i, { ro, words: (md) => cellHtml(md, inlineAs) });
  else if (b.t === "file") inner = fileHtml(b, NE.id!, ((f) => (f ? fileSize(f.size) : ""))(noteNow()?.files?.[b.href!.slice("files/".length)]));
  else if (b.t === "ask") inner = `<span class="nb-what" contenteditable="false">Question for an agent</span>${bt("pre")}${ro ? "" : `<button class="btn btn--sm btn--dark nb-qbtn" type="button" data-nb-q="${i}" contenteditable="false">${iconHtml("bot")}Ask</button>`}`;
  else if (b.t === "img") inner = imgHtml(b, i, { ro, id: NE.id, pics: notePic });
  else if (b.t === "toc") inner = tocHtml(NE.blocks, say);
  else if (b.t === "fn") inner = `<span class="bm" contenteditable="false">${esc(b.label || "1")}</span>${bt()}`;
  else if (b.t === "choices") inner = `<span class="nb-what" contenteditable="false">Choices</span>${bt("pre")}`;
  else if (b.t === "ul") inner = `<span class="bm" contenteditable="false">•</span>${bt()}`;
  else if (b.t === "ol") inner = `<span class="bm" contenteditable="false">${n}.</span>${bt()}`;
  else if (b.t === "todo") inner = `<button class="tick-box" type="button" data-nb-tick="${i}" contenteditable="false" aria-label="${b.done ? "Not done" : "Done"}">${b.done ? "✓" : ""}</button>${bt()}`;
  else if (b.t === "callout") inner = `<button class="co-em" type="button" data-nb-emoji="${i}" contenteditable="false" title="Change it">${esc(b.emoji || "💡")}</button>${bt()}`;
  else if (drawnBlock(b)) inner = `<div class="nb-drawn" contenteditable="false" data-nb-drawn="${i}"${ro ? "" : ' tabindex="0" role="button" title="Click to change it"'}${drawnAt.has(b.md!) ? ` style="min-height:${drawnAt.get(b.md!)}px"` : ""}></div>${bt("pre")}`;
  else if (b.t === "code") inner = `${bt("pre")}<input class="lang" data-nb-lang="${i}" value="${esc(b.lang || "")}" placeholder="language" spellcheck="false" aria-label="Language"${ro ? " readonly" : ""}>`;
  else if (b.t === "hr") inner = "<hr>";
  else if (b.t === "sub") {
    const sub = noteById(b.href);
    inner = `<a class="nb-sub" href="${noteHref(b.href)}" contenteditable="false">${faceHtml("note", sub || { emoji: "📄" }, "em")}<span>${esc(sub?.title || b.label || "Untitled")}</span></a>`;
  } else if (b.t === "raw") inner = `<div class="nb-raw" contenteditable="false" title="Markdown shows it; change it in Markdown" data-raw="${i}"></div>`;
  else inner = bt();
  return `<div class="blk blk--${b.t}${b.done ? " is-done" : ""}${folded(i) ? " is-folded" : ""}${drawnBlock(b) ? ` blk--drawn${unlay(b.md).trim() ? "" : " is-editing"}` : ""}" data-i="${i}"${b.depth ? ` style="--depth:${b.depth}"` : b.at && setBlock(b) ? ` style="text-align:${b.at}"` : ""}>${g}${inner}${noteAskBar(b)}${noteMetBar(b, i)}</div>`;
}
// Under a block two changes met in, until someone's looked at it: what was left out of it, and OK. Not when a suggestion
// in it says what was.
const metKey = (b: EBlock) => joinBlocks([plain(b)]).trimEnd();
function noteMetBar(b: EBlock, i: number) {
  const n = noteNow();
  if (openSugg(n).some((s) => s.met && b.md?.includes(`\u0001${s.id}\u0002`))) return "";
  const m = n?.met?.length && !noteRo(n) ? n.met.find((x) => x.md === metKey(b)) : null;
  return m ? `<div class="nb-met" contenteditable="false">${iconHtml("history")}<span>Two changes met here</span>${m.left ? `<button type="button" data-nb-left="${esc(m.left)}">See what was left out</button>` : ""}<button type="button" data-nb-met="${i}">OK</button></div>` : "";
}
// A picture from the web is read through agentbook, as in any markdown here, so its site never learns who's looking.
const notePic = (url: string) => `/api/notes/${encodeURIComponent(NE.id)}/pic?url=${encodeURIComponent(url)}`;
// A choice's colour, as the doc's choices say it.
let tones: ReturnType<typeof choicesOf> = {};
const noteTone = (name: string, v: string) => tones[name]?.find((c) => c.text === v)?.color || "";
// Toggles folded open, by their words: yours alone, until you leave the doc. What's under a closed one isn't drawn.
const openToggles = new Set<string>();
const toggleKey = (b: EBlock) => `${NE.id}:${unlay(b.md)}`;
const opened = (b: EBlock) => openToggles.has(toggleKey(b));
function folded(i: number): boolean {
  let d = NE.blocks[i]?.depth || 0;
  if (!LISTS.includes(NE.blocks[i]?.t)) return false;
  for (let j = i - 1; j >= 0 && d > 0 && LISTS.includes(NE.blocks[j].t); j--) {
    const b = NE.blocks[j];
    if ((b.depth || 0) >= d) continue;
    d = b.depth || 0;
    if (b.toggle && !opened(b)) return true;
  }
  return false;
}
const LISTS = ["ul", "ol", "todo"];
// Under a line you @'d an agent in, while the cursor's in it: what sends it. On a phone, the button is the way.
const noteAskBar = (b: EBlock) =>
  b.ask
    ? `<div class="nb-ask" contenteditable="false" style="${hueCss(b.ask.agent)}"><button class="btn btn--sm btn--dark" type="button" data-nb-ask title="Ask ${esc(b.ask.name)} about this line, to work at this spot (Enter)">${avatarHtml(b.ask.agent, "av--xs")}Ask ${esc(b.ask.name)}<kbd>↵</kbd></button><button class="icon-btn" type="button" data-nb-ask-off title="Leave it as a mention (Esc)" aria-label="Leave it as a mention">${iconHtml("x")}</button></div>`
    : "";
const noteBt = (i: number) => docOf()?.querySelector<HTMLElement>(`.blk[data-i="${i}"] .bt`) || null;

// A table, a picture or anything else a block can't edit, drawn as markdown draws it (each its own small React root,
// as the words around it are the editor's).
let raws: Root[] = [];
function rawsOff() {
  const old = raws;
  raws = [];
  setTimeout(() => old.forEach((r) => r.unmount()));
}
function rawsOn(doc: HTMLElement) {
  for (const el of $$(".nb-raw[data-raw]", doc)) {
    const r = createRoot(el);
    r.render(createElement(Markdown, { text: NE.blocks[Number(el.dataset.raw)]?.md || "" }));
    raws.push(r);
  }
}
// Formulas and diagrams, each drawn in its block (a React root of its own, as above) and, in a line, in its chip. How tall
// each was is kept, so one drawn again doesn't move what's under it while it is.
const drawnAt = new Map<string, number>();
const drawnRoots = new Map<HTMLElement, Root>();
const drawnOf = new WeakMap<HTMLElement, string>(); // what each shows
const drawnKey = (b: EBlock) => `${b.lang} ${unlay(b.md).trim()}`;
function drawnOn(doc: HTMLElement) {
  // The doc was drawn again around them: one that says the same as before goes back in as it was.
  const old = [...drawnRoots.keys()].filter((el) => !el.isConnected);
  for (const el of $$("[data-nb-drawn]", doc)) {
    const b = NE.blocks[Number(el.dataset.nbDrawn)];
    const i = b ? old.findIndex((x) => drawnOf.get(x) === drawnKey(b)) : -1;
    if (i < 0) {
      drawBlock(el);
      continue;
    }
    const [had] = old.splice(i, 1);
    had.dataset.nbDrawn = el.dataset.nbDrawn;
    el.replaceWith(had);
  }
  for (const el of old) {
    const root = drawnRoots.get(el)!;
    drawnRoots.delete(el);
    setTimeout(() => root.unmount());
  }
  for (const el of $$(".tex[data-tex]", doc)) drawTex(el);
}
function drawBlock(el: HTMLElement) {
  const b = NE.blocks[Number(el.dataset.nbDrawn)];
  if (!b) return;
  const src = unlay(b.md).trim();
  const root = drawnRoots.get(el) || createRoot(el);
  drawnRoots.set(el, root);
  drawnOf.set(el, drawnKey(b));
  root.render(!src ? null : /^mermaid$/i.test(b.lang || "") ? createElement(Mermaid, { src }) : createElement(Tex, { src }));
  setTimeout(() => {
    if (!el.isConnected || !src) return;
    el.style.minHeight = "";
    const h = el.offsetHeight;
    if (h > 10) drawnAt.set(b.md!, h);
    noteLayout();
  }, 700);
}
const texDrawn = new Map<string, string>();
function drawTex(el: HTMLElement) {
  const src = el.dataset.tex!;
  const had = texDrawn.get(src);
  if (had) return void (el.innerHTML = had);
  void texHtml(src, false).then(({ html, error }) => {
    if (el.dataset.tex !== src) return;
    el.classList.toggle("is-wrong", !!error);
    el.title = error || "";
    if (!html) return;
    texDrawn.set(src, html);
    el.innerHTML = html;
  });
}
// Its source open, to change: what's drawn over it follows as it's typed.
function drawnOpen(i: number) {
  const blk = docOf()?.querySelector<HTMLElement>(`.blk--drawn[data-i="${i}"]`);
  if (!blk || noteRo(noteNow())) return;
  blk.classList.add("is-editing");
  const bt = blk.querySelector<HTMLElement>(".bt")!;
  if (document.activeElement !== bt) {
    bt.focus({ preventScroll: true });
    caretToEnd(bt);
  }
}
let drawSoon: ReturnType<typeof setTimeout>;

// Markdown as HTML, for what a copy puts on the clipboard.
function mdHtml(text: string): string {
  const div = document.createElement("div");
  const r = createRoot(div);
  try {
    flushSync(() => r.render(createElement(Markdown, { text })));
    return div.innerHTML;
  } catch {
    return "";
  } finally {
    setTimeout(() => r.unmount());
  }
}

// The note drawn again, from its blocks (or its markdown, in Markdown), the cursor where it was or where asked.
export function noteDocDraw({ focus = null }: { focus?: { i: number; off: number | "end" | "start" } | null } = {}) {
  const doc = docOf();
  if (!doc) return;
  const fold = focus ? null : NE.fold;
  NE.fold = null;
  const caret = fold ? null : focus || noteCaret();
  noteCrossOff();
  NE.drawn = true;
  rawsOff();
  const n = noteNow();
  if (getNote().md) {
    doc.innerHTML = `<textarea class="md-src" data-note-src spellcheck="false" aria-label="Markdown"${noteRo(n) ? " readonly" : ""}>${esc(noteText())}</textarea><p class="md-hint">The doc as it's kept, and as agents read it.${noteRo(n) ? "" : " Change it here, then Markdown again for the blocks."}${openSugg(n).length ? ` Suggestions aren't in it until you accept them.` : ""}</p>`;
    doc.classList.remove("is-empty");
    return;
  }
  if (!NE.blocks.length) NE.blocks = [{ t: "p", md: "" }];
  let k = 0;
  tones = choicesOf(NE.blocks);
  const html = NE.blocks.map((b, i) => ((k = b.t === "ol" ? k + 1 : 0), noteBlockHtml(b, i, k)));
  // The block you're typing in stays as it is when nobody else changed it, so what's half typed there, and ⌘Z, do too.
  const still = fold?.at && fold.to >= 0 && !fold.fresh.has(fold.to) && !NE.blocks[fold.to].md?.includes("\u0001") && !fold.at.blk.querySelector("ins, del") ? { i: fold.to, el: fold.at.blk } : null;
  drawBlocks(doc, html, still);
  doc.classList.toggle("is-empty", NE.blocks.length === 1 && !NE.blocks[0].md);
  rawsOn(doc);
  drawnOn(doc);
  figuresOn(doc);
  noteAnchor();
  noteDecorate();
  if (caret) noteFocus(caret.i, caret.off);
  if (fold?.at && fold.to >= 0) noteSpotBack(fold.at, fold.to);
  for (const i of fold?.fresh || []) doc.querySelector(`.blk[data-i="${i}"]`)?.classList.add("is-in");
  requestAnimationFrame(noteLayout);
}
// The blocks, drawn. A figure's frame starts over when it's taken out and put back, so a figure that's still there, in
// the same order, stays where it is, and the rest is drawn around it. So does the block you're in (`still`).
const figKey = (b: EBlock) => (staysPut(b) ? [b.src, b.width || "", b.at || ""].join(" ") : "");
const figOf = new WeakMap<Element, string>();
const NUMBERED = ["add", "grip", "size", "tick", "fold", "emoji", "lang", "drawn", "q", "met"].map((x) => `nb-${x}`).concat("ncap", "tb-row", "tb-col");
function drawBlocks(doc: HTMLElement, html: string[], still: { i: number; el: HTMLElement } | null = null) {
  const rows = [...doc.children] as HTMLElement[];
  const mid = still ? rows.indexOf(still.el) : -1;
  const old = rows.filter((el) => figOf.has(el) && el !== still?.el);
  const kept = new Map<number, HTMLElement>();
  let at = 0;
  NE.blocks.forEach((b, i) => {
    if (still && mid >= 0 && i === still.i) return void kept.set(i, still.el);
    const key = figKey(b);
    const there = (el: HTMLElement) => mid < 0 || rows.indexOf(el) < mid === i < still!.i;
    const j = key ? old.findIndex((el, x) => x >= at && figOf.get(el) === key && there(el)) : -1;
    if (j < 0) return;
    kept.set(i, old[j]);
    at = j + 1;
  });
  if (!kept.size) doc.innerHTML = html.join("");
  else {
    const stay = new Set(kept.values());
    for (const el of [...doc.childNodes]) if (!stay.has(el as HTMLElement)) el.remove();
    const all = document.createElement("template");
    all.innerHTML = html.join("");
    const made = [...all.content.children] as HTMLElement[];
    let next: ChildNode | null = doc.firstChild;
    made.forEach((el, i) => {
      const was = kept.get(i);
      if (!was) return void doc.insertBefore(el, next);
      was.dataset.i = String(i);
      for (const k of NUMBERED) for (const x of was.querySelectorAll(`[data-${k}]`)) x.setAttribute(`data-${k}`, String(i));
      if (was === still?.el) {
        was.className = el.className;
        const [bm, to] = [was, el].map((x) => x.querySelector(":scope > span.bm"));
        if (bm && to && bm.textContent !== to.textContent) bm.textContent = to.textContent;
        was.querySelector(":scope > .nb-met")?.remove();
        was.append(...el.querySelectorAll(":scope > .nb-met"));
      }
      const cap = was.querySelector<HTMLElement>(".ncap");
      if (cap && cap.textContent !== (NE.blocks[i].alt || "")) cap.textContent = NE.blocks[i].alt || "";
      next = was.nextSibling;
    });
  }
  for (const el of doc.children) {
    const key = figKey(NE.blocks[Number((el as HTMLElement).dataset.i)] || { t: "" });
    if (key) figOf.set(el, key);
  }
}
// Each figure's frame, put in its place once what it keeps in this browser is read: it's a live block (lib/live-frames.ts),
// whose state is the doc's, and a question it asks is a comment beside it. In someone else's doc, a browser that can't
// keep a figure from sending out what you type asks first, once for the doc (lib/open-theirs.ts).
const figuresOff = new Map<HTMLIFrameElement, () => void>();
function figuresOn(doc: HTMLElement) {
  for (const [f, off] of figuresOff) {
    if (f.isConnected) continue;
    off();
    figuresOff.delete(f);
  }
  const id = NE.id!;
  const theirs = theirsOn("note", noteNow());
  if (theirs && !mayOpen(theirs)) {
    for (const slot of $$("div.nb-fig[data-fig]", doc)) {
      slot.classList.add("ask-open");
      slot.innerHTML = `<p>${esc(askWords(navigator.userAgent, noteNow()?.owner_name, "figure"))}</p><button class="btn btn--sm btn--dark" type="button">Open</button>`;
      slot.querySelector("button")!.onclick = () => {
        openTheirs(theirs);
        figuresOn(doc);
      };
    }
    return;
  }
  for (const slot of $$("div.nb-fig[data-fig]", doc)) {
    const file = slot.dataset.fig!;
    const key = figureKey(id, file);
    void readKept(key).then((name) => {
      if (!slot.isConnected || NE.id !== id) return;
      const f = document.createElement("iframe");
      f.className = "nb-fig";
      f.setAttribute("sandbox", "allow-scripts");
      f.setAttribute("scrolling", "no");
      f.name = name;
      f.title = slot.dataset.title || "Figure";
      f.style.height = slot.style.height;
      f.src = themed(`/api/notes/${encodeURIComponent(id)}/files/${encodeURIComponent(file)}`);
      const ro = noteRo(noteNow());
      const off = liveFrame(f, {
        key,
        stores: true,
        state: () => noteNow()?.states?.[file],
        stateUrl: ro ? null : `/api/notes/${encodeURIComponent(id)}/state/${encodeURIComponent(file)}`,
        size: () => requestAnimationFrame(noteLayout),
        hear: (m, at) => {
          if (m.type === "query") answerFrame(at, m, { error: "A doc's figure has no routine to ask." });
          if (m.type === "ask") noteAskAbout(Number(at.closest<HTMLElement>(".blk")?.dataset.i), String(m.text || "").trim().slice(0, 4000));
        },
      });
      figuresOff.set(f, off);
      slot.replaceWith(f);
    });
  }
}
// Where the cursor is in the note: which block, and how far into its words.
function noteCaret(): { i: number; off: number } | null {
  const bt = elOf(document.activeElement)?.closest<HTMLElement>(".bt");
  return bt && docOf()?.contains(bt) ? { i: Number(bt.closest<HTMLElement>(".blk").dataset.i), off: caretOff(bt) } : null;
}
function caretOff(el: HTMLElement) {
  const s = getSelection();
  if (!s.rangeCount || !el.contains(s.anchorNode)) return 0;
  const r = s.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}
function rangeAt(el: HTMLElement, from: number, to = from) {
  const r = document.createRange();
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Text;
  let pos = 0;
  let set = false;
  while ((n = w.nextNode() as Text)) {
    if (!set && from <= pos + n.length) {
      r.setStart(n, from - pos);
      set = true;
    }
    if (set && to <= pos + n.length) {
      r.setEnd(n, to - pos);
      return r;
    }
    pos += n.length;
  }
  if (!set) r.setStart(el, el.childNodes.length);
  r.setEnd(el, el.childNodes.length);
  return r;
}
const caretToEnd = (el: HTMLElement) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
};
// The cursor into a block: "end", "start", or a number of characters in.
export function noteFocus(i: number, where: number | "end" | "start" = "end") {
  const el = noteBt(i);
  if (!el) return;
  el.closest(".blk--drawn")?.classList.add("is-editing");
  el.focus({ preventScroll: true });
  const off = where === "end" ? el.textContent.length : where === "start" ? 0 : where;
  const r = rangeAt(el, off);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  const box = el.getBoundingClientRect();
  if (box.bottom > innerHeight - 40 || box.top < 70) el.scrollIntoView({ block: "center" });
}
function noteSync(i: number, bt = noteBt(i)) {
  const b = NE.blocks[i];
  if (!b || !bt) return;
  if (bt.innerHTML === "<br>") bt.innerHTML = "";
  b.md = plainBlock(b) ? bt.textContent : inlineMd(bt);
}
// A table's cell, read back into its block.
function cellSync(tc: HTMLElement) {
  const b = NE.blocks[Number(tc.closest<HTMLElement>(".blk").dataset.i)];
  const r = Number(tc.dataset.r);
  if (tc.innerHTML === "<br>") tc.innerHTML = "";
  if (b?.rows?.[r]) b.rows[r][Number(tc.dataset.c)] = inlineMd(tc);
}
const noteSyncAll = () => {
  NE.blocks.forEach((b, i) => textBlock(b) && noteSync(i));
  for (const tc of $$(".tc", docOf() || document.createElement("div"))) cellSync(tc);
};
// A block changed shape (split, joined, moved, made another kind): the note again, saved, the cursor where asked.
function noteReshape(focus?: { i: number; off: number | "end" | "start" }) {
  noteDirty();
  noteDocDraw({ focus: focus || { i: 0, off: 0 } });
}
function noteTurn(i: number, t: string) {
  const b = NE.blocks[i];
  noteSync(i);
  if (t === "hr") {
    if (b.md) NE.blocks.splice(i + 1, 0, { t: "hr" }, { t: "p", md: "" });
    else NE.blocks.splice(i, 1, { t: "hr" }, { t: "p", md: "" });
    return noteReshape({ i: b.md ? i + 2 : i + 1, off: 0 });
  }
  if (t === "sub") return void noteSubNote(i);
  if (["table", "toc", "choices"].includes(t)) {
    const made: EBlock = t === "table" ? { t, rows: [["", "", ""], ["", "", ""], ["", "", ""]] } : t === "choices" ? { t, md: "Status: To do | Doing:blue | Done:green" } : { t };
    if (b.md) NE.blocks.splice(++i, 0, made);
    else NE.blocks.splice(i, 1, made);
    if (!NE.blocks[i + 1]) NE.blocks.push({ t: "p", md: "" });
    noteReshape(t === "choices" ? { i, off: "end" } : { i: i + 1, off: 0 });
    if (t === "table") cellFocus(i, 0, 0);
    return;
  }
  if (t === "img" || t === "file") return notePickFiles(i, t === "img");
  if (t === "math" || t === "mermaid") {
    const made: EBlock = { t: "code", lang: t, md: t === "mermaid" ? "flowchart LR\n  A[Start] --> B[Next]" : "" };
    if (b.md) NE.blocks.splice(++i, 0, made);
    else NE.blocks.splice(i, 1, made);
    if (!NE.blocks[i + 1]) NE.blocks.push({ t: "p", md: "" });
    return noteReshape({ i, off: "end" });
  }
  if (t === "date") return noteInsert(i, `[[${new Date().toLocaleDateString("sv")}]]`);
  if (t === "choice") {
    const [name, list] = Object.entries(tones)[0] || ["Status", [{ text: "To do" }]];
    return noteInsert(i, `[[${name}: ${list[0].text}]]`);
  }
  if (t === "toggle") {
    Object.assign(b, { t: "ul", toggle: true });
    openToggles.add(toggleKey(b));
    return noteReshape({ i, off: "end" });
  }
  delete b.toggle;
  Object.assign(b, { t, ...(t === "fn" ? { label: b.label || String(Math.max(0, ...NE.blocks.filter((x) => x.t === "fn").map((x) => Number(x.label) || 0)) + 1) } : {}), ...(t === "todo" ? { done: false } : {}), ...(t === "callout" ? { emoji: b.emoji || "💡" } : {}), ...(t === "code" ? { lang: b.lang || "", md: unlay(b.md) } : {}) });
  if (!["ul", "ol", "todo"].includes(t)) delete b.depth;
  noteReshape({ i, off: "end" });
}
// A note inside this one: made now, linked here, and opened from the link.
async function noteSubNote(i: number) {
  const r = await post("/api/notes", { title: "Untitled", parent: NE.id });
  if (!r.ok) return;
  const b = NE.blocks[i];
  const link = { t: "sub", href: r.data.id, label: "Untitled" };
  if (b && textBlock(b) && !b.md) NE.blocks.splice(i, 1, link);
  else NE.blocks.splice(i + 1, 0, link);
  noteReshape({ i: Math.min(i + 1, NE.blocks.length - 1), off: 0 });
  toast("Made a doc inside this one.", { label: "Open it", run: () => (location.hash = noteHref(r.data.id)) });
}

// Words put at the end of a block (a date, a choice), the cursor after them.
function noteInsert(i: number, md: string) {
  const b = NE.blocks[i];
  b.md = `${b.md || ""}${b.md && !/\s$/.test(b.md) ? " " : ""}${md} `;
  noteReshape({ i, off: "end" });
}

/* ---------- tables ---------- */

const cellAt = (i: number, r: number, c: number) => docOf()?.querySelector<HTMLElement>(`.blk[data-i="${i}"] .tc[data-r="${r}"][data-c="${c}"]`) || null;
function cellFocus(i: number, r: number, c: number) {
  const tc = cellAt(i, r, c);
  if (!tc) return;
  tc.focus({ preventScroll: true });
  caretToEnd(tc);
}
// The cell the cursor was last in, which a table's menu acts on.
let cell: { i: number; r: number; c: number } | null = null;
const cellOf = (tc: HTMLElement) => ({ i: Number(tc.closest<HTMLElement>(".blk").dataset.i), r: Number(tc.dataset.r), c: Number(tc.dataset.c) });
// What's kept by cell ("row,column") when rows or columns come and go: `to` says where each row or column is now, or
// null for one that's gone.
const movedKeys = <T,>(o: Record<string, T> | undefined, row: (r: number) => number | null, col: (c: number) => number | null) => {
  const out = Object.fromEntries(
    Object.entries(o || {})
      .map(([k, v]) => [k.split(",").map(Number), v] as const)
      .map(([[r, c], v]) => [row(r), col(c), v] as const)
      .filter(([r, c]) => r != null && c != null)
      .map(([r, c, v]) => [`${r},${c}`, v]),
  );
  return Object.keys(out).length ? out : undefined;
};
const same = (x: number) => x;
// A table's rows or columns changed: at `at`, one added (`n` 1) or taken out (-1). One whose cells span others loses
// its spans when they'd no longer fit.
export function tableChange(b: Block, what: "row" | "col", at: number, n: 1 | -1) {
  const to = (x: number) => (n === 1 ? (x >= at ? x + 1 : x) : x === at ? null : x > at ? x - 1 : x);
  const cols = b.rows[0].length;
  if (what === "row") b.rows.splice(at, n === 1 ? 0 : 1, ...(n === 1 ? [Array<string>(cols).fill("")] : []));
  else {
    for (const r of b.rows) r.splice(at, n === 1 ? 0 : 1, ...(n === 1 ? [""] : []));
    if (b.align) b.align.splice(at, n === 1 ? 0 : 1, ...(n === 1 ? ["" as const] : []));
    if (b.widths) b.widths.splice(at, n === 1 ? 0 : 1, ...(n === 1 ? [0] : []));
  }
  b.fills = movedKeys(b.fills, what === "row" ? to : same, what === "col" ? to : same);
  b.spans = movedKeys(b.spans, what === "row" ? to : same, what === "col" ? to : same);
  for (const [k, [w, h]] of Object.entries(b.spans || {})) {
    const [r, c] = k.split(",").map(Number);
    if (r + h > b.rows.length || c + w > b.rows[0].length) delete b.spans[k];
  }
}
function tableDo(i: number, what: "row" | "col", at: number, n: 1 | -1) {
  noteSyncAll();
  const b = NE.blocks[i];
  if (n === -1 && (what === "row" ? b.rows.length : b.rows[0].length) < 2) {
    NE.blocks.splice(i, 1);
    return noteReshape({ i: Math.max(0, i - 1), off: "end" });
  }
  tableChange(b, what, at, n);
  noteReshape({ i, off: 0 });
  const r = what === "row" ? Math.min(at, b.rows.length - 1) : cell?.i === i ? Math.min(cell.r, b.rows.length - 1) : 0;
  const c = what === "col" ? Math.min(at, b.rows[0].length - 1) : what === "row" && n === 1 ? 0 : cell?.i === i ? Math.min(cell.c, b.rows[0].length - 1) : 0;
  cellFocus(i, r, c);
}
// In a cell: Tab and Enter go on to the next one (past the last, a new row), Shift goes back, ↑ and ↓ to the row above
// or below, and out of the table past its ends.
function cellKey(e: KeyboardEvent, tc: HTMLElement) {
  const { i, r, c } = cellOf(tc);
  const b = NE.blocks[i];
  const cols = b.rows[0].length;
  const cmd = e.metaKey || e.ctrlKey;
  if (cmd && e.key.toLowerCase() === "s") {
    e.preventDefault();
    return void noteSave();
  }
  if (cmd && e.shiftKey && e.key.toLowerCase() === "m") {
    e.preventDefault();
    return noteCommentSel();
  }
  if (e.key === "Enter" && e.shiftKey) {
    e.preventDefault();
    if (cellLine(tc)) return;
    return void document.execCommand("insertLineBreak");
  }
  // Back at the start of a list's line: it's a line of words again.
  if (e.key === "Backspace" && getSelection()?.isCollapsed) {
    const line = elOf(getSelection()!.anchorNode)?.closest<HTMLElement>(".cl[data-l]");
    if (line && tc.contains(line) && caretOff(line) === 0) {
      e.preventDefault();
      cellPlain(line);
      cellSync(tc);
      return noteDirty();
    }
  }
  if ((e.key === "Tab" || e.key === "Enter") && !e.isComposing) {
    e.preventDefault();
    const step = e.key === "Enter" ? cols : e.shiftKey ? -1 : 1;
    let at = r * cols + c + step;
    if (at < 0) return;
    if (at >= b.rows.length * cols) return tableDo(i, "row", b.rows.length, 1);
    while (at > 0 && at < b.rows.length * cols && !cellAt(i, Math.floor(at / cols), at % cols)) at += Math.sign(step);
    return cellFocus(i, Math.floor(at / cols), at % cols);
  }
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const up = e.key === "ArrowUp";
    const sel = getSelection();
    const line = sel.rangeCount ? sel.getRangeAt(0).getClientRects()[0] : null;
    const box = tc.getBoundingClientRect();
    if (line && (up ? line.top - box.top > 14 : box.bottom - line.bottom > 14)) return;
    e.preventDefault();
    const next = r + (up ? -1 : 1);
    if (cellAt(i, next, c)) return cellFocus(i, next, c);
    let j = i + (up ? -1 : 1);
    while (NE.blocks[j] && !textBlock(NE.blocks[j])) j += up ? -1 : 1;
    if (NE.blocks[j]) noteFocus(j, up ? "end" : "start");
  }
}
const cellPlain = (line: HTMLElement) => {
  line.className = "cl";
  delete line.dataset.l;
  delete line.dataset.n;
  line.removeAttribute("style");
};
// A new line in a cell's list is the next of it; on an empty one, the list ends.
function cellLine(tc: HTMLElement): boolean {
  const sel = getSelection();
  const line = elOf(sel?.anchorNode || null)?.closest<HTMLElement>(".cl");
  if (!sel?.rangeCount || !line || !tc.contains(line)) return false;
  if (line.dataset.l && !line.textContent!.trim()) cellPlain(line);
  else {
    const r = sel.getRangeAt(0);
    r.deleteContents();
    r.setEnd(line, line.childNodes.length);
    const next = line.cloneNode(false) as HTMLElement;
    next.append(r.extractContents());
    if (next.dataset.l?.includes("[x]")) Object.assign(next.dataset, { l: next.dataset.l.replace("[x]", "[ ]"), n: "" });
    next.classList.remove("is-done");
    if (/^\d/.test(next.dataset.n || "")) next.dataset.n = `${Number.parseInt(next.dataset.n!, 10) + 1}.`;
    for (const x of [line, next]) if (!x.textContent) x.innerHTML = "<br>";
    line.after(next);
    sel.collapse(next, 0);
  }
  cellSync(tc);
  noteDirty();
  requestAnimationFrame(noteLayout);
  return true;
}
// Out of a cell: what was typed as a list is drawn as one.
function cellDraw(tc: HTMLElement) {
  const { i, r, c } = cellOf(tc);
  const md = NE.blocks[i]?.rows?.[r]?.[c];
  if (md == null || tc.querySelector(".cl") || !/^\s*(- |\d+[.)] |```)/m.test(md)) return;
  tc.innerHTML = cellHtml(md, inlineAs);
  for (const el of $$(".tex[data-tex]", tc)) drawTex(el);
  noteAnchor();
}
// Rows pasted in a cell (from a sheet, its cells apart by tabs) fill the cells from there, the table growing to hold
// them; anything else goes in the cell as words.
function cellPaste(e: ClipboardEvent, tc: HTMLElement) {
  const text = clipText(e.clipboardData);
  if (!text) return;
  e.preventDefault();
  const grid = text.replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
  if (grid.length < 2 && grid[0].length < 2) return void document.execCommand("insertText", false, text);
  noteSyncAll();
  const { i, r, c } = cellOf(tc);
  const b = NE.blocks[i];
  while (b.rows.length < r + grid.length) tableChange(b, "row", b.rows.length, 1);
  while (b.rows[0].length < c + Math.max(...grid.map((g) => g.length))) tableChange(b, "col", b.rows[0].length, 1);
  grid.forEach((g, y) => g.forEach((v, x) => (b.rows[r + y][c + x] = v.trim())));
  noteReshape({ i, off: 0 });
  cellFocus(i, r, c);
}

/* ---------- pictures ---------- */

// Files put in the doc after block `i` (in its place, when it's empty): each goes up as a file of the doc's, and shows as
// what it is: a picture, a figure (an .html file), a video or a sound, or a file to save.
const SHOWS = /\.(png|jpe?g|gif|webp|svg|html?|mp4|webm|mov|m4v|mp3|m4a|wav|ogg|aac)$/i;
async function noteFiles(files: File[], i: number) {
  const pics = files.slice(0, 20);
  if (!pics.length) return;
  const id = NE.id;
  noteSyncAll();
  const here = NE.blocks[i];
  let at = here && textBlock(here) && !here.md ? i : i + 1;
  for (const f of pics) {
    if (f.size > NOTE_FILE_MAX) {
      toast(`${f.name} is over the ${fileSize(NOTE_FILE_MAX)} a file in a doc may be.`);
      continue;
    }
    const r = await fetch(`/api/notes/${encodeURIComponent(id)}/files?name=${encodeURIComponent(f.name || "picture.png")}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f })
      .then(async (x) => ({ ok: x.ok, data: await x.json() }))
      .catch(() => null);
    if (!r?.ok) {
      toast(r?.data?.error || `${f.name} didn't go up.`);
      continue;
    }
    if (NE.id !== id) return;
    const b: EBlock = SHOWS.test(r.data.path) ? { t: "img", src: r.data.path, alt: "" } : { t: "file", href: r.data.path, label: f.name };
    if (at === i && here) NE.blocks.splice(i, 1, b);
    else NE.blocks.splice(at, 0, b);
    at = Math.max(at, i) + 1;
  }
  if (!NE.blocks[at]) NE.blocks.push({ t: "p", md: "" });
  noteReshape({ i: at, off: 0 });
}
function notePickFiles(i: number, pics: boolean) {
  const input = document.createElement("input");
  Object.assign(input, { type: "file", ...(pics ? { accept: "image/*" } : {}), multiple: true });
  input.addEventListener("change", () => void noteFiles([...(input.files || [])], i));
  input.click();
}
const picsIn = (d: DataTransfer | null) => [...(d?.files || [])].filter((f) => f.type.startsWith("image/"));
const filesIn = (d: DataTransfer | null) => [...(d?.files || [])].filter((f) => f.size);

const NB_SHORT: [RegExp, string][] = [
  [/^###\s$/, "h3"],
  [/^##\s$/, "h2"],
  [/^#\s$/, "h1"],
  [/^[-*]\s$/, "ul"],
  [/^1[.)]\s$/, "ol"],
  [/^\[\s?\]\s$/, "todo"],
  [/^>\s$/, "quote"],
  [/^```$/, "code"],
  [/^---$/, "hr"],
  [/^>>\s$/, "toggle"],
];
function noteShortcut(i: number, bt: HTMLElement) {
  const before = bt.textContent.slice(0, caretOff(bt)).replace(/\s/g, " ");
  const hit = NB_SHORT.find(([re]) => re.test(before));
  if (!hit || hit[1] === NE.blocks[i].t || plainBlock(NE.blocks[i])) return false;
  rangeAt(bt, 0, before.length).deleteContents();
  noteTurn(i, hit[1]);
  return true;
}
function noteKeyBlock(e: KeyboardEvent, bt: HTMLElement) {
  const i = Number(bt.closest<HTMLElement>(".blk").dataset.i);
  const b = NE.blocks[i];
  const sel = getSelection();
  // A line an agent was just @'d in: Enter sends it and goes on to the next line, Esc leaves it as a mention.
  if (b.ask && e.key === "Escape") {
    e.preventDefault();
    return noteAskOff(i);
  }
  if (b.ask && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    return noteAskNext(i);
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    return void noteSave();
  }
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "m") {
    e.preventDefault();
    return noteCommentSel();
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && NE.undo) {
    e.preventDefault();
    return noteCrossUndo();
  }
  // Select all takes the block's words, and then, as they're already selected, the note's.
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && sel.toString().trim() === bt.textContent.trim()) {
    e.preventDefault();
    return noteCrossAll();
  }
  if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !e.metaKey && !e.altKey && noteCrossKey(e, bt)) return;
  if (e.key === "Tab" && ["ul", "ol", "todo"].includes(b.t)) {
    e.preventDefault();
    noteSync(i);
    b.depth = Math.max(0, Math.min(3, (b.depth || 0) + (e.shiftKey ? -1 : 1)));
    return noteReshape({ i, off: caretOff(bt) });
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    if (plainBlock(b) && !(e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      return void document.execCommand("insertText", false, "\n");
    }
    e.preventDefault();
    noteSync(i);
    // Enter in an empty list item ends the list.
    if (["ul", "ol", "todo", "quote"].includes(b.t) && !bt.textContent.trim()) {
      Object.assign(b, { t: "p" });
      delete b.depth;
      return noteReshape({ i, off: 0 });
    }
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const tail = document.createRange();
    tail.selectNodeContents(bt);
    tail.setStart(r.startContainer, r.startOffset);
    const box = document.createElement("div");
    box.append(tail.extractContents());
    noteSync(i);
    const next: EBlock = { t: ["ul", "ol", "todo"].includes(b.t) ? b.t : "p", md: plainBlock(b) ? box.textContent : inlineMd(box), ...(b.depth ? { depth: b.depth } : {}) };
    // Enter at a heading's start pushes it down, rather than splitting it.
    if (/^h\d$/.test(b.t) && !b.md && next.md) {
      Object.assign(next, { t: b.t });
      b.t = "p";
    }
    NE.blocks.splice(i + 1, 0, next);
    return noteReshape({ i: i + 1, off: 0 });
  }
  if (e.key === "Backspace" && sel.isCollapsed && caretOff(bt) === 0) {
    e.preventDefault();
    noteSync(i);
    if (b.t !== "p") {
      if ((b.depth || 0) > 0) b.depth--;
      else {
        b.t = "p";
        delete b.depth;
      }
      return noteReshape({ i, off: 0 });
    }
    const prev = NE.blocks[i - 1];
    if (!prev) return;
    if (!textBlock(prev)) {
      NE.blocks.splice(i - 1, 1);
      return noteReshape({ i: i - 1, off: 0 });
    }
    const at = noteBt(i - 1)?.textContent.length || 0;
    prev.md = (prev.md || "") + (b.md || "");
    NE.blocks.splice(i, 1);
    return noteReshape({ i: i - 1, off: at });
  }
  if ((e.key === "ArrowUp" || e.key === "ArrowDown") && sel.isCollapsed && !e.shiftKey) {
    const r = sel.getRangeAt(0).getClientRects()[0] || bt.getBoundingClientRect();
    const box = bt.getBoundingClientRect();
    const up = e.key === "ArrowUp";
    if (up ? r.top - box.top > 14 : box.bottom - r.bottom > 14) return;
    let j = i + (up ? -1 : 1);
    while (NE.blocks[j] && !textBlock(NE.blocks[j])) j += up ? -1 : 1;
    if (!NE.blocks[j]) return;
    e.preventDefault();
    noteFocus(j, up ? "end" : "start");
  }
}
// Pasted text comes in plain; lines of it are blocks, as markdown says.
function notePaste(e: ClipboardEvent, bt: HTMLElement) {
  const text = clipText(e.clipboardData);
  if (!text) return;
  e.preventDefault();
  const i = Number(bt.closest<HTMLElement>(".blk").dataset.i);
  // Rows from a sheet, their cells apart by tabs, are a table.
  const rows = text.replace(/\n$/, "").split("\n").map((l) => l.split("\t"));
  if (rows.length > 1 && rows.every((x) => x.length > 1 && x.length === rows[0].length) && !plainBlock(NE.blocks[i])) {
    noteSync(i);
    const b: EBlock = { t: "table", rows };
    if (NE.blocks[i].md) NE.blocks.splice(i + 1, 0, b);
    else NE.blocks.splice(i, 1, b);
    const j = NE.blocks.indexOf(b);
    if (!NE.blocks[j + 1]) NE.blocks.push({ t: "p", md: "" });
    return noteReshape({ i: j + 1, off: 0 });
  }
  if (!text.includes("\n") || plainBlock(NE.blocks[i])) return void document.execCommand("insertText", false, text);
  const r = getSelection().getRangeAt(0);
  r.deleteContents();
  const tail = document.createRange();
  tail.selectNodeContents(bt);
  tail.setStart(r.startContainer, r.startOffset);
  const box = document.createElement("div");
  box.append(tail.extractContents());
  noteSync(i);
  const added: EBlock[] = parseBlocks(text);
  const last = added[added.length - 1];
  const rest = inlineMd(box);
  if (rest) added.push({ t: "p", md: rest });
  NE.blocks.splice(i + 1, 0, ...added);
  if (!NE.blocks[i].md && textBlock(NE.blocks[i])) NE.blocks.splice(i, 1);
  const at = NE.blocks.indexOf(last);
  noteReshape({ i: at, off: "end" });
}

/* ---------- comments: where they are in the words ---------- */

// The note's words, as the page shows them: each block's text, not what a suggestion puts in nor a chip's (but the name
// of an agent @'d in it), a line apiece. Comments are found in it by their words.
function noteSegs() {
  const segs: { node: Text; at: number }[] = [];
  let text = "";
  for (const bt of $$(".bt, .tc", docOf() || document.createElement("div"))) {
    const w = document.createTreeWalker(bt, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest("ins.sg, .fnr, .tex, .mchip:not([data-m])") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let n: Text; (n = w.nextNode() as Text); ) {
      segs.push({ node: n, at: text.length });
      text += n.data;
    }
    text += "\n";
  }
  return { segs, text };
}
// Where each open comment is (its words' place in the note, -1 for none any more), shaded.
export function noteAnchor() {
  const doc = docOf();
  if (!doc || getNote().md) return;
  for (const s of $$(".cm", doc)) {
    const p = s.parentNode;
    s.replaceWith(...s.childNodes);
    p.normalize();
  }
  const pos: Record<string, number> = {};
  for (const c of noteOpen(noteNow())) {
    if (!c.quote) {
      pos[c.id] = 0;
      continue;
    }
    const { segs, text } = noteSegs();
    const at: number[] = [];
    for (let k = text.indexOf(c.quote); k >= 0; k = text.indexOf(c.quote, k + 1)) at.push(k);
    if (!at.length) {
      pos[c.id] = -1;
      continue;
    }
    const from = at[Math.min(c.nth || 0, at.length - 1)];
    pos[c.id] = from;
    noteWrap(segs, from, from + c.quote.length, c.id);
  }
  if (JSON.stringify(pos) !== JSON.stringify(getNote().pos)) setNote({ pos });
}
// The comments' words shaded again (one came in, or went), the cursor kept where it was.
export function noteReanchor() {
  if (NE.cross) return;
  const sel = getSelection();
  const caret = sel.rangeCount && sel.isCollapsed && docOf()?.contains(sel.anchorNode) ? noteCaret() : null;
  noteAnchor();
  if (caret) noteFocus(caret.i, caret.off);
}
// Shade [from, to) of the note's words: each text node in it wrapped apart, so no mark around them is split.
function noteWrap(segs: { node: Text; at: number }[], from: number, to: number, cid: string) {
  for (const s of [...segs].reverse()) {
    const a = Math.max(from, s.at);
    const z = Math.min(to, s.at + s.node.data.length);
    if (a >= z) continue;
    const mid = s.node.splitText(a - s.at);
    mid.splitText(z - a);
    const span = document.createElement("span");
    span.className = "cm";
    span.dataset.c = cid;
    mid.replaceWith(span);
    span.append(mid);
  }
}
// The text of a selection in the note, and where it starts in its words.
function noteRangeText(r: Range) {
  const { segs } = noteSegs();
  let quote = "";
  let at = -1;
  for (const s of segs) {
    if (!r.intersectsNode(s.node)) continue;
    const a = s.node === r.startContainer ? r.startOffset : 0;
    const z = s.node === r.endContainer ? r.endOffset : s.node.data.length;
    if (z <= a) continue;
    if (at < 0) at = s.at + a;
    // a block ends a line, and an empty one is a line too
    else if (quote && s.at > at + quote.length) quote += "\n".repeat(s.at - at - quote.length);
    quote += s.node.data.slice(a, z);
  }
  return { quote, at };
}
// Each comment's words shaded: deeper for the open one and the one the pointer's over, in its agent's colour, yellow
// when its thread asks you something.
export function noteDecorate() {
  const doc = docOf();
  if (!doc) return;
  const { note, active } = getNote();
  const open = noteOpen(note);
  for (const el of $$(".cm", doc)) {
    const c = open.find((x) => x.id === el.dataset.c);
    const a = c ? noteCommentAgent(c) : null;
    el.className = ["cm", a ? "is-agent" : "", c && noteQuestion(c) ? "is-sun" : "", active === el.dataset.c ? "is-on" : "", hover === el.dataset.c ? "is-hover" : ""].filter(Boolean).join(" ");
    if (a) el.setAttribute("style", hueCss(a));
    else el.removeAttribute("style");
  }
}

/* ---------- comments: the column beside the note ---------- */

// Beside its words where there's room (A); else one list under the note, what needs you first (B).
export const noteBeside = () => innerWidth > 860;
// A: each card at the height of its words, pushed down where they'd overlap; the open one exactly at its words, the
// others making room above and below it.
export function noteLayout() {
  const wrap = document.querySelector<HTMLElement>("[data-note-cards]");
  if (!wrap) return;
  const doc = docOf();
  const { pos: at, active } = getNote();
  const top0 = wrap.getBoundingClientRect().top;
  const docTop = (doc?.getBoundingClientRect().top ?? top0) - top0;
  const items = $$(".cc", wrap).map((el) => {
    const a = doc?.querySelector(`.cm[data-c="${CSS.escape(el.dataset.cc)}"]`);
    return { el, want: a ? Math.max(0, a.getBoundingClientRect().top - top0 - 8) : at[el.dataset.cc] === -1 ? null : Math.max(0, docTop), h: el.offsetHeight };
  });
  // One whose words aren't in the note any more goes after the rest.
  const last = Math.max(0, docTop, ...items.filter((it) => it.want != null).map((it) => it.want));
  for (const it of items) if (it.want == null) it.want = last + 1;
  items.sort((x, y) => x.want - y.want);
  const gap = 8;
  const k = items.findIndex((it) => it.el.dataset.cc === active);
  const pos = items.map((it) => it.want);
  if (k >= 0) {
    for (let i = k + 1; i < items.length; i++) pos[i] = Math.max(items[i].want, pos[i - 1] + items[i - 1].h + gap);
    for (let i = k - 1; i >= 0; i--) pos[i] = Math.min(items[i].want, pos[i + 1] - items[i].h - gap);
  }
  for (let i = 0; i < items.length; i++) if (k < 0 || i !== k) pos[i] = Math.max(pos[i], i ? pos[i - 1] + items[i - 1].h + gap : 0, 0);
  items.forEach((it, i) => (it.el.style.top = `${pos[i]}px`));
  wrap.style.height = items.length ? `${pos[items.length - 1] + items[items.length - 1].h}px` : "0";
}

/* ---------- comments: writing them ---------- */

// A comment on what's selected in the note: its words shaded, and its card open with the box ready. @ an agent in the
// box, or in the text itself (noteAsk), to ask it.
export function noteCommentSel() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !docOf()?.contains(sel.anchorNode)) return;
  const { quote, at } = noteRangeText(sel.getRangeAt(0));
  noteCommentOn(quote, at);
}
// Which of the places `quote` is in the note's words the one at `at` is.
function noteNth(quote: string, at: number) {
  const { text } = noteSegs();
  let nth = 0;
  for (let k = text.indexOf(quote); k >= 0 && k < at; k = text.indexOf(quote, k + 1)) nth++;
  return nth;
}
function noteCommentOn(raw: string, at: number) {
  const lead = raw.length - raw.trimStart().length;
  const quote = raw.trim().slice(0, 2000);
  if (!quote) return;
  const nth = noteNth(quote, at + lead);
  noteDropDraft(true);
  const id = noteNewId("c");
  setNote({ draft: { id, note: NE.id, quote, nth, msgs: [], draft: true, at: new Date().toISOString(), by: { user: getApp().me?.username }, launch: null, post: null, resolved: null } });
  getSelection().removeAllRanges();
  noteTb(false);
  noteOpenCard(id);
}
// A question about a block, for an agent: a comment on its words (or on the nearest that has some, for a figure), its box
// filled with an agent to ask and the question, for you to send or change.
export function noteAskAbout(i: number, text: string) {
  const n = noteNow();
  const a = noteAgents().find((x) => x.id === n?.made) || noteAgents().find((x) => takesNotes(x.kind)) || noteAgents()[0];
  if (!n || !noteSays(n)) return void toast("Only the people who can comment on this doc ask agents about it.");
  if (!a) return void toast("No agent of yours can work in a doc yet.");
  if (!text) return;
  const near = [i, ...Array.from({ length: NE.blocks.length }, (_, k) => [i - k - 1, i + k + 1]).flat()].filter((k) => k >= 0 && k < NE.blocks.length);
  const at = near.map(noteBlockWords).find((w) => w.words.trim());
  if (!at) return void toast("Write something in the doc first, for the question to sit beside.");
  noteCommentOn(at.words, at.at);
  const id = getNote().draft?.id;
  if (id) setDraft(noteBox(id), `@agent:${a.id} ${text}`);
}
// A block's words as the note's words have them, and where they start.
function noteBlockWords(i: number) {
  const bt = noteBt(i);
  const { segs, text } = noteSegs();
  const mine = segs.filter((s) => bt?.contains(s.node));
  if (!mine.length) return { words: "", at: 0 };
  const end = mine[mine.length - 1];
  return { words: text.slice(mine[0].at, end.at + end.node.data.length), at: mine[0].at };
}
function noteOpenCard(id: string) {
  flushSync(() => setNote({ active: id }));
  noteAnchor();
  const box = document.querySelector<HTMLElement>(`[data-nbox="${CSS.escape(id)}"] ab-box`);
  if (!box) return;
  box.focus({ preventScroll: true });
  caretToEnd(box);
  if (!noteBeside()) box.scrollIntoView({ block: "center", behavior: "smooth" });
}
// A comment you started and wrote nothing in goes when you click away, and any (`all`) when you start another.
export function noteDropDraft(all = false) {
  const d = getNote().draft;
  if (!d || (!all && getDraft(noteBox(d.id)).trim())) return;
  setDraft(noteBox(d.id), "");
  setNote({ draft: null, ...(getNote().active === d.id ? { active: null } : {}) });
  noteAnchor();
}
export function noteSetActive(id: string, scroll = false) {
  if (getNote().active === id) return;
  noteDropDraft();
  setNote({ active: id });
  noteDecorate();
  const a = scroll && docOf()?.querySelector(`.cm[data-c="${CSS.escape(id)}"]`);
  if (!a) return;
  const r = a.getBoundingClientRect();
  if (!noteBeside() || r.top < 70 || r.bottom > innerHeight - 20) a.scrollIntoView({ block: "center", behavior: "smooth" });
  const blk = a.closest<HTMLElement>(".blk");
  blk.classList.remove("is-flash");
  void blk.offsetWidth;
  blk.classList.add("is-flash");
}
// Nothing open: a click away from the comments, or Esc in a comment's box.
export function noteDeselect() {
  const { active, draft } = getNote();
  if (!active && !draft) return;
  noteDropDraft();
  setNote({ active: null });
  noteDecorate();
}
// What a comment's box says (`said`, its chips as their tokens), and who that's for: the first agent or thread in it that
// a comment can ask, which reads as its name. Whatever else it names stays a token, as in a message.
export function noteAsked(said: string): { text: string; to: { agent: string } | { thread: string } | null } {
  const named = [...said.matchAll(AGENT_MENTION), ...said.matchAll(THREAD_MENTION)].sort((a, b) => a.index - b.index);
  for (const [token, pre, id] of named) {
    const kind = token.startsWith(`${pre}@agent:`) ? AGENT_MENTION : THREAD_MENTION;
    const a = kind === AGENT_MENTION ? agentNamed(id) : null;
    const s = a ? null : threadNamed(id);
    if (a ? !asksAgent(a) : !s || !asksThread(s)) continue;
    const text = said.replace(kind, (m, p, x) => (x === id ? `${p}@${a ? a.name : threadName(s)}` : m));
    return { text, to: a ? { agent: a.id } : { thread: s.id } };
  }
  return { text: said, to: null };
}
// Who an @ asks in a comment's box, after `before`: nobody once the comment is for someone, and the @ only names.
export const noteAsks = (before: string): Asks | null => (noteAsked(before).to ? null : { agent: asksAgent, thread: asksThread });
// Something said in a comment on a doc or a page (`thing`, its address): a new one, or a reply in `cid`, from the box
// `box`. -> whether it's there, which it can be when the agent it asks couldn't be told (post() says why).
export async function sayOn(thing: string, cid: string | null, box: string, said: { mid: string; text: string; to?: object }): Promise<boolean> {
  const r = await post(`${thing}/comments${cid ? `/${encodeURIComponent(cid)}` : ""}`, { ...said, ...rolesPicked(box) }).catch(() => null);
  if (r?.ok && r.data.queued) toast(waits(r.data, "the comment arrives"));
  const there = !!r?.ok || !!(await getJSON<{ comments?: NoteComment[] }>(thing).catch(() => null))?.comments?.some((c) => c.msgs.some((m) => m.id === said.mid));
  if (there) forgetRoles(box);
  else if (!r) toast("Couldn't send the comment: agentbook didn't answer.");
  return there;
}
// The comments without one that was shown before it was there.
export const unsaid = (comments: NoteComment[] | undefined, mid: string) =>
  (comments || []).flatMap((c) => {
    const msgs = c.msgs.filter((m) => m.id !== mid);
    return msgs.length ? [{ ...c, msgs }] : [];
  });
// Sends what's written in a comment's box: the one you're starting, or a reply.
export async function noteSend(cid: string, said: string) {
  const n = noteNow();
  if (!n) return putBack(noteBox(cid), said);
  const { text, to } = noteAsked(said);
  const { draft: d } = getNote();
  const draft = d?.id === cid ? d : null;
  const mid = noteNewId("m");
  const msg = { id: mid, at: new Date().toISOString(), by: { user: getApp().me?.username }, text };
  // It shows at once; the server's version follows.
  const comments = draft ? [...(n.comments || []), { ...draft, draft: false, msgs: [msg], resolved: null, launch: null, post: null, thread: null, at: msg.at, by: msg.by }] : (n.comments || []).map((c) => (c.id === cid ? { ...c, msgs: [...c.msgs, msg] } : c));
  setNote({ note: { ...n, comments }, active: cid, ...(draft ? { draft: null } : {}) });
  await noteSave();
  const there = await sayOn(`/api/notes/${encodeURIComponent(n.id)}`, draft ? null : cid, noteBox(cid), { ...(draft ? { cid, quote: draft.quote, nth: draft.nth } : {}), mid, text, ...(to ? { to } : {}) });
  if (!there) {
    // What you wrote is back in its box: a new one's with its card, or in the one you've started since.
    const now = noteNow();
    const other = getNote().draft;
    const here = now?.id === n.id;
    if (here) setNote({ note: { ...now, comments: unsaid(now.comments, mid) }, ...(draft && !other ? { draft, active: cid } : {}) });
    if (here || !draft) putBack(noteBox((draft && other?.id) || cid), said);
  }
  loadNote();
}
export async function noteResolve(cid: string, resolved: boolean) {
  const n = noteNow();
  if (!n?.comments?.some((x) => x.id === cid)) return;
  const comments = n.comments.map((c) => (c.id === cid ? { ...c, resolved: resolved ? { at: new Date().toISOString(), by: { user: getApp().me?.username } } : null } : c));
  setNote({ note: { ...n, comments }, ...(getNote().active === cid ? { active: null } : {}) });
  noteAnchor();
  await post(`/api/notes/${encodeURIComponent(n.id)}/comments/${encodeURIComponent(cid)}/resolve`, { resolved });
  loadNote();
}
// A block two changes met in, looked at.
async function noteMetOk(i: number, el: HTMLElement) {
  const n = noteNow();
  const md = NE.blocks[i] && metKey(NE.blocks[i]);
  if (!n || !md) return;
  el.closest(".nb-met")!.remove();
  setNote({ note: { ...n, met: (n.met || []).filter((m) => m.md !== md) } });
  await post(`/api/notes/${encodeURIComponent(n.id)}/met`, { md });
}
// Accepting goes into the note as a version of yours; what you typed before it is saved first.
export async function noteSettle(sid: string, keep: boolean) {
  await noteSave();
  await post(`/api/notes/${encodeURIComponent(noteNow().id)}/suggestions/${encodeURIComponent(sid)}`, { keep });
  loadNote();
}

/* @ in the text: an agent asked at a point in the note, with nothing selected, to do something there. Picking one
   puts it in the line, where the markdown keeps it, and the line is what you ask: Enter sends it. That's a comment on
   the line, with `spot`, the line as the markdown has it, which the agent is told to work at: what it suggests goes
   there, struck out and written in. A mention you don't send stays a mention. */

function noteAskArm(i: number, x: PopItem) {
  const b = NE.blocks[i];
  if (!b || b.ask) return;
  const name = x.a ? x.a.name : threadName(x.s);
  b.ask = { tok: slug(x.a ? name : x.s.label), name, agent: x.a ? x.a.id : x.s.agent, to: x.a ? { agent: x.a.id } : { thread: x.s.id } };
  docOf()?.querySelector(`.blk[data-i="${i}"]`)?.insertAdjacentHTML("beforeend", noteAskBar(b));
}
function noteAskOff(i: number) {
  if (NE.blocks[i]) delete NE.blocks[i].ask;
  docOf()?.querySelector(`.blk[data-i="${i}"] .nb-ask`)?.remove();
}
// Sent with Enter or its button, you go on writing on a new line under it.
function noteAskNext(i: number) {
  const b = NE.blocks[i];
  void noteAsk(i);
  NE.blocks.splice(i + 1, 0, { t: ["ul", "ol", "todo"].includes(b.t) ? b.t : "p", md: "", ...(b.depth ? { depth: b.depth } : {}) });
  noteReshape({ i: i + 1, off: 0 });
}
async function noteAsk(i: number) {
  const b = NE.blocks[i];
  const n = noteNow();
  if (!b?.ask || !n) return;
  noteSync(i);
  const { tok, name, agent, to } = b.ask;
  noteAskOff(i);
  const { words, at } = noteBlockWords(i);
  const quote = words.trim().slice(0, 2000);
  const spot = String(b.md).split("\n").find((l) => l.includes(`@${tok}`)) || "";
  const nth = noteNth(quote, at);
  const cid = noteNewId("c");
  const mid = noteNewId("m");
  const msg = { id: mid, at: new Date().toISOString(), by: { user: getApp().me?.username }, text: quote };
  // It shows at once; the server's version follows. The line is shaded, and you go on writing.
  const c: NoteComment = { id: cid, at: msg.at, by: msg.by, quote, nth, spot, asked: agent, msgs: [msg], launch: null, post: null, thread: null, resolved: null };
  setNote({ note: { ...n, comments: [...(n.comments || []), c] } });
  noteAnchor();
  noteDirty();
  await noteSave();
  const r = await post(`/api/notes/${encodeURIComponent(n.id)}/comments`, { cid, mid, quote, nth, spot, text: quote, to });
  if (r.ok && r.data.queued) toast(waits(r.data, `${name} gets the comment`));
  else if (r.ok && !noteBeside()) toast(`Asked ${name}: its reply shows in the comment, under the doc.`);
  loadNote();
}

/* ---------- a selection across blocks ---------- */

// Each block is its own editing box, and a browser keeps a selection inside the box it began in. So when one reaches
// past its block, by mouse, Shift or select all, the note itself is the box for as long as it does. Its text is still
// the blocks': what would change it (beforeinput) is done on them instead, by noteCrossCut, and a redraw puts each
// block back in its own box. Bold and the like are left to the browser, then read back.
function noteCrossOn() {
  const doc = docOf();
  if (NE.cross || !doc) return;
  NE.cross = true;
  for (const bt of $$(".bt", doc)) bt.removeAttribute("contenteditable");
  doc.contentEditable = "true";
  doc.focus({ preventScroll: true });
}
function noteCrossOff() {
  cancelAnimationFrame(NE.drag?.f);
  NE.drag = null;
  if (!NE.cross) return;
  NE.cross = false;
  const doc = docOf();
  if (!doc) return;
  doc.removeAttribute("contenteditable");
  for (const bt of $$(".bt", doc)) bt.contentEditable = String(!noteRo(noteNow()));
}
const noteBtOf = (node: Node | null) => {
  const el = node?.nodeType === 1 ? (node as HTMLElement) : node?.parentElement;
  const bt = el?.closest<HTMLElement>(".bt");
  return bt && docOf()?.contains(bt) ? bt : null;
};
// It's over when it's gone, or back inside one block, which is then the box again.
function noteCrossCheck() {
  if (!NE.cross || NE.drag) return;
  const sel = getSelection();
  const doc = docOf();
  const a = noteBtOf(sel.anchorNode);
  const z = noteBtOf(sel.focusNode);
  if (sel.rangeCount && !sel.isCollapsed && doc?.contains(sel.anchorNode) && doc.contains(sel.focusNode) && !(a && a === z)) return;
  const r = a && a === z ? sel.getRangeAt(0).cloneRange() : null;
  noteCrossOff();
  if (!r) return;
  a.focus({ preventScroll: true });
  sel.removeAllRanges();
  sel.addRange(r);
}
const noteSelect = (a: At, z: At) => getSelection().setBaseAndExtent(a.node, a.off, z.node, z.off);
// A chip or a suggestion is whole: a place inside one is the place before it, or after it. (A selection with an end
// inside one stays inside it.)
function noteOutside(node: Node, off: number, after: boolean | number): At {
  const m = (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement).closest(".mchip, .sg");
  return m ? { node: m.parentNode, off: [...m.parentNode.childNodes].indexOf(m as ChildNode) + (after ? 1 : 0) } : { node, off };
}
function caretAtPoint(x: number, y: number): At | null {
  const p = document.caretPositionFromPoint?.(x, y);
  if (p?.offsetNode) return { node: p.offsetNode, off: p.offset };
  const r = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, off: r.startOffset } : null;
}
// The place in the note's words nearest a point on the screen: in the block at that height, or the closest one.
function notePoint(x: number, y: number): At | null {
  const all = $$(".bt", docOf() || document.createElement("div"));
  let bt: HTMLElement = null;
  let near = Infinity;
  for (const el of all) {
    const r = el.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < near) [bt, near] = [el, d];
    if (!d) break;
  }
  if (!bt) return null;
  const r = bt.getBoundingClientRect();
  const end = { bt, node: bt, off: bt.childNodes.length };
  if (y > r.bottom && bt === all[all.length - 1]) return end;
  if (y < r.top && bt === all[0]) return { bt, node: bt, off: 0 };
  const p = caretAtPoint(Math.min(Math.max(x, r.left + 1), r.right - 2), Math.min(Math.max(y, r.top + 1), r.bottom - 2));
  if (!p || !bt.contains(p.node)) return end;
  const m = (p.node instanceof Element ? p.node : p.node.parentElement).closest(".mchip, .sg")?.getBoundingClientRect();
  return { bt, ...noteOutside(p.node, p.off, m && x > m.left + m.width / 2) };
}
// Pressing in a block may be a drag out of it. A click drops a selection across blocks; Shift keeps it, and reaches
// from where the cursor is.
function noteDragStart(e: MouseEvent) {
  const n = noteNow();
  if (e.button !== 0 || getNote().md || !n || n.missing || noteRo(n)) return;
  const doc = docOf();
  const box = doc?.getBoundingClientRect();
  const t = elOf(e.target);
  if (!box || !t?.closest(".note-card") || e.clientY < box.top || e.clientY > box.bottom) return;
  const sel = getSelection();
  if (NE.cross && !e.shiftKey) {
    sel.removeAllRanges();
    noteCrossOff();
  }
  const bt = t.closest<HTMLElement>(".bt");
  // Beside the words, in the margin or between two blocks: from the nearest ones. (A press there isn't in any box, and
  // a selection that begins outside the boxes never gets into one.)
  if (!bt) {
    if (t.closest("button, input, a, .nb-raw, .nb-ask, textarea")) return;
    const at = notePoint(e.clientX, e.clientY);
    if (at) NE.drag = { a: at, x: e.clientX, y: e.clientY };
    return;
  }
  if (e.shiftKey && sel.rangeCount && doc.contains(sel.anchorNode) && (NE.cross || noteBtOf(sel.anchorNode) !== bt)) {
    e.preventDefault();
    const a = { node: sel.anchorNode, off: sel.anchorOffset };
    noteCrossOn();
    noteSelect(a, notePoint(e.clientX, e.clientY));
    NE.drag = { a, x: e.clientX, y: e.clientY };
    return;
  }
  NE.drag = { bt, x: e.clientX, y: e.clientY };
}
function noteDragTo(e?: MouseEvent) {
  const d = NE.drag;
  const at = notePoint(d.x, d.y);
  if (!at) return;
  if (!NE.cross) {
    if (at.bt === d.bt) return;
    if (!d.a) {
      const sel = getSelection();
      const up = d.bt.compareDocumentPosition(at.bt) & Node.DOCUMENT_POSITION_PRECEDING;
      d.a = d.bt.contains(sel.anchorNode) ? noteOutside(sel.anchorNode, sel.anchorOffset, up) : { node: d.bt, off: 0 };
    }
    noteCrossOn();
    d.f = requestAnimationFrame(noteDragScroll);
  }
  e?.preventDefault();
  noteSelect(d.a, at);
}
// Held near the edge of the window, the note scrolls under it, as it does for any selection.
function noteDragScroll() {
  const d = NE.drag;
  if (!d) return;
  const step = d.y < 90 ? -14 : d.y > innerHeight - 40 ? 14 : 0;
  if (step) {
    scrollBy(0, step);
    noteDragTo();
  }
  d.f = requestAnimationFrame(noteDragScroll);
}
function noteDragEnd() {
  if (!NE.drag) return;
  cancelAnimationFrame(NE.drag.f);
  NE.drag = null;
  noteCrossCheck();
  noteTb();
}
// What it takes in: blocks `i` to `j`, and in those two its words (`first`, `last`), what it leaves (`head`, `tail`),
// and how far into block i it starts (`off`).
function noteCrossParts() {
  const r = getSelection().getRangeAt(0);
  const bts = $$(".bt", docOf() || document.createElement("div")).filter((bt) => r.intersectsNode(bt));
  if (!bts.length) return null;
  const a = bts[0];
  const z = bts[bts.length - 1];
  const at = (bt: HTMLElement) => Number(bt.closest<HTMLElement>(".blk").dataset.i);
  const from = a.contains(r.startContainer) ? noteOutside(r.startContainer, r.startOffset, false) : { node: a, off: 0 };
  const to = z.contains(r.endContainer) ? noteOutside(r.endContainer, r.endOffset, true) : { node: z, off: z.childNodes.length };
  // Part of a block, as its markdown, and its length as the page shows it.
  const part = (bt: HTMLElement, start: At | null, end: At | null) => {
    const x = document.createRange();
    x.selectNodeContents(bt);
    if (start) x.setStart(start.node, start.off);
    if (end) x.setEnd(end.node, end.off);
    const box = document.createElement("div");
    box.append(x.cloneContents());
    return { md: plainBlock(NE.blocks[at(bt)]) ? box.textContent : inlineMd(box), len: x.toString().length };
  };
  const head = part(a, null, from);
  return { i: at(a), j: at(z), off: head.len, head: head.md, tail: part(z, to, null).md, first: part(a, from, null).md, last: part(z, null, to).md };
}
// Its blocks, as the page has them now (Bold, say).
function noteCrossSync() {
  const r = getSelection().getRangeAt(0);
  for (const bt of $$(".bt", docOf() || document.createElement("div"))) if (r.intersectsNode(bt)) noteSync(Number(bt.closest<HTMLElement>(".blk").dataset.i), bt);
}
// It goes, with `text` in its place: what's left of its first and last blocks is one block, the first's kind. The
// cursor is there, in that block, which is its own box again. ⌘Z brings it back, until you write something else.
function noteCrossCut(text = "") {
  const c = noteCrossParts();
  if (!c) return null;
  noteCrossSync();
  const undo = { blocks: structuredClone(NE.blocks), i: c.i, off: c.off };
  NE.blocks = cutBlocks(NE.blocks, c.i, c.j, c.head, c.tail);
  const b = NE.blocks[c.i];
  if (b.ask && !b.md.includes(`@${b.ask.tok}`)) delete b.ask;
  noteReshape({ i: c.i, off: c.off });
  if (text) document.execCommand("insertText", false, text);
  NE.undo = undo;
  return noteBt(c.i);
}
function noteCrossUndo() {
  const u = NE.undo;
  NE.undo = null;
  NE.blocks = u.blocks;
  noteReshape({ i: u.i, off: u.off });
}
// What ⌘C and ⌘X take: markdown, as the note is kept, and as it's pasted back.
function noteCrossCopy(e: ClipboardEvent) {
  if (!NE.cross || !docOf()?.contains(getSelection().anchorNode)) return;
  const c = noteCrossParts();
  if (!c) return;
  e.preventDefault();
  noteCrossSync();
  const text = sliceBlocks(NE.blocks, c.i, c.j, c.first, c.last);
  e.clipboardData.setData("text/plain", text);
  e.clipboardData.setData("text/html", mdHtml(text));
  if (e.type === "cut") noteCrossCut();
}
function noteCrossAll() {
  const all = $$(".bt", docOf() || document.createElement("div"));
  if (all.length < 2) return;
  noteCrossOn();
  noteSelect({ node: all[0], off: 0 }, { node: all[all.length - 1], off: all[all.length - 1].childNodes.length });
}
// Shift with an arrow, on a block's first or last line, goes on into the next block with words.
function noteCrossKey(e: KeyboardEvent, bt: HTMLElement) {
  const sel = getSelection();
  const up = e.key === "ArrowUp";
  const f = document.createRange();
  f.setStart(sel.focusNode, sel.focusOffset);
  f.collapse(true);
  const box = bt.getBoundingClientRect();
  const line = f.getClientRects()[0] || box;
  if (up ? line.top - box.top > 14 : box.bottom - line.bottom > 14) return false;
  const all = $$(".bt", docOf() || document.createElement("div"));
  const next = all[all.indexOf(bt) + (up ? -1 : 1)];
  if (!next) return false;
  e.preventDefault();
  const a = { node: sel.anchorNode, off: sel.anchorOffset };
  const to = next.getBoundingClientRect();
  const z = notePoint(line.left, up ? to.bottom - 4 : to.top + 4);
  noteCrossOn();
  noteSelect(a, z);
  return true;
}
function noteKeyCross(e: KeyboardEvent) {
  const k = e.key.toLowerCase();
  const cmd = e.metaKey || e.ctrlKey;
  if (cmd && k === "s") {
    e.preventDefault();
    return void noteSave();
  }
  if (cmd && e.shiftKey && k === "m") {
    e.preventDefault();
    return noteCommentSel();
  }
  if (e.key === "Escape") {
    e.preventDefault();
    return getSelection().collapseToEnd();
  }
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    const bt = noteCrossCut();
    if (bt) noteKeyBlock(e, bt);
  }
}

/* ---------- the menus: the selection's toolbar, / for blocks, @ in a comment or in the text ---------- */

// The toolbar over a selection in the note's words (Toolbar draws it), or none. For someone who can only comment, it's
// only for that, and for suggesting other words.
export function noteTb(show = true) {
  const { tb, md, note } = getNote();
  if (tb?.link || tb?.suggest) return;
  const sel = getSelection();
  const doc = docOf();
  if (!show || !doc || md || !noteSays(note) || !sel.rangeCount || sel.isCollapsed || !doc.contains(sel.anchorNode) || !sel.toString().trim()) return void (tb && setNote({ tb: null }));
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const rect = { left: r.left, top: r.top, width: r.width };
  if (tb && tb.cross === NE.cross && JSON.stringify(tb.rect) === JSON.stringify(rect)) return;
  setNote({ tb: { rect, cross: NE.cross, link: null } });
}
// Bold, italic, struck out, code or a link, on what's selected.
export function noteFmt(kind: string) {
  if (NE.cross) {
    document.execCommand(kind);
    noteCrossSync();
    noteDirty();
    return noteTb();
  }
  const sel = getSelection();
  const bt = elOf(sel.anchorNode)?.closest<HTMLElement>(".bt, .tc");
  if (!bt || sel.isCollapsed) return;
  const i = Number(bt.closest<HTMLElement>(".blk").dataset.i);
  // A highlight, a colour, or a letter set above or below: its tag around what's selected, or that tag off again.
  const look = /^(mark|span|sup|sub)(?::(\w+))?$/.exec(kind);
  if (look) {
    const [, tag, c] = look;
    const rg = sel.getRangeAt(0);
    const on = elOf(rg.commonAncestorContainer)?.closest<HTMLElement>(tag === "span" ? "span[data-c]" : tag);
    if (on && bt.contains(on) && (!c || on.dataset.c === c || c === "none")) on.replaceWith(...on.childNodes);
    else if (c !== "none") {
      const el = document.createElement(tag);
      if (c) el.dataset.c = c;
      const inner = rg.extractContents();
      // One colour at a time: a tag of the same kind inside goes.
      for (const x of [...inner.querySelectorAll(tag === "span" ? "span[data-c]" : tag)]) x.replaceWith(...x.childNodes);
      el.append(inner);
      rg.insertNode(el);
      sel.removeAllRanges();
      const at = document.createRange();
      at.selectNodeContents(el);
      sel.addRange(at);
    }
  } else if (kind === "code") {
    const r = sel.getRangeAt(0);
    const c = document.createElement("code");
    c.textContent = r.toString();
    r.deleteContents();
    r.insertNode(c);
  } else if (kind === "link") {
    const tb = getNote().tb;
    if (tb) setNote({ tb: { ...tb, link: { range: sel.getRangeAt(0).cloneRange(), i } } });
    return;
  } else document.execCommand(kind);
  if (bt.matches(".tc")) cellSync(bt);
  else noteSync(i);
  noteDirty();
  noteTb();
}
// What's selected, when other words can be suggested for it by hand: words on one line that the markdown has as they are,
// and once, so the suggestion lands on these. Null when not.
export function noteSuggestable(): string | null {
  const sel = getSelection();
  if (!sel?.rangeCount || sel.isCollapsed || !docOf()?.contains(sel.anchorNode)) return null;
  const find = noteRangeText(sel.getRangeAt(0)).quote.trim();
  return find && !find.includes("\n") && NE.saved.split(find).length === 2 ? find : null;
}
// Other words for what's selected, from someone who can comment on the doc and not change it: the box to write them in,
// then (Enter) a suggestion, in a comment of its own, for who can edit the doc to accept or reject.
export function noteSuggestSel() {
  const { tb } = getNote();
  const find = noteSuggestable();
  if (tb && find) setNote({ tb: { ...tb, suggest: find } });
}
export async function noteSuggest(replace: string | null) {
  const find = getNote().tb?.suggest;
  setNote({ tb: null });
  if (!find || replace == null || replace === find) return;
  const r = await post<{ comment: string }>(`/api/notes/${encodeURIComponent(NE.id!)}/suggestions`, { find, replace });
  if (!r.ok) return;
  toast(`Suggested. @${noteNow()?.owner_name} or someone who can edit the doc accepts it, or not.`);
  await loadNote();
  noteSetActive(r.data.comment);
}
// The link written for what was selected (Enter in the toolbar's box), or none (Esc).
export function noteLink(url: string | null) {
  const link = getNote().tb?.link;
  setNote({ tb: null });
  if (!link || url == null || !/^(https?:|mailto:|#\/)/i.test(url)) return;
  const a = document.createElement("a");
  a.href = url;
  a.append(link.range.extractContents());
  link.range.insertNode(a);
  const tc = a.closest<HTMLElement>(".tc");
  if (tc) cellSync(tc);
  else noteSync(link.i);
  noteDirty();
}

// The / menu (a block's kind), a block's menu, the @ list in a comment's box or a block, and an emoji to pick.
const NB_KINDS: [string, string, string, string][] = [
  ["p", "Text", "T", "paragraph plain"],
  ["h1", "Heading 1", "H1", "#"],
  ["h2", "Heading 2", "H2", "##"],
  ["h3", "Heading 3", "H3", "###"],
  ["todo", "To-do", "☐", "checkbox task []"],
  ["ul", "Bulleted list", "•", "bullet -"],
  ["ol", "Numbered list", "1.", "number 1."],
  ["quote", "Quote", "❝", ">"],
  ["callout", "Callout", "💡", "tip box"],
  ["code", "Code", "{ }", "snippet ```"],
  ["hr", "Divider", "—", "line rule ---"],
  ["toggle", "Toggle", "▸", "fold collapse details"],
  ["table", "Table", "▦", "grid rows columns"],
  ["img", "Picture", "▣", "image photo screenshot figure"],
  ["file", "File, video or sound", "↧", "attachment pdf upload audio"],
  ["math", "Formula", "∑", "equation tex latex math katex"],
  ["mermaid", "Diagram", "◇", "mermaid flowchart sequence graph"],
  ["ask", "Question for an agent", "?", "prompt ask button"],
  ["date", "Date", "15", "today day"],
  ["choice", "Choice", "◉", "status dropdown select tag"],
  ["toc", "Contents", "≡", "table of contents headings"],
  ["fn", "Footnote", "¹", "reference note"],
  ["sub", "Doc inside this one", "📄", "page child sub note"],
];
// What a line can't be turned into from its menu: these are put in, not made of its words.
const PUT_IN = ["hr", "sub", "table", "img", "file", "math", "mermaid", "date", "choice", "toc"];
const NB_EMOJI = ["📄", "📝", "🚀", "📌", "💡", "✅", "⚠️", "❓", "📨", "🗒️", "📐", "🧪", "🧭", "📚", "💸", "📈", "🔎", "🛠️", "🎯", "🗓️", "🤝", "🧠", "🔥", "⭐"];
export function nbOpen(kind: "slash" | "at" | "emoji" | "menu", r: { left: number; top: number; bottom: number }, ctx: PopCtx = {}) {
  setNote({ pop: { kind, ctx, sel: 0, q: "", items: [], rect: { left: r.left, top: r.top, bottom: r.bottom } } });
  nbFilter("");
}
function nbFilter(q: string) {
  const NP = getNote().pop;
  if (!NP) return;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (hay: string) => words.every((w) => hay.toLowerCase().split(/[^a-z0-9#]+/).some((x) => x.startsWith(w)) || hay.toLowerCase().includes(w));
  let items: PopItem[];
  if (NP.kind === "slash") items = NB_KINDS.filter(([t, l, , k]) => hit(`${l} ${t} ${k}`)).map(([t, l, g]) => ({ t, l, g }));
  // An agent or a thread to ask, then the pages, widgets, notes and workspaces it can name, as a message's @ does.
  else if (NP.kind === "at")
    items = [
      ...[...noteAgents().map((a): PopItem => ({ a })), ...noteThreads().map((s): PopItem => ({ s }))].filter((x) => hit(x.a ? `${x.a.name} ${agentName(x.a.id)}` : `${x.s.label} ${x.s.title || ""} ${agentOf(x.s.agent).name}`)),
      ...mentionRows(q, null),
    ];
  else if (NP.kind === "emoji") items = NB_EMOJI.map((e) => ({ e }));
  else items = NP.ctx.items || [];
  setNote({ pop: { ...NP, q, items, sel: Math.min(NP.sel, Math.max(0, items.length - 1)) } });
}
export function nbClose() {
  if (!getNote().pop) return;
  setNote({ pop: null });
  for (const b of $$(".blk.is-menu")) b.classList.remove("is-menu");
}
export function nbMove(sel: number) {
  const NP = getNote().pop;
  if (NP) setNote({ pop: { ...NP, sel } });
}
export function nbPick(i: number) {
  const NP = getNote().pop;
  const x = NP?.items[i];
  if (!x || x.sep) return;
  const { kind, ctx } = NP;
  nbClose();
  if (kind === "emoji") return ctx.pick(x.e);
  if (kind === "menu") return x.run();
  if (kind === "slash") {
    if (ctx.typed) {
      const bt = noteBt(ctx.i);
      rangeAt(bt, ctx.start, caretOff(bt)).deleteContents();
      noteSync(ctx.i);
      if (!NE.blocks[ctx.i].md || PUT_IN.includes(x.t)) return noteTurn(ctx.i, x.t);
      NE.blocks.splice(ctx.i + 1, 0, { t: "p", md: "" });
      return noteTurn(ctx.i + 1, x.t);
    }
    NE.blocks.splice(ctx.i + 1, 0, { t: "p", md: "" });
    return noteTurn(ctx.i + 1, x.t);
  }
  if (kind === "at") {
    const box = ctx.el;
    const block = ctx.i != null;
    box.focus();
    const r = rangeAt(box, ctx.start, caretOff(box));
    r.deleteContents();
    // An agent is a name in the words, kept as its token.
    const chip = x.a ? noteSayChip(slug(x.a.name), x.a.name, x.a.id) : x.s ? noteSayChip(slug(x.s.label), threadName(x.s), x.s.agent) : namedChip(x, { box: true });
    const frag = r.createContextualFragment(`${chip} `);
    const last = frag.lastChild;
    r.insertNode(frag);
    const c = document.createRange();
    c.setStartAfter(last);
    c.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(c);
    if (block) noteSync(ctx.i);
    else cellSync(box);
    noteDirty();
    // On a line, it can be asked there; in a table's cell, it's only named.
    if (block && (x.a || x.s)) noteAskArm(ctx.i, x);
  }
}
// What's typed after / (in a block) or @ (in a block or a table's cell) narrows its menu; a space or a step back past
// it closes it.
export function noteTyped(el: HTMLElement, e: InputEvent, i: number | null) {
  const off = caretOff(el);
  const text = el.textContent;
  if (e.inputType === "insertText" && (e.data === "/" || e.data === "@") && (off === 1 || /\s/.test(text[off - 2] || ""))) {
    const rect = getSelection().getRangeAt(0).getClientRects()[0] || el.getBoundingClientRect();
    const code = i != null && plainBlock(NE.blocks[i]);
    if (e.data === "/" && i != null && !code) return nbOpen("slash", rect, { el, i, typed: true, start: off - 1 });
    if (e.data === "@" && !code) return nbOpen("at", rect, { el, i, start: off - 1 });
  }
  const NP = getNote().pop;
  if (!NP || !["slash", "at"].includes(NP.kind) || NP.ctx.el !== el) return;
  if (off <= NP.ctx.start || text[NP.ctx.start] !== (NP.kind === "slash" ? "/" : "@")) return nbClose();
  const q = text.slice(NP.ctx.start + 1, off);
  if (/^\s/.test(q) || (NP.kind === "slash" && /\s/.test(q)) || q.length > 24) return nbClose();
  nbFilter(q);
  if (i == null || NP.kind !== "at") return;
  // In the text, an agent's whole name and a space is picking it, and an @ that names nothing is just words.
  const items = getNote().pop?.items || [];
  if (e.data === " ") {
    const name = slug(q);
    const hit = items.findIndex((x) => (x.a && slug(x.a.name) === name) || (x.s && slug(x.s.label) === name));
    if (hit >= 0) return nbPick(hit);
  }
  if (!items.length) nbClose();
}
// What a table's menu does, to the cell the cursor was last in (its first, before it was in any).
function tableMenu(i: number): PopItem[] {
  const b = NE.blocks[i];
  const { r, c } = cell?.i === i && b.rows[cell.r]?.[cell.c] != null ? cell : { r: 0, c: 0 };
  const at = `${r},${c}`;
  const set = (f: () => void) => () => {
    noteSyncAll();
    f();
    noteReshape({ i, off: 0 });
    cellFocus(i, r, c);
  };
  const side = b.align?.[c] || "left";
  return [
    { k: "↑", l: "Row above", run: () => tableDo(i, "row", r, 1) },
    { k: "↓", l: "Row below", run: () => tableDo(i, "row", r + 1, 1) },
    { k: "←", l: "Column before", run: () => tableDo(i, "col", c, 1) },
    { k: "→", l: "Column after", run: () => tableDo(i, "col", c + 1, 1) },
    ...(["left", "center", "right"] as const).filter((x) => x !== side).map((x) => ({ k: x === "left" ? "⇤" : x === "right" ? "⇥" : "↔", l: `Set its column ${x === "center" ? "in the middle" : x}`, run: set(() => ((b.align ||= b.rows[0].map(() => ""))[c] = x)) })),
    { k: "●", l: b.fills?.[at] ? "Another colour for the cell" : "Colour the cell", run: () => colourMenu(i, b.fills?.[at] || "", (x) => set(() => (x ? ((b.fills ||= {})[at] = x) : b.fills && delete b.fills[at]))()) },
    { sep: true },
    { k: "−", l: "Delete its row", red: true, run: () => tableDo(i, "row", r, -1) },
    { k: "−", l: "Delete its column", red: true, run: () => tableDo(i, "col", c, -1) },
    { sep: true },
  ];
}
function colourMenu(i: number, now: string, pick: (c: string) => void) {
  const rect = docOf()?.querySelector(`.blk[data-i="${i}"]`)?.getBoundingClientRect();
  nbOpen("menu", rect, { items: [...(now ? [{ k: "×", l: "No colour", run: () => pick("") }] : []), ...COLORS.map((c) => ({ k: <i className="nb-dot" data-c={c} />, l: c[0].toUpperCase() + c.slice(1), run: () => pick(c) }))] });
}
// Where a paragraph's or a heading's words are set.
function sideMenu(i: number): PopItem[] {
  const b = NE.blocks[i];
  return [
    ...(["", "center", "right"] as const)
      .filter((x) => x !== (b.at || ""))
      .map((x) => ({
        k: x === "" ? "⇤" : x === "right" ? "⇥" : "↔",
        l: x === "center" ? "In the middle" : x === "right" ? "On the right" : "On the left",
        run: () => {
          noteSyncAll();
          if (x) b.at = x;
          else delete b.at;
          noteReshape({ i, off: "end" });
        },
      })),
    { sep: true },
  ];
}
function picMenu(i: number): PopItem[] {
  const b = NE.blocks[i];
  const set = (f: () => void) => () => {
    noteSyncAll();
    f();
    noteReshape();
  };
  return [
    ...(["", "center", "right"] as const).filter((x) => x !== (b.at || "")).map((x) => ({ k: x === "" ? "⇤" : x === "right" ? "⇥" : "↔", l: x === "center" ? "In the middle" : x === "right" ? "On the right" : "On the left", run: set(() => (x ? (b.at = x) : delete b.at)) })),
    ...(b.width ? [{ k: "↔", l: "Original width", run: set(() => delete b.width) }] : []),
    { sep: true },
  ];
}
// A chip's menu: a choice's other choices, or a date's own picker.
function chipMenu(el: HTMLElement) {
  const was = el.dataset.x;
  const host = el.closest<HTMLElement>(".bt, .tc");
  const put = (x: string, words: string, c = "") => {
    el.dataset.x = x;
    el.textContent = words;
    if (c) el.dataset.c = c;
    else delete el.dataset.c;
    if (host.matches(".tc")) cellSync(host);
    else noteSync(Number(host.closest<HTMLElement>(".blk").dataset.i), host);
    noteDirty();
  };
  const choice = /^\[\[([^:]+):\s*(.+)\]\]$/.exec(was);
  if (choice) {
    const name = choice[1].trim();
    // Its choices, and any other value the doc already has under that name.
    const listed = tones[name] || [];
    const used = [...new Set($$(".dchip--choice", docOf()).map((x) => /^\[\[([^:]+):\s*(.+)\]\]$/.exec(x.dataset.x)).filter((m) => m?.[1].trim() === name).map((m) => m[2].trim()))].filter((v) => !listed.some((c) => c.text === v));
    return nbOpen("menu", el.getBoundingClientRect(), { items: [...listed, ...used.map((text) => ({ text, color: "" }))].map((c) => ({ k: c.text === choice[2].trim() ? <Icon name="check" /> : <i className="nb-dot" data-c={c.color || undefined} />, l: c.text, run: () => put(`[[${name}: ${c.text}]]`, c.text, c.color) })) });
  }
  const input = document.createElement("input");
  Object.assign(input, { type: "date", value: was.slice(2, -2) });
  input.className = "nb-dateinput";
  const box = el.getBoundingClientRect();
  Object.assign(input.style, { left: `${box.left}px`, top: `${box.bottom}px` });
  document.body.append(input);
  const gone = () => input.remove();
  input.addEventListener("change", () => {
    if (input.value) put(`[[${input.value}]]`, dateWords(input.value));
    gone();
  });
  input.addEventListener("blur", gone);
  input.focus();
  try {
    input.showPicker();
  } catch {}
}
// A formula in a line, changed in a box under it, drawn as you type. Emptied, it goes.
function texMenu(el: HTMLElement) {
  const host = el.closest<HTMLElement>(".bt, .tc")!;
  const input = document.createElement("input");
  Object.assign(input, { value: el.dataset.tex, className: "nb-texinput", spellcheck: false, ariaLabel: "The formula, as TeX" });
  const box = el.getBoundingClientRect();
  Object.assign(input.style, { left: `${Math.max(8, Math.min(box.left, innerWidth - 288))}px`, top: `${box.bottom + 6}px` });
  document.body.append(input);
  el.classList.add("is-on");
  const put = () => {
    const tex = input.value.trim();
    el.dataset.tex = tex;
    el.dataset.x = `$${tex}$`;
    el.textContent = tex || " ";
    if (tex) drawTex(el);
  };
  let done = false;
  const gone = () => {
    if (done) return;
    done = true;
    input.remove();
    el.classList.remove("is-on");
    if (!input.value.trim()) el.remove();
    if (host.matches(".tc")) cellSync(host);
    else noteSync(Number(host.closest<HTMLElement>(".blk")!.dataset.i), host);
    noteDirty();
    requestAnimationFrame(noteLayout);
  };
  input.addEventListener("input", put);
  input.addEventListener("blur", gone);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    gone();
  });
  input.focus();
  input.select();
}
// $x^2$ typed whole is a formula: its chip takes the words' place, with a space after it at the end of a line, for the
// cursor to go on from.
function texTyped(el: HTMLElement): boolean {
  const sel = getSelection();
  const node = sel?.anchorNode;
  if (!sel?.isCollapsed || !(node instanceof Text)) return false;
  const off = sel.anchorOffset;
  const m = /(^|[^\\$\w])\$(?![\s$])([^$\n]{1,600}?)(?<![\s\\])\$$/.exec(node.data.slice(0, off));
  if (!m) return false;
  const chip = document.createElement("span");
  Object.assign(chip, { className: "tex", contentEditable: "false", textContent: m[2] });
  Object.assign(chip.dataset, { x: `$${m[2]}$`, tex: m[2] });
  const rest = node.splitText(off);
  node.splitText(m.index + m[1].length).remove();
  node.after(chip);
  if (!rest.data) rest.data = "\u00a0";
  if (!rest.isConnected) chip.after(rest);
  sel.collapse(rest, rest.data === "\u00a0" ? 1 : 0);
  drawTex(chip);
  return el.contains(chip);
}

// A picture's width, dragged from its corner.
function picResize(e: MouseEvent, handle: HTMLElement) {
  e.preventDefault();
  const i = Number(handle.dataset.nbSize);
  const fig = handle.closest<HTMLElement>(".nb-img");
  const b = NE.blocks[i];
  const from = { x: e.clientX, w: fig.offsetWidth };
  const most = fig.parentElement.clientWidth;
  // One in the middle grows on both sides, so its corner keeps to the pointer.
  const k = b.at === "center" ? 2 : b.at === "right" ? -1 : 1;
  const move = (m: MouseEvent) => (fig.style.width = `${Math.round(Math.min(most, Math.max(80, from.w + (m.clientX - from.x) * k)))}px`);
  const up = () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    const w = fig.offsetWidth;
    if (w >= most - 2) delete b.width;
    else b.width = w;
    noteDirty();
    requestAnimationFrame(noteLayout);
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}
function noteBlockMenu(i: number, rect: DOMRect) {
  const b = NE.blocks[i];
  const items: PopItem[] = [
    ...(b.t === "table" ? tableMenu(i) : b.t === "img" ? picMenu(i) : setBlock(b) ? sideMenu(i) : []),
    ...(textBlock(b) && !plainBlock(b)
      ? [
          {
            k: <Icon name="comment" />,
            l: "Comment on it",
            run: () => {
              const { words, at } = noteBlockWords(i);
              noteCommentOn(words, at);
            },
          },
        ]
      : []),
    {
      k: <Icon name="copy" />,
      l: "Duplicate",
      run: () => {
        noteSync(i);
        const { ask: _, ...copy } = b;
        NE.blocks.splice(i + 1, 0, { ...copy, md: unlay(b.md || "") });
        noteReshape({ i: i + 1, off: "end" });
      },
    },
    ...(textBlock(b) ? [{ sep: true }, ...NB_KINDS.filter(([t]) => ![...PUT_IN, b.t].includes(t)).map(([t, l, g]) => ({ k: g, l: `Turn into ${l.toLowerCase()}`, run: () => noteTurn(i, t) }))] : []),
    { sep: true },
    {
      k: <Icon name="x" />,
      l: "Delete",
      red: true,
      run: () => {
        noteSyncAll();
        NE.blocks.splice(i, 1);
        noteReshape({ i: Math.max(0, i - 1), off: "end" });
      },
    },
  ];
  docOf()?.querySelector(`.blk[data-i="${i}"]`)?.classList.add("is-menu");
  nbOpen("menu", rect, { items });
}
// Its icon (the head's), changed.
export function noteEmojiPick(rect: DOMRect) {
  nbOpen("emoji", rect, {
    pick: (em) => {
      setNote({ emoji: em });
      noteDirty();
    },
  });
}
// The Markdown button: the note as its markdown, or back to its blocks (with what was changed there).
export function noteMdToggle() {
  const { md, note } = getNote();
  if (md && NE.mdText !== null) {
    NE.blocks = parseBlocks(overlay(NE.mdText, openSugg(note)).md);
    NE.mdText = null;
  } else if (!md) noteSyncAll();
  setNote({ md: !md });
  noteDocDraw();
}
export function noteTitleTyped(el: HTMLElement) {
  setNote({ title: el.textContent.replace(/\s+/g, " ").trim() });
  noteDirty();
}

/* ---------- what the note's page does ---------- */

// The menu's (Pop.tsx): a click anywhere closes one that's open (before what it was on opens another); ↑ ↓ through it,
// Enter or Tab to pick, Esc to close, before what's typed in gets them; and a press on it doesn't take the focus.
function menuListen(): () => void {
  const press = (e: MouseEvent) => void (elOf(e.target)?.closest(".nb-pop button") && e.preventDefault());
  const click = (e: MouseEvent) => void (elOf(e.target)?.closest(".nb-pop") || nbClose());
  const key = (e: KeyboardEvent) => {
    const NP = getNote().pop;
    if (!NP || e.isComposing) return;
    const n = NP.items.length;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
      let i = NP.sel;
      do i = (i + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      while (NP.items[i]?.sep);
      nbMove(i);
    } else if ((e.key === "Enter" || e.key === "Tab") && n) nbPick(NP.sel);
    else if (e.key === "Escape") nbClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener("mousedown", press);
  document.addEventListener("click", click, true);
  document.addEventListener("keydown", key, true);
  return () => {
    document.removeEventListener("mousedown", press);
    document.removeEventListener("click", click, true);
    document.removeEventListener("keydown", key, true);
    nbClose();
  };
}
// The page's own listeners, for as long as it's open (NoteDoc puts them on, and takes them off as it goes): clicks,
// keys, typing, pasting and dragging in its words, the selection, and leaving the page.
export function noteListen(): () => void {
  const on: [EventTarget, string, EventListener, boolean?][] = [];
  const add = <E extends Event>(t: EventTarget, type: string, fn: (e: E) => void, capture = false) => {
    t.addEventListener(type, fn as EventListener, capture);
    on.push([t, type, fn as EventListener, capture]);
  };
  const inDoc = (t: EventTarget | null) => {
    const el = elOf(t);
    return !!el && !!docOf()?.contains(el);
  };
  const menu = menuListen();
  add(document, "mousedown", (e: MouseEvent) => {
    // The toolbar and the menus act on the selection and the cursor, so they don't take the focus.
    const size = elOf(e.target)?.closest<HTMLElement>("[data-nb-size]");
    if (elOf(e.target)?.closest(".nb-tb button, .nb-pop button, .nb-ask button, .nb-met button, .tb-add")) e.preventDefault();
    else if (size && inDoc(size)) picResize(e, size);
    else if (!elOf(e.target)?.closest(".nb-table, .nb-img, .nb-toc, .nb-file, .nb-drawn, .tex")) noteDragStart(e);
  });
  add(document, "mousemove", (e: MouseEvent) => {
    if (!NE.drag) return;
    if (!e.buttons) return noteDragEnd();
    Object.assign(NE.drag, { x: e.clientX, y: e.clientY });
    noteDragTo(e);
  });
  add(document, "mouseup", noteDragEnd);
  add(document, "copy", noteCrossCopy);
  add(document, "cut", noteCrossCopy);
  // With the note as the box, nothing the browser would do to its text happens: the blocks change instead.
  add(document, "beforeinput", (e: InputEvent) => {
    if (!NE.cross || !inDoc(e.target) || e.inputType.startsWith("format")) return;
    e.preventDefault();
    if (e.inputType.startsWith("delete")) noteCrossCut();
    else if (e.inputType === "insertText" || e.inputType === "insertReplacementText") noteCrossCut(e.data ?? e.dataTransfer?.getData("text/plain") ?? "");
  });
  add(document, "compositionstart", (e: CompositionEvent) => {
    if (NE.cross && inDoc(e.target)) noteCrossCut();
    NE.typing = inDoc(e.target);
  });
  add(document, "compositionend", () => void (NE.typing = false));
  // A click away from the comments, on nothing that does something, closes the one that's open.
  add(document, "click", (e: MouseEvent) => {
    const t = elOf(e.target);
    if (!t || t.closest(".note-rail, .nb-tb, .nb-pop, .mention-pop, button, a, .mchip, input, [role=button], .cm")) return;
    noteDeselect();
  });
  // In the words: a block's buttons (its tick, its callout's emoji, + and its handle, Ask), a comment's words, and a
  // note a chip names.
  add(document, "click", (e: MouseEvent) => {
    const t = elOf(e.target);
    if (!t || !inDoc(t)) return;
    const n = noteNow();
    // Folding a toggle and going to a heading change nothing, so anyone reading may.
    const fold = t.closest<HTMLElement>("[data-nb-fold]");
    if (fold) {
      noteSyncAll();
      const b = NE.blocks[Number(fold.dataset.nbFold)];
      if (!openToggles.delete(toggleKey(b))) openToggles.add(toggleKey(b));
      return noteDocDraw();
    }
    const head = t.closest<HTMLElement>("[data-toc]");
    if (head) return void docOf()?.querySelector(`.blk[data-i="${head.dataset.toc}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    const num = t.closest<HTMLElement>(".fnr");
    if (num) {
      const k = NE.blocks.findIndex((b) => b.t === "fn" && `[^${b.label}]` === num.dataset.x);
      return void docOf()?.querySelector(`.blk[data-i="${k}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    if (noteRo(n) && t.closest("[data-nb-emoji], [data-nb-tick], [data-nb-add], [data-nb-grip], .dchip")) return;
    const chip = t.closest<HTMLElement>(".dchip");
    if (chip) return chipMenu(chip);
    const tex = t.closest<HTMLElement>(".tex");
    if (tex) return noteRo(n) ? undefined : texMenu(tex);
    const drawn = t.closest<HTMLElement>("[data-nb-drawn]");
    if (drawn && !t.closest("button, a")) return drawnOpen(Number(drawn.dataset.nbDrawn));
    const q = t.closest<HTMLElement>("[data-nb-q]");
    if (q) {
      noteSyncAll();
      return noteAskAbout(Number(q.dataset.nbQ), unlay(NE.blocks[Number(q.dataset.nbQ)].md).trim());
    }
    // A to-do in a cell is ticked at its box, which is drawn before its words.
    const todo = t.closest<HTMLElement>(".cl--todo");
    if (todo && !noteRo(n) && e.clientX < todo.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(todo).paddingLeft)) {
      const on = !todo.classList.contains("is-done");
      todo.classList.toggle("is-done", on);
      Object.assign(todo.dataset, { l: todo.dataset.l!.replace(/\[[ x]\]/, on ? "[x]" : "[ ]"), n: on ? "✓" : "" });
      cellSync(todo.closest<HTMLElement>(".tc")!);
      return noteDirty();
    }
    const file = t.closest<HTMLAnchorElement>("a[data-h]");
    if (file) {
      e.preventDefault();
      return void window.open(`${file.href}?download=1`, "_self");
    }
    const row = t.closest<HTMLElement>("[data-tb-row]");
    if (row) return tableDo(Number(row.dataset.tbRow), "row", NE.blocks[Number(row.dataset.tbRow)].rows.length, 1);
    const col = t.closest<HTMLElement>("[data-tb-col]");
    if (col) return tableDo(Number(col.dataset.tbCol), "col", NE.blocks[Number(col.dataset.tbCol)].rows[0].length, 1);
    const coem = t.closest<HTMLElement>("[data-nb-emoji]");
    if (coem) {
      const i = Number(coem.dataset.nbEmoji);
      return nbOpen("emoji", coem.getBoundingClientRect(), {
        pick: (em) => {
          NE.blocks[i].emoji = em;
          noteSyncAll();
          noteReshape({ i, off: "end" });
        },
      });
    }
    const tick = t.closest<HTMLElement>("[data-nb-tick]");
    if (tick) {
      const i = Number(tick.dataset.nbTick);
      noteSyncAll();
      NE.blocks[i].done = !NE.blocks[i].done;
      return noteReshape({ i, off: "end" });
    }
    const add_ = t.closest<HTMLElement>("[data-nb-add]");
    if (add_) {
      add_.closest(".blk").classList.add("is-menu");
      return nbOpen("slash", add_.getBoundingClientRect(), { i: Number(add_.dataset.nbAdd) });
    }
    const grip = t.closest<HTMLElement>("[data-nb-grip]");
    if (grip) return noteBlockMenu(Number(grip.dataset.nbGrip), grip.getBoundingClientRect());
    const left = t.closest<HTMLElement>("[data-nb-left]");
    if (left) {
      setNote({ versions: left.dataset.nbLeft });
      return void document.querySelector(".nh-tools")?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    const met = t.closest<HTMLElement>("[data-nb-met]");
    if (met) return void noteMetOk(Number(met.dataset.nbMet), met);
    const ask = t.closest("[data-nb-ask], [data-nb-ask-off]");
    if (ask) {
      const i = Number(ask.closest<HTMLElement>(".blk").dataset.i);
      return ask.matches("[data-nb-ask]") ? noteAskNext(i) : noteAskOff(i);
    }
    const span = t.closest<HTMLElement>(".cm");
    if (span && !t.closest("a")) return noteSetActive(span.dataset.c);
    // A note it names opens it; in the text it's a piece of the words, not a link.
    const named = t.closest<HTMLElement>('.mchip[data-ref^="note:"]');
    if (named) return void (location.hash = noteHref(named.dataset.ref.slice(5)));
  });
  add(document, "mouseover", (e: MouseEvent) => {
    const t = elOf(e.target);
    const id = t?.closest<HTMLElement>(".note-rail .cc[data-cc]")?.dataset.cc || (inDoc(t) ? t.closest<HTMLElement>(".cm")?.dataset.c : null) || null;
    if (id !== hover) {
      hover = id;
      noteDecorate();
    }
  });
  add(document, "input", (e: InputEvent) => {
    const t = elOf(e.target);
    if (!t || !inDoc(t) && t !== docOf()) return;
    if (NE.cross && t === docOf()) {
      noteCrossSync();
      return noteDirty();
    }
    const tc = t.closest<HTMLElement>(".tc");
    if (tc) {
      NE.undo = null;
      if (e.inputType === "insertText" && e.data?.endsWith("$")) texTyped(tc);
      cellSync(tc);
      noteTyped(tc, e, null);
      noteDirty();
      return void requestAnimationFrame(noteLayout);
    }
    const cap = t.closest<HTMLElement>("[data-ncap]");
    if (cap) {
      NE.blocks[Number(cap.dataset.ncap)].alt = cap.textContent.replace(/\s+/g, " ").trim();
      return noteDirty();
    }
    const bt = t.closest<HTMLElement>(".bt");
    if (bt) {
      NE.undo = null;
      const i = Number(bt.closest<HTMLElement>(".blk").dataset.i);
      if (e.inputType === "insertText" && [" ", "`", "-"].includes(e.data) && noteShortcut(i, bt)) return;
      if (e.inputType === "insertText" && e.data?.endsWith("$") && !plainBlock(NE.blocks[i])) texTyped(bt);
      noteSync(i, bt);
      const drawn = bt.closest<HTMLElement>(".blk--drawn")?.querySelector<HTMLElement>("[data-nb-drawn]");
      if (drawn) {
        clearTimeout(drawSoon);
        drawSoon = setTimeout(() => drawn.isConnected && drawBlock(drawn), 300);
      }
      if (NE.blocks[i]?.ask && !bt.querySelector(".mchip[data-m]")) noteAskOff(i);
      noteTyped(bt, e, i);
      noteDirty();
      return void requestAnimationFrame(noteLayout);
    }
    if (t.matches("[data-note-src]")) {
      NE.mdText = cleanMd((t as HTMLTextAreaElement).value);
      return noteDirty();
    }
    const lang = t.closest<HTMLInputElement>("[data-nb-lang]");
    if (lang) {
      NE.blocks[Number(lang.dataset.nbLang)].lang = lang.value.trim().slice(0, 20);
      return noteDirty();
    }
  });
  add(document, "keydown", (e: KeyboardEvent) => {
    const t = elOf(e.target);
    if (!t) return;
    const tc = inDoc(t) ? t.closest<HTMLElement>(".tc") : null;
    if (tc) return cellKey(e, tc);
    if (inDoc(t) && t.closest("[data-ncap]") && e.key === "Enter") return e.preventDefault();
    const bt = inDoc(t) ? t.closest<HTMLElement>(".bt") : null;
    if (bt) return noteKeyBlock(e, bt);
    if (NE.cross && t === docOf()) return noteKeyCross(e);
    // Someone who can't write in it comments on what they selected with the same keys.
    if (getNote().tb && noteRo(noteNow()) && (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "m") {
      e.preventDefault();
      noteCommentSel();
    }
  });
  add(document, "paste", (e: ClipboardEvent) => {
    if (NE.cross && (inDoc(e.target) || e.target === docOf())) {
      const at = noteCrossCut();
      const undo = NE.undo;
      if (at) notePaste(e, at);
      NE.undo = undo;
      return;
    }
    const pics = inDoc(e.target) && !clipText(e.clipboardData) ? picsIn(e.clipboardData) : [];
    const at = inDoc(e.target) ? elOf(e.target).closest<HTMLElement>(".blk") : null;
    if (pics.length && at) {
      e.preventDefault();
      return void noteFiles(pics, Number(at.dataset.i));
    }
    const tc = inDoc(e.target) ? elOf(e.target).closest<HTMLElement>(".tc") : null;
    if (tc) return cellPaste(e, tc);
    const bt = inDoc(e.target) ? elOf(e.target).closest<HTMLElement>(".bt") : null;
    if (bt) notePaste(e, bt);
  });
  add(document, "focusout", (e: FocusEvent) => {
    const t = inDoc(e.target) ? elOf(e.target) : null;
    const tc = t?.closest<HTMLElement>(".tc");
    if (tc && !tc.contains(e.relatedTarget as Node)) setTimeout(() => tc.isConnected && document.activeElement !== tc && cellDraw(tc));
    // A formula or a diagram whose source is left is only what it draws again.
    const blk = t?.closest<HTMLElement>(".blk--drawn.is-editing");
    if (!blk || blk.contains(e.relatedTarget as Node)) return;
    if (unlay(NE.blocks[Number(blk.dataset.i)]?.md).trim()) blk.classList.remove("is-editing");
    requestAnimationFrame(noteLayout);
  });
  add(document, "focusin", (e: FocusEvent) => {
    const drawn = inDoc(e.target) ? elOf(e.target)!.closest<HTMLElement>("[data-nb-drawn]") : null;
    if (drawn && e.target === drawn && drawn.matches(":focus-visible")) return drawnOpen(Number(drawn.dataset.nbDrawn));
    const tc = inDoc(e.target) ? elOf(e.target).closest<HTMLElement>(".tc") : null;
    if (tc) cell = cellOf(tc);
  });
  // Files dropped on the doc go in where they're dropped.
  add(document, "dragover", (e: DragEvent) => {
    if (inDoc(e.target) && !noteRo(noteNow()) && [...(e.dataTransfer?.items || [])].some((x) => x.kind === "file")) e.preventDefault();
  });
  add(document, "drop", (e: DragEvent) => {
    const pics = inDoc(e.target) && !noteRo(noteNow()) ? filesIn(e.dataTransfer) : [];
    if (!pics.length) return;
    e.preventDefault();
    void noteFiles(pics, Number(elOf(e.target).closest<HTMLElement>(".blk")?.dataset.i ?? NE.blocks.length - 1));
  });
  let tbFrame = 0;
  add(document, "selectionchange", () => {
    noteCrossCheck();
    cancelAnimationFrame(tbFrame);
    tbFrame = requestAnimationFrame(() => noteTb());
  });
  // Dragging a block by its handle.
  let dragging: number | null = null;
  add(document, "dragstart", (e: DragEvent) => {
    const g = elOf(e.target)?.closest<HTMLElement>("[data-nb-grip]");
    if (!g) return;
    dragging = Number(g.dataset.nbGrip);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", "");
    const blk = g.closest(".blk");
    e.dataTransfer.setDragImage(blk, 20, 16);
    setTimeout(() => blk.classList.add("is-dragging"));
  });
  add(document, "dragover", (e: DragEvent) => {
    if (dragging == null) return;
    const blk = inDoc(e.target) ? elOf(e.target).closest<HTMLElement>(".blk") : null;
    for (const b of $$(".is-drop-above, .is-drop-below")) b.classList.remove("is-drop-above", "is-drop-below");
    if (!blk || Number(blk.dataset.i) === dragging) return;
    e.preventDefault();
    const r = blk.getBoundingClientRect();
    blk.classList.add(e.clientY < r.top + r.height / 2 ? "is-drop-above" : "is-drop-below");
  });
  add(document, "drop", (e: DragEvent) => {
    if (dragging == null) return;
    e.preventDefault();
    const blk = document.querySelector<HTMLElement>(".is-drop-above, .is-drop-below");
    const from = dragging;
    dragging = null;
    if (!blk) return noteDocDraw();
    noteSyncAll();
    const to = Number(blk.dataset.i) + (blk.classList.contains("is-drop-below") ? 1 : 0);
    const [b] = NE.blocks.splice(from, 1);
    const at = to > from ? to - 1 : to;
    NE.blocks.splice(at, 0, b);
    noteReshape({ i: at, off: "end" });
  });
  add(document, "dragend", () => {
    dragging = null;
    for (const b of $$(".is-dragging, .is-drop-above, .is-drop-below")) b.classList.remove("is-dragging", "is-drop-above", "is-drop-below");
  });
  // A resize moves the comments beside the words.
  let resized: ReturnType<typeof setTimeout>;
  add(window, "resize", () => {
    clearTimeout(resized);
    resized = setTimeout(noteLayout, 80);
  });
  add(window, "pagehide", () => NE.dirty && noteSave({ leaving: true }));
  return () => {
    menu();
    for (const [t, type, fn, capture] of on) t.removeEventListener(type, fn, capture);
    cancelAnimationFrame(tbFrame);
    rawsOff();
    for (const [el, root] of drawnRoots) {
      drawnRoots.delete(el);
      setTimeout(() => root.unmount());
    }
  };
}
