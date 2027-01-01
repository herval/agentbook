// Comments on words you selected, in a file in the viewer or in an agent's reply. Selecting some shows Comment over them
// (⌘⇧M does the same; at the foot of a phone's screen, whose own menu is over a selection), which opens the box a message
// is written in (SendBox) under them. The words stay shaded, with the comment's number at their end, and the comments wait
// (lib/word-comments.ts): along the viewer's foot, where Send sends them, and over the conversation's own box, whose Send
// takes them with what's typed there. Quotes.tsx draws them in the message they went in.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Icon } from "../Icon.tsx";
import { SendBox, SendButton } from "../SendBox.tsx";
import { sendingDone, sendingStarted } from "../../lib/chrome.ts";
import { showRange, unfold } from "../../lib/find.ts";
import { plural } from "../../lib/format.ts";
import { setDraft } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import type { WordsOn } from "../../lib/said.ts";
import { follow, onScreen, putFixed } from "../../lib/screen.ts";
import type { Box as Room } from "../../lib/screen.ts";
import { threadHref } from "../../lib/route.ts";
import { onWords, pickWords } from "../../lib/select-words.ts";
import type { Picked } from "../../lib/select-words.ts";
import { useSelection } from "../../lib/flow-drafts.ts";
import { useFlowBox } from "../bar/flow-mention.tsx";
import { threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Thread } from "../../lib/types.ts";
import { closeViewer, openFile, openFiles, openPeek, showFile, useViewer } from "../../lib/viewer.ts";
import { closeComment, clearComments, commentsOf, commentsSending, commentsText, dropComment, lightWords, litAt, litSeen, newComment, openComment, placeOf, placeSoon, putBackComments, replyTime, roots, setComment, takeComments, useWordComments, waitingOn, wordDraft, wordFlow } from "../../lib/word-comments.ts";
import type { CommentOn, Root, WordComment } from "../../lib/word-comments.ts";
import { NOW_KEY, nowKey, queues } from "./diff-view.tsx";
import { asMentions } from "./guest-rows.ts";
import { knownFiles } from "./msg-pics.ts";
import { sayToThread } from "./send.ts";
import { commentsWent, markEscNow } from "./viewer-marks.tsx";

const TOUCH = matchMedia("(pointer: coarse)");
const FOOT = matchMedia("(pointer: coarse), (max-width: 640px)");
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const NONE: WordComment[] = [];
const inViewer = (el: Element) => !!el.closest("dialog.viewer");

/* ---------- the box they go with ---------- */
// The box of a conversation on this page, nearest to `from`, and what sends it (CommentsTray keeps it).
const sends = new WeakMap<Element, (now: boolean) => void>();
function boxOf(from: Element | null | undefined, of: string): Element | null {
  const box = `form[data-words-box="${CSS.escape(of)}"]`;
  for (let el = from; el; el = el.parentElement) {
    const form = el.querySelector(box);
    if (form) return form;
  }
  return document.querySelector(box);
}
export const hasBox = (of: string) => !!boxOf(null, of);

// All of them to their thread from the viewer, in one message (held for after the turn while one runs, unless `now`).
export async function commentsSend(s: Thread, now = false) {
  if (useWordComments.getState().sending[s.id]) return;
  const list = takeComments(s.id);
  if (!list.length) return;
  commentsSending(s.id, true);
  sendingStarted();
  const queue = queues(s) && !now;
  const said = list.map((c) => ({ ...c, text: asMentions(s.id, c.text.trim()) }));
  const viewer = useViewer.getState();
  const r = await sayToThread(s.id, commentsText(said, s.id), { queue, toastIt: false, own: said.map((c) => c.text).join("\n\n") });
  sendingDone();
  commentsSending(s.id, false);
  if (!r.ok) return putBackComments(s.id, list);
  // A new file opened while the message was on the way belongs to a new view.
  if (useViewer.getState() === viewer) useViewer.setState({ open: false, kept: true });
  commentsWent(r, s, list.length, queue);
}

