#!/usr/bin/env node
// agentbook for Mac's menu bar icons, one for each theme: the theme's small mark (web/themes/tabs, what a browser tab
// shows), in one color for macOS to tint as the menu bar is light or dark. A mark in pixels (Cutout's, Getaway's) gives
// way to the theme's full drawing (web/themes/art). What's drawn in a theme's light colors (eyes, faces, the line of a
// wing) is cut out of the rest. Original, the theme with no drawing there, has its outline taken from
// apple-touch-icon.png.
//
// And the Dock's, which the app shows for your theme while one of its windows is open: the same as the iPhone app's
// (agentbook-ios/scripts/icons.ts), each theme's full drawing on its tile, in the rounded square a Mac icon has.
// Original's is the iPhone app's own picture, from AGENTBOOK_IOS (~/dev/agentbook-ios). The app's own icon is the
// default theme's. `make mac-icons` after a theme's drawing changes, or there's a new one; headless Chrome
// draws them (CHROME names another).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_THEME, THEMES } from "../plugin/shared/themes.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = path.join(ROOT, "mac", "App", "Assets.xcassets");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const IOS = process.env.AGENTBOOK_IOS || path.join(os.homedir(), "dev", "agentbook-ios");

// The colors of each mark that are cut out, not drawn. Every other color in the mark is drawn.
const LIGHT: Record<string, string[]> = {
  courier: ["#15192A"],
  crt: ["#061B10"],
  cutout: [],
  getaway: ["#A3B8D8", "#FFFAE7"],
  longhand: [],
  slip: ["#FFFBEF"],
};
// Shapes in these colors are kept apart from what's under them by a line cut around them, this wide in the mark's
// units: Slip's beak, else lost in the bird.
const APART: Record<string, Record<string, number>> = {
  slip: { "#FF5C19": 7 },
};
// Points: how tall the mark is in the menu bar, and how wide it may be. A full drawing gets the most the bar holds.
const TALL = 16;
const TALLER = 18;
const WIDE = 22;

type Job = { id: string; src: string; photo: boolean; tall: number };

// The mark as a mask: drawn white, cut black, its tile left out.
function mask(id: string): Job {
  let file = path.join(ROOT, "web", "themes", "tabs", `${id}.svg`);
  const full = /crispEdges/.test(fs.readFileSync(file, "utf8"));
  if (full) file = path.join(ROOT, "web", "themes", "art", `${id}.svg`);
  let svg = fs.readFileSync(file, "utf8");
  const light = LIGHT[id];
  if (!light) throw new Error(`${id} has no menu bar icon yet: add the colors cut out of its mark to LIGHT in scripts/mac-icons.ts.`);
  const box = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  if (!box) throw new Error(`${file} has no viewBox.`);
  const [w, h] = [box[1], box[2]];
  svg = svg.replace(new RegExp(`<rect (?:x="0" y="0" )?width="${w}" height="${h}"[^>]*/>`), "");
  for (const [color, wide] of Object.entries(APART[id] || {}))
    svg = svg.replace(new RegExp(`<(path|rect|circle)\\b([^>]*?)fill="${color}"([^>]*)/>`, "gi"), (el, tag, a, b) => `<${tag}${a}fill="CUT" stroke="CUT" stroke-width="${wide}" stroke-linejoin="round"${b}/>${el}`);
  svg = svg.replace(/(fill|stroke)="(#[0-9A-Fa-f]{3,6})"/g, (_, k, c) => `${k}="${light.some((l) => l.toLowerCase() === c.toLowerCase()) ? "#000" : "#fff"}"`).replaceAll('"CUT"', '"#000"');
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}">${inner}</mask><rect width="${w}" height="${h}" mask="url(#m)"/></svg>`;
  return { id, src: `data:image/svg+xml;base64,${Buffer.from(out).toString("base64")}`, photo: false, tall: full ? TALLER : TALL };
}

function photo(id: string, file: string): Job {
  return { id, src: `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`, photo: true, tall: TALL };
}

