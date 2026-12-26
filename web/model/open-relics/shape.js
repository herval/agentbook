// A 3D model's sizes, recipes and mesh files, for scripts/model-build.mjs and for the viewer a package carries.
// No code from a package runs here: a formula is read by the parser below, never by eval.

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const FNS = {
  min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  sin: (d) => Math.sin((d * Math.PI) / 180), cos: (d) => Math.cos((d * Math.PI) / 180), tan: (d) => Math.tan((d * Math.PI) / 180),
};

/** A number, or a formula over the params: "width / 2 - 10". Angles are degrees. */
export function num(v, values = {}) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string" || v.length > 500) throw new Error(`${JSON.stringify(v)} is neither a number nor a formula`);
  const tokens = v.match(/\s*(\d+\.?\d*|\.\d+|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),])/g) || [];
  if (tokens.join("").replace(/\s/g, "") !== v.replace(/\s/g, "") || !tokens.length) throw new Error(`"${v}" has a character a formula can't use`);
  const t = tokens.map((x) => x.trim());
  let i = 0, depth = 0;
  const need = (x) => { if (t[i++] !== x) throw new Error(`"${v}" lacks ${x}`); };
  const atom = () => {
    if (++depth > 100) throw new Error(`"${v}" is nested too deep`);
    const x = t[i++];
    let n;
    if (x === "(") { n = sum(); need(")"); }
    else if (x === "-") n = -atom();
    else if (x === "+") n = atom();
    else if (/^[\d.]/.test(x || "")) n = Number(x);
    else if (Object.hasOwn(FNS, x) && t[i] === "(") {
      i++;
      const args = [sum()];
      while (t[i] === ",") { i++; args.push(sum()); }
      need(")");
      n = FNS[x](...args);
    } else if (x && Object.hasOwn(values, x)) n = values[x];
    else throw new Error(x ? `"${v}" uses ${x}, which is no param` : `"${v}" ends too soon`);
    depth--;
    return n;
  };
  const product = () => { let n = atom(); while (t[i] === "*" || t[i] === "/") n = t[i++] === "*" ? n * atom() : n / atom(); return n; };
  const sum = () => { let n = product(); while (t[i] === "+" || t[i] === "-") n = t[i++] === "+" ? n + product() : n - product(); return n; };
  const n = sum();
  if (i < t.length) throw new Error(`"${v}" has ${t[i]} where a sign should be`);
  if (!Number.isFinite(n)) throw new Error(`"${v}" comes to no number`);
  return n;
}
export const vec = (v, values, size = 3) => {
  if (v == null) return Array(size).fill(0);
  if (!Array.isArray(v) || v.length !== size) throw new Error(`${JSON.stringify(v)} isn't ${size} numbers`);
  return v.map((x) => num(x, values));
};
export const valuesOf = (model) => Object.fromEntries((model.params || []).map((p) => [p.id, p.value]));

/* ---------- a recipe, step by step ---------- */
const PLANES = { xy: null, xz: [90, 0, 0], yz: [90, 0, 90] };
const segments = (r) => Math.min(128, Math.max(24, 4 * Math.ceil((2 * Math.PI * r) / 0.8 / 4)));

