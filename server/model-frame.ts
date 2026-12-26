// A 3D model as its frame gets it (plugin/shared/model.ts says how it's kept): its index.html with the viewer (web/model/)
// put in as it's served, so every one has the newest. The viewer asks for model.json, the meshes and the scene itself.

import { modelShell } from "../plugin/shared/model.ts";
import { webAssets } from "./web-assets.ts";

// Where the viewer's files are, beside the model's own.
const DIR = "_model/";
export async function modelAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (!["model.js", "model.css", "manifold.wasm"].some((x) => path === DIR + x)) return null;
  return (await webAssets()).get(`model/${path.slice(DIR.length)}`) || null;
}
export const modelDocument = (title: string): string => modelShell(title).replace(/<head>/i, () => `<head><link rel="stylesheet" href="${DIR}model.css"><link rel="preload" href="model.json" as="fetch" crossorigin><script src="${DIR}model.js" defer></script>`);
