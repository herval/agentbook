// A PowerPoint file (.pptx), as a deck of ours (deck.ts): what PowerPoint, Google Slides and Keynote save, and what
// ChatGPT hands over in a chat. A file is a zip of XML parts. Each slide takes what it doesn't say itself from its
// layout, that from its master, and colours and fonts from the theme; this follows those and says each box in
// deck-draw.ts's terms, which writes the slides.
//
// What comes: text as it's set (size, colour, font, lists, spacing, links), shapes, pictures, lines and arrows, tables,
// charts (from the numbers kept in them), SmartArt (from the drawing kept of it), groups, backgrounds, speaker notes,
// hidden slides, which clicks bring what in, and fades, pushes and morphs. What doesn't is in `notes`.

import { drawDeck } from "./deck-draw.ts";
import type { At, Cell, Chart, Drawn, Item, Para, Run, Stroke, Words } from "./deck-draw.ts";
import { all, down, find, readXml } from "./xml.ts";
import type { Xml } from "./xml.ts";

type Files = Record<string, Uint8Array>;
export const isPptx = (files: Files): boolean => !!files["ppt/presentation.xml"];
// What one may unzip to: its parts are many, and not all of it is kept.
export const PPTX_LIMITS = { max: 200 * 1048576, files: 8000 };
const PICTURE = /\.(png|jpe?g|gif|svg|webp|bmp|avif)$/i;
const VIDEO = /\.(mp4|m4v|webm|mov)$/i;

interface Part {
  path: string;
  xml: Xml;
  rels: Map<string, { type: string; target: string; out: boolean }>;
}
interface Cx {
  deck: Reader;
  part: Part; // whose relationships its pictures and links are by
  layout?: Part;
  master?: Part;
  theme?: Part;
  map: Record<string, string>; // what bg1, tx1 and so on are in the theme
  ph?: Rgb; // the colour a theme's style is drawn in
  group?: string; // a group's fill, for a shape that takes it
  move: (x: number, y: number, w: number, h: number) => [number, number, number, number]; // into the deck's pixels
  scale: number; // a length
  slides: Map<string, number>;
}
type Rgb = { r: number; g: number; b: number; a: number };

/* ---------- colours ---------- */

