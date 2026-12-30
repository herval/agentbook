// A Sheet's page, in its frame (plugin/shared/sheet.ts says how it's kept, server/sheet-frame.ts how it's served): the
// cell you're at and all it holds across the top, the grid (grid.ts), and its tabs under it. Someone who may change it
// types in it (type.ts), and has its menus (menus.ts); what they do is made into edits (change.ts) and sent (store.ts).
//
// What changes while it's open shows as it does. Its #name is a tab's id, or a cell's, "t1/r5/b", so a link opens the
// Sheet there.

import "../themes/editor.ts";
import { ROWS_MAX } from "../../plugin/shared/app-rows.ts";
import { address, isFormula, rangeOf, shown, valueOf } from "../../plugin/shared/sheet.ts";
import type { Area, Cell, Column, Tab } from "../../plugin/shared/sheet.ts";
import { formatNumber, shownIn } from "../../plugin/shared/sheet-values.ts";
import { rowsIn } from "../../plugin/shared/sheet-book.ts";
import type { Done } from "../../plugin/shared/sheet-edits.ts";
import { addressed, indexOf, refsIn } from "../../plugin/shared/sheet-refs.ts";
import { Change, blockFrom } from "./change.ts";
import type { Copied } from "./change.ts";
import { drawCell, drawWhole, spark } from "./draw.ts";
import { Finder } from "./find.ts";
import { Grid } from "./grid.ts";
import type { Hit, Line } from "./grid.ts";
import { Menus } from "./menus.ts";
import { Store } from "./store.ts";
import { Typing } from "./type.ts";
import { el, homeBy, icon, iconButton, isOpen, say } from "./ui.ts";

const says = JSON.parse(document.getElementById("agentbook-sheet")?.textContent || "{}") as { note?: string };
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
document.getElementById("sheet-old")?.remove();
document.body.insertAdjacentHTML(
  "beforeend",
  `<div id="app">
  <header id="bar"><span id="name"></span><div id="holds" tabindex="-1"></div><textarea id="type" rows="1" spellcheck="false" aria-label="Cell" hidden></textarea></header>
  <main id="sheet"><div id="grid" aria-label="Cells"></div><div id="over"></div></main>
  <footer id="foot"><nav id="tabs" role="tablist" aria-label="Tabs"></nav><span id="sum" role="status"></span></footer>
</div>`,
);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const [bar, name, holds, host, over, tabs, sum] = [$("bar"), $("name"), $("holds"), $("grid"), $("over"), $("tabs"), $("sum")];

const store = new Store(() => drawAll(), say);
let here = ""; // the tab you're on, by its id
const places = new Map<string, { line: number; x: number; top: number; left: number }>(); // where you were in each
const tab = (): Tab => store.book.shape.tabs.find((t) => t.id === here) || store.book.shape.tabs[0];
const locale = () => store.book.shape.locale;
const cellAt = (line: number, x: number): Cell | undefined => grid.view.lines[line]?.row?.cells[grid.view.columns[x]?.id];
// The numbers of the first range a formula names.
function numbersIn(formula: string): number[] {
  const r = refsIn(formula)[0];
  const t = r && (r.tab ? store.book.shape.tabs.find((x) => x.name.toLowerCase() === r.tab!.toLowerCase()) : tab());
  if (!t) return [];
  const cols = t.columns.slice(r.area.left, r.area.right + 1);
  return rowsIn(store.book, t.id)
    .slice(r.area.top, Math.min(r.area.bottom + 1, r.area.top + 2000))
    .flatMap((row) => cols.flatMap((c) => ((v) => (typeof v === "number" ? [v] : v && typeof v === "object" && "number" in v ? [v.number] : []))(valueOf(row.cells[c.id]))));
}
const placeOf = (e: HTMLElement) => e.getBoundingClientRect();

