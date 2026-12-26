// A 3D model's page, in its frame (plugin/shared/model.ts says how it's kept, server/model-frame.ts how it's served). What
// draws it is Open Relics' own viewer, in open-relics/ (its README says from where). This gives that the files as it asks
// for them, says how far along they are, and lets the pages in its tabs reach agentbook's page.

import startManifold from "./open-relics/manifold.js";
import * as sceneViewer from "./open-relics/scene.js";
import { mountModel } from "./open-relics/viewer.js";

type Model = { title?: string; poster?: string };
const root = document.createElement("div");
root.id = "model";
document.getElementById("model-old")?.remove();
document.body.append(root);
// agentbook's page has the title over the frame already.
document.documentElement.classList.toggle("in-page", parent !== window && !new URLSearchParams(location.search).has("alone"));

/* ---------- its files ---------- */

// How much of what's been asked for is here, as a line along the top: a scene can be 40 MB, over a phone's connection.
const bar = document.createElement("div");
bar.id = "model-bar";
bar.setAttribute("role", "progressbar");
bar.setAttribute("aria-label", "Loading");
bar.hidden = true;
document.body.append(bar);
const loads = new Set<{ size: number; got: number }>();
function told(): void {
  const all = [...loads];
  const [got, size] = [all.reduce((n, x) => n + x.got, 0), all.reduce((n, x) => n + x.size, 0)];
  const share = size ? Math.min(100, Math.round((got / size) * 100)) : 100;
  if (share === 100) loads.clear();
  bar.hidden = share === 100;
  bar.setAttribute("aria-valuenow", String(share));
  bar.style.width = `${share}%`;
}
async function read(path: string): Promise<ArrayBuffer> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Couldn't load ${path}.`);
  const size = Number(r.headers.get("content-length")) || 0;
  if (size < 256 * 1024 || !r.body) return r.arrayBuffer();
  const load = { size, got: 0 };
  loads.add(load);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const from = r.body.getReader();
  try {
    for (;;) {
      const { done, value } = await from.read();
      if (done) break;
      parts.push(value);
      load.got = Math.min(size, load.got + value.length);
      told();
    }
  } finally {
    load.got = load.size;
    told();
  }
  return new Blob(parts).arrayBuffer();
}
// Manifold, which makes a part again at another size. Only asked for once a size is changed.
const kernel = async () => {
  const k = await startManifold({ wasmBinary: new Uint8Array(await read("_model/manifold.wasm")), locateFile: (file: string) => file });
  k.setup();
  return k;
};
const theme = () => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const frame = (file: string) => `${file}?theme=${theme()}`;

/* ---------- the pages in its tabs ---------- */

// One talks to this page, as every page of an artifact does to what frames it. A link it opens goes on to agentbook's.
addEventListener("message", (e) => {
  const m = e.data as { relic?: number; type?: string } | null;
  if (m?.relic !== 1 || m.type !== "open" || parent === window || e.source === parent) return;
  if ([...root.querySelectorAll("iframe")].some((f) => f.contentWindow === e.source)) parent.postMessage(m, "*");
});

/* ---------- drawing it ---------- */

async function draw(): Promise<void> {
  let model: Model | null = null;
  try {
    model = JSON.parse(new TextDecoder().decode(await read("model.json"))) as Model;
    await mountModel(root, { model, read, kernel, frame, scene: async () => sceneViewer });
  } catch (e) {
    const p = document.createElement("p");
    p.setAttribute("role", "alert");
    p.textContent = e instanceof SyntaxError ? "model.json isn't JSON." : (e as Error).message;
    root.replaceChildren(p);
    if (!model?.poster) return;
    const img = document.createElement("img");
    img.alt = model.title || "";
    img.src = model.poster;
    root.append(img);
  }
}
void draw();
