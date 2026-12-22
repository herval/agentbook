#!/usr/bin/env node
// Renders Agentbook for Chrome's sized manifest icons (extension/icons/slip-{16,32,48,128}.png)
// and Chrome Web Store listing graphics (dist/chrome-web-store/):
//   - store-icon-128.png (128x128 RGBA: 96x96 rounded Slip tile with 16px transparent padding)
//   - promo-small-440x280.png (440x280 24-bit RGB, no alpha)
//   - promo-marquee-1400x560.png (1400x560 24-bit RGB, no alpha)
//   - screenshot-1-tabs.png .. screenshot-4-unattended.png (1280x800 24-bit RGB, no alpha)

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_ICONS = path.join(ROOT, "extension", "icons");
const OUT = path.join(ROOT, "dist", "chrome-web-store");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!fs.existsSync(CHROME)) {
  throw new Error(`Chrome binary not found at ${CHROME}. Set CHROME=/path/to/chrome.`);
}

// CRC32 lookup table for writing strict 24-bit RGB (colorType = 2) and 32-bit RGBA (colorType = 6) PNGs.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// Converts a standard 8-bit RGBA (colorType 6) or RGB (colorType 2) PNG from Chrome into strict 24-bit RGB (colorType 2).
function pngToRgb24(png: Buffer): Buffer {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const bitDepth = png[24];
  const colorType = png[25];
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unexpected PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }
  if (colorType === 2) return png;
  const idatParts: Buffer[] = [];
  let pos = 8;
  while (pos < png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.subarray(pos + 4, pos + 8).toString("ascii");
    if (type === "IDAT") idatParts.push(png.subarray(pos + 8, pos + 8 + len));
    if (type === "IEND") break;
    pos += 12 + len;
  }
  const bpp = 4;
  const rowBytes = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (rowBytes + 1)];
    const srcOff = y * (rowBytes + 1) + 1;
    const dstOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const x = inflated[srcOff + i];
      const a = i >= bpp ? rgba[dstOff + i - bpp] : 0;
      const b = y > 0 ? rgba[prevOff + i] : 0;
      const c = y > 0 && i >= bpp ? rgba[prevOff + i - bpp] : 0;
      const recon =
        filter === 0 ? x :
        filter === 1 ? (x + a) & 0xff :
        filter === 2 ? (x + b) & 0xff :
        filter === 3 ? (x + ((a + b) >> 1)) & 0xff :
        (x + paeth(a, b, c)) & 0xff;
      rgba[dstOff + i] = recon;
    }
  }
  return encodeRgbPng(width, height, rgba);
}

function encodeRgbPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const di = rowStart + 1 + x * 3;
      const a = rgba[si + 3] / 255;
      raw[di] = Math.round(rgba[si] * a + 255 * (1 - a));
      raw[di + 1] = Math.round(rgba[si + 1] * a + 255 * (1 - a));
      raw[di + 2] = Math.round(rgba[si + 2] * a + 255 * (1 - a));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits per channel
  ihdr[9] = 2; // colorType 2 = truecolor RGB (no alpha)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const catalog: Array<{ id: string; tile: string }> = JSON.parse(
  fs.readFileSync(path.join(ROOT, "web", "themes", "catalog.json"), "utf8"),
);
const SLIP_TILE = catalog.find((t) => t.id === "slip")?.tile || "#FFD058";
const SLIP_SVG = fs
  .readFileSync(path.join(ROOT, "web", "themes", "art", "slip.svg"), "utf8")
  .replace(/<svg\b/, '<svg width="1024" height="1024"');
