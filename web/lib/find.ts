// Find on this page: where words are in what's on screen, as a browser's own find has them. Case and accents don't
// count, any space is a space, and words may run through a link or bold text but not from one block to the next. What a
// box holds and what's in a frame of its own (an artifact) aren't text of this page, so they're not found.

import { fold } from "./find-words.ts";

const NO_TEXT = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "SELECT", "IFRAME", "OBJECT", "CANVAS", "VIDEO", "AUDIO", "svg"]);
// Whether what's in an element can't be seen however far you scroll.
function unseen(el: Element, css: CSSStyleDeclaration): boolean {
  if (css.display === "none" || css.opacity === "0") return true;
  if (css.position !== "absolute" && css.position !== "fixed") return false;
  const r = el.getBoundingClientRect();
  // Words for a screen reader alone, and a drawer that's closed.
  if (css.overflow === "hidden" && r.width <= 1) return true;
  return css.position === "fixed" && r.width > 0 && (r.right <= 0 || r.bottom <= 0 || r.x >= innerWidth || r.y >= innerHeight);
}

// Each place in `root` the words are, in the page's order: at most `max`. `skip`: what's left out, the find bar itself.
export function findIn(root: Element, words: RegExp, max: number, skip: Element | null): Range[] {
  const out: Range[] = [];
  // The block being read: its text, and where each text node starts in that.
  let text = "";
  let nodes: { node: Text; at: number }[] = [];
  const spot = (i: number): [Text, number] => {
    let k = nodes.length - 1;
    while (nodes[k].at > i) k--;
    return [nodes[k].node, i - nodes[k].at];
  };
  const end = () => {
    if (nodes.length) {
      const hay = fold(text);
      words.lastIndex = 0;
      for (let m = words.exec(hay); m && out.length < max; m = words.exec(hay)) {
        const r = document.createRange();
        const [last, at] = spot(m.index + m[0].length - 1);
        r.setStart(...spot(m.index));
        r.setEnd(last, at + 1);
        out.push(r);
      }
    }
    text = "";
    nodes = [];
  };
  const read = (el: Element, seen: boolean) => {
    const closed = el instanceof HTMLDetailsElement && !el.open;
    for (let n = el.firstChild; n && out.length < max; n = n.nextSibling) {
      if (n instanceof Text) {
        if (!seen || closed) continue;
        nodes.push({ node: n, at: text.length });
        text += n.data;
      } else if (n instanceof Element) {
        if (n === skip || NO_TEXT.has(n.tagName) || (closed && n.tagName !== "SUMMARY")) continue;
        if (n.tagName === "BR") {
          text += "\n";
          continue;
        }
        const css = getComputedStyle(n);
        if (unseen(n, css)) continue;
        const runs = css.display === "inline" || css.display === "contents";
        if (!runs) end();
        read(n, css.visibility === "visible");
        if (!runs) end();
      }
    }
  };
  read(root, true);
  end();
  return out;
}

export const sameRange = (a: Range, b: Range) => a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset;

// What cuts long text off on a page, and the button beside it that opens that: a card or a conversation in a list
// (components/Fold.tsx), and a message in a thread (components/thread/Bubble.tsx).
const FOLDS: [cut: string, button: string][] = [
  [".post-fold.is-folded", ":scope > .post-fold-btn, :scope > .post-fold-top > .post-fold-btn"],
  [".cmt-long:not(.is-open) .cmt-bub", ":scope > .cmt-meta > [data-more]"],
];
const FADE = 48; // How much of a fold's edge is too faint to read.
// Opens the folds a place is out of sight in. -> whether there were any.
export function unfold(range: Range): boolean {
  let opened = false;
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    const fold = FOLDS.find(([cut]) => el.matches(cut));
    if (!fold) continue;
    const at = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (at.top >= box.top + (el.matches(".post-fold--end") ? FADE : 0) && at.bottom <= box.bottom - (el.matches(".post-fold--end") ? 0 : FADE)) continue;
    const button = el.parentElement?.querySelector<HTMLElement>(fold[1]);
    button?.click();
    opened ||= !!button;
  }
  return opened;
}

const scrolls = (v: string) => v === "auto" || v === "scroll";
// Into view, in every box it's in that scrolls: to the middle of one where it's out of sight. `top`: how much of the
// window's top a bar covers.
export function showRange(range: Range, top: number): void {
  // Under something that stays where it is as its box scrolls (a sticky heading): scrolling that box does nothing.
  let stays = false;
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    const css = getComputedStyle(el);
    const page = el === document.scrollingElement;
    if (!stays && (page || scrolls(css.overflowY) || scrolls(css.overflowX))) {
      const at = range.getBoundingClientRect();
      const box = page ? new DOMRect(0, top, innerWidth, innerHeight - top) : el.getBoundingClientRect();
      const pad = Math.min(48, box.height / 4);
      if (at.top < box.top + pad || at.bottom > box.bottom - pad) el.scrollTop += (at.top + at.bottom - box.top - box.bottom) / 2;
      if (at.left < box.left || at.right > box.right) el.scrollLeft += (at.left + at.right - box.left - box.right) / 2;
    }
    if (css.position === "fixed") return;
    if (page) return;
    if (css.position === "sticky") stays = true;
    else if (scrolls(css.overflowY)) stays = false;
  }
}
