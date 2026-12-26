// Draws a 3D model package: model.json, with one STL a part, and its scene if it has one. The parts are drawn here with
// WebGL 2 and no library. scene.js draws the scene, with three.js, and is loaded once somebody opens it.
//   mountModel(element, { model, read, kernel, frame, scene, look }): read(path) gives a file's bytes. kernel(), if there
//   is one, gives the Manifold module, which makes a part again when a size changes; without it those sizes are locked.
//   frame(file) gives the address of a tab's page. scene() gives scene.js. look is the camera of an earlier one, to see
//   this one from there. Gives { open, camera, values, set, destroy }; without parts, what mountScene in scene.js gives.
import { buildPart, measure, num, readStl, valuesOf, vec, write3mf, writeStl } from "./shape.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rgb = (c, or = "#9aa3ad") => { const h = /^#[0-9a-f]{6}$/i.test(c) ? c : or; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const add = (a, b, k = 1) => a.map((x, i) => x + b[i] * k);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };

/* 4 × 4 matrices, by column. */
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a, b) => { const o = Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const move = (v) => { const m = ident(); m[12] = v[0]; m[13] = v[1]; m[14] = v[2]; return m; };
const spin = (axis, deg) => {
  const [x, y, z] = unit(axis), a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0, t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0, t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
};
const at = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
// The inverse of one that only turns and moves.
const back = (m, p, w = 1) => { const d = [p[0] - m[12] * w, p[1] - m[13] * w, p[2] - m[14] * w]; return [0, 1, 2].map((c) => m[c * 4] * d[0] + m[c * 4 + 1] * d[1] + m[c * 4 + 2] * d[2]); };

/** Where each place is, by the joints as they're set: { id: matrix }. */
export function poses(model, values = valuesOf(model), set = {}) {
  const out = {};
  for (const p of model.places) {
    const t = vec(p.turn, values);
    out[p.id] = mul(move(vec(p.at, values)), mul(spin([0, 0, 1], t[2]), mul(spin([0, 1, 0], t[1]), spin([1, 0, 0], t[0]))));
  }
  for (const j of model.joints || []) {
    const v = clamp(set[j.id] ?? j.value ?? 0, j.min, j.max), o = vec(j.at, values);
    const m = j.kind === "slide" ? move(unit(j.axis).map((x) => x * v)) : mul(move(o), mul(spin(j.axis, v), move(o.map((x) => -x))));
    for (const id of j.moves) if (out[id]) out[id] = mul(m, out[id]);
  }
  return out;
}

/** Whether a test's figures are all within what's asked. */
export const passes = (test) => test.figures.every((f) => (f.atLeast == null || f.value >= f.atLeast) && (f.atMost == null || f.value <= f.atMost));

/* ---------- drawing ---------- */
const VS = `#version 300 es
in vec3 p; in vec3 n; in vec3 c; uniform mat4 vp, m; out vec3 w, nn, cc; out float z;
void main(){ vec4 q = m * vec4(p, 1.); w = q.xyz; nn = mat3(m) * n; cc = c; gl_Position = vp * q; z = gl_Position.w; }`;
const FS = `#version 300 es
precision highp float; in vec3 w, nn, cc; uniform vec3 eye, color, light, paper; uniform vec4 cut; uniform float alpha, glow; uniform int mode; out vec4 o;
void main(){
  if (dot(w, cut.xyz) > cut.w) discard;
  if (mode == 1) { o = vec4(color, alpha); return; }
  vec3 base = mode == 2 ? cc : color;
  if (!gl_FrontFacing) { float h = step(.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 11.)); o = vec4(mix(base * .62, base * .8 + .08, h), alpha); return; }
  vec3 n = normalize(nn), v = normalize(eye - w), h = normalize(light + v);
  float d = max(dot(n, light), 0.), sky = .5 + .5 * n.z, rim = pow(1. - max(dot(n, v), 0.), 3.);
  vec3 q = base * (.47 + .2 * sky + .42 * d) + vec3(.16) * pow(max(dot(n, h), 0.), 28.) + paper * rim * .1;
  o = vec4(mix(q, vec3(.16, .5, 1.), glow), alpha);
}`;
const GVS = `#version 300 es
in vec2 q; uniform mat4 vp; uniform vec4 box; uniform float floorZ; out vec2 w, uv;
void main(){ uv = q * .5 + .5; w = box.xy + q * box.zw; gl_Position = vp * vec4(w, floorZ, 1.); }`;
const GFS = `#version 300 es
precision highp float; in vec2 w, uv; uniform sampler2D shade; uniform vec3 ink; uniform float reach, grid, dark, gap; uniform vec2 mid; out vec4 o;
float line(float s){ vec2 g = abs(fract(w / s - .5) - .5) / fwidth(w / s); return 1. - min(min(g.x, g.y), 1.); }
void main(){
  float s = 0., t = 0.; for (int i = -4; i <= 4; i++) for (int j = -4; j <= 4; j++) { float k = exp(-float(i * i + j * j) / 9.); s += k * texture(shade, uv + vec2(i, j) * .0055).r; t += k; }
  float far = 1. - smoothstep(.35, 1., length(w - mid) / reach);
  float lines = max(line(gap) * .07, line(gap * 5.) * .16) * grid * far, dim = s / t * dark * far;
  float a = dim + lines * (1. - dim); o = vec4(ink * lines * (1. - dim) / max(a, .001), a);
}`;
const SVS = `#version 300 es
in vec3 p; uniform mat4 m; uniform vec4 box, cut; uniform vec2 h; out float k, off;
void main(){ vec3 q = (m * vec4(p, 1.)).xyz; off = dot(q, cut.xyz) - cut.w; k = 1. - .75 * clamp((q.z - h.x) / h.y, 0., 1.); gl_Position = vec4((q.xy - box.xy) / box.zw, 0., 1.); }`;
const SFS = `#version 300 es
precision highp float; in float k, off; out vec4 o; void main(){ if (off > 0.) discard; o = vec4(k, 0., 0., 1.); }`;

// Corners shared by faces that nearly line up are smooth; the rest are sharp, and drawn as edges.
function forDrawing({ positions: p, triangles: t }, heat) {
  const faces = t.length / 3, normal = [], area = [], around = Array.from({ length: p.length / 3 }, () => []);
  for (let f = 0; f < faces; f++) {
    const [a, b, c] = [0, 1, 2].map((k) => [0, 1, 2].map((x) => p[t[f * 3 + k] * 3 + x])), n = cross(sub(b, a), sub(c, a));
    area.push(Math.hypot(...n)); normal.push(unit(n));
    for (let k = 0; k < 3; k++) around[t[f * 3 + k]].push(f);
  }
  const P = new Float32Array(faces * 9), N = new Float32Array(faces * 9), C = heat && new Float32Array(faces * 9), sides = new Map();
  const warm = heat && around.map((fs) => fs.reduce((s, f) => s + heat.values[f] * area[f], 0) / (fs.reduce((s, f) => s + area[f], 0) || 1));
  for (let f = 0; f < faces; f++) for (let k = 0; k < 3; k++) {
    const v = t[f * 3 + k], to = f * 9 + k * 3;
    let n = [0, 0, 0];
    for (const g of around[v]) if (dot(normal[g], normal[f]) > 0.82) n = add(n, normal[g], area[g]);
    n = unit(n);
    for (let x = 0; x < 3; x++) { P[to + x] = p[v * 3 + x]; N[to + x] = n[x]; }
    if (heat) heatColor(warm[v] / heat.max).forEach((x, i) => (C[to + i] = x));
    const u = t[f * 3 + ((k + 1) % 3)], key = v < u ? v * 1e7 + u : u * 1e7 + v;
    (sides.get(key) || sides.set(key, [v, u]).get(key)).push(f);
  }
  const edges = [];
  if (!heat) for (const [v, u, f, g] of sides.values()) if (g === undefined || dot(normal[f], normal[g]) < 0.82) for (const x of [v, u]) edges.push(p[x * 3], p[x * 3 + 1], p[x * 3 + 2]);
  return { P, N, C, edges: Float32Array.from(edges) };
}
const HEAT = ["#1f3f8f", "#2489c5", "#39b98a", "#c6d442", "#f7a531", "#d4301f"].map((c) => rgb(c));
const heatColor = (v) => { const x = clamp(v, 0, 1) * (HEAT.length - 1), i = Math.min(HEAT.length - 2, Math.floor(x)); return HEAT[i].map((a, k) => a + (HEAT[i + 1][k] - a) * (x - i)); };

class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false }));
    if (!gl) throw new Error("No WebGL 2 in this browser.");
    const program = (vs, fs) => {
      const g = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(g, s); }
      ["p", "n", "c"].forEach((a, i) => gl.bindAttribLocation(g, i, a)); gl.bindAttribLocation(g, 0, "q");
      gl.linkProgram(g);
      if (!gl.getProgramParameter(g, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(g) || "The shaders didn't link.");
      const at = {}, n = gl.getProgramParameter(g, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(g, i); at[u.name] = gl.getUniformLocation(g, u.name); }
      return { g, at };
    };
    this.solid = program(VS, FS); this.ground = program(GVS, GFS); this.shade = program(SVS, SFS);
    this.quad = this.buffers({ P: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]) }, 2);
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  buffers(data, size = 3) {
    const gl = this.gl, vao = gl.createVertexArray(), made = [];
    gl.bindVertexArray(vao);
    [data.P, data.N, data.C].forEach((a, i) => { if (!a) return; const b = gl.createBuffer(); made.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, a, gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0); });
    gl.bindVertexArray(null);
    return { vao, n: data.P.length / size, free: () => { made.forEach((b) => gl.deleteBuffer(b)); gl.deleteVertexArray(vao); } };
  }
  mesh(mesh, heat) { const d = forDrawing(mesh, heat), faces = this.buffers(d), edges = this.buffers({ P: d.edges }); return { faces, edges, free: () => { faces.free(); edges.free(); } }; }

  // items: { mesh, m, color, alpha, glow, heat }
  draw({ items, camera, cut, floor, box, theme, grid }) {
    const gl = this.gl, c = this.canvas, dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (!W || !H) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const { vp, eye, light } = camera(W / H);
    const u = (p, name, v) => { const l = p.at[name]; if (l == null) return; if (Array.isArray(v)) (v.length === 16 ? gl.uniformMatrix4fv(l, false, v) : gl[`uniform${v.length}fv`](l, v)); else gl.uniform1f(l, v); };

    const reach = Math.max(...box.half) * 1.5 + 60, sq = [box.mid[0], box.mid[1], reach, reach];
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, 256, 256); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.shade.g); u(this.shade, "box", sq); u(this.shade, "cut", cut || [0, 0, 0, 1]); u(this.shade, "h", [floor, Math.max(40, box.half[2] * 2)]);
    for (const it of items) if (it.alpha > 0.5) { u(this.shade, "m", it.m); gl.bindVertexArray(it.mesh.faces.vao); gl.drawArrays(gl.TRIANGLES, 0, it.mesh.faces.n); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.blendEquation(gl.FUNC_ADD); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.viewport(0, 0, W, H); gl.clearColor(...theme.paper, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.useProgram(this.ground.g); u(this.ground, "vp", vp); u(this.ground, "box", sq); u(this.ground, "floorZ", floor - 0.05); u(this.ground, "ink", theme.ink); u(this.ground, "dark", theme.ink[0] > 0.5 ? 0.62 : 0.42); u(this.ground, "reach", reach); u(this.ground, "grid", grid ? 1 : 0); u(this.ground, "gap", reach > 450 ? 100 : 10); // mm between lines
    u(this.ground, "mid", [sq[0], sq[1]]);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(this.ground.at.shade, 0);
    gl.depthMask(false); gl.bindVertexArray(this.quad.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.depthMask(true);

    const s = this.solid; gl.useProgram(s.g); u(s, "vp", vp); u(s, "eye", eye); u(s, "light", light); u(s, "paper", theme.paper);
    const mode = (n) => gl.uniform1i(s.at.mode, n);
    gl.cullFace(gl.BACK);
    for (const it of [...items].sort((a, b) => b.alpha - a.alpha)) {
      const plane = it.whole || !cut ? [0, 0, 0, 1] : cut, clear = it.alpha < 0.99;
      if (it.alpha < 0.01) continue;
      cut && !it.whole ? gl.disable(gl.CULL_FACE) : gl.enable(gl.CULL_FACE);
      u(s, "m", it.m); u(s, "cut", plane); u(s, "color", it.color); u(s, "alpha", it.alpha); u(s, "glow", it.glow || 0); mode(it.heat ? 2 : 0);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); gl.depthMask(!clear);
      gl.bindVertexArray(it.mesh.faces.vao); gl.drawArrays(gl.TRIANGLES, 0, it.mesh.faces.n);
      gl.disable(gl.POLYGON_OFFSET_FILL); mode(1); u(s, "color", clear ? theme.ink : it.color.map((x) => x * 0.42)); u(s, "alpha", clear ? Math.min(0.5, it.alpha * 2) : 0.75);
      if (it.mesh.edges.n) { gl.bindVertexArray(it.mesh.edges.vao); gl.drawArrays(gl.LINES, 0, it.mesh.edges.n); }
      gl.depthMask(true);
    }
    gl.bindVertexArray(null);
    return vp;
  }
}

