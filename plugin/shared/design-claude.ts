// The tokens of a claude.ai Design System (its tokens.json) as a design system keeps them here (design-system.ts): the W3C
// format's design.tokens.json, a design.resolver.json where there are two themes or more, and the fonts it lists.
//
// Every name in CSS stays as claude.ai writes it (--ink, .title), so its previews draw as they did. It's what Open Relics'
// scripts/claude-tokens.mjs does: change both together. `left` names what the format has no way to say.
//
// Plain values, no Node here.

type Obj = Record<string, any>;
export interface FromClaude {
  tokens: Obj;
  resolver: Obj | null;
  fonts: Obj[];
  left: string[];
}

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const OURS = "open-relics";

export function color(text: unknown): Obj | null {
  const s = String(text).trim().toLowerCase();
  const srgb = (r: number, g: number, b: number, a = 1): Obj => ({ colorSpace: "srgb", components: [r, g, b].map((x) => round(x / 255)), ...(a < 1 ? { alpha: round(a) } : {}), hex: `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}` });
  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) { const h = m[1].length < 6 ? [...m[1]].map((c) => c + c).join("") : m[1], n = (i: number) => parseInt(h.slice(i, i + 2), 16); return srgb(n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1); }
  if (s === "transparent") return srgb(0, 0, 0, 0);
  m = /^(rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\(([^()]*)\)$/.exec(s);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean), space = m[1] === "color" ? parts.shift() : m[1].replace(/^(rgb|hsl)a$/, "$1");
  if (parts.length < 3 || parts.length > 4) return null;
  const read = (p: string, full: number): number | "none" => (p === "none" ? "none" : /%$/.test(p) ? (parseFloat(p) / 100) * full : /^-?[\d.]+(deg)?$/.test(p) ? parseFloat(p) : NaN);
  const a = parts[3] === undefined ? 1 : read(parts[3], 1), full = ({ rgb: [255, 255, 255], hsl: [360, 100, 100], hwb: [360, 100, 100], oklch: [1, 0.4, 360], oklab: [1, 0.4, 0.4], lch: [100, 150, 360], lab: [100, 125, 125] } as Record<string, number[]>)[space!] ?? [1, 1, 1];
  const c = parts.slice(0, 3).map((p, i) => read(p, full[i]));
  if ([...c, a].some((x) => Number.isNaN(x as number)) || a === "none") return null;
  if (space === "rgb") return c.includes("none") ? null : srgb(c[0] as number, c[1] as number, c[2] as number, a as number);
  return { colorSpace: space, components: c.map((x) => (x === "none" ? x : round(x, 5))), ...((a as number) < 1 ? { alpha: round(a as number) } : {}) };
}
const dimension = (v: unknown): { value: number; unit: string } | null => { const m = /^(-?(?:\d+|\d*\.\d+))(px|rem)?$/.exec(String(v).trim()); return m && (m[2] || Number(m[1]) === 0 || typeof v === "number") ? { value: Number(m[1]), unit: m[2] || "px" } : null; };
function shadow(text: unknown): Obj | Obj[] | null {
  if (String(text).trim() === "none") return { color: color("transparent"), ...Object.fromEntries(["offsetX", "offsetY", "blur", "spread"].map((k) => [k, { value: 0, unit: "px" }])) };
  const all = String(text).split(/,(?![^(]*\))/).map((one) => {
    const parts: string[] = one.trim().match(/[a-z]+\([^()]*\)|[^\s]+/gi) || [], inset = parts.includes("inset"), sizes = parts.map(dimension).filter(Boolean), tint = parts.filter((p) => p !== "inset" && !dimension(p));
    const c = tint.length === 1 ? color(tint[0]) : null;
    if (!c || sizes.length < 2 || sizes.length > 4) return null;
    const zero = { value: 0, unit: "px" };
    return { color: c, offsetX: sizes[0], offsetY: sizes[1], blur: sizes[2] ?? zero, spread: sizes[3] ?? zero, ...(inset ? { inset: true } : {}) };
  });
  return all.includes(null) ? null : all.length === 1 ? all[0] : (all as Obj[]);
}

