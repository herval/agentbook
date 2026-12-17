// What a cell looks like: each kind of value as itself. A checkbox ticks, a dropdown's option is a pill in its colour, a
// person a chip, a number at the right, and words with their bold, italic and links.

import { isFormula, valueOf } from "../../plugin/shared/sheet.ts";
import type { Cell, Column, Option, Person } from "../../plugin/shared/sheet.ts";
import { shownIn } from "../../plugin/shared/sheet-values.ts";
import { el } from "./ui.ts";

export const TICK = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
const URL_ALL = /^https?:\/\/\S+$/;

export function link(url: string, text: string): HTMLAnchorElement {
  const a = el("a", "", text);
  a.href = url;
  return a;
}
// An option's pill, in its colour: one of the hues (sheet.css has them), or any other, with ink that reads on it.
export function pill(o: Option | undefined, label: string): HTMLElement {
  const p = el("span", "pill", label);
  const c = o?.color || "";
  if (c.startsWith("#")) {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
    p.style.background = c;
    p.style.color = r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#1c2128" : "#fff";
  } else if (c) p.classList.add(`h-${c}`);
  return p;
}
export function optionsIn(col: Pick<Column, "options" | "several">, text: string): HTMLElement[] {
  const labels = col.several ? text.split(", ") : [text];
  return labels.map((l) => pill(col.options?.find((o) => o.label === l), l));
}
function chip(p: Person): HTMLElement {
  const c = el("span", "chip");
  c.append(el("i", "", (p.name.match(/[\p{L}\p{N}]/u)?.[0] || "?").toUpperCase()), p.name);
  return c;
}

// Words with marks (**bold**, *italic*, ~~struck~~, <u>, [a link](https://…)). `flat`: on one line.
export function marked(text: string, flat: boolean): DocumentFragment {
  const out = document.createDocumentFragment();
  text.split("\n").forEach((line, i) => {
    if (i) out.append(flat ? " " : "\n");
    const item = /^(\s*)- (?:\[([ x])\] )?/.exec(line);
    if (item) out.append(`${item[1]}${item[2] ? (item[2] === "x" ? "☑ " : "☐ ") : "• "}`);
    inline(out, item ? line.slice(item[0].length) : line);
  });
  return out;
}
const MARK = /\\([\\*[\]()~<>_#.!-])|\*\*([\s\S]+?)\*\*(?!\*)|~~([\s\S]+?)~~|\*([^*]+?)\*|<u>([\s\S]+?)<\/u>|\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/;
function inline(into: Node & ParentNode, text: string): void {
  let rest = text;
  for (let m = MARK.exec(rest); m; m = MARK.exec(rest)) {
    if (m.index) into.append(rest.slice(0, m.index));
    rest = rest.slice(m.index + m[0].length);
    if (m[1]) {
      into.append(m[1]);
      continue;
    }
    const web = m[7] && /^(https?:|mailto:)/i.test(m[7]);
    const e = m[2] ? el("b") : m[3] ? el("s") : m[4] ? el("i") : m[5] ? el("u") : web ? link(m[7], "") : el("span");
    inline(e, m[2] || m[3] || m[4] || m[5] || m[6] || m[7]);
    into.append(e);
  }
  if (rest) into.append(rest);
}

// A cell's look, into its box. Its class says which side it's at.
export function drawCell(box: HTMLElement, c: Cell | undefined, col: Column, locale: string, head: boolean): void {
  const v = valueOf(c);
  if (c != null && isFormula(c) && c.kept) box.classList.add("is-kept");
  if (v == null) return;
  if (col.type === "dropdown" && typeof v === "string" && !head) return box.append(...optionsIn(col, v));
  if (typeof v === "boolean") {
    box.classList.add("is-mid");
    if (col.type !== "checkbox") return void (box.textContent = v ? "TRUE" : "FALSE");
    const k = el("span", `tick${v ? " is-on" : ""}`);
    if (v) k.innerHTML = TICK;
    return box.append(k);
  }
  if (typeof v === "string") return void (URL_ALL.test(v) ? box.append(link(v, v)) : (box.textContent = v.includes("\n") ? v.replace(/\n+/g, " ") : v));
  if (Array.isArray(v)) return box.append(...v.map(chip));
  if (typeof v === "object") {
    if ("markdown" in v) return box.append(marked(v.markdown, true));
    if ("user" in v) return box.append(chip(v));
    if ("error" in v) {
      box.classList.add("is-mid", "is-bad");
      return void (box.textContent = v.error);
    }
  }
  box.classList.add("is-end");
  box.textContent = shownIn(c, col, locale);
}
// SPARKLINE's line of numbers, or their columns or bars.
export function spark(values: number[], kind: string): HTMLElement {
  const box = el("span", "spark");
  if (kind === "bar") {
    const all = values.reduce((s, v) => s + Math.max(0, v), 0) || 1;
    box.classList.add("is-bar");
    box.append(...values.map((v) => ((i) => ((i.style.width = `${(Math.max(0, v) / all) * 100}%`), i))(el("i"))));
    return box;
  }
  const [low, high] = [Math.min(...values, kind === "column" ? 0 : Number.POSITIVE_INFINITY), Math.max(...values, kind === "column" ? 0 : Number.NEGATIVE_INFINITY)];
  const y = (v: number) => (high === low ? 10 : 18 - ((v - low) / (high - low)) * 16);
  const wide = 100 / (kind === "column" ? values.length : Math.max(1, values.length - 1));
  const inside = kind === "column" ? values.map((v, i) => `<rect x="${i * wide + wide * 0.1}" y="${Math.min(y(v), y(0))}" width="${wide * 0.8}" height="${Math.max(0.5, Math.abs(y(v) - y(0)))}" fill="currentColor"/>`).join("") : `<polyline points="${values.map((v, i) => `${i * wide},${y(v)}`).join(" ")}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  box.innerHTML = `<svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">${inside}</svg>`;
  return box;
}
// All of what a cell holds, for the bar above the grid: a formula is said by main.ts, as its cells go by address there.
export function drawWhole(box: HTMLElement, c: Cell | undefined, col: Column, locale: string): void {
  box.replaceChildren();
  if (c == null) return;
  const v = valueOf(c);
  if (typeof v === "string") return void (URL_ALL.test(v) ? box.append(link(v, v)) : (box.textContent = v));
  if (v && typeof v === "object" && "markdown" in v) return box.append(marked(v.markdown, false));
  box.textContent = shownIn(c, col, locale);
}
