// What's round a whiteboard, along its top, as its frame can be taller than what's in view: the tools, how close you are
// and its pages. And over what's picked, what can be
// done to it. Their buttons and menus are ../sheet/ui.ts's.

import { INKS, KINDS, SIZES, pagesOf, pxOf } from "../../plugin/shared/board.ts";
import type { Head, Kind } from "../../plugin/shared/board.ts";
import { GONE } from "../../plugin/shared/app-rows.ts";
import { draws, el, icon, iconButton, menu, panel, shut } from "../sheet/ui.ts";
import type { At, Item as Row } from "../sheet/ui.ts";
import { colored, colorsFor, columnAdded, columnRemoved, headed, rowAdded, rowRemoved, withField } from "./change.ts";
import { edge, fill, ink } from "./colors.ts";
import { KEYS, WIDTHS } from "./edit.ts";
import type { Hands, Tool } from "./edit.ts";
import { around } from "./scene.ts";
import { outline } from "./shape.ts";
import type { Store } from "./store.ts";
import type { View } from "./view.ts";

draws({
  select: '<path d="M5.5 4.5 18 10.2l-5.3 1.9-2 5.4z"/>',
  shape: '<rect x="4.5" y="6" width="15" height="12" rx="2.5"/>',
  note: '<path d="M5 5h14v9l-5 5H5z"/><path d="M19 14h-5v5"/>',
  text: '<path d="M6 7V5.5h12V7M12 5.5v13M9.5 18.5h5"/>',
  container: '<path d="M4.5 8.5h15v10h-15zM4.5 5.5h6"/>',
  arrow: '<path d="M5.5 18.5 18 6M9.5 5.5h9v9"/>',
  table: '<rect x="4" y="5.5" width="16" height="13" rx="1.5"/><path d="M4 10h16M4 14.3h16M12 10v8.5"/>',
  minus: '<path d="M5 12h14"/>',
  more: '<circle cx="5.5" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="18.5" cy="12" r=".8"/>',
  size: '<path d="M3.5 18 8 6.5 12.5 18M5 14.5h6M14.5 18l3-7.5 3 7.5M15.5 15.8h4"/>',
  line: '<path d="M4 12h3M10 12h3M16 12h1M17 8l4 4-4 4"/>',
  pen: '<path d="M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5z"/><path d="M14 7l3 3"/>',
  picture: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4.5 17l4.5-4 3.5 3 3-2.5 4 3.5"/>',
  open: '<rect x="5.5" y="11" width="13" height="8.5" rx="2"/><path d="M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2"/>',
});
const TOOLS: [Tool, string][] = [["select", "Select"], ["shape", "Shape"], ["note", "Sticky note"], ["text", "Text"], ["container", "Section"], ["arrow", "Arrow"], ["table", "Table"], ["pen", "Pen"]];
const KIND: Record<Kind, string> = { rect: "Rectangle", rounded: "Rounded", ellipse: "Ellipse", diamond: "Diamond", pill: "Pill", hexagon: "Hexagon", parallelogram: "Parallelogram", database: "Database", queue: "Queue", document: "Document", cloud: "Cloud", person: "Person" };
const SIZE: Record<keyof typeof SIZES, string> = { small: "Small", body: "Body", large: "Large", title: "Title", huge: "Huge" };
const COLOR: Record<string, string> = { yellow: "Yellow", peach: "Orange", pink: "Pink", green: "Green", blue: "Blue", purple: "Purple", white: "Gray", ink: "Black", terracotta: "Orange" };
const MAC = /mac|iphone|ipad/i.test(navigator.platform);
const key = (k: string, shift = false): string => (MAC ? `${shift ? "⇧" : ""}⌘${k}` : `Ctrl+${shift ? "Shift+" : ""}${k}`);
const place = (e: HTMLElement): At => {
  const r = e.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top - 6, bottom: r.bottom + 6 };
};
// Buttons in rows, in a panel: one is picked at a press.
function choose(at: At, label: string, across: number, list: { name: string; html: string; on: boolean; run: () => void }[]): void {
  const box = el("div", "choose");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", label);
  box.style.gridTemplateColumns = `repeat(${across},auto)`;
  for (const o of list) {
    const b = el("button");
    b.type = "button";
    b.title = o.name;
    b.setAttribute("aria-label", o.name);
    b.setAttribute("aria-pressed", String(o.on));
    b.innerHTML = o.html;
    b.onclick = () => {
      shut();
      o.run();
    };
    box.append(b);
  }
  panel(at, box);
  (box.querySelector<HTMLElement>('[aria-pressed="true"]') || box.querySelector("button"))?.focus({ preventScroll: true });
}
const kindSvg = (k: Kind): string => {
  const o = outline(k, 28, k === "person" ? 26 : 20);
  return `<svg viewBox="-2 -2 32 ${k === "person" ? 30 : 24}" width="32" height="28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="${o.path}"/>${o.over ? `<path d="${o.over}"/>` : ""}</svg>`;
};

