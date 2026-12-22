// A design system's tokens as the CSS that draws with them (design-system.ts). The tokens are in the W3C community group's
// format, version 2025.10: design.tokens.json, and design.resolver.json where there is more than one theme.
//
// It's what Open Relics' scripts/tokens-css.mjs does, so a tokens.css written here is the one that script writes: change both
// together. A token's path is its name: color.ink is --color-ink, and the type style type.body is the class .type-body.
//
// tokensCss({ tokens, resolver, read, fonts, title }) gives { css, problems, themes, tokens, by }: a value that can't be used is
// left out of the CSS and named. Nothing in a value can end the declaration it goes in: each is checked by its type.
//
// Plain values and text, no Node here: the server, the page and agentbook-cli all read it.

type Obj = Record<string, any>;
type Say = (problem: string) => void;
export interface Token {
  id: string;
  path: string[];
  // Its name in CSS.
  name: string;
  type?: string;
  // What it says in tokens.css, an alias a var(); and what it comes to.
  says?: string;
  comes?: string;
  about: string;
  deprecated?: unknown;
  more?: Obj;
  [own: string]: any;
}
export interface TokensCss {
  css: string;
  problems: string[];
  // The first is the one a page starts with.
  themes: string[];
  tokens: Token[];
  by: Record<string, Map<string, Token>>;
}
export const TOKENS_MAX = 2000;
export const THEMES_MAX = 8;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const OURS = "open-relics"; // our key in $extensions
const WEIGHTS: Record<string, number> = { thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700, "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900, "extra-black": 950, "ultra-black": 950 };
const LINES = ["solid", "dashed", "dotted", "double", "groove", "ridge", "outset", "inset"];
const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|math|emoji|system-ui|ui-(serif|sans-serif|monospace|rounded)|-apple-system|BlinkMacSystemFont)$/;
const FORMATS: Record<string, string> = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
// Each color space: how CSS writes it, and the largest and smallest each component can be.
const unit = [[0, 1], [0, 1], [0, 1]], xyz = [[-9, 9], [-9, 9], [-9, 9]], hue = [0, 360], cent = [0, 100];
const SPACES: Record<string, [string, number[][], string[]?]> = {
  srgb: ["color", unit], "srgb-linear": ["color", unit], "display-p3": ["color", unit], "a98-rgb": ["color", unit], "prophoto-rgb": ["color", unit], rec2020: ["color", unit], "xyz-d65": ["color", xyz], "xyz-d50": ["color", xyz],
  hsl: ["hsl", [hue, cent, cent], ["", "%", "%"]], hwb: ["hwb", [hue, cent, cent], ["", "%", "%"]],
  lab: ["lab", [cent, [-160, 160], [-160, 160]]], lch: ["lch", [cent, [0, 230], hue]],
  oklab: ["oklab", [[0, 1], [-0.5, 0.5], [-0.5, 0.5]]], oklch: ["oklch", [[0, 1], [0, 0.5], hue]],
};
const trim = (n: number) => String(Math.round(n * 1e5) / 1e5);
const merge = (a: any, b: any): any => {
  if (!isObj(a) || !isObj(b) || "$value" in b || "$value" in a || "$ref" in b) return b;
  const out: Obj = { ...a };
  for (const k of Object.keys(b)) out[k] = Object.hasOwn(a, k) ? (k.startsWith("$") ? b[k] : merge(a[k], b[k])) : b[k];
  return out;
};
const pointer = (root: any, ref: string): any => ref.replace(/^#?\/?/, "").split("/").filter(Boolean).map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")).reduce((at: any, k) => (at !== null && typeof at === "object" && Object.hasOwn(at, k) ? at[k] : undefined), root);

// The tokens under each theme: the resolver's sets and modifiers put together in its order.
function layers(tokens: Obj, resolver: Obj | null, read: (path: string) => unknown, say: Say): { themes: string[]; trees: Record<string, Obj> } {
  if (!resolver) return { themes: ["light"], trees: { light: tokens } };
  if (resolver.version !== "2025.10") say(`design.resolver.json: version is "2025.10", not ${JSON.stringify(resolver.version)}`);
  const order: Obj[] = [];
  for (const item of Array.isArray(resolver.resolutionOrder) ? resolver.resolutionOrder : []) {
    const m = isObj(item) && typeof item.$ref === "string" && /^#\/(sets|modifiers)\/(.+)$/.exec(item.$ref);
    const found = m ? pointer(resolver, item.$ref) : item;
    if (!isObj(found) || (!m && !["set", "modifier"].includes(item.type))) { say(`design.resolver.json: resolutionOrder has ${JSON.stringify(item).slice(0, 80)}, which is no set and no modifier`); continue; }
    order.push({ ...found, name: m ? m[2].replace(/~1/g, "/").replace(/~0/g, "~") : item.name, set: m ? m[1] === "sets" : item.type === "set" });
  }
  if (!order.length) say("design.resolver.json: resolutionOrder names no set");
  const contexts = (mod: Obj): string[] => (isObj(mod.contexts) ? Object.keys(mod.contexts) : []);
  const usual = (mod: Obj): string => {
    const has = contexts(mod);
    if (!has.length) say(`design.resolver.json: the modifier ${mod.name} has no contexts`);
    else if (mod.default !== undefined && !has.includes(mod.default)) say(`design.resolver.json: ${mod.name}'s default is ${JSON.stringify(mod.default)}, which isn't one of the modifier's contexts`);
    else if (mod.default === undefined && mod.name !== "theme") say(`design.resolver.json: the modifier ${mod.name} has no default, so nobody knows which of ${has.join(", ")} to use`);
    return has.includes(mod.default) ? mod.default : has[0];
  };
  const theme = order.find((o) => !o.set && o.name === "theme"), first = theme && usual(theme);
  const themes = theme && first !== undefined ? [first, ...contexts(theme).filter((c) => c !== first)] : ["light"];
  for (const t of themes) if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(t)) say(`design.resolver.json: a theme's name is letters, digits, _ and -, not ${JSON.stringify(t)}`);
  const source = (s: any, seen: string[] = []): Obj => {
    if (!isObj(s)) return say("design.resolver.json: a source is tokens, or a $ref to some"), {};
    if (typeof s.$ref !== "string") return s;
    const { $ref: ref, ...own } = s;
    if (seen.includes(ref)) return say(`design.resolver.json: ${ref} goes round in a circle`), {};
    if (ref.startsWith("#")) {
      const found = /^#\/sets\//.test(ref) ? pointer(resolver, ref) : undefined;
      if (!isObj(found)) return say(`design.resolver.json: ${ref} isn't a set in the file`), {};
      return { ...sources(found.sources, [...seen, ref]), ...own };
    }
    const [file, at] = ref.split("#"), json: any = file === "design.tokens.json" ? tokens : /^[a-z]+:|^\/|\.\./i.test(file) ? undefined : read(file);
    const found = json && at ? pointer(json, at) : json;
    if (!isObj(found)) return say(`design.resolver.json: ${ref} isn't in the package`), {};
    return { ...found, ...own };
  };
  const sources = (list: unknown, seen?: string[]): Obj => (Array.isArray(list) ? list : []).map((s) => source(s, seen)).reduce(merge, {});
  const others = new Map(order.filter((o) => !o.set && o !== theme).map((o) => [o, usual(o)]));
  const trees = Object.fromEntries(themes.map((t) => [t, order.map((o) => sources(o.set ? o.sources : o.contexts?.[o === theme ? t : others.get(o)])).reduce(merge, {})]));
  return { themes, trees };
}

