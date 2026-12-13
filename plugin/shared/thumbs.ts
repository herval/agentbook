// A page as a thumbnail, what of it the thumbnail draws (web/components/visual/PageThumb.tsx draws it): its first
// widgets that fit, and of each only what's drawn small. The page's chrome sends its pages with that much of their
// widgets (server/side.ts's leanPage), and the page's own screen asks for the rest with the page.

import type { Text, WidgetData, WidgetType, WidgetWidth } from "./types.ts";

// How many quarters of a page's width a widget takes.
export const SPAN: Record<string, number> = { quarter: 1, third: 1, half: 2, "two-thirds": 3, full: 4 };
export interface WidgetIn {
  id?: string;
  type: WidgetType;
  title?: Text;
  width?: WidgetWidth;
  data?: WidgetData;
}
// The widgets a thumbnail can draw small.
export const MINI_TYPES = new Set<string>(["metric", "chart", "table", "list", "tasks", "options", "doc", "note", "diagram"]);
// A page's first widgets that fit its thumbnail: two rows of four quarters, filters and HTML left out.
export function thumbWidgets<W extends WidgetIn>(p: { widgets?: W[] }): W[] {
  const out: W[] = [];
  let room = 8;
  for (const w of (p.widgets || []).filter((w) => w.type !== "filter" && w.type !== "html")) {
    if (!MINI_TYPES.has(w?.type)) continue;
    out.push(w);
    room -= SPAN[w.width] || 1;
    if (room <= 0) break;
  }
  return out;
}

// Of a widget's data, what its thumbnail draws (MiniWidget): a metric's and a chart's whole; a table's columns and
// first four rows, all of them when it's sorted (it draws the first four in its sort); a list's first three items; a
// note's or a doc's first words; a diagram's first four boxes.
const TEXT = 600; // characters of a note or a doc: the thumbnail shows 120 of them, without the markdown
// (Each field only when it has one, as the widget does.)
export function thumbData(type: WidgetType, d: WidgetData | null | undefined): WidgetData {
  if (!d) return {};
  const has = <K extends keyof WidgetData>(k: K, v: WidgetData[K] = d[k]): Partial<WidgetData> => (d[k] === undefined ? {} : { [k]: v });
  // (Not a list, from a page kept before widgets were checked: as it is.)
  const first = <T>(x: T, n: number): T => (Array.isArray(x) ? (x.slice(0, n) as T) : x);
  if (type === "table") return { ...has("columns"), ...has("rows", d.sort ? d.rows : first(d.rows, 4)), ...has("sort") };
  if (type === "list" || type === "tasks" || type === "options") return has("items", first(d.items, 3));
  if (type === "doc" || type === "note") return has("text", typeof d.text === "string" ? d.text.slice(0, TEXT) : d.text);
  if (type === "diagram") return has("nodes", first(d.nodes, 4));
  return d;
}