const SLIP_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(SLIP_SVG).toString("base64")}`;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".js": "text/javascript; charset=utf-8",
};

const FACES = {
  claude:
    "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20100%20100%22%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2250%22%20fill%3D%22%23e1dbff%22%2F%3E%3Cpath%20fill%3D%22%237152dd%22%20d%3D%22M18%2082Q16%2034%2050%2018Q84%2034%2082%2082Z%22%2F%3E%3Ccircle%20fill%3D%22%23fffbee%22%20cx%3D%2236%22%20cy%3D%2248%22%20r%3D%2213%22%2F%3E%3Ccircle%20fill%3D%22%23181722%22%20cx%3D%2239%22%20cy%3D%2246%22%20r%3D%225.5%22%2F%3E%3Ccircle%20fill%3D%22%23fffbee%22%20cx%3D%2266%22%20cy%3D%2248%22%20r%3D%2213%22%2F%3E%3Ccircle%20fill%3D%22%23181722%22%20cx%3D%2269%22%20cy%3D%2246%22%20r%3D%225.5%22%2F%3E%3Cpath%20fill%3D%22%23ffcd31%22%20d%3D%22M36%2067Q50%2058%2064%2067Q50%2076%2036%2067Z%22%2F%3E%3C%2Fsvg%3E",
  codex:
    "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20100%20100%22%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2250%22%20fill%3D%22%23ffc2b9%22%2F%3E%3Cpath%20fill%3D%22%23f3462a%22%20d%3D%22M18%2084Q20%2028%2050%2020Q80%2028%2082%2084Z%22%2F%3E%3Ccircle%20fill%3D%22%23fffbee%22%20cx%3D%2235%22%20cy%3D%2246%22%20r%3D%2214%22%2F%3E%3Ccircle%20fill%3D%22%23181722%22%20cx%3D%2232%22%20cy%3D%2243%22%20r%3D%226%22%2F%3E%3Ccircle%20fill%3D%22%23fffbee%22%20cx%3D%2267%22%20cy%3D%2249%22%20r%3D%2212%22%2F%3E%3Ccircle%20fill%3D%22%23181722%22%20cx%3D%2270%22%20cy%3D%2251%22%20r%3D%225.5%22%2F%3E%3Cpath%20fill%3D%22%23ffcd31%22%20d%3D%22M35%2068Q50%2057%2065%2068Z%22%2F%3E%3C%2Fsvg%3E",
};

const BASE_CSS = `
@import "/web/fonts/fonts.css";
@import "/web/themes/fonts.css";
* { box-sizing: border-box; min-width: 0; }
html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; -webkit-font-smoothing: antialiased; }
body { font-family: "DM Sans", Geist, system-ui, sans-serif; color: #252018; background: #F5EFE0; }
code, pre, .mono { font-family: "IBM Plex Mono", "Geist Mono", ui-monospace, monospace; }

.studio {
  width: 1280px; height: 800px; padding: 28px 34px 0;
  background: radial-gradient(circle at 14% 16%, #FFE38E 0%, #FFD058 46%, #F3BE3E 100%);
  display: flex; flex-direction: column; gap: 18px;
}
.caption-row {
  display: flex; align-items: baseline; justify-content: space-between; padding: 0 6px;
}
.caption-row h1 {
  margin: 0; font: 800 31px/1.08 "DM Sans", system-ui, sans-serif; letter-spacing: -0.035em; color: #191610;
}
.caption-pill {
  font: 600 13px/1 "IBM Plex Mono", monospace; letter-spacing: -0.02em;
  background: #252018; color: #FFFDF6; padding: 8px 13px; border-radius: 999px;
}
.browser {
  flex: 1; background: #FFFFFF; border-radius: 16px 16px 0 0;
  border: 2px solid #252018; border-bottom: 0;
  box-shadow: 0 18px 50px rgba(37, 32, 24, 0.22);
  display: flex; flex-direction: column; overflow: hidden;
}
.tabstrip {
  height: 42px; background: #EAE6DC; border-bottom: 1px solid #D6CFC0;
  display: flex; align-items: center; padding: 6px 14px 0; gap: 7px;
}
.dots { display: flex; gap: 7px; margin-right: 10px; padding-bottom: 6px; }
.dots i { width: 11px; height: 11px; border-radius: 50%; display: block; }
.group-pill {
  font: 700 11.5px/1 "DM Sans", sans-serif; padding: 5px 9px; border-radius: 7px; color: #fff; margin-bottom: 6px;
}
.tab {
  height: 34px; padding: 0 14px; border-radius: 10px 10px 0 0; font-size: 12.5px; font-weight: 600;
  display: flex; align-items: center; gap: 8px; color: #4C463B; background: rgba(255,255,255,0.48);
  max-width: 230px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tab.active { background: #FFFFFF; color: #191610; box-shadow: 0 -1px 0 #D6CFC0; }
.tab-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.omnibar {
  height: 44px; background: #FFFFFF; border-bottom: 1px solid #E5DFD3;
  display: flex; align-items: center; padding: 0 14px; gap: 10px;
}
.nav-arrows { color: #7B7468; font-size: 15px; letter-spacing: 6px; font-weight: 700; }
.urlbox {
  flex: 1; height: 30px; background: #F4F1EA; border-radius: 999px; padding: 0 14px;
  display: flex; align-items: center; gap: 8px; font-size: 13px; color: #3D382F;
}
.ext-btn {
  position: relative; width: 30px; height: 30px; border-radius: 8px; background: #FFD058;
  border: 1.5px solid #252018; display: grid; place-items: center;
}
.ext-btn img { width: 22px; height: 22px; display: block; }
.ext-badge {
  position: absolute; right: -6px; bottom: -5px; background: #191610; color: #FFD058;
  font: 700 9px/1 "IBM Plex Mono", monospace; padding: 2.5px 4px; border-radius: 4px; border: 1px solid #FFD058;
}
.workspace { flex: 1; display: grid; grid-template-columns: 1fr 390px; min-height: 0; }
.webpage {
  position: relative; background: #FAF9F5; padding: 30px 38px; overflow: hidden;
  display: flex; flex-direction: column; gap: 16px; border-right: 1px solid #DDD5C5;
}
.webpage h2 { margin: 0; font-size: 26px; letter-spacing: -0.03em; color: #161821; }
.webpage p { margin: 0; font-size: 14.5px; line-height: 1.55; color: #4A4E5A; max-width: 620px; }
.card-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 4px; }
.metric-card {
  background: #FFFFFF; border: 1px solid #E2E5EC; border-radius: 12px; padding: 16px 18px;
  box-shadow: 0 2px 6px rgba(16, 19, 32, 0.04);
}
.metric-card small { display: block; font-size: 12px; font-weight: 600; color: #6B7280; text-transform: uppercase; letter-spacing: 0.04em; }
.metric-card strong { display: block; font-size: 26px; margin-top: 4px; color: #111827; letter-spacing: -0.03em; }

/* Docked Agentbook side panel (Slip edition) */
.sidepanel {
  background: #F8DFAC; display: flex; flex-direction: column; min-height: 0; color: #252018;
}
.sp-chrome {
  height: 38px; background: #FFD058; border-bottom: 1px solid rgba(37, 32, 24, 0.16);
  display: flex; align-items: center; padding: 0 12px; gap: 8px; font-weight: 700; font-size: 13.5px;
}
.sp-chrome img { width: 20px; height: 20px; }
.sp-chrome .sp-close { margin-left: auto; color: #372921; font-size: 16px; }
.sp-top {
  height: 44px; background: #FFFDF6; border-bottom: 1px dashed #D6C49E;
  display: flex; align-items: center; padding: 0 12px; gap: 8px;
}
.sp-pick {
  display: flex; align-items: center; gap: 7px; background: #F5EBD6; border: 1px solid #D5C39D;
  border-radius: 6px; padding: 5px 10px; font-weight: 700; font-size: 13px; color: #252018;
}
.sp-pick img { width: 16px; height: 16px; border-radius: 50%; }
.sp-body {
  flex: 1; padding: 14px; display: flex; flex-direction: column; gap: 11px; overflow: hidden;
}
.msg-user {
  align-self: flex-end; background: #252018; color: #FFFDF6; padding: 9px 13px;
  border-radius: 10px 10px 2px 10px; font-size: 13.5px; line-height: 1.42; max-width: 88%;
}
.msg-step {
  display: inline-flex; align-items: center; gap: 7px; font: 500 12px/1.3 "IBM Plex Mono", monospace;
  color: #4D3D2A; background: rgba(255, 253, 246, 0.72); border: 1px solid #DECAA0;
  padding: 5px 9px; border-radius: 6px; align-self: flex-start;
}
.msg-agent {
  position: relative; background: #FFFDF6; border: 1px solid #DECAA0; border-radius: 6px;
  padding: 12px 14px; font-size: 13.5px; line-height: 1.5; color: #252018;
  box-shadow: 0 2px 8px rgba(37, 32, 24, 0.06);
}
.msg-agent p + p { margin-top: 8px; }
.decision-card {
  background: #FFFDF6; border: 2px solid #252018; border-radius: 8px; padding: 13px;
  display: flex; flex-direction: column; gap: 9px; box-shadow: 0 4px 14px rgba(37, 32, 24, 0.1);
}
.decision-head { display: flex; align-items: center; justify-content: space-between; font-size: 13.5px; }
.decision-site {
  font: 600 12px/1 "IBM Plex Mono", monospace; background: #F5EBD6; padding: 4px 7px; border-radius: 4px;
}
.decision-target { font-size: 12.5px; font-weight: 600; color: #544432; }
.decision-card pre {
  margin: 0; background: #F6EFE0; border: 1px solid #DFCFAF; border-radius: 5px;
  padding: 9px 10px; font-size: 12px; line-height: 1.45; white-space: pre-wrap; color: #252018;
}
.btn-row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 2px; }
.btn-outline, .btn-primary {
  font: 600 12.5px/1 "IBM Plex Mono", monospace; letter-spacing: -0.02em;
  padding: 8px 13px; border-radius: 5px;
}
.btn-outline { background: transparent; border: 1.5px solid #252018; color: #252018; }
.btn-primary { background: #252018; border: 1.5px solid #252018; color: #FFFDF6; }

.sp-foot { padding: 0 12px 12px; }
.composer-box {
  background: #FFFDF6; border: 1.5px solid #252018; border-radius: 8px; padding: 9px 10px;
  display: flex; flex-direction: column; gap: 8px;
}
.composer-input {
  display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: #756550;
}
.composer-send {
  background: #252018; color: #FFFDF6; font: 600 11.5px/1 "IBM Plex Mono", monospace;
  padding: 6px 10px; border-radius: 5px;
}
.chip-row { display: flex; flex-wrap: wrap; gap: 5px; }
.chip {
  font: 600 11px/1 "DM Sans", sans-serif; background: #F3E8CE; border: 1px solid #D9C69E;
  padding: 4px 7px; border-radius: 5px; color: #252018; display: inline-flex; align-items: center; gap: 4px;
}
.chip img { width: 12px; height: 12px; border-radius: 50%; }

.stop-pill {
  position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%);
  background: #202124; color: #FFFFFF; font: 500 13px/1 system-ui, sans-serif;
  display: flex; align-items: center; gap: 11px; padding: 9px 14px; border-radius: 24px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
}
.stop-pill i { width: 8px; height: 8px; border-radius: 50%; background: #FFD23F; display: block; }
.stop-pill b { font-weight: 700; margin-left: 4px; color: #FFD23F; }
`;

function browserShell(opts: {
  headline: string;
  pill: string;
  tabsHtml: string;
  url: string;
  onBadge?: boolean;
  pageHtml: string;
  threadTitle: string;
  agent: "claude" | "codex";
  panelBody: string;
  browserMode?: string;
  placeholder?: string;
}) {
  const agentName = opts.agent === "codex" ? "Codex plover" : "Claude egret";
  const mode = opts.browserMode || "Auto";
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>
  <div class="studio">
    <div class="caption-row">
      <h1>${opts.headline}</h1>
      <span class="caption-pill">${opts.pill}</span>
    </div>
    <div class="browser">
      <div class="tabstrip">
        <div class="dots"><i style="background:#FF5F57"></i><i style="background:#FEBC2E"></i><i style="background:#28C840"></i></div>
        ${opts.tabsHtml}
      </div>
      <div class="omnibar">
        <span class="nav-arrows">← → ↻</span>
        <div class="urlbox"><span style="color:#16764D;font-weight:700">https://</span><span>${opts.url}</span></div>
        <div class="ext-btn">
          <img src="/web/themes/art/slip.svg" alt="">
          ${opts.onBadge ? '<span class="ext-badge">ON</span>' : ""}
        </div>
      </div>
      <div class="workspace">
        <div class="webpage">${opts.pageHtml}</div>
        <aside class="sidepanel">
          <div class="sp-chrome"><img src="/web/themes/art/slip.svg" alt=""><span>Agentbook</span><span class="sp-close">×</span></div>
          <div class="sp-top">
            <div class="sp-pick"><img src="${FACES[opts.agent]}" alt=""><span>${opts.threadTitle}</span><span style="opacity:.6">▾</span></div>
          </div>
          <div class="sp-body">${opts.panelBody}</div>
          <div class="sp-foot">
            <div class="composer-box">
              <div class="composer-input"><span>${opts.placeholder || `Ask ${agentName}`}</span><span class="composer-send">↑ Send</span></div>
              <div class="chip-row">
                <span class="chip"><img src="${FACES[opts.agent]}" alt="">${agentName}</span>
                <span class="chip">${opts.agent === "codex" ? "GPT-5" : "Opus"}</span>
                <span class="chip">Auto</span>
                <span class="chip">Browser: ${mode}</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  </div>
</body></html>`;
}

const SCENES: Record<string, { width: number; height: number; html: string }> = {
  "screenshot-1-tabs": {
    width: 1280,
    height: 800,
    html: browserShell({
      headline: "Read, compare, and group open tabs with Claude Code or Codex",
      pill: "PRIVATE SELF-HOSTED THREAD",
      tabsHtml: `
        <span class="group-pill" style="background:#1A73E8">Latency audit</span>
        <div class="tab active"><span class="tab-dot" style="background:#1A73E8"></span>admin.tinyshop.dev/orders</div>
        <div class="tab"><span class="tab-dot" style="background:#1A73E8"></span>docs.tinyshop.dev/api/batching</div>
        <span class="group-pill" style="background:#188038">Release</span>
        <div class="tab"><span class="tab-dot" style="background:#188038"></span>github.com/acme/tinyshop/pull/418</div>
      `,
      url: "admin.tinyshop.dev/orders",
      pageHtml: `
        <span class="mono" style="font-size:12px;color:#1A73E8;font-weight:600">ORDERS · PRODUCTION TRACE</span>
        <h2>Order list endpoint timings</h2>
        <p>50 rows rendered in 4,120 ms. Each customer profile loads on a separate round-trip query after initial hydration.</p>
        <div class="card-grid">
          <div class="metric-card"><small>SQL queries / load</small><strong>214</strong></div>
          <div class="metric-card"><small>p95 render time</small><strong>4.12 s</strong></div>
          <div class="metric-card"><small>Batch endpoint limit</small><strong>100 IDs</strong></div>
          <div class="metric-card"><small>Projected p95</small><strong style="color:#16764D">0.58 s</strong></div>
        </div>
      `,
      threadTitle: "Why is the orders page slow?",
      agent: "claude",
      panelBody: `
        <div class="msg-user">Compare these two tabs and group my window by task.</div>
        <div class="msg-step">▣ Read admin.tinyshop.dev/orders</div>
        <div class="msg-step">▣ Read docs.tinyshop.dev/api/batching</div>
        <div class="msg-step">▣ Grouped 3 tabs into Latency audit and Release</div>
        <div class="msg-agent">
          <p><b>214 sequential lookups</b> run for 50 orders on <code>/orders</code>, while the batch endpoint accepts up to 100 customer IDs per request.</p>
          <p>Batching cuts p95 load time from <b>4.12 s to 0.58 s</b>. Patch is ready on branch <code>orders-batch-lookup</code>.</p>
        </div>
      `,
    }),
  },

  "screenshot-2-review-action": {
    width: 1280,
    height: 800,
    html: browserShell({
      headline: "Point to any element and review clicks or drafts before changes run",
      pill: "ATTENDED ACTION APPROVAL",
      tabsHtml: `
        <span class="group-pill" style="background:#188038">Release</span>
        <div class="tab active"><span class="tab-dot" style="background:#188038"></span>github.com/acme/tinyshop/pull/418</div>
        <div class="tab">admin.tinyshop.dev/orders</div>
      `,
      url: "github.com/acme/tinyshop/pull/418",
      pageHtml: `
        <span class="mono" style="font-size:12px;color:#188038;font-weight:600">PULL REQUEST #418 · OPEN</span>
        <h2>Batch customer lookups on the orders table</h2>
        <p>Replaces per-row customer fetches with one batched lookup for all visible order rows.</p>
        <div style="margin-top:8px;background:#FFF;border:2.5px solid #1A73E8;border-radius:12px;padding:16px;box-shadow:0 0 0 4px rgba(26,115,232,0.14)">
          <div style="display:flex;justify-content:space-between;margin-bottom:8px">
            <strong style="font-size:13px;color:#1A73E8">Selected target · Leave a review comment</strong>
            <span class="mono" style="font-size:11.5px;color:#6B7280">textarea#pull_request_review_body</span>
          </div>
          <div style="height:92px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:8px;padding:10px;font-size:13px;color:#64748B">
            Leave a comment…
          </div>
        </div>
      `,
      threadTitle: "Review PR #418 rollout notes",
      agent: "codex",
      panelBody: `
        <div class="msg-user">Draft a rollout checklist in the selected review box. Leave the comment unsent.</div>
        <div class="msg-step">⌖ Selected textarea "Leave a comment"</div>
        <div class="decision-card">
          <div class="decision-head"><strong>Fill</strong><span class="decision-site">github.com ↗</span></div>
          <div class="decision-target">Textbox · Leave a comment</div>
          <pre>Verified against staging trace:
- Queries per 50 orders dropped from 214 to 3
- Empty cart and >100-row pagination covered
Ready to merge once CI finishes.</pre>
          <div class="btn-row">
            <span class="btn-outline">Decline</span>
            <span class="btn-primary">Allow once</span>
          </div>
        </div>
      `,
    }),
  },

  "screenshot-3-screenshot-mask": {
    width: 1280,
    height: 800,
    html: browserShell({
      headline: "Inspect visible-tab screenshots with local masking over form fields",
      pill: "LOCAL FIELD & FRAME MASKING",
      tabsHtml: `
        <div class="tab active">metrics.tinyshop.dev/checkout</div>
        <div class="tab">admin.tinyshop.dev/orders</div>
      `,
      url: "metrics.tinyshop.dev/checkout",
      pageHtml: `
        <span class="mono" style="font-size:12px;color:#7C3AED;font-weight:600">CHECKOUT TELEMETRY</span>
        <h2>Drop-off spike at 14:20 UTC</h2>
        <svg viewBox="0 0 560 175" style="width:100%;height:165px;background:#FFF;border:1px solid #E2E5EC;border-radius:12px;padding:12px">
          <polyline fill="none" stroke="#16764D" stroke-width="3.5" points="10,42 95,40 180,45 265,38 335,128 420,132 530,52"/>
          <circle cx="335" cy="128" r="6" fill="#B72F1E"/>
          <text x="346" y="124" font-family="IBM Plex Mono, monospace" font-size="12" fill="#B72F1E">14:20 · -38%</text>
        </svg>
        <div class="card-grid">
          <div class="metric-card"><small>Filter token (editable input)</small><strong style="font-size:15px;font-family:monospace">sk_live_••••••••94a</strong></div>
          <div class="metric-card"><small>Embedded billing iframe</small><strong style="font-size:15px;color:#6B7280">pay.processor.example</strong></div>
        </div>
      `,
      threadTitle: "Inspect checkout drop-off chart",
      agent: "claude",
      panelBody: `
        <div class="msg-user">Where does conversion drop sharpest on this chart?</div>
        <div class="decision-card">
          <div class="decision-head"><strong>Screenshot</strong><span class="decision-site">https://metrics.tinyshop.dev</span></div>
          <div style="background:#FAF9F5;border:1px solid #D5C39D;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:8px">
            <div style="font-weight:700;font-size:11.5px;color:#161821">Drop-off spike at 14:20 UTC</div>
            <svg viewBox="0 0 280 70" style="width:100%;height:64px;background:#FFF;border:1px solid #E2E5EC;border-radius:5px">
              <polyline fill="none" stroke="#16764D" stroke-width="2.5" points="8,18 90,17 140,16 175,54 220,55 268,22"/>
              <circle cx="175" cy="54" r="4" fill="#B72F1E"/>
            </svg>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
              <div style="background:#374151;color:#F9FAFB;font:600 10px/1 'IBM Plex Mono',monospace;padding:9px 7px;border-radius:4px;text-align:center">MASKED INPUT</div>
              <div style="background:#374151;color:#F9FAFB;font:600 10px/1 'IBM Plex Mono',monospace;padding:9px 7px;border-radius:4px;text-align:center">MASKED FRAME</div>
            </div>
          </div>
          <div class="btn-row">
            <span class="btn-outline">Discard</span>
            <span class="btn-primary">Attach</span>
          </div>
        </div>
      `,
    }),
  },

  "screenshot-4-unattended": {
    width: 1280,
    height: 800,
    html: browserShell({
      headline: "Confirm bounded unattended runs scoped to listed tabs and budgets",
      pill: "10 MIN · 40 ACTIONS CAP",
      onBadge: true,
      browserMode: "Unattended",
      tabsHtml: `
        <span class="group-pill" style="background:#E37400">Audit scope</span>
        <div class="tab active"><span class="tab-dot" style="background:#E37400"></span>reports.tinyshop.dev/december</div>
        <div class="tab"><span class="tab-dot" style="background:#E37400"></span>reports.tinyshop.dev/summary</div>
      `,
      url: "reports.tinyshop.dev/december",
      pageHtml: `
        <span class="mono" style="font-size:12px;color:#E37400;font-weight:600">MONTHLY RECONCILIATION</span>
        <h2>December settlement batches</h2>
        <p>Unattended runs stay confined to the tabs confirmed at start. Opening an unlisted tab, leaving the origin, or submitting a form is blocked automatically.</p>
        <div class="card-grid">
          <div class="metric-card"><small>Confirmed tabs</small><strong>2 tabs</strong></div>
          <div class="metric-card"><small>Remaining budget</small><strong>9:42 · 37 actions</strong></div>
        </div>
        <div class="stop-pill"><i></i><span>Agentbook</span><b>Stop</b></div>
      `,
      threadTitle: "Summarize December settlement batches",
      agent: "claude",
      panelBody: `
        <div style="background:#FFFDF6;border:1.5px solid #252018;border-radius:999px;padding:7px 10px 7px 13px;display:flex;align-items:center;gap:8px;font-size:13px">
          <span>◔</span><strong>Unattended</strong><span class="mono" style="color:#544432">9:42</span>
          <span style="margin-left:auto;background:#252018;color:#FFFDF6;font:600 11.5px/1 'IBM Plex Mono',monospace;padding:6px 11px;border-radius:999px">■ Stop</span>
        </div>
        <div class="decision-card">
          <div class="decision-head"><strong>Run unattended</strong><span style="opacity:.6">×</span></div>
          <div style="background:#F6EFE0;border:1px solid #DFCFAF;border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:6px;font-size:12px">
            <div><b>Agent:</b> Claude @ orchard</div>
            <div><b>Tab 1:</b> https://reports.tinyshop.dev · December batches</div>
            <div><b>Tab 2:</b> https://reports.tinyshop.dev · Summary</div>
          </div>
          <div style="font-size:12px;line-height:1.45;color:#4D3D2A">
            Allow reading, navigation, disclosure clicks and empty text fields after the sidebar closes.
          </div>
          <div class="decision-head" style="margin-top:2px">
            <span class="mono" style="font-size:12px;font-weight:600">10 min · 40 actions</span>
            <span class="btn-primary">Run once</span>
          </div>
        </div>
      `,
    }),
  },

  "promo-small-440x280": {
    width: 440,
    height: 280,
    html: `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
      body {
        width: 440px; height: 280px; background: #FFD058; color: #191610;
        display: flex; flex-direction: column; justify-content: space-between; padding: 26px 28px;
        border: 3px solid #252018;
      }
      .top { display: flex; align-items: center; gap: 12px; }
      .top img { width: 46px; height: 46px; background: #FFFDF6; border: 2px solid #252018; border-radius: 12px; padding: 4px; }
      .word { font: 800 26px/1 "DM Sans", sans-serif; letter-spacing: -0.04em; }
      .tag { font: 600 11px/1 "IBM Plex Mono", monospace; background: #252018; color: #FFFDF6; padding: 5px 8px; border-radius: 5px; margin-left: auto; }
      h1 { margin: 0; font: 800 27px/1.12 "DM Sans", sans-serif; letter-spacing: -0.035em; }
      p { margin: 0; font-size: 14px; line-height: 1.4; color: #372921; font-weight: 500; }
    </style></head><body>
      <div class="top">
        <img src="/web/themes/art/slip.svg" alt="">
        <span class="word">agentbook</span>
        <span class="tag">CHROME</span>
      </div>
      <h1>Claude Code &amp; Codex in Chrome’s side panel.</h1>
      <p>Read and group tabs, mask screenshots locally, and approve every page write on your own hub.</p>
    </body></html>`,
  },

  "promo-marquee-1400x560": {
    width: 1400,
    height: 560,
    html: `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
      body {
        width: 1400px; height: 560px;
        background: radial-gradient(circle at 18% 22%, #FFE596 0%, #FFD058 55%, #F2BC38 100%);
        display: grid; grid-template-columns: 1.05fr 0.95fr; align-items: center; padding: 52px 68px; gap: 48px;
      }
      .left { display: flex; flex-direction: column; gap: 20px; }
      .brand { display: flex; align-items: center; gap: 14px; }
      .brand img { width: 58px; height: 58px; background: #FFFDF6; border: 2.5px solid #252018; border-radius: 15px; padding: 5px; }
      .brand span { font: 800 34px/1 "DM Sans", sans-serif; letter-spacing: -0.04em; color: #191610; }
      h1 { margin: 0; font: 800 54px/1.04 "DM Sans", sans-serif; letter-spacing: -0.04em; color: #191610; }
      p { margin: 0; font-size: 21px; line-height: 1.45; color: #372921; max-width: 590px; }
      .badges { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 4px; }
      .badges span { font: 600 13px/1 "IBM Plex Mono", monospace; background: #252018; color: #FFFDF6; padding: 9px 13px; border-radius: 999px; }
      .card {
        background: #FFFDF6; border: 2.5px solid #252018; border-radius: 16px; padding: 24px;
        box-shadow: 0 22px 54px rgba(37, 32, 24, 0.2); display: flex; flex-direction: column; gap: 14px;
      }
    </style></head><body>
      <div class="left">
        <div class="brand"><img src="/web/themes/art/slip.svg" alt=""><span>agentbook for Chrome</span></div>
        <h1>Steer your coding agents across your open tabs.</h1>
        <p>Pair Chrome with your self-hosted Agentbook hub. Compare tabs, organize tab groups, review masked screenshots, and approve page actions.</p>
        <div class="badges">
          <span>SELF-HOSTED HUB</span>
          <span>LOCAL INPUT MASKING</span>
          <span>PASSKEY PAIRING</span>
        </div>
      </div>
      <div class="card">
        <div class="sp-top" style="border:1px solid #DECAA0;border-radius:8px">
          <div class="sp-pick"><img src="${FACES.claude}" alt=""><span>Why is the orders page slow?</span></div>
        </div>
        <div class="msg-user">Compare my open tabs and draft a fix on orders-batch-lookup.</div>
        <div class="msg-step">▣ Read admin.tinyshop.dev/orders · 214 SQL queries</div>
        <div class="msg-step">▣ Grouped 3 tabs into Latency audit and Release</div>
        <div class="msg-agent">
          <p>Batching customer IDs cuts p95 load time from <b>4.12 s to 0.58 s</b>. Branch <code>orders-batch-lookup</code> is green and ready for review.</p>
        </div>
      </div>
    </body></html>`,
  },
};

function iconsPage(): string {
  return `<!doctype html><meta charset="utf-8"><script>
const SRC = ${JSON.stringify(SLIP_DATA_URI)};
const TILE = ${JSON.stringify(SLIP_TILE)};
const SIZES = [16, 32, 48, 128];

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function load(src) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error("Failed to load SVG"));
    img.src = src;
  });
}

(async () => {
  const img = await load(SRC);
  const big = new OffscreenCanvas(1024, 1024);
  const bctx = big.getContext("2d");
  roundRect(bctx, 0, 0, 1024, 1024, 224);
  bctx.clip();
  bctx.fillStyle = TILE;
  bctx.fillRect(0, 0, 1024, 1024);
  bctx.drawImage(img, 0, 0, 1024, 1024);

  const out = {};
  for (const s of SIZES) {
    let cur = big;
    while (cur.width > s * 2) {
      const half = new OffscreenCanvas(cur.width >> 1, cur.height >> 1);
      const hctx = half.getContext("2d");
      hctx.imageSmoothingQuality = "high";
      hctx.drawImage(cur, 0, 0, half.width, half.height);
      cur = half;
    }
    const c = document.createElement("canvas");
    c.width = c.height = s;
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, s, s);
    out["slip-" + s] = c.toDataURL("image/png").split(",")[1];
  }

  // Chrome Web Store 128x128 icon: 96x96 icon artwork centered with 16px transparent padding.
  const store = document.createElement("canvas");
  store.width = store.height = 128;
  const sctx = store.getContext("2d");
  sctx.imageSmoothingQuality = "high";
  sctx.shadowColor = "rgba(0, 0, 0, 0.18)";
  sctx.shadowBlur = 6;
  sctx.shadowOffsetY = 2;
  let cur96 = big;
  while (cur96.width > 192) {
    const half = new OffscreenCanvas(cur96.width >> 1, cur96.height >> 1);
    const hctx = half.getContext("2d");
    hctx.imageSmoothingQuality = "high";
    hctx.drawImage(cur96, 0, 0, half.width, half.height);
    cur96 = half;
  }
  sctx.drawImage(cur96, 16, 16, 96, 96);
  out["store-128"] = store.toDataURL("image/png").split(",")[1];
  window.__ICONS__ = out;
})();
</script>`;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url || "/", "http://127.0.0.1");
  if (u.pathname === "/icons") {
    res.writeHead(200, { "content-type": MIME[".html"] });
    return res.end(iconsPage());
  }
  if (u.pathname.startsWith("/scene/")) {
    const scene = SCENES[u.pathname.slice("/scene/".length)];
    if (!scene) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "content-type": MIME[".html"] });
    return res.end(scene.html);
  }
  if (u.pathname.startsWith("/web/")) {
    const file = path.resolve(ROOT, u.pathname.slice(1));
    if (file.startsWith(path.join(ROOT, "web") + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
      return res.end(fs.readFileSync(file));
    }
  }
  res.writeHead(404);
  res.end();
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-cws-assets-"));
const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--disable-features=MacAppCodeSignClone,OverlayScrollbar",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore" },
);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitEndpoint(): Promise<string> {
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(portFile)) {
      const [port, wsPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
      if (port && wsPath) return `ws://127.0.0.1:${port}${wsPath}`;
    }
    await sleep(100);
  }
  throw new Error("Timed out waiting for headless Chrome DevTools port.");
}

try {
  const ws = new WebSocket(await waitEndpoint());
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  let seq = 0;
  const pending = new Map<number, (msg: any) => void>();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const fn = pending.get(msg.id)!;
      pending.delete(msg.id);
      fn(msg);
    }
  });
  const cdp = (method: string, params: object = {}, sessionId?: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const { targetInfos } = await cdp("Target.getTargets");
  const pageTarget = targetInfos.find((t: any) => t.type === "page");
  const { sessionId } = await cdp("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
  await cdp("Page.enable", {}, sessionId);
  await cdp("Runtime.enable", {}, sessionId);

  const evalJs = async (expression: string) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "JS evaluation failed");
    return r.result.value;
  };

  fs.mkdirSync(EXT_ICONS, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });

  // 1. Render manifest icons (16, 32, 48, 128) + store-icon-128.png
  await cdp("Page.navigate", { url: `${base}/icons` }, sessionId);
  let icons: Record<string, string> | undefined;
  for (let i = 0; i < 60 && !icons; i++) {
    icons = await evalJs("window.__ICONS__");
    if (!icons) await sleep(100);
  }
  if (!icons) throw new Error("Failed to render Slip icons");

  for (const size of [16, 32, 48, 128]) {
    const buf = Buffer.from(icons[`slip-${size}`], "base64");
    const dest = path.join(EXT_ICONS, `slip-${size}.png`);
    fs.writeFileSync(dest, buf);
    console.log(`wrote ${path.relative(ROOT, dest)} (${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}, colorType=${buf[25]})`);
  }
  const storeIconBuf = Buffer.from(icons["store-128"], "base64");
  const storeIconPath = path.join(OUT, "store-icon-128.png");
  fs.writeFileSync(storeIconPath, storeIconBuf);
  console.log(`wrote ${path.relative(ROOT, storeIconPath)} (${storeIconBuf.readUInt32BE(16)}x${storeIconBuf.readUInt32BE(20)}, colorType=${storeIconBuf[25]})`);

  // 2. Render opaque 24-bit RGB screenshots & promotional tiles
  for (const [name, scene] of Object.entries(SCENES)) {
    await cdp(
      "Emulation.setDeviceMetricsOverride",
      { width: scene.width, height: scene.height, deviceScaleFactor: 1, mobile: false },
      sessionId,
    );
    await cdp("Page.navigate", { url: `${base}/scene/${name}` }, sessionId);
    for (let i = 0; i < 60; i++) {
      await sleep(80);
      const ready = await evalJs(
        `location.pathname === ${JSON.stringify(`/scene/${name}`)} && document.readyState === "complete"`,
      ).catch(() => false);
      if (ready) break;
    }
    await evalJs(`Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))])`).catch(() => {});
    await sleep(120);
    const { data } = await cdp(
      "Page.captureScreenshot",
      { format: "png", clip: { x: 0, y: 0, width: scene.width, height: scene.height, scale: 1 } },
      sessionId,
    );
    const rgbPng = pngToRgb24(Buffer.from(data, "base64"));
    const dest = path.join(OUT, `${name}.png`);
    fs.writeFileSync(dest, rgbPng);
    console.log(`wrote ${path.relative(ROOT, dest)} (${rgbPng.readUInt32BE(16)}x${rgbPng.readUInt32BE(20)}, colorType=${rgbPng[25]})`);
  }

  ws.close();
} finally {
  // Chrome writes to its profile until it's gone.
  const gone = new Promise((resolve) => chrome.once("exit", resolve));
  if (chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill("SIGTERM");
    await Promise.race([gone, sleep(5000)]);
  }
  server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