/* ---------- what can be commented on ---------- */
// A file's or a reply's words (`msg`: that message, where nothing around them says so). Without `of` and `on`, nothing in it
// can be.
export function WordsRoot({ of, on, msg, className, children }: { of: string | null | undefined; on: CommentOn | null; msg?: string; className?: string; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const key = of && on ? on.key : "";
  useEffect(() => {
    if (key) roots.set(el.current, { of, on });
  });
  useEffect(() => {
    const root = el.current;
    if (!key) return;
    const { of: all, lit } = useWordComments.getState();
    if (lit?.key === key || (all[of] || NONE).some((c) => c.on.key === key)) placeSoon();
    return () => void roots.delete(root);
  }, [key, of]);
  return (
    <div
      className={className}
      data-msg={msg}
      ref={el}
      onClick={(e) => {
        // The shaded words themselves, as their number does.
        if (!key || !getSelection()?.isCollapsed || (e.target as Element).closest("a, button")) return;
        const c = commentsOf(of).find((x) => x.on.key === key && placeOf(x.id, el.current)?.root === el.current && onWords(placeOf(x.id, el.current).range, e.clientX, e.clientY));
        if (!c) return;
        e.stopPropagation();
        openIn(el.current, of, c.id);
      }}
    >
      {children}
      {key && <Pins of={of} on={key} root={el} />}
    </div>
  );
}
// Which of the places showing the same words its box opens in.
let madeIn: HTMLElement | null = null;
function openIn(root: HTMLElement | null, of: string, id: string) {
  madeIn = root;
  openComment(of, id);
}

// The numbers, each at the end of its words. In a layer of no height at the end of what they're in, so they scroll, fold and
// are cut off with it.
function Pins({ of, on, root }: { of: string; on: string; root: React.RefObject<HTMLDivElement | null> }) {
  const list = useWordComments((s) => s.of[of]) || NONE;
  const placed = useWordComments((s) => s.placed);
  const open = useWordComments((s) => s.open?.id);
  const layer = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<Record<string, [number, number]>>({});
  const mine = list.some((c) => c.on.key === on);
  const measure = () => {
    if (!layer.current) return;
    const from = layer.current.getBoundingClientRect();
    const next: typeof at = {};
    for (const c of commentsOf(of)) {
      const p = c.on.key === on && placeOf(c.id, root.current);
      if (!p || p.root !== root.current) continue;
      const b = [...p.range.getClientRects()].findLast((r) => r.width > 0);
      if (!b) continue;
      // Out of sight in a code block or a table that scrolls sideways.
      const side = p.range.endContainer.parentElement?.closest("pre, .md-tbl")?.getBoundingClientRect();
      if (side && (b.right > side.right + 4 || b.right < side.left)) continue;
      next[c.id] = [Math.round(b.right - from.left), Math.round(b.top - from.top)];
    }
    setAt((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  };
  useLayoutEffect(measure, [placed, list, mine]);
  useEffect(() => {
    const el = root.current;
    if (!mine || !el) return;
    el.addEventListener("scroll", measure, true);
    addEventListener("resize", measure);
    return () => {
      el.removeEventListener("scroll", measure, true);
      removeEventListener("resize", measure);
    };
  }, [mine]);
  if (!mine) return null;
  return (
    <div className="word-pins" data-word-pins="" data-no-words="" ref={layer}>
      {list.map((c, i) =>
        at[c.id] && c.on.key === on ? (
          <button
            key={c.id}
            type="button"
            className={`word-pin${open === c.id ? " is-open" : ""}`}
            style={{ left: at[c.id][0], top: at[c.id][1] }}
            aria-label={`Comment ${i + 1}`}
            onClick={(e) => {
              e.stopPropagation();
              if (open === c.id) closeComment();
              else openIn(root.current, of, c.id);
            }}
          >
            {i + 1}
          </button>
        ) : null,
      )}
    </div>
  );
}

/* ---------- Comment, over what's selected ---------- */
const rootAt = (n: Node | null): [HTMLElement, Root] | null => {
  for (let el = n instanceof HTMLElement ? n : n?.parentElement; el; el = el.parentElement) if (roots.has(el)) return [el, roots.get(el)];
  return null;
};
// Where something beside words may go: what's on screen, and in the viewer its body.
function room(viewer: boolean): Room {
  const s = onScreen();
  const top = document.querySelector(viewer ? "dialog.viewer .viewer-h" : ".top")?.getBoundingClientRect().bottom ?? 0;
  return { ...s, top: Math.max(s.top, Math.min(top, s.bottom - 200)) };
}
const fit = (n: number, size: number, from: number, to: number) => Math.max(from + 8, Math.min(n, to - size - 8));

interface Selected {
  root: HTMLElement;
  of: string;
  on: CommentOn;
  p: Picked;
}
// One for the page, and one in the viewer, which is over everything else.
export function CommentOver({ viewer = false }: { viewer?: boolean }) {
  const [sel, setSel] = useState<Selected | null>(null);
  const now = useRef(sel);
  now.current = sel;
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let down = false;
    let frame = 0;
    let gone: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const s = getSelection();
      const r = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
      const [a, b] = [r && rootAt(r.startContainer), r && rootAt(r.endContainer)];
      const [root, { of, on } = {} as Root] = (a && b && a[0] !== b[0] ? null : a || b) || [];
      const p = root && inViewer(root) === viewer && (viewer || boxOf(root, of)) ? pickWords(root, r) : null;
      clearTimeout(gone);
      if (p) setSel({ root, of, on, p });
      // A phone lets go of the selection before it says the button was pressed.
      else if (now.current) gone = setTimeout(() => setSel(null), TOUCH.matches ? 350 : 0);
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      if (!down) frame = requestAnimationFrame(look);
    };
    const pressed = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || el.current?.contains(e.target as Node)) return;
      down = true;
      setSel(null);
    };
    const letGo = () => {
      down = false;
      soon();
    };
    const key = (e: KeyboardEvent) => {
      if (!now.current || !(MAC ? e.metaKey : e.ctrlKey) || !e.shiftKey || e.key.toLowerCase() !== "m") return;
      e.preventDefault();
      write();
    };
    document.addEventListener("selectionchange", soon);
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("pointerup", letGo, true);
    document.addEventListener("pointercancel", letGo, true);
    document.addEventListener("keydown", key);
    return () => {
      clearTimeout(gone);
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", soon);
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("pointerup", letGo, true);
      document.removeEventListener("pointercancel", letGo, true);
      document.removeEventListener("keydown", key);
    };
  }, [viewer]);
  const place = () => {
    if (!el.current || !now.current || FOOT.matches) return;
    const r = now.current.p.range.getBoundingClientRect();
    const s = room(viewer);
    const [w, h] = [el.current.offsetWidth, el.current.offsetHeight];
    const top = r.top - h - 8 >= s.top + 4 ? r.top - h - 8 : r.bottom + h + 8 <= s.bottom ? r.bottom + 8 : s.top + 8;
    putFixed(el.current, fit(r.left + r.width / 2 - w / 2, w, s.left, s.right), top);
    el.current.style.visibility = r.bottom < s.top || r.top > s.bottom ? "hidden" : "";
  };
  useLayoutEffect(place, [sel]);
  useEffect(() => (sel ? follow(() => el.current, place) : undefined), [sel]);
  const write = () => {
    const s = now.current;
    if (!s) return;
    getSelection()?.removeAllRanges();
    setSel(null);
    madeIn = s.root;
    newComment(s.of, s.on, s.p);
  };
  if (!sel) return null;
  return (
    <div className={`nb-tb words-tb${FOOT.matches ? " is-foot" : ""}`} role="toolbar" ref={el} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <button
        type="button"
        data-comment-words=""
        title={MAC ? "⌘⇧M" : "Ctrl+Shift+M"}
        onClick={(e) => {
          e.stopPropagation();
          write();
        }}
      >
        <Icon name="comment" />
        Comment
      </button>
    </div>
  );
}

