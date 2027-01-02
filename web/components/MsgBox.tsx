// app.ts msgBox and the <ab-box> it was: the box you write a message in, with @ to name a page, a widget, a note, a
// workspace, a task, a group or an agent (each a chip in the text, lib/mentions.tsx), pasted pictures, and its draft
// kept by `draft` (lib/hooks.ts useDraft). ⌘Enter / Enter sends, as the old box did, but on a phone or a tablet
// Enter is a new line (enterSends).
/* A message box: what you write to an agent in. It's contenteditable, so a page or a widget you name shows as a
   chip, and it keeps a textarea's ways: `value` is its text with each chip as its token, and setting it makes the
   chips again, so drafts, sending and clearing work as they do for a textarea. It takes plain text only: pasting
   drops the formatting, and so does a drop. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { fitting, getJSON, query } from "../lib/api.ts";
import type { FlowMention } from "../../plugin/shared/api.ts";
import { FlowTarget, type FlowBox } from "./bar/flow-mention.tsx";
import { toast } from "../lib/toast.ts";
import { clipText } from "../lib/clip.ts";
import { useDraft } from "../lib/hooks.ts";
import { agentNamed, boxHtml, chipHtml, groupNamed, guestChipHtml, isAgentPick, mentioned, mentionKey, mentionRows, noteNamed, personNamed, taskNamed, threadNamed, wsNamed } from "../lib/mentions.tsx";
import type { AgentPick, Asks, MentionRow, Named } from "../lib/mentions.tsx";
import { takeRows, useApp } from "../lib/store.ts";
import { useShallow } from "zustand/react/shallow";
import type { Thread } from "../lib/types.ts";
import { MentionPop } from "./bar/mention-pop.tsx";
import { presetMentions } from "./bar/presets.tsx";
import { stage } from "./thread/staged.tsx";
import { groupCss, hueCss, isTalkId, pageCss } from "../lib/format.ts";

// <ab-box>, the page's own box to type in, as JSX knows it.
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ab-box": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}

// What a box's Enter says beyond its text: ⌘Enter (Ctrl+Enter off a Mac) or ⌥Enter, Send now, where a box queues
// while its thread works.
export interface SendHow {
  now: boolean;
}
export interface MsgBoxProps {
  flow?: FlowBox;
  flowInHeader?: boolean;
  draft: string;
  placeholder: string;
  label: string;
  off?: boolean;
  className?: string;
  // The page the box is about, for what a bare @widget names: the one its thread starts on or is on. Left out, the
  // page you're on; "new" (a page to make) is none.
  page?: string | null;
  // Enter sends (Shift+Enter is a new line; on a phone or a tablet, Enter too: enterSends): its text, chips as their
  // tokens, untrimmed; whoever sends checks it's not empty (files may go without words). Without onSend, Enter is a
  // new line too.
  onSend?: (text: string, how: SendHow) => void;
  autoFocus?: boolean;
  // Keys, before the box's own (Enter sends): calling preventDefault keeps them from it. The @ list's keys come first.
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  // After each change to the box: its text, and the box (a thread's box shows its slash commands, who it's to).
  onInput?: (text: string, box: HTMLElement) => void;
  // The box itself (to focus it, or read its agent chips, `[data-to]`). It's an AbBox: `.value` is its text.
  boxRef?: React.Ref<HTMLElement>;
  // Whether @ offers your groups and tasks, which put its thread in or on them (the old canLink): the composer, or a
  // thread's reply box; not a thread of yours, nor the composer starting one.
  links?: boolean;
  // The agents @ offers first (a thread's guests, guestRows; a thread of yours, talkRows), for the words typed after
  // the @ (rows with `hay` are narrowed to them here), and `before`, the box's text before it: a thread's box offers
  // to bring one in only where the message is to them; further on, where an @ mentions one, only who's in it (atRows).
  // A pick is a chip with `data-to`, which reads as its name.
  agentRows?: (words: string[], before: string) => AgentPick[];
  // Whether @ offers your presets where `agentRows` has none: a box an agent of yours reads, which can bring one in.
  // `onPreset`: one picked at the start of the box, by its name. -> whether the box's owner took it (the composer, which
  // starts with it), so that no chip is left in the text.
  presets?: boolean;
  onPreset?: (name: string) => boolean;
  // In a comment's box, on a doc or a page: who an @ typed after `before` asks (null: nobody, the comment's for someone
  // already), which @ lists first. Everything else @ lists there is only named.
  asks?: (before: string) => Asks | null;
  // The thread this box belongs to, omitted from @'s context-thread suggestions.
  thread?: string | null;
  // Where files pasted or dropped on it (or its form) are attached (thread/staged.tsx stage): "launch" for the
  // composer, "c:<thread>" for a reply box, which are its draft key's by default; null takes no files.
  stageKey?: string | null;
  id?: string;
}

// The page's own box, as other code reaches it (boxRef): a textarea's `value` and setSelectionRange.
export interface AbBox extends HTMLElement {
  value: string;
  // As a textarea's, but it only ever puts the cursor at the end, whatever it's given.
  setSelectionRange(start?: number, end?: number): void;
}

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
// A phone or a tablet: a finger for a pointer, and the screen's keyboard, whose Return is too easy to hit mid-thought.
const TOUCH = matchMedia("(pointer: coarse)");
// Whether Enter (without Shift) sends: on a computer, yes; on a phone or a tablet it's a new line, and the Send button
// sends, or ⌘Enter (Ctrl+Enter) or ⌥Enter from a keyboard plugged into one.
export const enterSends = (e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => !TOUCH.matches || e.metaKey || e.ctrlKey || e.altKey;

// A box's text: its words, each chip as its token (an agent's, as its name), its lines as they show.
export function boxText(el: Node): string {
  let out = "";
  let chip = false;
  const add = (s: string) => {
    // Text typed right after a chip is apart from its token.
    if (chip && /^[\w/-]/.test(s)) out += " ";
    chip = false;
    out += s;
  };
  const walk = (node: Node) => {
    for (const n of node.childNodes) {
      if (n instanceof Text) add(n.data);
      else if (n instanceof HTMLElement && n.dataset.ref) {
        add(`@${n.dataset.ref}`);
        chip = true;
      } else if (n instanceof HTMLElement && n.dataset.to) {
        // An agent's (guests): its name, as it reads in the message. Who it goes to is the chip's (boxTargets).
        add(n.textContent);
        chip = true;
      } else if (n.nodeName === "BR") add("\n");
      else if (n.nodeType === 1) {
        if (/^(DIV|P)$/.test(n.nodeName) && out && !out.endsWith("\n")) add("\n");
        walk(n);
      }
    }
  };
  walk(el);
  return out.replace(/\u00a0/g, " ").replace(/\n$/, "");
}
// The cursor, at the end of the box.
export const caretToEnd = (el: HTMLElement) => {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
};
if (!customElements.get("ab-box"))
  customElements.define(
    "ab-box",
    class extends HTMLElement {
      get value() {
        return boxText(this);
      }
      set value(text: string) {
        this.innerHTML = boxHtml(text);
      }
      // As a textarea's, which is only ever used to put the cursor at the end.
      setSelectionRange() {
        caretToEnd(this);
      }
    },
  );

// What a token typed in a box names: "@page/widget"; "@widget", on the box's page (`here`); else "@page".
function namedIn(here: string | null, pid: string | undefined, id: string): Named | null {
  if (pid) {
    const n = mentioned(pid, id);
    return n?.w ? n : null;
  }
  const n = here && mentioned(here, id);
  return n?.w ? n : mentioned(id);
}

// Chips the box holds after an undo or a paste may have lost what makes them chips. Only what's missing is put
// back: any other change to the box would cost it its undo history.
function paintChips(box: HTMLElement) {
  for (const el of box.querySelectorAll<HTMLElement>("[data-ref]")) {
    const ref = el.dataset.ref;
    const ws = ref.startsWith("ws:") && wsNamed(ref.slice(3));
    const t = ref.startsWith("task:") && taskNamed(ref.slice(5));
    const g = ref.startsWith("group:") && groupNamed(ref.slice(6));
    const nt = ref.startsWith("note:") && noteNamed(ref.slice(5));
    const th = ref.startsWith("thread:") && threadNamed(ref.slice(7));
    const ag = ref.startsWith("agent:") && agentNamed(ref.slice(6));
    const [pid, wid] = ref.split("/");
    const n = !ws && !t && !g && !nt && !th && !ag && mentioned(pid, wid);
    const pe = !ws && !t && !g && !nt && !th && !ag && !n && !ref.includes("/") && personNamed(ref);
    if (!ws && !t && !g && !nt && !th && !ag && !pe && (!n || n.gone)) continue;
    if (el.getAttribute("contenteditable") !== "false") el.setAttribute("contenteditable", "false");
    const cls = ws ? "mchip mchip--ws" : t ? `mchip mchip--task${t.done ? " is-done" : ""}` : g ? "mchip mchip--group" : nt ? "mchip mchip--note" : th ? "mchip mchip--thread" : ag ? "mchip mchip--agent" : pe ? "mchip mchip--person" : "mchip";
    if (el.className !== cls) el.className = cls;
    const style = n ? pageCss(n.p) : g ? groupCss(g) : ag ? hueCss(ag.id) : th && th.agent ? hueCss(th.agent) : null;
    if (style && el.getAttribute("style") !== style) el.setAttribute("style", style);
  }
}

// A token typed by hand becomes a chip once a space or a punctuation mark follows it, if it names something.
function chipTyped(box: HTMLElement, here: string | null): boolean {
  const sel = getSelection();
  const node = sel.anchorNode;
  if (!sel.isCollapsed || !(node instanceof Text) || !box.contains(node)) return false;
  const before = node.data.slice(0, sel.anchorOffset).replace(/\u00a0/g, " ");
  const m = before.match(/(^|[\s(])@(?:([a-z0-9][a-z0-9-]*)\/)?([A-Za-z0-9_.-]*[A-Za-z0-9_])[\s.,;:!?)]$/);
  const n = m && (namedIn(here, m[2], m[3]) || (!m[2] && personNamed(m[3]) ? { person: personNamed(m[3]) } : null));
  if (!n) return false;
  const r = document.createRange();
  r.setStart(node, sel.anchorOffset - (m[0].length - m[1].length));
  r.setEnd(node, sel.anchorOffset - 1);
  sel.removeAllRanges();
  sel.addRange(r);
  document.execCommand("insertHTML", false, chipHtml(n));
  paintChips(box);
  // Past what was typed after it. Chrome leaves the cursor inside the chip it just put in, from where moving on a
  // character stays in it (and what's typed next is lost): from there, it goes after the chip's next character.
  const at = sel.anchorNode;
  const chip = (at instanceof Element ? at : at?.parentElement)?.closest(".mchip");
  if (!chip || !box.contains(chip)) sel.modify("move", "forward", "character");
  else {
    const after = document.createRange();
    if (chip.nextSibling instanceof Text && chip.nextSibling.data.length) after.setStart(chip.nextSibling, 1);
    else after.setStartAfter(chip);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }
  return true;
}

// The @ being typed, up to the cursor: from an @ at the start of a word, up to three words, no line break.
function atQuery(): { node: Text; start: number; end: number; q: string } | null {
  const sel = getSelection();
  const node = sel.anchorNode;
  if (!sel.isCollapsed || !(node instanceof Text)) return null;
  const m = node.data.slice(0, sel.anchorOffset).replace(/\u00a0/g, " ").match(/(^|[\s(])@([^\s@]*(?: [^\s@]+){0,2})$/);
  return m && !m[2].endsWith("/") ? { node, start: sel.anchorOffset - m[2].length - 1, end: sel.anchorOffset, q: m[2] } : null;
}

// The box's text before the @ being typed (atQuery's), chips as their tokens.
function textBefore(el: HTMLElement, at: { node: Text; start: number }): string {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(at.node, at.start);
  return boxText(r.cloneContents());
}

const NO_CHROME: unknown[] = [];
// The box. Its text is the draft's as you type; when the draft changes from elsewhere (emptied once it's sent, put
// back when it didn't go, filled in by a task), the box is drawn again from it.
export function MsgBox(p: MsgBoxProps) {
  const ref = useRef<AbBox | null>(null);
  const [draft, setDraftV] = useDraft(p.draft);
  // The chrome its text names things from (below), for a box with something in it: every empty box on the feed drew
  // again on each update of the page's data or rows.
  const chrome = useApp(useShallow((s) => (draft ? [s.data, s.rows, s.more] : NO_CHROME)));
  // The page a box is about: the one its thread starts on or is on, or the page you're on.
  const routePage = useApp((s) => (s.route.name === "page" ? s.route.id || null : null));
  const here = p.page !== undefined ? (p.page && p.page !== "new" ? p.page : null) : routePage;
  const flow = p.flow;
  const target = flow?.row;
  const stageKey = target ? null : p.stageKey !== undefined ? p.stageKey : p.draft === "launch" || p.draft.startsWith("c:") ? p.draft : null;
  const links = !!p.links;
  // The @ list, while it's open: what's typed after the @, its rows, the one picked.
  const [mp, setMp] = useState<{ q: string; rows: MentionRow[]; sel: number; before: string; moved?: boolean } | null>(null);
  // The text this box last wrote to its draft, so its own typing doesn't draw it again.
  const wrote = useRef<string | null>(null);

  const boxRef = p.boxRef;
  const setRef = useCallback(
    (el: HTMLElement | null) => {
      ref.current = el as AbBox | null;
      if (typeof boxRef === "function") boxRef(el);
      else if (boxRef) (boxRef as React.RefObject<HTMLElement | null>).current = el;
    },
    [boxRef],
  );

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || draft === wrote.current) return;
    wrote.current = draft;
    const had = boxText(el);
    if (had === draft) return;
    el.innerHTML = boxHtml(draft);
    if (document.activeElement === el) caretToEnd(el);
    // Something put under what's there (a pick's line) is in view, in a box as tall as it gets.
    if (had.trim() && draft.startsWith(had.trimEnd())) el.scrollTop = el.scrollHeight;
  }, [draft]);
  // What it names, drawn again as the chrome changes (a page it names arrives, or is renamed), unless you're in it:
  // the box being typed in isn't redrawn. Nor is one holding an agent's chip, which its text doesn't make again.
  useEffect(() => {
    const el = ref.current;
    if (!el || !draft || document.activeElement === el || el.querySelector("[data-to]")) return;
    const html = boxHtml(draft);
    if (el.innerHTML !== html) el.innerHTML = html;
  }, [chrome]);
  useEffect(() => {
    if (p.autoFocus && ref.current) {
      ref.current.focus();
      caretToEnd(ref.current);
    }
  }, []);
  // Formatting keys do nothing, and dropped text comes in plain.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = (e: InputEvent) => {
      if (e.inputType.startsWith("format")) return e.preventDefault();
      const dropped = e.inputType === "insertFromDrop" && e.dataTransfer && !e.dataTransfer.files.length && clipText(e.dataTransfer);
      if (dropped) {
        e.preventDefault();
        document.execCommand("insertText", false, dropped);
      }
    };
    el.addEventListener("beforeinput", before);
    return () => el.removeEventListener("beforeinput", before);
  }, []);
  // Paste or drop files into a reply box or the composer to attach them: dropped anywhere on its form.
  useEffect(() => {
    const el = ref.current;
    if (!el || !stageKey) return;
    const at: HTMLElement = el.closest("form") || el;
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      at.classList.add("is-drop");
    };
    const leave = () => at.classList.remove("is-drop");
    const drop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      at.classList.remove("is-drop");
      stage(stageKey, fitting(files));
    };
    at.addEventListener("dragover", over);
    at.addEventListener("dragleave", leave);
    at.addEventListener("drop", drop);
    return () => {
      at.removeEventListener("dragover", over);
      at.removeEventListener("dragleave", leave);
      at.removeEventListener("drop", drop);
    };
  }, [stageKey]);

  const close = () => setMp(null);
  // The list closes when the window changes size.
  useEffect(() => {
    if (!mp) return;
    addEventListener("resize", close);
    return () => removeEventListener("resize", close);
  }, [!!mp]);
  // Ask only while an @ is open. Neither every card on the feed
  // nor every keystroke should read all of the person's flow definitions.
  const flowUrl = mp && flow?.url || "";
  const suggestions = useRef<{ url: string; rows: FlowMention[] }>(null);
  const rowsFor = (q: string, before: string, extraThreads: Thread[]) => mentionRows(q, here, {
    links, agents: target ? null : agentsAt(before), presets: !target && p.presets ? presetMentions : null, asks: target ? null : p.asks?.(before),
    thread: p.thread, extraThreads,
    flows: flow?.url && suggestions.current?.url === flow.url ? suggestions.current.rows : [],
  });
  // A late reply must not move a keyboard selection onto a different
  // destination. Before the first arrow key, highlight the top result.
  const withRows = (was: typeof mp, rows: MentionRow[]) => {
    const old = was.moved && was.rows[was.sel];
    const index = old ? rows.findIndex((x) => mentionKey(x) === mentionKey(old)) : 0;
    return { ...was, rows, sel: Math.max(0, index) };
  };
  useEffect(() => {
    suggestions.current = null;
    if (!flowUrl) return;
    const controller = new AbortController();
    getJSON<{ flows: FlowMention[] }>(flowUrl, { signal: controller.signal }).catch(() => null).then((answer) => {
      if (controller.signal.aborted) return;
      suggestions.current = { url: flowUrl, rows: answer?.flows || [] };
      setMp((was) => {
        if (!was) return was;
        const extra = searchedThreads.current;
        const rows = rowsFor(was.q, was.before, extra.q === was.q.trim() ? extra.threads : []);
        if (!rows.length && /\s/.test(was.q)) return null;
        return withRows(was, rows);
      });
    });
    return () => controller.abort();
  }, [flowUrl]);
  // Debounced server search for archived/older threads while typing after @ (2+ chars).
  const mpQ = mp?.q.trim() || "";
  const searchedThreads = useRef<{ q: string; threads: Thread[] }>({ q: "", threads: [] });
  useEffect(() => {
    if (!mp || mpQ.length < 2) return;
    let stale = false;
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      query("/api/q/search", { q: mpQ, kind: "thread", limit: 8 }, { signal: ctl.signal })
        .then((res) => {
          if (stale || !res?.hits) return;
          const extra: Thread[] = res.hits
            .filter((h) => h.kind === "thread" && h.id !== p.thread)
            .map((h) => ({
              id: h.id,
              title: h.title,
              label: h.label || null,
              agent: h.agent ?? null,
              archived: !!h.archived,
              updated: h.at,
              started: h.at,
              ...(isTalkId(h.id) ? { talk: true as const } : {}),
            }));
          searchedThreads.current = { q: mpQ, threads: extra };
          setMp((was) => {
            if (!was || was.q.trim() !== mpQ) return was;
            const rows = rowsFor(was.q, was.before, extra);
            return withRows(was, rows);
          });
        })
        .catch(() => {});
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
      ctl.abort();
    };
  }, [!!mp, mpQ, here, links, p.thread, flowUrl]);
  // The agents the list offers for an @ typed after `before`.
  const agentsAt = (before: string) => (p.agentRows ? (words: string[]) => p.agentRows(words, before) : null);
  // @ typed: the list, for what's typed after it. Words typed after an @ that names nothing are just words.
  const mentionOpen = () => {
    const el = ref.current;
    const at = el && el.contains(getSelection().anchorNode) ? atQuery() : null;
    if (!at) return close();
    const extra = searchedThreads.current.q && at.q.trim().startsWith(searchedThreads.current.q) ? searchedThreads.current.threads : [];
    const before = textBefore(el, at);
    const rows = rowsFor(at.q, before, extra);
    if (!rows.length && /\s/.test(at.q) && (!flow?.url || suggestions.current)) return close();
    setMp((was) => was && was.q === at.q && before === was.before ? withRows(was, rows) : { q: at.q, rows, sel: 0, before });
  };
  // A row picked: its chip in place of the @ and what's typed after it, and a space.
  const pick = (i: number) => {
    const el = ref.current;
    const at = atQuery();
    const x = mp?.rows[i];
    const first = !mp?.before.trim();
    close();
    if (!el || !at || !x) return;
    if (!isAgentPick(x) && x.thread) takeRows([x.thread]);
    const r = document.createRange();
    r.setStart(at.node, at.start);
    r.setEnd(at.node, at.end);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    el.focus();
    if (!isAgentPick(x) && x.flow) {
      if (!flow?.url || suggestions.current?.url !== flow.url) return;
      const ref = x.flow.fromThread && "@thread:" + x.flow.fromThread;
      if (ref && !draft.includes(ref)) document.execCommand("insertHTML", false, boxHtml(ref) + "&nbsp;");
      else document.execCommand("delete");
      flow.pick(x.flow);
      return;
    }
    if (!target && first && isAgentPick(x) && x.kind === "mention" && p.onPreset?.(x.name)) return void document.execCommand("delete");
    document.execCommand("insertHTML", false, `${isAgentPick(x) ? guestChipHtml(x) : chipHtml(x)}&nbsp;`);
    paintChips(el);
  };

  const input = (e: React.FormEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el) return;
    const ne = e.nativeEvent as InputEvent;
    // Emptied, it shows its placeholder again (a browser leaves a <br> behind).
    if (!el.textContent && !el.querySelector("[data-ref]")) el.innerHTML = "";
    paintChips(el);
    const typed = ne.inputType === "insertText" && /^[\s.,;:!?)]$/.test(ne.data || "") && chipTyped(el, here);
    const text = boxText(el);
    wrote.current = text;
    setDraftV(text);
    if (typed) close();
    else mentionOpen();
    p.onInput?.(text, el);
  };
  // A multi-word message like "@alex which file?" is already a reply.
  // Until a matching row arrives, never let a background lookup eat Enter.
  const menu = mp && (mp.rows.length || !/\s/.test(mp.q)) ? mp : null;
  const loading = !!flowUrl && suggestions.current?.url !== flowUrl;
  // The @ list's keys come first, then the caller's, then Enter sends (where enterSends; else it's the browser's, a
  // new line).
  const keyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (menu && !e.nativeEvent.isComposing) {
      const n = mp.rows.length;
      let mine = true;
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) setMp({ ...mp, moved: true, sel: (mp.sel + (e.key === "ArrowDown" ? 1 : -1) + n) % n });
      else if ((e.key === "Enter" || e.key === "Tab") && n && !e.shiftKey) pick(mp.sel);
      else if (e.key === "Escape") close();
      else if (e.key === "Enter" && !e.shiftKey && !n && loading && enterSends(e)) { /* a single @name still loading */ }
      else mine = false;
      if (mine) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (target && !flow.busy && !e.nativeEvent.isComposing && (e.key === "Escape" || (e.key === "Backspace" && !draft))) {
      e.preventDefault();
      e.stopPropagation();
      return flow.remove();
    }
    p.onKeyDown?.(e);
    if (e.defaultPrevented || !p.onSend) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends(e)) {
      e.preventDefault();
      if (mp) close();
      const text = boxText(e.currentTarget);
      if (!flow?.send(text)) p.onSend(text, { now: (MAC ? e.metaKey : e.ctrlKey) || e.altKey });
    }
  };
  // Pasted text comes in plain, the tokens in it as chips. Files are attached, text beside them still comes in, and
  // what has no text a page can read stays the browser's to paste. A line of a box is its own element once you've
  // pressed Return, so the target can be inside the box.
  const paste = (e: React.ClipboardEvent<HTMLElement>) => {
    const text = clipText(e.clipboardData);
    const files = [...(e.clipboardData?.files || [])];
    if (text) {
      e.preventDefault();
      const html = boxHtml(text);
      if (html.includes('class="mchip')) document.execCommand("insertHTML", false, html);
      else document.execCommand("insertText", false, text);
    }
    if (files.length && target) {
      e.preventDefault();
      toast("Flows take text only.");
    } else if (files.length && stageKey) {
      e.preventDefault();
      stage(stageKey, fitting(files));
    }
  };

  return (
    <>
      {target && !p.flowInHeader && <FlowTarget flow={flow} />}
      <ab-box
        ref={setRef}
        id={p.id}
        className={p.className}
        contentEditable={(target ? flow.busy : p.off) ? "false" : "true"}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label={target ? "Flow input" : p.label}
        aria-controls={menu ? "mention-pop" : undefined}
        aria-activedescendant={mp?.rows.length ? `mp-${mp.sel}` : undefined}
        data-ph={target ? target.asks || "Run input" : p.placeholder}
        data-draft={p.draft}
        onInput={input}
        onKeyDown={keyDown}
        onPaste={paste}
        onBlur={close}
      />
      {menu && ref.current ? <MentionPop box={ref.current} loading={loading} q={menu.q} rows={menu.rows} sel={menu.sel} here={here} links={links} onPick={pick} /> : null}
    </>
  );
}