const NAMED: Record<string, string> = { black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff", yellow: "ffff00", gray: "808080", grey: "808080", orange: "ffa500", purple: "800080", navy: "000080", teal: "008080", silver: "c0c0c0", maroon: "800000", olive: "808000", lime: "00ff00", aqua: "00ffff", cyan: "00ffff", magenta: "ff00ff", fuchsia: "ff00ff", brown: "a52a2a", pink: "ffc0cb", gold: "ffd700", tan: "d2b48c", ltGray: "d3d3d3", dkGray: "a9a9a9", dkBlue: "00008b", dkRed: "8b0000", dkGreen: "006400", ltBlue: "add8e6", ltGreen: "90ee90" };
const rgb = (hex: string): Rgb => ({ r: parseInt(hex.slice(0, 2), 16) || 0, g: parseInt(hex.slice(2, 4), 16) || 0, b: parseInt(hex.slice(4, 6), 16) || 0, a: 1 });
const hex2 = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
const cssOf = (c: Rgb) => (c.a < 0.995 ? `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${Math.round(c.a * 100) / 100})` : `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`);
const line = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const unline = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
function hsl({ r, g, b }: Rgb): [number, number, number] {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const [hi, lo] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (hi + lo) / 2;
  const d = hi - lo;
  if (!d) return [0, 0, l];
  const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
}
function unhsl(h: number, s: number, l: number, a: number): Rgb {
  [s, l] = [Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l))];
  const f = (k: number) => {
    k = (k + (((h % 360) + 360) % 360) / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return { r: f(0), g: f(8), b: f(4), a };
}
const SCHEME: Record<string, string> = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
function colorOf(x: Xml | undefined, cx: Cx): Rgb | null {
  const c = x?.c.find((k) => /Clr$/.test(k.n));
  if (!c) return null;
  let v: Rgb;
  if (c.n === "srgbClr") v = rgb(c.a.val || "");
  else if (c.n === "sysClr") v = rgb(c.a.lastClr || (c.a.val === "window" ? "ffffff" : "000000"));
  else if (c.n === "prstClr") v = rgb(NAMED[c.a.val] || NAMED[c.a.val?.toLowerCase()] || "000000");
  else if (c.n === "hslClr") v = unhsl(Number(c.a.hue) / 60000, Number(c.a.sat) / 1e5, Number(c.a.lum) / 1e5, 1);
  else if (c.n === "scrgbClr") v = { r: unline(Number(c.a.r) / 1e5), g: unline(Number(c.a.g) / 1e5), b: unline(Number(c.a.b) / 1e5), a: 1 };
  else if (c.a.val === "phClr") v = { ...(cx.ph || rgb("000000")) };
  else {
    const name = cx.map[c.a.val] || SCHEME[c.a.val] || c.a.val;
    const said = down(cx.theme?.xml, "themeElements", "clrScheme", name);
    v = (said && colorOf(said, cx)) || rgb("000000");
  }
  for (const m of c.c) {
    const p = Number(m.a.val) / 1e5;
    if (m.n === "alpha") v = { ...v, a: p };
    else if (m.n === "shade") v = { ...v, r: unline(line(v.r) * p), g: unline(line(v.g) * p), b: unline(line(v.b) * p) };
    else if (m.n === "tint") v = { ...v, r: unline(line(v.r) * p + 1 - p), g: unline(line(v.g) * p + 1 - p), b: unline(line(v.b) * p + 1 - p) };
    else if (/^(lum|sat|hue)(Mod|Off)$/.test(m.n)) {
      const [h, s, l] = hsl(v);
      const by = (k: string, was: number, off: number) => (m.n === `${k}Mod` ? was * p : m.n === `${k}Off` ? was + off : was);
      v = unhsl(by("hue", h, Number(m.a.val) / 60000), by("sat", s, p), by("lum", l, p), v.a);
    } else if (m.n === "gray") v = ((g) => ({ r: g, g, b: g, a: v.a }))(0.3 * v.r + 0.59 * v.g + 0.11 * v.b);
    else if (m.n === "inv") v = { r: 255 - v.r, g: 255 - v.g, b: 255 - v.b, a: v.a };
  }
  return v;
}

/* ---------- fills and lines ---------- */

const FILL = /^(noFill|solidFill|gradFill|blipFill|pattFill|grpFill)$/;
// CSS for what fills it; "" for nothing, null when it doesn't say.
function fillOf(x: Xml | undefined, cx: Cx): string | null {
  const f = x && (FILL.test(x.n) ? x : x.c.find((k) => FILL.test(k.n)));
  if (!f) return null;
  if (f.n === "noFill") return "";
  if (f.n === "grpFill") return cx.group ?? "";
  if (f.n === "solidFill") return ((c) => (c ? cssOf(c) : ""))(colorOf(f, cx));
  if (f.n === "pattFill") return ((c) => (c ? cssOf(c) : ""))(colorOf(down(f, "bgClr"), cx) || colorOf(down(f, "fgClr"), cx));
  if (f.n === "blipFill") {
    const src = cx.deck.picture(down(f, "blip"), cx.part);
    const crop = cropOf(f);
    return src ? (down(f, "tile") ? `url('${src}')` : crop ? `url('${src}') ${pos(crop[3], crop[1])} ${pos(crop[0], crop[2])} / ${pct(1 / (1 - crop[1] - crop[3]))} ${pct(1 / (1 - crop[0] - crop[2]))} no-repeat` : `url('${src}') center / 100% 100% no-repeat`) : "";
  }
  const stops = all(down(f, "gsLst"), "gs")
    .map((g) => ({ at: Number(g.a.pos) / 1000, c: colorOf(g, cx) }))
    .filter((g): g is { at: number; c: Rgb } => !!g.c)
    .sort((a, b) => a.at - b.at);
  if (!stops.length) return "";
  if (stops.length === 1) return cssOf(stops[0].c);
  const list = (s: typeof stops) => s.map((g) => `${cssOf(g.c)} ${Math.round(g.at * 10) / 10}%`).join(", ");
  const path = down(f, "path");
  if (path) return `radial-gradient(${path.a.path === "circle" ? "circle" : "ellipse"} farthest-corner at center, ${list(stops)})`;
  return `linear-gradient(${Math.round((Number(down(f, "lin")?.a.ang || 0) / 60000 + 90) * 10) / 10}deg, ${list(stops)})`;
}
const pct = (v: number) => `${Math.round(v * 1e4) / 100}%`;
// Where a cropped picture starts, as background-position counts it.
const pos = (before: number, after: number) => (before + after ? pct(before / (before + after)) : "0%");
function cropOf(f: Xml | undefined): [number, number, number, number] | null {
  const r = down(f, "srcRect") || down(f, "stretch", "fillRect");
  const back = !down(f, "srcRect") ? -1 : 1;
  const v = (["t", "r", "b", "l"] as const).map((k) => (Number(r?.a[k] || 0) / 1e5) * back) as [number, number, number, number];
  return v.some((x) => Math.abs(x) > 0.0005) ? v : null;
}
const themeStyle = (cx: Cx, list: string, i: number): Xml | undefined => down(cx.theme?.xml, "themeElements", "fmtScheme", list)?.c[i - 1];
const PT = 12700;
function lineOf(x: Xml | undefined, cx: Cx, base?: Xml, ref?: Rgb | null): Stroke | null {
  const in_ = ref ? { ...cx, ph: ref } : cx;
  const fill = x && x.c.find((k) => FILL.test(k.n)) ? fillOf(x, cx) : base ? fillOf(base, in_) : null;
  if (!fill) return null;
  const from = (name: string) => down(x, name) || down(base, name);
  const dash = from("prstDash")?.a.val || (from("custDash") ? "dash" : "");
  const end = (name: string) => !!from(name)?.a.type && from(name)!.a.type !== "none";
  const solid = /gradient|url/.test(fill) ? /(#[0-9a-f]{6}|rgba?\([^)]*\))/i.exec(fill)?.[1] || "#000000" : fill;
  return {
    color: solid,
    width: Math.max(1, Number(x?.a.w || base?.a.w || 9525) * cx.scale),
    ...(dash && dash !== "solid" ? { dash: /^(sysDot|dot)$/.test(dash) ? "dotted" : "dashed" } : {}),
    ...(end("headEnd") ? { head: true } : {}),
    ...(end("tailEnd") ? { tail: true } : {}),
  } as Stroke;
}
function shadowOf(x: Xml | undefined, cx: Cx): string | undefined {
  const s = down(x, "effectLst", "outerShdw");
  const c = colorOf(s, cx);
  if (!s || !c) return undefined;
  const a = (Number(s.a.dir || 0) / 60000) * (Math.PI / 180);
  const d = Number(s.a.dist || 0) * cx.scale;
  const r = (v: number) => `${Math.round(v * 10) / 10}px`;
  return `${r(d * Math.cos(a))} ${r(d * Math.sin(a))} ${r(Number(s.a.blurRad || 0) * cx.scale)} ${cssOf(c)}`;
}

/* ---------- shapes ---------- */

const f2 = (v: number) => String(Math.round(v * 100) / 100);
const poly = (p: [number, number][]) => `M${p.map(([x, y]) => `${f2(x)} ${f2(y)}`).join("L")}Z`;
const around = (k: number, w: number, h: number, from = -90, inner?: number) =>
  poly(Array.from({ length: inner == null ? k : k * 2 }, (_, i) => {
    const a = ((from + (360 * i) / (inner == null ? k : k * 2)) * Math.PI) / 180;
    const q = inner != null && i % 2 ? inner : 1;
    return [w / 2 + (w / 2) * q * Math.cos(a), h / 2 + (h / 2) * q * Math.sin(a)];
  }));
const oval = (w: number, h: number, x = 0, y = 0, back = false) => `M${f2(x)} ${f2(y + h / 2)}A${f2(w / 2)} ${f2(h / 2)} 0 1 ${back ? 0 : 1} ${f2(x + w)} ${f2(y + h / 2)}A${f2(w / 2)} ${f2(h / 2)} 0 1 ${back ? 0 : 1} ${f2(x)} ${f2(y + h / 2)}Z`;
type Form = { radius?: string; path?: string; open?: boolean };
// A shape PowerPoint has a name for, at its size: how round its corners are, or its outline. One not here is a box.
function preset(name: string, w: number, h: number, adj: Record<string, number>): Form {
  const s = Math.min(w, h);
  const A = (k: string, d: number) => (adj[k] ?? d) / 1e5;
  const a = (d: number) => adj.adj ?? adj.adj1 ?? d;
  const r = (v: number) => `${f2(v)}px`;
  const arrow = (len: number, half: number, notch = 0): [number, number][] => [[0, h / 2 - half], [w - len, h / 2 - half], [w - len, 0], [w, h / 2], [w - len, h], [w - len, h / 2 + half], [0, h / 2 + half], ...(notch ? ([[notch, h / 2]] as [number, number][]) : [])];
  switch (name) {
    case "roundRect":
      return { radius: r(Math.min(s / 2, (s * a(16667)) / 1e5)) };
    case "flowChartAlternateProcess":
      return { radius: r(s / 6) };
    case "ellipse":
    case "flowChartConnector":
      return { radius: "50%" };
    case "flowChartTerminator":
      return { radius: r(s / 2) };
    case "round1Rect":
      return { radius: `0 ${r(s * A("adj", 16667))} 0 0` };
    case "round2SameRect":
      return { radius: `${r(s * A("adj1", 16667))} ${r(s * A("adj1", 16667))} ${r(s * A("adj2", 0))} ${r(s * A("adj2", 0))}` };
    case "round2DiagRect":
      return { radius: `${r(s * A("adj1", 16667))} ${r(s * A("adj2", 0))}` };
    case "teardrop":
      return { radius: "50% 0 50% 50%" };
    case "triangle":
    case "isosTriangle":
    case "flowChartExtract":
      return { path: poly([[(w * a(50000)) / 1e5, 0], [w, h], [0, h]]) };
    case "flowChartMerge":
      return { path: poly([[0, 0], [w, 0], [w / 2, h]]) };
    case "rtTriangle":
      return { path: poly([[0, 0], [w, h], [0, h]]) };
    case "diamond":
    case "flowChartDecision":
      return { path: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]) };
    case "parallelogram":
    case "flowChartInputOutput":
      return ((d) => ({ path: poly([[d, 0], [w, 0], [w - d, h], [0, h]]) }))(name === "parallelogram" ? Math.min(w, (s * a(25000)) / 1e5) : w / 5);
    case "trapezoid":
      return ((d) => ({ path: poly([[d, 0], [w - d, 0], [w, h], [0, h]]) }))(Math.min(w / 2, (s * a(25000)) / 1e5));
    case "flowChartManualOperation":
      return { path: poly([[0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]]) };
    case "pentagon":
      return { path: around(5, w, h) };
    case "hexagon":
    case "flowChartPreparation":
      return ((d) => ({ path: poly([[d, 0], [w - d, 0], [w, h / 2], [w - d, h], [d, h], [0, h / 2]]) }))(name === "hexagon" ? Math.min(w / 2, (s * a(25000)) / 1e5) : w / 5);
    case "heptagon":
      return { path: around(7, w, h) };
    case "octagon":
      return ((d) => ({ path: poly([[d, 0], [w - d, 0], [w, d], [w, h - d], [w - d, h], [d, h], [0, h - d], [0, d]]) }))((s * a(29289)) / 1e5);
    case "decagon":
      return { path: around(10, w, h, 0) };
    case "dodecagon":
      return { path: around(12, w, h, 15) };
    case "homePlate":
      return ((d) => ({ path: poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]]) }))(Math.min(w, (s * a(50000)) / 1e5));
    case "chevron":
      return ((d) => ({ path: poly([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]]) }))(Math.min(w, (s * a(50000)) / 1e5));
    case "rightArrow":
      return { path: poly(arrow(Math.min(w, s * A("adj2", 50000)), (h / 2) * A("adj1", 50000))) };
    case "notchedRightArrow":
      return ((half) => ({ path: poly(arrow(Math.min(w, s * A("adj2", 50000)), half, half * A("adj2", 50000) * 2)) }))((h / 2) * A("adj1", 50000));
    case "leftArrow":
      return { path: poly(arrow(Math.min(w, s * A("adj2", 50000)), (h / 2) * A("adj1", 50000)).map(([x, y]) => [w - x, y])) };
    case "downArrow":
    case "upArrow": {
      const len = Math.min(h, s * A("adj2", 50000));
      const half = (w / 2) * A("adj1", 50000);
      const p: [number, number][] = [[w / 2 - half, 0], [w / 2 - half, h - len], [0, h - len], [w / 2, h], [w, h - len], [w / 2 + half, h - len], [w / 2 + half, 0]];
      return { path: poly(name === "downArrow" ? p : p.map(([x, y]) => [x, h - y])) };
    }
    case "leftRightArrow": {
      const len = Math.min(w / 2, s * A("adj2", 50000));
      const half = (h / 2) * A("adj1", 50000);
      return { path: poly([[0, h / 2], [len, 0], [len, h / 2 - half], [w - len, h / 2 - half], [w - len, 0], [w, h / 2], [w - len, h], [w - len, h / 2 + half], [len, h / 2 + half], [len, h]]) };
    }
    case "upDownArrow": {
      const len = Math.min(h / 2, s * A("adj2", 50000));
      const half = (w / 2) * A("adj1", 50000);
      return { path: poly([[w / 2, 0], [w, len], [w / 2 + half, len], [w / 2 + half, h - len], [w, h - len], [w / 2, h], [0, h - len], [w / 2 - half, h - len], [w / 2 - half, len], [0, len]]) };
    }
    case "star4":
      return { path: around(4, w, h, -90, (a(12500) / 1e5) * 2) };
    case "star5":
      return { path: around(5, w, h, -90, (a(19098) / 1e5) * 2) };
    case "star6":
      return { path: around(6, w, h, -90, (a(28868) / 1e5) * 2) };
    case "star8":
      return { path: around(8, w, h, -90, (a(37500) / 1e5) * 2) };
    case "star10":
    case "star12":
    case "star16":
    case "star24":
    case "star32":
      return { path: around(Number(name.slice(4)), w, h, -90, (a(37500) / 1e5) * 2) };
    case "plus":
    case "mathPlus": {
      const d = name === "plus" ? (s * a(25000)) / 1e5 : s * (0.5 - A("adj1", 23520) / 2);
      const e = name === "plus" ? 0 : s * 0.13;
      return { path: poly([[d, e], [w - d, e], [w - d, d], [w - e, d], [w - e, h - d], [w - d, h - d], [w - d, h - e], [d, h - e], [d, h - d], [e, h - d], [e, d], [d, d]]) };
    }
    case "mathMinus":
      return { path: poly([[w * 0.13, h * 0.38], [w * 0.87, h * 0.38], [w * 0.87, h * 0.62], [w * 0.13, h * 0.62]]) };
    case "donut":
      return ((d) => ({ path: `${oval(w, h)}${oval(w - 2 * d, h - 2 * d, d, d, true)}` }))((s * a(25000)) / 1e5);
    case "frame":
      return ((d) => ({ path: `${poly([[0, 0], [w, 0], [w, h], [0, h]])}${poly([[d, d], [d, h - d], [w - d, h - d], [w - d, d]])}` }))((s * a(12500)) / 1e5);
    case "corner":
      return { path: poly([[0, 0], [s * A("adj2", 50000), 0], [s * A("adj2", 50000), h - s * A("adj1", 50000)], [w, h - s * A("adj1", 50000)], [w, h], [0, h]]) };
    case "snip1Rect":
      return ((d) => ({ path: poly([[0, 0], [w - d, 0], [w, d], [w, h], [0, h]]) }))((s * a(16667)) / 1e5);
    case "snip2SameRect":
      return ((d) => ({ path: poly([[d, 0], [w - d, 0], [w, d], [w, h], [0, h], [0, d]]) }))((s * A("adj1", 16667)));
    case "snip2DiagRect":
      return ((d) => ({ path: poly([[0, 0], [w - d, 0], [w, d], [w, h], [d, h], [0, h - d]]) }))((s * A("adj2", 16667)));
    case "foldedCorner":
      return ((d) => ({ path: poly([[0, 0], [w, 0], [w, h - d], [w - d, h], [0, h]]) }))((s * a(16667)) / 1e5);
    case "wedgeRectCallout":
    case "wedgeRoundRectCallout":
    case "wedgeEllipseCallout": {
      const [tx, ty] = [w / 2 + w * A("adj1", -20833), h / 2 + h * A("adj2", 62500)];
      const side = Math.abs((ty - h / 2) / h) >= Math.abs((tx - w / 2) / w);
      const near = (v: number, size: number) => Math.max(size * 0.12, Math.min(size * 0.62, v - size * 0.13));
      const [p, q] = side ? [near(tx, w), ty > h / 2 ? h : 0] : [near(ty, h), tx > w / 2 ? w : 0];
      const tip = side ? `M${f2(p)} ${f2(name === "wedgeEllipseCallout" ? h / 2 : q)}L${f2(tx)} ${f2(ty)}L${f2(p + w * 0.26)} ${f2(name === "wedgeEllipseCallout" ? h / 2 : q)}Z` : `M${f2(name === "wedgeEllipseCallout" ? w / 2 : q)} ${f2(p)}L${f2(tx)} ${f2(ty)}L${f2(name === "wedgeEllipseCallout" ? w / 2 : q)} ${f2(p + h * 0.26)}Z`;
      const c = name === "wedgeRoundRectCallout" ? s * 0.16667 : 0;
      return { path: `${name === "wedgeEllipseCallout" ? oval(w, h) : c ? `M${f2(c)} 0H${f2(w - c)}Q${f2(w)} 0 ${f2(w)} ${f2(c)}V${f2(h - c)}Q${f2(w)} ${f2(h)} ${f2(w - c)} ${f2(h)}H${f2(c)}Q0 ${f2(h)} 0 ${f2(h - c)}V${f2(c)}Q0 0 ${f2(c)} 0Z` : poly([[0, 0], [w, 0], [w, h], [0, h]])}${tip}` };
    }
    case "heart":
      return { path: `M${f2(w / 2)} ${f2(h / 4)}C${f2(w * 0.7)} ${f2(-h * 0.33)} ${f2(w * 1.5)} ${f2(h / 4)} ${f2(w / 2)} ${f2(h)}C${f2(-w * 0.5)} ${f2(h / 4)} ${f2(w * 0.3)} ${f2(-h * 0.33)} ${f2(w / 2)} ${f2(h / 4)}Z` };
    case "can":
    case "flowChartMagneticDisk":
      return ((d) => ({ path: `M0 ${f2(d)}A${f2(w / 2)} ${f2(d)} 0 0 1 ${f2(w)} ${f2(d)}V${f2(h - d)}A${f2(w / 2)} ${f2(d)} 0 0 1 0 ${f2(h - d)}ZM0 ${f2(d)}A${f2(w / 2)} ${f2(d)} 0 0 0 ${f2(w)} ${f2(d)}` }))((s * a(25000)) / 2e5);
    case "cloud":
    case "cloudCallout":
      return { path: `M${f2(w * 0.25)} ${f2(h * 0.9)}C${f2(-w * 0.08)} ${f2(h)} ${f2(-w * 0.06)} ${f2(h * 0.45)} ${f2(w * 0.12)} ${f2(h * 0.4)}C${f2(w * 0.1)} ${f2(h * 0.1)} ${f2(w * 0.35)} ${f2(-h * 0.02)} ${f2(w * 0.45)} ${f2(h * 0.14)}C${f2(w * 0.6)} ${f2(-h * 0.1)} ${f2(w * 0.85)} ${f2(h * 0.02)} ${f2(w * 0.85)} ${f2(h * 0.28)}C${f2(w * 1.08)} ${f2(h * 0.35)} ${f2(w * 1.05)} ${f2(h * 0.85)} ${f2(w * 0.8)} ${f2(h * 0.84)}C${f2(w * 0.7)} ${f2(h * 1.05)} ${f2(w * 0.4)} ${f2(h * 1.05)} ${f2(w * 0.25)} ${f2(h * 0.9)}Z` };
    case "lightningBolt":
      return { path: poly(([[0.39, 0], [0.59, 0.28], [0.51, 0.32], [0.77, 0.56], [0.68, 0.6], [1, 1], [0.46, 0.69], [0.56, 0.63], [0.23, 0.45], [0.35, 0.39], [0, 0.18]] as [number, number][]).map(([x, y]) => [x * w, y * h])) };
    case "moon":
      return { path: `M${f2(w)} 0A${f2(w)} ${f2(h / 2)} 0 0 0 ${f2(w)} ${f2(h)}A${f2(w * 1.1)} ${f2(h * 0.6)} 0 0 1 ${f2(w)} 0Z` };
    case "pie":
    case "chord":
    case "arc":
    case "blockArc": {
      const deg = (k: string, d: number) => ((adj[k] ?? d) / 60000) * (Math.PI / 180);
      const [from, to] = name === "pie" ? [deg("adj1", 0), deg("adj2", 16200000)] : name === "chord" ? [deg("adj1", 2700000), deg("adj2", 16200000)] : name === "arc" ? [deg("adj1", 16200000), deg("adj2", 0)] : [deg("adj1", 10800000), deg("adj2", 0)];
      let span = to - from;
      while (span <= 0) span += Math.PI * 2;
      const at = (t: number, q = 1) => `${f2(w / 2 + (w / 2) * q * Math.cos(t))} ${f2(h / 2 + (h / 2) * q * Math.sin(t))}`;
      const far = span > Math.PI ? 1 : 0;
      const out = `M${at(from)}A${f2(w / 2)} ${f2(h / 2)} 0 ${far} 1 ${at(from + span)}`;
      if (name === "arc") return { path: out, open: true };
      if (name === "chord") return { path: `${out}Z` };
      if (name === "pie") return { path: `${out}L${f2(w / 2)} ${f2(h / 2)}Z` };
      const q = 1 - Math.min(0.5, A("adj3", 25000)) * 2;
      return { path: `${out}L${at(from + span, q)}A${f2((w / 2) * q)} ${f2((h / 2) * q)} 0 ${far} 0 ${at(from, q)}Z` };
    }
    case "leftBracket":
      return { path: `M${f2(w)} 0Q0 0 0 ${f2(Math.min(h / 2, s * 0.08333))}V${f2(h - Math.min(h / 2, s * 0.08333))}Q0 ${f2(h)} ${f2(w)} ${f2(h)}`, open: true };
    case "rightBracket":
      return { path: `M0 0Q${f2(w)} 0 ${f2(w)} ${f2(Math.min(h / 2, s * 0.08333))}V${f2(h - Math.min(h / 2, s * 0.08333))}Q${f2(w)} ${f2(h)} 0 ${f2(h)}`, open: true };
    case "leftBrace":
    case "rightBrace": {
      const m = h * A("adj2", 50000);
      const q = Math.min(m, h - m, s * A("adj1", 8333));
      const x = (v: number) => f2(name === "leftBrace" ? w - v : v);
      return { path: `M${x(0)} 0Q${x(w / 2)} 0 ${x(w / 2)} ${f2(q)}V${f2(m - q)}Q${x(w / 2)} ${f2(m)} ${x(w)} ${f2(m)}Q${x(w / 2)} ${f2(m)} ${x(w / 2)} ${f2(m + q)}V${f2(h - q)}Q${x(w / 2)} ${f2(h)} ${x(0)} ${f2(h)}`, open: true };
    }
    default:
      return {};
  }
}
// A shape drawn by hand: its points, some by a sum of its own.
function custom(g: Xml, w: number, h: number, emuW: number, emuH: number): Form {
  const s = Math.min(emuW, emuH);
  const v: Record<string, number> = { l: 0, t: 0, r: emuW, b: emuH, w: emuW, h: emuH, hc: emuW / 2, vc: emuH / 2, ss: s, ls: Math.max(emuW, emuH), cd2: 10800000, cd4: 5400000, cd8: 2700000, "3cd4": 16200000 };
  for (const k of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) Object.assign(v, { [`wd${k}`]: emuW / k, [`hd${k}`]: emuH / k, [`ssd${k}`]: s / k });
  const val = (t: string | undefined) => (t == null ? 0 : v[t] ?? (Number(t) || 0));
  const rad = (a: number) => ((a / 60000) * Math.PI) / 180;
  for (const gd of [...all(down(g, "avLst"), "gd"), ...all(down(g, "gdLst"), "gd")].slice(0, 2000)) {
    const [op, ...rest] = (gd.a.fmla || "").trim().split(/\s+/);
    const [x, y, z] = rest.map(val);
    v[gd.a.name] =
      { "*/": () => (x * y) / (z || 1), "+-": () => x + y - z, "+/": () => (x + y) / (z || 1), "?:": () => (x > 0 ? y : z), abs: () => Math.abs(x), at2: () => (Math.atan2(y, x) * 180 * 60000) / Math.PI, cat2: () => x * Math.cos(Math.atan2(z, y)), cos: () => x * Math.cos(rad(y)), max: () => Math.max(x, y), min: () => Math.min(x, y), mod: () => Math.hypot(x, y, z), pin: () => Math.max(x, Math.min(y, z)), sat2: () => x * Math.sin(Math.atan2(z, y)), sin: () => x * Math.sin(rad(y)), sqrt: () => Math.sqrt(x), tan: () => x * Math.tan(rad(y)), val: () => x }[op]?.() ?? 0;
  }
  let d = "";
  let open = true;
  for (const p of all(down(g, "pathLst"), "path").slice(0, 200)) {
    const [kx, ky] = [w / (Number(p.a.w) || emuW || 1), h / (Number(p.a.h) || emuH || 1)];
    const at = (pt: Xml | undefined): [number, number] => [val(pt?.a.x) * kx, val(pt?.a.y) * ky];
    const say = (pts: Xml[]) => pts.map((x) => at(x).map(f2).join(" ")).join(" ");
    let last: [number, number] = [0, 0];
    if (p.a.fill !== "none") open = false;
    for (const c of p.c.slice(0, 20000)) {
      const pts = all(c, "pt");
      if (c.n === "moveTo") d += `M${say(pts)}`;
      else if (c.n === "lnTo") d += `L${say(pts)}`;
      else if (c.n === "cubicBezTo" && pts.length === 3) d += `C${say(pts)}`;
      else if (c.n === "quadBezTo" && pts.length === 2) d += `Q${say(pts)}`;
      else if (c.n === "close") d += "Z";
      else if (c.n === "arcTo") {
        const [rx, ry, from, span] = [val(c.a.wR) * kx, val(c.a.hR) * ky, rad(val(c.a.stAng)), rad(val(c.a.swAng))];
        const [cx, cy] = [last[0] - rx * Math.cos(from), last[1] - ry * Math.sin(from)];
        // Halves of it, since one arc can't go all the way round.
        for (const t of [0.5, 1]) d += `A${f2(rx)} ${f2(ry)} 0 0 ${span > 0 ? 1 : 0} ${f2(cx + rx * Math.cos(from + span * t))} ${f2(cy + ry * Math.sin(from + span * t))}`;
        last = [cx + rx * Math.cos(from + span), cy + ry * Math.sin(from + span)];
      }
      if (pts.length) last = at(pts[pts.length - 1]);
    }
  }
  return d ? { path: d, open } : {};
}

