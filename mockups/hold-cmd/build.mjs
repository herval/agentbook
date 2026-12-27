#!/usr/bin/env node
// Packs the demo's screens (src/*.json, saved by ../app-modes/src/dump.js through shots.mjs) and agentbook's own styles into page/,
// the clickable mock. Run from a demo: DEMO=http://127.0.0.1:4467 node mockups/hold-cmd/build.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(HERE, "page");
const DEMO = process.env.DEMO;
for (const d of ["img", "fonts", "themes/art", "themes/type", "themes/icons"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });

let edition = "";
for (const dev of ["d"]) {
  const screens = {};
  for (const f of fs.readdirSync(path.join(HERE, "src")).filter((x) => x.startsWith(`${dev}-`) && x.endsWith(".json"))) {
    const s = JSON.parse(fs.readFileSync(path.join(HERE, "src", f), "utf8"));
    edition ||= s.edition;
    const at = s.files.map((uri) => {
      const [, type, b64, data] = uri.match(/^data:([^;,]+)[^,]*?(;base64)?,(.*)$/s);
      const buf = b64 ? Buffer.from(data, "base64") : Buffer.from(decodeURIComponent(data));
      const name = `img/${crypto.createHash("sha1").update(buf).digest("hex").slice(0, 10)}.${{ "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[type] || "bin"}`;
      fs.writeFileSync(path.join(OUT, name), buf);
      return name;
    });
    const html = s.html.replace(/@@(\d+)@@/g, (_, i) => at[i]).replace(/(["'(])\.\/themes\//g, "$1themes/");
    screens[f.slice(2, -5)] = { body: s.body, html };
  }
  fs.writeFileSync(path.join(OUT, `screens-${dev}.js`), `window.SCREENS = ${JSON.stringify(screens).replace(/</g, "\\u003c")};\n`);
}
const get = async (p) => Buffer.from(await (await fetch(`${DEMO}/${p}`)).arrayBuffer());
fs.writeFileSync(path.join(OUT, "fonts/fonts.css"), String(await get("fonts/fonts.css")).replaceAll("/fonts/", "./"));
for (const f of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) fs.copyFileSync(path.join(ROOT, "web/fonts", f), path.join(OUT, "fonts", f));
fs.writeFileSync(path.join(OUT, "agentbook.css"), await get("agentbook.css"));
const app = String(await get("app.css"));
fs.writeFileSync(path.join(OUT, "app.css"), app);
for (const [, f] of app.matchAll(/url\("\.\/([^"]+\.woff2)"\)/g)) if (f.startsWith("space-grotesk")) fs.writeFileSync(path.join(OUT, f), await get(f));
fs.writeFileSync(path.join(OUT, "edition.css"), edition);
for (const [, f] of edition.matchAll(/url\("\.\/(themes\/[^"]+)"\)/g)) fs.writeFileSync(path.join(OUT, f), await get(f));
console.log("built", OUT);