/** A part's recipe as a mesh, by the Manifold kernel: { positions, triangles }. */
export function buildPart(part, values, { Manifold, CrossSection }) {
  const made = [];
  const keep = (x) => (made.push(x), x);
  const flat = (f) => {
    if (Array.isArray(f)) return f.map(flat).reduce((a, b) => keep(a.add(b)));
    if (!isObj(f)) throw new Error("flat is a shape, or a list of them");
    let s;
    if (f.rect) { const [w, h] = vec(f.rect, values, 2); s = keep(CrossSection.square([w, h], true)); }
    else if (f.circle != null) { const r = num(f.circle, values) / 2; s = keep(CrossSection.circle(r, segments(r))); }
    else if (f.slot) {
      const r = num(f.wide, values) / 2, ends = f.slot.map((p) => vec(p, values, 2));
      s = keep(CrossSection.hull(ends.map((p) => keep(keep(CrossSection.circle(r, segments(r))).translate(p)))));
    } else if (f.poly) {
      const pts = f.poly.map((p) => vec(p, values, 2));
      const area = pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
      s = keep(new CrossSection([area < 0 ? pts.reverse() : pts]));
    } else throw new Error("a flat shape is a rect, a circle, a slot or a poly");
    if (f.round) { const r = num(f.round, values); if (r > 0) s = keep(keep(s.offset(-r, "Miter", 4)).offset(r, "Round", 2, segments(r))); }
    if (f.spin) s = keep(s.rotate(num(f.spin, values)));
    if (f.at) s = keep(s.translate(vec(f.at, values, 2)));
    if (f.minus) s = keep(s.subtract(flat(f.minus)));
    return s;
  };
  const solid = (step) => {
    let s;
    if (step.ball != null) { const r = num(step.ball, values) / 2; s = keep(Manifold.sphere(r, segments(r))); }
    else {
      const f = flat(step.flat);
      if (step.turn != null) s = keep(keep(Manifold.revolve(f, 96, num(step.turn, values))).rotate([-90, 0, 0]));
      else {
        const tall = num(step.tall, values);
        if (!(tall > 0)) throw new Error(`${step.name || "a step"} is ${tall} mm tall`);
        s = keep(Manifold.extrude(f, tall, 0, 0, step.top == null ? 1 : num(step.top, values), !!step.center));
      }
      const on = step.on || "xy";
      if (!Object.hasOwn(PLANES, on)) throw new Error(`"${on}" is no plane: xy, xz or yz`);
      if (PLANES[on]) s = keep(s.rotate(PLANES[on]));
    }
    if (step.tilt) s = keep(s.rotate(vec(step.tilt, values)));
    if (step.at) s = keep(s.translate(vec(step.at, values)));
    if (step.repeat) {
      const n = Math.round(num(step.repeat.count, values)), all = [s];
      if (n > 500) throw new Error(`${n} copies: 500 at most`);
      const by = step.repeat.by && vec(step.repeat.by, values);
      const axis = ["x", "y", "z"].indexOf(step.repeat.about);
      if (!by && axis < 0) throw new Error("repeat goes by [x, y, z], or about x, y or z");
      for (let k = 1; k < n; k++) all.push(keep(by ? s.translate(by.map((x) => x * k)) : s.rotate([0, 1, 2].map((a) => (a === axis ? (360 * k) / n : 0)))));
      s = keep(Manifold.union(all));
    }
    for (const a of step.mirror || "") s = keep(s.add(keep(s.mirror(["x", "y", "z"].map((x) => (x === a ? 1 : 0))))));
    return s;
  };
  try {
    let body = null;
    for (const step of part.recipe) {
      if (step.if != null && !(num(step.if, values) > 0)) continue;
      const does = step.do ?? "add";
      if (!["add", "cut", "keep"].includes(does)) throw new Error(`"${does}" is no step: add, cut or keep`);
      const s = solid(step);
      if (does === "add") body = body ? keep(body.add(s)) : s;
      else if (!body) throw new Error("a recipe starts by adding something");
      else if (does === "cut") body = keep(body.subtract(s));
      else body = keep(body.intersect(s));
    }
    if (!body || body.isEmpty()) throw new Error("nothing is left of the part");
    const m = body.getMesh(), P = m.numProp, positions = new Float32Array((m.vertProperties.length / P) * 3);
    for (let v = 0; v < positions.length / 3; v++) for (let k = 0; k < 3; k++) positions[v * 3 + k] = m.vertProperties[v * P + k];
    return { positions, triangles: new Uint32Array(m.triVerts) };
  } catch (e) {
    throw new Error(part.name || part.id ? `${part.name || part.id}: ${e.message || e}` : e.message || String(e));
  } finally {
    for (const x of made) x.delete();
  }
}

/** A kernel that makes nothing: buildPart with this one says whether a recipe's steps and formulas hold up. */
export function dryKernel() {
  const mesh = { numProp: 3, vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) };
  const any = new Proxy(function () {}, { get: (_, k) => (k === "isEmpty" ? () => false : k === "getMesh" ? () => mesh : any), apply: () => any, construct: () => any });
  return { Manifold: any, CrossSection: any };
}

/* ---------- meshes ---------- */
export function measure({ positions: p, triangles: t }) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], c = [0, 0, 0];
  for (let i = 0; i < p.length; i++) { min[i % 3] = Math.min(min[i % 3], p[i]); max[i % 3] = Math.max(max[i % 3], p[i]); }
  let six = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, d] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    const v = p[a] * (p[b + 1] * p[d + 2] - p[b + 2] * p[d + 1]) - p[a + 1] * (p[b] * p[d + 2] - p[b + 2] * p[d]) + p[a + 2] * (p[b] * p[d + 1] - p[b + 1] * p[d]);
    six += v;
    for (let k = 0; k < 3; k++) c[k] += v * (p[a + k] + p[b + k] + p[d + k]);
  }
  return { min, max, size: max.map((x, k) => x - min[k]), volume: six / 6, center: c.map((x) => (six ? x / (4 * six) : 0)) };
}