// A Dock icon: a drawing on its tile color, or a picture that fills the tile; in pixels, each size wanted.
type Dock = { id: string; src: string; tile?: string; sizes: number[] };

function dock(id: string): Dock {
  const sizes = id === DEFAULT_THEME ? [16, 32, 64, 128, 256, 512, 1024] : [512];
  if (id === "original") {
    const file = path.join(IOS, "App", "Resources", "Assets.xcassets", "original.appiconset", "original.png");
    if (!fs.existsSync(file)) throw new Error(`Original's Dock icon is the iPhone app's: ${file} isn't there. AGENTBOOK_IOS names the agentbook-ios checkout.`);
    return { id, src: `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`, sizes };
  }
  const catalog: { id: string; tile: string }[] = JSON.parse(fs.readFileSync(path.join(ROOT, "web", "themes", "catalog.json"), "utf8"));
  const tile = catalog.find((t) => t.id === id)?.tile;
  if (!tile) throw new Error(`${id} has no tile color in web/themes/catalog.json.`);
  // Sized, so Chrome draws the drawing at the size asked for, not in a box of its own.
  const svg = fs.readFileSync(path.join(ROOT, "web", "themes", "art", `${id}.svg`), "utf8").replace(/<svg\b/, '<svg width="1024" height="1024"');
  return { id, src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, tile, sizes };
}

// In the page Chrome loads: each mark onto a canvas, cropped to what's drawn, at 1x and 2x; each Dock icon at its
// sizes; PNGs back in the DOM.
function page(jobs: Job[], docks: Dock[]): string {
  const draw = (wide: number) => {
    const load = (src: string) => new Promise<HTMLImageElement>((ok) => Object.assign(new Image(), { onload() { ok(this as HTMLImageElement); }, src }));
    const canvas = (w: number, h: number) => Object.assign(document.createElement("canvas"), { width: w, height: h });
    // A photo: the tile's color is left out, and so is what's dark (the eye); the rest is drawn.
    const outline = (img: HTMLImageElement) => {
      const c = canvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height);
      const [r0, g0, b0] = d.data;
      for (let i = 0; i < d.data.length; i += 4) {
        const [r, gr, b] = [d.data[i], d.data[i + 1], d.data[i + 2]];
        const far = Math.hypot(r - r0, gr - g0, b - b0);
        const lum = (0.2126 * r + 0.7152 * gr + 0.0722 * b) / 255;
        const a = Math.max(0, Math.min(1, (far - 30) / 40)) * Math.max(0, Math.min(1, (lum - 0.25) / 0.15));
        d.data.set([0, 0, 0, Math.round(a * 255)], i);
      }
      g.putImageData(d, 0, 0);
      return c;
    };
    const crop = (src: CanvasImageSource, size: number) => {
      const big = canvas(size, size);
      const g = big.getContext("2d")!;
      g.drawImage(src, 0, 0, size, size);
      const d = g.getImageData(0, 0, size, size).data;
      let [x0, y0, x1, y1] = [size, size, -1, -1];
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          if (d[(y * size + x) * 4 + 3] > 8) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      return { big, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    };
    addEventListener("load", async () => {
      const out: Record<string, string> = {};
      for (const j of (window as unknown as { jobs: Job[] }).jobs) {
        const img = await load(j.src);
        for (const s of [1, 2]) {
          const k = crop(j.photo ? outline(img) : img, 1024);
          const scale = Math.min((j.tall * s) / k.h, (wide * s) / k.w);
          const c = canvas(Math.round(k.w * scale), Math.round(k.h * scale));
          const g = c.getContext("2d")!;
          g.imageSmoothingQuality = "high";
          g.drawImage(k.big, k.x, k.y, k.w, k.h, 0, 0, c.width, c.height);
          out[`${j.id}@${s}`] = c.toDataURL("image/png");
        }
      }
      // Apple's grid for a Mac icon: an 824 square with rounded corners in 1024, and a shadow under it.
      for (const d of (window as unknown as { docks: Dock[] }).docks) {
        const img = await load(d.src);
        const c = canvas(1024, 1024);
        const g = c.getContext("2d")!;
        const square = () => {
          g.beginPath();
          g.roundRect(100, 100, 824, 824, 185);
        };
        g.save();
        Object.assign(g, { shadowColor: "rgba(0, 0, 0, 0.3)", shadowBlur: 20, shadowOffsetY: 10, fillStyle: d.tile || "#fff" });
        square();
        g.fill();
        g.restore();
        square();
        g.clip();
        // The drawing sits in its tile as it does on the iPhone: 14 in from each edge of 192.
        const edge = d.tile ? (824 * 14) / 192 : 0;
        g.drawImage(img, 100 + edge, 100 + edge, 824 - 2 * edge, 824 - 2 * edge);
        for (const size of d.sizes) {
          const s = canvas(size, size);
          const sg = s.getContext("2d")!;
          sg.imageSmoothingQuality = "high";
          sg.drawImage(c, 0, 0, size, size);
          out[`dock-${d.id}@${size}`] = s.toDataURL("image/png");
        }
      }
      document.body.textContent = "ICONS:" + JSON.stringify(out);
    });
  };
  return `<!doctype html><body><script>window.jobs=${JSON.stringify(jobs)};window.docks=${JSON.stringify(docks)};(${draw.toString()})(${WIDE});</script></body>`;
}

