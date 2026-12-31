// What a doc's page does around its words. The words are one text, its Markdown (store.ts's docText): the editor of
// @open-relics/react has that as blocks to type in (DocEdit.tsx), and in Markdown it's one field. What you type is saved a
// second after you stop, and every three while you go on; the server keeps your edits a few minutes apart as one version.
// What others change meanwhile comes in around your cursor (noteTake), and what you both changed is put together
// (plugin/shared/notes-merge.ts).
//
// The comments are beside their words where there's room (A), else one list, what needs you first (B). The editor says
// what the doc's lines are, and shades what it's told to (noteMarks); which of them a comment is on is found in words.ts.
// React draws all of it from the note's store (store.ts), which this changes.
import { flushSync } from "react-dom";
import type { DocBlock, DocLine, DocMark, DocSelection, DocSource } from "@open-relics/react/editor";
import { DEFAULT_KIND, hiddenAgent, inactiveAgent, kindCaps, sortAgents, threadName, waits } from "../../lib/agents.ts";
import { getJSON, post } from "../../lib/api.ts";
import { hue, hueCss, esc } from "../../lib/format.ts";
import { getDraft, putBack, setDraft } from "../../lib/hooks.ts";
import { tellStates } from "../../lib/live-frames.ts";
import { AGENT_MENTION, agentNamed, THREAD_MENTION, threadNamed } from "../../lib/mentions.tsx";
import type { Asks } from "../../lib/mentions.tsx";
import { findIn, inlineHtml, joinBlocks, parseBlocks, standardMd } from "../../lib/notes-md.ts";
import { mergeText } from "../../../plugin/shared/notes-merge.ts";
import { agentOf, allRows, getApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { AgentRow, Thread } from "../../lib/types.ts";
import { forgetRoles, rolesPicked } from "../people/MentionRoles.tsx";
import { groupMentionChip, groupNamed, mentioned, mentionChip, noteMentionChip, noteNamed, slug, taskMentionChip, taskNamed, unseenChip, wsMentionChip, wsNamed } from "./html.ts";
import { docText, getNote, loadNote, noteBox, noteCommentAgent, noteOpen, noteQuestion, noteRo, noteSays, onTake, openSugg, setDocText, setNote } from "./store.ts";
import type { NoteComment, NoteFull } from "./store.ts";
import { blockWords, nearWords, nthOf, partsOf, placeOf, quoteOf, wordsOf } from "./words.ts";
import type { Words } from "./words.ts";

// The open note: the version its words are from (`base`, its id; "" when only what it said is known), what the server has
// of them, of its title and its icon (`saved`, `title0`, `emoji0`), those words as they're shown before you type
// (`shown`), and how much had happened on the note then (`rev`); what's waiting to be saved, since when, and what's on its
// way (`sent`); the element its words are drawn in, and its title's; and its lines, as the editor has them.
export const NE = {
  id: null as string | null,
  base: "",
  rev: 0,
  saved: "",
  shown: "",
  title0: "",
  emoji0: "",
  since: 0,
  sent: null as { text: string; title: string; emoji: string } | null,
  typing: false, // an accent, or a word of Japanese, half typed in Markdown
  dirty: false,
  saving: false,
  timer: undefined as ReturnType<typeof setTimeout> | undefined,
  stale: false,
  doc: null as HTMLElement | null,
  title: null as HTMLElement | null,
  lines: [] as readonly DocLine[],
  source: null as DocSource | null,
  // While what someone else changed comes in: the doc before it, and what each of its lines said.
  before: null as { text: string; said: Set<string> } | null,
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
export const noteThreads = () =>
  allRows()
    .filter(asksThread)
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
    .slice(0, 6);
export const noteNewId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;

/* ---------- the note as the server has it, and saving ---------- */

// The page takes it whole when it's new to it. After that, what changed in it elsewhere (a person typing in it too, an
// agent writing it, an accepted suggestion) goes in around what you've typed since: the editor keeps the cursor on its
// words. When you both changed the same words, what you typed is saved first: the server says which stay.
let behind = 0;
function noteTake(n: NoteFull) {
  if (NE.id !== n.id) {
    const shown = standardMd(n.text);
    Object.assign(NE, { id: n.id, dirty: false, stale: false, base: n.base || "", rev: n.rev || 0, saved: n.text, shown, title0: n.title, emoji0: n.emoji });
    setDocText(shown);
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
  if (n.text !== NE.saved && !noteFold(n)) return noteStale();
  Object.assign(NE, { base: n.base || "", rev: n.rev || 0, saved: n.text, stale: false });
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
// Not now: a save is on its way, or a word is half typed (the editor has its own way with one).
const noteHeld = () => NE.saving || NE.typing;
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
// `n` as it is now with what was typed since: false when both changed the same words.
function noteFold(n: NoteFull): boolean {
  const typed = docText();
  const m = NE.dirty && typed !== NE.shown ? mergeText(NE.saved, typed, n.text) : null;
  if (m?.clashes.length) return false;
  NE.shown = standardMd(n.text);
  if (NE.source && !getNote().md) NE.before = { text: NE.source.text, said: new Set(NE.lines.map(lineSays)) };
  setDocText(m ? standardMd(m.text) : NE.shown);
  return true;
}
const lineSays = ({ text, things }: DocLine) => [text, ...[...things.values()].map(({ source }) => source)].join("\n");
// A new note's page: nothing of the last one's.
export function noteFresh() {
  clearTimeout(NE.timer);
  clearTimeout(staleTimer);
  Object.assign(NE, { id: null, base: "", rev: 0, saved: "", shown: "", title0: "", emoji0: "", since: 0, sent: null, typing: false, dirty: false, saving: false, stale: false, lines: [], source: null, before: null });
  hover = null;
  setDocText("");
}
// A second after you stop, or three after you began.
export function noteDirty() {
  if (noteRo(noteNow())) return;
  if (!NE.dirty) NE.since = Date.now();
  NE.dirty = true;
  clearTimeout(NE.timer);
  NE.timer = setTimeout(noteSave, Math.min(900, Math.max(0, NE.since + 3000 - Date.now())));
}
// Its words, as they were typed.
export function noteTyped(text: string) {
  // What marks a suggestion can't come from typing.
  setDocText(text.replace(/[\u0001-\u0004]/g, ""));
  noteDirty();
}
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
  const words = docText();
  // Words nobody changed stay as they're written there, whatever they're shown as.
  const it = { text: words === NE.shown ? NE.saved : words, title: typed.trim() || "Untitled", emoji: icon || "📄" };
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
  Object.assign(NE, { base: now ? "" : r.data.id || "", rev: r.data.rev || NE.rev, saved: it.text, shown: words, title0: it.title, emoji0: it.emoji });
  if (kept) toast(kept.beside ? "Someone changed the same words: theirs stayed, and yours are a suggestion beside them." : "Someone changed the same words: theirs stayed, and yours are in the doc's versions.");
  if (now || NE.stale) void loadNote();
}

/* ---------- what's named in its words ---------- */

// A token in a note's words that names a page, a widget, a note, a group, a task, a workspace, one of your agents or a thread of theirs
// is a chip. An agent's or a thread's is a name in the words (data-m), a comment's words can be on it.
const noteSayChip = (tok: string, name: string, agent: string) => `<span class="mchip" data-m="${esc(tok)}" style="${hueCss(agent)}">@${esc(name)}</span>`;
export function noteChip(tok: string): string | null {
  const low = tok.toLowerCase();
  if (low.startsWith("note:")) return noteNamed(low.slice(5)) ? noteMentionChip(noteNamed(low.slice(5)), { box: true }) : unseenChip("note", low.slice(5), { box: true });
  if (low.startsWith("group:")) return groupNamed(low.slice(6)) ? groupMentionChip(groupNamed(low.slice(6)), { box: true }) : unseenChip("group", low.slice(6), { box: true });
  if (low.startsWith("task:")) return taskNamed(low.slice(5)) ? taskMentionChip(taskNamed(low.slice(5)), { box: true }) : null;
  if (low.startsWith("ws:")) return wsNamed(low.slice(3)) ? wsMentionChip(wsNamed(low.slice(3)), { box: true }) : null;
  const [pid, wid] = tok.split("/");
  const n = mentioned(pid, wid);
  if (n && !n.gone) return mentionChip(n, { box: true });
  if (wid) return null;
  const who = asked(low);
  return who ? noteSayChip(tok, who.name, who.agent) : unseenChip("page", low, { box: true });
}
// The agent, or the thread, whose name a token is.
function asked(tok: string): { name: string; agent: string } | null {
  const a = noteAgents().find((x) => slug(x.name) === tok);
  if (a) return { name: a.name, agent: a.id };
  const s = allRows().find((x) => x.mine !== false && x.label && slug(x.label) === tok);
  return s ? { name: threadName(s), agent: s.agent } : null;
}

/* ---------- where the comments are, in its words ---------- */

// Its words as its comments have them, worked out once somebody asks.
let known: Words | null = null;
const docWords = (): Words => {
  if (known?.lines !== NE.lines) known = wordsOf(NE.lines, (tok) => (mentioned(tok)?.p ? "" : (asked(tok.toLowerCase())?.name ?? "")));
  return known;
};
const hueOf = (agent: string | null | undefined): Record<string, string> => ({ "--hue": hue(agent)[0], "--tint": hue(agent)[1] });
// A suggestion's words, in the color of the agent that suggested them (a person's, plain); who can edit the doc accepts
// or rejects them in its comment.
function suggestedBy({ by }: ReturnType<typeof openSugg>[number]): { title: string; style: Record<string, string> } {
  const who = by?.user ? (by.user === getApp().me?.username ? "You suggested" : `@${by.user} suggests`) : `${agentOf(by?.agent).name} suggests`;
  return { title: `${who} this${noteRo(noteNow()) ? "" : ": accept or reject it in its comment"}`, style: hueOf(by?.agent) };
}
function instead(s: ReturnType<typeof openSugg>[number]): HTMLElement {
  const el = document.createElement("ins");
  el.className = "sg";
  const { title, style } = suggestedBy(s);
  el.title = title;
  for (const [k, v] of Object.entries(style)) el.style.setProperty(k, v);
  el.innerHTML = inlineHtml(s.replace, { chip: noteChip });
  return el;
}
// The blocks that a suggestion for two changes that met is in: it says what was left out of them.
const metIn = new Set<number>();
export const noteMetIn = (id: number) => metIn.has(id);
// What's marked in the doc's words, as it is now: each open comment's words, what's suggested instead of some, and what's
// done in a cell's list. The editor asks while it draws, so what follows from it is done in a frame.
let frame = 0;
// The blocks that someone else changed, until they've lit up.
const came = new Set<number>();
export function noteMarks(lines: readonly DocLine[], source: DocSource): DocMark[] {
  Object.assign(NE, { lines, source });
  const { before } = NE;
  if (before && before.text !== source.text) {
    for (const line of lines) if (line.text.trim() && !before.said.has(lineSays(line))) came.add(line.id);
    NE.before = null;
  }
  const n = noteNow();
  const pos: Record<string, number> = {};
  const out: DocMark[] = [];
  for (const c of noteOpen(n)) {
    const at = placeOf(docWords(), c.quote || "", c.nth);
    pos[c.id] = !c.quote ? 0 : at ? at[0] : -1;
    if (!at) continue;
    const agent = noteCommentAgent(c);
    const look = { key: c.id, className: ["cm", agent && "is-agent", noteQuestion(c) && "is-sun"].filter(Boolean).join(" "), data: { c: c.id }, ...(agent && { style: hueOf(agent) }) };
    out.push(...partsOf(docWords(), ...at).map((part) => ({ ...part, ...look })));
  }
  metIn.clear();
  const taken: [number, number][] = [];
  for (const s of openSugg(n)) {
    // As it's written there, or as it's shown.
    const find = [s.find, standardMd(s.find)].find((x) => x && findIn(source.text, x) >= 0) || "";
    const from = find ? findIn(source.text, find, s.nth) : -1;
    const free = from >= 0 && !taken.some(([a, z]) => from < z && from + find.length > a);
    const parts = free ? source.letters(from, from + find.length) : [];
    pos[s.id] = parts.length ? from : -1;
    if (!parts.length) continue;
    taken.push([from, from + find.length]);
    const look = { key: s.id, className: "sg", data: { s: s.id }, ...suggestedBy(s) };
    parts.forEach((part, i) => {
      out.push({ ...part, ...look, ...(s.replace && i === parts.length - 1 && { after: () => instead(s) }) });
      if (s.met) metIn.add(part.id);
    });
  }
  for (const { id, cell, text, signs } of lines)
    for (const [from, to] of signs || []) {
      const end = `${text}\n`.indexOf("\n", to);
      if (end > to && /\[x\]/i.test(text.slice(from, to))) out.push({ key: "done", id, cell, from: to, to: end, className: "is-done" });
    }
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (JSON.stringify(pos) !== JSON.stringify(getNote().pos)) setNote({ pos });
    // An agent that isn't named in its line any more isn't asked there.
    const { asks } = getNote();
    const left = Object.entries(asks).filter(([id, { tok }]) => named(Number(id), tok));
    if (left.length < Object.keys(asks).length) setNote({ asks: Object.fromEntries(left) });
    noteDecorate();
    noteLayout();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const id of still ? [] : came) docOf()?.querySelector(`[data-b="${id}"]`)?.animate([{ background: "var(--sun-card)" }, { background: "transparent" }], { id: "came", duration: 1800, easing: "ease-out" });
    came.clear();
  });
  return out;
}
const lineOf = (id: number) => NE.lines.find((line) => line.id === id && !line.cell);
const named = (id: number, tok: string): boolean => {
  const line = lineOf(id);
  return !!line?.names.some(([from, to]) => line.text.slice(from + 1, to) === tok);
};
// The open comment's words and those the pointer's over are shaded deeper than the others.
export function noteDecorate() {
  const { active } = getNote();
  for (const el of $$(".cm[data-c]", docOf() || document.createElement("i"))) {
    el.classList.toggle("is-on", el.dataset.c === active);
    el.classList.toggle("is-hover", el.dataset.c === hover);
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

// A comment on some of the note's words: they're shaded, and its card opens with the box ready. @ an agent in the box, or
// in the text itself (noteAsk), to ask it.
function noteCommentOn({ quote: raw, at }: { quote: string; at: number }) {
  const from = at + raw.length - raw.trimStart().length;
  const quote = raw.trim().slice(0, 2000);
  if (!quote) return;
  const nth = nthOf(docWords(), quote, from);
  noteDropDraft(true);
  const id = noteNewId("c");
  setNote({
    draft: { id, note: NE.id!, quote, nth, msgs: [], draft: true, at: new Date().toISOString(), by: { user: getApp().me?.username }, launch: null, post: null, resolved: null },
    pos: { ...getNote().pos, [id]: from },
  });
  getSelection()?.removeAllRanges();
  noteOpenCard(id);
}
// On what's selected, and on all of a block (or of the nearest that has words, for a picture).
export const noteCommentSel = ({ parts }: DocSelection) => noteCommentOn(quoteOf(docWords(), parts));
export const noteCommentBlock = ({ id }: DocBlock) => {
  const near = nearWords(docWords(), id);
  if (near) noteCommentOn(near);
  else toast("Write something in the doc first, for the comment to sit beside.");
};
// A question about a block, for an agent: a comment on its words (or on the nearest that has some, for a figure), its box
// filled with an agent to ask and the question, for you to send or change.
export function noteAskAbout(id: number, text: string) {
  const n = noteNow();
  const a = noteAgents().find((x) => x.id === n?.made) || noteAgents().find((x) => takesNotes(x.kind)) || noteAgents()[0];
  if (!n || !noteSays(n)) return void toast("Only the people who can comment on this doc ask agents about it.");
  if (!a) return void toast("No agent of yours can work in a doc yet.");
  if (!text) return;
  const near = nearWords(docWords(), id);
  if (!near) return void toast("Write something in the doc first, for the question to sit beside.");
  noteCommentOn(near);
  const draft = getNote().draft?.id;
  if (draft) setDraft(noteBox(draft), `@agent:${a.id} ${text}`);
}
function noteOpenCard(id: string) {
  flushSync(() => setNote({ active: id }));
  noteDecorate();
  const box = document.querySelector<HTMLElement>(`[data-nbox="${CSS.escape(id)}"] ab-box`);
  if (!box) return;
  box.focus({ preventScroll: true });
  getSelection()?.selectAllChildren(box);
  getSelection()?.collapseToEnd();
  if (!noteBeside()) box.scrollIntoView({ block: "center", behavior: "smooth" });
}
// A comment you started and wrote nothing in goes when you click away, and any (`all`) when you start another.
export function noteDropDraft(all = false) {
  const d = getNote().draft;
  if (!d || (!all && getDraft(noteBox(d.id)).trim())) return;
  setDraft(noteBox(d.id), "");
  setNote({ draft: null, ...(getNote().active === d.id ? { active: null } : {}) });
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
  const sun = "rgba(255, 210, 63, 0.28)";
  a.closest("[data-b]")?.animate([{ background: sun }, { background: sun, offset: 0.3 }, { background: "transparent" }], { duration: 1100, easing: "ease-out" });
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
  await post(`/api/notes/${encodeURIComponent(n.id)}/comments/${encodeURIComponent(cid)}/resolve`, { resolved });
  loadNote();
}
// A block two changes met in, looked at.
export async function noteMetOk(md: string) {
  const n = noteNow();
  if (!n) return;
  setNote({ note: { ...n, met: (n.met || []).filter((m) => m.md !== md) } });
  await post(`/api/notes/${encodeURIComponent(n.id)}/met`, { md });
}
// Accepting goes into the note as a version of yours; what you typed before it is saved first.
export async function noteSettle(sid: string, keep: boolean) {
  await noteSave();
  await post(`/api/notes/${encodeURIComponent(noteNow().id)}/suggestions/${encodeURIComponent(sid)}`, { keep });
  loadNote();
}

/* ---------- suggesting other words, by hand ---------- */

// What's selected, when other words can be suggested for it by hand: words on one line that the markdown has as they are,
// and once, so the suggestion lands on these. Null when not.
export function noteSuggestable({ parts }: DocSelection): string | null {
  const find = quoteOf(docWords(), parts).quote.trim();
  return find && !find.includes("\n") && NE.saved.split(find).length === 2 ? find : null;
}
// Other words for what's selected, from someone who can comment on the doc and not change it: the box to write them in,
// then (Enter) a suggestion, in a comment of its own, for who can edit the doc to accept or reject.
export function noteSuggestSel(find: string) {
  const sel = getSelection();
  if (!sel?.rangeCount) return;
  const { left, top, width } = sel.getRangeAt(0).getBoundingClientRect();
  setNote({ suggest: { find, rect: { left, top, width } } });
}
export async function noteSuggest(replace: string | null) {
  const find = getNote().suggest?.find;
  setNote({ suggest: null });
  if (!find || replace == null || replace === find) return;
  const r = await post<{ comment: string }>(`/api/notes/${encodeURIComponent(NE.id!)}/suggestions`, { find, replace });
  if (!r.ok) return;
  toast(`Suggested. @${noteNow()?.owner_name} or someone who can edit the doc accepts it, or not.`);
  await loadNote();
  noteSetActive(r.data.comment);
}

/* ---------- an agent asked in the text ---------- */

/* @ in the text: an agent asked at a point in the note, with nothing selected, to do something there. Picking one
   puts it in the line, where the markdown keeps it, and the line is what you ask: Enter sends it. That's a comment on
   the line, with `spot`, the line as the markdown has it, which the agent is told to work at: what it suggests goes
   there, struck out and written in. A mention you don't send stays a mention. */

export function noteAskArm(id: number, x: { a?: AgentRow; s?: Thread }) {
  const { asks } = getNote();
  if (asks[id]) return;
  const name = x.a ? x.a.name : threadName(x.s!);
  setNote({ asks: { ...asks, [id]: { tok: slug(x.a ? name : x.s!.label), name, agent: x.a ? x.a.id : x.s!.agent, to: x.a ? { agent: x.a.id } : { thread: x.s!.id } } } });
}
export function noteAskOff(id: number) {
  const { [id]: _, ...asks } = getNote().asks;
  setNote({ asks });
}
// The cursor at the end of a line's words, as the editor has it from here on: it goes by what the browser says is
// selected, which that says a moment later.
function noteLineEnd(id: number) {
  const line = docOf()?.querySelector(`[data-b="${id}"] [data-w], [data-b="${id}"][data-w]`);
  if (!line) return;
  getSelection()?.selectAllChildren(line);
  getSelection()?.collapseToEnd();
  document.dispatchEvent(new Event("selectionchange"));
}
// Sent with Enter, which goes on to do what it does at the end of the line: you write on, on a new one under it.
export function noteAskKey(id: number) {
  void noteAsk(id);
  noteLineEnd(id);
}
// Or with its button, which does the same: the editor hears of an Enter as it does from a keyboard on a phone. (What
// document.execCommand puts in, it isn't told of.)
export function noteAskNext(id: number) {
  noteAskKey(id);
  docOf()?.querySelector("[role=textbox]")?.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true }));
}
// The line as the markdown has it, without what makes it a list's or a quote's.
function spotOf(id: number, tok: string): string {
  const { source } = NE;
  const text = source?.text || "";
  for (let k = text.indexOf(`@${tok}`); k >= 0; k = text.indexOf(`@${tok}`, k + 1)) {
    if (!source!.letters(k, k + tok.length + 1).some((part) => part.id === id && !part.cell)) continue;
    const line = text.slice(text.lastIndexOf("\n", k) + 1, `${text}\n`.indexOf("\n", k)).trim();
    const [block, ...more] = parseBlocks(line);
    return !more.length && block?.md?.includes(`@${tok}`) ? block.md : line;
  }
  return "";
}
async function noteAsk(id: number) {
  const n = noteNow();
  const ask = getNote().asks[id];
  if (!ask || !n) return;
  const { tok, name, agent, to } = ask;
  noteAskOff(id);
  const { quote: words, at } = blockWords(docWords(), id);
  const quote = words.trim().slice(0, 2000);
  if (!quote) return;
  const spot = spotOf(id, tok);
  const nth = nthOf(docWords(), quote, at + words.length - words.trimStart().length);
  const cid = noteNewId("c");
  const mid = noteNewId("m");
  const msg = { id: mid, at: new Date().toISOString(), by: { user: getApp().me?.username }, text: quote };
  // It shows at once; the server's version follows. The line is shaded, and you go on writing.
  const c: NoteComment = { id: cid, at: msg.at, by: msg.by, quote, nth, spot, asked: agent, msgs: [msg], launch: null, post: null, thread: null, resolved: null };
  setNote({ note: { ...n, comments: [...(n.comments || []), c] } });
  noteDirty();
  await noteSave();
  const r = await post(`/api/notes/${encodeURIComponent(n.id)}/comments`, { cid, mid, quote, nth, spot, text: quote, to });
  if (r.ok && r.data.queued) toast(waits(r.data, `${name} gets the comment`));
  else if (r.ok && !noteBeside()) toast(`Asked ${name}: its reply shows in the comment, under the doc.`);
  loadNote();
}