const grid = new Grid(host, {
  cell(box, line, col) {
    const c = line.row?.cells[col.id];
    const said = c != null && isFormula(c) && /^=\s*SPARKLINE\(/i.test(c.formula) ? addressed(c.formula, here, store.book) : "";
    const numbers = said ? numbersIn(said) : [];
    if (numbers.length) box.append(spark(numbers, /"charttype"\s*[,;]\s*"(\w+)"/i.exec(said)?.[1].toLowerCase() || "line"));
    else if (c != null) drawCell(box, c, col, locale(), !!line.row!.head);
    else if (col.type === "checkbox" && line.row && !line.row.head && store.canEdit) {
      box.classList.add("is-mid");
      box.append(el("span", "tick"));
    }
  },
  letter(box, col, x) {
    if (menus.filters.get(here)?.has(col.id)) box.classList.add("is-filtered");
    const b = iconButton(menus.filters.get(here)?.has(col.id) ? "filter" : "down", "Column", () => menus.column(placeOf(b), x));
    b.className = "lm";
    b.tabIndex = -1;
    box.append(b);
    if (store.canEdit) box.append(el("span", "size"));
  },
  moved,
  placed() {
    over.style.width = `${host.clientWidth}px`;
    over.style.height = `${host.clientHeight}px`;
    typing.place();
    handle();
  },
  picks: (h, first) => typing.picks(h, first),
  drop: (what, a, to) => change.drop(what, a, to),
  resize(x, width, done) {
    if (done) return change.setColumn(x, { width: Math.round(width) });
    const cut = grid.view.columns.map((c, i) => (i === x ? { ...c, width: Math.round(width) } : c));
    grid.set({ ...grid.view, columns: cut });
  },
  add: () => change.insertColumns(tab().columns.length),
  // A finger's second tap on a cell types in it, and on a row's number, its menu.
  tapped(h) {
    if (!store.canEdit) return false;
    if (h.what === "row" && grid.whole(h)) menus.row(placeOf(host.querySelector(`.r[data-i="${h.line}"] > .g`)!), h.line);
    else if (h.what === "cell" && ticks(h)) tick();
    else if (h.what === "cell" && h.line === grid.at.line && h.x === grid.at.x && !grid.many) typing.start();
    else return false;
    return true;
  },
});
const change = new Change(store, grid, tab);
const menus = new Menus({ store, grid, change, tab, open, filtered: () => drawAll(), rename });
const typing = new Typing({
  grid,
  bar: $<HTMLTextAreaElement>("type"),
  over,
  book: () => store.book,
  tab,
  save: (line, x, what) => void change.put([{ line, x, ...what }]),
  done(down, right) {
    host.focus({ preventScroll: true });
    if (down || right) grid.go(grid.at.line + down, grid.at.x + right);
  },
  shown: () => holdsShown(),
  options: (x) => menus.options(placeOf(host.querySelector(`.hd > .l[data-x="${x}"]`) || host), x),
  open,
});
homeBy(() => host.focus({ preventScroll: true }));

/* ---------- the tab you're on ---------- */

const BLANK = 100; // lines there are to type in, at least
function drawAll(): void {
  const t = tab();
  if (!t) return;
  here = t.id;
  // The row and the column you're at stay yours when others put some before them.
  const was = { row: grid.view.lines[grid.at.line]?.row?.id, col: grid.view.columns[grid.at.x]?.id };
  const rows = rowsIn(store.book, t.id);
  const lets = menus.lets(t);
  let lines: Line[] = rows.map((row, y) => ({ y, row }));
  if (lets) lines = lines.filter((l) => lets((c) => shownIn(l.row!.cells[c.id], c, locale()), !!l.row!.head || l.y < (t.frozen?.rows || 0)));
  else if (store.canEdit) for (let y = rows.length; y < Math.min(ROWS_MAX, Math.max(BLANK, rows.length + 30)); y++) lines.push({ y, row: null });
  grid.set({ columns: t.columns, lines, held: { rows: t.frozen?.rows || 0, columns: t.frozen?.columns || 0 }, adds: store.canEdit });
  const line = was.row ? lines.findIndex((l) => l.row?.id === was.row) : -1;
  const x = was.col ? t.columns.findIndex((c) => c.id === was.col) : -1;
  if (!grid.many && ((line >= 0 && line !== grid.at.line) || (x >= 0 && x !== grid.at.x))) grid.go(line < 0 ? grid.at.line : line, x < 0 ? grid.at.x : x, { show: false });
  else moved();
  drawTabs();
  undo.hidden = redo.hidden = !store.canEdit;
  undo.disabled = !store.undoes;
  redo.disabled = !store.redoes;
  $("app").classList.toggle("can-edit", store.canEdit);
  host.classList.toggle("is-empty", !lines.length);
}
function drawTabs(): void {
  if (tabs.querySelector("input")) return;
  const all = store.book.shape.tabs;
  const list: HTMLElement[] = all.map((t) => {
    const b = el("button", "", t.name);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(t.id === here));
    b.dataset.tab = t.id;
    b.onpointerdown = (e) => typing.on && t.id !== here && typing.away() && e.preventDefault();
    b.onclick = () => (t.id === here ? menus.tab(placeOf(b), t.id) : open(t.id));
    b.ondblclick = () => store.canEdit && rename(t.id);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      menus.tab(placeOf(b), t.id);
    };
    if (t.id === here) b.insertAdjacentHTML("beforeend", icon("down", 14));
    return b;
  });
  if (store.canEdit) {
    const add = iconButton("plus", "Add tab", () => menus.addTab());
    add.classList.add("add");
    list.push(add);
  }
  tabs.replaceChildren(...list);
  tabs.hidden = all.length < 2 && !store.canEdit;
}
function rename(id: string): void {
  const b = tabs.querySelector<HTMLElement>(`[data-tab="${id}"]`);
  const t = store.book.shape.tabs.find((x) => x.id === id);
  if (!b || !t) return;
  const input = el("input");
  input.value = t.name;
  input.maxLength = 100;
  input.setAttribute("aria-label", "Name");
  input.size = Math.max(6, t.name.length);
  let over = false;
  const done = (save: boolean) => {
    if (over) return;
    over = true;
    input.remove();
    const to = input.value.trim();
    if (!save || !to || to === t.name || !store.edit([{ kind: "renameTab", tab: id, name: to }])) drawTabs();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key !== "Enter" && e.key !== "Escape") return;
    done(e.key === "Enter");
    host.focus({ preventScroll: true });
  };
  input.onblur = () => done(true);
  b.replaceWith(input);
  input.focus();
  input.select();
}
function open(id: string, at?: { line: number; x: number }): void {
  if (id !== here) {
    places.set(here, { line: grid.at.line, x: grid.at.x, top: host.scrollTop, left: host.scrollLeft });
    here = id;
    grid.view = { ...grid.view, lines: [], columns: [] };
    drawAll();
    const p = places.get(id);
    if (!at) {
      grid.go(p?.line || 0, p?.x || 0, { show: false });
      host.scrollTo(p?.left || 0, p?.top || 0);
    }
    tabs.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    tell({ type: "hash", hash: id === store.book.shape.tabs[0].id ? "" : id });
  }
  if (at) grid.go(at.line, at.x);
}