/* ---------- its box ---------- */
export function CommentBox({ viewer = false }: { viewer?: boolean }) {
  const open = useWordComments((s) => s.open);
  const c = useWordComments((s) => (s.open ? s.of[s.open.of]?.find((x) => x.id === s.open.id) : null));
  const viewing = useViewer((s) => s.open);
  if (!open || !c || viewer !== viewing || (viewer && c.on.reply)) return null;
  return <OpenBox key={c.id} of={open.of} c={c} fresh={open.fresh} viewer={viewer} />;
}
function OpenBox({ of, c, fresh, viewer }: { of: string; c: WordComment; fresh: boolean; viewer: boolean }) {
  const el = useRef<HTMLFormElement>(null);
  const draft = wordDraft(c.id);
  const thread = threadRow(of);
  const flow = useFlowBox(draft, thread && thread.mine !== false && !thread.archived ? { thread: of } : null,
    () => dropComment(of, c.id), (text) => commentsText([{ ...c, text }], of));
  useWordComments((s) => s.placed);
  const p = placeOf(c.id, madeIn);
  // One whose file is still being read, or whose reply was folded, opens once its words are there, or are found to be gone.
  const [waited, setWaited] = useState(false);
  const ready = !!p || waited;
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 1500);
    return () => clearTimeout(t);
  }, []);
  useLayoutEffect(() => {
    setDraft(draft, c.text);
    return () => setDraft(draft, "");
  }, []);
  // Its words come into view, when it's opened from somewhere else.
  const found = !!p;
  useLayoutEffect(() => {
    if (!p || fresh) return;
    unfold(p.range);
    showRange(p.range, room(viewer).top);
  }, [found]);
  // Under its words, or over them with no room there; without them, by its chip. Always whole, over a phone's keyboard too.
  const place = () => {
    const box = el.current;
    const at = placeOf(c.id, madeIn)?.range.getBoundingClientRect() || document.querySelector(`${viewer ? "dialog.viewer " : ""}[data-word-chip="${c.id}"]`)?.getBoundingClientRect();
    if (!box || !at) return;
    const s = room(viewer);
    const h = box.offsetHeight;
    const top = at.bottom + 8 + h <= s.bottom - 8 ? at.bottom + 8 : at.top - 8 - h;
    putFixed(box, fit(at.left, box.offsetWidth, s.left, s.right), fit(top, h, s.top, s.bottom));
  };
  useLayoutEffect(place);
  useEffect(() => follow(() => el.current, place), []);
  // A click anywhere else on the page closes it, as going to another page does. In the viewer its dialog does that.
  useEffect(() => {
    if (viewer) return;
    document.addEventListener("click", closeComment);
    return () => document.removeEventListener("click", closeComment);
  }, []);
  const page = useApp((s) => `${s.route.name} ${"id" in s.route ? s.route.id : ""}`);
  const was = useRef(page);
  useEffect(() => {
    if (was.current !== page && ready) closeComment();
    was.current = page;
  }, [page]);
  const add = (now = false) => {
    if (!waitingOn(of).some((x) => x.id === c.id)) return;
    const form = viewer ? null : boxOf(p?.root, of);
    closeComment();
    if (now) {
      const s = viewer ? threadRow(of) : null;
      if (s) return void commentsSend(s, true);
      return sends.get(form)?.(true);
    }
    // Enter again sends them.
    requestAnimationFrame(() => (viewer ? document.querySelector<HTMLElement>("[data-comments-send]") : TOUCH.matches ? null : form?.querySelector<HTMLElement>(".text-box :is([contenteditable], textarea)"))?.focus({ preventScroll: true }));
  };
  if (!ready) return null;
  return (
    <form
      className="cmt-form mark-pop word-pop"
      ref={el}
      onClick={(e) => e.stopPropagation()}
      onKeyDownCapture={(e) => e.key === "Escape" && markEscNow()}
      onSubmit={(e) => {
        e.preventDefault();
        if (!flow.send()) add();
      }}
    >
      {!p && <p className="qn-q word-gone">{c.quote}</p>}
      <SendBox
        presets
        flow={flow}
        draft={draft}
        stageKey={null}
        thread={of}
        placeholder="Comment…"
        label="Comment"
        autoFocus
        onClose={closeComment}
        onInput={(text) => setComment(of, c.id, text)}
        onSend={(_, how) => add(how.now)}
        extra={
          fresh ? null : (
            <button className="btn btn--line" type="button" disabled={flow.busy} onClick={() => dropComment(of, c.id)}>
              Remove
            </button>
          )
        }
      >
        <SendButton says={fresh ? "Add" : "Save"} />
      </SendBox>
    </form>
  );
}

