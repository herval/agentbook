// A whiteboard's hands: what a press, a drag and a key do to it, for someone who may change it. A drag shows what it would
// make (`show`) and is one edit once it's let go.

import { ELEMENTS, FIRST, PAGES, nextId, pathOf, plain } from "../../plugin/shared/board.ts";
import type { Board, BoardDone, BoardEdit, Data, Kind, Side } from "../../plugin/shared/board.ts";
import { GONE } from "../../plugin/shared/app-rows.ts";
import { along, blankTable, cellAt, cellBox, columnPulled, copied, drawnLine, grouped, lined, moved, pasted, resized, titleBox, together, ungrouped, without } from "./change.ts";
import type { Guide } from "./change.ts";
import { on as inkOn, fill, ink } from "./colors.ts";
import { PictureError, isImage, taken } from "./picture.ts";
import type { Point, Rect } from "./route.ts";
import { around, hit, holds, itemOf, joins, meets } from "./scene.ts";
import type { Item, Scene } from "./scene.ts";
import type { Store } from "./store.ts";
import type { Typing } from "./type.ts";
import type { Press, View } from "./view.ts";
import { say, unsaid } from "../sheet/ui.ts";

export type Tool = "select" | "shape" | "note" | "text" | "container" | "arrow" | "table" | "pen";
export const WIDTHS = { Thin: 3, Medium: 6, Thick: 12 } as const;
const PICTURE = 480; // px: how large one lies on the board as it's given, at most
const SIZE: Record<string, [w: number, h: number]> = { shape: [180, 100], note: [180, 180], container: [480, 320] };
const SLIP = 4; // a press that moves less than this is a click
const TWICE = 400;

