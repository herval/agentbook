// The grid: columns under their letters, rows of one height beside their numbers, and only the ones in view drawn, so a
// long Sheet scrolls as a short one does. Frozen rows and columns stay in place, by the browser's own sticky boxes.
// What's selected is an area (its corners counted among the rows shown), and the cell you're at. Boxes put over the cells
// (what you type in, the cells a formula names) go where `rect` says, again each time `placed` is called.

import { WIDTH, letters } from "../../plugin/shared/sheet.ts";
import type { Area, Column, SheetRow } from "../../plugin/shared/sheet.ts";

// A row as it's shown: which of the tab's rows (counted from 0), and the row, or null for a blank one under the last.
export interface Line {
  y: number;
  row: SheetRow | null;
}
export interface View {
  columns: Column[];
  lines: Line[];
  // The first lines and columns, held in place.
  held: { rows: number; columns: number };
  // Whether there's a box after the last column to add one.
  adds?: boolean;
}
export interface Hit {
  line: number;
  x: number;
  what: "cell" | "letter" | "row" | "all";
}
interface Draws {
  cell(box: HTMLElement, line: Line, col: Column, x: number): void;
  letter?(box: HTMLElement, col: Column, x: number): void;
  // The cell you're at, or what's selected, changed.
  moved(): void;
  // The cells are somewhere else on the screen, or others are there.
  placed?(): void;
  // A cell pressed, or dragged to, while a formula is typed: whether it's taken for that.
  picks?(h: Hit, first: boolean): boolean;
  // Rows or columns that are selected, dragged to between two others: before `to`.
  drop?(what: "row" | "letter", area: Area, to: number): void;
  resize?(x: number, width: number, done: boolean): void;
  add?(): void;
  // A finger's tap: whether something was done with it but selecting.
  tapped?(h: Hit): boolean;
}
const OVER = 12; // rows drawn past each edge
const ADDS = 44; // how wide the box that adds a column is
const WIDE = 40; // more columns than this, and only those in view are drawn

export class Grid {
  host: HTMLElement;
  view: View = { columns: [], lines: [], held: { rows: 0, columns: 0 } };
  at = { line: 0, x: 0 };
  // The other corner of what's selected.
  to = { line: 0, x: 0 };
  ROW: number;
  HEAD = 28;
  #in: HTMLElement;
  #top: HTMLElement;
  #body: HTMLElement;
  #drawn = new Map<number, HTMLElement>();
  #draws: Draws;
  #lefts: number[] = [];
  #gutter = 44;
  #cols: [number, number] = [0, 0];
  #due = 0;