/* ---------- those that wait ---------- */
// All but a new one still being written, by their numbers.
const useAdded = (of: string) =>
  useWordComments(useShallow((s) => (s.of[of] || NONE).map((c, i) => ((wordFlow(c) || c.text.trim()) && !(s.open?.fresh && s.open.id === c.id) ? `${i + 1} ${c.id}` : "")).filter(Boolean)));
function goTo(of: string, c: WordComment) {
  const { on } = c;
  const here = [...roots].find(([, r]) => r.of === of && r.on.key === on.key)?.[0] || null;
  if (on.reply) {
    closeViewer();
    if (!here) unfoldReplies(of);
  } else if (!here || !inViewer(here)) {
    if (on.file) {
      openFiles([on.file], 0, on.file.post || of);
      if (on.source) showFile(0, true);
    } else void openPeek(of, on.path.at, "");
  }
  if (on.path) useViewer.setState((s) => ({ pk: { ...s.pk, source: !!on.source } }));
  openIn(here, of, c.id);
}
function Chips({ of, added }: { of: string; added: string[] }) {
  const open = useWordComments((s) => s.open?.id);
  const list = useWordComments((s) => s.of[of]) || NONE;
  return (
    <div className="marks-list">
      {added.map((x) => {
        const [n, id] = x.split(" ");
        const c = list.find((y) => y.id === id);
        return c ? (
          <button
            key={id}
            className={`marks-chip${open === id ? " is-open" : ""}`}
            type="button"
            data-word-chip={id}
            onClick={(e) => {
              e.stopPropagation();
              if (open === id) closeComment();
              else goTo(of, c);
            }}
          >
            <b>{n}</b>
            <span>{wordFlow(c) && `@${wordFlow(c).name} `}{plainMentions(c.text.trim())}</span>
          </button>
        ) : null;
      })}
    </div>
  );
}
function Clear({ of }: { of: string }) {
  const list = useWordComments((s) => s.of[of] || NONE);
  const busy = useSelection((s) => list.some((c) => s[wordDraft(c.id)]?.busy));
  return (
    <button
      className="rp-quiet"
      type="button"
      data-comments-clear=""
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        clearComments(of);
      }}
    >
      Clear
    </button>
  );
}

