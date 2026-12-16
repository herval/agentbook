// A deck from somewhere that keeps slides as boxes at places (PowerPoint, pptx.ts; ChatGPT, chatgpt-deck.ts), as one
// of ours (deck.ts): each box is an element where it was, its words are paragraphs and lists anyone can change by hand,
// its table a table and its chart a drawing. Both readers say what a slide has in the terms below, in the deck's own
// pixels, and this writes the files.

import { DECK_CSS, DECK_JSON, slideFile } from "./deck.ts";

export interface Run {
  text: string;
  size?: number;
  color?: string;
  font?: string;
  bold?: boolean;
  italic?: boolean;
  under?: boolean;
  strike?: boolean;
  // Above the line (a share of its size), or below when negative.
  up?: number;
  space?: number;
  caps?: "all" | "small";
  mark?: string;
  href?: string;
  // The slide's own number, whatever its place comes to be.
  number?: boolean;
}
export interface Para {
  runs: Run[];
  align?: "left" | "center" | "right" | "justify";
  // A share of its size, or pixels ("40px").
  line?: number | string;
  before?: number;
  after?: number;
  left?: number;
  indent?: number;
  bullet?: { char: string } | { num: string; at: number };
  bulletColor?: string;
  // An empty one's.
  size?: number;
  // Comes in at this click.
  step?: number;
}
export interface Words {
  paras: Para[];
  anchor?: "top" | "middle" | "bottom";
  inset?: [number, number, number, number]; // top, right, bottom, left
  nowrap?: boolean;
  columns?: number;
  turn?: 90 | 270;
  tag?: "h1" | "h2" | "p";
}
export interface Stroke {
  color: string;
  width: number;
  dash?: "dashed" | "dotted";
  head?: boolean; // an arrow where it starts
  tail?: boolean; // and where it ends
}
export interface At {
  x: number;
  y: number;
  w: number;
  h: number;
  turn?: number;
  flipX?: boolean;
  flipY?: boolean;
  step?: number;
  href?: string;
  shadow?: string;
}
export interface Cell {
  words?: Words;
  fill?: string;
  across?: number;
  down?: number;
  // Covered by another one's across or down.
  under?: boolean;
  lines?: [Stroke | null, Stroke | null, Stroke | null, Stroke | null]; // top, right, bottom, left
}
export interface Chart {
  type: "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
  across?: boolean; // bars that lie down
  down?: boolean; // and are counted from the top
  stack?: "stacked" | "percent";
  title?: string;
  cats: string[];
  series: { name: string; values: (number | null)[]; xs?: number[]; color: string; colors?: string[]; type?: "bar" | "line" | "area" }[];
  legend?: "right" | "left" | "top" | "bottom";
  labels?: boolean;
  percent?: boolean; // a pie's labels say its share
  format?: string;
  min?: number;
  max?: number;
  color?: string; // its words'
  font?: string;
  size?: number;
  grid?: boolean;
  axes?: boolean;
}
export type Item = At &
  (
    | { kind: "shape"; path?: string; open?: boolean; radius?: string; fill?: string; line?: Stroke; words?: Words; alt?: string; opacity?: number }
    | { kind: "picture"; src: string; crop?: [number, number, number, number]; radius?: string; path?: string; line?: Stroke; alt?: string; opacity?: number; video?: string }
    | { kind: "line"; points: [number, number][]; curve?: boolean; line: Stroke }
    | { kind: "table"; cols: number[]; rows: { h: number; cells: Cell[] }[]; color?: string }
    | { kind: "chart"; chart: Chart; alt?: string }
    | { kind: "group"; items: Item[] }
  );