/* ---------- words ---------- */

// What a level of text is set in, gathered from the master down to the run.
interface Set_ {
  p: Record<string, string>;
  x: Record<string, Xml>; // lnSpc, spcBef, spcAft, buClr…
  r: Record<string, string>;
  rx: Record<string, Xml>; // its colour, its font
}
const none = (): Set_ => ({ p: {}, x: {}, r: {}, rx: {} });
function addRun(s: Set_, r: Xml | undefined) {
  if (!r) return;
  Object.assign(s.r, r.a);
  for (const c of r.c) s.rx[FILL.test(c.n) ? "fill" : c.n] = c;
}
function addPara(s: Set_, p: Xml | undefined) {
  if (!p) return;
  Object.assign(s.p, p.a);
  for (const c of p.c)
    if (c.n === "defRPr") addRun(s, c);
    else if (/^bu(None|Char|AutoNum|Blip)$/.test(c.n)) s.x.bullet = c;
    else if (/^buClr(Tx)?$/.test(c.n)) s.x.buClr = c;
    else s.x[c.n] = c;
}
const addLevel = (s: Set_, list: Xml | undefined, level: number) => (addPara(s, down(list, "defPPr")), addPara(s, down(list, `lvl${level + 1}pPr`)));
const NUMS: Record<string, string> = { arabic: "decimal", alphaLc: "lower-alpha", alphaUc: "upper-alpha", romanLc: "lower-roman", romanUc: "upper-roman" };
// Bullets that are a picture font's letters.
const WING: Record<string, string> = { "§": "▪", "ü": "✓", "Ø": "➢", q: "❑", v: "❖", l: "●", n: "■", "¡": "○", "·": "•", "à": "→" };

