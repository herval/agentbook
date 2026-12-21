// node extension/build.ts, or a temporary directory for a browser test.
import { build } from "esbuild";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { editions } from "../web/themes/catalog.ts";
import { editionCss } from "../web/themes/palette.ts";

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
  for (const name of ["manifest.json", "panel.html"]) {
    await copyFile(path.join(here, name), path.join(outdir, name));
  }
  // Keep the web app's relative asset paths. No remote fonts, scripts or inline styles.
  const web = path.resolve(here, "../web");
  for (const dir of ["fonts", "themes/fonts", "themes/licenses", "themes/art", "themes/icons", "themes/type"]) {
    await mkdir(path.join(outdir, dir), { recursive: true });
    for (const file of await readdir(path.join(web, dir))) {
      if (/\.(woff2|txt|png|svg|css)$/.test(file)) await copyFile(path.join(web, dir, file), path.join(outdir, dir, file));
    }
  }
  await copyFile(path.join(web, "themes/fonts.css"), path.join(outdir, "themes/fonts.css"));
  await copyFile(path.join(web, "icons/scamper-192.png"), path.join(outdir, "themes/icons/original.png"));
  const css = await readFile(path.join(here, "panel.css"), "utf8");
  const palettes = editions.map(e => editionCss(e, `:root[data-edition="${e.id}"]`));
  await writeFile(path.join(outdir, "panel.css"), [css, ...palettes].join("\n"));
  return outdir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await buildExtension());
}
