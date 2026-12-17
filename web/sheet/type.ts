// Typing in a cell: in a box over the cell, or in the bar above the grid, which hold the same words. A formula's cells
// are outlined as it's typed, and pressing a cell then names it. A dropdown's cell lists its options, and a person's, the
// people there are.

import { address, isFormula, rangeOf, valueOf } from "../../plugin/shared/sheet.ts";
import type { Cell, Column, Person, Tab } from "../../plugin/shared/sheet.ts";
import { asTyped } from "../../plugin/shared/sheet-values.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";
import { addressed, refsIn } from "../../plugin/shared/sheet-refs.ts";
import { pill } from "./draw.ts";
import type { Grid, Hit } from "./grid.ts";
import { call } from "./store.ts";
import { el } from "./ui.ts";

interface Does {
  grid: Grid;
  bar: HTMLTextAreaElement;
  over: HTMLElement;
  book(): Book;
  tab(): Tab;
  // What was typed, or picked, goes in its cell.
  save(line: number, x: number, what: { text: string } | { cell: Cell | null }): void;
  // It's over: back to the grid, with the cell you're at moved by this much.
  done(down: number, right: number): void;
  // It began, or it's over: the bar shows one or the other.
  shown(): void;
  options(x: number): void;
  open(tab: string): void;
}
interface On {
  tab: string;
  // Where its cell is now, which others may move: found again by its row and its column.
  line: number;
  x: number;
  row: string | null; // null: a line with no row yet
  col: Column;
  was: string;
  head: boolean;
  // Begun by typing: the arrows end it.
  quick: boolean;
}
// What a cell holds as it's typed, its formula by address.
export function typedIn(c: Cell | undefined, col: Column, tab: string, book: Book): string {
  if (c != null && isFormula(c)) return addressed(c.formula, tab, book);
  const v = valueOf(c);
  if (Array.isArray(v)) return v.map((p) => p.name).join(", ");
  return asTyped(c, col, book.shape.locale);
}
const REF_AFTER = /(^=|[(,+\-*/^&<>=:;{]|\bAND|\bOR)\s*$/;
const HUES = 6; // the colours outlines go through (sheet.css)

export class Typing {
  on: On | null = null;
  #d: Does;
  #box: HTMLTextAreaElement;
  #outlines: HTMLElement;
  #list: HTMLElement;
  #choices: { what: "option" | "person"; items: HTMLElement[]; at: number } | null = null;
  #ref: { at: number; to: number; from: Hit } | null = null; // the part that pressing a cell wrote
  #asked = 0;
  constructor(d: Does) {
    this.#d = d;
    this.#outlines = el("div", "outlines");
    this.#box = el("textarea");
    this.#box.id = "edit";
    this.#box.hidden = true;
    this.#box.rows = 1;
    this.#box.spellcheck = false;
    this.#box.setAttribute("aria-label", "Cell");
    this.#list = el("div");
    this.#list.id = "choices";
    this.#list.hidden = true;
    this.#list.setAttribute("role", "listbox");
    d.over.append(this.#outlines, this.#box, this.#list);
    for (const t of [this.#box, d.bar]) {
      t.addEventListener("input", () => this.#typed(t));
      t.addEventListener("keydown", (e) => this.#key(e, t));
      t.addEventListener("blur", (e) => {
        if (!this.on || e.relatedTarget === this.#box || e.relatedTarget === d.bar) return;
        // The window itself lost the keyboard, or something else here took it: what's typed is kept.
        this.commit(0, 0, false);
      });
    }
    this.#list.addEventListener("pointerdown", (e) => e.preventDefault());
  }
  get text(): string {
    return this.#box.value;
  }

  // At the cell you're at. `quick`: begun by a key, which is about to be typed in an empty box.
  start({ quick = false, bar = false }: { quick?: boolean; bar?: boolean } = {}): void {
    const { grid } = this.#d;
    const { line, x } = grid.at;
    const l = grid.view.lines[line];
    const col = grid.view.columns[x];
    if (!l || !col) return;
    const t = this.#d.tab();
    const was = typedIn(l.row?.cells[col.id], col, t.id, this.#d.book());
    this.on = { tab: t.id, line, x, row: l.row?.id ?? null, col, was, head: !!l.row?.head, quick };
    grid.show(line, x);
    this.#set(quick ? "" : was);
    const at = bar ? this.#d.bar : this.#box;
    const touch = matchMedia("(pointer: coarse)").matches;
    const lists = !this.on.head && (col.type === "dropdown" || col.type === "person") && !was.startsWith("=");
    this.#box.hidden = false;
    this.#d.shown();
    // A finger picks from the list: the keyboard would cover it.
    this.#box.inputMode = lists && touch ? "none" : col.type === "number" && !was.startsWith("=") && touch ? "decimal" : "";
    this.place();
    at.focus({ preventScroll: true });
    at.setSelectionRange(at.value.length, at.value.length);
    if (lists) this.#choose(quick ? "" : null);
    this.#outline();
  }
  #set(text: string): void {
    this.#box.value = text;
    this.#d.bar.value = text;
    this.#size();
  }
  #typed(from: HTMLTextAreaElement): void {
    if (!this.on) return;
    (from === this.#box ? this.#d.bar : this.#box).value = from.value;
    this.#ref = null;
    this.#size();
    if (this.#choices || (!this.on.head && (this.on.col.type === "dropdown" || this.on.col.type === "person"))) this.#choose(from.value.startsWith("=") ? false : from.value);
    this.#outline();
  }

  // Over its cell, wherever that is now; none while it's on another tab or scrolled away.
  place(): void {
    const { grid } = this.#d;
    if (this.on) {
      const here = this.on.tab === this.#d.tab().id;
      if (here && !this.#found()) return this.cancel();
      const r = here ? grid.rect({ top: this.on.line, bottom: this.on.line, left: this.on.x, right: this.on.x }) : null;
      this.#box.classList.toggle("is-off", !r || r.cut.left || r.cut.top);
      if (r) Object.assign(this.#box.style, { left: `${r.left - 1}px`, top: `${r.top - 1}px`, minWidth: `${grid.width(this.on.x) + 1}px`, minHeight: `${grid.ROW + 1}px` });
      this.#size();
      this.#listAt();
    }
    this.#outline();
  }
  // Where its cell is among the lines and columns there are now; false when it's gone.
  #found(): boolean {
    return !this.on || this.#find(this.on);
  }
  #find(on: On): boolean {
    const { lines, columns } = this.#d.grid.view;
    if (columns[on.x]?.id !== on.col.id) on.x = columns.findIndex((c) => c.id === on.col.id);
    if (on.row && lines[on.line]?.row?.id !== on.row) on.line = lines.findIndex((l) => l.row?.id === on.row);
    // Someone else made rows where it was blank: the first blank line there is now.
    else if (!on.row && lines[on.line]?.row) on.line = lines.findIndex((l) => !l.row);
    return on.x >= 0 && on.line >= 0;
  }
  #size(): void {
    const b = this.#box;
    if (b.hidden || !this.on) return;
    const room = this.#d.grid.host;
    const left = Number.parseFloat(b.style.left) || 0;
    const top = Number.parseFloat(b.style.top) || 0;
    b.style.maxWidth = `${Math.max(120, room.clientWidth - left - 4)}px`;
    b.style.maxHeight = `${Math.max(60, room.clientHeight - top - 4)}px`;
    b.style.width = "0";
    b.style.height = "0";
    b.style.width = `${b.scrollWidth + 4}px`;
    b.style.height = `${b.scrollHeight + 2}px`;
  }

  /* ---------- its end ---------- */

  commit(down: number, right: number, home = true): void {
    const on = this.on;
    if (!on) return;
    const { text } = this;
    this.#over();
    if (on.tab !== this.#d.tab().id) this.#d.open(on.tab);
    this.#find(on);
    if (text !== on.was) this.#d.save(on.line, on.x, { text });
    if (home) this.#d.done(down, right);
  }
  cancel(): void {
    const on = this.on;
    this.#over();
    if (on && on.tab !== this.#d.tab().id) this.#d.open(on.tab);
    this.#d.done(0, 0);
  }
  #over(): void {
    this.on = null;
    this.#ref = null;
    this.#box.hidden = true;
    this.#list.hidden = true;
    this.#choices = null;
    this.#outlines.replaceChildren();
    this.#d.shown();
  }
  #key(e: KeyboardEvent, t: HTMLTextAreaElement): void {
    if (!this.on || e.isComposing) return;
    const c = this.#choices;
    if (c && (e.key === "ArrowDown" || e.key === "ArrowUp") && c.items.length) {
      this.#mark((c.at + (e.key === "ArrowDown" ? 1 : -1) + c.items.length) % c.items.length);
    } else if (c && c.at >= 0 && (e.key === "Enter" || e.key === "Tab")) {
      c.items[c.at].click();
      if (e.key === "Tab" && !this.on) this.#d.done(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter" && (e.altKey || e.metaKey || e.ctrlKey)) {
      t.setRangeText("\n", t.selectionStart, t.selectionEnd, "end");
      this.#typed(t);
    } else if (e.key === "Enter") this.commit(e.shiftKey ? -1 : 1, 0);
    else if (e.key === "Tab") this.commit(0, e.shiftKey ? -1 : 1);
    else if (e.key === "Escape") this.cancel();
    else if (e.key === "F4" || ((e.metaKey || e.ctrlKey) && e.key === "F4")) this.#hold(t);
    else if (this.on.quick && /^Arrow/.test(e.key) && !e.shiftKey && !e.altKey && !e.metaKey && !this.#names(t)) this.commit(e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0);
    else {
      e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  // F4: the $s of the cell named where you're typing, each in turn.
  #hold(t: HTMLTextAreaElement): void {
    const at = t.selectionStart;
    const r = refsIn(t.value).find((x) => at >= x.at && at <= x.to);
    if (!r) return;
    const one = t.value.slice(r.at, r.to);
    const now = /\$[A-Z]+\$\d/i.test(one) ? 2 : /[A-Z]\$\d/i.test(one) ? 3 : /\$[A-Z]+\d/i.test(one) ? 0 : 1;
    const next = one.replace(/(^|!|:)\$?([A-Za-z]{1,3})\$?(\d+)/g, (_, a, c, n) => `${a}${now === 1 || now === 3 ? "$" : ""}${c}${now === 1 || now === 2 ? "$" : ""}${n}`);
    t.setRangeText(next, r.at, r.to, "end");
    this.#typed(t);
  }

  /* ---------- a formula's cells ---------- */

  #at(): HTMLTextAreaElement {
    return document.activeElement === this.#d.bar ? this.#d.bar : this.#box;
  }
  // Whether a cell pressed now would be named where you're typing.
  #names(t: HTMLTextAreaElement): boolean {
    return t.value.startsWith("=") && (this.#ref ? t.selectionStart === this.#ref.to : REF_AFTER.test(t.value.slice(0, t.selectionStart)) && !/^[\w$("]/.test(t.value.slice(t.selectionEnd)));
  }
  picks(h: Hit, first: boolean): boolean {
    if (!this.on || h.what === "all") return false;
    const t = this.#at();
    if (first && !this.#names(t)) return false;
    const { grid } = this.#d;
    const from = first || !this.#ref ? h : this.#ref.from;
    const y = (line: number) => grid.view.lines[line]?.y ?? line;
    const cols = (a: number, b: number) => `${address(0, a).replace(/\d+$/, "")}:${address(0, b).replace(/\d+$/, "")}`;
    const said = h.what === "letter" ? cols(Math.min(from.x, h.x), Math.max(from.x, h.x)) : h.what === "row" ? `${Math.min(y(from.line), y(h.line)) + 1}:${Math.max(y(from.line), y(h.line)) + 1}` : rangeOf({ top: Math.min(y(from.line), y(h.line)), bottom: Math.max(y(from.line), y(h.line)), left: Math.min(from.x, h.x), right: Math.max(from.x, h.x) });
    const here = this.#d.tab();
    const name = here.id === this.on.tab ? "" : `${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(here.name) && !/^[A-Za-z]{1,3}\d+$/.test(here.name) ? here.name : `'${here.name.replace(/'/g, "''")}'`}!`;
    const [at, to] = this.#ref ? [this.#ref.at, this.#ref.to] : [t.selectionStart, t.selectionEnd];
    t.setRangeText(name + said, at, to, "end");
    (t === this.#box ? this.#d.bar : this.#box).value = t.value;
    this.#ref = { at, to: at + name.length + said.length, from };
    this.#size();
    this.#outline();
    return true;
  }
  // Whether another tab can be opened while a formula's typed, to name cells there.
  away(): boolean {
    if (!this.on || !this.#names(this.#at())) return false;
    this.#d.bar.value = this.#box.value;
    const at = this.#at().selectionStart;
    this.#d.bar.focus({ preventScroll: true });
    this.#d.bar.setSelectionRange(at, at);
    return true;
  }
  #outline(): void {
    const t = this.on && this.text.startsWith("=") ? this.text : "";
    if (!t) return this.#outlines.replaceChildren();
    const { grid } = this.#d;
    const here = this.#d.tab();
    const own = this.on?.tab === here.id;
    const out: HTMLElement[] = [];
    let hue = 0;
    const hues = new Map<string, number>();
    for (const r of refsIn(t)) {
      const k = this.text.slice(r.at, r.to).toUpperCase().replace(/\$/g, "");
      if (!hues.has(k)) hues.set(k, hue++ % HUES);
      if (r.tab == null ? !own : r.tab.toLowerCase() !== here.name.toLowerCase()) continue;
      // The lines of those rows, of the ones shown.
      const { lines } = grid.view;
      let top = r.area.top;
      let bottom = Math.min(r.area.bottom, lines.at(-1)?.y ?? 0);
      if (lines[top]?.y !== top || lines[bottom]?.y !== bottom) {
        top = lines.findIndex((l) => l.y >= r.area.top);
        bottom = lines.findLastIndex((l) => l.y <= r.area.bottom);
        if (top < 0 || bottom < top) continue;
      }
      const at = grid.rect({ ...r.area, top, bottom });
      if (!at) continue;
      const o = el("div", `o-${hues.get(k)}`);
      Object.assign(o.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
      out.push(o);
    }
    this.#outlines.replaceChildren(...out);
  }

  /* ---------- a list to pick from ---------- */

  // The options, or the people, that have these words in them (null: all, as it opens). false: none.
  #choose(words: string | null | false): void {
    if (!this.on || words === false) {
      this.#list.hidden = true;
      this.#choices = null;
      return;
    }
    const { col } = this.on;
    const picked = col.several ? this.text.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const q = (words == null ? "" : col.several ? words.slice(words.lastIndexOf(",") + 1) : words).trim().toLowerCase();
    const items: HTMLElement[] = [];
    const add = (inside: Node | string, run: () => void, on = false) => {
      const b = el("button", `ch${on ? " is-on" : ""}`);
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("role", "option");
      b.append(inside);
      b.onclick = run;
      items.push(b);
    };
    const show = (more: HTMLElement[] = []) => {
      const clear = this.on?.was && !q ? [this.#quiet("Clear", () => this.#take({ cell: null }))] : [];
      this.#list.replaceChildren(...items, ...clear, ...more);
      this.#list.hidden = !items.length && !clear.length && !more.length;
      this.#choices = this.#list.hidden ? null : { what: col.type === "person" ? "person" : "option", items, at: -1 };
      if (this.#choices && q && items.length) this.#mark(0);
      this.#listAt();
    };
    if (col.type === "person") {
      const n = ++this.#asked;
      void call<{ id: string; name: string; avatarUrl?: string }[]>("user.search", { q })
        .catch(() => [])
        .then((people) => {
          if (n !== this.#asked || !this.on) return;
          for (const p of people) {
            const c = el("span", "chip");
            c.append(el("i", "", (p.name.match(/[\p{L}\p{N}]/u)?.[0] || "?").toUpperCase()), p.name);
            add(c, () => this.#take({ cell: { user: p.id, name: p.name } as Person }));
          }
          show();
        });
      return;
    }
    for (const o of col.options || []) {
      if (q && !o.label.toLowerCase().includes(q)) continue;
      const on = picked.includes(o.label);
      add(
        pill(o, o.label),
        () => {
          if (!col.several) return this.#take({ cell: o.label });
          const next = on ? picked.filter((x) => x !== o.label) : [...picked.filter((x) => col.options?.some((y) => y.label === x)), o.label];
          this.#set(next.join(", "));
          this.#choose(null);
        },
        on,
      );
    }
    show([this.#quiet("Edit options", () => ((x) => (this.cancel(), this.#d.options(x)))(this.on!.x))]);
  }
  #quiet(label: string, run: () => void): HTMLElement {
    const b = el("button", "ch is-quiet", label);
    b.type = "button";
    b.tabIndex = -1;
    b.onclick = run;
    return b;
  }
  #take(what: { cell: Cell | null }): void {
    const on = this.on;
    if (!on) return;
    this.#over();
    this.#d.save(on.line, on.x, what);
    this.#d.done(0, 0);
  }
  #mark(i: number): void {
    const c = this.#choices;
    if (!c) return;
    c.at = i;
    c.items.forEach((b, n) => b.classList.toggle("is-at", n === i));
    c.items[i]?.scrollIntoView({ block: "nearest" });
  }
  #listAt(): void {
    if (this.#list.hidden || !this.on) return;
    const r = this.#d.grid.rect({ top: this.on.line, bottom: this.on.line, left: this.on.x, right: this.on.x });
    this.#list.classList.toggle("is-off", !r);
    if (!r) return;
    const { host } = this.#d.grid;
    const tall = this.#list.offsetHeight;
    const under = r.top + r.height + tall <= host.clientHeight || r.top < tall;
    this.#list.style.left = `${Math.max(4, Math.min(r.left, host.clientWidth - this.#list.offsetWidth - 4))}px`;
    this.#list.style.top = `${under ? r.top + r.height + 2 : r.top - tall - 2}px`;
    this.#list.style.maxHeight = `${Math.max(120, Math.min(320, under ? host.clientHeight - r.top - r.height - 8 : r.top - 8))}px`;
  }
}
