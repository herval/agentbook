// A 3D model: parts to turn, resize, test, print and build, a scene to look at (a room, a product, a film made in Blender),
// or both. It's kept as files: a model.json that says all of it, the parts' meshes (.stl, in millimetres, z up) and the
// scene's one glTF file (.glb, in metres, y up). The format is Open Relics' "3D model", a draft there, whose schema says
// every field; what's checked here is what would leave the page empty. Its page is drawn by web/model/, which has that
// format's own viewer in it, and is put in as it's served (server/model-frame.ts).
//
// Many a tool writes a file called model.json, so one is a 3D model only beside a mesh or a scene (isModel).
//
// The page, the server and agentbook-cli all read this. No Node here.

export const MODEL_JSON = "model.json";
// First in the page agentbook writes for one, so it knows its own.
export const MODEL_MARK = "<!-- agentbook 3D model -->";
// In the page an Open Relics package brings, which draws it with a copy of the viewer beside it.
const OPEN_RELICS = "<!-- What a reader without 3D models opens: model.json, drawn by the viewer beside it. -->";
export const isModelViewer = (html: string): boolean => html.startsWith(MODEL_MARK) || html.includes(OPEN_RELICS);
const SHAPES = /\.(stl|glb)$/i;
export const GLB_FILE = /\.glb$/i;
export const isModel = (paths: string[]): boolean => paths.includes(MODEL_JSON) && paths.some((p) => SHAPES.test(p));

export const modelShell = (title = "3D model"): string =>
  `${MODEL_MARK}
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</title>
</head>
<body>
<p id="model-old">A 3D model from agentbook. The .stl and .glb files are the shapes, and model.json says how they go together.</p>
</body>
</html>
`;

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
export interface ModelSays {
  title: string;
  about: string; // what's in it: "5 parts, a scene with 4 views"
  words: string; // what search finds it by
}
// What a model.json says, or what's wrong with it: `paths`, the files beside it.
export function modelSays(text: string | null, paths: string[]): ModelSays | { error: string } {
  let m: Row;
  try {
    m = JSON.parse(text || "") as Row;
  } catch {
    return { error: "model.json isn't JSON." };
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) return { error: "model.json isn't an object." };
  const wrong = (why: string) => ({ error: `model.json: ${why}` });
  const title = str(m.title).trim();
  if (!title) return wrong("no title.");
  const scene = m.scene && typeof m.scene === "object" && !Array.isArray(m.scene) ? (m.scene as Row) : null;
  const [parts, places] = [rows(m.parts), rows(m.places)];
  if (!parts.length && !scene) return wrong("neither parts nor a scene.");
  const named: [string, unknown][] = [["poster", m.poster]];
  if (parts.length) {
    if (!places.length) return wrong("parts, but no places. A place puts a part where it goes: { \"id\": \"base\", \"part\": \"base\" }.");
    for (const [i, p] of parts.entries()) {
      if (!str(p.id)) return wrong(`part ${i + 1} has no id.`);
      if (!/\.stl$/i.test(str(p.mesh))) return wrong(`the part "${str(p.id)}" has no mesh, an .stl file. A recipe alone draws nothing.`);
      named.push([`the part "${str(p.id)}"`, p.mesh]);
    }
    const ids = new Set(parts.map((p) => str(p.id)));
    if (ids.size < parts.length) return wrong("two parts have one id.");
    const at = places.map((p) => str(p.id));
    if (at.some((x) => !x)) return wrong("a place has no id.");
    if (new Set(at).size < at.length) return wrong("two places have one id.");
    const lost = places.find((p) => !ids.has(str(p.part)));
    if (lost) return wrong(`the place "${str(lost.id)}" is for the part "${str(lost.part)}", which isn't there.`);
    for (const t of rows(m.tests)) {
      const field = t.field as Row | undefined;
      if (field) named.push([`the test "${str(t.id)}"`, field.mesh], [`the test "${str(t.id)}"`, field.values]);
    }
  }
  if (scene) {
    if (!GLB_FILE.test(str(scene.file))) return wrong("the scene has no file, a .glb.");
    named.push(["the scene", scene.file]);
    const env = scene.environment as Row | undefined;
    if (env && typeof env === "object") named.push(["the scene's surroundings", env.file]);
  }
  for (const t of rows(m.tabs)) {
    if (!/\.html?$/i.test(str(t.file))) return wrong(`the tab "${str(t.title) || str(t.id)}" has no file, an HTML page.`);
    named.push([`the tab "${str(t.title) || str(t.id)}"`, t.file]);
  }
  const there = new Set(paths);
  const missing = named.filter(([, p]) => str(p) && !there.has(str(p)));
  if (missing.length) return wrong(`${missing.slice(0, 5).map(([what, p]) => `${what} names ${str(p)}`).join(", ")}${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}, which ${missing.length === 1 ? "isn't" : "aren't"} among the files.`);
  const n = (many: number, one: string) => (many ? `${many} ${one}${many === 1 ? "" : "s"}` : "");
  const steps = rows((m.build as Row | undefined)?.steps);
  const views = rows(scene?.views);
  const list = [n(parts.length, "part"), n(rows(m.tests).length, "test"), n(steps.length, "build step"), scene ? `a scene${views.length ? ` with ${n(views.length, "view")}` : ""}` : ""].filter(Boolean);
  const texts = [...parts.map((p) => p.name), ...rows(m.tests).map((t) => t.title), ...rows(m.tabs).map((t) => t.title), ...steps.flatMap((s) => [s.title, s.text]), ...views.map((v) => v.title), ...rows(scene?.notes).flatMap((x) => [x.title, x.text])];
  return { title, about: list.join(", "), words: [title, ...texts.map(str)].filter(Boolean).join("\n").slice(0, 20_000) };
}