export interface Around {
  store: Store;
  view: View;
  typing: () => Typing;
  scene: () => Scene;
  page: () => string;
  goes: (page: string) => void;
  show: (edits: BoardEdit[], now?: boolean) => void; // what a drag would make
  drawn: () => void; // what's picked changed, or the tool
  open: (link: string) => void;
  browse: () => void; // the pictures on your machine
}
export class Hands {
  picked = new Set<string>();
  tool: Tool = "select";
  kind: Kind = "rounded";
  pen: { color: string; width: number } = { color: "ink", width: WIDTHS.Medium };
  cell: { row: number; col: number } | null = null; // the one you're at, of the table that's picked
  dragging = false;
  guides: Guide[] = [];
  sweep: Rect | null = null;
  target: Item | null = null;
  #a: Around;
  #last = { id: "", at: 0 };
  #colors: Record<string, string> = { shape: "blue", note: "yellow", container: "white" };
  #copied: { text: string; what: [string, Data][]; times: number } | null = null;
  constructor(a: Around) {
    this.#a = a;
  }
  get items(): Item[] {
    const { by } = this.#a.scene();
    return [...this.picked].flatMap((id) => (by.get(id) && (by.get(id)!.el.type !== "arrow" || by.get(id)!.path) ? [by.get(id)!] : []));
  }
  get board(): Board {
    return this.#a.store.now;
  }
  pick(ids: Iterable<string>): void {
    this.picked = new Set(ids);
    this.#a.drawn();
  }
  // The table that's picked may have fewer rows or columns than it had, whoever took them off: the cell you're at is then the
  // last there is.
  settle(): void {
    const { items, cell } = this;
    const el = items.length === 1 ? items[0].el : null;
    if (cell && el?.type === "table") this.cell = { row: Math.min(cell.row, el.rows.length - 1), col: Math.min(cell.col, el.cols.length - 1) };
  }
  use(tool: Tool, kind?: Kind): void {
    this.tool = tool;
    if (kind) this.kind = kind;
    if (tool !== "select") this.picked = new Set();
    this.#a.drawn();
  }
  // Made, and what it made picked.
  do(edits: BoardEdit[], pick?: Iterable<string>): BoardDone | null {
    const done = this.#a.store.edit(edits);
    if (done && pick) this.pick(pick);
    return done;
  }
  recolored(color: string): void {
    for (const i of this.items) if (this.#colors[i.el.type]) this.#colors[i.el.type] = color;
  }

  /* ---------- a press ---------- */

  press(e: PointerEvent): Press | null {
    const { view, store } = this.#a;
    const p = view.at(e);
    const touch = e.pointerType === "touch";
    const scene = this.#a.scene();
    const item = hit(scene, p, (touch ? 14 : 6) / view.z);
    const link = (e.target as Element).closest<SVGElement>("[data-link]")?.dataset.link;
    if (!store.canEdit) return link ? this.#click(e, () => this.#a.open(link), true) : null;
    const handle = (e.target as Element).closest<SVGElement>("[data-h]")?.dataset.h;
    if (this.tool === "pen") return this.#pen(p);
    if (handle) return this.#pull(handle, p);
    if (this.tool === "arrow") return this.#arrow(p, joins(scene, p));
    if (this.tool !== "select") return this.#make(this.tool, p);
    if (link && (e.metaKey || e.ctrlKey)) return this.#click(e, () => this.#a.open(link));
    const more = e.shiftKey || e.metaKey || e.ctrlKey;
    const ids = item ? together(scene, [item.id]) : new Set<string>();
    const had = !!item && this.picked.has(item.id);
    const tapped = () => {
      const twice = !!item && !more && this.#last.id === item.id && performance.now() - this.#last.at < TWICE;
      this.#last = { id: (!more && item?.id) || "", at: performance.now() };
      if (twice) return this.type(item!.id, p);
      if (item && !more && had && this.picked.size > 1 && !touch) this.pick(ids);
      else if (touch || (!item && !more)) this.pick(ids);
      this.cell = item ? cellAt(item, p) : null;
      this.#a.drawn();
    };
    // A finger on nothing it has picked moves the board.
    if (touch && !had) return this.#click(e, tapped, true);
    if (!item || item.el.locked) {
      if (item) {
        if (!had) this.pick(more ? [...this.picked, ...ids] : ids);
      } else if (!more) this.pick([]);
      return this.#sweep(p, more ? new Set(this.picked) : new Set(), tapped);
    }
    if (more) {
      this.pick(had ? [...this.picked].filter((id) => !ids.has(id)) : [...this.picked, ...ids]);
      if (had) return {};
    } else if (!had) this.pick(ids);
    return this.#move(p, tapped);
  }
  // A click, or a drag of the board.
  #click(e: PointerEvent, does: () => void, pans = false): Press {
    let was = e;
    let far = false;
    return {
      move: (m) => {
        far ||= Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) > SLIP * 2;
        if (far && pans) this.#a.view.pan(m.clientX - was.clientX, m.clientY - was.clientY);
        if (far) was = m;
      },
      up: () => void (far || does()),
    };
  }
  // A drag: `made` gives the edits it would make from there, shown as it goes and made as it's let go.
  #drag(from: Point, made: (to: Point, e: PointerEvent) => BoardEdit[], { still, after }: { still?: () => void; after?: (done: BoardDone | null) => void } = {}): Press {
    let edits: BoardEdit[] = [];
    const { view } = this.#a;
    const over = () => {
      this.dragging = false;
      this.guides = [];
      this.sweep = this.target = null;
      this.#a.show([]);
    };
    return {
      move: (e) => {
        const to = view.at(e);
        if (!this.dragging && Math.hypot(to[0] - from[0], to[1] - from[1]) * view.z < SLIP) return;
        this.dragging = true;
        edits = made(to, e);
        this.#a.show(edits);
      },
      up: () => {
        const went = this.dragging;
        over();
        if (!went) return still?.();
        const done = edits.length ? this.do(edits) : null;
        after?.(done);
      },
      cancel: over,
    };
  }
  #move(from: Point, still: () => void): Press {
    const scene = this.#a.scene();
    const all = along(scene, this.picked);
    const boxes = [...all].map((id) => scene.by.get(id)!).filter((i) => i.el.type !== "arrow");
    const whole = around((boxes.length ? boxes : [...all].map((id) => scene.by.get(id)!)).map((i) => i.box));
    const shown = this.#a.view.shown;
    const others = scene.items.filter((i) => i.el.type !== "arrow" && !all.has(i.id) && meets(i.box, shown)).map((i) => i.box);
    return this.#drag(
      from,
      ([x, y], e) => {
        let [dx, dy] = [x - from[0], y - from[1]];
        if (e.shiftKey) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
        this.guides = [];
        if (whole && !e.metaKey && !e.ctrlKey && others.length < 800) {
          const near = lined({ ...whole, x: whole.x + dx, y: whole.y + dy }, others, 6 / this.#a.view.z);
          this.guides = near.guides;
          dx += near.dx;
          dy += near.dy;
        }
        return moved(scene, all, dx, dy);
      },
      { still },
    );
  }
  #sweep(from: Point, had: Set<string>, still: () => void): Press {
    const scene = this.#a.scene();
    return this.#drag(
      from,
      ([x, y]) => {
        const r = { x: Math.min(x, from[0]), y: Math.min(y, from[1]), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) };
        this.sweep = r;
        const ids = scene.items.filter((i) => (i.el.type === "container" || i.el.type === "arrow" ? holds(r, i.box) : meets(r, i.box))).map((i) => i.id);
        this.picked = new Set([...had, ...together(scene, ids)]);
        return [];
      },
      { still, after: () => this.#a.drawn() },
    );
  }
  #pull(name: string, from: Point): Press {
    const [item] = this.items;
    if (!item) return {};
    if (name.startsWith("out:")) return this.#arrow(from, item, name.slice(4) as Side);
    if (name === "from" || name === "to") {
      const other = item.el.type === "arrow" ? item.el[name === "from" ? "to" : "from"] : "";
      return this.#drag(from, (to) => {
        this.target = joins(this.#a.scene(), to, typeof other === "string" ? [other, item.id] : [item.id]);
        return [{ set: pathOf(item.id), data: { [name]: this.target?.id || to.map(Math.round), [`${name}Side`]: GONE, bends: GONE, jog: GONE } }];
      });
    }
    if (name.startsWith("col:")) return this.#drag(from, (to) => columnPulled(item, Number(name.slice(4)), to[0] - from[0]));
    return this.#drag(from, (to, e) => resized(item, name, to[0] - from[0], to[1] - from[1], e.shiftKey || item.el.type === "note" || item.el.type === "image"));
  }

  /* ---------- new ones ---------- */

  #new(): string {
    return nextId(this.board.elements.keys(), true);
  }
  #on(data: Data): Data {
    return this.#a.page() === FIRST ? data : { ...data, page: this.#a.page() };
  }
  #arrow(from: Point, start: Item | null, side?: Side): Press {
    const id = this.#new();
    return this.#drag(
      from,
      (to) => {
        this.target = joins(this.#a.scene(), to, start ? [start.id, id] : [id]);
        // Let go over what it came out of: none is made.
        if (!this.target && start && joins(this.#a.scene(), to, [id])?.id === start.id) return [];
        return [{ put: pathOf(id), data: this.#on({ type: "arrow", from: start?.id || from.map(Math.round), to: this.target?.id || to.map(Math.round), ...(side ? { fromSide: side } : {}) }) }];
      },
      { after: (done) => done && this.#made(id) },
    );
  }
  #made(id: string): void {
    this.tool = "select";
    this.pick([id]);
  }
  // A line as it's drawn, straight with Shift. The pen stays in hand for the next one.
  #pen(from: Point): Press {
    const { view } = this.#a;
    const id = this.#new();
    const points: Point[] = [from];
    const made = (): BoardEdit[] => [{ put: pathOf(id), data: this.#on({ type: "stroke", ...drawnLine(points, 2.5 / view.z), ...this.pen }) }];
    const over = () => {
      this.dragging = false;
      this.#a.show([]);
    };
    return {
      move: (e) => {
        this.dragging = true;
        const all = e.getCoalescedEvents?.() || [];
        if (e.shiftKey) points.splice(1);
        points.push(...(e.shiftKey || !all.length ? [e] : all).map((m) => view.at(m)));
        this.#a.show(made());
      },
      up: () => {
        over();
        this.do(made());
      },
      cancel: over,
    };
  }
  #make(tool: Exclude<Tool, "select" | "arrow" | "pen">, from: Point): Press {
    const id = this.#new();
    const at = ([x, y]: Point) => ({ x: Math.round(x), y: Math.round(y) });
    const as = (r: Partial<Rect>): Data => this.#on(tool === "shape" ? { type: "shape", kind: this.kind, ...r, color: this.#colors.shape, text: "" } : tool === "note" ? { type: "note", ...r, color: this.#colors.note, text: "", ...(this.#a.store.me.name ? { author: this.#a.store.me.name.slice(0, 80) } : {}) } : tool === "container" ? { type: "container", ...r, text: "Section", color: this.#colors.container } : tool === "table" ? { ...blankTable(), ...r } : { type: "text", ...r, text: "" });
    // Words are made once there are some.
    const words = (data: Data) => {
      this.#made(id);
      this.#a.show([{ put: pathOf(id), data }], true);
      this.type(id, from, data);
    };
    const ready = (done: BoardDone | null) => {
      if (!done) return;
      this.#made(id);
      if (tool === "shape" || tool === "note") this.type(id, from);
    };
    if (tool === "table") return { up: () => ready(this.do([{ put: pathOf(id), data: as(at(from)) }])) };
    if (tool === "text") {
      let to = from;
      return { move: (e) => void (to = this.#a.view.at(e)), up: () => words({ ...as(at([Math.min(from[0], to[0]), from[1] - 11])), ...(Math.abs(to[0] - from[0]) > 40 ? { wrap: Math.round(Math.abs(to[0] - from[0])) } : {}) }) };
    }
    const [w, h] = SIZE[tool];
    return this.#drag(
      from,
      ([x, y], e) => {
        let [dx, dy] = [x - from[0], y - from[1]];
        if (e.shiftKey || tool === "note") [dx, dy] = [Math.sign(dx || 1) * Math.max(Math.abs(dx), Math.abs(dy)), Math.sign(dy || 1) * Math.max(Math.abs(dx), Math.abs(dy))];
        return [{ put: pathOf(id), data: as({ ...at([Math.min(from[0], from[0] + dx), Math.min(from[1], from[1] + dy)]), w: Math.max(24, Math.round(Math.abs(dx))), h: Math.max(24, Math.round(Math.abs(dy))) }) }];
      },
      { still: () => ready(this.do([{ put: pathOf(id), data: as({ ...at([from[0] - w / 2, from[1] - h / 2]), w, h }) }])), after: ready },
    );
  }

  /* ---------- pictures ---------- */

  browse(): void {
    this.#a.browse();
  }

  // Put beside one another about a place, or the middle of what's in view.
  async give(files: Iterable<File>, at?: Point): Promise<void> {
    const { store, view } = this.#a;
    const list = [...files].filter(isImage).slice(0, 20);
    if (!list.length || !store.canEdit) return;
    const page = this.#a.page();
    const { shown } = view;
    const most = Math.max(64, Math.min(PICTURE, shown.w * 0.7, shown.h * 0.7));
    const slow = setTimeout(() => say(list.length > 1 ? `Adding ${list.length} pictures…` : "Adding the picture…"), 600);
    const why: string[] = [];
    const got = await Promise.all(
      list.map((f) =>
        taken(f).catch((e: Error & { code?: string }) => {
          if (!(e instanceof PictureError) && !e.code) throw e;
          why.push(e.code === "unavailable" ? "agentbook is offline." : e.message);
          return null;
        }),
      ),
    );
    clearTimeout(slow);
    const here = got.filter((x) => !!x).map((x) => ({ src: x.src, k: Math.min(1, most / Math.max(x.w, x.h)), ...x }));
    const gap = 24;
    const wide = here.reduce((n, x) => n + x.w * x.k + gap, -gap);
    let [x, y] = at || [shown.x + shown.w / 2, shown.y + shown.h / 2];
    // Not right over one that was just given.
    const there = (l: number, t: number) => [...this.board.elements.values()].some((d) => d.type === "image" && d.x === Math.round(l) && d.y === Math.round(t));
    while (here.length && there(x - wide / 2, y - (here[0].h * here[0].k) / 2)) [x, y] = [x + gap, y + gap];
    x -= wide / 2;
    const taking = new Set(this.board.elements.keys());
    const edits: BoardEdit[] = [];
    const ids: string[] = [];
    for (const p of here) {
      const [w, h] = [Math.max(24, Math.round(p.w * p.k)), Math.max(24, Math.round(p.h * p.k))];
      const id = nextId(taking, true);
      taking.add(id);
      ids.push(id);
      edits.push({ put: pathOf(id), data: { type: "image", x: Math.round(x), y: Math.round(y - h / 2), w, h, src: p.src, ...(page === FIRST ? {} : { page }) } });
      x += w + gap;
    }
    if (why.length) say(`Couldn't add ${why.length > 1 ? `${why.length} pictures` : "the picture"}: ${why[0]}`);
    else unsaid();
    if (!edits.length) return;
    this.tool = "select";
    this.do(edits, page === this.#a.page() ? ids : undefined);
  }

  /* ---------- typing ---------- */

  // `draft`: one that isn't on the board yet.
  type(id: string, p?: Point, draft?: Data): void {
    const i = this.#a.scene().by.get(id);
    const typing = this.#a.typing();
    if (!i || i.el.locked || !this.#a.store.canEdit || (i.el.type === "arrow" && !i.path)) return;
    const { el } = i;
    const saved = (text: string, was: string) => {
      if (draft) this.#a.show([]);
      if (text === was) return;
      const set: Data = { [el.type === "arrow" ? "label" : "text"]: text };
      if (el.type === "text" && !text) return void (draft || this.do(without(this.board, [id]), []));
      const now = draft ? { ...draft, ...set } : { ...this.board.elements.get(id), ...set };
      // As tall as what's in it needs.
      const spills = el.type === "shape" || el.type === "note" ? itemOf(id, now)?.spills || 0 : 0;
      if (spills && "h" in el) set.h = Math.ceil(el.h + spills * (el.h / Math.max(1, i.room!.h)) + 2);
      this.do([draft ? { put: pathOf(id), data: { ...draft, ...set } } : { set: pathOf(id), data: set }]);
    };
    const base = { id, wrap: true, middle: false, one: false };
    if (el.type === "shape" || el.type === "note") typing.start({ ...base, text: el.text, box: i.room!, middle: el.type === "shape", size: i.text!.size, align: el.align, color: el.ink ? ink(el.ink) : el.type === "shape" && el.hollow ? "var(--ink)" : inkOn(el.color), done: (t) => saved(t, el.text) });
    else if (el.type === "text") typing.start({ ...base, text: el.text, box: i.box, wrap: !!el.wrap, size: el.size, align: el.align, color: ink(el.color), hint: el.hint, done: (t) => saved(t, el.text) });
    else if (el.type === "container") typing.start({ ...base, text: el.text, box: titleBox(i.box), size: 14, align: "left", color: "var(--ink)", one: true, done: (t) => saved(t, el.text) });
    else if (el.type === "arrow") {
      const [x, y] = i.path!.label;
      typing.start({ ...base, text: el.label, box: { x: x - 1, y: y - 9.5, w: 2, h: 19 }, wrap: false, size: 14, align: "center", color: "var(--ink)", one: true, ground: "var(--bg)", done: (t) => saved(t, el.label) });
    } else if (el.type === "table") {
      const at = (p && cellAt(i, p)) || this.cell || { row: 0, col: 0 };
      this.cell = at;
      const [row, col] = [el.rows[at.row], el.cols[at.col]];
      if (!row || !col) return;
      const tint = el.fills[row.id]?.[col.id];
      typing.start({
        ...base,
        text: row.cells[col.id],
        box: cellBox(i, at.row, at.col),
        size: el.size,
        align: el.aligns[col.id] || el.align,
        color: "var(--ink)",
        ground: tint ? `color-mix(in srgb,${fill(tint)} 55%,var(--card))` : "var(--card)",
        steps: true,
        done: (text, how) => {
          if (text !== row.cells[col.id]) this.do([{ set: pathOf(id), data: { rows: { [row.id]: { [col.id]: text } } } }]);
          const next = at.row * el.cols.length + at.col + (how === "next" ? 1 : how === "back" ? -1 : NaN);
          if (!(next >= 0 && next < el.rows.length * el.cols.length)) return;
          this.cell = { row: Math.floor(next / el.cols.length), col: next % el.cols.length };
          setTimeout(() => this.type(id));
        },
      });
    }
  }

  /* ---------- what's done to those picked ---------- */

  remove(): void {
    this.do(without(this.board, this.picked), []);
  }
  duplicate(): void {
    const { edits, ids } = pasted(this.board, copied(this.board, this.picked), 24, 24, this.#a.page());
    this.do(edits, ids);
  }
  group(): void {
    if (this.picked.size > 1) this.do(grouped(this.board, this.picked));
  }
  ungroup(): void {
    this.do(ungrouped(this.board, this.picked));
  }
  lock(on: boolean): void {
    this.do([...this.picked].map((id) => ({ set: pathOf(id), data: { locked: on || GONE } })));
  }
  stack(to: "front" | "back"): void {
    this.do([{ stack: to, ids: [...this.picked] }]);
  }
  nudge(dx: number, dy: number): void {
    const s = this.#a.scene();
    this.do(moved(s, along(s, this.picked), dx, dy));
  }
  back(which: "undo" | "redo"): void {
    const done = this.#a.store[which]();
    if (!done) return;
    const ids = done.paths.filter((p) => p !== PAGES && p.startsWith(ELEMENTS)).map((p) => p.slice(ELEMENTS.length)).filter((id) => this.board.elements.has(id));
    const on = ids.map((id) => this.board.elements.get(id)!.page).find((p) => typeof p === "string") as string | undefined;
    if (ids.length && (on || FIRST) !== this.#a.page() && !this.#a.scene().by.has(ids[0])) this.#a.goes(on || FIRST);
    this.pick(this.tool === "pen" ? [] : ids);
    const box = around(this.items.map((i) => i.box));
    if (box) this.#a.view.show(box);
  }

  /* ---------- keys and the clipboard ---------- */

  key(e: KeyboardEvent): boolean {
    const far = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    this.#last.id = "";
    if (!this.#a.store.canEdit || e.altKey) return false;
    if (far) {
      if (k === "z") this.back(e.shiftKey ? "redo" : "undo");
      else if (k === "y") this.back("redo");
      else if (k === "a") this.pick(this.#a.scene().items.map((i) => i.id));
      else if (k === "d") this.picked.size && this.duplicate();
      else if (k === "g") e.shiftKey ? this.ungroup() : this.group();
      else return false;
      return true;
    }
    const step = e.shiftKey ? 24 : 1;
    if (k === "escape") {
      if (this.tool !== "select") this.use("select");
      else if (this.picked.size) this.pick([]);
      else return false;
    } else if (k === "delete" || k === "backspace") this.picked.size && this.remove();
    else if (k === "enter" || k === "f2") {
      if (this.picked.size !== 1) return false;
      this.type([...this.picked][0]);
    } else if (k.startsWith("arrow") && this.picked.size) this.nudge(k === "arrowleft" ? -step : k === "arrowright" ? step : 0, k === "arrowup" ? -step : k === "arrowdown" ? step : 0);
    else if (k === "]" && this.picked.size) this.stack("front");
    else if (k === "[" && this.picked.size) this.stack("back");
    else if (KEYS[k] && !e.shiftKey) this.use(KEYS[k]);
    else if (k === "i" && !e.shiftKey) this.browse();
    else return false;
    return true;
  }
  copy(e: ClipboardEvent, cut: boolean): void {
    if (!this.picked.size || !e.clipboardData) return;
    const what = copied(this.board, this.picked);
    const text = what.map(([, d]) => plain(String(d.text ?? d.label ?? ""))).filter((t) => t.trim()).join("\n") || " ";
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    this.#copied = { text, what, times: 0 };
    if (cut && this.#a.store.canEdit) this.remove();
  }
  // What was copied here, beside where that was; or a picture or words from anywhere else, where you're looking.
  paste(e: ClipboardEvent): void {
    const text = e.clipboardData?.getData("text/plain") || "";
    const files = [...(e.clipboardData?.files || [])].filter(isImage);
    if (!this.#a.store.canEdit || (!text && !files.length)) return;
    e.preventDefault();
    // A file's name comes with it, and a picture with the words it was drawn from (a spreadsheet's cells).
    if (files.length && (!text.trim() || files.some((f) => text.includes(f.name)))) return void this.give(files);
    const c = this.#copied;
    if (c?.text === text) {
      const by = 24 * ++c.times;
      const { edits, ids } = pasted(this.board, c.what, by, by, this.#a.page());
      return void this.do(edits, ids);
    }
    const id = this.#new();
    const { shown } = this.#a.view;
    const long = text.length > 60;
    this.do([{ put: pathOf(id), data: this.#on({ type: "text", x: Math.round(shown.x + shown.w / 2 - (long ? 180 : 60)), y: Math.round(shown.y + shown.h / 2 - 40), text: text.slice(0, 4000), ...(long ? { wrap: 360 } : {}) }) }], [id]);
  }
}
export const KEYS: Record<string, Tool> = { v: "select", s: "shape", n: "note", t: "text", f: "container", a: "arrow", b: "table", p: "pen" };
