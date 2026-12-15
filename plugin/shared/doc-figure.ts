// A figure in a doc that draws itself: an HTML file of the doc's (files/signups.html), shown in a frame with no network
// and nothing of agentbook's (server/live-block.ts). Agents may write one by hand; this makes the
// ones a Claude Doc's charts and diagrams become (plugin/cli/claude-doc.ts): the code the doc has for it, its JSX turned
// into calls (jsx.ts), the rows it draws, and what below runs it. All of it runs in the frame alone.
//
// What Claude's page gives such code, as much as a figure needs: elements as calls (__el), <claude.Visualize> with its
// rows handed to the function inside it, `datum` (which here marks nothing), <Tooltip> as the words that show on hover,
// and React's hooks as a first drawing has them. A chart kept as a description (`definition`) is drawn by `chart`.

import { fromJsx } from "./jsx.ts";

// Where a figure's colours come from: the names Claude's figures use, as agentbook's own, light and dark.
const LOOK = `
:root { color-scheme: light; --ink: #121821; --ink-2: #4a5462; --ink-3: #8a93a0; --line: #e5e8ec; --line-2: #d3d8de; --card: #ffffff; --well: #f3f4f6; --red: #c8402c; --green: #23845a;
  --c1: #2a78d6; --c2: #eb6834; --c3: #1baf7a; --c4: #d99300; --c5: #e87ba4; --c6: #008300; --c7: #4a3aa7; --c8: #e34948; --muted: #c2c8d0; }
:root[data-theme="dark"] { color-scheme: dark; --ink: #e7ecf3; --ink-2: #b4bfcd; --ink-3: #8d99a8; --line: #2b3441; --line-2: #3d4959; --card: #1a212b; --well: #232c37; --red: #ff8170; --green: #61d3a0;
  --c1: #5b9ef0; --c2: #f58a5d; --c3: #3fca98; --c4: #f0b53a; --c5: #f29bbb; --c6: #54b854; --c7: #9d90ee; --c8: #f27877; --muted: #56616f; }
:root { --cds-text-primary: var(--ink); --cds-text-secondary: var(--ink-2); --cds-text-tertiary: var(--ink-3); --cds-text-muted: var(--ink-3); --cds-background-primary: var(--card); --cds-background-secondary: var(--well);
  --cds-surface-primary: var(--card); --cds-surface-secondary: var(--well); --cds-border-primary: var(--line-2); --cds-border-secondary: var(--line);
  --cds-chart-muted: var(--muted); --cds-chart-grid: var(--line); --cds-chart-axis: var(--ink-3); --cds-chart-reference: var(--ink-2);
  --cds-chart-categorical-1: var(--c1); --cds-chart-categorical-2: var(--c2); --cds-chart-categorical-3: var(--c3); --cds-chart-categorical-4: var(--c4); --cds-chart-categorical-5: var(--c5); --cds-chart-categorical-6: var(--c6); --cds-chart-categorical-7: var(--c7); --cds-chart-categorical-8: var(--c8);
  --cds-chart-status-good: var(--green); --cds-chart-status-warning: var(--c4); --cds-chart-status-serious: var(--c2); --cds-chart-status-critical: var(--red); }
/* words of a drawing that name no colour are black where nobody says otherwise: here, the page's ink */
text:not([fill]):not([fill] *):not([style*="fill"]):not([style*="fill"] *) { fill: var(--ink); }
html { background: transparent; } body { margin: 0; color: var(--ink); font: 400 14px/1.45 "Geist", ui-sans-serif, system-ui, sans-serif; }
svg { display: block; width: 100%; height: auto; max-width: 100%; font-family: inherit; }
table { border-collapse: collapse; font-size: 13px; } th, td { padding: 5px 10px; border-bottom: 1px solid var(--line); text-align: left; } th { color: var(--ink-3); font-weight: 550; }
.off { margin: 0; color: var(--ink-3); font-size: 13px; }
`.trim();