const jobs = THEMES.map((id) => (id === "original" ? photo(id, path.join(ROOT, "web", "apple-touch-icon.png")) : mask(id)));
const docks = THEMES.map(dock);
const png = (data: string) => Buffer.from(data.split(",")[1], "base64");
function set(name: string, contents: object): string {
  const dir = path.join(ASSETS, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Contents.json"), JSON.stringify({ ...contents, info: { author: "xcode", version: 1 } }, null, 2) + "\n");
  return dir;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mac-icons-"));
try {
  const file = path.join(tmp, "icons.html");
  fs.writeFileSync(file, page(jobs, docks));
  const dom = execFileSync(CHROME, ["--headless=new", "--use-mock-keychain", "--disable-gpu", "--virtual-time-budget=10000", `--user-data-dir=${tmp}/chrome`, "--dump-dom", pathToFileURL(file).href], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
  const said = dom.match(/ICONS:(\{.*\})/);
  if (!said) throw new Error("Chrome drew no icons.");
  const pngs: Record<string, string> = JSON.parse(said[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"'));
  for (const id of THEMES) {
    const names = [`${id}.png`, `${id}@2x.png`];
    const menu = set(`menubar-${id}.imageset`, { images: names.map((filename, i) => ({ filename, idiom: "universal", scale: `${i + 1}x` })), properties: { "template-rendering-intent": "template" } });
    names.forEach((name, i) => fs.writeFileSync(path.join(menu, name), png(pngs[`${id}@${i + 1}`])));
    // 256 points in the Dock, the most it shows.
    const docked = set(`dock-${id}.imageset`, { images: [{ filename: `${id}.png`, idiom: "universal", scale: "2x" }] });
    fs.writeFileSync(path.join(docked, `${id}.png`), png(pngs[`dock-${id}@512`]));
    console.log(id);
  }
  // The app's own icon, in Finder and in the Dock until the app knows your theme.
  const sizes = [16, 32, 128, 256, 512];
  const images = sizes.flatMap((size) => [1, 2].map((s) => ({ idiom: "mac", size: `${size}x${size}`, scale: `${s}x`, filename: `icon_${size}x${size}@${s}x.png`, px: size * s })));
  const own = set("AppIcon.appiconset", { images: images.map(({ px: _, ...i }) => i) });
  for (const i of images) fs.writeFileSync(path.join(own, i.filename), png(pngs[`dock-${DEFAULT_THEME}@${i.px}`]));
  console.log(`AppIcon (${DEFAULT_THEME})`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