export interface Drawn {
  name?: string;
  hidden?: boolean;
  back?: string; // CSS for its background
  items: Item[];
  notes?: string;
  // How the next one comes in.
  next?: "fade" | "push" | "magic";
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);
const attr = (s: string) => esc(s).replace(/"/g, "&quot;");
const n = (v: number) => String(Math.round(v * 100) / 100);
const px = (v: number) => (Math.abs(v) < 0.05 ? "0" : `${Math.round(v * 10) / 10}px`);
// Padding, in as few numbers as say it.
const sides = ([t, r, b, l]: number[]) => [t, r, b, l].slice(0, l !== r ? 4 : t !== b ? 3 : t !== r ? 2 : 1).map(px).join(" ");
type Css = Record<string, string | undefined>;
const css = (o: Css) => Object.entries(o).filter((e): e is [string, string] => !!e[1]).map(([k, v]) => `${k}:${v}`).join(";");
const style = (o: Css) => (css(o) ? ` style="${attr(css(o))}"` : "");

/* ---------- fonts ---------- */

// Families Google Fonts has, of those decks are set in; and the stand-ins for Office's own, as wide as they are.
const GOOGLE = "Abril Fatface,Alegreya,Anton,Archivo,Archivo Black,Arimo,Arvo,Barlow,Barlow Condensed,Bebas Neue,Bitter,Cabin,Carlito,Caladea,Caveat,Comfortaa,Cormorant Garamond,Crimson Text,DM Sans,DM Serif Display,Dancing Script,EB Garamond,Exo 2,Figtree,Fira Code,Fira Sans,Fraunces,Geist,Gelasio,Hanken Grotesk,Heebo,IBM Plex Mono,IBM Plex Sans,IBM Plex Serif,Inconsolata,Instrument Sans,Instrument Serif,Inter,Inter Tight,JetBrains Mono,Josefin Sans,Jost,Karla,Lato,Lexend,Libre Baskerville,Libre Franklin,Lobster,Lora,Manrope,Merriweather,Merriweather Sans,Montserrat,Mulish,Newsreader,Noto Sans,Noto Serif,Nunito,Nunito Sans,Old Standard TT,Open Sans,Oswald,Outfit,Overpass,Oxygen,PT Sans,PT Serif,Pacifico,Playfair Display,Plus Jakarta Sans,Poppins,Public Sans,Quattrocento,Quicksand,Raleway,Red Hat Display,Roboto,Roboto Condensed,Roboto Mono,Roboto Slab,Rubik,Sora,Source Code Pro,Source Sans 3,Source Serif 4,Space Grotesk,Space Mono,Spectral,Syne,Titillium Web,Ubuntu,Urbanist,Work Sans,Yanone Kaffeesatz".split(",");
const LIKE: Record<string, string> = { calibri: "Carlito", "calibri light": "Carlito", cambria: "Caladea", aptos: "Figtree", "aptos display": "Figtree", "aptos light": "Figtree", georgia: "Gelasio", "source sans pro": "Source Sans 3", "source serif pro": "Source Serif 4" };
const ONE_WEIGHT = new Set(["Abril Fatface", "Anton", "Archivo Black", "Bebas Neue", "DM Serif Display", "Instrument Serif", "Lobster", "Pacifico"]);
const SERIF = /georgia|garamond|times|cambria|serif(?! ?(display )?sans)|baskerville|palatino|book antiqua|bodoni|didot|caladea|gelasio|playfair|merriweather$|lora|constantia|rockwell/i;
const MONO = /mono|courier|consolas|menlo|code/i;
// Families that come with a weight in their name ("Inter SemiBold").
const WEIGHT = / (Thin|ExtraLight|Extra Light|Light|Regular|Medium|SemiBold|Semi Bold|ExtraBold|Extra Bold|Black)$/i;
const HEAVY: Record<string, string> = { thin: "100", extralight: "200", light: "300", regular: "400", medium: "500", semibold: "600", extrabold: "800", black: "900" };
function googleOf(family: string): { name: string; weight?: string } | null {
  const is = (f: string) => GOOGLE.find((g) => g.toLowerCase() === f.toLowerCase());
  const whole = is(LIKE[family.toLowerCase()] || family);
  if (whole) return { name: whole, ...(/^(calibri|aptos) light$/i.test(family) ? { weight: "300" } : {}) };
  const w = WEIGHT.exec(family);
  const base = w && is(family.slice(0, w.index));
  return base ? { name: base, weight: HEAVY[w[1].toLowerCase().replace(/ /g, "")] } : null;
}

/* ---------- words ---------- */

class Writer {
  fonts = new Map<string, string>(); // a family used -> Google's, or ""
  fontOf(family: string | undefined): string | undefined {
    if (!family) return undefined;
    const name = family.replace(/[^\p{L}\p{N} _-]/gu, "").trim();
    if (!name) return undefined;
    const g = googleOf(name);
    this.fonts.set(name, g?.name || "");
    const end = MONO.test(name) ? "monospace" : SERIF.test(name) ? "serif" : "sans-serif";
    return [...new Set([name, ...(g ? [g.name] : [])])].map((f) => `'${f}'`).concat(end).join(", ");
  }
  runCss(r: Run): Css {
    const heavy = r.font && !r.bold ? googleOf(r.font)?.weight : undefined;
    return {
      "font-family": this.fontOf(r.font),
      "font-size": r.size ? px(r.size) : undefined,
      "font-weight": r.bold ? "700" : heavy,
      "font-style": r.italic ? "italic" : undefined,
      color: r.color,
      "text-decoration": [r.under ? "underline" : "", r.strike ? "line-through" : ""].filter(Boolean).join(" ") || undefined,
      "letter-spacing": r.space ? px(r.space) : undefined,
      "text-transform": r.caps === "all" ? "uppercase" : undefined,
      "font-variant": r.caps === "small" ? "small-caps" : undefined,
      background: r.mark,
      "vertical-align": r.up ? `${n(r.up * 100)}%` : undefined,
    };
  }
  // A paragraph's words: what all its runs have in common is its own, and each says only what differs.
  para(p: Para): { own: Css; html: string } {
    const runs = p.runs.filter((r) => r.text || r.number);
    const each = runs.map((r) => this.runCss(r));
    const own: Css = {};
    for (const k of Object.keys(each[0] || {})) {
      const v = each[0][k];
      // What a run can't undo for itself stays its own.
      if (v && !/^(text-decoration|background|vertical-align)$/.test(k) && each.every((e) => e[k] === v)) own[k] = v;
    }
    const html = runs
      .map((r, i) => {
        const left = Object.fromEntries(Object.entries(each[i]).filter(([k, v]) => v !== own[k]));
        // One that isn't bold or leaning, in a paragraph where the rest is.
        let text = r.number ? '<span class="n"></span>' : esc(r.text).replace(/\u000b|\n/g, "<br>").replace(/\t/g, '<span style="white-space:pre">\t</span>').replace(/ {2,}/g, (s) => "\u00a0".repeat(s.length - 1) + " ");
        const bold = left["font-weight"] === "700";
        const lean = left["font-style"] === "italic";
        if (bold) delete left["font-weight"];
        if (lean) delete left["font-style"];
        if (bold) text = `<b>${text}</b>`;
        if (lean) text = `<i>${text}</i>`;
        if (r.href) return `<a href="${attr(r.href)}"${style(left)}>${text}</a>`;
        return css(left) ? `<span${style(left)}>${text}</span>` : text;
      })
      .join("");
    return { own, html: html || "<br>" };
  }
  // Its paragraphs, those with a bullet in a list; and what they have in common, for the box they're in.
  words(w: Words): { own: Css; html: string } {
    const made = w.paras.map((p) => {
      const { own, html } = this.para(p);
      const first = p.runs.find((r) => r.text)?.size || p.size;
      return { p, html, own: { ...own, ...(own["font-size"] || !p.size ? {} : { "font-size": px(p.size) }), "text-align": p.align && p.align !== "left" ? p.align : undefined, "line-height": typeof p.line === "number" ? n(p.line) : p.line, ...(first ? {} : {}) } as Css };
    });
    const own: Css = {};
    for (const k of new Set(made.flatMap((m) => Object.keys(m.own)))) {
      const v = made[0]?.own[k];
      if (v && made.every((m) => m.own[k] === v)) own[k] = v;
    }
    const tag = w.tag || "p";
    let html = "";
    let list = "";
    const close = () => ((html += list ? `</${list}>\n` : ""), (list = ""));
    made.forEach((m, i) => {
      const { p } = m;
      // A heading has a size and a weight of its own to take back.
      const took = tag === "p" || p.bullet ? Object.fromEntries(Object.entries(m.own).filter(([k, v]) => v !== own[k])) : { "font-weight": "400", ...Object.fromEntries(Object.entries({ ...own, ...m.own }).filter(([k]) => /^font-(size|weight)$/.test(k))), ...Object.fromEntries(Object.entries(m.own).filter(([k, v]) => v !== own[k])) };
      const space: Css = { "margin-top": i && p.before ? px(p.before) : undefined, "margin-bottom": p.after && i < made.length - 1 ? px(p.after) : undefined };
      const step = p.step != null ? ` class="fragment" data-fragment-index="${p.step}"` : "";
      const b = p.bullet;
      if (b) {
        const type = "num" in b ? "ol" : "ul";
        const kind = "num" in b ? b.num : b.char === "•" ? "disc" : b.char === "◦" ? "circle" : b.char === "▪" ? "square" : `'${b.char.replace(/['\\]/g, "\\$&")}\u00a0 '`;
        const open = `<${type}${style({ "list-style": kind, "--mark": p.bulletColor })}>`;
        if (list !== type || !html.includes(open) || html.lastIndexOf("<ul") > html.lastIndexOf(open) || html.lastIndexOf("<ol") > html.lastIndexOf(open)) {
          close();
          html += `${open}\n`;
          list = type;
        }
        html += `<li${"num" in b ? ` value="${b.at}"` : ""}${step}${style({ ...took, ...space, "margin-left": px(p.left || 0) })}>${m.html}</li>\n`;
        return;
      }
      close();
      html += `<${tag}${step}${style({ ...took, ...space, "margin-left": p.left ? px(p.left) : undefined, "text-indent": p.indent ? px(p.indent) : undefined })}>${m.html}</${tag}>\n`;
    });
    close();
    return { own, html: html.trim() };
  }

  /* ---------- boxes ---------- */

  at(i: At): Css {
    const turn = [i.turn ? `rotate(${n(i.turn)}deg)` : "", i.flipX || i.flipY ? `scale(${i.flipX ? -1 : 1}, ${i.flipY ? -1 : 1})` : ""].filter(Boolean).join(" ");
    return { position: "absolute", left: px(i.x), top: px(i.y), width: px(i.w), height: px(i.h), transform: turn || undefined };
  }
  box(i: At, tag: string, more: Css, inside: string, attrs = ""): string {
    const step = i.step != null ? ` class="fragment" data-fragment-index="${i.step}"` : "";
    const html = `<${tag}${attrs}${step}${style({ ...this.at(i), ...more })}>${inside}</${tag}>`;
    return i.href ? `<a href="${attr(i.href)}">${html}</a>` : html;
  }
  item(i: Item): string {
    if (i.kind === "group") return this.box(i, "div", {}, `\n${i.items.map((x) => this.item(x)).join("\n")}\n`);
    if (i.kind === "line") return this.line(i);
    if (i.kind === "chart") return this.box(i, "div", {}, chartSvg(i.chart, i.w, i.h, this.fontOf(i.chart.font)), i.alt || i.chart.title ? ` aria-label="${attr(i.alt || i.chart.title || "")}"` : "");
    if (i.kind === "table") return this.table(i);
    if (i.kind === "picture") return this.picture(i);
    return this.shape(i);
  }
  shape(i: Extract<Item, { kind: "shape" }>): string {
    const w = i.words?.paras.some((p) => p.runs.some((r) => r.text.trim() || r.number)) ? i.words : null;
    const t = w ? this.words(w) : null;
    const label = i.alt && !t ? ` aria-label="${attr(i.alt)}"` : "";
    const flat = !i.path;
    const inner: Css = w
      ? {
          display: w.columns ? undefined : "flex",
          "flex-direction": w.columns ? undefined : "column",
          "justify-content": w.anchor === "middle" ? "center" : w.anchor === "bottom" ? "flex-end" : undefined,
          columns: w.columns ? String(w.columns) : undefined,
          padding: w.inset?.some((x) => x > 0.05) ? sides(w.inset) : undefined,
          "white-space": w.nowrap ? "nowrap" : undefined,
          "writing-mode": w.turn === 90 ? "vertical-rl" : w.turn === 270 ? "sideways-lr" : undefined,
          ...t!.own,
        }
      : {};
    const look: Css = flat ? { background: i.fill, border: i.line ? `${px(i.line.width)} ${i.line.dash || "solid"} ${i.line.color}` : undefined, "border-radius": i.radius, "box-shadow": i.shadow, "box-sizing": i.line || inner.padding ? "border-box" : undefined, opacity: i.opacity != null && i.opacity < 1 ? n(i.opacity) : undefined } : { isolation: "isolate", filter: i.shadow ? `drop-shadow(${i.shadow})` : undefined, "box-sizing": inner.padding ? "border-box" : undefined, opacity: i.opacity != null && i.opacity < 1 ? n(i.opacity) : undefined };
    // Its words aren't mirrored with it.
    const flipped = (i.flipX || i.flipY) && t;
    const art = flat ? "" : this.outline(i);
    if (flipped) return this.box({ ...i, flipX: false, flipY: false }, "div", { ...look, ...inner }, `${art ? `<div style="position:absolute;inset:0;transform:scale(${i.flipX ? -1 : 1}, ${i.flipY ? -1 : 1})">${art}</div>` : ""}${t.html}`);
    // A line's weight doesn't move its words: they're set from the box's edge, not the line's.
    if (flat && i.line && w && inner.padding) inner.padding = sides(w.inset!.map((x) => Math.max(0, x - i.line!.width)));
    return this.box(i, "div", { ...look, ...inner }, `${art}${t ? `${art ? "" : "\n"}${t.html}\n` : ""}`, label);
  }
  // A shape that isn't a box: its outline filled, and drawn.
  outline(i: Extract<Item, { kind: "shape" }>): string {
    const plainFill = i.fill && !/\(/.test(i.fill.replace(/rgba?\([^)]*\)/g, ""));
    const svg = (fill: string) => `<svg aria-hidden="true" width="${n(i.w)}" height="${n(i.h)}" viewBox="0 0 ${n(i.w)} ${n(i.h)}" style="position:absolute;left:0;top:0;z-index:-1;overflow:visible"><path d="${i.path}" fill="${fill}"${i.line ? ` stroke="${i.line.color}" stroke-width="${n(i.line.width)}" stroke-linejoin="round"${dashes(i.line)}` : ""}/></svg>`;
    if (!i.fill || i.open || plainFill) return i.line || i.fill ? svg(i.open || !i.fill ? "none" : i.fill) : "";
    return `<div style="position:absolute;inset:0;z-index:-1;background:${attr(i.fill)};clip-path:path('${i.path}')"></div>${i.line ? svg("none") : ""}`;
  }
  picture(i: Extract<Item, { kind: "picture" }>): string {
    const [t, r, b, l] = i.crop || [0, 0, 0, 0];
    const look: Css = { "border-radius": i.radius, "box-shadow": i.shadow, "box-sizing": i.line ? "border-box" : undefined, border: i.line ? `${px(i.line.width)} ${i.line.dash || "solid"} ${i.line.color}` : undefined, opacity: i.opacity != null && i.opacity < 1 ? n(i.opacity) : undefined, "clip-path": i.path ? `path('${i.path}')` : undefined };
    const src = ` src="${attr(i.src)}" alt="${attr(i.alt || "")}"${i.video ? ` data-video="${attr(i.video)}"` : ""}`;
    if (![t, r, b, l].some((x) => Math.abs(x) > 0.001)) {
      const step = i.step != null ? ` class="fragment" data-fragment-index="${i.step}"` : "";
      const html = `<img${src}${step}${style({ ...this.at(i), ...look, "object-fit": "fill" })}>`;
      return i.href ? `<a href="${attr(i.href)}">${html}</a>` : html;
    }
    const w = 1 / Math.max(0.01, 1 - l - r);
    const h = 1 / Math.max(0.01, 1 - t - b);
    return this.box(i, "div", { ...look, overflow: "hidden" }, `<img${src}${style({ position: "absolute", left: `${n(-l * w * 100)}%`, top: `${n(-t * h * 100)}%`, width: `${n(w * 100)}%`, height: `${n(h * 100)}%`, "object-fit": "fill" })}>`);
  }
  line(i: Extract<Item, { kind: "line" }>): string {
    const p = i.points;
    const d = i.curve && p.length === 4 ? `M${p[0].map(n).join(" ")}C${p.slice(1).map((x) => x.map(n).join(" ")).join(" ")}` : `M${p.map((x) => x.map(n).join(" ")).join("L")}`;
    const s = i.line;
    const size = Math.max(10, s.width * 3.2);
    const arrow = ([x, y]: [number, number], [fx, fy]: [number, number]) => {
      const a = Math.atan2(y - fy, x - fx);
      const at = (da: number, r: number) => `${n(x - r * Math.cos(a + da))} ${n(y - r * Math.sin(a + da))}`;
      return `<path d="M${n(x)} ${n(y)}L${at(0.42, size)}L${at(-0.42, size)}Z" fill="${s.color}"/>`;
    };
    const w = Math.max(1, i.w);
    const h = Math.max(1, i.h);
    return this.box({ ...i, w, h }, "svg", { overflow: "visible", "pointer-events": "none" }, `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${n(s.width)}"${dashes(s)}/>${s.head ? arrow(p[0], p[1]) : ""}${s.tail ? arrow(p[p.length - 1], p[p.length - 2]) : ""}`, ` aria-hidden="true" viewBox="0 0 ${n(w)} ${n(h)}"`);
  }
  table(i: Extract<Item, { kind: "table" }>): string {
    const whole = i.cols.reduce((a, b) => a + b, 0) || i.w;
    const edge = (s: Stroke | null | undefined) => (s ? `${px(s.width)} ${s.dash || "solid"} ${s.color}` : "0");
    const rows = i.rows
      .map((r) => {
        const cells = r.cells
          .filter((c) => !c.under)
          .map((c) => {
            const t = c.words ? this.words(c.words) : null;
            const one = t && /^<p\b[^>]*>/.test(t.html) && t.html.indexOf("<p", 2) < 0;
            // One paragraph is the cell's own words.
            const inside = !t ? "" : one ? t.html.replace(/^<p[^>]*>|<\/p>$/g, "") : t.html;
            const l = c.lines;
            return `<td${c.across && c.across > 1 ? ` colspan="${c.across}"` : ""}${c.down && c.down > 1 ? ` rowspan="${c.down}"` : ""}${style({ ...t?.own, background: c.fill, padding: c.words?.inset ? sides(c.words.inset) : undefined, "vertical-align": c.words?.anchor === "middle" ? "middle" : c.words?.anchor === "bottom" ? "bottom" : undefined, ...(l ? (new Set(l.map(edge)).size === 1 ? { border: edge(l[0]) } : { "border-top": edge(l[0]), "border-right": edge(l[1]), "border-bottom": edge(l[2]), "border-left": edge(l[3]) }) : { border: "0" }) })}>${inside}</td>`;
          })
          .join("");
        return `<tr style="height:${px(r.h)}">${cells}</tr>`;
      })
      .join("\n");
    return this.box(i, "table", { border: "0", "table-layout": "fixed", height: undefined }, `\n<colgroup>${i.cols.map((c) => `<col style="width:${n((c / whole) * 100)}%">`).join("")}</colgroup>\n${rows}\n`);
  }
}
const dashes = (s: Stroke) => (s.dash === "dotted" ? ` stroke-dasharray="0 ${n(s.width * 2.2)}" stroke-linecap="round"` : s.dash ? ` stroke-dasharray="${n(s.width * 4)} ${n(s.width * 3)}"` : "");

/* ---------- charts ---------- */

// A number as a chart says it, by what its format has: %, decimals, thousands, and what goes before and after.
export function said(v: number, format = ""): string {
  const f = format.split(";")[0].replace(/\[[^\]]*\]|_.|\*./g, "");
  const pct = /%/.test(f);
  const k = /0,+(?!\d|#|0)/.test(f) ? 1000 ** ((/0(,+)(?!\d|#|0)/.exec(f)?.[1].length) || 1) : 1;
  const x = (pct ? v * 100 : v) / k;
  const places = /[0#]\.([0#]+)/.exec(f)?.[1].length;
  const lit = (s: string) => s.replace(/"([^"]*)"/g, "$1").replace(/\\(.)/g, "$1");
  const at = f.search(/[0#]/);
  const core = /[#0][#0,.]*/.exec(f);
  const before = at > 0 ? lit(f.slice(0, at)) : "";
  const after = core && at >= 0 ? lit(f.slice(at + core[0].length).replace("%", "")) : "";
  const num = places != null ? x.toFixed(places) : String(Math.round(x * 100) / 100);
  const [a, b] = num.split(".");
  return `${before}${/#,|,0/.test(f) || (!format && Math.abs(x) >= 10000) ? a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : a}${b ? `.${b}` : ""}${pct ? "%" : ""}${after}`;
}
// Steps of 1, 2 or 5 that cover it.
function ticks(lo: number, hi: number, want = 5): number[] {
  if (hi <= lo) hi = lo + 1;
  const raw = (hi - lo) / want;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999 && out.length < 20; v += step) out.push(Math.round(v / step) * step);
  while (out.length > 2 && out[out.length - 2] >= hi) out.pop();
  return out;
}
const dark = (c: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c);
  return m ? 0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16) < 150 : true;
};
export function chartSvg(c: Chart, w: number, h: number, font?: string): string {
  const size = Math.max(14, Math.min(c.size || 24, h / 9));
  const ink = c.color || "#404040";
  const wide = (s: string, z = size) => s.length * z * 0.55;
  const cut = (s: string, room: number) => (wide(s) <= room ? s : `${s.slice(0, Math.max(1, Math.floor(room / (size * 0.55)) - 1))}…`);
  const out: string[] = [];
  const word = (x: number, y: number, s: string, { at = "middle", fill = ink, z = size, bold = false } = {}) => out.push(`<text x="${n(x)}" y="${n(y)}" text-anchor="${at}" font-size="${n(z)}" fill="${fill}"${bold ? ' font-weight="600"' : ""}>${esc(s)}</text>`);
  let [top, right, bottom, left] = [size * 0.4, size * 0.4, size * 0.4, size * 0.4];
  if (c.title) {
    word(w / 2, size * 1.4, c.title, { z: size * 1.2, bold: true });
    top += size * 2;
  }
  const round = c.type === "pie" || c.type === "doughnut";
  const color = (s: number, i: number) => c.series[s]?.colors?.[i] || c.series[s]?.color || "#4472c4";
  const keys: [string, string][] = round ? c.cats.map((k, i) => [k, color(0, i)]) : c.series.map((s) => [s.name, s.color]);
  if (c.legend && keys.length) {
    const names = keys.map(([k]) => k);
    if (c.legend === "right" || c.legend === "left") {
      const room = Math.min(w * 0.4, Math.max(...names.map((k) => wide(k))) + size * 1.8);
      const x = c.legend === "right" ? w - room : 0;
      const y0 = Math.max(top + size, h / 2 - (keys.length * size * 1.5) / 2 + size);
      keys.forEach(([k, f], i) => {
        out.push(`<rect x="${n(x)}" y="${n(y0 + i * size * 1.5 - size * 0.75)}" width="${n(size * 0.75)}" height="${n(size * 0.75)}" fill="${f}"/>`);
        word(x + size * 1.1, y0 + i * size * 1.5, cut(k, room - size * 1.2), { at: "start" });
      });
      if (c.legend === "right") right += room + size * 0.6;
      else left += room + size * 0.6;
    } else {
      const all = names.reduce((a, k) => a + wide(k) + size * 2, 0);
      const z = Math.min(1, w / all);
      let x = Math.max(0, (w - all) / 2);
      const y = c.legend === "top" ? top + size : h - size * 0.5;
      for (const [k, f] of keys) {
        out.push(`<rect x="${n(x)}" y="${n(y - size * 0.75)}" width="${n(size * 0.75)}" height="${n(size * 0.75)}" fill="${f}"/>`);
        word(x + size, y, cut(k, (wide(k) + size) * z), { at: "start" });
        x += (wide(k) + size * 2) * z;
      }
      if (c.legend === "top") top += size * 1.9;
      else bottom += size * 1.9;
    }
  }
  if (round) {
    const values = (c.series[0]?.values || []).map((v) => Math.max(0, v || 0));
    const sum = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.max(1, Math.min(w - left - right, h - top - bottom) / 2);
    const [cx, cy] = [left + (w - left - right) / 2, top + (h - top - bottom) / 2];
    const hole = c.type === "doughnut" ? r * 0.55 : 0;
    let a = -Math.PI / 2;
    const at = (t: number, q: number) => `${n(cx + q * Math.cos(t))} ${n(cy + q * Math.sin(t))}`;
    values.forEach((v, i) => {
      const b = a + (v / sum) * Math.PI * 2;
      const far = b - a > Math.PI ? 1 : 0;
      const whole = v === sum;
      const d = whole ? `M${at(a, r)}A${n(r)} ${n(r)} 0 1 1 ${at(a + Math.PI, r)}A${n(r)} ${n(r)} 0 1 1 ${at(a, r)}Z${hole ? `M${at(a, hole)}A${n(hole)} ${n(hole)} 0 1 0 ${at(a + Math.PI, hole)}A${n(hole)} ${n(hole)} 0 1 0 ${at(a, hole)}Z` : ""}` : hole ? `M${at(a, r)}A${n(r)} ${n(r)} 0 ${far} 1 ${at(b, r)}L${at(b, hole)}A${n(hole)} ${n(hole)} 0 ${far} 0 ${at(a, hole)}Z` : `M${n(cx)} ${n(cy)}L${at(a, r)}A${n(r)} ${n(r)} 0 ${far} 1 ${at(b, r)}Z`;
      if (v) out.push(`<path d="${d}" fill="${color(0, i)}" stroke="#fff" stroke-width="2"/>`);
      if (c.labels && v / sum > 0.03) {
        const m = (a + b) / 2;
        const q = hole ? (r + hole) / 2 : r * 0.68;
        word(cx + q * Math.cos(m), cy + q * Math.sin(m) + size * 0.35, c.percent ? `${Math.round((v / sum) * 100)}%` : said(v, c.format), { fill: dark(color(0, i)) ? "#fff" : "#202020" });
      }
      a = b;
    });
    return svgOf(w, h, out, font);
  }
  // Bars, lines, areas and points: a scale up the side, names or a scale along the foot.
  const cats = c.cats.length || Math.max(0, ...c.series.map((s) => s.values.length));
  const bars = c.series.filter((s) => (s.type || c.type) === "bar");
  const sums = Array.from({ length: cats }, (_, i) => bars.reduce((a, s) => a + Math.max(0, s.values[i] || 0), 0));
  const share = (v: number, i: number) => (c.stack === "percent" ? v / (sums[i] || 1) : v);
  const every = c.series.flatMap((s) => s.values.filter((v): v is number => v != null));
  const tops = c.stack === "percent" ? [0, 1] : c.stack && bars.length ? [...sums, ...every] : every;
  const lo = c.min ?? Math.min(0, ...tops);
  const hi = c.max ?? Math.max(...tops, lo + 1e-9);
  const fmt = c.stack === "percent" ? "0%" : c.format;
  const marks = ticks(lo, hi).filter((v) => (c.max == null || v <= c.max + 1e-9) && (c.min == null || v >= c.min - 1e-9));
  const [v0, v1] = [c.min ?? marks[0], c.max ?? marks[marks.length - 1]];
  const axes = c.axes !== false;
  const scatter = c.type === "scatter";
  const xs = c.series.flatMap((s) => s.xs || []);
  const xm = scatter ? ticks(Math.min(...xs, 0), Math.max(...xs, 1)) : [];
  const room = axes ? (c.across ? Math.min(w * 0.35, Math.max(0, ...c.cats.map((k) => wide(k)))) : Math.max(...marks.map((v) => wide(said(v, fmt))))) + size * 0.7 : 0;
  left += room;
  bottom += axes ? size * 1.5 : 0;
  if (axes && (c.across || scatter)) right += wide(said(marks[marks.length - 1], fmt)) / 2;
  const [pw, ph] = [Math.max(1, w - left - right), Math.max(1, h - top - bottom)];
  const up = (v: number) => (c.across ? left + ((v - v0) / (v1 - v0)) * pw : top + ph - ((v - v0) / (v1 - v0)) * ph);
  for (const v of marks) {
    if (c.grid !== false) out.push(c.across ? `<path d="M${n(up(v))} ${n(top)}v${n(ph)}" stroke="#80808040"/>` : `<path d="M${n(left)} ${n(up(v))}h${n(pw)}" stroke="#80808040"/>`);
    if (axes) c.across ? word(up(v), top + ph + size * 1.2, said(v, fmt)) : word(left - size * 0.5, up(v) + size * 0.35, said(v, fmt), { at: "end" });
  }
  const slot = (c.across ? ph : pw) / Math.max(1, cats);
  // Bars that lie down are counted from the foot, unless it says otherwise.
  const along = (i: number) => (c.across ? top + ((c.down ? i : cats - 1 - i) + 0.5) * slot : left + (i + 0.5) * slot);
  if (axes && !scatter) {
    const skip = c.across ? 1 : Math.max(1, Math.ceil(cats / Math.max(1, pw / Math.max(size * 2.2, Math.min(pw / 3, Math.max(0, ...c.cats.map((k) => wide(k))) * 0.8)))));
    c.cats.forEach((k, i) => i % skip === 0 && (c.across ? word(left - size * 0.5, along(i) + size * 0.35, cut(k, room), { at: "end" }) : word(along(i), top + ph + size * 1.2, cut(k, slot * skip))));
  }
  const groups = c.stack ? 1 : Math.max(1, bars.length);
  const thick = (slot * 0.68) / groups;
  const pos = new Array(cats).fill(0);
  bars.forEach((s, j) =>
    s.values.forEach((raw, i) => {
      if (raw == null) return;
      const v = share(raw, i);
      const from = c.stack ? pos[i] : Math.max(v0, Math.min(v1, 0));
      const to = c.stack ? from + v : v;
      pos[i] = c.stack ? to : pos[i];
      const a = along(i) - slot * 0.34 + (c.stack ? 0 : (c.across && !c.down ? bars.length - 1 - j : j) * thick);
      const [p, q] = [up(Math.min(from, to)), up(Math.max(from, to))];
      const f = s.colors?.[i] || s.color;
      out.push(c.across ? `<rect x="${n(Math.min(p, q))}" y="${n(a)}" width="${n(Math.abs(q - p))}" height="${n(thick)}" fill="${f}"/>` : `<rect x="${n(a)}" y="${n(Math.min(p, q))}" width="${n(thick)}" height="${n(Math.abs(q - p))}" fill="${f}"/>`);
      if (!c.labels) return;
      const t = said(raw, c.format);
      const mid = { fill: dark(f) ? "#fff" : "#202020" };
      if (c.across) c.stack ? word((p + q) / 2, a + thick / 2 + size * 0.35, t, mid) : word(Math.max(p, q) + size * 0.3, a + thick / 2 + size * 0.35, t, { at: "start" });
      else c.stack ? word(a + thick / 2, (p + q) / 2 + size * 0.35, t, mid) : word(a + thick / 2, Math.min(p, q) - size * 0.3, t);
    }),
  );
  if (scatter) {
    const [x0, x1] = [xm[0], xm[xm.length - 1]];
    const sx = (v: number) => left + ((v - x0) / (x1 - x0 || 1)) * pw;
    if (axes) for (const v of xm) word(sx(v), top + ph + size * 1.2, said(v));
    for (const s of c.series) s.values.forEach((v, i) => v != null && out.push(`<circle cx="${n(sx(s.xs?.[i] ?? i + 1))}" cy="${n(up(v))}" r="${n(size * 0.3)}" fill="${s.color}"/>`));
  } else
    for (const s of c.series) {
      const type = s.type || c.type;
      if (type !== "line" && type !== "area") continue;
      const pts = s.values.map((v, i) => (v == null ? null : ([along(i), up(v)] as [number, number]))).filter((p): p is [number, number] => !!p);
      const d = pts.map((p) => p.map(n).join(" ")).join("L");
      if (!d) continue;
      if (type === "area") out.push(`<path d="M${n(pts[0][0])} ${n(up(Math.max(v0, 0)))}L${d}L${n(pts[pts.length - 1][0])} ${n(up(Math.max(v0, 0)))}Z" fill="${s.color}" fill-opacity="${c.series.length > 1 ? 0.6 : 0.85}"/>`);
      else {
        out.push(`<path d="M${d}" fill="none" stroke="${s.color}" stroke-width="${n(size * 0.18)}" stroke-linejoin="round" stroke-linecap="round"/>`);
        if (cats < 24) for (const p of pts) out.push(`<circle cx="${n(p[0])}" cy="${n(p[1])}" r="${n(size * 0.22)}" fill="${s.color}"/>`);
      }
      if (c.labels) s.values.forEach((v, i) => v != null && word(along(i), up(v) - size * 0.6, said(v, c.format)));
    }
  if (axes) out.push(c.across ? `<path d="M${n(left)} ${n(top)}v${n(ph)}" stroke="#80808080"/>` : `<path d="M${n(left)} ${n(up(Math.max(v0, Math.min(v1, 0))))}h${n(pw)}" stroke="#80808080"/>`);
  return svgOf(w, h, out, font);
}
const svgOf = (w: number, h: number, out: string[], font?: string) => `<svg role="img" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}"${font ? ` font-family="${attr(font)}"` : ""}>${out.join("")}</svg>`;

/* ---------- the files ---------- */

const CSS = `/* What the slides share. Each box is where it was in the file this came from. */
section { padding: 0; counter-increment: slide; }
.n::before { content: counter(slide); }
ul, ol { margin: 0; padding: 0; }
li::marker { color: var(--mark, currentColor); }
td { font-weight: inherit; }
`;
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

// Its files: deck.json, deck.css and a file for each slide. A link to another of its slides is "#slide:<its place>".
export function drawDeck(title: string, size: "16:9" | "4:3", slides: Drawn[]): Record<string, string> {
  const w = new Writer();
  const ids: string[] = [];
  slides.forEach((s, i) => {
    const base = slug(s.name || "");
    let id = base && !/^slide-\d+$/.test(base) ? base : `s${i + 1}`;
    for (let k = 2; ids.includes(id); k++) id = `${base || `s${i + 1}`}-${k}`;
    ids.push(id);
  });
  const files: Record<string, string> = {};
  slides.forEach((s, i) => {
    const body = s.items.map((x) => w.item(x)).join("\n").replace(/href="#slide:(\d+)"/g, (_, k) => `href="#${ids[Number(k)] || ids[0]}"`);
    files[slideFile(ids[i])] = `<section id="${ids[i]}"${s.hidden ? " hidden" : ""}${s.next ? ` data-transition="${s.next}"` : ""}${style({ background: s.back })}>
${body}${s.notes?.trim() ? `\n<aside>${esc(s.notes.trim().slice(0, 4000))}</aside>` : ""}
</section>
`;
  });
  const faces: Record<string, object> = {};
  for (const name of new Set([...w.fonts.values()].filter(Boolean))) faces[slug(name)] = { family: name, href: `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, "+")}${ONE_WEIGHT.has(name) ? "" : /^(Carlito|Caladea|Arvo|Cabin Condensed|PT Sans|PT Serif|Lato|Space Mono|Gelasio|Crimson Text|Libre Baskerville|Old Standard TT|Quattrocento|Ubuntu|Oxygen)$/.test(name) ? ":wght@400;700" : ":wght@400;600;700"}&display=swap` };
  files[DECK_JSON] = `${JSON.stringify({ title, size, order: ids, cover: ids[0], format: { v: 1, shared: [DECK_CSS] }, faces }, null, 2)}\n`;
  files[DECK_CSS] = CSS;
  return files;
}