/* ---------- the cell you're at ---------- */

function moved(): void {
  const { line, x } = grid.at;
  const l = grid.view.lines[line];
  const col = grid.view.columns[x];
  const a = grid.area;
  const y = (i: number) => grid.view.lines[i]?.y ?? 0;
  name.textContent = l && col ? (grid.many ? rangeOf({ ...a, top: y(a.top), bottom: y(a.bottom) }) : address(l.y, x)) : "";
  const c = cellAt(line, x);
  if (col && c != null && isFormula(c)) holds.textContent = addressed(c.formula, here, store.book);
  else if (col) drawWhole(holds, c, col, locale());
  else holds.replaceChildren();
  holds.scrollTop = 0;
  sum.textContent = grid.many ? summed() : says.note || "";
  handle();
}
function holdsShown(): void {
  const box = $<HTMLTextAreaElement>("type");
  box.hidden = !typing.on;
  holds.hidden = !!typing.on;
  handle();
}
holds.addEventListener("click", (e) => {
  if (store.canEdit && !(e.target as Element).closest("a") && getSelection()?.isCollapsed !== false) typing.start({ bar: true });
});
// What's selected comes to: its numbers' sum, and how many cells hold something.
const SUM_MAX = 200_000;
function summed(): string {
  const a = grid.area;
  if ((a.bottom - a.top + 1) * (a.right - a.left + 1) > SUM_MAX) return "";
  let n = 0;
  let total = 0;
  let count = 0;
  const looks = new Set<string | undefined>();
  for (let i = a.top; i <= a.bottom; i++)
    for (let x = a.left; x <= a.right; x++) {
      const v = valueOf(cellAt(i, x));
      if (v == null) continue;
      count++;
      const num = typeof v === "number" ? v : typeof v === "object" && "number" in v ? v.number : null;
      if (num == null) continue;
      n++;
      total += num;
      looks.add(grid.view.columns[x].format);
    }
  const said = [`${count.toLocaleString(locale())} filled`];
  if (n > 1) said.unshift(`Sum ${formatNumber(Number(total.toPrecision(15)), looks.size === 1 ? [...looks][0] : undefined, locale())}`);
  return said.join("  ·  ");
}
const ticks = (h: Hit): boolean => grid.view.columns[h.x]?.type === "checkbox" && !!grid.view.lines[h.line]?.row && !grid.view.lines[h.line].row!.head && !isFormula(cellAt(h.line, h.x));
function tick(): void {
  change.tick(grid.area);
}
// After an undo, to what it changed.
function shows(done: Done | null): void {
  const c = done?.cells[0];
  if (!c) return;
  const x = store.book.shape.tabs.find((t) => t.id === c.tab)?.columns.findIndex((k) => k.id === c.column) ?? -1;
  if (c.tab !== here && store.book.shape.tabs.some((t) => t.id === c.tab)) open(c.tab);
  const line = grid.view.lines.findIndex((l) => l.row?.id === c.row);
  if (line >= 0 && x >= 0 && indexOf(rowsIn(store.book, c.tab)).has(c.row)) grid.go(line, x);
}
const undo = iconButton("undo", "Undo", () => shows(store.undo()));
const redo = iconButton("redo", "Redo", () => shows(store.redo()));
bar.append(undo, redo);