/* ---------- the rest of its page ---------- */

// Its icon (the head's), changed.
export const NB_EMOJI = ["📄", "📝", "🚀", "📌", "💡", "✅", "⚠️", "❓", "📨", "🗒️", "📐", "🧪", "🧭", "📚", "💸", "📈", "🔎", "🛠️", "🎯", "🗓️", "🤝", "🧠", "🔥", "⭐"];
export const noteEmojiPick = ({ left, top, bottom }: DOMRect) => setNote({ emojis: { rect: { left, top, bottom }, at: 0 } });
export function noteEmoji(emoji: string | null) {
  setNote({ emojis: null, ...(emoji ? { emoji } : {}) });
  if (emoji) noteDirty();
}
// The Markdown button: the note as its markdown, or back to its blocks (with what was changed there).
export const noteMdToggle = () => setNote({ md: !getNote().md });
export function noteTitleTyped(el: HTMLElement) {
  setNote({ title: el.textContent.replace(/\s+/g, " ").trim() });
  noteDirty();
}
// The cursor at the start of its words: Enter in its title.
export function noteFocus() {
  const words = docOf()?.querySelector<HTMLElement>("[role=textbox], [data-note-src]");
  words?.focus({ preventScroll: true });
  const line = words?.querySelector("[data-w]");
  if (line) getSelection()?.collapse(line, 0);
}