/* ---------- the page around the drawing ---------- */
const ICON = {
  reset: '<path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/>', apart: '<path d="M12 3 5 6.5 12 10l7-3.5zM5 12l7 3.5L19 12M5 17l7 3.5 7-3.5"/>', cut: '<path d="M4 4v16M8 6h11v12H8M8 10l7 8M8 15l3 3M12 6l7 8"/>',
  clear: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c5 5 5 11 0 16"/>', ruler: '<path d="m3 16 13-13 5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2"/>',
};
const btn = (id, label) => `<button type="button" data-tool="${id}" aria-label="${label}" title="${label}" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg></button>`;
// What the Build tab calls the parts that come another way than out of a printer.
const MAKES = { saw: "Cut list", laser: "Laser cutting", machine: "Machining", bend: "Bending", buy: "Shopping list" };

export async function mountModel(root, { model, read, kernel, frame = (file) => file, scene = () => import("./scene.js"), look: seen }) {
  const mountScene = async (at, more) => (await scene()).mountScene(at, { title: model.title, poster: model.poster, scene: model.scene, read, ...more });
  if (!model.parts) return mountScene(root, { at: seen });
  const values = valuesOf(model), set = Object.fromEntries((model.joints || []).map((j) => [j.id, j.value ?? 0]));
  const parts = Object.fromEntries(model.parts.map((p) => [p.id, { ...p }])), count = {};
  for (const p of model.places) count[p.part] = (count[p.part] || 0) + 1;
  const tests = model.tests || [], steps = model.build?.steps || [], tabs = model.tabs || [];
  const unitOf = model.units || "mm", U = { mm: 1, cm: 10, in: 25.4 }[unitOf] || 1, long = (mm) => `${+(mm / U).toFixed(U > 1 ? 2 : 1)}`;
  const st = { tab: "model", apart: 0, apartTo: 0, cut: null, clear: false, ruler: null, pick: null, step: 0, stepAt: 0, test: 0, wide: 1 };

  root.classList.add("mv");
  root.innerHTML = `<canvas tabindex="0" role="img" aria-label="${esc(model.title)}, a 3D model. Arrow keys turn the view."></canvas><svg class="mv-over" aria-hidden="true"></svg><div class="mv-tags"></div>
  <header><h1>${esc(model.title)}</h1><nav role="tablist">${[["model", "Model"], ...(model.scene ? [["scene", "Scene"]] : []), ...tabs.map((t) => [`tab:${t.id}`, t.title]), ...(tests.length ? [["tests", "Tests"]] : []), ...(steps.length ? [["build", "Build"]] : [])].map(([id, t]) => `<button type="button" role="tab" data-tab="${esc(id)}" aria-selected="false">${esc(t)}</button>`).join("")}</nav></header>
  <div class="mv-tools" role="toolbar" aria-label="View">${btn("reset", "Reset view")}${btn("apart", "Pull apart")}${btn("cut", "Cut through")}${btn("clear", "See through")}${btn("ruler", "Measure")}</div>
  <div class="mv-cut" hidden></div><aside class="mv-side" aria-live="polite"></aside><div class="mv-page" hidden></div><div class="mv-page mv-scene" hidden></div>`;
  const $ = (q, el = root) => el.querySelector(q), $$ = (q, el = root) => [...el.querySelectorAll(q)];
  const canvas = $("canvas"), side = $(".mv-side"), tags = $(".mv-tags"), over = $(".mv-over"), stage = new Stage(canvas);

  const load = async (p) => { p.shape = readStl(await read(p.mesh)); p.box = measure(p.shape); p.draw?.free(); p.draw = stage.mesh(p.shape); };
  await Promise.all(Object.values(parts).map(load));
  const grams = (p) => ((model.materials?.[p.material]?.density || 0) * p.box.volume) / 1000;

  /* How far a place goes when the model is pulled apart: as it says, or if none does, away from the middle. */
  const told = model.places.some((p) => p.apart);
  const away = (p) => { if (told) return vec(p.apart, values); const b = parts[p.part].box, c = at(pose[p.id], b.min.map((x, k) => (x + b.max[k]) / 2)); return c.map((x, k) => x - box.mid[k]); };
  /* The box around everything as put together, which the camera fits. */
  const around = (pose, apart = 0) => {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const p of model.places) { const b = parts[p.part].box, m = mul(move(apart ? away(p).map((x) => x * apart) : [0, 0, 0]), pose[p.id]); for (let i = 0; i < 8; i++) at(m, [0, 1, 2].map((k) => (i >> k) & 1 ? b.max[k] : b.min[k])).forEach((x, k) => { lo[k] = Math.min(lo[k], x); hi[k] = Math.max(hi[k], x); }); }
    return { lo, hi, mid: lo.map((x, k) => (x + hi[k]) / 2), half: lo.map((x, k) => (hi[k] - x) / 2) };
  };
  let pose = poses(model, values, set), box = around(pose);
  const START = { yaw: -52, pitch: 24 }, cam = { ...START, dist: 0, mid: [...box.mid] }, FOV = 26;
  // What the title, the tools and the panel leave free, in pixels: the model is fitted to that, and sits in its middle.
  const free = () => { const W = canvas.clientWidth, H = Math.max(1, canvas.clientHeight), wide = W > 760; return wide ? { x: (W - 340) / 2, y: 60 + (H - 70) / 2, w: W - 340, h: H - 70, H, W } : { x: (W - 56) / 2, y: 96 + (H * 0.58 - 96) / 2, w: W - 56, h: H * 0.58 - 96, H, W }; };
  // Far enough to see all of a box, whichever way the view then goes around.
  const fit = (b = box) => { const f = free(), t = Math.tan((FOV * Math.PI) / 360) / f.H, p = (cam.pitch * Math.PI) / 180, r = Math.hypot(b.half[0], b.half[1]), up = r * Math.abs(Math.sin(p)) + b.half[2] * Math.cos(p); return Math.max(r / (t * Math.max(80, f.w)), up / (t * Math.max(80, f.h))) * 1.04 + r * 0.6; };
  cam.dist = fit();
  const basis = () => { const y = (cam.yaw * Math.PI) / 180, p = (cam.pitch * Math.PI) / 180, f = [-Math.cos(p) * Math.cos(y), -Math.cos(p) * Math.sin(y), -Math.sin(p)], r = [-Math.sin(y), Math.cos(y), 0]; return { f, r, u: cross(r, f) }; };
  let shot = null; // what the last drawing was seen from, for picking and labels
  const camera = (a) => {
    const { f, r, u } = basis(), room = free(), px = (2 * Math.tan((FOV * Math.PI) / 360) * cam.dist) / room.H;
    const mid = add(add(cam.mid, r, (room.W / 2 - room.x) * px), u, (room.y - room.H / 2) * px), eye = add(mid, f, -cam.dist), near = Math.max(1, cam.dist - Math.max(900, cam.dist * 0.6)), far = cam.dist + Math.max(1600, cam.dist), t = 1 / Math.tan((FOV * Math.PI) / 360);
    const view = [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1];
    const vp = mul([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0], view);
    shot = { vp, eye, f, r, u, t, a };
    return { vp, eye, light: unit(add(add(f.map((x) => -x), u, 0.9), r, -0.55)) };
  };
  const screen = (p) => { const m = shot.vp, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15], x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w; return [((x + 1) / 2) * canvas.clientWidth, ((1 - y) / 2) * canvas.clientHeight]; };

  const dark = () => { const t = document.documentElement.dataset.theme; return t ? t === "dark" : matchMedia("(prefers-color-scheme:dark)").matches; };
  const theme = () => { const css = getComputedStyle(root), c = (n) => rgb(css.getPropertyValue(n).trim()); return { paper: c("--mv-ground"), ink: c("--mv-ink") }; };
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  let due = 0, look = theme();
  const paint = () => { if (!due) due = requestAnimationFrame(frameNow); };

  /* Parts made in a step, all of each, side by side in rows on the floor. */
  const laidOut = (step) => !!step?.parts && !step.places;
  function laid(step) {
    const all = step.parts.flatMap((id) => Array(Math.min(count[id] || 1, 20)).fill(id)).sort((a, b) => parts[b].box.size[1] - parts[a].box.size[1]), size = (id) => parts[id].box.size;
    const gap = Math.max(16, Math.max(...all.map((id) => size(id)[0])) * 0.06), wide = Math.max(...all.map((id) => size(id)[0]), Math.sqrt(all.reduce((s, id) => s + (size(id)[0] + gap) * (size(id)[1] + gap), 0) * 1.7));
    const spots = [];
    let x = 0, y = 0, deep = 0, right = 0, tall = 0;
    for (const id of all) {
      const [w, d, h] = size(id);
      if (x && x + w > wide) { x = 0; y -= deep + gap; deep = 0; }
      spots.push([id, x, y - d]); right = Math.max(right, x + w); x += w + gap; deep = Math.max(deep, d); tall = Math.max(tall, h);
    }
    const half = [right / 2, (deep - y) / 2, tall / 2], mid = [box.mid[0], box.mid[1], box.lo[2] + half[2]];
    const list = spots.map(([id, a, b]) => { const p = parts[id], at0 = p.box.min; return { id, part: p, mesh: p.draw, color: rgb(p.color), alpha: 1, m: move([mid[0] - half[0] + a - at0[0], mid[1] + half[1] + b - at0[1], box.lo[2] - at0[2]]) }; });
    return { list, box: { mid, half, lo: mid.map((v, k) => v - half[k]), hi: mid.map((v, k) => v + half[k]) } };
  }
  /* Looks at a step whole: what's laid out, or the thing with the step's parts still on their way. */
  const aim = () => { const s = steps[st.step], b = laidOut(s) ? laid(s).box : around(pose, 1); Object.assign(cam, { mid: [...b.mid], dist: fit(b) }); };

  const plane = () => { if (!st.cut) return null; const k = "xyz".indexOf(st.cut.axis), n = [0, 0, 0]; n[k] = st.cut.flip ? -1 : 1; return [...n, n[k] * st.cut.at]; };
  function items() {
    const list = [], apart = st.tab === "build" ? 0 : st.apart;
    const test = st.tab === "tests" && tests[st.test], step = st.tab === "build" && steps[st.step];
    if (laidOut(step)) return laid(step).list;
    const seen = step ? new Set(steps.slice(0, st.step + 1).flatMap((s) => s.places || [])) : null, now = step ? new Set(step.places || []) : null;
    for (const p of model.places) {
      const part = parts[p.part];
      if (seen && !seen.has(p.id)) continue;
      const k = now ? (now.has(p.id) ? 1 - st.stepAt : 0) : apart, m = mul(move(away(p).map((x) => x * k)), pose[p.id]);
      const tested = test?.field && test.part === p.part && !list.some((x) => x.heat);
      list.push({ id: p.id, part, m, mesh: tested && test.draw ? test.draw : part.draw, heat: !!(tested && test.draw), color: rgb(part.color), alpha: test?.field ? (tested ? 1 : 0.1) : st.clear ? 0.26 : now?.has(p.id) ? 0.25 + 0.75 * Math.min(1, st.stepAt * 2) : 1, glow: st.pick === p.part && st.tab === "model" ? 0.28 : 0 });
    }
    return list;
  }
  let shown = [], last = 0;
  function frameNow(t) {
    due = 0;
    if (!root.isConnected) return;
    const dt = last ? Math.min(50, t - last) : 16; last = t;
    let more = false;
    const go = (from, to, ms) => { const d = to - from, s = still.matches ? 1 : dt / ms; if (Math.abs(d) <= s) return to; more = true; return from + Math.sign(d) * s; };
    st.apart = go(st.apart, st.apartTo, 450); if (st.tab === "build") st.stepAt = go(st.stepAt, 1, 900);
    shown = items();
    if (st.tab !== "scene" && st.tab.slice(0, 4) !== "tab:") stage.draw({ items: shown, camera, cut: st.tab === "model" ? plane() : null, floor: box.lo[2] - (st.tab === "build" ? 0 : st.apart * lowest()), box: st.tab === "build" && laidOut(steps[st.step]) ? laid(steps[st.step]).box : box, theme: look, grid: true });
    if (shot) marks();
    if (more) paint(); else last = 0;
  }
  const lowest = () => { if (!st.apart) return 0; return Math.max(0, ...model.places.map((p) => { const b = parts[p.part].box, m = pose[p.id], z = Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => at(m, [0, 1, 2].map((k) => ((i >> k) & 1 ? b.max[k] : b.min[k])))[2])); return box.lo[2] - z - away(p)[2]; })); };

  /* ---------- words and lines over the picture ---------- */
  const arrow = (a, b, cls = "") => { const [x, y] = a, [X, Y] = b, l = Math.hypot(X - x, Y - y) || 1, i = (X - x) / l, j = (Y - y) / l; return `<path class="${cls}" d="M${x} ${y}L${X - i * 9} ${Y - j * 9}"/><path class="${cls} tip" d="M${X} ${Y}l${-i * 13 - j * 6} ${-j * 13 + i * 6}l${j * 12} ${-i * 12}z"/>`; };
  function marks() {
    let s = "", h = "";
    const tag = (p, t, cls = "") => (h += `<span class="${cls}" style="left:${p[0].toFixed(1)}px;top:${p[1].toFixed(1)}px">${esc(t)}</span>`);
    if (st.tab === "model" && st.ruler) {
      const p = st.ruler.map(screen);
      for (const q of p) s += `<circle cx="${q[0]}" cy="${q[1]}" r="4.5"/>`;
      if (p.length === 2) { s += `<path d="M${p[0]}L${p[1]}"/>`; tag([(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2], `${long(Math.hypot(...sub(st.ruler[0], st.ruler[1])))} ${unitOf}`); }
    }
    const test = st.tab === "tests" && tests[st.test], place = test && model.places.find((p) => p.part === test.part);
    if (place) {
      const m = pose[place.id], reach = Math.hypot(...box.half) * 0.42;
      for (const f of test.push || []) { const to = at(m, vec(f.at, values)), d = unit(vec(f.force, values)), dir = [0, 1, 2].map((r) => m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2]), q = screen(to), room = free(), top = room.y - room.h / 2 + 18, far = screen(add(to, dir, -reach));
        if (far[1] < top && q[1] > far[1]) { const k = Math.max(0.25, (q[1] - top) / (q[1] - far[1])); far[0] = q[0] + (far[0] - q[0]) * k; far[1] = q[1] + (far[1] - q[1]) * k; } // Its label stays under the tabs.
        s += arrow(far, q, "push"); tag(far, `${f.label || "Push"}, ${+Math.hypot(...vec(f.force, values)).toFixed(1)} N`, "push"); }
      for (const f of test.hold || []) { const q = screen(at(m, vec(f.at, values))); s += `<circle class="hold" cx="${q[0]}" cy="${q[1]}" r="5"/>`; tag([q[0], q[1] + 24], f.label || "Held", "hold"); }
    }
    over.innerHTML = s; tags.innerHTML = h;
  }

  /* ---------- the panel ---------- */
  const range = (k, x, v, off) => { const u = x.unit ?? (x.kind === "turn" ? "deg" : "mm"), show = u === "mm" ? `${long(v)} ${unitOf}` : u === "deg" ? `${+v.toFixed(1)}°` : `${+v.toFixed(2)}`; return `<label class="mv-r"><span>${esc(x.label || x.id)}</span><output>${show}</output><input type="range" data-${k}="${esc(x.id)}" min="${x.min}" max="${x.max}" step="${x.step || "any"}" value="${v}"${off ? " disabled" : ""}></label>`; };
  let maker = null, wrong = "", made = { ...values };
  const canMake = () => !!kernel;
  function panel() {
    if (st.tab === "model") {
      const sizes = (model.params || []).filter((p) => p.min != null), p = st.pick && parts[st.pick];
      side.innerHTML = `${sizes.length || model.joints?.length ? `<section>${(model.joints || []).map((j) => range("joint", j, set[j.id])).join("")}${sizes.map((x) => range("param", x, values[x.id], !canMake())).join("")}${wrong ? `<p class="mv-no" role="alert">${esc(wrong)}</p>` : ""}</section>` : ""}
      <section><h2>Parts</h2><ul class="mv-parts">${model.parts.map((q) => { const b = parts[q.id], on = st.pick === q.id; return `<li${on ? ' class="on"' : ""}><button type="button" data-part="${esc(q.id)}" aria-pressed="${on}"><i style="background:${esc(q.color || "#9aa3ad")}"></i><b>${esc(q.name || q.id)}</b><span>${count[q.id] > 1 ? `× ${count[q.id]}` : ""}</span></button>${on ? `<dl>${q.material ? `<dt>Material</dt><dd>${esc(model.materials?.[q.material]?.name || q.material)}</dd>` : ""}<dt>Size</dt><dd>${b.box.size.map(long).join(" × ")} ${unitOf}</dd>${grams(b) ? `<dt>Weight</dt><dd>${grams(b) < 10 ? grams(b).toFixed(1) : Math.round(grams(b))} g</dd>` : ""}</dl><button type="button" class="mv-b" data-stl="${esc(q.id)}">Download STL</button>` : ""}</li>`; }).join("")}</ul></section>
      ${model.parts.some((q) => q.make === "print") ? '<button type="button" class="mv-b pri" data-3mf>Download 3MF for printing</button>' : ""}`;
    } else if (st.tab === "tests") {
      const t = tests[st.test], ok = passes(t), old = Object.entries(t.with || {}).some(([k, v]) => values[k] !== undefined && Math.abs(values[k] - v) > 1e-9) || Object.entries(t.set || {}).some(([k, v]) => set[k] !== undefined && Math.abs(set[k] - v) > 1e-6);
      side.innerHTML = `${tests.length > 1 ? `<div class="mv-seg" role="group" aria-label="Test">${tests.map((x, i) => `<button type="button" data-test="${i}" aria-pressed="${i === st.test}">${esc(x.title)}</button>`).join("")}</div>` : `<h2>${esc(t.title)}</h2>`}
      <p class="mv-verdict ${old ? "old" : ok ? "ok" : "no"}">${old ? "Tested at another size" : ok ? "Estimated pass" : "Estimated fail"}</p>
      <ul class="mv-figs">${t.figures.map((f) => { const bad = (f.atLeast != null && f.value < f.atLeast) || (f.atMost != null && f.value > f.atMost); return `<li${bad ? ' class="no"' : ""}><b>${esc(f.value)}${f.unit ? ` ${esc(f.unit)}` : ""}</b><span>${esc(f.label)}</span><small>${f.atLeast != null ? `At least ${esc(f.atLeast)}${f.unit ? ` ${esc(f.unit)}` : ""}` : f.atMost != null ? `At most ${esc(f.atMost)}${f.unit ? ` ${esc(f.unit)}` : ""}` : ""}</small></li>`; }).join("")}</ul>
      ${t.field ? `<div class="mv-heat"><i></i><span>0</span><span>${+t.field.max.toFixed(1)} ${esc(t.field.unit || "MPa")}</span></div>` : ""}
      ${t.note ? `<p class="mv-note">${esc(t.note)}</p>` : ""}<p class="mv-by">${esc([t.by, t.on].filter(Boolean).join(", "))}</p>`;
    } else if (st.tab === "build") {
      const ways = [...new Set([...Object.keys(MAKES), ...model.parts.map((p) => p.make || "print")])].filter((w) => w !== "print" && model.parts.some((p) => p.make === w));
      const cut = (p) => `<small>${[...p.box.size].sort((a, b) => b - a).map(long).join(" × ")} ${unitOf}</small>`;
      side.innerHTML = `<section class="mv-step"><p>Step ${st.step + 1} of ${steps.length}</p><h2>${esc(steps[st.step].title)}</h2><p>${esc(steps[st.step].text)}</p><div class="mv-go"><button type="button" class="mv-b" data-go="-1"${st.step ? "" : " disabled"}>Back</button><button type="button" class="mv-b pri" data-go="1"${st.step < steps.length - 1 ? "" : " disabled"}>Next</button></div></section>
      <ol class="mv-steps">${steps.map((s, i) => `<li><button type="button" data-step="${i}" aria-current="${i === st.step ? "step" : "false"}">${esc(s.title)}</button></li>`).join("")}</ol>
      ${ways.map((w) => `<section><h2>${esc(MAKES[w] || w[0].toUpperCase() + w.slice(1))}</h2><ul class="mv-buy">${model.parts.filter((p) => p.make === w).map((p) => `<li><b>${count[p.id] || 1}</b><span>${esc(p.name || p.id)}${w === "buy" ? "" : cut(parts[p.id])}</span></li>`).join("")}</ul></section>`).join("")}${model.build.tools?.length ? `<section><h2>Tools</h2><ul class="mv-buy">${model.build.tools.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}`;
    }
  }
  async function open(tab) {
    const was = st.tab;
    st.tab = tab; st.pick = null;
    $$("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    const page = tabs.find((t) => `tab:${t.id}` === tab), box2 = $(".mv-page");
    const stand = $(".mv-scene"), inScene = tab === "scene";
    root.classList.toggle("paged", !!page || inScene); root.classList.toggle("staged", inScene); box2.hidden = !page; stand.hidden = !inScene; $(".mv-tools").hidden = tab !== "model"; $(".mv-cut").hidden = tab !== "model" || !st.cut;
    if (inScene) { st.scene ||= mountScene(stand, { bare: true }).catch((e) => { st.scene = null; const p = document.createElement("p"); p.className = "mv-no"; p.textContent = e.message; stand.replaceChildren(p); }); return st.scene; }
    if (page) { if (box2.dataset.at !== page.id) { box2.dataset.at = page.id; box2.innerHTML = `<iframe title="${esc(page.title)}" src="${esc(frame(page.file))}#theme=${dark() ? "dark" : "light"}"></iframe>`; } }
    else { side.scrollTop = 0; panel(); }
    if (tab === "tests") for (const t of tests) if (t.field && !t.draw) {
      const [mesh, v] = await Promise.all([read(t.field.mesh), read(t.field.values)]), shape = readStl(mesh), list = new Float32Array(v);
      if (list.length !== shape.triangles.length / 3) { wrong = `${t.title}: ${list.length} values for ${shape.triangles.length / 3} triangles`; continue; }
      t.draw = stage.mesh(shape, { values: list, max: t.field.max }); 
    }
    if (tab === "build") st.stepAt = 0;
    if (tab === "build" && was !== tab) aim();
    if (tab !== "build" && was === "build") { const b = around(pose, st.apartTo); Object.assign(cam, { mid: b.mid, dist: fit(b) }); }
    paint();
  }

  /* A size moved: the parts whose recipes use it are made again. */
  let making = false, again = false, late = false; // late: the panel was written while a part was still being made
  async function remake() {
    if (making) { again = true; return; }
    making = true;
    try {
      try { maker ||= await kernel(); } catch { kernel = null; throw new Error("Sizes are locked: Manifold didn't load."); }
      do {
        again = false; wrong = "";
        for (const p of Object.values(parts)) if (p.recipe && (model.params || []).some((x) => JSON.stringify(p.recipe).includes(x.id))) {
          p.shape = buildPart(p, values, maker); p.box = measure(p.shape); p.draw.free(); p.draw = stage.mesh(p.shape);
        }
        made = { ...values }; pose = poses(model, values, set); box = around(pose); paint();
        await new Promise((r) => setTimeout(r));
      } while (again);
      if (late) { late = false; panel(); }
    } catch (e) {
      // Back to the sizes the parts on screen have, so what's shown, weighed and downloaded is one thing.
      wrong = kernel ? `Couldn't make ${e.message}` : e.message; Object.assign(values, made); again = false; panel();
      if (kernel) for (const p of Object.values(parts)) if (p.recipe) try { p.shape = buildPart(p, values, maker); p.box = measure(p.shape); p.draw.free(); p.draw = stage.mesh(p.shape); } catch {}
      paint();
    } finally { making = false; }
  }
  const save = async (filename, data) => {
    const host = globalThis.relic || globalThis.claude, downloads = await host?.use?.("downloads");
    const blob = new Blob([data], { type: filename.endsWith(".3mf") ? "model/3mf" : "model/stl" });
    if (downloads) return downloads.save({ filename, data: blob });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model";

  root.addEventListener("input", (e) => {
    const d = e.target.dataset, v = Number(e.target.value), out = e.target.closest("label")?.querySelector("output");
    if (d.joint) { set[d.joint] = v; pose = poses(model, values, set); const b = around(pose); box = { ...b, lo: [b.lo[0], b.lo[1], box.lo[2]] }; out.textContent = model.joints.find((j) => j.id === d.joint).kind === "slide" ? `${long(v)} ${unitOf}` : `${+v.toFixed(1)}°`; paint(); }
    if (d.param) { const p = model.params.find((x) => x.id === d.param); values[d.param] = v; out.textContent = (p.unit ?? "mm") === "mm" ? `${long(v)} ${unitOf}` : `${+v.toFixed(2)}${p.unit === "deg" ? "°" : ""}`; remake(); }
    if ("cutAt" in d) { st.cut.at = v; paint(); }
  });
  root.addEventListener("change", (e) => { if (e.target.dataset.param) { late = making; panel(); } });
  const cutBar = () => {
    const el = $(".mv-cut"); el.hidden = !st.cut; if (!st.cut) return;
    const k = "xyz".indexOf(st.cut.axis);
    el.innerHTML = `<div class="mv-seg" role="group" aria-label="Direction">${["x", "y", "z"].map((a) => `<button type="button" data-axis="${a}" aria-pressed="${a === st.cut.axis}">${a.toUpperCase()}</button>`).join("")}</div><input type="range" data-cut-at aria-label="Where" min="${box.lo[k]}" max="${box.hi[k]}" step="any" value="${st.cut.at}"><button type="button" class="mv-b" data-flip>Flip</button>`;
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.tab) return open(d.tab);
    if (d.part) { st.pick = st.pick === d.part ? null : d.part; panel(); }
    if (d.stl) save(`${slug(model.title)}-${slug(d.stl)}.stl`, writeStl(parts[d.stl].shape));
    if ("3mf" in d) save(`${slug(model.title)}.3mf`, write3mf(model.title, model.parts.filter((p) => p.make === "print").map((p) => ({ name: p.name || p.id, color: p.color, mesh: parts[p.id].shape, count: count[p.id] || 1 }))));
    if (d.test) { st.test = +d.test; panel(); }
    if (d.go || d.step) { const was = laidOut(steps[st.step]); st.step = clamp(d.step ? +d.step : st.step + +d.go, 0, steps.length - 1); st.stepAt = 0; if (was || laidOut(steps[st.step])) aim(); panel(); $(`[data-go="${d.go}"]:not(:disabled)`)?.focus(); }
    if (d.axis) { const k = "xyz".indexOf(d.axis); st.cut = { ...st.cut, axis: d.axis, at: (box.lo[k] + box.hi[k]) / 2 }; cutBar(); }
    if ("flip" in d) st.cut.flip = !st.cut.flip;
    if (d.tool === "reset") { Object.assign(cam, START, { mid: [...box.mid], dist: fit() }); st.apartTo = 0; st.cut = null; st.clear = false; st.ruler = null; cutBar(); }
    if (d.tool === "apart") { st.apartTo = st.apartTo ? 0 : 1; const b = around(pose, st.apartTo); cam.dist = fit(b); cam.mid = b.mid; }
    if (d.tool === "cut") { st.cut = st.cut ? null : { axis: "x", at: box.mid[0], flip: false }; cutBar(); }
    if (d.tool === "clear") st.clear = !st.clear;
    if (d.tool === "ruler") st.ruler = st.ruler ? null : [];
    for (const [k, on] of [["apart", st.apartTo], ["cut", st.cut], ["clear", st.clear], ["ruler", st.ruler]]) $(`[data-tool="${k}"]`).setAttribute("aria-pressed", String(!!on));
    root.classList.toggle("ruling", !!st.ruler);
    paint();
  });

  /* ---------- turning, moving, zooming, picking ---------- */
  function hit(x, y) {
    const r = canvas.getBoundingClientRect(), sx = ((x - r.left) / r.width) * 2 - 1, sy = 1 - ((y - r.top) / r.height) * 2, { eye, f, r: right, u, t, a } = shot, dir = unit(add(add(f, right, (sx * a) / t), u, sy / t)), cut = plane();
    let best = null;
    for (const it of shown) {
      if (it.alpha < 0.2) continue;
      const o = back(it.m, eye), d = back(it.m, dir, 0), { positions: p, triangles: q } = it.part.shape;
      for (let i = 0; i < q.length; i += 3) {
        const [A, B, C] = [0, 1, 2].map((k) => [p[q[i + k] * 3], p[q[i + k] * 3 + 1], p[q[i + k] * 3 + 2]]), e1 = sub(B, A), e2 = sub(C, A), h = cross(d, e2), det = dot(e1, h);
        if (Math.abs(det) < 1e-9) continue;
        const s = sub(o, A), U1 = dot(s, h) / det; if (U1 < 0 || U1 > 1) continue;
        const k = cross(s, e1), V = dot(d, k) / det; if (V < 0 || U1 + V > 1) continue;
        const T = dot(e2, k) / det, w = add(eye, dir, T);
        if (T > 0 && (!best || T < best.T) && !(cut && dot(w, cut) > cut[3])) best = { T, w, it, near: [A, B, C].map((c) => at(it.m, c)) };
      }
    }
    return best;
  }
  const down = new Map();
  let moved = 0, pinch = 0;
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); down.set(e.pointerId, [e.clientX, e.clientY]); if (down.size === 1) moved = 0; pinch = 0; });
  canvas.addEventListener("pointermove", (e) => {
    const was = down.get(e.pointerId); if (!was) return;
    const dx = e.clientX - was[0], dy = e.clientY - was[1]; down.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
    const pan = (x, y) => { const { r, u } = basis(), k = (2 * cam.dist * Math.tan((FOV * Math.PI) / 360)) / canvas.clientHeight; cam.mid = add(add(cam.mid, r, -x * k), u, y * k); };
    if (down.size === 2) { const [a, b] = [...down.values()], l = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) cam.dist = clamp((cam.dist * pinch) / l, 30, 6000); pinch = l; pan(dx / 2, dy / 2); }
    else if (e.shiftKey || e.buttons & 6) pan(dx, dy);
    else { cam.yaw -= dx * 0.4; cam.pitch = clamp(cam.pitch + dy * 0.4, -89, 89); }
    paint();
  });
  const up = (e) => {
    const one = down.size === 1 && down.has(e.pointerId); down.delete(e.pointerId); pinch = 0;
    if (!one || moved > 6 || e.type !== "pointerup" || st.tab !== "model") return;
    const h = hit(e.clientX, e.clientY);
    if (st.ruler) { if (h) { const px = screen(h.w), n = h.near.map((c) => [Math.hypot(...[0, 1].map((k) => screen(c)[k] - px[k])), c]).sort((a, b) => a[0] - b[0])[0]; st.ruler = [...(st.ruler.length === 2 ? [] : st.ruler), n[0] < 14 ? n[1] : h.w]; } }
    else { st.pick = h ? h.it.part.id : null; panel(); $(".mv-parts .on")?.scrollIntoView({ block: "nearest" }); }
    paint();
  };
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); cam.dist = clamp(cam.dist * Math.exp(clamp(e.deltaY, -80, 80) * (e.ctrlKey ? 0.01 : 0.0022)), 30, 6000); paint(); }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const k = { ArrowLeft: [6, 0], ArrowRight: [-6, 0], ArrowUp: [0, 6], ArrowDown: [0, -6] }[e.key];
    if (k) { cam.yaw += k[0]; cam.pitch = clamp(cam.pitch + k[1], -89, 89); } else if (e.key === "+" || e.key === "=") cam.dist *= 0.9; else if (e.key === "-") cam.dist *= 1.1; else return;
    e.preventDefault(); paint();
  });
  let size = "", fitted = 1;
  const sizes = new ResizeObserver(() => { const now = `${canvas.clientWidth}x${canvas.clientHeight}`; if (now !== size) { cam.dist = size ? (cam.dist * fit()) / fitted : fit(); fitted = fit(); size = now; } paint(); });
  sizes.observe(canvas);
  const relook = () => { look = theme(); const f = $(".mv-page iframe"); if (f) f.src = f.src.replace(/#.*/, `#theme=${dark() ? "dark" : "light"}`); paint(); };
  const themes = new MutationObserver(relook), night = matchMedia("(prefers-color-scheme:dark)");
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  night.addEventListener("change", relook);
  await open("model");
  if (seen) { size = `${canvas.clientWidth}x${canvas.clientHeight}`; fitted = fit(); Object.assign(cam, seen); }
  const destroy = () => { st.scene?.then((v) => v?.destroy()); sizes.disconnect(); themes.disconnect(); night.removeEventListener("change", relook); cancelAnimationFrame(due); stage.gl.getExtension("WEBGL_lose_context")?.loseContext(); root.replaceChildren(); };
  return { open, camera: cam, values, set, destroy };
}