// `from`: what it takes its text's looks from, the furthest first. `steps`: the clicks its paragraphs come in at.
function wordsOf(body: Xml | undefined, cx: Cx, from: (Xml | undefined)[], bodies: Xml[], ref: { color?: Xml; font?: string }, steps?: Map<number, number>): Words | undefined {
  const ps = all(body, "p");
  if (!body || !ps.length) return undefined;
  const set: Record<string, string> = {};
  for (const b of bodies) Object.assign(set, b.a);
  const fit = bodies.map((b) => down(b, "normAutofit")).filter(Boolean).pop();
  const k = Number(fit?.a.fontScale || 1e5) / 1e5;
  const less = Number(fit?.a.lnSpcReduction || 0) / 1e5;
  const emu = (v: string | undefined, d: number) => Number(v ?? d) * cx.scale;
  const counts: number[] = [];
  const paras: Para[] = ps.slice(0, 2000).map((p, i) => {
    const pPr = down(p, "pPr");
    const level = Math.min(8, Number(pPr?.a.lvl || 0));
    const s = none();
    addLevel(s, from[0], level);
    if (ref.color) s.rx.fill = { n: "solidFill", a: {}, c: [ref.color], t: "" };
    for (const list of from.slice(1)) addLevel(s, list, level);
    addPara(s, pPr);
    const size = (r: Record<string, string>) => (Number(r.sz || 1800) / 100) * PT * cx.scale * k;
    const gap = (x: Xml | undefined, of: number) => (down(x, "spcPts") ? (Number(down(x, "spcPts")!.a.val) / 100) * PT * cx.scale : ((Number(down(x, "spcPct")?.a.val || 0) / 1e5) * of * 1.2));
    const runs: Run[] = [];
    for (const r of p.c) {
      if (!/^(r|br|fld)$/.test(r.n)) continue;
      const one: Set_ = { ...s, r: { ...s.r }, rx: { ...s.rx } };
      addRun(one, down(r, "rPr"));
      runs.push(runOf(r, one, cx, size(one.r), ref.font));
    }
    const end = none();
    Object.assign(end.r, s.r);
    addRun(end, down(p, "endParaRPr"));
    const own = runs.length ? Math.max(...runs.map((r) => r.size || 0)) : size(end.r);
    const ln = s.x.lnSpc;
    const b = s.x.bullet;
    const said = runs.some((r) => r.text.trim());
    let bullet: Para["bullet"];
    if (said && b?.n === "buChar") {
      const c = b.a.char || "•";
      bullet = { char: /wing|symbol|webding/i.test(s.x.buFont?.a.typeface || "") ? WING[c] || "•" : c };
    } else if (said && b?.n === "buAutoNum") {
      counts[level] = (counts[level] ?? Number(b.a.startAt || 1) - 1) + 1;
      bullet = { num: NUMS[/^(arabic|alphaLc|alphaUc|romanLc|romanUc)/.exec(b.a.type || "")?.[1] || "arabic"], at: counts[level] };
    } else if (said && b?.n === "buBlip") bullet = { char: "•" };
    counts.length = Math.min(counts.length, level + 1);
    if (!bullet && said) delete counts[level];
    const color = bullet && s.x.buClr?.n === "buClr" ? colorOf(s.x.buClr, cx) : null;
    const left = emu(s.p.marL, 0);
    const indent = emu(s.p.indent, 0);
    const align = ({ ctr: "center", r: "right", just: "justify", dist: "justify" } as const)[s.p.algn || "l"];
    return {
      runs,
      ...(align ? { align } : {}),
      line: down(ln, "spcPts") ? `${Math.round(((Number(down(ln, "spcPts")!.a.val) / 100) * PT * cx.scale) * 10) / 10}px` : Math.round(((Number(down(ln, "spcPct")?.a.val || 1e5) / 1e5) - less) * 1.2 * 100) / 100,
      before: gap(s.x.spcBef, own),
      after: gap(s.x.spcAft, own),
      ...(left ? { left } : {}),
      ...(!bullet && indent ? { indent } : {}),
      ...(bullet ? { bullet } : {}),
      ...(color ? { bulletColor: cssOf(color) } : {}),
      size: own,
      ...(steps?.has(i) ? { step: steps.get(i) } : {}),
    };
  });
  // Empty paragraphs at its end take room only where it's set from the bottom or the middle.
  const turn = set.vert === "vert" || set.vert === "eaVert" ? 90 : set.vert === "vert270" ? 270 : undefined;
  return {
    paras,
    anchor: set.anchor === "ctr" ? "middle" : set.anchor === "b" ? "bottom" : "top",
    inset: [emu(set.tIns, 45720), emu(set.rIns, 91440), emu(set.bIns, 45720), emu(set.lIns, 91440)],
    ...(set.wrap === "none" ? { nowrap: true } : {}),
    ...(Number(set.numCol) > 1 ? { columns: Number(set.numCol) } : {}),
    ...(turn ? { turn } : {}),
  };
}
function runOf(x: Xml, s: Set_, cx: Cx, size: number, font?: string): Run {
  const c = s.rx.fill ? (s.rx.fill.n === "gradFill" ? colorOf(all(down(s.rx.fill, "gsLst"), "gs")[0], cx) : colorOf(s.rx.fill, cx)) : null;
  const mark = colorOf(s.rx.highlight, cx);
  const link = s.rx.hlinkClick;
  const rel = link && cx.part.rels.get(link.a["r:id"]);
  const to = !link ? "" : /hlinksldjump/.test(link.a.action || "") ? (rel && cx.slides.has(rel.target) ? `#slide:${cx.slides.get(rel.target)}` : "") : rel?.out && /^(https?|mailto):/i.test(rel.target) ? rel.target : "";
  const face = s.rx.latin?.a.typeface || (font ? `+${font}-lt` : "") || s.rx.ea?.a.typeface || "";
  const hue = to ? colorOf(down(cx.theme?.xml, "themeElements", "clrScheme", "hlink"), cx) : null;
  return {
    text: x.n === "br" ? "\n" : down(x, "t")?.t || "",
    size,
    color: hue ? cssOf(hue) : c ? cssOf(c) : "#000000",
    font: fontOf(face, cx),
    ...(s.r.b === "1" || s.r.b === "true" ? { bold: true } : {}),
    ...(s.r.i === "1" || s.r.i === "true" ? { italic: true } : {}),
    ...((s.r.u && s.r.u !== "none") || to ? { under: true } : {}),
    ...(s.r.strike && s.r.strike !== "noStrike" ? { strike: true } : {}),
    ...(Number(s.r.baseline) ? { up: Number(s.r.baseline) / 1e5, size: size * 0.66 } : {}),
    ...(Number(s.r.spc) ? { space: (Number(s.r.spc) / 100) * PT * cx.scale } : {}),
    ...(s.r.cap === "all" || s.r.cap === "small" ? { caps: s.r.cap } : {}),
    ...(mark ? { mark: cssOf(mark) } : {}),
    ...(to ? { href: to } : {}),
    ...(x.n === "fld" && x.a.type === "slidenum" ? { number: true, text: "" } : {}),
  } as Run;
}
function fontOf(face: string, cx: Cx): string | undefined {
  const m = /^\+(mj|mn)-(lt|ea|cs)$/.exec(face);
  if (!m) return face || fontOf("+mn-lt", cx);
  const f = down(cx.theme?.xml, "themeElements", "fontScheme", m[1] === "mj" ? "majorFont" : "minorFont");
  return down(f, "latin")?.a.typeface || undefined;
}

