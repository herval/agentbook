// node extension/build.ts, or a temporary directory for a browser test.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function buildExtension(outdir = path.resolve(import.meta.dirname, "../dist/chrome")) {
  const here = import.meta.dirname;
  await mkdir(outdir, { recursive: true });
  await build({
    entryPoints: ["panel.tsx", "worker.ts", "bridge.ts"].map((name) => path.join(here, name)),
    bundle: true,
    outdir,
    platform: "browser",
    target: "chrome120",
    jsx: "automatic",
    minify: true,
    legalComments: "linked",
  });
  for (const [src, name] of [
    ["manifest.json", "manifest.json"],
    ["panel.html", "panel.html"],
    ["panel.css", "panel.css"],
    ["../web/icons/scamper-192.png", "scamper.png"],
    ["../web/fonts/Geist-Variable.woff2", "geist.woff2"],
    ["../web/fonts/LICENSE.txt", "FONT-LICENSE.txt"],
  ]) await copyFile(path.join(here, src), path.join(outdir, name));
  return outdir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await buildExtension());
}