// Over the conversation's box, whose Send takes them. `send`: what ⌘Enter in a comment's own box does.
export function CommentsTray({ of, form, send }: { of: string; form: React.RefObject<HTMLFormElement | null>; send: (now: boolean) => void }) {
  const added = useAdded(of);
  useEffect(() => void (form.current && sends.set(form.current, send)));
  return added.length ? (
    <div className="words-tray">
      <Chips of={of} added={added} />
      <Clear of={of} />
    </div>
  ) : null;
}
// Along the viewer's foot, with their own Send: `s`, the thread of the file that's open.
export function CommentsFoot({ s }: { s: Thread | null }) {
  const added = useAdded(s?.id || "");
  const sending = useWordComments((st) => !!st.sending[s?.id || ""]);
  if (!s || !added.length) return null;
  const later = queues(s);
  const count = waitingOn(s.id).length;
  return (
    <div className="marks-bar words-foot" onClick={(e) => e.stopPropagation()}>
      <Chips of={s.id} added={added} />
      <Clear of={s.id} />
      {!!count && <button className="btn btn--dark" type="button" data-comments-send="" title={later ? `Goes when this turn ends. ${NOW_KEY.replace("+", "")}-click sends now.` : undefined} disabled={sending} onClick={(e) => void commentsSend(s, nowKey(e))}>
        <Icon name={later ? "clock" : "send"} />
        {`${later ? "Enqueue" : "Send"} ${plural(count, "comment")}`}
      </button>}
    </div>
  );
}