/* ---------- a slide's boxes ---------- */

const phOf = (x: Xml | undefined) => x && find(x.c.find((c) => /^nv\w*Pr$/.test(c.n)), "ph");
const SAME: Record<string, string> = { ctrTitle: "title", subTitle: "body", obj: "body" };
// The box on a layout or a master that a slide's is an instance of: by its number, else by its kind.
function parent(ph: Xml, in_: Part | undefined, master = false): Xml | undefined {
  const have = all(down(in_?.xml, "cSld", "spTree"), "sp").map((sp) => [sp, phOf(sp)] as const).filter((x): x is readonly [Xml, Xml] => !!x[1]);
  const type = ph.a.type || "obj";
  const kind = (t: string | undefined) => (t ? SAME[t] || t : "body");
  return (!master && ph.a.idx ? have.find(([, p]) => p.a.idx === ph.a.idx) : undefined)?.[0] || have.find(([, p]) => p.a.type === type)?.[0] || have.find(([, p]) => kind(p.a.type) === kind(type))?.[0];
}
const XF = /^xfrm$/;
const xfrm = (x: Xml | undefined) => x?.c.find((c) => XF.test(c.n)) || down(x, "spPr", "xfrm") || down(x, "grpSpPr", "xfrm");
interface Build {
  whole: Map<string, number>;
  paras: Map<string, Map<number, number>>;
}

function placeOf(xf: Xml | undefined, cx: Cx): At | null {
  const [off, ext] = [down(xf, "off"), down(xf, "ext")];
  if (!off || !ext) return null;
  const [x, y, w, h] = cx.move(Number(off.a.x), Number(off.a.y), Number(ext.a.cx), Number(ext.a.cy));
  return { x, y, w, h, ...(Number(xf!.a.rot) ? { turn: Number(xf!.a.rot) / 60000 } : {}), ...(xf!.a.flipH === "1" ? { flipX: true } : {}), ...(xf!.a.flipV === "1" ? { flipY: true } : {}) };
}
function linkOf(x: Xml, cx: Cx): string | undefined {
  const h = down(x.c.find((c) => /^nv\w*Pr$/.test(c.n)), "cNvPr", "hlinkClick");
  const rel = h && cx.part.rels.get(h.a["r:id"]);
  if (!rel) return undefined;
  return rel.out ? (/^https?:/i.test(rel.target) ? rel.target : undefined) : cx.slides.has(rel.target) ? `#slide:${cx.slides.get(rel.target)}` : undefined;
}

function boxes(tree: Xml | undefined, cx: Cx, build: Build, own: boolean): Item[] {
  const out: Item[] = [];
  for (const x0 of tree?.c || []) {
    // Two ways to draw one thing: what any program draws, when it has that.
    const alt = x0.n === "AlternateContent" ? (down(x0, "Fallback")?.c.length ? down(x0, "Fallback") : down(x0, "Choice")) : null;
    for (const x of alt ? alt.c : [x0]) {
      const about = down(x.c.find((c) => /^nv\w*Pr$/.test(c.n)), "cNvPr");
      if (about?.a.hidden === "1") continue;
      // A layout's or a master's placeholders are there to be filled in, not shown.
      if (!own && phOf(x)) continue;
      const step = about ? build.whole.get(about.a.id) : undefined;
      const href = linkOf(x, cx);
      const alt_ = about?.a.descr ? { alt: about.a.descr.slice(0, 300) } : {};
      for (const i of boxOf(x, cx, build, own)) out.push({ ...i, ...(step != null ? { step } : {}), ...(href ? { href } : {}), ...(i.kind === "shape" || i.kind === "picture" || i.kind === "chart" ? alt_ : {}) } as Item);
    }
  }
  return out;
}

