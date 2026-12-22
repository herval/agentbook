#!/usr/bin/env node
// Renders Agentbook for Chrome's sized manifest icons (extension/icons/slip-{16,32,48,128}.png)
// and Chrome Web Store listing graphics (dist/chrome-web-store/):
//   - store-icon-128.png (128x128 RGBA: 96x96 rounded Slip tile with 16px transparent padding)
//   - promo-small-440x280.png (440x280 24-bit RGB, no alpha)
//   - promo-marquee-1400x560.png (1400x560 24-bit RGB, no alpha)
// The listing's screenshots are the extension itself: chrome-store-shots.ts.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pngToRgb24 } from "./png24.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_ICONS = path.join(ROOT, "extension", "icons");
const OUT = path.join(ROOT, "dist", "chrome-web-store");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!fs.existsSync(CHROME)) {
  throw new Error(`Chrome binary not found at ${CHROME}. Set CHROME=/path/to/chrome.`);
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

/* The thread on the marquee tile */
.sp-top {
  height: 44px; background: #FFFDF6; border-bottom: 1px dashed #D6C49E;
  display: flex; align-items: center; padding: 0 12px; gap: 8px;
}
.sp-pick {
  display: flex; align-items: center; gap: 7px; background: #F5EBD6; border: 1px solid #D5C39D;
  border-radius: 6px; padding: 5px 10px; font-weight: 700; font-size: 13px; color: #252018;
}
.sp-pick img { width: 16px; height: 16px; border-radius: 50%; }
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
`;

const SCENES: Record<string, { width: number; height: number; html: string }> = {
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
      <p>Read and group tabs, mask screenshots locally, and approve page actions on your own hub.</p>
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
        <div class="msg-step">▣ Read admin.tinyshop.example/orders · 214 SQL queries</div>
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
    // Chrome for Testing would wait for someone to answer macOS about its keychain.
    "--use-mock-keychain",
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
  for (let i = 0; i < 600; i++) {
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

  // 2. Render the opaque 24-bit RGB promotional tiles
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
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGKILL");
    await Promise.race([gone, sleep(2000)]);
  }
  server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
