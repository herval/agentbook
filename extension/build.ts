// node extension/build.ts, or a temporary directory for a browser test.
import { build, transform } from "esbuild";
import type { Plugin } from "esbuild";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { editions } from "../web/themes/catalog.ts";
import { editionCss } from "../web/themes/palette.ts";

// The app's own code in the extension's pages asks the paired connection, not a server of the page's own (app-api.ts).
const appApi: Plugin = {
  name: "app-api",
  setup({ onResolve }) {
    const real = path.resolve(import.meta.dirname, "../web/lib/api.ts");
    const ours = path.join(import.meta.dirname, "app-api.ts");
    onResolve({ filter: /(^|\/)api\.ts$/ }, ({ path: name, importer, resolveDir }) =>
      importer !== ours && path.resolve(resolveDir, name) === real ? { path: ours } : undefined);
  },
};

// The app's stylesheet, for the app's parts alone: inside @scope, where :root matches nothing, a Kit stands for the
// page (:scope), with the theme's attributes on it.
async function kitCss(web: string, own: string) {
  const files = ["agentbook.css", "themes/editions.css", "themes/surfaces.css"].map((name) => path.join(web, name));
  const [app, ...themes] = await Promise.all([...files, own].map((file) => readFile(file, "utf8")));
  const last = themes.pop()!;
  const all = [app, ...themes, ...editions.map((e) => editionCss(e, `:root[data-edition="${e.id}"][data-form]`)), last]
    .join("\n").replace(/^@import .*$/gm, "");
  const { code } = await transform(all, { loader: "css", minify: true, target: "chrome120" });
  return `@scope (.ab-kit) {\n${code.replaceAll(":root", ":scope")}}\n`;
}

export async function buildExtension(outdir = path.resolve(import.meta.dirname, "../dist/chrome")) {
  const here = import.meta.dirname;
  await mkdir(outdir, { recursive: true });
  await build({
    entryPoints: ["panel.tsx", "card.tsx", "worker.ts", "bridge.ts"].map((name) => path.join(here, name)),
    bundle: true,
    outdir,
    platform: "browser",
    target: "chrome120",
    jsx: "automatic",
    minify: true,
    legalComments: "linked",
    loader: { ".css": "empty" }, // what a part of the app brings for screens of its own
    plugins: [appApi],
  });
  for (const name of ["manifest.json", "panel.html", "card.html", "card.css"]) {
    await copyFile(path.join(here, name), path.join(outdir, name));
  }
  await mkdir(path.join(outdir, "icons"), { recursive: true });
  for (const file of await readdir(path.join(here, "icons"))) {
    if (file.endsWith(".png")) await copyFile(path.join(here, "icons", file), path.join(outdir, "icons", file));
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
  await writeFile(path.join(outdir, "app.css"), await kitCss(web, path.join(here, "kit.css")));
  return outdir;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await buildExtension());
}