// One theme's tokens, each with its type, its name in CSS, and what it says there.
function readTokens(tree: Obj, say: Say): Map<string, Token> {
  const at = (path: string[]): any => path.reduce((n: any, k) => (isObj(n) && Object.hasOwn(n, k) ? n[k] : undefined), tree);
  const isToken = (n: unknown): boolean => isObj(n) && ("$value" in n || (typeof n.$ref === "string" && /\/\$value(\/|$)/.test(n.$ref)));
  const target = (ref: string): string[] => (ref.startsWith("#") ? ref.slice(2).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")) : ref.slice(1, -1).split("."));
  // Groups that extend others, written out.
  const whole = (n: any, path: string[], seen: string[]): any => {
    if (!isObj(n) || isToken(n)) return n;
    const ref = n.$extends ?? n.$ref;
    let own = n;
    if (typeof ref === "string") {
      const to = target(ref), key = to.join(".");
      const { $extends: _e, $ref: _r, ...rest } = n;
      if (seen.includes(key) || path.join(".") === key || path.join(".").startsWith(`${key}.`)) { say(`${path.join(".")} extends ${key}, which goes round in a circle`); own = rest; }
      else if (!isObj(at(to)) || isToken(at(to))) { say(`${path.join(".")} extends ${key}, which isn't a group`); own = rest; }
      else own = merge(whole(at(to), to, [...seen, key]), rest);
    }
    return Object.fromEntries(Object.entries(own).map(([k, v]) => [k, k.startsWith("$") && k !== "$root" ? v : whole(v, [...path, k], seen)]));
  };
  tree = whole(tree, [], []);

  const tokens = new Map<string, Token>();
  (function walk(n: Obj, path: string[], prefix: string, type: string | undefined, off: unknown) {
    for (const [k, v] of Object.entries(n)) {
      if (k.startsWith("$") && k !== "$root") continue;
      const p = [...path, k], id = p.join(".");
      if (!isObj(v)) { say(`${id} is ${JSON.stringify(v)}: a token is { "$value": … }, a group is tokens by name`); continue; }
      if (/[{}.]/.test(k)) { say(`${JSON.stringify(k)}: a name can't have { } or .`); continue; }
      const part = k === "$root" ? "" : k.replace(/[^A-Za-z0-9_-]+/g, "-"), given = v.$extensions?.[OURS]?.css;
      if (given !== undefined && !(typeof given === "string" && /^[A-Za-z0-9_.-]{0,64}$/.test(given))) say(`${id}: the name in CSS is ${JSON.stringify(given)}, which isn't letters, digits and _ . -`);
      const name = typeof given === "string" && /^[A-Za-z0-9_.-]{0,64}$/.test(given) ? given : [prefix, part].filter(Boolean).join("-");
      if (isToken(v)) {
        if (Object.keys(v).some((x) => !x.startsWith("$"))) say(`${id} has both a $value and tokens: a token or a group, not both`);
        tokens.set(id, { id, path: p, name, own: v.$type, inherited: type, node: v, value: "$value" in v ? v.$value : { $ref: v.$ref }, about: typeof v.$description === "string" ? v.$description : "", deprecated: v.$deprecated ?? off, more: v.$extensions?.[OURS] });
      } else walk(v, p, name, v.$type ?? type, v.$deprecated ?? off);
    }
  })(tree, [], "", tree.$type, tree.$deprecated);

  const alias = (v: any): string | null => (typeof v === "string" && /^\{[^{}]+\}$/.test(v) ? v.slice(1, -1) : isObj(v) && typeof v.$ref === "string" && /^#\/.+\/\$value$/.test(v.$ref) ? target(v.$ref).slice(0, -1).join(".") : null);
  const no = (why: string): never => { throw new Error(why); };
  const typeOf = (t: Token, seen: string[] = []): string => {
    if (t.own) return t.own;
    const a = alias(t.value);
    if (a) { if (seen.includes(t.id)) no("goes round in a circle"); return typeOf(tokens.get(a) ?? no(`is {${a}}, which isn't a token`), [...seen, t.id]); }
    return t.inherited ?? no("has no $type, and no group round it has one");
  };
  // A value with every alias in it followed.
  const plain = (v: any, seen: string[] = []): any => {
    const a = alias(v);
    if (a) { if (seen.includes(a)) no("goes round in a circle"); return plain((tokens.get(a) ?? no(`is {${a}}, which isn't a token`)).value, [...seen, a]); }
    if (isObj(v) && typeof v.$ref === "string") {
      if (seen.includes(v.$ref)) no("goes round in a circle");
      const found = v.$ref.startsWith("#/") ? pointer(tree, v.$ref) : undefined;
      return found === undefined ? no(`is ${v.$ref}, which isn't there`) : plain(found, [...seen, v.$ref]);
    }
    if (Array.isArray(v)) return v.map((x) => plain(x, seen));
    return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, seen)])) : v;
  };

  const number = (v: unknown, what = "a number"): number => (typeof v === "number" && Number.isFinite(v) ? v : no(`is ${JSON.stringify(v)}, which isn't ${what}`));
  const measure = (v: any, units: string[], what: string): string => (isObj(v) && units.includes(v.unit) ? (number(v.value) === 0 && units[0] === "px" ? "0" : `${trim(v.value)}${v.unit}`) : no(`is ${JSON.stringify(v)}, which isn't ${what}`));
  const WRITE: Record<string, (v: any, sub: (type: string, v: any) => string) => string> = {
    color: (v) => {
      const [fn, range, units = ["", "", ""]] = (isObj(v) && Object.hasOwn(SPACES, v.colorSpace) && SPACES[v.colorSpace]) || (no(`is ${JSON.stringify(v)}, which isn't a color: { "colorSpace": "srgb", "components": [1, 0.72, 0.11] }`) as never);
      const c = v.components, a = v.alpha ?? 1;
      if (!Array.isArray(c) || c.length !== 3 || c.some((x: any, i: number) => x !== "none" && !(typeof x === "number" && x >= range[i][0] && x <= range[i][1]))) no(`has the components ${JSON.stringify(c)}: ${v.colorSpace} takes three, from ${range.map((r) => r.join(" to ")).join(", ")}`);
      if (!(typeof a === "number" && a >= 0 && a <= 1)) no(`has the alpha ${JSON.stringify(a)}, which isn't 0 to 1`);
      if (v.hex !== undefined && !/^#[0-9a-f]{6}$/i.test(v.hex)) no(`has the hex ${JSON.stringify(v.hex)}, which isn't six digits`);
      if (v.colorSpace === "srgb" && !c.includes("none")) {
        const bytes = c.map((x) => x * 255), hex = `#${bytes.map((b) => Math.round(b).toString(16).padStart(2, "0")).join("")}`;
        if (v.hex && [1, 3, 5].some((i) => Math.abs(parseInt(v.hex.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16)) > 1)) no(`has the hex ${v.hex}, and components that come to ${hex}`);
        if (bytes.every((b) => Math.abs(b - Math.round(b)) < 0.06)) return a === 1 ? hex : `rgb(${bytes.map(Math.round).join(" ")} / ${trim(a)})`;
      }
      return `${fn}(${fn === "color" ? `${v.colorSpace} ` : ""}${c.map((x: any, i: number) => (x === "none" ? x : trim(x) + units[i])).join(" ")}${a === 1 ? "" : ` / ${trim(a)}`})`;
    },
    dimension: (v) => measure(v, ["px", "rem"], 'a dimension: { "value": 16, "unit": "px" }'),
    duration: (v) => measure(v, ["ms", "s"], 'a duration: { "value": 200, "unit": "ms" }'),
    number: (v) => trim(number(v)),
    fontWeight: (v) => (Object.hasOwn(WEIGHTS, v) ? String(WEIGHTS[v]) : typeof v === "number" && v >= 1 && v <= 1000 ? trim(v) : no(`is ${JSON.stringify(v)}, which isn't a font weight`)),
    fontFamily: (v) => {
      const names: any[] = [v].flat();
      if (!names.length || names.some((n) => typeof n !== "string" || !/^[^"\\;{}<>()\n]{1,100}$/.test(n))) no(`is ${JSON.stringify(v)}, which isn't a font's name or a list of them`);
      return names.map((n) => (GENERIC.test(n) ? n : `"${n}"`)).join(", ");
    },
    cubicBezier: (v) => (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === "number") && [v[0], v[2]].every((x) => x >= 0 && x <= 1) ? `cubic-bezier(${v.map(trim).join(", ")})` : no(`is ${JSON.stringify(v)}, which isn't a curve: four numbers`)),
    strokeStyle: (v) => (LINES.includes(v) ? v : isObj(v) && Array.isArray(v.dashArray) ? "dashed" : no(`is ${JSON.stringify(v)}, which isn't a line's style`)),
    shadow: (v, sub) => [v].flat().map((s: any) => (alias(s) ? sub("shadow", s) : isObj(s) ? `${s.inset === true ? "inset " : ""}${["offsetX", "offsetY", "blur", "spread"].map((k) => sub("dimension", s[k])).join(" ")} ${sub("color", s.color)}` : no(`has ${JSON.stringify(s)}, which isn't a shadow`))).join(", ") || no("has no shadow"),
    border: (v, sub) => (isObj(v) ? `${sub("dimension", v.width)} ${sub("strokeStyle", v.style)} ${sub("color", v.color)}` : no("isn't a border: { color, width, style }")),
    transition: (v, sub) => (isObj(v) ? `${sub("duration", v.duration)} ${sub("cubicBezier", v.timingFunction)} ${sub("duration", v.delay ?? { value: 0, unit: "ms" })}` : no("isn't a transition: { duration, delay, timingFunction }")),
    gradient: (v, sub) => (Array.isArray(v) && v.length ? v.map((s) => (isObj(s) ? `${sub("color", s.color)} ${trim(Math.min(1, Math.max(0, number(plain(s.position)))) * 100)}%` : no("has a stop that isn't { color, position }"))).join(", ") : no("isn't a gradient: a list of { color, position }")),
    typography: (v, sub) => (isObj(v) ? `font-family: ${sub("fontFamily", v.fontFamily)}; font-size: ${sub("dimension", v.fontSize)}; font-weight: ${sub("fontWeight", v.fontWeight)}; letter-spacing: ${sub("dimension", v.letterSpacing)}; line-height: ${sub("number", v.lineHeight)}` : no("isn't a type style: { fontFamily, fontSize, fontWeight, letterSpacing, lineHeight }")),
  };
  // As it's written, an alias a var(); and as it comes out, for telling whether a theme changes it.
  const write = (type: string, v: any, vars: boolean): string => {
    if (v === undefined) no(`lacks ${/^[aeiou]/.test(type) ? "an" : "a"} ${type}`);
    const a = alias(v), to = a && tokens.get(a);
    if (a && !to) no(`is {${a}}, which isn't a token`);
    if (to && typeOf(to) !== type) no(`is {${a}}, a ${typeOf(to)} where a ${type} goes`);
    if (to && vars && type !== "typography") { plain(v); return `var(--${css(to.name)})`; }
    if (!Object.hasOwn(WRITE, type)) no(`has the type ${JSON.stringify(type)}, which the format doesn't have`);
    if (a) plain(v);
    const own = to ? to.value : isObj(v) && typeof v.$ref === "string" ? plain(v) : v;
    if (to) return write(type, own, vars);
    return WRITE[type](own, (t, x) => write(t, x, vars));
  };
  for (const t of tokens.values()) {
    try { t.type = typeOf(t); plain(t.value, [t.id]); t.says = write(t.type, t.value, true); t.comes = write(t.type, t.value, false); if (t.more?.fontStyle === "italic" && t.type === "typography") { t.says += "; font-style: italic"; t.comes = t.says; } } catch (e) { say(`${t.id} ${e.message}`); }
  }
  return tokens;
}
const css = (name: string): string => name.replace(/\./g, "\\.");
const cls = (name: string): string => `.${css(name).replace(/^(\d)/, "\\3$1 ")}`; // a class can't begin with a digit

export function tokensCss({ tokens, resolver, read = () => undefined, fonts, title }: { tokens: unknown; resolver?: unknown; read?: (path: string) => unknown; fonts?: unknown; title?: string }): TokensCss {
  const problems: string[] = [], say: Say = (p) => void (problems.includes(p) || problems.push(p));
  if (!isObj(tokens)) return { css: "", problems: ["design.tokens.json is an object: groups of tokens, each { \"$value\": … }"], themes: ["light"], tokens: [], by: { light: new Map() } };
  const { themes, trees } = layers(tokens, isObj(resolver) ? resolver : null, read, say), [first, ...rest] = themes;
  const by: Record<string, Map<string, Token>> = Object.fromEntries(themes.map((t) => [t, readTokens(trees[t], (p) => say(t === first || problems.includes(p) ? p : `${p} (${t})`))]));
  const all = [...by[first].values()], taken = new Map<string, string>();
  for (const t of rest) for (const id of by[t].keys()) if (!by[first].has(id)) say(`${id} is only in ${t}: ${first} lacks it`);
  const same: [string, string][] = [], varies: Record<string, [string, string][]> = Object.fromEntries(themes.map((t) => [t, []])), styles: string[] = [];
  for (const t of all) {
    if (t.says === undefined) continue;
    const kind = t.type === "typography" ? "." : "--", key = kind + t.name;
    if (!t.name) { say(`${t.id} has no name in CSS`); continue; }
    if (taken.has(key)) { say(`${t.id} and ${taken.get(key)} are both ${key} in CSS`); continue; }
    taken.set(key, t.id);
    const other = (th: string) => by[th].get(t.id);
    if (kind === ".") {
      styles.push(`${cls(t.name)} { ${t.says}; }`);
      for (const th of rest) if (other(th)?.says !== undefined && other(th).says !== t.says) styles.push(`[data-theme="${th}"] ${cls(t.name)} { ${other(th).says}; }`);
    } else if (rest.some((th) => other(th)?.says !== undefined && (other(th).says !== t.says || other(th).comes !== t.comes))) {
      // An alias is worked out where it's declared, so a theme that changes what one comes to says it again.
      varies[first].push([t.name, t.says]);
      for (const th of rest) if (other(th)?.says !== undefined && (other(th).says !== t.says || other(th).comes !== t.comes)) varies[th].push([t.name, other(th).says]);
    } else same.push([t.name, t.says]);
  }
  const faces: string[] = [];
  for (const f of Array.isArray(fonts) ? fonts.filter(isObj) : []) {
    const format = FORMATS[/\.([a-z0-9]+)$/i.exec(f.file ?? "")?.[1]?.toLowerCase()], weight = String(f.weight ?? "400"), style = f.style ?? "normal";
    if (typeof f.family !== "string" || !/^[^"\\;{}<>()\n]{1,100}$/.test(f.family) || !format || !/^(?!\/)(?!.*(^|\/)\.)[A-Za-z0-9 _.~@+/-]{1,200}$/.test(f.file) || !/^\d{1,4}( \d{1,4})?$/.test(weight) || !["normal", "italic", "oblique"].includes(style)) { say(`fonts: ${JSON.stringify(f)} isn't { family, file, weight, style }, with a woff2, woff, ttf or otf file`); continue; }
    faces.push(`@font-face { font-family: "${f.family}"; src: url("${f.file}") format("${format}"); font-weight: ${weight}; font-style: ${style}; font-display: swap; }`);
  }
  if (all.length > TOKENS_MAX) say(`${all.length} tokens: 2,000 at most`);
  if (themes.length > THEMES_MAX) say(`${themes.length} themes: 8 at most`);
  const block = (sel: string, rows: [string, string][]): string => (rows.length ? `${sel} {\n${rows.map(([n, v]) => `  --${css(n)}: ${v};`).join("\n")}\n}\n` : "");
  const name = String(title || "Tokens").replace(/\*\//g, "").replace(/\s+/g, " ").trim();
  return {
    css: `/* ${name} — generated from design.tokens.json */\n${block(":root", same)}${block(`:root, [data-theme="${first}"]`, varies[first])}${rest.map((t) => block(`[data-theme="${t}"]`, varies[t])).join("")}${[...styles, ...faces].map((l) => `${l}\n`).join("")}`,
    problems, themes, tokens: all, by,
  };
}

// What a tokens.css says, to compare two: { "[data-theme="dark"] --color-ink": "#fff", ".type-body font-size": "16px" }.
export function cssSays(text: string): Record<string, string | true> {
  const said: Record<string, string | true> = {};
  for (const [, sel, body] of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const on = sel.trim().replace(/\s+/g, " ").replace(/^:root, \[data-theme=.*\]$/, ":root");
    if (on.startsWith("@font-face")) { said[`@font-face ${body.trim().replace(/\s+/g, " ")}`] = true; continue; }
    for (const d of body.split(/;(?=\s|$)/)) { const m = /^\s*([\w\\.-]+)\s*:\s*([\s\S]+?)\s*$/.exec(d); if (m) said[`${on} ${m[1]}`] = m[2].replace(/\s+/g, " "); }
  }
  return said;
}
