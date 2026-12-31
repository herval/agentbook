// agentbook's page (web/), as the server hands it out: index.html, its code (web/main.tsx and everything it imports,
// bundled by esbuild into app.js and app.css), its stylesheet, its fonts and the privacy note, by path.
//
// In the one-file build (build.ts), these are built once and carried inside the bundle (AGENTBOOK_WEB below). A server
// under Node's permission model (bin/agentbook-server) can't start esbuild, nor read web/: its launcher builds them
// into a folder it may read (`node build.ts --web DIR`), named by AGENTBOOK_WEB_DIR. Otherwise, run from the source,
// esbuild builds them on the first request, and again once a file under web/ changes, so a change shows on the next
// reload with nothing to run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export interface WebAsset {
  type: string;
  body: Buffer;
  // Its body gzipped, once a browser asked for it so (sent).
  gz?: Buffer;
}
export type WebAssets = Map<string, WebAsset>;

// Put here by build.ts: each asset's path, type and body in base64, gzipped for text (gz). Undefined when run from the
// source.
declare const AGENTBOOK_WEB: Record<string, { type: string; b64?: string; gz?: string }> | undefined;

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".map": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8" };
// The files served as they are, beside the code esbuild builds.
const STATIC = [
  "index.html", "theme.js", "privacy.html", "agentbook.css", "manifest.webmanifest",
  "favicon.ico", "apple-touch-icon.png", "icons/scamper-192.png", "icons/scamper-512.png", "icons/scamper-maskable-512.png",
  "fonts/fonts.css", "fonts/Geist-Variable.woff2", "fonts/GeistMono-Variable.woff2", "fonts/LICENSE.txt",
];

let built: { at: number; assets: WebAssets; stamp: string } | null = null;
let building: Promise<WebAssets> | null = null;

