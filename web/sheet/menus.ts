// The menus of a Sheet: a column's (its order, its filter, its type and how its numbers look), a row's, a cell's and a
// tab's; and the two panels that come from one: a dropdown's options, and what a filter lets through.

import { HUES, OPTIONS_MAX, blankTab, letters, newId, valueOf } from "../../plugin/shared/sheet.ts";
import type { Area, Column, ColumnType, Option, Tab } from "../../plugin/shared/sheet.ts";
import { csvText } from "../../plugin/shared/csv.ts";
import { formatNumber, isDateFormat, marksOf, serialOf, shownIn } from "../../plugin/shared/sheet-values.ts";
import { rowsIn } from "../../plugin/shared/sheet-book.ts";
import type { Edit } from "../../plugin/shared/sheet-edits.ts";
import type { Change } from "./change.ts";
import { pill } from "./draw.ts";
import type { Grid } from "./grid.ts";
import { call } from "./store.ts";
import type { Store } from "./store.ts";
import { el, icon, iconButton, menu, panel, say, shut } from "./ui.ts";
import type { At, Item } from "./ui.ts";

interface Does {
  store: Store;
  grid: Grid;
  change: Change;
  tab(): Tab;
  open(tab: string): void;
  // What's shown is something else: a filter is on, or off.
  filtered(): void;
  rename(tab: string): void;
}
const TYPE_SAYS: [ColumnType | "", string][] = [["", "Any"], ["text", "Text"], ["number", "Number"], ["checkbox", "Checkbox"], ["dropdown", "Dropdown"], ["date", "Date"], ["person", "Person"]];
const NUMBERS = ["", "#,##0", "#,##0.00", "0%", "0.0%", "$#,##0.00", "€#,##0.00", "£#,##0.00"];
const DATES = ["", "d mmm yyyy", "ddd, d mmm", "dd/mm/yyyy", "m/d/yyyy", "yyyy-mm-dd", "d mmm yyyy h:mm"];
const some = (n: number, one: string): string => (n === 1 ? one : `${n} ${one}s`);