function boxOf(x: Xml, cx: Cx, build: Build, own: boolean): Item[] {
  if (x.n === "grpSp") {
    const xf = down(x, "grpSpPr", "xfrm");
    const at = placeOf(xf, cx);
    const fill = fillOf(down(x, "grpSpPr"), cx);
    const [co, ce] = [down(xf, "chOff"), down(xf, "chExt")];
    if (!at || !co || !ce) return boxes(x, { ...cx, ...(fill != null ? { group: fill } : {}) }, build, own);
    const [kx, ky] = [at.w / (Number(ce.a.cx) || 1), at.h / (Number(ce.a.cy) || 1)];
    const turned = !!(at.turn || at.flipX || at.flipY);
    const [ox, oy] = turned ? [0, 0] : [at.x, at.y];
    const in_: Cx = { ...cx, ...(fill != null ? { group: fill } : {}), move: (a, b, w, h) => [ox + (a - Number(co.a.x)) * kx, oy + (b - Number(co.a.y)) * ky, w * kx, h * ky] };
    const items = boxes(x, in_, build, own);
    return turned || build.whole.has(down(x, "nvGrpSpPr", "cNvPr")?.a.id || "") ? [turned ? { ...at, kind: "group", items } : { x: 0, y: 0, w: cx.deck.size[0], h: cx.deck.size[1], kind: "group", items }] : items;
  }
  if (x.n === "graphicFrame") return frameOf(x, cx);
  if (x.n === "pic") return pictureOf(x, cx);
  if (x.n !== "sp" && x.n !== "cxnSp") return [];

  const sp = down(x, "spPr");
  const ph = phOf(x);
  const ups = ph ? [parent(ph, cx.layout), parent(ph, cx.master, true)].filter((p): p is Xml => !!p) : [];
  const at = placeOf(xfrm(x), cx) || ups.map((u) => placeOf(xfrm(u), cx)).find(Boolean);
  if (!at) return [];
  const look = down(x, "style");
  const ref = (name: string) => {
    const r = down(look, name);
    return r && Number(r.a.idx) ? { i: Number(r.a.idx), color: colorOf(r, cx) } : null;
  };
  const fr = ref("fillRef");
  let fill = fillOf(sp, cx);
  for (const u of ups) fill ??= fillOf(down(u, "spPr"), cx);
  if (fill == null && fr) fill = fillOf(fr.i > 1000 ? themeStyle(cx, "bgFillStyleLst", fr.i - 1000) : themeStyle(cx, "fillStyleLst", fr.i), { ...cx, ph: fr.color || undefined });
  const lr = ref("lnRef");
  const ln = down(sp, "ln") || ups.map((u) => down(u, "spPr", "ln")).find(Boolean);
  const stroke = lineOf(ln, cx, lr ? themeStyle(cx, "lnStyleLst", lr.i) : undefined, lr?.color);
  const er = ref("effectRef");
  const shadow = shadowOf(sp, cx) || (er && !down(sp, "effectLst") ? shadowOf(themeStyle(cx, "effectStyleLst", er.i), { ...cx, ph: er.color || undefined }) : undefined);

  const geom = down(sp, "prstGeom") || (down(sp, "custGeom") ? undefined : ups.map((u) => down(u, "spPr", "prstGeom")).find(Boolean));
  const name = geom?.a.prst || "rect";
  const adj: Record<string, number> = {};
  for (const g of all(down(geom, "avLst"), "gd")) adj[g.a.name] = Number((g.a.fmla || "").replace(/^val\s+/, "")) || 0;

  if (x.n === "cxnSp" || /^(line|straightConnector1|bentConnector\d|curvedConnector\d)$/.test(name)) {
    if (!stroke) return [];
    const { w, h } = at;
    const bend = (adj.adj1 ?? 50000) / 1e5;
    const pts: [number, number][] = /^bentConnector2/.test(name) ? [[0, 0], [w, 0], [w, h]] : /^bent/.test(name) ? [[0, 0], [w * bend, 0], [w * bend, h], [w, h]] : /^curved/.test(name) ? [[0, 0], [w * bend, 0], [w * bend, h], [w, h]] : [[0, 0], [w, h]];
    return [{ ...at, kind: "line", points: pts, curve: /^curved/.test(name), line: stroke }];
  }

  const form = down(sp, "custGeom") ? custom(down(sp, "custGeom")!, at.w, at.h, Number(down(xfrm(x), "ext")?.a.cx) || 1, Number(down(xfrm(x), "ext")?.a.cy) || 1) : preset(name, at.w, at.h, adj);
  const type = ph ? ph.a.type || "obj" : "";
  const style = !ph ? undefined : /^(title|ctrTitle)$/.test(type) ? "titleStyle" : /^(body|subTitle|obj|tbl|chart|dgm|pic|media|clipArt)$/.test(type) ? "bodyStyle" : "otherStyle";
  const body = down(x, "txBody");
  const lists = [style ? down(cx.master?.xml, "txStyles", style) : cx.deck.text, ...[...ups].reverse().map((u) => down(u, "txBody", "lstStyle")), down(body, "lstStyle")];
  const bodies = [...[...ups].reverse().map((u) => down(u, "txBody", "bodyPr")), down(body, "bodyPr")].filter((b): b is Xml => !!b);
  const font = down(look, "fontRef");
  const id = down(x.c.find((c) => /^nv\w*Pr$/.test(c.n)), "cNvPr")?.a.id || "";
  const words = wordsOf(body, cx, lists, bodies, { color: font?.c[0], font: font && /^(major|minor)$/.test(font.a.idx) ? (font.a.idx === "major" ? "mj" : "mn") : undefined }, build.paras.get(id));
  const has = words?.paras.some((p) => p.runs.some((r) => r.text.trim() || r.number));
  if (!fill && !stroke && !has) return [];
  if (words && /^(title|ctrTitle)$/.test(type)) words.tag = type === "title" ? "h2" : "h1";
  return [{ ...at, kind: "shape", ...(form.path ? { path: form.path, open: form.open } : { radius: form.radius }), ...(fill ? { fill } : {}), ...(stroke ? { line: stroke } : {}), ...(shadow ? { shadow } : {}), ...(has ? { words } : {}) }];
}

function pictureOf(x: Xml, cx: Cx): Item[] {
  const ph = phOf(x);
  const at = placeOf(xfrm(x), cx) || (ph ? [parent(ph, cx.layout), parent(ph, cx.master, true)].map((u) => placeOf(xfrm(u), cx)).find(Boolean) : null);
  if (!at) return [];
  const sp = down(x, "spPr");
  const blip = down(x, "blipFill", "blip");
  const src = cx.deck.picture(blip, cx.part);
  if (!src) return [];
  const geom = down(sp, "prstGeom");
  const adj: Record<string, number> = {};
  for (const g of all(down(geom, "avLst"), "gd")) adj[g.a.name] = Number((g.a.fmla || "").replace(/^val\s+/, "")) || 0;
  const form = down(sp, "custGeom") ? custom(down(sp, "custGeom")!, at.w, at.h, Number(down(xfrm(x), "ext")?.a.cx) || 1, Number(down(xfrm(x), "ext")?.a.cy) || 1) : preset(geom?.a.prst || "rect", at.w, at.h, adj);
  const stroke = lineOf(down(sp, "ln"), cx);
  const shadow = shadowOf(sp, cx);
  const dim = Number(down(blip, "alphaModFix")?.a.amt || 1e5) / 1e5;
  const nv = down(x, "nvPicPr", "nvPr");
  const media = find(nv, "media")?.a["r:embed"] || down(nv, "videoFile")?.a["r:link"];
  const video = media ? cx.deck.media(media, cx.part) : "";
  const crop = cropOf(down(x, "blipFill"));
  return [{ ...at, kind: "picture", src, ...(crop ? { crop } : {}), ...(form.radius ? { radius: form.radius } : {}), ...(form.path ? { path: form.path } : {}), ...(stroke ? { line: stroke } : {}), ...(shadow ? { shadow } : {}), ...(dim < 1 ? { opacity: dim } : {}), ...(video ? { video } : {}) }];
}

function frameOf(x: Xml, cx: Cx): Item[] {
  const at = placeOf(xfrm(x), cx);
  const data = down(x, "graphic", "graphicData");
  if (!at || !data) return [];
  const tbl = down(data, "tbl");
  if (tbl) return [tableOf(tbl, at, cx)];
  const chart = down(data, "chart");
  if (chart) {
    const part = cx.deck.part(cx.part.rels.get(chart.a["r:id"])?.target);
    const c = part && chartOf(part, { ...cx, part });
    if (c) return [{ ...at, kind: "chart", chart: c }];
    cx.deck.missed.charts++;
    return [];
  }
  const ids = down(data, "relIds");
  if (ids) {
    // SmartArt: the drawing PowerPoint keeps of it, beside its data.
    const art = [...cx.part.rels.values()].filter((r) => /diagramDrawing$/.test(r.type));
    const to = cx.part.rels.get(ids.a["r:dm"])?.target.replace(/data(\d*)\.xml$/, "drawing$1.xml");
    const part = cx.deck.part((art.find((r) => r.target === to) || art[0])?.target);
    const tree = down(part?.xml, "spTree");
    if (part && tree) {
      const k = cx.scale;
      return boxes(tree, { ...cx, part, move: (a, b, w, h) => [at.x + a * k, at.y + b * k, w * k, h * k] }, { whole: new Map(), paras: new Map() }, true);
    }
    cx.deck.missed.art++;
    return [];
  }
  // Something from another program, by the picture kept of it.
  const pic = find(data, "pic");
  return pic ? pictureOf(pic, cx).map((p) => ({ ...p, ...at }) as Item) : [];
}