/* ---------- a quote pressed in a message ---------- */
// Where its words are, opened there and lit for a moment. `x`: one of what `on` has, or none, for what they're on.
export function showWords(s: Thread, on: WordsOn, x: WordsOn["items"][number] | null) {
  const { quote, where } = x || { quote: "", where: "" };
  if (on.reply) return void showReply(s.id, on.reply.at, quote, where);
  const { title, at } = on.file;
  if (at && /[/\\]/.test(at)) {
    void openPeek(s.id, at, /^lines? (\d+)/.exec(where || "")?.[1] || "");
    return quote ? lightWords(pathKey(s.id, at), quote, where) : undefined;
  }
  const all = [...knownFiles(s, useApp.getState().open?.detail?.id === s.id ? useApp.getState().open.detail.files : undefined).values()];
  const f = all.filter((y) => y.name === (at || title) && (y.title || y.name) === title).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
  if (!f) return toast(`“${title}” isn't in the thread's files.`);
  openFile({ ...f, post: s.id });
  if (/\.html?$/i.test(f.name)) showFile(0, true);
  if (quote) lightWords(fileKey(f.id), quote, where);
}
// One of a thread's replies, by when it was said. It may be folded under the last few messages, or be on the thread's page only.
async function showReply(of: string, at: string, quote: string, where: string) {
  const here = () => [...roots].filter(([el, r]) => r.of === of && r.on.reply && replyTime(r.on.reply.at) === at && el.isConnected);
  // A different reply from the same minute can still be visible on the card.
  const words = (el: Element) => el.textContent.replace(/\s+/g, "").includes(quote.split("\n")[0].replace(/\s+/g, ""));
  if (!here().some(([el]) => words(el)) && unfoldReplies(of)) {
    for (let i = 0; i < 40; i++) {
      await new Promise((done) => setTimeout(done, 200));
      const replies = here();
      if (replies.some(([el]) => words(el)) || (replies.length && document.getElementById("convo"))) break;
    }
  }
  const said = here();
  if (!said.length) return toast(`The reply from ${at} isn't loaded. Show earlier messages.`);
  // Its details may be folded too.
  const [root, r] = said.find(([el]) => words(el)) || said[0];
  if (!words(root)) root.querySelector<HTMLElement>(".md-fold:not(.is-open)")?.click();
  if (quote) return lightWords(r.on.key, quote, where);
  root.scrollIntoView({ block: "center", behavior: "smooth" });
}
// A thread's whole conversation: here, or on its page. False where it's whole already.
function unfoldReplies(of: string): boolean {
  const all = document.querySelector<HTMLElement>("[data-convo-all]");
  if (all) all.click();
  else if (document.getElementById("convo")) return false;
  else location.hash = threadHref(of, "messages=all");
  return true;
}
export const fileKey = (id: string) => `file:${id}`;
export const pathKey = (thread: string, path: string) => `path:${thread}:${path}`;
// Scrolls to them once they're there.
export function LitWords() {
  const lit = useWordComments((s) => s.lit);
  const placed = useWordComments((s) => s.placed);
  const seen = useRef<unknown>(null);
  useEffect(() => {
    if (!lit || !litAt || seen.current === lit) return;
    seen.current = lit;
    const { range, root } = litAt;
    const go = () => showRange(range, room(inViewer(root)).top);
    if (unfold(range)) setTimeout(go);
    else go();
    litSeen();
  }, [lit, placed]);
  return null;
}
