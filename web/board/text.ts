// Words set out on a board: an element's text (its marks and list items: plugin/shared/board.ts, linesIn) in lines that fit
// a width, each run of it at its place. What's drawn, what's typed over and what the check measures all go by this.

import { LINE, linesIn } from "../../plugin/shared/board.ts";
import type { Align, Run } from "../../plugin/shared/board.ts";

export const FACE = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
export interface Bit extends Run {
  x: number;
  w: number;
}
export interface Set {
  w: number; // its widest line
  h: number;
  size: number;
  lines: { bits: Bit[]; w: number; y: number }[]; // y: the line's base
  broken: string; // a word too long for the width, cut in two; "" when none is
}
// A text's weight by its size, and a bold's.
export const weightOf = (size: number, bold?: boolean): number => (size >= 40 ? (bold ? 700 : 600) : bold ? 650 : size >= 24 ? 500 : 400);

// How wide a word is: the browser's, or a test's own.
export type Measure = (text: string, font: string) => number;
let ink: CanvasRenderingContext2D | null = null;
const widths = new Map<string, Map<string, number>>();
const inBrowser: Measure = (text, font) => {
  let of = widths.get(font);
  if (!of) widths.set(font, (of = new Map()));
  let w = of.get(text);
  if (w == null) {
    ink ||= document.createElement("canvas").getContext("2d")!;
    if (ink.font !== font) ink.font = font;
    w = ink.measureText(text).width;
    if (of.size > 20_000) of.clear();
    of.set(text, w);
  }
  return w;
};
let measure: Measure = inBrowser;
export const measureBy = (m: Measure): void => void (measure = m);
export const fontOf = (r: Run, size: number, weight = 0): string => `${r.italic ? "italic " : ""}${weight || weightOf(size, r.bold)} ${r.code ? size * 0.92 : size}px ${r.code ? MONO : FACE}`;

// `width` 0: each line as long as it is. `bold`: all of it, as a table's head is.
export function setText(text: string, size: number, width: number, align: Align, bold = false): Set {
  const high = size * LINE;
  const out: Set = { w: 0, h: 0, size, lines: [], broken: "" };
  for (const line of linesIn(text)) {
    // An item's words all start where its first does, after its dot or number.
    const mark = line.item ? Math.max(size * 1.3, measure(line.item, fontOf({ text: "" }, size)) + size * 0.5) : 0;
    const most = width ? Math.max(size, width - mark) : Infinity;
    const rows: { bits: Bit[]; w: number }[] = [{ bits: [], w: 0 }];
    const add = (r: Run, text: string, w: number) => {
      const row = rows.at(-1)!;
      const last = row.bits.at(-1);
      if (last && last.bold === r.bold && last.italic === r.italic && last.code === r.code && last.link === r.link) {
        last.text += text;
        last.w += w;
      } else row.bits.push({ ...r, text, x: mark + row.w, w });
      row.w += w;
    };
    // Words, each whole though its marks change in the middle of it ("**R$0**,"), and the spaces between them.
    const words: { space: boolean; parts: { r: Run; text: string; w: number }[]; w: number }[] = [];
    for (const given of line.runs) {
      const r = bold ? { ...given, bold: true as const } : given;
      for (const text of r.text.match(/\s+|\S+/g) || []) {
        const space = /^\s/.test(text);
        const w = measure(text, fontOf(r, size));
        const last = words.at(-1);
        if (last && !space && !last.space) {
          last.parts.push({ r, text, w });
          last.w += w;
        } else words.push({ space, parts: [{ r, text, w }], w });
      }
    }
    for (const word of words) {
      const row = rows.at(-1)!;
      if (row.w && row.w + word.w > most + 0.01) {
        rows.push({ bits: [], w: 0 });
        if (word.space) continue;
      }
      if (word.w <= most + 0.01) {
        for (const p of word.parts) add(p.r, p.text, p.w);
        continue;
      }
      // Wider than a line by itself: cut where it has to be.
      if (!word.space) out.broken ||= word.parts.map((p) => p.text).join("");
      for (const p of word.parts)
        for (const c of p.text) {
          const w = measure(c, fontOf(p.r, size));
          if (rows.at(-1)!.w && rows.at(-1)!.w + w > most) rows.push({ bits: [], w: 0 });
          add(p.r, c, w);
        }
    }
    rows.forEach((row, i) => {
      // A space at the end of a line takes no room.
      const last = row.bits.at(-1);
      const tail = last && /\s+$/.exec(last.text);
      if (tail && i < rows.length - 1) {
        const w = measure(tail[0], fontOf(last, size));
        last.text = last.text.slice(0, -tail[0].length);
        last.w -= w;
        row.w -= w;
      }
      if (line.item && !i) row.bits.unshift({ text: line.item, x: 0, w: mark });
      const w = row.w + mark;
      out.lines.push({ bits: row.bits, w, y: out.h + high / 2 + size * 0.35 });
      out.w = Math.max(out.w, w);
      out.h += high;
    });
  }
  const across = width || out.w;
  for (const l of out.lines) {
    const by = align === "center" ? (across - l.w) / 2 : align === "right" ? across - l.w : 0;
    if (by) for (const b of l.bits) b.x += by;
  }
  return out;
}