// On the page as it is here: no names of agentbook's, nothing from it. `__el` gives HTML, which the last line puts in.
const RUN = String.raw`
const __raw = (html) => ({ html });
const __esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const __out = (c) => (c == null || typeof c === "boolean" || typeof c === "function" ? "" : Array.isArray(c) ? c.map(__out).join("") : typeof c === "object" ? ("html" in c ? c.html : "") : __esc(c));
const __frag = ({ children }) => __raw(__out(children));
const __keep = new Set("viewBox preserveAspectRatio markerWidth markerHeight refX refY markerUnits gradientUnits gradientTransform patternUnits patternContentUnits patternTransform clipPathUnits maskUnits textLength lengthAdjust pathLength stdDeviation baseFrequency numOctaves startOffset spreadMethod filterUnits primitiveUnits".split(" "));
const __dash = (k) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const __attr = (k) => (k === "className" ? "class" : k === "htmlFor" ? "for" : k === "xlinkHref" ? "href" : __keep.has(k) || k.includes("-") ? k : __dash(k));
const __void = new Set(["br", "hr", "img", "input", "col"]);
function __el(tag, props, ...kids) {
  const p = { ...(props || {}) };
  const children = kids.length ? kids : p.children;
  if (typeof tag === "function") return tag({ ...p, children: Array.isArray(children) && children.length === 1 ? children[0] : children });
  if (!/^[a-zA-Z][\w:-]*$/.test(String(tag)) || /^(script|iframe|object|embed|link|meta|base|form)$/i.test(tag)) return "";
  let at = "";
  for (const [k, v] of Object.entries(p)) {
    if (v == null || v === false || typeof v === "function" || k === "key" || k === "ref" || k === "children" || /^on/i.test(k) || !/^[\w:-]+$/.test(k)) continue;
    const val = k === "style" && typeof v === "object" ? Object.entries(v).filter(([, y]) => y != null).map(([x, y]) => (x.startsWith("--") ? x : __dash(x)) + ":" + (typeof y === "number" && y && !/opacity|weight|flex|order|zIndex|lineHeight|zoom/i.test(x) ? y + "px" : y)).join(";") : v === true ? "" : v;
    at += " " + __attr(k) + '="' + __esc(val) + '"';
  }
  return __raw("<" + tag + at + ">" + (__void.has(tag) ? "" : __out(children) + "</" + tag + ">"));
}
const __rows = (s) => (s && Array.isArray(s.data) ? s.data : s && s.ref && __data[s.ref] ? __data[s.ref] : []);
const datum = () => ({});
const __kids = (p) => __raw(__out(p.children));
const Tooltip = ({ content, detail, children }) => {
  const h = __out(children), t = [content, detail].filter((x) => typeof x === "string" || typeof x === "number").join("\n");
  return __raw(t && /<\/\w+>$/.test(h) ? h.replace(/<\/(\w+)>$/, "<title>" + __esc(t) + "</title></$1>") : h);
};
const Popover = __kids;
const claude = {
  Visualize({ sources = {}, definition, children }) {
    const fn = [children].flat().find((x) => typeof x === "function");
    const rows = Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, __rows(v)]));
    return fn ? fn({ ...rows, datum }) : definition ? chart(definition, rows) : __kids({ children });
  },
};
const __hook = { useState: (v) => [typeof v === "function" ? v() : v, () => {}], useReducer: (_, v) => [v, () => {}], useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => ({ current: v ?? null }), useEffect() {}, useLayoutEffect() {}, useId: () => "f" + Math.random().toString(36).slice(2, 8) };
const React = { ...__hook, Fragment: __frag, createElement: __el };
const { useState, useReducer, useMemo, useCallback, useRef, useEffect, useLayoutEffect, useId } = __hook;

/* A chart kept as a description: bars, lines, areas, points or tiles over one x, its levels and spans, or one number. */
const __num = (v) => (v == null || v === "" ? NaN : Number(v));
function __fmt(f, v) {
  if (v == null || v === "") return "";
  if (f && f.kind === "time") return __time(f.spec, v);
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  const s = (f && f.spec) || "", places = /\.(\d)/.exec(s), sign = s.startsWith("+") && n > 0 ? "+" : "";
  const word = /%$/.test(s) ? (n * 100).toFixed(places ? +places[1] : 0) + "%"
    : /s$/.test(s) || (!s && Math.abs(n) >= 1e5) ? (() => { const a = Math.abs(n), u = a >= 1e9 ? [1e9, "B"] : a >= 1e6 ? [1e6, "M"] : a >= 1e3 ? [1e3, "k"] : [1, ""]; return String(+(n / u[0]).toPrecision(3)) + u[1]; })()
    : n.toLocaleString("en-US", places ? { minimumFractionDigits: +places[1], maximumFractionDigits: +places[1] } : { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1 });
  return ((f && f.prefix) || "") + sign + word + ((f && f.suffix) || "");
}
function __time(spec, v) {
  const d = new Date(/^\d{4}-\d\d$/.test(v) ? v + "-01" : v);
  if (Number.isNaN(+d)) return String(v);
  const o = (x) => d.toLocaleDateString("en-US", { ...x, timeZone: "UTC" });
  return (spec || "%b %-d").replace(/%-?([a-zA-Z])/g, (_, c) => ({ Y: o({ year: "numeric" }), y: o({ year: "2-digit" }), b: o({ month: "short" }), B: o({ month: "long" }), d: String(d.getUTCDate()), e: String(d.getUTCDate()), m: String(d.getUTCMonth() + 1), a: o({ weekday: "short" }), H: String(d.getUTCHours()).padStart(2, "0"), M: String(d.getUTCMinutes()).padStart(2, "0"), q: "Q" + (Math.floor(d.getUTCMonth() / 3) + 1) })[c] ?? c);
}
function __ticks(a, b, n) {
  const step0 = (b - a) / Math.max(1, n), e = Math.pow(10, Math.floor(Math.log10(step0 || 1))), f = step0 / e;
  const step = e * (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10), out = [];
  for (let v = Math.ceil(a / step) * step; v <= b + step / 1e6; v += step) out.push(+v.toPrecision(12));
  return out;
}
const __color = (i) => "var(--c" + ((i % 8) + 1) + ")";
const __tone = (t, v) => { if (!t) return null; const c = t.cutoffs || [0], lo = c[0], hi = c[1] ?? c[0], x = t.reverse ? -v : v, l = t.reverse ? -hi : lo, h = t.reverse ? -lo : hi; return x < l ? "var(--red)" : x >= h ? "var(--green)" : "var(--muted)"; };
const __order = (vals, o) => { const u = [...new Set(vals.map(String))]; return !o ? u : o.kind === "list" ? o.values : u.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); };
function chart(d, sources, W = 760, sub = null) {
  const T = (x, y, s, more) => __el("text", { x, y, fontSize: 12, fill: "var(--ink-2)", ...more }, String(s));
  const all = sources[d.source] || Object.values(sources)[0] || [];
  if (d.kind === "stat") {
    const r = all.at(-1) || {}, say = (l) => (l.kind === "text" ? l.text : __fmt(l.format, r[l.column]));
    return __el("div", null, __el("div", { style: { color: "var(--ink-2)", fontSize: 13 } }, d.title), __el("div", { style: { fontSize: 30, fontWeight: 650 } }, __fmt(d.format, r[d.column])), __el("div", { style: { color: "var(--ink-3)", fontSize: 13 } }, [...(d.deltas || []).map((x) => __fmt(x.format, r[x.column]) + " " + (x.labels || []).map(say).join(" ")), ...(d.labels || []).map(say), d.note].filter(Boolean).join(" · ")));
  }
  if (d.kind !== "chart" || !Array.isArray(d.marks) || !d.axes?.x?.[0]) return __table(all);
  if (d.columns?.[0] && !sub) {
    const by = d.columns[0].by, vals = __order(all.map((r) => r[by]), d.columns[0].order), wrap = d.wrap || Math.min(3, vals.length);
    return __el("div", null, __el("div", { style: { fontWeight: 650, margin: "0 0 8px" } }, d.title || ""), __el("div", { style: { display: "grid", gridTemplateColumns: "repeat(" + wrap + ", minmax(0, 1fr))", gap: "12px" } }, vals.map((v) => chart({ ...d, title: String(v), note: "" }, Object.fromEntries(Object.entries(sources).map(([k, rs]) => [k, rs.filter((r) => !(by in r) || String(r[by]) === v)])), Math.max(260, 760 / wrap), 1))));
  }
  const X = d.axes.x[0], Ys = d.axes.y?.length ? d.axes.y : [{}], flat = d.orient === "horizontal", H = sub ? 220 : 340;
  const rowsOf = (m) => sources[m.source || d.source] || all;
  const when = (v) => +new Date(/^\d{4}-\d\d$/.test(v) ? v + "-01" : v);
  const band = X.type === "band", log = X.type === "log";
  const cats = band ? __order(d.marks.flatMap((m) => rowsOf(m).map((r) => r[X.column])), X.order) : [...new Set(d.marks.flatMap((m) => rowsOf(m).map((r) => (X.type === "time" ? when(r[X.column]) : __num(r[X.column])))))].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
  // Every mark's series: its name, its colour, and what it draws at each x ([from, to]).
  let hue = 0;
  const names = new Map(), colorOf = (n) => (names.has(n) || names.set(n, __color(hue++)), names.get(n));
  const marks = d.marks.map((m) => {
    const rows = rowsOf(m), split = m.group || m.stack, keys = split ? __order(rows.map((r) => r[split.by]), split.order) : [null], y = Array.isArray(m.y) ? m.y : [null, m.y], base = new Map();
    const series = keys.map((k) => {
      const name = k ?? m.title ?? (typeof m.y === "string" ? m.y : y[1]);
      return { name, color: colorOf(name), pts: rows.filter((r) => k == null || String(r[split.by]) === k).map((r) => {
        const x = band ? String(r[X.column]) : X.type === "time" ? when(r[X.column]) : __num(r[X.column]), v = __num(r[y[1]]), from = y[0] ? __num(r[y[0]]) : m.stack ? base.get(x) || 0 : 0;
        if (m.stack && !Number.isNaN(v)) base.set(x, from + v);
        return { r, x, v: m.stack ? from + v : v, from, own: v };
      }).filter((p) => !Number.isNaN(p.v)) };
    });
    return { m, series, axis: m.axis === 1 ? 1 : 0 };
  });
  const tile = marks.find((k) => k.m.type === "tile");
  const top = (d.title ? 30 : 8) + (d.note ? 18 : 0) + (names.size > 1 && !tile ? 22 : 0) + (!flat && !tile && Ys.some((Y) => Y.title) ? 14 : 0), gap = flat || tile ? 110 : 52, right = Ys[1] ? 52 : 22, keyAt = (d.title ? 30 : 8) + (d.note ? 18 : 0), bottom = H - (X.title ? 44 : 28);
  const [a0, a1] = flat ? [top + 4, bottom] : [gap, W - right];
  const step = (a1 - a0) / Math.max(1, cats.length), lo = cats[0], hi = cats.at(-1);
  // Bars and tiles stand in slots of one width, whatever a month's length.
  const slots = band || flat || !!tile || (X.type === "time" && marks.some((k) => k.m.type === "bar"));
  const px = (x) => (slots ? a0 + (cats.indexOf(x) + 0.5) * step : cats.length < 2 ? (a0 + a1) / 2 : a0 + step / 2 + ((log ? Math.log(x) - Math.log(lo) : x - lo) / (log ? Math.log(hi) - Math.log(lo) : hi - lo)) * (a1 - a0 - step));
  const grid = [];
  const ys = tile ? [] : Ys.map((Y, i) => {
    const vals = marks.filter((k) => k.axis === i).flatMap((k) => k.series.flatMap((s) => s.pts.flatMap((p) => [p.v, ...(k.m.type === "bar" || k.m.type === "area" ? [p.from] : []), ...(k.m.whisker ? k.m.whisker.map((c) => __num(p.r[c])) : [])])));
    for (const n of d.annotations || []) if (n.axis === "y") for (const r of sources[n.source || d.source] || []) vals.push(...(n.kind === "span" ? n.range : [n.value]).map((c) => __num(r[c])));
    const ok = vals.filter((v) => !Number.isNaN(v)), min = Y.min ?? (Y.type === "log" ? Math.min(...ok) : Math.min(0, ...ok)), max = Y.max ?? (Math.max(...ok, min + 1e-9) || 1);
    const ts = Y.type === "log" ? __ticks(Math.log10(min), Math.log10(max), 4).map((t) => Math.pow(10, t)) : __ticks(min, max, sub ? 3 : 5), end = Y.max ?? (Y.type === "log" ? max : Math.max(max, ts.at(-1) < max ? ts.at(-1) + (ts[1] - ts[0] || 0) : max));
    const at = (v) => { const t = Y.type === "log" ? (Math.log(v) - Math.log(min)) / (Math.log(end) - Math.log(min) || 1) : (v - min) / (end - min || 1); return flat ? gap + t * (W - right - gap) : bottom - t * (bottom - top); };
    for (const t of [...ts, ...(end > ts.at(-1) && Y.max == null && Y.type !== "log" ? [end] : [])]) {
      const q = at(t);
      if (!i) grid.push(flat ? __el("line", { x1: q, x2: q, y1: top, y2: bottom, stroke: t ? "var(--line)" : "var(--ink-3)" }) : __el("line", { x1: gap, x2: W - right, y1: q, y2: q, stroke: t ? "var(--line)" : "var(--ink-3)" }));
      grid.push(flat ? T(q, bottom + 16, __fmt(Y.format, t), { textAnchor: "middle" }) : T(i ? W - right + 6 : gap - 8, q + 4, __fmt(Y.format, t), { textAnchor: i ? "start" : "end" }));
    }
    if (Y.title && !flat) grid.push(T(i ? W - 4 : 0, top - 6, Y.title, { textAnchor: i ? "end" : "start", fontSize: 11, fill: "var(--ink-3)" }));
    return at;
  });
  const draw = [], bars = marks.filter((k) => k.m.type === "bar"), side = bars.reduce((n, k) => n + (k.m.group ? k.series.length : 1), 0) || 1;
  const thick = Math.max(1.5, Math.min(64, step * 0.76 / side));
  let slot = 0;
  for (const k of marks) {
    const { m, series } = k, at = ys[k.axis] || ys[0];
    const label = (p, x, y, more) => { for (const l of m.labels || []) draw.push(T(x, y, l.kind === "text" ? l.text : __fmt(l.format || Ys[k.axis]?.format, p.r[l.column]), { textAnchor: "middle", fontSize: 11, fill: "var(--ink)", ...more })); };
    const tip = (s, p) => __el("title", null, [band ? p.x : X.type === "time" ? __time(X.format?.spec || "%b %-d, %Y", p.x) : p.x, series.length > 1 ? s.name : null].filter((x) => x != null).join(" · ") + ": " + __fmt(m.type === "tile" ? null : Ys[k.axis]?.format, m.type === "tile" ? p.r[m.shade] : p.own));
    if (m.type === "tile") {
      const rs = rowsOf(m), yc = __order(rs.map((r) => r[m.y])), sh = rs.map((r) => __num(r[m.shade])).filter((v) => !Number.isNaN(v)), big = Math.max(...sh), small = Math.min(...sh), h = (bottom - top) / yc.length;
      yc.forEach((v, j) => draw.push(T(gap - 8, top + (j + 0.5) * h + 4, v, { textAnchor: "end" })));
      for (const r of rs) {
        const x = px(band ? String(r[X.column]) : when(r[X.column])), t = (__num(r[m.shade]) - small) / (big - small || 1), y = top + yc.indexOf(String(r[m.y])) * h;
        draw.push(__el("rect", { x: x - step / 2 + 1, y: y + 1, width: Math.max(1, step - 2), height: Math.max(1, h - 2), rx: 3, fill: "var(--c1)", fillOpacity: 0.08 + 0.85 * t }, __el("title", null, r[X.column] + " · " + r[m.y] + ": " + __fmt(null, r[m.shade]))));
        if (m.labels?.[0] && step > 30) draw.push(T(x, y + h / 2 + 4, __fmt(m.labels[0].format, r[m.labels[0].column]), { textAnchor: "middle", fontSize: 11, fill: t > 0.6 ? "#fff" : "var(--ink)" }));
      }
      continue;
    }
    series.forEach((s, j) => {
      const own = m.tone && series.length === 1, off = ((m.group ? slot + j : slot) - (side - 1) / 2) * thick;
      if (m.type === "bar") for (const p of s.pts) {
        const c = px(p.x) + off, [u, v] = [at(p.from), at(p.v)].sort((x, y) => x - y), fill = own ? __tone(m.tone, __num(p.r[m.tone.column || m.y])) : s.color;
        draw.push(__el("rect", flat ? { x: u, y: c - thick / 2, width: Math.max(1, v - u), height: thick, rx: 2, fill } : { x: c - thick / 2, y: u, width: thick, height: Math.max(1, v - u), rx: 2, fill }, tip(s, p)));
        flat ? label(p, v + 6, c + 4, { textAnchor: "start" }) : label(p, c, (p.own < 0 ? v + 13 : u - 5));
      } else {
        const pts = flat ? s.pts : [...s.pts].sort((x, y) => (band ? cats.indexOf(x.x) - cats.indexOf(y.x) : x.x - y.x)), at2 = pts.map((p) => [px(p.x), at(p.v)]), line = at2.map((q, n) => (n ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1)).join("");
        if (m.type === "area") draw.push(__el("path", { d: line + [...pts].reverse().map((p) => "L" + px(p.x).toFixed(1) + " " + at(p.from).toFixed(1)).join("") + "Z", fill: s.color, fillOpacity: m.stack ? 0.75 : 0.22 }));
        if (m.type === "line" || (m.type === "area" && !Array.isArray(m.y) && !m.stack)) draw.push(__el("path", { d: line, fill: "none", stroke: s.color, strokeWidth: 2.2, strokeLinejoin: "round", ...(m.dash ? { strokeDasharray: "5 4" } : {}) }));
        const most = m.size ? Math.max(...s.pts.map((p) => __num(p.r[m.size]) || 0)) : 0;
        pts.forEach((p, n) => {
          draw.push(__el("circle", { cx: flat ? at2[n][1] : at2[n][0], cy: flat ? at2[n][0] : at2[n][1], r: m.size ? 4 + 18 * Math.sqrt((__num(p.r[m.size]) || 0) / (most || 1)) : m.type === "point" ? 4.5 : pts.length > 40 ? 1.5 : 2.6, fill: own ? __tone(m.tone, __num(p.r[m.tone.column || m.y])) : s.color, ...(m.size ? { fillOpacity: 0.55 } : {}) }, tip(s, p)));
          label(p, at2[n][0], at2[n][1] - 8);
        });
      }
      if (m.whisker) for (const p of s.pts) { const c = px(p.x) + (m.type === "bar" ? off : 0), q = m.whisker.map((x) => at(__num(p.r[x]))); draw.push(__el("line", flat ? { y1: c, y2: c, x1: q[0], x2: q[1], stroke: "var(--ink-2)" } : { x1: c, x2: c, y1: q[0], y2: q[1], stroke: "var(--ink-2)" })); }
    });
    if (m.type === "bar") slot += m.group ? series.length : 1;
  }
  for (const n of d.annotations || []) for (const r of (sources[n.source || d.source] || []).slice(0, 12)) {
    const q = (c) => (n.axis === "y" ? (ys[0] ? ys[0](__num(r[c])) : 0) : px(band ? String(r[c]) : X.type === "time" ? when(r[c]) : __num(r[c]))), up = n.axis === "y" ? flat : !flat;
    const said = (n.labels || []).map((l) => (l.kind === "text" ? l.text : __fmt(l.format, r[l.column]))).join(" ");
    if (n.kind === "span") { const [u, v] = n.range.map(q).sort((x, y) => x - y); draw.unshift(__el("rect", up ? { x: u, y: top, width: v - u, height: bottom - top, fill: "var(--ink)", fillOpacity: 0.06 } : { x: gap, y: u, width: W - right - gap, height: v - u, fill: "var(--ink)", fillOpacity: 0.06 })); if (said) draw.push(T(up ? u + 4 : gap + 4, up ? top + 12 : u + 12, said, { fontSize: 11, fill: "var(--ink-3)" })); }
    else { const v = q(n.value); draw.push(__el("line", up ? { x1: v, x2: v, y1: top, y2: bottom, stroke: "var(--ink-2)", strokeDasharray: "4 4" } : { x1: gap, x2: W - right, y1: v, y2: v, stroke: "var(--ink-2)", strokeDasharray: "4 4" })); if (said) draw.push(T(up ? v + 4 : W - right - 4, up ? top + 12 : v - 5, said, { fontSize: 11, textAnchor: up ? "start" : "end" })); }
  }
  const every = Math.max(1, Math.ceil(cats.length / Math.max(2, Math.floor((a1 - a0) / (flat ? 16 : 72)))));
  const low = cats.map((v, i) => (i % every ? null : flat ? T(gap - 8, px(v) + 4, X.type === "time" ? __time(X.format?.spec, v) : v, { textAnchor: "end" }) : T(px(v), bottom + 16, X.type === "time" ? __time(X.format?.spec || ({ year: "%Y", quarter: "%q %Y", month: "%b %Y", hour: "%H:%M" })[X.period], v) : band ? v : __fmt(X.format, v), { textAnchor: "middle" })));
  let lx = 0;
  const key = names.size > 1 && !tile ? [...names].map(([n, c]) => { const g = __el("g", null, __el("rect", { x: lx, y: keyAt - 2, width: 10, height: 10, rx: 2, fill: c }), T(lx + 15, keyAt + 7, n)); lx += 28 + String(n).length * 6.6; return g; }) : [];
  return __el("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": d.title || "Chart" }, d.title ? T(0, 16, d.title, { fontSize: 15, fontWeight: 650, fill: "var(--ink)" }) : null, d.note ? T(0, 34, d.note, { fill: "var(--ink-3)" }) : null, key, grid, low, X.title ? T((gap + W - right) / 2, H - 4, X.title, { textAnchor: "middle", fontSize: 11, fill: "var(--ink-3)" }) : null, draw);
}
function __table(rows) {
  const cols = Object.keys(rows[0] || {});
  return cols.length ? __el("table", null, __el("tr", null, cols.map((c) => __el("th", null, c))), rows.slice(0, 200).map((r) => __el("tr", null, cols.map((c) => __el("td", null, r[c] == null ? "" : String(r[c])))))) : __el("p", { className: "off" }, "Nothing to draw.");
}
`.trim();

