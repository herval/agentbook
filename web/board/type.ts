// Typing on a whiteboard: a box over the words being changed, as large and as wide as they are, with their marks as they're
// written (**bold**). What's typed is kept as the box goes: by Escape, or a press anywhere else.

import { LABEL_MAX, LINE, WORDS_MAX, linesIn } from "../../plugin/shared/board.ts";
import type { Align } from "../../plugin/shared/board.ts";
import { el } from "../sheet/ui.ts";
import type { Rect } from "./route.ts";
import { FACE, setText, weightOf } from "./text.ts";
import type { View } from "./view.ts";

export interface Typed {
  id: string;
  text: string;
  // Where its words are, on the board. `wrap` false: as wide as what's typed, from its place.
  box: Rect;
  wrap: boolean;
  middle: boolean; // from top to bottom
  size: number;
  align: Align;
  color: string;
  one: boolean; // one line: a section's title, an arrow's label
  hint?: string;
  done(text: string, how: "" | "next" | "back"): void;
  // Tab goes on to another one (a table's cells).
  steps?: boolean;
  ground?: string; // what's behind it
}
export class Typing {
  on: Typed | null = null;
  #box: HTMLTextAreaElement;
  #view: View;
  #shown: () => void;
  constructor(host: HTMLElement, view: View, shown: () => void) {
    this.#view = view;
    this.#shown = shown;
    this.#box = el("textarea");
    this.#box.id = "words";
    this.#box.hidden = true;
    this.#box.spellcheck = false;
    this.#box.setAttribute("aria-label", "Text");
    this.#box.oninput = () => this.place();
    this.#box.onblur = () => this.end();
    this.#box.onpointerdown = (e) => e.stopPropagation();
    this.#box.onkeydown = (e) => {
      e.stopPropagation();
      const far = e.metaKey || e.ctrlKey;
      if (e.isComposing) return;
      if (e.key === "Escape" || (e.key === "Enter" && (far || (this.on?.one && !e.shiftKey)))) this.end();
      else if (e.key === "Tab" && this.on?.steps) this.end(e.shiftKey ? "back" : "next");
      else if (far && (e.key === "b" || e.key === "i")) this.#mark(e.key === "b" ? "**" : "*");
      else return;
      e.preventDefault();
    };
    host.append(this.#box);
  }
  start(t: Typed): void {
    this.end();
    this.on = t;
    const b = this.#box;
    b.value = t.text;
    b.maxLength = t.one ? LABEL_MAX : WORDS_MAX;
    b.placeholder = t.hint || "";
    b.hidden = false;
    Object.assign(b.style, { textAlign: t.align, color: t.color, fontWeight: String(weightOf(t.size)), fontFamily: FACE, background: t.ground || "none", whiteSpace: t.wrap ? "pre-wrap" : "pre" });
    this.place();
    b.focus({ preventScroll: true });
    b.select();
    this.#shown();
  }
  // Kept, and the box away.
  end(how: "" | "next" | "back" = ""): void {
    const t = this.on;
    if (!t) return;
    this.on = null;
    this.#box.hidden = true;
    const text = (t.one ? this.#box.value.replace(/\s*\n\s*/g, " ") : this.#box.value).replace(/\s+$/, "");
    t.done(text, how);
    this.#shown();
  }
  place(): void {
    const t = this.on;
    if (!t) return;
    const b = this.#box;
    const { z } = this.#view;
    const typed = setText(b.value || t.hint || " ", t.size, 0, "left");
    const w = t.wrap ? t.box.w : Math.max(t.size, typed.w + t.size * 0.4);
    const x = t.wrap || t.align === "left" ? t.box.x : t.align === "center" ? t.box.x + (t.box.w - w) / 2 : t.box.x + t.box.w - w;
    Object.assign(b.style, { fontSize: `${t.size * z}px`, lineHeight: String(LINE), width: `${w * z + 2}px`, height: "0px" });
    const h = t.one ? t.size * LINE * z : Math.max(b.scrollHeight, linesIn(b.value).length * t.size * LINE * z);
    const on = this.#view.on({ ...t.box, x });
    Object.assign(b.style, { height: `${h}px`, left: `${on.x - 1}px`, top: `${t.middle ? on.y + Math.max(0, (on.h - h) / 2) : on.y}px` });
  }
  // Marks round what's selected, or taken off.
  #mark(m: string): void {
    const b = this.#box;
    const [from, to] = [b.selectionStart, b.selectionEnd];
    const on = b.value.slice(from - m.length, from) === m && b.value.slice(to, to + m.length) === m;
    if (on) b.setRangeText(b.value.slice(from, to), from - m.length, to + m.length, "select");
    else {
      b.setRangeText(m + b.value.slice(from, to) + m, from, to, "select");
      b.setSelectionRange(from + m.length, to + m.length);
    }
    this.place();
  }
}