/* ---------- filling down ---------- */

// The square at the corner of what's selected: dragged down or across, what's there goes on.
const corner = el("div", "corner");
const ghost = el("div", "ghost");
corner.hidden = ghost.hidden = true;
over.append(ghost, corner);
function handle(): void {
  const a = grid.area;
  const r = store.canEdit && !typing.on ? grid.rect(a) : null;
  const end = r && a.bottom < grid.view.lines.length - 1 && grid.rect({ top: a.bottom, bottom: a.bottom, left: a.right, right: a.right });
  corner.hidden = !end || end.left + end.width > host.clientWidth - 2;
  if (end) Object.assign(corner.style, { left: `${end.left + end.width - 5}px`, top: `${end.top + end.height - 5}px` });
}
let fillTo: Area | null = null;
corner.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  corner.setPointerCapture(e.pointerId);
  const from = grid.area;
  const move = (m: PointerEvent) => {
    const at = document.elementsFromPoint(m.clientX, m.clientY).find((x) => x instanceof HTMLElement && x.classList.contains("c") && host.contains(x));
    const h = at && grid.hit({ target: at } as unknown as Event);
    if (m.clientY > host.getBoundingClientRect().bottom - 24) host.scrollTop += grid.ROW;
    if (!h) return;
    const [dy, dx] = [h.line > from.bottom ? h.line - from.bottom : h.line < from.top ? h.line - from.top : 0, h.x > from.right ? h.x - from.right : h.x < from.left ? h.x - from.left : 0];
    fillTo = !dy && !dx ? null : Math.abs(dy) >= Math.abs(dx) ? { ...from, top: Math.min(from.top, h.line), bottom: Math.max(from.bottom, h.line) } : { ...from, left: Math.min(from.left, h.x), right: Math.max(from.right, h.x) };
    const r = fillTo && grid.rect(fillTo);
    ghost.hidden = !r;
    if (r) Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  };
  const up = () => {
    corner.removeEventListener("pointermove", move);
    ghost.hidden = true;
    const to = fillTo;
    fillTo = null;
    if (!to) return;
    change.fill(from, to);
    grid.go(to.top, to.left, { to: { line: to.bottom, x: to.right }, show: false });
  };
  corner.addEventListener("pointermove", move);
  corner.addEventListener("pointerup", up, { once: true });
});
// Pressed twice, as far down as the column beside has something.
corner.addEventListener("dblclick", () => {
  const a = grid.area;
  const beside = [a.left - 1, a.right + 1].find((x) => cellAt(a.bottom + 1, x) != null);
  if (beside == null) return;
  let bottom = a.bottom;
  while (cellAt(bottom + 1, beside) != null) bottom++;
  change.fill(a, { ...a, bottom });
  grid.go(a.top, a.left, { to: { line: bottom, x: a.right }, show: false });
});