// The page's own listeners, for as long as it's open (NotePage's NoteDoc puts them on, and takes them off as it goes):
// clicks on what a comment is on, the pointer over them, and leaving the page.
export function noteListen(doc: HTMLElement): () => void {
  NE.doc = doc;
  const off = new AbortController();
  const add = <E extends Event>(t: EventTarget, type: string, fn: (e: E) => void) => t.addEventListener(type, fn as EventListener, { signal: off.signal });
  const inDoc = (el: Element | null) => !!el && doc.contains(el);
  // What acts on the selection and the cursor doesn't take the focus.
  add(document, "mousedown", (e: MouseEvent) => void (elOf(e.target)?.closest(".nb-tb button, .nb-pop button, .nb-ask button, .nb-met button") && e.preventDefault()));
  add(document, "click", (e: MouseEvent) => {
    const t = elOf(e.target);
    if (!t) return;
    // A comment's words open it, and a click away from the comments, on nothing that does something, closes the one that's open.
    const span = inDoc(t) && !t.closest("a, button, input") ? t.closest<HTMLElement>(".cm[data-c]") : null;
    if (span) noteSetActive(span.dataset.c!);
    else if (!t.closest(".note-rail, .nb-tb, .nb-pop, .or-ui-pop, .mention-pop, button, a, .mchip, input, [role=button], .cm")) noteDeselect();
  });
  add(document, "mouseover", (e: MouseEvent) => {
    const t = elOf(e.target);
    const id = t?.closest<HTMLElement>(".note-rail .cc[data-cc]")?.dataset.cc || (inDoc(t) ? t!.closest<HTMLElement>(".cm[data-c]")?.dataset.c : null) || null;
    if (id === hover) return;
    hover = id;
    noteDecorate();
  });
  // A resize moves the comments beside the words, and so does what's drawn, folded or typed in them. What's drawn again is
  // shaded as it was.
  let resized: ReturnType<typeof setTimeout>;
  add(window, "resize", () => {
    clearTimeout(resized);
    resized = setTimeout(noteLayout, 80);
  });
  let laid = 0;
  const layout = () => {
    cancelAnimationFrame(laid);
    laid = requestAnimationFrame(noteLayout);
  };
  const drawn = new MutationObserver(() => {
    noteDecorate();
    layout();
  });
  drawn.observe(doc, { childList: true, subtree: true });
  const sized = new ResizeObserver(layout);
  sized.observe(doc);
  add(window, "pagehide", () => void (NE.dirty && noteSave({ leaving: true })));
  return () => {
    off.abort();
    drawn.disconnect();
    sized.disconnect();
    clearTimeout(resized);
    cancelAnimationFrame(laid);
    cancelAnimationFrame(frame);
    if (NE.doc === doc) NE.doc = null;
  };
}
// Blocks as they're said to be the same: as they're written, wherever in a list or a quote they are.
export const noteBlockKey = (md: string): string => {
  const by = /^ */.exec(md)![0];
  return joinBlocks(parseBlocks(by ? md.split("\n").map((line) => (line.startsWith(by) ? line.slice(by.length) : line)).join("\n") : md)).trimEnd();
};