/* ---------- a .glb by itself ---------- */

// What the viewer reads of glTF besides its core. A file may use others too, but not need them.
const NEEDS = new Set(["KHR_lights_punctual", "KHR_mesh_quantization", "KHR_texture_transform", "KHR_materials_unlit", "KHR_materials_variants", "KHR_materials_emissive_strength", "KHR_materials_clearcoat", "KHR_materials_ior", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_sheen", "KHR_materials_specular", "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_dispersion", "EXT_texture_webp", "EXT_meshopt_compression", "KHR_meshopt_compression", "EXT_mesh_gpu_instancing"]);
const [GLTF, JSON_CHUNK] = [0x46546c67, 0x4e4f534a];
interface Clip {
  name?: string;
  channels: { sampler: number; target: { node?: number; path?: string } }[];
  samplers: unknown[];
}
interface Gltf {
  asset?: { generator?: string };
  nodes?: { name?: string; camera?: number; extensions?: Record<string, unknown> }[];
  animations?: Clip[];
  materials?: { name?: string }[];
  images?: { uri?: string }[];
  buffers?: { uri?: string }[];
  extensionsRequired?: string[];
  extensions?: { KHR_lights_punctual?: { lights?: { type?: string; intensity?: number }[] }; KHR_materials_variants?: { variants?: { name?: string }[] } };
}
function parsed(b: Uint8Array): { json: Gltf; rest: Uint8Array } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 20 || v.getUint32(0, true) !== GLTF || v.getUint32(4, true) !== 2 || v.getUint32(16, true) !== JSON_CHUNK) return null;
  const end = 20 + v.getUint32(12, true);
  try {
    return end > b.length ? null : { json: JSON.parse(new TextDecoder().decode(b.subarray(20, end))) as Gltf, rest: b.subarray(end) };
  } catch {
    return null;
  }
}
function written(json: Gltf, rest: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const size = Math.ceil(text.length / 4) * 4;
  const out = new Uint8Array(20 + size + rest.length).fill(0x20, 20, 20 + size);
  const v = new DataView(out.buffer);
  [GLTF, 2, out.length, size, JSON_CHUNK].forEach((x, i) => v.setUint32(i * 4, x, true));
  out.set(text, 20);
  out.set(rest, 20 + size);
  return out;
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
const moves = (a: Clip) => [...new Set((a.channels || []).map((c) => `${c.target?.node} ${c.target?.path}`))];
// The things in a list a scene names, each called something and no two the same. Whether any had to change.
function named(list: { name?: string }[], word: string): boolean {
  const had = new Set<string>();
  let changed = false;
  for (const x of list) {
    const was = x.name || word;
    let name = was;
    for (let n = 2; had.has(name); n++) name = `${was} ${n}`;
    had.add(name);
    if (x.name !== name) changed = true;
    x.name = name;
  }
  return changed;
}
// Blender's own export writes lights in lumens, 683 to the watt, unless told otherwise: as bright as Blender shows them.
function dimmed(json: Gltf): boolean {
  const lights = json.extensions?.KHR_lights_punctual?.lights || [];
  if (!/Blender/.test(json.asset?.generator || "") || !lights.some((l) => (l.intensity ?? 1) > (l.type === "directional" ? 100 : 500))) return false;
  for (const l of lights) l.intensity = (l.intensity ?? 1) / 683;
  return true;
}
// And a clip for each thing that moves. More than a few that move different things are one.
function joined(json: Gltf): boolean {
  const all = json.animations || [];
  const seen = new Set<string>();
  const apart = all.every((a) => {
    const at = moves(a);
    const free = !at.some((x) => seen.has(x));
    for (const x of at) seen.add(x);
    return free;
  });
  if (all.length < 7 || !apart) return false;
  const one: Clip = { name: "Timeline", channels: [], samplers: [] };
  for (const a of all) {
    const n = one.samplers.length;
    one.samplers.push(...a.samplers);
    one.channels.push(...a.channels.map((c) => ({ ...c, sampler: c.sampler + n })));
  }
  json.animations = [one];
  return true;
}
// A .glb as a 3D model: its cameras are the views, its clips play and its materials' variants can be picked. One with no
// lights is lit from all around. `name`: what it's called.
export function modelFromGlb(bytes: Uint8Array, name: string): { files: Record<string, Uint8Array>; title: string } | { error: string } {
  const g = parsed(bytes);
  if (!g) return { error: `${name} isn't a glTF 2.0 .glb file.` };
  const { json } = g;
  const odd = (json.extensionsRequired || []).filter((x) => !NEEDS.has(x));
  if (odd.length) return { error: `${name} needs ${odd.join(" and ")}, which agentbook can't read. Export the file again without ${odd.some((x) => /draco/i.test(x)) ? "Draco compression" : odd.length === 1 ? "that extension" : "those extensions"}.` };
  const outside = [...(json.buffers || []), ...(json.images || [])].map((x) => x.uri).filter((u): u is string => !!u && !u.startsWith("data:"));
  if (outside.length) return { error: `${name} keeps ${outside.slice(0, 3).join(", ")} beside the .glb. Export one file with everything inside.` };
  const nodes = json.nodes || [];
  const cameras = nodes.filter((n) => n.camera !== undefined);
  const lights = nodes.filter((n) => n.extensions?.KHR_lights_punctual);
  const variants = json.extensions?.KHR_materials_variants?.variants || [];
  const changed = [joined(json), named(cameras, "Camera"), named(lights, "Light"), named(json.animations || [], "Animation"), named(json.materials || [], "Material"), named(variants, "Version"), dimmed(json)].some(Boolean);
  const moved = new Set<string>();
  // Clips that move different things play together. Of those that move the same, such as a walk and a run, the first does.
  const play = (json.animations || []).slice(0, 50).map((a) => {
    const at = moves(a);
    const start = !at.some((x) => moved.has(x));
    if (start) for (const x of at) moved.add(x);
    return { clip: a.name, ...(a.name === "Timeline" ? { title: "Play" } : {}), ...(start ? { start } : {}) };
  });
  const title = name.replace(GLB_FILE, "").replace(/[_-]+/g, " ").trim() || "3D model";
  const model = {
    title,
    scene: {
      file: "scene.glb",
      ...(lights.length ? {} : { environment: { top: "#ffffff", side: "#dfe3e6", bottom: "#8d8780" } }),
      ...(cameras.length ? { views: cameras.map((c, i) => ({ id: `${slug(c.name!) || "view"}-${i + 1}`, title: c.name!.slice(0, 60), camera: c.name })) } : {}),
      ...(play.length ? { play } : {}),
      ...(variants.length ? { variants: variants.map((v, i) => ({ id: `${slug(v.name!) || "version"}-${i + 1}`, title: v.name!.slice(0, 60), variant: v.name })) } : {}),
    },
  };
  return { files: { [MODEL_JSON]: new TextEncoder().encode(`${JSON.stringify(model, null, 2)}\n`), "scene.glb": changed ? written(json, g.rest) : bytes }, title };
}