/* ---------- keys, the mouse and the clipboard ---------- */

const finder = new Finder(bar, {
  lines: () => grid.view.lines.map((l) => grid.view.columns.map((c) => (l.row ? shownIn(l.row.cells[c.id], c, locale()) : ""))),
  go: (line, x) => grid.go(line, x),
  at: () => grid.at,
  done: () => host.focus(),
});
host.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (store.canEdit && does(e)) return e.preventDefault();
  if (grid.key(e)) e.preventDefault();
  // A letter, or the start of one (an accent, a word a keyboard puts together): typed in the cell, in an empty box that
  // has the keyboard by the time it lands.
  else if (store.canEdit && (e.key.length === 1 || e.key === "Dead" || e.key === "Process") && !e.metaKey && !e.ctrlKey) typing.start({ quick: true });
});
function does(e: KeyboardEvent): boolean {
  const far = e.metaKey || e.ctrlKey;
  const a = grid.area;
  const { line, x } = grid.at;
  if (far && e.key.toLowerCase() === "z") shows(e.shiftKey ? store.redo() : store.undo());
  else if (far && e.key.toLowerCase() === "y") shows(store.redo());
  else if (far && e.key.toLowerCase() === "d") change.fill({ ...a, bottom: a.bottom > a.top ? a.top : Math.max(0, a.top - 1), top: a.bottom > a.top ? a.top : Math.max(0, a.top - 1) }, { ...a, top: a.bottom > a.top ? a.top : Math.max(0, a.top - 1) }, true);
  else if (far && e.key.toLowerCase() === "r") change.fill({ ...a, right: a.right > a.left ? a.left : Math.max(0, a.left - 1), left: a.right > a.left ? a.left : Math.max(0, a.left - 1) }, { ...a, left: a.right > a.left ? a.left : Math.max(0, a.left - 1) }, true);
  else if (far || e.altKey) return false;
  else if (e.key === "Delete" || e.key === "Backspace") change.clear(a);
  else if (e.key === " " && ticks({ line, x, what: "cell" })) tick();
  else if (e.key === "Enter" && e.shiftKey) grid.go(line - 1, x);
  else if (e.key === "Enter" || e.key === "F2") typing.start();
  else if (e.key === "Tab") grid.go(line, x + (e.shiftKey ? -1 : 1));
  else return false;
  return true;
}
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "f") {
    e.preventDefault();
    finder.open();
  }
});
host.addEventListener("dblclick", (e) => {
  const h = grid.hit(e);
  const size = (e.target as Element).closest<HTMLElement>(".size");
  if (size && store.canEdit) return change.setColumn(Number(size.parentElement!.dataset.x), { width: fits(Number(size.parentElement!.dataset.x)) });
  if (h?.what === "cell" && store.canEdit && !ticks(h) && !(e.target as Element).closest("a")) typing.start();
});
// A tick by the mouse: on the box itself.
host.addEventListener("click", (e) => {
  if ((e as PointerEvent).pointerType === "touch" || !store.canEdit || !(e.target as Element).closest(".tick")) return;
  const h = grid.hit(e);
  if (h && ticks(h) && !grid.many) tick();
});
// What's under a press is drawn again when the server answers an edit, or as the press leaves the cell being typed in,
// and a browser makes no click of a press whose element has gone by its end. One that ends on the same button or box, of
// the same row, column or tab, is a click still. (A finger's comes whole at its end, so it needs none of this.)
let pressed: { on: Element; what: string } | null = null;
const under = (e: PointerEvent): { on: Element; what: string } | null => {
  const on = e.target instanceof Element && e.button === 0 && e.pointerType !== "touch" ? e.target.closest<HTMLElement>("button,.tick") : null;
  const h = on && host.contains(on) ? grid.hit(e) : null;
  return on && { on, what: JSON.stringify([on.tagName, on.getAttribute("aria-label"), on.dataset.tab, h && [h.what, grid.view.lines[h.line]?.row?.id, grid.view.columns[h.x]?.id]]) };
};
addEventListener("pointerdown", (e) => void (pressed = under(e)), true);
addEventListener("pointerup", (e) => {
  const was = pressed;
  pressed = null;
  const now = was && !was.on.isConnected ? under(e) : null;
  if (now && now.what === was!.what) now.on.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey }));
});
// How wide a column is for what's in it.
function fits(x: number): number {
  const ink = document.createElement("canvas").getContext("2d")!;
  ink.font = getComputedStyle(host).font.replace(/[\d.]+px/, "13.5px");
  const col = grid.view.columns[x];
  let w = 40;
  for (const l of grid.view.lines.slice(0, 5000)) if (l.row?.cells[col.id] != null) w = Math.max(w, ink.measureText(shownIn(l.row.cells[col.id], col, locale()).slice(0, 200)).width + (col.type === "dropdown" || col.type === "person" ? 46 : 24));
  return Math.round(Math.min(480, w));
}
host.addEventListener("contextmenu", (e) => {
  const h = grid.hit(e);
  if (!h || (e.target as Element).closest("a")) return;
  const at = { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY };
  if (h.what === "letter") menus.column(at, h.x);
  else if (!store.canEdit) return;
  else if (h.what === "row") menus.row(at, h.line);
  else if (h.what === "cell") {
    const a = grid.area;
    if (h.line < a.top || h.line > a.bottom || h.x < a.left || h.x > a.right) grid.go(h.line, h.x);
    menus.cell(at);
  }
  e.preventDefault();
});

