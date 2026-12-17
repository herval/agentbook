// The grid: columns under their letters, rows of one height beside their numbers, and only the ones in view drawn, so a
// long Sheet scrolls as a short one does. Frozen rows and columns stay in place, by the browser's own sticky boxes.
// What's selected is an area (its corners counted among the rows shown), and the cell you're at.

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
}
interface Draws {
  cell(box: HTMLElement, line: Line, col: Column, x: number): void;
  letter?(box: HTMLElement, col: Column, x: number): void;
  // The cell you're at, or what's selected, changed.
  moved(): void;
}
const OVER = 12; // rows drawn past each edge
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
    this.#in.style.width = `${this.#lefts.at(-1)!}px`;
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
  }
  #soon(): void {
    if (!this.#due)
      this.#due = requestAnimationFrame(() => {
        this.#due = 0;
        const [a, b] = this.#inView();
        if (a !== this.#cols[0] || b !== this.#cols[1]) this.redraw();
        else this.#draw();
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
    return row;
  }
  #line(i: number): HTMLElement {
    const line = this.view.lines[i];
    const row = document.createElement("div");
    row.className = `r${line.row?.head ? " is-head" : ""}${i < this.heldRows ? " is-top" : ""}`;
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
  // Where a cell is in the sheet, for what's put over it.
  placeOf(line: number, x: number): { left: number; top: number; width: number; held: boolean; top0: boolean } {
    const held = this.heldRows;
    return { left: this.#lefts[x], top: line < held ? this.HEAD + line * this.ROW : (line - held) * this.ROW, width: this.width(x), held: x < this.#held, top0: line < held };
  }

  /* ---------- by mouse, finger and keys ---------- */

  hit(e: Event): { line: number; x: number; what: "cell" | "letter" | "row" | "all" } | null {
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
  #pointing(): void {
    let from: ReturnType<Grid["hit"]> = null;
    this.host.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || e.button !== 0 || (e.target as Element).closest("a,button,input,textarea,.size")) return;
      const h = this.hit(e);
      if (!h) return;
      this.select(h, e.shiftKey);
      from = h;
    });
    this.host.addEventListener("pointermove", (e) => {
      if (!from || !(e.buttons & 1)) return void (from = null);
      const h = this.hit(e);
      if (h && h.what === from.what && h.what !== "all") this.select(h, true);
    });
    addEventListener("pointerup", () => (from = null));
    // A finger that scrolls doesn't select: one that taps does.
    this.host.addEventListener("click", (e) => {
      if ((e as PointerEvent).pointerType !== "touch" || (e.target as Element).closest("a,button,input,textarea,.size")) return;
      const h = this.hit(e);
      if (h) this.select(h);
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