export class Bars {
  #hands: Hands;
  #store: Store;
  #view: View;
  #page: () => string;
  #goes: (page: string) => void;
  #tools = el("div", "bar");
  #zoom = el("div", "bar");
  #pages = el("button", "bar");
  #pick = el("div", "bar");
  #pen = el("div", "bar");
  #fit: HTMLButtonElement;
  #undo: HTMLButtonElement;
  #redo: HTMLButtonElement;
  #said = "";
  constructor(app: HTMLElement, a: { hands: Hands; store: Store; view: View; page: () => string; goes: (page: string) => void; fit: () => void }) {
    this.#hands = a.hands;
    this.#store = a.store;
    this.#view = a.view;
    this.#page = a.page;
    this.#goes = a.goes;
    this.#tools.id = "tools";
    this.#tools.setAttribute("role", "toolbar");
    this.#tools.setAttribute("aria-label", "Tools");
    for (const [tool, label] of TOOLS) {
      const b = iconButton(tool, label, () => (tool === "shape" ? this.#kinds(place(b), a.hands.kind, (k) => a.hands.use("shape", k)) : a.hands.use(tool)));
      b.dataset.tool = tool;
      const k = Object.keys(KEYS).find((x) => KEYS[x] === tool);
      if (k) b.setAttribute("aria-keyshortcuts", k.toUpperCase());
      this.#tools.append(b);
    }
    const picture = iconButton("picture", "Picture", () => a.hands.browse());
    picture.setAttribute("aria-keyshortcuts", "I");
    this.#tools.append(picture);
    this.#undo = iconButton("undo", "Undo", () => a.hands.back("undo"));
    this.#redo = iconButton("redo", "Redo", () => a.hands.back("redo"));
    this.#tools.append(el("hr"), this.#undo, this.#redo);
    this.#zoom.id = "zoom";
    this.#fit = iconButton("plus", "Fit", a.fit);
    this.#fit.classList.add("fit");
    this.#zoom.append(iconButton("minus", "Zoom out", () => a.view.zoom(0.8)), this.#fit, iconButton("plus", "Zoom in", () => a.view.zoom(1.25)));
    this.#pages.id = "pages";
    this.#pages.type = "button";
    this.#pages.onclick = () => this.pages();
    this.#pick.id = "pick";
    this.#pick.setAttribute("role", "toolbar");
    this.#pick.setAttribute("aria-label", "Selected");
    this.#pen.id = "pen";
    this.#pen.setAttribute("role", "toolbar");
    this.#pen.setAttribute("aria-label", "Pen");
    app.append(this.#tools, this.#zoom, this.#pages, this.#pick, this.#pen);
  }
  // How much of the top is under them.
  get room(): { top: number; bottom: number } {
    const small = innerWidth <= 720;
    return { top: small && !this.#tools.hidden ? 116 : 72, bottom: small ? 20 : 32 };
  }
  draw(): void {
    const can = this.#store.canEdit;
    this.#tools.hidden = !can;
    for (const b of this.#tools.querySelectorAll<HTMLElement>("[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === this.#hands.tool));
    this.#undo.disabled = !this.#store.undoes;
    this.#redo.disabled = !this.#store.redoes;
    const all = pagesOf(this.#store.now);
    this.#pages.hidden = all.length < 2;
    this.#pages.innerHTML = `<span></span>${icon("down", 16)}`;
    this.#pages.firstElementChild!.textContent = all.find((p) => p.id === this.#page())?.name || "";
    this.#penned();
    this.#picked();
    this.placed();
  }
  // The pen's color and thickness, while it's in hand.
  #penned(): void {
    const { pen, tool } = this.#hands;
    this.#pen.hidden = !this.#store.canEdit || tool !== "pen";
    if (this.#pen.hidden) return;
    if (!this.#pen.childElementCount) {
      const add = (name: string, html: string, set: Partial<typeof pen>) => {
        const b = iconButton("pen", name, () => {
          Object.assign(pen, set);
          this.draw();
        });
        b.innerHTML = html;
        b.dataset.pen = JSON.stringify(Object.values(set)[0]);
        this.#pen.append(b);
      };
      for (const c of INKS) add(colorName(c), swatch(c, false), { color: c });
      this.#pen.append(el("hr"));
      for (const [name, width] of Object.entries(WIDTHS)) add(name, thick(width), { width });
    }
    for (const b of this.#pen.querySelectorAll<HTMLElement>("[data-pen]")) b.setAttribute("aria-pressed", String([pen.color, pen.width].includes(JSON.parse(b.dataset.pen!))));
  }
  pages(): void {
    const all = pagesOf(this.#store.now);
    const deep = (id: string): number => ((p) => (p?.under ? 1 + deep(p.under) : 0))(all.find((x) => x.id === id));
    menu(place(this.#pages), all.map((p) => ({ label: `${"   ".repeat(deep(p.id))}${p.name}`, on: p.id === this.#page(), run: () => this.#goes(p.id) })));
  }
  // Over what's picked, or under it where there's no room.
  placed(): void {
    this.#fit.textContent = `${Math.round(this.#view.z * 100)}%`;
    const box = this.#pick.childElementCount && !this.#hands.dragging ? around(this.#hands.items.map((i) => i.box)) : null;
    this.#pick.hidden = !box;
    if (!box) return;
    const r = this.#view.on(box);
    const { offsetWidth: w, offsetHeight: h } = this.#pick;
    const [W, H] = [innerWidth, innerHeight];
    const gap = 34;
    const { top: under } = this.room;
    const top = r.y - h - gap >= under - 12 ? r.y - h - gap : r.y + r.h + gap + h < H - 8 ? r.y + r.h + gap : Math.max(under - 8, Math.min(H - h - 8, r.y + 8));
    this.#pick.style.left = `${Math.max(8, Math.min(W - w - 8, r.x + r.w / 2 - w / 2))}px`;
    this.#pick.style.top = `${Math.max(8, Math.min(H - h - 8, top))}px`;
  }
  quiet(on: boolean): void {
    this.#pick.classList.toggle("is-off", on);
  }
  #picked(): void {
    const items = this.#store.canEdit ? this.#hands.items : [];
    // The same buttons stay, so the one that has the keyboard keeps it.
    const said = JSON.stringify(items.map((i) => [i.el.type, i.el.locked, "color" in i.el ? i.el.color : "", i.el.type === "shape" ? i.el.kind : i.el.type === "stroke" ? i.el.width : ""]));
    if (said === this.#said) return;
    this.#said = said;
    const list: HTMLElement[] = [];
    const add = (b: HTMLButtonElement) => (list.push(b), b);
    if (items.length && items.every((i) => i.el.locked)) add(iconButton("open", "Unlock", () => this.#hands.lock(false)));
    else if (items.length) {
      const colors = colorsFor(items);
      if (colors) {
        const now = items.map((i) => i.el).find((e) => "color" in e && (e.type === "arrow" || e.type === "text" || e.type === "stroke") !== colors.fill) as { color: string } | undefined;
        const b = add(iconButton("shape", "Color", () => this.#colors(place(b))));
        b.innerHTML = swatch(now?.color || "white", colors.fill);
      }
      if (items.every((i) => i.el.type === "shape")) {
        const { kind } = items[0].el as { kind: Kind };
        const b = add(iconButton("shape", "Shape", () => this.#kinds(place(b), kind, (k) => void this.#hands.do(withField(this.#hands.items, ["shape"], { kind: k })))));
        b.innerHTML = kindSvg(kind);
      }
      if (items.some((i) => ["shape", "note", "text", "table"].includes(i.el.type))) {
        const b = add(iconButton("size", "Text size", () => this.#sizes(place(b))));
      }
      if (items.every((i) => i.el.type === "arrow")) {
        const b = add(iconButton("line", "Line", () => this.#line(place(b))));
      }
      if (items.every((i) => i.el.type === "stroke")) {
        const b = add(iconButton("pen", "Thickness", () => this.#widths(place(b))));
        b.innerHTML = thick((items[0].el as { width: number }).width);
      }
      const b = add(iconButton("more", "More", () => this.more(place(b))));
    }
    this.#pick.replaceChildren(...list);
  }
  #kinds(at: At, now: Kind, run: (k: Kind) => void): void {
    choose(at, "Shape", 4, KINDS.map((k) => ({ name: KIND[k], html: kindSvg(k), on: k === now, run: () => run(k) })));
  }
  #colors(at: At): void {
    const { items } = this.#hands;
    const of = colorsFor(items);
    if (!of) return;
    const now = new Set(items.map((i) => ("color" in i.el ? i.el.color : "")));
    choose(at, "Color", 7, of.names.map((c) => ({
      name: colorName(c),
      html: swatch(c, of.fill),
      on: now.size === 1 && now.has(c),
      run: () => {
        this.#hands.recolored(c);
        this.#hands.do(colored(this.#hands.items, c));
      },
    })));
  }
  #sizes(at: At): void {
    const { items } = this.#hands;
    const now = items.map((i) => ("size" in i.el ? i.el.size : 0)).find(Boolean);
    menu(at, (Object.keys(SIZES) as (keyof typeof SIZES)[]).map((k) => ({ label: SIZE[k], says: String(pxOf(k)), on: now === SIZES[k], run: () => void this.#hands.do(withField(this.#hands.items, ["shape", "note", "text", "table"], { size: k })) })));
  }
  #widths(at: At): void {
    const now = new Set(this.#hands.items.map((i) => (i.el.type === "stroke" ? i.el.width : 0)));
    choose(at, "Thickness", 3, Object.entries(WIDTHS).map(([name, width]) => ({ name, html: thick(width), on: now.size === 1 && now.has(width), run: () => void this.#hands.do(withField(this.#hands.items, ["stroke"], { width })) })));
  }
  #line(at: At): void {
    const { items } = this.#hands;
    const [first] = items;
    if (first?.el.type !== "arrow") return;
    const { heads, dash } = first.el;
    const is = (h: [Head, Head]) => (heads[0] !== "none") === (h[0] !== "none") && (heads[1] !== "none") === (h[1] !== "none");
    const to = (label: string, h: [Head, Head]): Row => ({ label, on: is(h), run: () => void this.#hands.do(this.#hands.items.flatMap((i) => headed(i, h))) });
    menu(at, [to("One arrowhead", ["none", "arrow"]), to("Two arrowheads", ["arrow", "arrow"]), to("No arrowhead", ["none", "none"]), null, { label: "Dashed", on: dash, run: () => void this.#hands.do(withField(this.#hands.items, ["arrow"], { dash: dash ? GONE : true })) }]);
  }
  more(at: At): void {
    const h = this.#hands;
    const { items } = h;
    if (!items.length) return;
    const [one] = items;
    const table: (Row | null)[] = [];
    if (items.length === 1 && one.el.type === "table") {
      const t = one.el;
      const at = h.cell || { row: t.rows.length - 1, col: t.cols.length - 1 };
      table.push(
        { label: "Add row below", run: () => void h.do(rowAdded(one, t, at.row + 1)) },
        { label: "Add column right", run: () => void h.do(columnAdded(one, t, at.col + 1)) },
        ...(t.rows.length > 1 ? [{ label: "Delete row", bad: true, run: () => void h.do(rowRemoved(one, t, t.rows[at.row].id)) }] : []),
        ...(t.cols.length > 1 ? [{ label: "Delete column", bad: true, run: () => void h.do(columnRemoved(one, t, t.cols[at.col].id)) }] : []),
        null,
      );
    }
    const group = items.length > 1 && !(items[0].el.groups.at(-1) && items.every((i) => i.el.groups.at(-1) === items[0].el.groups.at(-1)));
    const locked = items.every((i) => i.el.locked);
    menu(at, [
      ...table,
      { label: "Duplicate", says: key("D"), run: () => h.duplicate() },
      ...(group ? [{ label: "Group", says: key("G"), run: () => h.group() }] : []),
      ...(items.some((i) => i.el.groups.length) ? [{ label: "Ungroup", says: key("G", true), run: () => h.ungroup() }] : []),
      { label: "Bring to front", says: "]", run: () => h.stack("front") },
      { label: "Send to back", says: "[", run: () => h.stack("back") },
      { label: locked ? "Unlock" : "Lock", run: () => h.lock(!locked) },
      ...(locked ? [] : [null, { label: "Delete", says: MAC ? "⌫" : "Del", bad: true, run: () => h.remove() }]),
    ]);
  }
}
const colorName = (c: string): string => COLOR[c] || `${c[0].toUpperCase()}${c.slice(1)}`;
const thick = (w: number): string => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M5 15q4-9 7-3t7-3" fill="none" stroke="currentColor" stroke-width="${Math.min(9, w * 0.6)}" stroke-linecap="round"/></svg>`;
const swatch = (c: string, filled: boolean): string => `<i class="sw" style="background:${filled ? fill(c) : ink(c)};border-color:${filled ? edge(c) : ink(c)}"></i>`;