// What each tab shows, for the person alone: a column's shown words that are let through.
export type Filters = Map<string, Set<string>>;
export class Menus {
  filters = new Map<string, Filters>();
  #d: Does;
  constructor(d: Does) {
    this.#d = d;
  }
  get #locale(): string {
    return this.#d.store.book.shape.locale;
  }

  /* ---------- a column ---------- */

  column(at: At, x: number): void {
    const { store, change, grid } = this.#d;
    const t = this.#d.tab();
    const col = t.columns[x];
    if (!col) return;
    if (!grid.whole({ line: 0, x, what: "letter" })) grid.select({ line: 0, x, what: "letter" });
    const a = grid.area;
    const n = a.right - a.left + 1;
    const filter: Item = { label: "Filter", on: this.filters.get(t.id)?.has(col.id) ? true : undefined, run: () => this.filter(at, x) };
    if (!store.canEdit) return menu(at, [filter]);
    const frozen = t.frozen?.columns === x + 1;
    const looks = this.#formats(col, x);
    menu(at, [
      { label: "Sort A → Z", run: () => change.sort(x, false) },
      { label: "Sort Z → A", run: () => change.sort(x, true) },
      { ...filter, on: undefined, says: filter.on ? "On" : undefined },
      null,
      { label: "Type", says: TYPE_SAYS.find(([k]) => k === (col.type || ""))?.[1], more: () => TYPE_SAYS.map(([k, label]) => ({ label, on: (col.type || "") === k, run: () => this.#type(at, x, k) })) },
      ...(col.type === "dropdown" ? [{ label: "Options", run: () => this.options(at, x) }] : []),
      ...(looks.length ? [{ label: "Format", says: looks.find((i) => i.on)?.label, more: () => looks }] : []),
      null,
      { label: `Insert ${some(n, "column")} left`, run: () => change.insertColumns(a.left, n) },
      { label: `Insert ${some(n, "column")} right`, run: () => change.insertColumns(a.right + 1, n) },
      { label: frozen ? "Unfreeze" : `Freeze to ${letters(x)}`, run: () => void store.edit([{ kind: "setFrozen", tab: t.id, columns: frozen ? 0 : x + 1 }]) },
      ...(n < t.columns.length ? [{ label: `Delete ${some(n, "column")}`, bad: true, run: () => change.deleteColumns(a) }] : []),
    ]);
  }
  // How a column's numbers or dates may look, each said by one of its own.
  #formats(col: Column, x: number): Item[] {
    if (col.type && !["number", "date", "time", "dateTime"].includes(col.type)) return [];
    const { change, tab, store } = this.#d;
    const values = rowsIn(store.book, tab().id).filter((r) => !r.head).map((r) => valueOf(r.cells[col.id]));
    const dated = col.type === "date" || isDateFormat(col.format) || (!col.type && values.some((v) => v && typeof v === "object" && ("date" in v || "dateTime" in v)));
    const n = values.find((v): v is number => typeof v === "number") ?? (/%/.test(col.format || "") ? 0.125 : 1234.5);
    const day = serialOf(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 14, 30));
    const list = dated ? DATES : NUMBERS;
    const all = col.format && !list.includes(col.format) ? [...list, col.format] : list;
    return all.map((f) => ({ label: f ? formatNumber(dated ? day : n, f, this.#locale) : "Automatic", on: (col.format || "") === f, run: () => change.setColumn(x, { format: f || null }) }));
  }
  #type(at: At, x: number, type: ColumnType | ""): void {
    const { change, tab, store } = this.#d;
    const col = tab().columns[x];
    if (type !== "dropdown") return change.setColumn(x, { type: type || null, options: null, several: null });
    // Its options start as what's there.
    const had = new Set<string>();
    for (const r of rowsIn(store.book, tab().id)) if (!r.head) ((v) => v && had.size < OPTIONS_MAX && had.add(v))(shownIn(r.cells[col.id], col, this.#locale).trim().slice(0, 100));
    this.options(at, x, [...had].map((label, i) => ({ label, color: HUES[(i + 1) % HUES.length] })));
  }

  /* ---------- a dropdown's options ---------- */

  options(at: At, x: number, start?: Option[]): void {
    const { change, tab } = this.#d;
    const col = tab().columns[x];
    const list: { was: string | null; label: string; color: string }[] = (start || col.options || []).map((o) => ({ was: start ? null : o.label, label: o.label, color: o.color || "gray" }));
    if (!list.length) list.push({ was: null, label: "", color: "gray" });
    let several = !!col.several;
    const box = el("div", "opts");
    const rows = el("div", "opts-list");
    const draw = (focus = -1) => {
      rows.replaceChildren(
        ...list.map((o, i) => {
          const r = el("div", "opt");
          const sw = el("button", "sw");
          sw.type = "button";
          sw.title = "Color";
          sw.setAttribute("aria-label", "Color");
          sw.append(pill({ label: " ", color: o.color }, " "));
          sw.onclick = () => {
            const i = HUES.indexOf(o.color as (typeof HUES)[number]);
            o.color = HUES[(i + 1) % HUES.length];
            sw.replaceChildren(pill({ label: " ", color: o.color }, " "));
          };
          const input = el("input");
          input.value = o.label;
          input.placeholder = "Option";
          input.maxLength = 100;
          input.setAttribute("aria-label", "Option");
          input.oninput = () => (o.label = input.value);
          input.onkeydown = (e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) return done();
            list.splice(i + 1, 0, { was: null, label: "", color: HUES[(HUES.indexOf(o.color as (typeof HUES)[number]) + 1) % HUES.length] });
            draw(i + 1);
          };
          r.append(sw, input, iconButton("x", "Remove", () => (list.splice(i, 1), draw())));
          return r;
        }),
      );
      if (focus >= 0) rows.querySelectorAll("input")[focus]?.focus();
    };
    const more = el("button", "quiet", "Add option");
    more.type = "button";
    more.onclick = () => (list.push({ was: null, label: "", color: HUES[list.length % HUES.length] }), draw(list.length - 1));
    const many = el("label", "switch", "Pick several");
    const box2 = el("input");
    box2.type = "checkbox";
    box2.checked = several;
    box2.onchange = () => (several = box2.checked);
    many.prepend(box2);
    const save = el("button", "go", "Save");
    save.type = "button";
    box.append(rows, more, many, save);
    // Not a form: the frame's sandbox sends none.
    const done = () => {
      const seen = new Set<string>();
      const options = list.map((o) => ({ ...o, label: o.label.trim() })).filter((o) => o.label && !seen.has(o.label.toLowerCase()) && seen.add(o.label.toLowerCase()));
      if (!options.length) return void rows.querySelector("input")?.focus();
      // Cells go by an option's words, so they change with them.
      const names = new Map(options.flatMap((o) => (o.was && o.was !== o.label ? [[o.was, o.label] as const] : [])));
      const t = tab();
      const cells = names.size ? rowsIn(this.#d.store.book, t.id).flatMap((r): [string, string, string][] => ((v) => (typeof v !== "string" || r.head ? [] : ((now) => (now === v ? [] : [[r.id, col.id, now] as [string, string, string]]))(several || col.several ? v.split(", ").map((s) => names.get(s) ?? s).join(", ") : (names.get(v) ?? v))))(r.cells[col.id])) : [];
      const writes: Edit[] = cells.length ? [{ kind: "writeCells", tab: t.id, cells }] : [];
      shut();
      change.setColumn(x, { type: "dropdown", options: options.map(({ label, color }) => ({ label, color })), several: several || null, format: null }, writes);
    };
    save.onclick = done;
    panel(at, box);
    draw(list.length === 1 && !list[0].label ? 0 : -1);
  }

  /* ---------- a filter ---------- */

  // The lines of a tab that its filters let through: its header, and the rows whose words are ticked.
  lets(t: Tab): ((words: (c: Column) => string, held: boolean) => boolean) | null {
    const f = this.filters.get(t.id);
    const on = f ? t.columns.filter((c) => f.has(c.id)) : [];
    return on.length ? (words, held) => held || on.every((c) => f!.get(c.id)!.has(words(c))) : null;
  }
  filter(at: At, x: number): void {
    const t = this.#d.tab();
    const col = t.columns[x];
    const all = new Map<string, number>();
    rowsIn(this.#d.store.book, t.id).forEach((r, y) => {
      if (r.head || y < (t.frozen?.rows || 0)) return;
      const words = shownIn(r.cells[col.id], col, this.#locale);
      all.set(words, (all.get(words) || 0) + 1);
    });
    const order = [...all.keys()].sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b, this.#locale, { numeric: true })));
    const mine = this.filters.get(t.id) || this.filters.set(t.id, new Map()).get(t.id)!;
    const on = new Set(mine.get(col.id) || order);
    const set = () => {
      if (order.every((w) => on.has(w))) mine.delete(col.id);
      else mine.set(col.id, new Set(on));
      this.#d.filtered();
    };
    const box = el("div", "filt");
    const q = el("input");
    q.type = "search";
    q.placeholder = "Find";
    q.setAttribute("aria-label", "Find");
    const list = el("div", "filt-list");
    const draw = () => {
      const like = order.filter((w) => w.toLowerCase().includes(q.value.trim().toLowerCase()));
      const row = (label: Node | string, n: number | null, checked: boolean, change: (on: boolean) => void) => {
        const l = el("label", "fi");
        const c = el("input");
        c.type = "checkbox";
        c.checked = checked;
        c.onchange = () => {
          change(c.checked);
          set();
          draw();
        };
        const s = el("span");
        s.append(label);
        l.append(c, s);
        if (n != null) l.append(el("small", "", n.toLocaleString(this.#locale)));
        return l;
      };
      const each = (on2: boolean) => like.forEach((w) => (on2 ? on.add(w) : on.delete(w)));
      list.replaceChildren(
        ...(like.length > 1 ? [row("All", null, like.every((w) => on.has(w)), each)] : []),
        ...like.slice(0, 500).map((w) => row(!w ? "Blank" : col.type === "dropdown" && !w.includes(", ") ? pill(col.options?.find((o) => o.label === w), w) : w, all.get(w)!, on.has(w), (yes) => void (yes ? on.add(w) : on.delete(w)))),
      );
    };
    q.oninput = draw;
    box.append(q, list);
    draw();
    panel(at, box);
    if (matchMedia("(pointer: fine)").matches) q.focus({ preventScroll: true });
  }

  /* ---------- rows, cells and tabs ---------- */

  row(at: At, line: number): void {
    const { change, grid, store } = this.#d;
    if (!store.canEdit) return;
    if (!grid.whole({ line, x: 0, what: "row" })) grid.select({ line, x: 0, what: "row" });
    const a = grid.area;
    const row = grid.view.lines[line]?.row;
    const n = a.bottom - a.top + 1;
    if (!row) return;
    menu(at, [...this.#rowItems(a), { label: "Header", on: row.head ? true : undefined, run: () => change.header(a.bottom) }, { label: `Delete ${some(n, "row")}`, bad: true, run: () => change.deleteRows(a) }]);
  }
  #rowItems(a: Area): Item[] {
    const n = a.bottom - a.top + 1;
    return [
      { label: `Insert ${some(n, "row")} above`, run: () => this.#d.change.insertRows(a, true) },
      { label: `Insert ${some(n, "row")} below`, run: () => this.#d.change.insertRows(a, false) },
    ];
  }
  cell(at: At): void {
    const { change, grid, store } = this.#d;
    if (!store.canEdit) return;
    const a = grid.area;
    const [h, w] = [a.bottom - a.top + 1, a.right - a.left + 1];
    const there = !!grid.view.lines[a.top]?.row;
    menu(at, [
      { label: "Clear", run: () => change.clear(a) },
      null,
      ...(there ? this.#rowItems(a) : []),
      { label: `Insert ${some(w, "column")} left`, run: () => change.insertColumns(a.left, w) },
      { label: `Insert ${some(w, "column")} right`, run: () => change.insertColumns(a.right + 1, w) },
      null,
      ...(there ? [{ label: `Delete ${some(h, "row")}`, bad: true, run: () => change.deleteRows(a) }] : []),
      ...(w < this.#d.tab().columns.length ? [{ label: `Delete ${some(w, "column")}`, bad: true, run: () => change.deleteColumns(a) }] : []),
    ]);
  }
  tab(at: At, id: string): void {
    const { store } = this.#d;
    const { tabs } = store.book.shape;
    const i = tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const n = rowsIn(store.book, id).length;
    const save = { label: "Download CSV", run: () => void this.#save(tabs[i]) };
    if (!store.canEdit) return menu(at, [save]);
    menu(at, [
      { label: "Rename", run: () => this.#d.rename(id) },
      ...(i ? [{ label: "Move left", run: () => void store.edit([{ kind: "moveTabs", tabs: [id], after: tabs[i - 2]?.id ?? null }]) }] : []),
      ...(i < tabs.length - 1 ? [{ label: "Move right", run: () => void store.edit([{ kind: "moveTabs", tabs: [id], after: tabs[i + 1].id }]) }] : []),
      save,
      ...(tabs.length > 1
        ? [
            {
              label: "Delete",
              says: n ? some(n, "row").replace(/^row$/, "1 row") : undefined,
              bad: true,
              run: () => {
                this.#d.open(tabs[i ? i - 1 : 1].id);
                store.edit([{ kind: "deleteTab", tab: id }]);
              },
            },
          ]
        : []),
    ]);
  }
  // A tab as a CSV, its cells as they're shown. Where a comma is in the numbers, a ; is between the cells, as Excel has it.
  async #save(t: Tab): Promise<void> {
    const rows = rowsIn(this.#d.store.book, t.id).map((r) => t.columns.map((c) => shownIn(r.cells[c.id], c, this.#locale)));
    const text = csvText(rows, marksOf(this.#locale).point === "," ? ";" : ",");
    await call("downloads.save", { filename: `${t.name}.csv`, blob: new Blob(["\ufeff", text || "\r\n"], { type: "text/csv" }) }, 180_000).catch(() => say("Couldn't download the CSV."));
  }
  addTab(): void {
    const { store } = this.#d;
    const { tabs } = store.book.shape;
    const names = new Set(tabs.map((t) => t.name.toLowerCase()));
    let n = tabs.length + 1;
    while (names.has(`sheet${n}`)) n++;
    const id = newId("t");
    if (store.edit([{ kind: "addTab", tab: blankTab(id, `Sheet${n}`), after: tabs.at(-1)!.id }])) this.#d.open(id);
  }
}
export { icon };