const inScript = (js: string) => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const json = (v: unknown) => JSON.stringify(v ?? null).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The file a doc's figure becomes. `code`: the module the doc has for it; `data`: the rows it reads from files, by the
// name it gives each ("blob/<id>"). Throws when its code can't be read.
export function figureHtml(code: string, { title = "", data = {} }: { title?: string; data?: Record<string, unknown[]> } = {}): string {
  const js = fromJsx(code)
    .replace(/^\s*import\b[^;\n]*(?:;|\n)/gm, "")
    .replace(/\bexport\s+default\s+(async\s+)?function\b(?=\s*\()/, "__default = function")
    .replace(/\bexport\s+default\s+(async\s+)?function\s+(\w+)/, "__default = $2; function $2")
    .replace(/\bexport\s+default\b/, "__default =")
    .replace(/\bexport\s+(?=const|let|var|function)/g, "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title || "Figure")}</title>
<style>${LOOK}</style></head><body><div id="figure"></div>
<script>const __data = ${json(data)};
${inScript(RUN)}
let __default = null;
try {
${inScript(js)}
;document.getElementById("figure").innerHTML = __out(typeof __default === "function" ? __default({}) : __default);
} catch (e) { document.getElementById("figure").innerHTML = '<p class="off">This figure couldn\\'t be drawn here: ' + __esc(e && e.message || e) + "</p>"; }
</script></body></html>
`;
}
