// node mockups/monster-birds/build.mjs <output-directory>
// All previews work offline. Pixel drawings stay in the original six-bird study.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { birdSvg, flock } from "../../web/lib/birds.ts";
import { pixelSvg } from "./pixels.mjs";

const out = process.argv[2];
if (!out) throw new Error("Choose an output directory.");
const read = (name, format = "utf8") => readFileSync(new URL(name, import.meta.url), format);
const css = `/* ${read("../../web/fonts/LICENSE.txt")} */
@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${read("../../web/fonts/Geist-Variable.woff2", "base64")}) format("woff2")}`;
function standalone(filename, template) {
  const page = template
    .replace("<style>", () => "<style>\n" + css)
    .replace(/<script type="module">([\s\S]*?)<\/script>/, (_, contents) => {
      const bundle = buildSync({ stdin: { contents, resolveDir: import.meta.dirname }, bundle: true, write: false, minify: true });
      return `<script>${bundle.outputFiles[0].text}</script>`;
    })
    .replace("RENDERER_TS", () => read("../../web/lib/birds.ts").replaceAll("&", "&amp;").replaceAll("<", "&lt;"));
  writeFileSync(join(out, filename), page);
}

mkdirSync(join(out, "svg"), { recursive: true });
mkdirSync(join(out, "pixels"), { recursive: true });
const template = read("index.html");
standalone("monster-birds.html", template);
standalone("agentbook-defaults.html", read("defaults.html"));
standalone("pixel-birds.html", template
  .replace("<!-- pixel switch -->", '<button id="pixel" role="switch" aria-checked="true">Pixel art</button>')
  .replace("gallery();", 'import { pixelSrc } from "./pixels.mjs"; gallery(pixelSrc);'));
for (const name of Object.keys(flock)) {
  writeFileSync(join(out, "svg", name + ".svg"), birdSvg({ name }));
}
for (const name of ["Pip", "Nib", "Orbit", "Huff", "Echo", "Chomp"]) {
  for (const size of [14, 20, 28, 96]) {
    writeFileSync(join(out, "pixels", name + "-" + size + ".svg"), pixelSvg({ name }, size));
  }
}
