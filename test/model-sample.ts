// A 3D model for the tests (plugin/shared/model.ts): a pencil box of two printed parts, one of which can be made wider, and
// a scene of it with a picture inside the .glb, two cameras, a lamp and a lid that opens.
import { png } from "./board-sample.ts";

type V3 = [number, number, number];
// A box's six sides, each two triangles, from `lo` to `hi`.
const SIDES: [V3, V3, V3, V3][] = [
  [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
  [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]],
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]],
  [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
];
const cross = (a: V3, b: V3, c: V3): V3 => {
  const [u, v] = [b.map((x, i) => x - a[i]), c.map((x, i) => x - a[i])];
  const n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return n.map((x) => x / l) as V3;
};
const sides = (lo: V3, hi: V3) => SIDES.map((s) => s.map((p) => p.map((x, i) => lo[i] + x * (hi[i] - lo[i])) as V3));
export function stl(lo: V3, hi: V3): Buffer {
  const all = sides(lo, hi).flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]] as [V3, V3, V3][]);
  const out = Buffer.alloc(84 + all.length * 50);
  out.writeUInt32LE(all.length, 80);
  all.forEach((t, i) => [cross(...t), ...t].flat().forEach((x, k) => out.writeFloatLE(x, 84 + i * 50 + k * 4)));
  return out;
}

export function glb({ lights = true, more = {} }: { lights?: boolean; more?: Record<string, unknown> } = {}): Buffer {
  const quads = sides([-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  const floats = (x: number[]) => Buffer.from(new Float32Array(x).buffer);
  const parts = [
    floats(quads.flat(2)),
    floats(quads.flatMap((q) => Array(4).fill(cross(q[0], q[1], q[2])).flat())),
    floats(quads.flatMap(() => [0, 0, 1, 0, 1, 1, 0, 1])),
    Buffer.from(new Uint16Array(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k))).buffer),
    png(16, 16, [214, 96, 40]),
    floats([0, 1]),
    floats([0, 0.09, 0, 0, 0.3, 0]),
  ];
  let at = 0;
  const bufferViews = parts.map((b) => ((byteOffset) => ((at += Math.ceil(b.length / 4) * 4), { buffer: 0, byteOffset, byteLength: b.length }))(at));
  const bin = Buffer.concat(parts.map((b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])));
  const json = {
    asset: { version: "2.0", generator: "agentbook's tests" },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 3, ...(lights ? [4] : [])] }],
    nodes: [
      { name: "Box", mesh: 0, scale: [0.4, 0.12, 0.2] },
      { name: "Lid", mesh: 0, translation: [0, 0.09, 0], scale: [0.42, 0.04, 0.22] },
      { name: "Front", camera: 0, translation: [0, 0.25, 0.9], rotation: [-0.1305, 0, 0, 0.9914] },
      { name: "Side", camera: 0, translation: [0.9, 0.1, 0], rotation: [0, 0.7071, 0, 0.7071] },
      ...(lights ? [{ name: "Lamp", translation: [0.5, 0.9, 0.7], extensions: { KHR_lights_punctual: { light: 0 } } }] : []),
    ],
    cameras: [{ type: "perspective", perspective: { yfov: 0.7, znear: 0.01, zfar: 50 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: "Painted", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.7 } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 4, mimeType: "image/png" }],
    animations: [{ name: "Open", samplers: [{ input: 4, output: 5 }], channels: [{ sampler: 0, target: { node: 1, path: "translation" } }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: 24, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: 24, type: "VEC2" },
      { bufferView: 3, componentType: 5123, count: 36, type: "SCALAR" },
      { bufferView: 5, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
      { bufferView: 6, componentType: 5126, count: 2, type: "VEC3" },
    ],
    bufferViews,
    buffers: [{ byteLength: bin.length }],
    ...(lights ? { extensionsUsed: ["KHR_lights_punctual"], extensions: { KHR_lights_punctual: { lights: [{ type: "point", intensity: 6, color: [1, 1, 1] }] } } } : {}),
    ...more,
  };
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
  const head = Buffer.alloc(20);
  [0x46546c67, 2, 28 + padded.length + bin.length, padded.length, 0x4e4f534a].forEach((x, i) => head.writeUInt32LE(x, i * 4));
  const next = Buffer.alloc(8);
  next.writeUInt32LE(bin.length, 0);
  next.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, padded, next, bin]);
}

export const PENCIL_BOX = {
  title: "Pencil box",
  units: "mm",
  params: [{ id: "width", label: "Width", value: 80, min: 60, max: 120, step: 5, unit: "mm" }],
  materials: { pla: { name: "PLA", density: 1.24 } },
  parts: [
    { id: "box", name: "Box", mesh: "parts/box.stl", color: "#2c6e75", material: "pla", make: "print", recipe: [{ flat: { rect: ["width", 30] }, tall: 20 }] },
    { id: "lid", name: "Lid", mesh: "parts/lid.stl", color: "#d66028", material: "pla", make: "print" },
  ],
  places: [{ id: "box", part: "box" }, { id: "lid", part: "lid", at: [0, 0, 20], apart: [0, 0, 30] }],
  build: { steps: [{ title: "Print both", text: "PLA, 0.2 mm layers.", parts: ["box", "lid"] }, { title: "Put the lid on", places: ["box", "lid"] }] },
  tabs: [{ id: "fit", title: "Fit", file: "tabs/fit.html" }],
  scene: { file: "scene.glb", environment: { top: "#ffffff", side: "#cfd4d8", bottom: "#8d8780", strength: 0.8 }, background: "#e8e2d6", views: [{ id: "front", title: "Front", camera: "Front" }, { id: "side", title: "Side", camera: "Side" }], play: [{ clip: "Open", title: "Open", loop: "back" }] },
};
export const modelFiles = (says: Record<string, unknown> = PENCIL_BOX): Record<string, Buffer> => ({
  "model.json": Buffer.from(JSON.stringify(says)),
  "parts/box.stl": stl([-40, -15, 0], [40, 15, 20]),
  "parts/lid.stl": stl([-41, -16, 0], [41, 16, 4]),
  "scene.glb": glb(),
  "tabs/fit.html": Buffer.from(`<!doctype html><title>Fit</title><style>:root[data-theme=dark] body{background:#111;color:#eee}</style><p id="fit">Holds 24 pencils.</p><a href="https://example.com/pencils">Pencils</a>`),
});