/** An STL file, binary or text, with the corners that meet joined into one. */
export function readStl(buffer) {
  const view = new DataView(buffer), count = buffer.byteLength >= 84 ? view.getUint32(80, true) : -1;
  let raw;
  if (count >= 0 && 84 + count * 50 === buffer.byteLength) {
    raw = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) raw[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
  } else {
    const text = new TextDecoder().decode(buffer);
    raw = Float32Array.from([...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [+m[1], +m[2], +m[3]]));
    if (!raw.length || raw.length % 9 || raw.some((x) => !Number.isFinite(x))) throw new Error("not an STL file");
  }
  const seen = new Map(), positions = [], triangles = new Uint32Array(raw.length / 3);
  for (let v = 0; v < triangles.length; v++) {
    const [x, y, z] = [raw[v * 3], raw[v * 3 + 1], raw[v * 3 + 2]], key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let at = seen.get(key);
    if (at === undefined) { seen.set(key, (at = positions.length / 3)); positions.push(x, y, z); }
    triangles[v] = at;
  }
  return { positions: Float32Array.from(positions), triangles };
}

export function writeStl({ positions: p, triangles: t }) {
  const out = new ArrayBuffer(84 + (t.length / 3) * 50), v = new DataView(out);
  v.setUint32(80, t.length / 3, true);
  for (let i = 0, at = 84; i < t.length; i += 3, at += 50) {
    const c = [0, 1, 2].map((k) => [0, 1, 2].map((a) => p[t[i + k] * 3 + a]));
    const u = c[1].map((x, a) => x - c[0][a]), w = c[2].map((x, a) => x - c[0][a]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    n.forEach((x, a) => v.setFloat32(at + a * 4, x / l, true));
    c.flat().forEach((x, a) => v.setFloat32(at + 12 + a * 4, x, true));
  }
  return out;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function zip(files) {
  const enc = new TextEncoder(), parts = [], list = [];
  let at = 0;
  const put = (b) => { parts.push(b); at += b.length; };
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), start = at;
    let crc = -1;
    for (const b of d) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8);
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [12, 0x21, 2], [14, ~crc >>> 0, 4], [18, d.length, 4], [22, d.length, 4], [26, n.length, 2]].forEach(([o, x, s]) => (s === 4 ? h.setUint32(o, x, true) : h.setUint16(o, x, true)));
    put(new Uint8Array(h.buffer)); put(n); put(d);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [14, 0x21, 2], [16, ~crc >>> 0, 4], [20, d.length, 4], [24, d.length, 4], [28, n.length, 2], [42, start, 4]].forEach(([o, x, s]) => (s === 4 ? c.setUint32(o, x, true) : c.setUint16(o, x, true)));
    list.push(new Uint8Array(c.buffer), n);
  }
  const start = at;
  list.forEach(put);
  const e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, at - start, 4], [16, start, 4]].forEach(([o, x, s]) => (s === 4 ? e.setUint32(o, x, true) : e.setUint16(o, x, true)));
  put(new Uint8Array(e.buffer));
  const out = new Uint8Array(at);
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

/** A 3MF file, for a slicer: each item { name, color, mesh, count } laid flat in a row, 5 mm apart. */
export function write3mf(title, items) {
  const x = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), n = (v) => +v.toFixed(4);
  let at = 0;
  const objects = [], build = [];
  items.forEach(({ name, color, mesh: { positions: p, triangles: t }, count = 1 }, k) => {
    const v = [], f = [], box = measure({ positions: p, triangles: t });
    for (let i = 0; i < p.length; i += 3) v.push(`<vertex x="${n(p[i])}" y="${n(p[i + 1])}" z="${n(p[i + 2])}"/>`);
    for (let i = 0; i < t.length; i += 3) f.push(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
    objects.push(`<object id="${k + 2}" type="model" name="${x(name)}" pid="1" pindex="${k}"><mesh><vertices>${v.join("")}</vertices><triangles>${f.join("")}</triangles></mesh></object>`);
    for (let c = 0; c < count; c++) { build.push(`<item objectid="${k + 2}" transform="1 0 0 0 1 0 0 0 1 ${n(at - box.min[0])} ${n(-box.min[1])} ${n(-box.min[2])}"/>`); at += box.size[0] + 5; }
  });
  const colors = items.map((i) => `<base name="${x(i.name)}" displaycolor="${/^#[0-9a-f]{6}$/i.test(i.color) ? i.color.toUpperCase() : "#888888"}FF"/>`).join("");
  return zip([
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ["3D/3dmodel.model", `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${x(title)}</metadata><resources><basematerials id="1">${colors}</basematerials>${objects.join("")}</resources><build>${build.join("")}</build></model>`],
  ]);
}