const NO_STYLE = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";
const GRID = "{5940675A-B579-460E-94D1-54222C63F5DA}";
function tableOf(t: Xml, at: At, cx: Cx): Item {
  const pr = down(t, "tblPr");
  const on = (k: string) => pr?.a[k] === "1" || pr?.a[k] === "true";
  const id = (down(pr, "tableStyleId")?.t || "").trim().toUpperCase();
  const style = all(cx.deck.tables, "tblStyle").find((s) => s.a.styleId?.toUpperCase() === id);
  const cols = all(down(t, "tblGrid"), "gridCol").map((c) => Number(c.a.w) * cx.scale);
  const trs = all(t, "tr");
  const solid = (name: string, ...mods: [string, number][]): Xml => ({ n: "solidFill", a: {}, t: "", c: [{ n: "schemeClr", a: { val: name }, t: "", c: mods.map(([n, v]) => ({ n, a: { val: String(v) }, c: [], t: "" })) }] });
  // The style PowerPoint gives a table that doesn't say (Medium Style 2, Accent 1), when the file doesn't hold it.
  const plain = !style && !!id && id !== NO_STYLE && id !== GRID;
  const rows = trs.map((tr, r) => ({
    h: Number(tr.a.h || 0) * cx.scale,
    cells: all(tr, "tc").map((tc, c): Cell => {
      if (tc.a.hMerge === "1" || tc.a.vMerge === "1") return { under: true };
      const pr_ = down(tc, "tcPr");
      const head = on("firstRow") && r === 0;
      const band = on("bandRow") && (r - (on("firstRow") ? 1 : 0)) % 2 === 0 && !head;
      const parts = style ? ["wholeTbl", ...(band ? ["band1H"] : on("bandRow") && !head ? ["band2H"] : []), ...(on("lastCol") && c === cols.length - 1 ? ["lastCol"] : []), ...(on("firstCol") && c === 0 ? ["firstCol"] : []), ...(on("lastRow") && r === trs.length - 1 ? ["lastRow"] : []), ...(head ? ["firstRow"] : [])].map((n) => down(style, n)).filter(Boolean) : [];
      let fill = fillOf(pr_, cx);
      for (const p of [...parts].reverse()) fill ??= fillOf(down(p, "tcStyle", "fill"), cx);
      if (fill == null && plain) fill = fillOf(head ? solid("accent1") : solid("accent1", ["tint", band ? 40000 : 20000]), cx);
      const tx = [...parts].reverse().map((p) => down(p, "tcTxStyle")).filter(Boolean);
      const color = tx.map((p) => p!.c.find((k) => /Clr$/.test(k.n))).find(Boolean) || (plain ? solid(head ? "lt1" : "dk1").c[0] : undefined);
      const bold = tx.some((p) => p!.a.b === "on") || (plain && head);
      const from: Xml = { n: "lstStyle", a: {}, t: "", c: [{ n: "defPPr", a: {}, t: "", c: [{ n: "defRPr", a: bold ? { b: "1" } : {}, t: "", c: [] }] }] };
      const words = wordsOf(down(tc, "txBody"), cx, [cx.deck.text, from], [{ n: "bodyPr", a: { tIns: pr_?.a.marT || "45720", bIns: pr_?.a.marB || "45720", lIns: pr_?.a.marL || "91440", rIns: pr_?.a.marR || "91440", anchor: pr_?.a.anchor || "t" }, c: [], t: "" }], { color });
      const [across, deep] = [Number(tc.a.gridSpan || 1), Number(tc.a.rowSpan || 1)];
      const edge = (own: string, side: string, inner: boolean): Stroke | null => {
        const said = down(pr_, own);
        if (said) return lineOf(said, cx);
        for (const p of [...parts].reverse()) {
          const b = down(p, "tcStyle", "tcBdr", inner ? (/left|right/.test(side) ? "insideV" : "insideH") : side) || down(p, "tcStyle", "tcBdr", side);
          if (b) return lineOf(down(b, "ln"), cx);
        }
        return plain ? { color: "#ffffff", width: PT * cx.scale * (head && side === "bottom" ? 3 : 1) } : id === GRID ? { color: cssOf(colorOf(solid("tx1"), cx) || rgb("000000")), width: PT * cx.scale } : null;
      };
      return { ...(words ? { words } : {}), ...(fill ? { fill } : {}), across, down: deep, lines: [edge("lnT", "top", r > 0), edge("lnR", "right", c + across < cols.length), edge("lnB", "bottom", r + deep < trs.length), edge("lnL", "left", c > 0)] };
    }),
  }));
  return { ...at, kind: "table", cols, rows };
}

