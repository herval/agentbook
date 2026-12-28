#!/usr/bin/env node
// The icons of the app for Windows and Linux (desktop/), one for each theme: the theme's full drawing (web/themes/art)
// on its tile, as the Dock's on a Mac (mac-icons.ts), but filling the square, as icons do there. The tray, the window
// and the app's own screens show your theme's. The app's own, in the Start menu and on its installer, is the default
// theme's. And the count over the taskbar's icon, which Windows wants as a picture.
// `make desktop-icons` after a theme's drawing changes, or there's a new one; headless Chrome draws them (CHROME names
// another). Original's drawing is the iPhone app's (AGENTBOOK_IOS, ~/dev/agentbook-ios).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_THEME, THEMES } from "../plugin/shared/themes.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "desktop", "icons");
const SCREENS = path.join(ROOT, "desktop", "ui", "themes");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const IOS = process.env.AGENTBOOK_IOS || path.join(os.homedir(), "dev", "agentbook-ios");
const TRAY = 32;
const WINDOW = 256;
const ICO = [16, 24, 32, 48, 64, 128, 256];

// What the count says: past 9 there's no room.
const COUNTS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "9+"];

type Tile = { id: string; src: string; color?: string; sizes: number[] };
function tile(id: string): Tile {
  const sizes = [...new Set([TRAY, WINDOW, ...(id === DEFAULT_THEME ? [...ICO, 512] : [])])];
  if (id === "original") {
    const file = path.join(IOS, "App", "Resources", "Assets.xcassets", "original.appiconset", "original.png");
    if (!fs.existsSync(file)) throw new Error(`Original's icon is the iPhone app's: ${file} isn't there. AGENTBOOK_IOS names the agentbook-ios checkout.`);
    return { id, src: `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`, sizes };
  }
  const color = (JSON.parse(fs.readFileSync(path.join(ROOT, "web", "themes", "catalog.json"), "utf8")) as { id: string; tile: string }[]).find((t) => t.id === id)?.tile;
  if (!color) throw new Error(`${id} has no tile color in web/themes/catalog.json.`);
  const svg = fs.readFileSync(path.join(ROOT, "web", "themes", "art", `${id}.svg`), "utf8").replace(/<svg\b/, '<svg width="1024" height="1024"');
  return { id, src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, color, sizes };
}

function page(tiles: Tile[]): string {
  const draw = (counts: string[]) => {
    addEventListener("load", async () => {
      const out: Record<string, string> = {};
      for (const n of counts) {
        const c = Object.assign(document.createElement("canvas"), { width: 32, height: 32 });
        const g = c.getContext("2d")!;
        g.fillStyle = "#d3302f";
        g.beginPath();
        g.arc(16, 16, 16, 0, 7);
        g.fill();
        Object.assign(g, { fillStyle: "#fff", textAlign: "center", textBaseline: "middle", font: `700 ${n.length > 1 ? 18 : 23}px Helvetica, Arial, sans-serif` });
        g.fillText(n, 16, 17);
        out[`count@${n}`] = c.toDataURL("image/png");
      }
      for (const t of (window as unknown as { tiles: Tile[] }).tiles) {
        const img = await new Promise<HTMLImageElement>((ok) => Object.assign(new Image(), { onload() { ok(this as HTMLImageElement); }, src: t.src }));
        for (const size of t.sizes) {
          // Drawn large, then made small: sharper than drawing it small.
          const big = Object.assign(document.createElement("canvas"), { width: 1024, height: 1024 });
          const g = big.getContext("2d")!;
          g.beginPath();
          g.roundRect(0, 0, 1024, 1024, 224);
          g.clip();
          g.fillStyle = t.color || "#fff";
          g.fillRect(0, 0, 1024, 1024);
          // The smaller the icon, the more of it the drawing gets.
          const edge = !t.color ? 0 : size <= 32 ? 0 : (1024 * 10) / 192;
          g.drawImage(img, edge, edge, 1024 - 2 * edge, 1024 - 2 * edge);
          const c = Object.assign(document.createElement("canvas"), { width: size, height: size });
          const s = c.getContext("2d")!;
          s.imageSmoothingQuality = "high";
          s.drawImage(big, 0, 0, size, size);
          out[`${t.id}@${size}`] = c.toDataURL("image/png");
        }
      }
      document.body.textContent = "ICONS:" + JSON.stringify(out);
    });
  };
  return `<!doctype html><body><script>window.tiles=${JSON.stringify(tiles)};(${draw.toString()})(${JSON.stringify(COUNTS)});</script></body>`;
}
// A Windows .ico of PNGs: how many, then each one's size and place, then the pictures.
function ico(pictures: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let at = head.length;
  pictures.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size % 256, e);
    head.writeUInt8(size % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pictures.map((p) => p.png)]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-desktop-icons-"));
try {
  const file = path.join(tmp, "icons.html");
  fs.writeFileSync(file, page(THEMES.map(tile)));
  const dom = execFileSync(CHROME, ["--headless=new", "--use-mock-keychain", "--disable-gpu", "--virtual-time-budget=10000", `--user-data-dir=${tmp}/chrome`, "--dump-dom", pathToFileURL(file).href], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "ignore"] });
  const said = dom.match(/ICONS:(\{.*\})/);
  if (!said) throw new Error("Chrome drew no icons.");
  const drawn: Record<string, string> = JSON.parse(said[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"'));
  const png = (id: string, size: number) => Buffer.from(drawn[`${id}@${size}`].split(",")[1], "base64");
  for (const dir of [OUT, SCREENS]) fs.rmSync(dir, { recursive: true, force: true });
  for (const dir of [path.join(OUT, "tray"), path.join(OUT, "count"), SCREENS]) fs.mkdirSync(dir, { recursive: true });
  for (const id of THEMES) {
    fs.writeFileSync(path.join(OUT, "tray", `${id}.png`), png(id, TRAY));
    fs.writeFileSync(path.join(SCREENS, `${id}.png`), png(id, WINDOW));
  }
  for (const n of COUNTS) fs.writeFileSync(path.join(OUT, "count", `${n.replace("+", "")}${n.length > 1 ? "-up" : ""}.png`), Buffer.from(drawn[`count@${n}`].split(",")[1], "base64"));
  // What Tauri's bundler asks for, by these names.
  for (const [name, size] of [["32x32.png", 32], ["128x128.png", 128], ["128x128@2x.png", 256], ["icon.png", 512]] as const) fs.writeFileSync(path.join(OUT, name), png(DEFAULT_THEME, size));
  fs.writeFileSync(path.join(OUT, "icon.ico"), ico(ICO.map((size) => ({ size, png: png(DEFAULT_THEME, size) }))));
  console.log(`${path.relative(process.cwd(), OUT)}: ${THEMES.join(", ")}, and the app's own (${DEFAULT_THEME})`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
