// A Sheet's page, in its frame (plugin/shared/sheet.ts says how it's kept, server/sheet-frame.ts how it's served): the
// cell you're at and all it holds across the top, the grid (grid.ts), and its tabs under it.
//
// What changes while it's open shows as it does (store.ts). Its #name is a tab's id, or a cell's, "t1/r5/b", so a link
// opens the Sheet there.

import { address, rangeOf, shown, valueOf } from "../../plugin/shared/sheet.ts";
import type { Cell, Column, Tab } from "../../plugin/shared/sheet.ts";
import { formatNumber, shownIn } from "../../plugin/shared/sheet-values.ts";
import { rowsIn } from "../../plugin/shared/sheet-book.ts";
import { drawCell, drawWhole } from "./draw.ts";
import { Finder } from "./find.ts";
import { Grid } from "./grid.ts";
import type { Line } from "./grid.ts";
import { Store } from "./store.ts";

const says = JSON.parse(document.getElementById("agentbook-sheet")?.textContent || "{}") as { note?: string };
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
document.getElementById("sheet-old")?.remove();
document.body.insertAdjacentHTML(
  "beforeend",
  `<div id="app">
  <header id="bar"><span id="name"></span><div id="holds" tabindex="-1"></div></header>
  <main id="grid" aria-label="Cells"></main>
  <footer id="foot"><nav id="tabs" role="tablist" aria-label="Tabs"></nav><span id="sum" role="status"></span></footer>
</div>`,
);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const [bar, name, holds, host, tabs, sum] = [$("bar"), $("name"), $("holds"), $("grid"), $("tabs"), $("sum")];

const store = new Store(() => drawAll());
let here = ""; // the tab you're on, by its id
const places = new Map<string, { line: number; x: number; top: number; left: number }>(); // where you were in each
const tab = (): Tab => store.book.shape.tabs.find((t) => t.id === here) || store.book.shape.tabs[0];
const locale = () => store.book.shape.locale;
const cellAt = (line: number, x: number): Cell | undefined => grid.view.lines[line]?.row?.cells[grid.view.columns[x]?.id];

const grid = new Grid(host, {
  cell(box, line, col) {
    const c = line.row?.cells[col.id];
    if (c != null) drawCell(box, c, col, locale(), !!line.row!.head);
  },
  moved,
});

/* ---------- the tab you're on ---------- */

function drawAll(): void {
  const t = tab();
  if (!t) return;
  here = t.id;
  // The row and the column you're at stay yours when others put some before them.
  const was = { row: grid.view.lines[grid.at.line]?.row?.id, col: grid.view.columns[grid.at.x]?.id };
  const lines: Line[] = rowsIn(store.book, t.id).map((row, y) => ({ y, row }));
  grid.set({ columns: t.columns, lines, held: { rows: t.frozen?.rows || 0, columns: t.frozen?.columns || 0 } });
  const line = was.row ? lines.findIndex((l) => l.row?.id === was.row) : -1;
  const x = was.col ? t.columns.findIndex((c) => c.id === was.col) : -1;
  if (!grid.many && ((line >= 0 && line !== grid.at.line) || (x >= 0 && x !== grid.at.x))) grid.go(line < 0 ? grid.at.line : line, x < 0 ? grid.at.x : x, { show: false });
  else moved();
  drawTabs();
  host.classList.toggle("is-empty", !lines.length);
}
function drawTabs(): void {
  const all = store.book.shape.tabs;
  tabs.replaceChildren(
    ...all.map((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(t.id === here));
      b.dataset.tab = t.id;
      b.textContent = t.name;
      b.onclick = () => open(t.id);
      return b;
    }),
  );
  tabs.hidden = all.length < 2;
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
  if (col) drawWhole(holds, cellAt(line, x), col, locale());
  else holds.replaceChildren();
  holds.scrollTop = 0;
  sum.textContent = grid.many ? summed() : says.note || "";
}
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

/* ---------- finding and copying ---------- */

const finder = new Finder(bar, {
  lines: () => grid.view.lines.map((l) => grid.view.columns.map((c) => (l.row ? shownIn(l.row.cells[c.id], c, locale()) : ""))),
  go: (line, x) => grid.go(line, x),
  at: () => grid.at,
  done: () => host.focus(),
});
host.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (grid.key(e)) e.preventDefault();
});
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === "f") {
    e.preventDefault();
    finder.open();
  }
});
// What's selected, as a block other sheets take: words between tabs, and a table.
document.addEventListener("copy", (e) => {
  if (!host.contains(document.activeElement) || !getSelection()?.isCollapsed || !grid.view.lines.length) return;
  const a = grid.area;
  const rows: string[][] = [];
  for (let i = a.top; i <= a.bottom; i++) rows.push(grid.view.columns.slice(a.left, a.right + 1).map((c, n) => wordsOf(cellAt(i, a.left + n), c)));
  const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!).replace(/\n/g, "<br>");
  e.clipboardData!.setData("text/plain", rows.map((r) => r.map((s) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)).join("\t")).join("\n"));
  e.clipboardData!.setData("text/html", `<table>${rows.map((r) => `<tr>${r.map((s) => `<td>${esc(s)}</td>`).join("")}</tr>`).join("")}</table>`);
  e.preventDefault();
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