// Include only the art used by the catalog. Fonts are emitted by esbuild from themes/fonts.css.
// Keep each manifest beside the default so the app id, scope and start URL stay the same.
function themeAssets(assets: WebAssets): void {
  const editions = JSON.parse(fs.readFileSync(path.join(WEB, "themes", "catalog.json"), "utf8"));
  const manifest = JSON.parse(assets.get("manifest.webmanifest").body.toString());
  function add(file: string) {
    if (!assets.has(file)) assets.set(file, { type: TYPES[path.extname(file)], body: fs.readFileSync(path.join(WEB, file)) });
    return assets.get(file);
  }
  for (const e of editions) {
    const art = add(`themes/art/${e.id}.svg`);
    // Reuse the scalable art with a safe inset for launchers that crop to a circle or another shape.
    const icon = `themes/icons/${e.id}-mask.svg`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512">
      <rect width="100" height="100" fill="${e.tile}"/>
      <g transform="translate(14 14) scale(.72)">${art.body}</g>
    </svg>`;
    assets.set(icon, { type: TYPES[".svg"], body: Buffer.from(svg) });
    add(`themes/tabs/${e.id}.svg`);
    add(`themes/type/${e.word}.svg`);
    const png = `themes/icons/${e.id}.png`;
    add(png);
    const app = {
      ...manifest,
      theme_color: e.colors.top,
      background_color: e.colors.base,
      icons: [
        { src: `./${png}`, sizes: "192x192", type: "image/png" },
        { src: `./${icon}`, sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
      ],
    };
    assets.set(`theme-${e.id}.webmanifest`, { type: TYPES[".webmanifest"], body: Buffer.from(JSON.stringify(app)) });
  }
  for (const name of fs.readdirSync(path.join(WEB, "themes", "licenses"))) {
    if (name.endsWith(".txt")) add(`themes/licenses/${name}`);
  }
}

// The newest change under web/, to know when to build again.
function newest(dir = WEB): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    n = Math.max(n, e.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs);
  }
  return n;
}

// Build the page from web/ into memory: app.js and app.css from web/main.tsx, xterm.js from web/lib/xterm.ts (which
// the page loads only once a terminal may show), mermaid/ from web/lib/mermaid.ts (once a Mermaid diagram shows),
// tex/ from web/lib/tex.ts (once a formula does), pptx/ from web/lib/pptx.ts (once a PowerPoint file is picked),
// xlsx/ from web/lib/xlsx.ts (once an Excel file or a CSV is), relic/ from web/relic/ (a package preview),
// edit/ from web/edit/ (the editors drawn in the page itself, once somebody edits),
// dash/ from web/dash/ (a dashboard's frame), deck/ from web/deck/ (a deck's), sheet/ from web/sheet/ (a Sheet's),
// board/ from web/board/ (a whiteboard's; the editors of these three are @open-relics/react's),
// design/ from web/design/ (a design system's), alone/ from web/alone/ (an artifact in one HTML file's), calc/ from web/calc/ (what calculates a Sheet, which the server loads: ./sheet-engine.ts), and the files served as
// they are.
// Always as it's sent to a browser, minified and with React's production build (the development one is eight times
// the size, too much for a phone on every load). `map`: with its source map beside it (app.js.map), which only
// devtools asks for, for a server run from the source. `dir`: written into that folder too, for a server that can't
// build it (AGENTBOOK_WEB_DIR).
export async function buildWeb({ map = false, dir = "" }: { map?: boolean; dir?: string } = {}): Promise<WebAssets> {
  const esbuild = await import("esbuild");
  const out = await esbuild.build({
    entryPoints: { app: path.join(WEB, "main.tsx"), xterm: path.join(WEB, "lib", "xterm.ts") },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    write: false,
    outdir: "/",
    minify: true,
    sourcemap: map ? "linked" : false,
    loader: { ".woff2": "file" },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
    // esbuild is a dev dependency: the one-file build carries what it built, and never asks for it.
  });
  // Mermaid in pieces, its own folder: mermaid.js, which loads the pieces a kind of diagram needs as it draws one
  // (a flowchart's, a sequence's), so the page fetches about 200 KB of its 1.6 MB.
  const mermaid = await esbuild.build({
    entryPoints: { mermaid: path.join(WEB, "lib", "mermaid.ts") },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/mermaid",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
  });
  // The editors drawn in the page, in pieces too: edit.js, and one for each kind. React is the page's own, which
  // lib/editors.ts hands them: a component of the page's draws inside them. The editors with a frame of their own aren't
  // in here (deck/, sheet/ and board/ have those).
  const edit = await esbuild.build({
    entryPoints: { edit: path.join(WEB, "edit", "main.tsx") },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    write: false,
    outdir: "/edit",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
    plugins: [
      {
        name: "page-react",
        setup(b) {
          b.onResolve({ filter: /^react(-dom|\/jsx-runtime)?$/ }, ({ path }) => ({ path, namespace: "page-react" }));
          b.onLoad({ filter: /./, namespace: "page-react" }, ({ path }) => ({ contents: `module.exports = globalThis.agentbookReact[${JSON.stringify(path)}]` }));
          b.onLoad({ filter: /[\\/]editor[\\/](whiteboard|slides|sheet|calculator)\.js$/ }, () => ({ contents: "export default null" }));
        },
      },
    ],
  });
  // KaTeX, the PowerPoint and Excel importers and the Open Relics preview load on demand.
  const alone = await esbuild.build({
    entryPoints: {
      "tex/tex": path.join(WEB, "lib", "tex.ts"),
      "pptx/pptx": path.join(WEB, "lib", "pptx.ts"),
      "xlsx/xlsx": path.join(WEB, "lib", "xlsx.ts"),
      "relic/relic": path.join(WEB, "relic", "reader.tsx"),
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    write: false,
    outdir: "/",
    minify: true,
    logLevel: "silent",
  });
  // What a dashboard with a layout of its own draws with, in its frame (web/dash/): one classic script and its styles,
  // as the frame is no site's and loads only what's beside it (server/dash-frame.ts).
  const dash = await esbuild.build({
    entryPoints: { dash: path.join(WEB, "dash", "main.ts"), style: path.join(WEB, "dash", "dash.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/dash",
    minify: true,
    logLevel: "silent",
  });
  // A deck's viewer, in its frame (web/deck/, server/deck-frame.ts): the same.
  const deck = await esbuild.build({
    entryPoints: { deck: path.join(WEB, "deck", "main.ts"), style: path.join(WEB, "deck", "deck.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/deck",
    minify: true,
    logLevel: "silent",
  });
  // A Sheet, in its frame (web/sheet/, server/sheet-frame.ts): the same.
  const sheet = await esbuild.build({
    entryPoints: { sheet: path.join(WEB, "sheet", "main.ts"), style: path.join(WEB, "sheet", "sheet.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/sheet",
    minify: true,
    // What its editor would calculate with, which it never asks for: the server does that (./sheet-calc.ts).
    plugins: [{ name: "no-calculator", setup: (b) => b.onLoad({ filter: /[\\/]editor[\\/]calculator\.js$/ }, () => ({ contents: "export default null" })) }],
    define: { "import.meta.url": '""' },
    logLevel: "silent",
  });
  // A whiteboard, in its frame (web/board/, server/board-frame.ts): the same.
  const board = await esbuild.build({
    entryPoints: { board: path.join(WEB, "board", "main.ts"), style: path.join(WEB, "board", "board.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/board",
    minify: true,
    logLevel: "silent",
  });
  // A design system's page, in its frame (web/design/, server/design-frame.ts): the same.
  const design = await esbuild.build({
    entryPoints: { design: path.join(WEB, "design", "main.tsx"), style: path.join(WEB, "design", "design.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    write: false,
    outdir: "/design",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
  });
  // A 3D model's page, in its frame (web/model/, server/model-frame.ts): the same. Manifold's file goes beside it, as it is.
  const model = await esbuild.build({
    entryPoints: { model: path.join(WEB, "model", "main.ts"), style: path.join(WEB, "model", "model.css") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    outdir: "/model",
    minify: true,
    external: ["node:*"], // Manifold's, which only Node gets to
    define: { "import.meta.url": '""' },
    logLevel: "silent",
  });
  // What runs in an artifact that's one HTML file (web/alone/, server/api/alone.ts): the same.
  const file = await esbuild.build({
    entryPoints: { alone: path.join(WEB, "alone", "main.ts"), reader: path.join(WEB, "alone", "reader.tsx") },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    write: false,
    outdir: "/alone",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent",
  });
  const assets: WebAssets = new Map(await buildCalc(esbuild));
  for (const f of file.outputFiles) assets.set(`alone/${path.basename(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of design.outputFiles) assets.set(`design/design${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of model.outputFiles) assets.set(`model/model${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  assets.set("model/manifold.wasm", { type: TYPES[".wasm"], body: fs.readFileSync(path.join(packageAt("@open-relics/react"), "dist", "model", "manifold.wasm")) });
  for (const f of board.outputFiles) assets.set(`board/board${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of sheet.outputFiles) assets.set(`sheet/sheet${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of deck.outputFiles) assets.set(`deck/deck${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of dash.outputFiles) assets.set(`dash/dash${path.extname(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of out.outputFiles) assets.set(path.basename(f.path), { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of edit.outputFiles) assets.set(`edit/${path.basename(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of mermaid.outputFiles) assets.set(`mermaid/${path.basename(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of alone.outputFiles) assets.set(`${path.basename(path.dirname(f.path))}/${path.basename(f.path)}`, { type: TYPES[path.extname(f.path)] || "application/octet-stream", body: Buffer.from(f.contents) });
  for (const f of STATIC) assets.set(f, { type: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(path.join(WEB, f)) });
  themeAssets(assets);
  // index.html links app.css: there's one even while no code imports a stylesheet.
  if (!assets.has("app.css")) assets.set("app.css", { type: TYPES[".css"], body: Buffer.alloc(0) });
  if (dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [k, v] of assets) {
      fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true });
      fs.writeFileSync(path.join(dir, k), v.body);
    }
  }
  return assets;
}

// Where a package is installed, looked for as Node and esbuild look for one: in this checkout's node_modules, then in
// those of the folders above, so a worktree inside another checkout has that one's. "" when it isn't.
export function packageAt(name: string, from = path.dirname(WEB)): string {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const at = path.join(dir, "node_modules", name);
    if (fs.existsSync(at)) return at;
    if (dir === path.dirname(dir)) return "";
  }
}

// Formualizer as one module, and its WebAssembly, packed (14.5 MB as it is, 3.4 packed). Without it installed, none: formulas
// keep the values they have.
async function buildCalc(esbuild: typeof import("esbuild")): Promise<[string, WebAsset][]> {
  const installed = packageAt("formualizer");
  if (!installed) return [];
  const at = path.join(installed, "pkg");
  // Where it really is, as esbuild has it: node_modules may be a link, and the glue is in the module once.
  const glue = path.join(fs.realpathSync(at), "formualizer_wasm_bg.js");
  const js = await esbuild.build({
    entryPoints: { engine: path.join(WEB, "calc", "main.ts") },
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    outdir: "/calc",
    minify: true,
    logLevel: "silent",
    // Its own start, which imports the WebAssembly as a module, as Node doesn't by default.
    plugins: [{ name: "wasm", setup: (b) => void b.onResolve({ filter: /formualizer_wasm\.js$/ }, () => ({ path: glue })) }],
  });
  const raw = fs.readFileSync(path.join(at, "formualizer_wasm_bg.wasm"));
  const wasm = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });
  return [["calc/engine.js", { type: TYPES[".js"], body: Buffer.from(js.outputFiles[0].contents) }], ["calc/engine.wasm.br", { type: "application/octet-stream", body: wasm }]];
}

// The files in a folder build.ts --web wrote, by their paths there.
function readBuilt(dir: string, rel = "", out: WebAssets = new Map()): WebAssets {
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) readBuilt(dir, r, out);
    else out.set(r, { type: TYPES[path.extname(r)] || "application/octet-stream", body: fs.readFileSync(path.join(dir, r)) });
  }
  return out;
}

// The page's files, built or carried.
export async function webAssets(): Promise<WebAssets> {
  if (typeof AGENTBOOK_WEB !== "undefined") {
    if (!built)
      built = {
        at: 0,
        assets: new Map(
          Object.entries(AGENTBOOK_WEB).map(([k, v]): [string, WebAsset] => {
            if (!v.gz) return [k, { type: v.type, body: Buffer.from(v.b64, "base64") }];
            const gz = Buffer.from(v.gz, "base64");
            return [k, { type: v.type, body: zlib.gunzipSync(gz), gz }];
          }),
        ),
        stamp: "",
      };
    return built.assets;
  }
  if (process.env.AGENTBOOK_WEB_DIR) {
    if (!built) built = { at: 0, assets: readBuilt(process.env.AGENTBOOK_WEB_DIR), stamp: "" };
    return built.assets;
  }
  const at = newest();
  if (built && built.at >= at) return built.assets;
  building ||= buildWeb({ map: true })
    .then((assets) => {
      built = { at, assets, stamp: "" };
      return assets;
    })
    .finally(() => (building = null));
  return building;
}

// What to send of `a` to a browser that says it takes `accepts` (its Accept-Encoding): its text gzipped when it takes
// that (every browser does), a fifth of the size; the rest (fonts, already compressed) as it is.
export function sent(a: WebAsset, accepts: string | undefined): { body: Buffer; gzip: boolean } {
  if (!/\bgzip\b/.test(accepts || "") || !/^(text\/|application\/json|image\/svg\+xml)/.test(a.type) || a.body.length < 1024) return { body: a.body, gzip: false };
  a.gz ||= zlib.gzipSync(a.body);
  return { body: a.gz, gzip: true };
}

// Which page this server hands out (each page hears it, and one that loaded an older one loads again): all of it, its
// stylesheet and index.html as well as its code, so a change to the stylesheet alone reaches pages already open too.
// Source maps are left out: only devtools reads them, and they change with the code they map.
export async function webStamp(): Promise<string> {
  const assets = await webAssets();
  if (built && !built.stamp) {
    const h = crypto.createHash("sha256");
    for (const name of [...assets.keys()].filter((n) => !n.endsWith(".map")).sort()) h.update(name).update("\0").update(assets.get(name).body).update("\0");
    built.stamp = h.digest("hex").slice(0, 12);
  }
  return built?.stamp || "";
}
