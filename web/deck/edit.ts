// Changing a slide's words where they are: a click in a heading, a line, a list or a cell puts the cursor there, and
// what's typed is written to the same element of the slide's file (slide.ts). Enter makes a new line, or a new item in a
// list; what's pasted comes as plain words.

import { unmark } from "./slide.ts";
import type { Drawn } from "./slide.ts";

const WORDS = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "P", "TD", "TH", "UL", "OL", "PRE", "BLOCKQUOTE", "FIGCAPTION"]);
// What a click in `at` changes: the line, the cell or the whole list that's there, or a box with words of its own.
export function wordsAt(at: Element, section: Element): HTMLElement | null {
  if (at.closest("svg, x-embed, x-icon, x-shape, x-connector, img, video, hr")) return null;
  let box: Element | null = null;
  for (let e: Element | null = at; e && e !== section; e = e.parentElement) {
    if (WORDS.has(e.tagName)) {
      // A list in a list is changed with the list it's in.
      box = e;
      if (e.tagName !== "UL" && e.tagName !== "OL") {
        const list = e.closest("ul, ol");
        if (!list || !section.contains(list)) return e as HTMLElement;
      }
    }
  }
  if (box) return box as HTMLElement;
  for (let e: Element | null = at; e && e !== section; e = e.parentElement) if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) return e as HTMLElement;
  return null;
}
// An element's place in its slide, as the same element's in the file.
const placeOf = (el: Element, section: Element): number[] => {
  const out: number[] = [];
  for (let e = el; e !== section && e.parentElement; e = e.parentElement) out.unshift([...e.parentElement.children].indexOf(e));
  return out;
};
const elAt = (section: Element, place: number[]): Element | null => place.reduce<Element | null>((e, i) => e?.children[i] || null, section);

// `file`: the slide's section as the file has it, changed in place. `wrote`: called with each change, as it's typed.
export function editWords(s: Drawn, file: HTMLElement, box: HTMLElement, at: { x: number; y: number } | null, wrote: () => void, done: () => void): void {
  if (box.isContentEditable) return;
  const to = elAt(file, placeOf(box, s.section));
  if (!to || to.tagName !== box.tagName) return;
  const styled = new Set([...box.querySelectorAll("span")].map((x) => x.getAttribute("style") || ""));
  let last = box.innerHTML;
  box.contentEditable = "true";
  box.spellcheck = true;
  box.focus({ preventScroll: true });
  if (at) caretAt(s.host.shadowRoot!, at.x, at.y);
  const write = () => {
    if (box.innerHTML === last) return;
    last = box.innerHTML;
    const copy = box.cloneNode(true) as HTMLElement;
    unmark(copy);
    // What a browser writes as it joins two lines: the size and font the line already has.
    for (const x of copy.querySelectorAll("span, font")) if (!x.className && !styled.has(x.getAttribute("style") || "") && !x.hasAttribute("data-words")) x.replaceWith(...x.childNodes);
    const kept = copy.innerHTML.replace(/&nbsp;/g, " ").replace(/(<br>)\s*$/, "");
    // Its other marks (a step not yet shown) are the file's own.
    to.innerHTML = kept;
    wrote();
  };
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") return box.blur();
    const list = box.tagName === "UL" || box.tagName === "OL";
    if (e.key === "Enter" && (!list || e.shiftKey)) {
      e.preventDefault();
      document.execCommand("insertLineBreak");
    } else if (e.key === "Tab") e.preventDefault(), box.blur();
  };
  const paste = (e: ClipboardEvent) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData?.getData("text/plain") || "").replace(/\r/g, ""));
  };
  const leave = () => {
    write();
    box.removeEventListener("keydown", keys);
    box.removeEventListener("input", write);
    box.removeEventListener("paste", paste);
    box.removeAttribute("contenteditable");
    box.removeAttribute("spellcheck");
    done();
  };
  box.addEventListener("keydown", keys);
  box.addEventListener("input", write);
  box.addEventListener("paste", paste);
  box.addEventListener("blur", leave, { once: true });
}
function caretAt(root: ShadowRoot, x: number, y: number) {
  const d = document as Document & { caretPositionFromPoint?(x: number, y: number, o?: object): { offsetNode: Node; offset: number } | null; caretRangeFromPoint?(x: number, y: number): Range | null };
  const p = d.caretPositionFromPoint?.(x, y, { shadowRoots: [root] });
  const r = !p || !root.contains(p.offsetNode) ? d.caretRangeFromPoint?.(x, y) : null;
  const [node, n] = p && root.contains(p.offsetNode) ? [p.offsetNode, p.offset] : r && root.contains(r.startContainer) ? [r.startContainer, r.startOffset] : [null, 0];
  if (node) getSelection()?.setBaseAndExtent(node, n, node, n);
}

/* ---------- the slides themselves ---------- */

const PLAIN = "<h2>New slide</h2>\n<p>Text</p>";
// A new slide beside another: its look, and a heading and a line to change.
export function newSlide(id: string, beside: HTMLElement | null): string {
  const keep = ["class", "style", "lang", "dir"].map((n) => (beside?.getAttribute(n) ? ` ${n}="${beside.getAttribute(n)!.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"` : "")).join("");
  return `<section id="${id}"${keep}>\n${PLAIN}\n</section>\n`;
}
export function setNotes(section: HTMLElement, text: string): void {
  const a = section.querySelector(":scope > aside");
  const said = text.trim().slice(0, 4000);
  if (!said) return a?.remove();
  if (a) return void (a.textContent = said);
  const aside = section.ownerDocument.createElement("aside");
  aside.textContent = said;
  section.append(aside, "\n");
}