// What's selected, as a block other sheets take: words between tabs, and a table. Here, it's pasted with its formulas.
let copied: Copied | null = null;
function copy(e: ClipboardEvent, cut: boolean): void {
  if (typing.on || isOpen() || !host.contains(document.activeElement) || !getSelection()?.isCollapsed || !grid.view.lines.length) return;
  const a = grid.area;
  a.bottom = Math.min(a.bottom, Math.max(a.top, grid.view.lines.findLastIndex((l) => l.row)));
  const rows: string[][] = [];
  for (let i = a.top; i <= a.bottom; i++) rows.push(grid.view.columns.slice(a.left, a.right + 1).map((c, n) => wordsOf(cellAt(i, a.left + n), c)));
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!).replace(/\n/g, "<br>");
  const text = rows.map((r) => r.map((s) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)).join("\t")).join("\n");
  e.clipboardData!.setData("text/plain", text);
  e.clipboardData!.setData("text/html", `<table>${rows.map((r) => `<tr>${r.map((s) => `<td>${esc(s)}</td>`).join("")}</tr>`).join("")}</table>`);
  copied = change.copy(a, text, cut && store.canEdit);
  e.preventDefault();
}
document.addEventListener("copy", (e) => copy(e, false));
document.addEventListener("cut", (e) => copy(e, true));
document.addEventListener("paste", (e) => {
  if (typing.on || isOpen() || !store.canEdit || !host.contains(document.activeElement)) return;
  const text = (e.clipboardData?.getData("text/plain") || "").replace(/\r\n?/g, "\n");
  if (!text) return;
  e.preventDefault();
  const mine = copied && text.replace(/\n$/, "") === copied.text ? copied : null;
  const a = change.paste(grid.area, mine ? { copied: mine } : { rows: blockFrom(text) });
  if (mine?.cut) copied = null;
  if (a) grid.go(a.top, a.left, { to: { line: a.bottom, x: a.right }, show: false });
});
const wordsOf = (c: Cell | undefined, col: Column): string => (c == null ? "" : shownIn(c, col, locale()) || shown(c));

/* ---------- opening ---------- */

// "t1", or "t1/r5/b": a tab, and a cell on it.
function goTo(hash: string): void {
  const [t, row, col] = decodeURIComponent(hash.replace(/^#/, "")).split("/");
  if (!store.book.shape.tabs.some((x) => x.id === t)) return;
  open(t);
  const line = row ? grid.view.lines.findIndex((l) => l.row?.id === row) : -1;
  if (line >= 0) grid.go(line, Math.max(0, grid.view.columns.findIndex((c) => c.id === col)));
}
async function start(): Promise<void> {
  try {
    await store.open();
  } catch {
    host.innerHTML = '<p class="none">Couldn\'t load the rows. <button type="button">Retry</button></p>';
    host.querySelector("button")!.onclick = () => location.reload();
    return;
  }
  drawAll();
  goTo(location.hash);
  if (matchMedia("(pointer: fine)").matches) host.focus({ preventScroll: true });
}
addEventListener("hashchange", () => goTo(location.hash));
void start();