const CHARTS: Record<string, Chart["type"]> = { barChart: "bar", bar3DChart: "bar", lineChart: "line", line3DChart: "line", areaChart: "area", area3DChart: "area", pieChart: "pie", pie3DChart: "pie", ofPieChart: "pie", doughnutChart: "doughnut", scatterChart: "scatter", bubbleChart: "scatter" };
function chartOf(part: Part, cx: Cx): Chart | null {
  const c = down(part.xml, "chart");
  const area = down(c, "plotArea");
  const kinds = (area?.c || []).filter((k) => CHARTS[k.n]);
  if (!c || !kinds.length) return null;
  const type = CHARTS[kinds[0].n];
  const points = (x: Xml | undefined) => {
    const cache = x && (find(x, "numCache") || find(x, "strCache") || find(x, "numLit") || find(x, "strLit") || find(x, "lvl"));
    const out: string[] = [];
    for (const p of all(cache, "pt")) out[Number(p.a.idx)] = down(p, "v")?.t || "";
    const count = Number(down(cache, "ptCount")?.a.val || out.length);
    return { values: Array.from({ length: Math.min(count, 2000) }, (_, i) => out[i]), format: down(cache, "formatCode")?.t };
  };
  const solid = (x: Xml | undefined) => ((f) => (f && !/gradient|url/.test(f) ? f : f ? /(#[0-9a-f]{6}|rgba?\([^)]*\))/i.exec(f)?.[1] : undefined))(fillOf(x, cx));
  const accent = (i: number) => cssOf(colorOf({ n: "", a: {}, t: "", c: [{ n: "schemeClr", a: { val: `accent${(i % 6) + 1}` }, t: "", c: i >= 6 ? [{ n: "lumMod", a: { val: "60000" }, c: [], t: "" }] : [] }] }, cx) || rgb("4472c4"));
  let cats: string[] = [];
  let format: string | undefined;
  let k = 0;
  const round = type === "pie" || type === "doughnut";
  const series: Chart["series"] = kinds.flatMap((g) =>
    all(g, "ser").map((s) => {
      const i = k++;
      const v = points(down(s, "val") || down(s, "yVal"));
      const xs = down(s, "xVal") ? points(down(s, "xVal")).values.map(Number) : undefined;
      const names = points(down(s, "cat")).values;
      if (names.length > cats.length) cats = names.map((n) => n || "");
      format ??= v.format;
      const sp = down(s, "spPr");
      const own = CHARTS[g.n] === "line" || CHARTS[g.n] === "scatter" ? solid(down(sp, "ln")) || solid(down(s, "marker", "spPr")) || solid(sp) : solid(sp);
      const color = own || accent(i);
      const colors: string[] = round ? v.values.map((_, j) => accent(j)) : [];
      for (const d of all(s, "dPt")) ((f) => f && (colors[Number(down(d, "idx")?.a.val)] = f))(solid(down(d, "spPr")));
      return { name: points(down(s, "tx")).values[0] || "", values: v.values.map((n) => (n == null || n === "" || !Number.isFinite(Number(n)) ? null : Number(n))), color, ...(colors.length ? { colors } : {}), ...(xs?.every(Number.isFinite) ? { xs } : {}), ...(CHARTS[g.n] !== type ? { type: CHARTS[g.n] as "bar" } : {}) };
    }),
  );
  if (!series.length) return null;
  const grouping = down(kinds[0], "grouping")?.a.val;
  const labels = (g: Xml | undefined, n: string) => down(down(g, "dLbls") || down(all(g, "ser")[0], "dLbls"), n)?.a.val === "1";
  const valAx = down(area, "valAx");
  const scale = down(valAx, "scaling");
  const legend = down(c, "legend");
  const rich = find(down(c, "title"), "rich");
  const title = rich ? all(rich, "p").map((p) => all(p, "r").map((r) => down(r, "t")?.t || "").join("")).join(" ") : down(c, "autoTitleDeleted")?.a.val !== "1" && down(c, "title") && series.length === 1 ? series[0].name : "";
  const text = find(down(part.xml, "txPr"), "defRPr");
  const at = down(valAx, "numFmt")?.a.formatCode;
  return {
    type,
    cats: cats.length ? cats : series[0].values.map((_, i) => String(i + 1)),
    series,
    ...(down(kinds[0], "barDir")?.a.val === "bar" ? { across: true, ...(down(area, "catAx", "scaling", "orientation")?.a.val === "maxMin" ? { down: true } : {}) } : {}),
    ...(grouping === "stacked" ? { stack: "stacked" as const } : grouping === "percentStacked" ? { stack: "percent" as const } : {}),
    ...(title.trim() ? { title: title.trim() } : {}),
    ...(legend ? { legend: ({ l: "left", t: "top", b: "bottom" } as const)[down(legend, "legendPos")?.a.val || "r"] || "right" } : {}),
    ...(labels(kinds[0], "showVal") || labels(kinds[0], "showPercent") ? { labels: true } : {}),
    ...(labels(kinds[0], "showPercent") ? { percent: true } : {}),
    format: at && at !== "General" ? at : format && format !== "General" ? format : "",
    ...(down(scale, "min") ? { min: Number(down(scale, "min")!.a.val) } : {}),
    ...(down(scale, "max") ? { max: Number(down(scale, "max")!.a.val) } : {}),
    color: ((f) => f || cssOf(colorOf({ n: "", a: {}, t: "", c: [{ n: "schemeClr", a: { val: "tx1" }, c: [], t: "" }] }, cx) || rgb("404040")))(solid(text)),
    font: fontOf("+mn-lt", cx),
    size: (Number(text?.a.sz || 1400) / 100) * PT * cx.scale,
    grid: !!down(valAx, "majorGridlines"),
    axes: down(valAx, "delete")?.a.val !== "1" || down(area, "catAx", "delete")?.a.val !== "1",
  };
}

/* ---------- the file ---------- */

class Reader {
  files: Files;
  parts = new Map<string, Part | null>();
  used: Record<string, Uint8Array> = {};
  names = new Map<string, string>();
  missed = { pictures: new Set<string>(), charts: 0, art: 0, videos: 0 };
  text: Xml | undefined; // what text is set in that nothing else says
  tables: Xml | undefined;
  size: [number, number] = [1920, 1080];
  constructor(files: Files) {
    this.files = files;
  }
  part(path: string | undefined): Part | undefined {
    if (!path) return undefined;
    if (!this.parts.has(path)) {
      const dir = path.slice(0, path.lastIndexOf("/"));
      const read = (p: string) => (this.files[p] ? readXml(new TextDecoder().decode(this.files[p])) : null);
      const xml = read(path);
      const rels: Part["rels"] = new Map();
      for (const r of read(`${dir}/_rels/${path.slice(dir.length + 1)}.rels`)?.c || []) {
        const out = r.a.TargetMode === "External";
        rels.set(r.a.Id, { type: r.a.Type || "", target: out ? r.a.Target || "" : join(dir, r.a.Target || ""), out });
      }
      this.parts.set(path, xml && { path, xml, rels });
    }
    return this.parts.get(path) || undefined;
  }
  rel(p: Part | undefined, type: string): Part | undefined {
    for (const r of p?.rels.values() || []) if (r.type.endsWith(`/${type}`)) return this.part(r.target);
    return undefined;
  }
  // A file of its media, kept under media/ by its name.
  keep(path: string): string {
    if (!this.names.has(path)) {
      const name = path.split("/").pop()!.replace(/[^\w.-]+/g, "-");
      let as = `media/${name}`;
      for (let i = 2; this.used[as]; i++) as = `media/${i}-${name}`;
      this.used[as] = this.files[path];
      this.names.set(path, as);
    }
    return this.names.get(path)!;
  }
  picture(blip: Xml | undefined, p: Part): string {
    if (!blip) return "";
    const svg = find(blip, "svgBlip")?.a["r:embed"];
    const ids = [svg, blip.a["r:embed"]].filter((x): x is string => !!x);
    const paths = ids.map((id) => p.rels.get(id)).filter((r) => r && !r.out && this.files[r.target]).map((r) => r!.target);
    const path = paths.find((x) => PICTURE.test(x));
    if (path) return this.keep(path);
    if (paths[0]) this.missed.pictures.add(paths[0]);
    return "";
  }
  media(id: string, p: Part): string {
    const r = p.rels.get(id);
    if (!r || r.out || !this.files[r.target] || !VIDEO.test(r.target) || this.files[r.target].length > 20e6) return this.missed.videos++, "";
    return this.keep(r.target);
  }
}
function join(dir: string, to: string): string {
  const out = to.startsWith("/") ? [] : dir.split("/");
  for (const s of to.split("/")) s === ".." ? out.pop() : s && s !== "." && out.push(s);
  return out.join("/");
}

// Which click brings in what, and which paragraph of it.
function buildOf(slide: Xml): Build {
  const b: Build = { whole: new Map(), paras: new Map() };
  let click = -1;
  const walk = (x: Xml) => {
    for (const c of x.c) {
      if (c.n === "cTn" && c.a.presetClass) {
        if (c.a.nodeType === "clickEffect") click++;
        if (c.a.presetClass === "entr") {
          const to = find(c, "spTgt");
          const id = to?.a.spid;
          const r = down(to, "txEl", "pRg");
          if (id && r) {
            if (!b.paras.has(id)) b.paras.set(id, new Map());
            for (let i = Number(r.a.st); i <= Math.min(Number(r.a.end), Number(r.a.st) + 200); i++) if (!b.paras.get(id)!.has(i)) b.paras.get(id)!.set(i, Math.max(0, click));
          } else if (id && !b.whole.has(id)) b.whole.set(id, Math.max(0, click));
        }
        continue;
      }
      walk(c);
    }
  };
  const t = down(slide, "timing");
  if (t) walk(t);
  // One that's there in whole at a click, and then in parts at others, is in its parts.
  for (const id of b.paras.keys()) b.whole.delete(id);
  return b;
}

// Its files as a deck's, with what didn't come; or why it isn't one.
export function pptxDeck(files: Files, name = ""): { files: Files; title: string; notes: string[] } | { error: string } {
  if (!isPptx(files)) return { error: "Not a PowerPoint file (.pptx)." };
  const r = new Reader(files);
  const top = r.part("ppt/presentation.xml");
  if (!top) return { error: "Couldn't open the PowerPoint file: ppt/presentation.xml can't be read." };
  const sz = down(top.xml, "sldSz");
  const [cw, ch] = [Number(sz?.a.cx) || 9144000, Number(sz?.a.cy) || 6858000];
  const wide = cw / ch > 1.55;
  r.size = wide ? [1920, 1080] : [1440, 1080];
  const scale = Math.min(r.size[0] / cw, r.size[1] / ch);
  const [ox, oy] = [(r.size[0] - cw * scale) / 2, (r.size[1] - ch * scale) / 2];
  r.text = down(top.xml, "defaultTextStyle");
  r.tables = r.part("ppt/tableStyles.xml")?.xml;
  const order = all(down(top.xml, "sldIdLst"), "sldId").map((s) => top.rels.get(s.a["r:id"])?.target).filter((p): p is string => !!p && !!r.part(p));
  if (!order.length) return { error: "No slides in the PowerPoint file." };
  const slides = new Map(order.map((p, i) => [p, i]));
  const drawn: Drawn[] = order.map((path) => {
    const part = r.part(path)!;
    const layout = r.rel(part, "slideLayout");
    const master = r.rel(layout, "slideMaster");
    const theme = r.rel(master, "theme");
    const over = [part, layout].map((p) => down(p?.xml, "clrMapOvr", "overrideClrMapping")).find(Boolean);
    const cx: Cx = { deck: r, part, layout, master, theme, map: { ...(down(master?.xml, "clrMap")?.a || {}), ...(over?.a || {}) }, move: (x, y, w, h) => [ox + x * scale, oy + y * scale, w * scale, h * scale], scale, slides };
    const tree = (p: Part | undefined) => down(p?.xml, "cSld", "spTree");
    const no: Build = { whole: new Map(), paras: new Map() };
    const bare = part.xml.a.showMasterSp === "0";
    const items = [...(bare || layout?.xml.a.showMasterSp === "0" ? [] : boxes(tree(master), { ...cx, part: master! }, no, false)), ...(bare ? [] : boxes(tree(layout), { ...cx, part: layout! }, no, false)), ...boxes(tree(part), cx, buildOf(part.xml), true)];
    let back = "";
    for (const p of [part, layout, master]) {
      const bg = down(p?.xml, "cSld", "bg");
      if (!bg || !p) continue;
      const pr = down(bg, "bgPr");
      const rf = down(bg, "bgRef");
      const i = Number(rf?.a.idx || 0);
      back = (pr ? fillOf(pr, { ...cx, part: p }) : fillOf(i > 1000 ? themeStyle(cx, "bgFillStyleLst", i - 1000) : themeStyle(cx, "fillStyleLst", i), { ...cx, part: theme || p, ph: colorOf(rf, cx) || undefined })) || "";
      break;
    }
    const title = all(tree(part), "sp").find((s) => /^(title|ctrTitle)$/.test(phOf(s)?.a.type || ""));
    const said = (x: Xml | undefined) => all(down(x, "txBody"), "p").map((p) => p.c.map((c) => (c.n === "br" ? "\n" : /^(r|fld)$/.test(c.n) ? down(c, "t")?.t || "" : "")).join("")).join("\n").trim();
    const notes = all(tree(r.rel(part, "notesSlide")), "sp").filter((s) => phOf(s)?.a.type === "body").map(said).join("\n").trim();
    return { name: said(title).replace(/\s+/g, " ").slice(0, 60), items, ...(back ? { back } : {}), ...(notes ? { notes } : {}), ...(part.xml.a.show === "0" ? { hidden: true } : {}) };
  });
  // PowerPoint says how a slide comes in; a deck of ours, how the next one does.
  order.forEach((path, i) => {
    const t = find(r.part(path)!.xml, "transition");
    const how = t && (t.c[0]?.n || (find(r.part(path)!.xml, "morph") ? "morph" : ""));
    if (i && how) drawn[i - 1].next = how === "push" ? "push" : how === "morph" ? "magic" : "fade";
  });
  const core = files["docProps/core.xml"] ? readXml(new TextDecoder().decode(files["docProps/core.xml"])) : null;
  const called = (down(core, "title")?.t || "").trim();
  const title = (/^(powerpoint presentation|presentation|untitled|slide \d+)?$/i.test(called) ? "" : called) || name.trim() || drawn[0].name || "Slides";
  const text = drawDeck(title.slice(0, 120), wide ? "16:9" : "4:3", drawn);
  const enc = new TextEncoder();
  const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const { pictures, charts, art, videos } = r.missed;
  return {
    files: { ...Object.fromEntries(Object.entries(text).map(([p, t]) => [p, enc.encode(t)])), ...r.used },
    title: title.slice(0, 120),
    notes: [
      pictures.size ? `${some(pictures.size, "picture")} left out: ${[...new Set([...pictures].map((p) => p.split(".").pop()!.toUpperCase()))].join(", ")} files don't show in a browser.` : "",
      charts ? `${some(charts, "chart")} left out: agentbook can't draw that kind.` : "",
art ? `${some(art, "SmartArt drawing")} left out: no picture in the file.` : "",
      videos ? `${some(videos, "video")} left out: only the still picture came.` : "",
    ].filter(Boolean),
  };
}