export function fromClaude(from: any): FromClaude {
  const left: string[] = [], tokens: Obj = {}, themed: Obj = {}, ids: string[] = list(from?.color?.themes).map((t) => t.id).filter((x) => typeof x === "string");
  if (!ids.length) ids.push("light");
  const [first] = ids, key = (name: unknown) => String(name).replace(/[{}.]/g, "-").replace(/^\$+/, "");
  const about = (t: Obj) => (typeof t.usage === "string" && t.usage ? { $description: t.usage } : {});
  const group = (type?: string, note?: string) => ({ ...(type ? { $type: type } : {}), ...(note ? { $description: note } : {}), $extensions: { [OURS]: { css: "" } } });
  const add = (family: string, t: Obj, make: (v: any) => unknown, type?: string) => {
    const name = key(t.name), value = (v: unknown, theme: string) => { const got = make(v); if (got == null) left.push(`${family}: ${t.name} is ${JSON.stringify(v)}${theme && ids.length > 1 ? ` in ${theme}` : ""}`); return got; };
    const each = isObj(t.value) ? t.value : { [first]: t.value }, base = value(each[first] ?? Object.values(each)[0], first);
    if (base == null) return;
    tokens[family][name] = { ...(type ? { $type: type } : {}), $value: base, ...about(t), ...(name !== t.name ? { $extensions: { [OURS]: { css: t.name } } } : {}) };
    for (const id of ids.slice(1)) if (each[id] !== undefined && each[id] !== each[first]) { const v = value(each[id], id); if (v != null) ((themed[id] ??= {})[family] ??= {})[name] = { ...(type ? { $type: type } : {}), $value: v }; }
  };
  if (list(from?.color?.tokens).length) {
    tokens.color = group("color", from.color.note);
    for (const t of list(from.color.tokens)) add("color", t, (v) => { const a = /^\{(.+)\}$/.exec(v); return a ? `{color.${key(a[1])}}` : color(v); });
  }
  const families = isObj(from?.type?.families) ? from.type.families : {};
  if (Object.keys(families).length) tokens.font = { $type: "fontFamily", ...Object.fromEntries(Object.entries(families).map(([k, v]) => [key(k), { $value: String(v).split(",").map((n) => n.trim().replace(/^(["'])(.*)\1$/, "$2")) }])) };
  for (const g of list(from?.type?.groups)) for (const s of list(g.styles)) {
    const size = dimension(s.fontSize), family = s.family ?? g.family;
    if (!size || !Object.hasOwn(families, family)) { left.push(`type: ${s.name} is ${JSON.stringify(s.fontSize)} in ${JSON.stringify(family)}`); continue; }
    const px = size.unit === "rem" ? size.value * 16 : size.value, em = /^(-?[\d.]+)em$/.exec(s.letterSpacing), tall = dimension(s.lineHeight);
    const ratio = s.lineHeight === undefined ? null : typeof s.lineHeight === "number" || /^[\d.]+$/.test(s.lineHeight) ? (Number(s.lineHeight) < 10 ? Number(s.lineHeight) : Number(s.lineHeight) / px) : /^[\d.]+%$/.test(s.lineHeight) ? parseFloat(s.lineHeight) / 100 : /^[\d.]+em$/.test(s.lineHeight) ? parseFloat(s.lineHeight) : tall ? (tall.unit === "rem" ? tall.value * 16 : tall.value) / px : null;
    if (ratio === null) left.push(`type: ${s.name} has the line height ${JSON.stringify(s.lineHeight)}, so 1.2 is used`);
    const space = s.letterSpacing === undefined ? { value: 0, unit: "px" } : em ? { value: round(Number(em[1]) * size.value, 5), unit: size.unit } : dimension(s.letterSpacing);
    if (!space) left.push(`type: ${s.name} has the letter spacing ${JSON.stringify(s.letterSpacing)}, so 0 is used`);
    const name = key(s.name), ours = { ...(name !== s.name ? { css: s.name } : {}), ...(s.fontStyle === "italic" ? { fontStyle: "italic" } : {}), ...(s.sample ? { sample: s.sample } : {}) };
    (tokens.type ??= group("typography"))[name] = { $value: { fontFamily: `{font.${key(family)}}`, fontSize: size, fontWeight: /^\d+$/.test(s.fontWeight) ? Number(s.fontWeight) : s.fontWeight ?? 400, letterSpacing: space ?? { value: 0, unit: "px" }, lineHeight: round(ratio ?? 1.2, 5) }, ...about(s), ...(Object.keys(ours).length ? { $extensions: { [OURS]: ours } } : {}) };
  }
  for (const [family, f] of Object.entries((from || {}) as Obj)) {
    if (["color", "type", "font"].includes(family) || !isObj(f) || !list(f.tokens).length) continue;
    tokens[key(family)] = group(undefined, f.note);
    for (const t of list(f.tokens)) {
      const v = isObj(t.value) ? Object.values(t.value)[0] : t.value, part = family === "opacity" && /^[\d.]+%$/.test(v); // 5% is the number 0.05
      const kind = family === "shadow" ? "shadow" : part ? "number" : ["opacity", "lineHeight"].includes(family) && /^[\d.]+$/.test(v) ? "number" : /^[\d.]+m?s$/.test(v) ? "duration" : /^cubic-bezier\(/.test(v) ? "cubicBezier" : dimension(v) ? "dimension" : typeof v === "number" || /^-?[\d.]+$/.test(v) ? "number" : color(v) ? "color" : "dimension";
      add(key(family), t, ({ shadow, dimension, color, number: (x: string) => (part ? round(parseFloat(x) / 100) : Number(x)), duration: (x: string) => { const m = /^([\d.]+)(m?s)$/.exec(x); return m && { value: Number(m[1]), unit: m[2] }; }, cubicBezier: (x: string) => { const n = x.slice(13, -1).split(",").map(Number); return n.length === 4 && n.every(Number.isFinite) ? n : null; } } as Record<string, (v: any) => unknown>)[kind], kind);
    }
    if (Object.keys(tokens[key(family)]).every((k) => k.startsWith("$"))) delete tokens[key(family)];
  }
  const resolver = ids.length < 2 ? null : {
    $schema: "https://www.designtokens.org/schemas/2025.10/resolver.json", version: "2025.10",
    sets: { base: { sources: [{ $ref: "design.tokens.json" }] } },
    modifiers: { theme: { default: first, contexts: Object.fromEntries(ids.map((id) => [id, themed[id] ? [themed[id]] : []])) } },
    resolutionOrder: [{ $ref: "#/sets/base" }, { $ref: "#/modifiers/theme" }],
  };
  const fonts = list(from?.type?.fonts).map(({ family, file, weight, style }) => ({ family, file, ...(weight ? { weight: String(weight) } : {}), ...(style ? { style } : {}) }));
  return { tokens, resolver, fonts, left };
}