  constructor(host: HTMLElement, draws: Draws) {
    this.host = host;
    this.#draws = draws;
    this.ROW = matchMedia("(pointer: coarse)").matches ? 40 : 32;
    host.setAttribute("role", "grid");
    host.setAttribute("aria-multiselectable", "true");
    host.tabIndex = 0;
    host.style.setProperty("--row", `${this.ROW}px`);
    host.style.setProperty("--head", `${this.HEAD}px`);
    host.innerHTML = '<div class="in"><div class="top"></div><div class="body"></div></div>';
    this.#in = host.firstElementChild as HTMLElement;
    this.#top = this.#in.children[0] as HTMLElement;
    this.#body = this.#in.children[1] as HTMLElement;
    host.addEventListener("scroll", () => this.#soon(), { passive: true });
    new ResizeObserver(() => this.#sized()).observe(host);
    this.#pointing();
  }

  /* ---------- what it shows ---------- */

  set(view: View): void {
    this.view = view;
    this.#layout();
    this.at = this.#inside(this.at);
    this.to = this.#inside(this.to);
    this.redraw();
  }
  #wide = 0;
  // As many of the frozen columns as leave half of the view for the rest: on a phone, often only the first.
  #holds(): number {
    let n = 0;
    let w = this.#gutter;
    for (const c of this.view.columns.slice(0, this.view.held.columns)) {
      w += c.width || WIDTH;
      if (w > this.host.clientWidth * (n ? 0.5 : 0.7)) break;
      n++;
    }
    return n;
  }
  #held = 0;
  #layout(): void {
    const { columns, lines } = this.view;
    this.#gutter = Math.max(44, 20 + String(lines.at(-1)?.y ?? 0).length * 9);
    this.#lefts = [this.#gutter];
    for (const c of columns) this.#lefts.push(this.#lefts.at(-1)! + (c.width || WIDTH));
    this.#held = this.#holds();
    this.#wide = this.host.clientWidth;
    this.host.style.setProperty("--gutter", `${this.#gutter}px`);
    this.host.setAttribute("aria-rowcount", String(lines.length));
    this.host.setAttribute("aria-colcount", String(columns.length));
    this.#in.style.width = `${this.#lefts.at(-1)! + (this.view.adds ? ADDS : 0)}px`;
    this.#body.style.height = `${(lines.length - this.heldRows) * this.ROW}px`;
  }
  #sized(): void {
    if (this.host.clientWidth !== this.#wide) {
      this.#layout();
      this.redraw();
    } else this.#soon();
  }
  // Frozen rows take half of the view at most.
  get heldRows(): number {
    return Math.max(0, Math.min(this.view.held.rows, this.view.lines.length, Math.floor((this.host.clientHeight || 600) / 2 / this.ROW)));
  }
  width(x: number): number {
    return this.view.columns[x]?.width || WIDTH;
  }
  redraw(): void {
    for (const r of this.#drawn.values()) r.remove();
    this.#drawn.clear();
    this.#cols = this.#inView();
    this.#top.replaceChildren(this.#letters());
    for (let i = 0; i < this.heldRows; i++) this.#top.append(this.#line(i));
    this.#draw();
    this.#draws.placed?.();
  }
  #soon(): void {
    if (!this.#due)
      this.#due = requestAnimationFrame(() => {
        this.#due = 0;
        const [a, b] = this.#inView();
        if (a !== this.#cols[0] || b !== this.#cols[1]) this.redraw();
        else {
          this.#draw();
          this.#draws.placed?.();
        }
      });
  }
  // The columns that scroll and are in view, from and up to, a few at a time.
  #inView(): [number, number] {
    const n = this.view.columns.length;
    if (n <= WIDE) return [this.#held, n];
    const left = this.host.scrollLeft + this.#lefts[this.#held];
    const right = this.host.scrollLeft + this.host.clientWidth;
    const from = this.#lefts.findIndex((x, i) => i >= this.#held && x + (this.width(i) || 0) > left);
    let to = from;
    while (to < n && this.#lefts[to] < right) to++;
    return [Math.max(this.#held, Math.floor((from - 4) / 8) * 8), Math.min(n, Math.ceil((to + 4) / 8) * 8)];
  }
  #draw(): void {
    const held = this.heldRows;
    const top = this.host.scrollTop;
    const first = Math.max(held, held + Math.floor(top / this.ROW) - OVER);
    const last = Math.min(this.view.lines.length, held + Math.ceil((top + this.host.clientHeight) / this.ROW) + OVER);
    for (const [i, r] of this.#drawn)
      if (i >= held && (i < first || i >= last)) {
        r.remove();
        this.#drawn.delete(i);
      }
    const add = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      if (this.#drawn.has(i)) continue;
      const r = this.#line(i);
      r.style.top = `${(i - held) * this.ROW}px`;
      add.append(r);
    }
    this.#body.append(add);
  }
  #box(cls: string, x: number): HTMLElement {
    const c = document.createElement("div");
    c.className = cls;
    c.style.width = `${this.width(x)}px`;
    if (x < this.#held) {
      c.classList.add("is-held");
      if (x === this.#held - 1) c.classList.add("is-edge");
      c.style.left = `${this.#lefts[x]}px`;
    }
    c.dataset.x = String(x);
    return c;
  }
  // A row's boxes: the held ones, room for those out of view, and the ones in view.
  #boxes(row: HTMLElement, make: (x: number) => HTMLElement): void {
    const [from, to] = this.#cols;
    for (let x = 0; x < this.#held; x++) row.append(make(x));
    if (from > this.#held) {
      const gap = document.createElement("div");
      gap.className = "gap";
      gap.style.width = `${this.#lefts[from] - this.#lefts[this.#held]}px`;
      row.append(gap);
    }
    for (let x = from; x < to; x++) row.append(make(x));
  }
  #letters(): HTMLElement {
    const row = document.createElement("div");
    row.className = "r hd";
    row.setAttribute("role", "row");
    const all = document.createElement("div");
    all.className = "g";
    all.dataset.all = "";
    row.append(all);
    this.#boxes(row, (x) => {
      const c = this.#box("l", x);
      c.setAttribute("role", "columnheader");
      c.append(letters(x));
      this.#draws.letter?.(c, this.view.columns[x], x);
      if (this.#inArea(null, x)) c.classList.add("is-on");
      return c;
    });
    if (this.view.adds) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "add";
      b.title = "Add column";
      b.setAttribute("aria-label", "Add column");
      b.textContent = "+";
      b.onclick = () => this.#draws.add?.();
      row.append(b);
    }
    return row;
  }
  #line(i: number): HTMLElement {
    const line = this.view.lines[i];
    const row = document.createElement("div");
    row.className = `r${line.row?.head ? " is-head" : ""}${line.row ? "" : " is-blank"}${i < this.heldRows ? " is-top" : ""}`;
    if (i === this.heldRows - 1) row.classList.add("is-edge");
    row.dataset.i = String(i);
    row.setAttribute("role", "row");
    row.setAttribute("aria-rowindex", String(line.y + 1));
    const g = document.createElement("div");
    g.className = "g";
    g.setAttribute("role", "rowheader");
    g.textContent = String(line.y + 1);
    if (this.#inArea(i, null)) g.classList.add("is-on");
    row.append(g);
    this.#boxes(row, (x) => {
      const c = this.#box("c", x);
      c.setAttribute("role", "gridcell");
      c.setAttribute("aria-colindex", String(x + 1));
      const col = this.view.columns[x];
      this.#draws.cell(c, line, col, x);
      this.#mark(c, i, x);
      return c;
    });
    this.#drawn.set(i, row);
    return row;
  }

  /* ---------- what's selected ---------- */

  get area(): Area {
    return { top: Math.min(this.at.line, this.to.line), bottom: Math.max(this.at.line, this.to.line), left: Math.min(this.at.x, this.to.x), right: Math.max(this.at.x, this.to.x) };
  }
  get many(): boolean {
    return this.at.line !== this.to.line || this.at.x !== this.to.x;
  }
  #inArea(line: number | null, x: number | null): boolean {
    const a = this.area;
    return (line == null || (line >= a.top && line <= a.bottom)) && (x == null || (x >= a.left && x <= a.right));
  }
  #mark(c: HTMLElement, line: number, x: number): void {
    const on = this.at.line === line && this.at.x === x;
    c.classList.toggle("is-at", on);
    c.classList.toggle("is-sel", this.many && this.#inArea(line, x));
    if (on) {
      c.id = "at";
      c.setAttribute("aria-selected", "true");
    } else if (c.id) {
      c.removeAttribute("id");
      c.removeAttribute("aria-selected");
    }
  }
  #marks(): void {
    for (const [i, row] of this.#drawn)
      for (const c of row.children as Iterable<HTMLElement>) {
        if (c.className.startsWith("g ") || c.className === "g") c.classList.toggle("is-on", this.#inArea(i, null));
        else if (c.dataset.x) this.#mark(c, i, Number(c.dataset.x));
      }
    for (const c of this.#top.firstElementChild!.children as Iterable<HTMLElement>) if (c.dataset.x) c.classList.toggle("is-on", this.#inArea(null, Number(c.dataset.x)));
    this.host.setAttribute("aria-activedescendant", "at");
  }
  #inside(p: { line: number; x: number }): { line: number; x: number } {
    return { line: Math.max(0, Math.min(p.line, this.view.lines.length - 1)), x: Math.max(0, Math.min(p.x, this.view.columns.length - 1)) };
  }
  // Go to a cell; `to`: the other corner, to select what's between.
  go(line: number, x: number, { to, show = true }: { to?: { line: number; x: number }; show?: boolean } = {}): void {
    this.at = this.#inside({ line, x });
    this.to = to ? this.#inside(to) : this.at;
    if (show) this.show(this.at.line, this.at.x);
    this.#marks();
    this.#draws.moved();
  }
  extend(line: number, x: number, show = true): void {
    this.to = this.#inside({ line, x });
    if (show) this.show(this.to.line, this.to.x);
    this.#marks();
    this.#draws.moved();
  }
  // Scrolled so that a cell is in view.
  show(line: number, x: number): void {
    const held = this.heldRows;
    const top = this.HEAD + held * this.ROW;
    if (line >= held) {
      const y = (line - held) * this.ROW;
      const room = this.host.clientHeight - top;
      if (y < this.host.scrollTop) this.host.scrollTop = y;
      else if (y + this.ROW > this.host.scrollTop + room) this.host.scrollTop = y + this.ROW - room;
    }
    if (x >= this.#held) {
      const l = this.#lefts[x];
      const left = this.#lefts[this.#held];
      if (l - left < this.host.scrollLeft) this.host.scrollLeft = l - left;
      else if (l + this.width(x) > this.host.scrollLeft + this.host.clientWidth) this.host.scrollLeft = Math.min(l - left, l + this.width(x) - this.host.clientWidth);
    }
    this.#draw();
  }
  // A cell's box in the page, when it's drawn.
  boxOf(line: number, x: number): HTMLElement | null {
    return this.#drawn.get(line)?.querySelector<HTMLElement>(`:scope > [data-x="${x}"]`) || null;
  }
  // Where an area is on the screen, from the grid's own corner: the part of it that's in view, or null. `cut`: whether its
  // start is out of view.
  rect(a: Area): { left: number; top: number; width: number; height: number; cut: { left: boolean; top: boolean } } | null {
    const held = this.heldRows;
    const [x0, y0] = [this.#lefts[this.#held], this.HEAD + held * this.ROW];
    const X = (x: number) => (x < this.#held ? this.#lefts[x] : Math.max(x0, this.#lefts[x] - this.host.scrollLeft));
    const XE = (x: number) => (x < this.#held ? this.#lefts[x + 1] : Math.max(x0, this.#lefts[x + 1] - this.host.scrollLeft));
    const Y = (i: number) => (i < held ? this.HEAD + i * this.ROW : Math.max(y0, y0 + (i - held) * this.ROW - this.host.scrollTop));
    const YE = (i: number) => (i < held ? this.HEAD + (i + 1) * this.ROW : Math.max(y0, y0 + (i + 1 - held) * this.ROW - this.host.scrollTop));
    const [right, bottom] = [Math.min(a.right, this.view.columns.length - 1), Math.min(a.bottom, this.view.lines.length - 1)];
    if (right < a.left || bottom < a.top) return null;
    const [l, t, r, b] = [X(a.left), Y(a.top), Math.min(XE(right), this.host.clientWidth), Math.min(YE(bottom), this.host.clientHeight)];
    if (r <= l || b <= t) return null;
    return { left: l, top: t, width: r - l, height: b - t, cut: { left: a.left >= this.#held && this.#lefts[a.left] - this.host.scrollLeft < x0, top: a.top >= held && (a.top - held) * this.ROW < this.host.scrollTop } };
  }

  /* ---------- by mouse, finger and keys ---------- */

  hit(e: Event): Hit | null {
    const box = (e.target as Element).closest?.<HTMLElement>(".c,.l,.g");
    if (!box || !this.host.contains(box)) return null;
    const line = Number((box.parentElement as HTMLElement).dataset.i ?? 0);
    if (box.classList.contains("c")) return { line, x: Number(box.dataset.x), what: "cell" };
    if (box.classList.contains("l")) return { line: 0, x: Number(box.dataset.x), what: "letter" };
    return { line, x: 0, what: "all" in box.dataset ? "all" : "row" };
  }
  select(h: { line: number; x: number; what: string }, more = false): void {
    const last = { line: this.view.lines.length - 1, x: this.view.columns.length - 1 };
    if (h.what === "cell") return more ? this.extend(h.line, h.x) : this.go(h.line, h.x);
    if (h.what === "all") return this.go(0, 0, { to: last, show: false });
    if (h.what === "letter") return more ? this.extend(last.line, h.x, false) : this.go(0, h.x, { to: { line: last.line, x: h.x }, show: false });
    return more ? this.extend(h.line, last.x, false) : this.go(h.line, 0, { to: { line: h.line, x: last.x }, show: false });
  }
  // Whether all of a row or a column is selected, with a hit on its number or letter.
  whole(h: Hit): boolean {
    const a = this.area;
    if (h.what === "row") return a.left === 0 && a.right === this.view.columns.length - 1 && h.line >= a.top && h.line <= a.bottom;
    return h.what === "letter" && a.top === 0 && a.bottom === this.view.lines.length - 1 && h.x >= a.left && h.x <= a.right;
  }
  // Which side of which row or column the pointer is at: the place something dragged there would go, before it.
  #gap(what: "row" | "letter", e: PointerEvent): number {
    const r = this.host.getBoundingClientRect();
    if (what === "row") {
      const y = e.clientY - r.top - this.HEAD;
      const held = this.heldRows;
      return Math.max(0, Math.min(this.view.lines.length, Math.round((y < held * this.ROW ? y : y + this.host.scrollTop) / this.ROW)));
    }
    const at = e.clientX - r.left;
    const x = at < this.#lefts[this.#held] ? at : at + this.host.scrollLeft;
    let best = 0;
    for (let i = 1; i < this.#lefts.length; i++) if (Math.abs(this.#lefts[i] - x) < Math.abs(this.#lefts[best] - x)) best = i;
    return best;
  }
  #mark0: HTMLElement | null = null;
  #dropAt(what: "row" | "letter" | null, to = 0): void {
    this.#mark0?.remove();
    this.#mark0 = null;
    if (!what) return;
    const m = (this.#mark0 = document.createElement("div"));
    m.className = `drop is-${what}`;
    const held = this.heldRows;
    if (what === "row") m.style.top = `${to <= held && this.host.scrollTop ? this.host.scrollTop + this.HEAD + to * this.ROW : this.HEAD + to * this.ROW}px`;
    else m.style.left = `${to <= this.#held ? this.host.scrollLeft + this.#lefts[to] : this.#lefts[to]}px`;
    this.#in.append(m);
  }
  // Near an edge, what's dragged scrolls it.
  #nudge(e: PointerEvent): void {
    const r = this.host.getBoundingClientRect();
    if (e.clientY > r.bottom - 20) this.host.scrollTop += this.ROW;
    else if (e.clientY < r.top + this.HEAD && e.clientY > 0) this.host.scrollTop -= this.ROW;
    if (e.clientX > r.right - 20) this.host.scrollLeft += 40;
    else if (e.clientX < r.left + this.#gutter) this.host.scrollLeft -= 40;
  }
  #pointing(): void {
    let from: Hit | null = null;
    let way: "select" | "pick" | "move" | "size" = "select";
    let start = { x: 0, y: 0, width: 0 };
    let gap: number | null = null;
    this.host.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const size = (e.target as Element).closest<HTMLElement>(".size");
      if (size) {
        const x = Number(size.parentElement!.dataset.x);
        from = { line: 0, x, what: "letter" };
        way = "size";
        start = { x: e.clientX, y: e.clientY, width: this.width(x) };
        size.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if ((e.target as Element).closest("a,button,input,textarea")) return;
      const h = this.hit(e);
      if (!h) return;
      if (this.#draws.picks?.(h, true)) {
        from = h;
        way = "pick";
        e.preventDefault();
        return;
      }
      if (e.pointerType === "touch") return;
      start = { x: e.clientX, y: e.clientY, width: 0 };
      from = h;
      gap = null;
      way = this.view.adds && !e.shiftKey && this.whole(h) ? "move" : "select";
      if (way === "select") this.select(h, e.shiftKey);
    });
    addEventListener("pointermove", (e) => {
      if (!from) return;
      if (way === "size") return this.#draws.resize?.(from.x, Math.max(24, Math.min(2000, start.width + e.clientX - start.x)), false);
      if (!(e.buttons & 1)) return void (from = null);
      if (way === "move") {
        if (gap == null && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
        const what = from.what as "row" | "letter";
        this.#nudge(e);
        gap = this.#gap(what, e);
        return this.#dropAt(what, gap);
      }
      if (e.target instanceof Node && !this.host.contains(e.target)) return this.#nudge(e);
      const h = this.hit(e);
      if (!h || h.what !== from.what || h.what === "all") return;
      if (way === "pick") this.#draws.picks?.(h, false);
      else this.select(h, true);
    });
    const done = (e: PointerEvent, off = false) => {
      const [h, w, to] = [from, way, gap];
      from = null;
      gap = null;
      this.#dropAt(null);
      if (!h) return;
      if (w === "size") this.#draws.resize?.(h.x, Math.max(24, Math.min(2000, start.width + e.clientX - start.x)), true);
      if (w !== "move" || off) return;
      const a = this.area;
      if (to == null) this.select(h);
      else if (h.what === "row" ? to < a.top || to > a.bottom + 1 : to < a.left || to > a.right + 1) this.#draws.drop?.(h.what as "row" | "letter", a, to);
    };
    addEventListener("pointerup", (e) => done(e));
    addEventListener("pointercancel", (e) => done(e, true));
    // A finger that scrolls doesn't select: one that taps does.
    this.host.addEventListener("click", (e) => {
      if ((e as PointerEvent).pointerType !== "touch" || (e.target as Element).closest("a,button,input,textarea,.size")) return;
      const h = this.hit(e);
      if (h && !this.#draws.tapped?.(h)) this.select(h);
    });
  }
  // The arrows and the keys like them. -> whether it was one.
  key(e: KeyboardEvent): boolean {
    const far = e.metaKey || e.ctrlKey;
    const p = e.shiftKey ? this.to : this.at;
    const page = Math.max(1, Math.floor((this.host.clientHeight - this.HEAD) / this.ROW) - this.heldRows - 1);
    const last = { line: this.view.lines.length - 1, x: this.view.columns.length - 1 };
    let to: { line: number; x: number } | null = null;
    if (e.key === "ArrowDown") to = { line: far ? this.#edge(p, 1, 0) : p.line + 1, x: p.x };
    else if (e.key === "ArrowUp") to = { line: far ? this.#edge(p, -1, 0) : p.line - 1, x: p.x };
    else if (e.key === "ArrowRight") to = { line: p.line, x: far ? this.#edge(p, 0, 1) : p.x + 1 };
    else if (e.key === "ArrowLeft") to = { line: p.line, x: far ? this.#edge(p, 0, -1) : p.x - 1 };
    else if (e.key === "PageDown") to = { line: p.line + page, x: p.x };
    else if (e.key === "PageUp") to = { line: p.line - page, x: p.x };
    else if (e.key === "Home") to = { line: far ? 0 : p.line, x: 0 };
    else if (e.key === "End") to = { line: far ? last.line : p.line, x: last.x };
    else if (far && e.key === "a") {
      this.select({ line: 0, x: 0, what: "all" });
      return true;
    }
    if (!to) return false;
    if (e.shiftKey) this.extend(to.line, to.x);
    else this.go(to.line, to.x);
    return true;
  }
  // With ⌘, to the end of the cells that hold something, or to the next that does.
  #edge(p: { line: number; x: number }, dy: number, dx: number): number {
    const { lines, columns } = this.view;
    const has = (l: number, x: number) => lines[l]?.row?.cells[columns[x]?.id] != null;
    let { line, x } = p;
    const inside = () => line + dy >= 0 && line + dy < lines.length && x + dx >= 0 && x + dx < columns.length;
    const step = () => ((line += dy), (x += dx));
    if (inside()) step();
    const on = has(line, x);
    while (inside() && (on ? has(line + dy, x + dx) : !has(line, x))) step();
    return dy ? line : x;
  }
}
