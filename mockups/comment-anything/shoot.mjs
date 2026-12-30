#!/usr/bin/env node
// node mockups/comment-anything/shoot.mjs: cart-phone.png, the picture that gets commented on, from shop.js. It takes Chrome.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comment-anything-"));
const file = (p) => pathToFileURL(path.join(WEB, p)).href;
fs.writeFileSync(path.join(dir, "i.html"), `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Geist; src: url(${file("fonts/Geist-Variable.woff2")}); font-weight: 100 900; }
@font-face { font-family: "Space Grotesk"; src: url(${file("themes/fonts/space-grotesk-latin-wght-normal.woff2")}); font-weight: 300 700; }
body { display: flex; justify-content: center; gap: 56px; width: 1040px; height: 920px; margin: 0; padding: 34px 0 0; box-sizing: border-box; background: #dfe3e8; overflow: hidden; font: 650 19px Geist; color: #20242b; }
figure { width: 375px; margin: 0; } figcaption { margin: 0 0 12px; } .s { height: 860px; overflow: hidden; border-radius: 26px; border: 7px solid #15181d; background: #fff; }
</style><body><script>${fs.readFileSync(path.join(HERE, "shop.js"), "utf8")}
for (const [n, low] of [["A", false], ["B", true]]) { const f = document.createElement("figure"); f.innerHTML = "<figcaption>" + n + "</figcaption><div class=s><div></div></div>"; document.body.append(f); f.querySelector(".s > div").attachShadow({ mode: "open" }).innerHTML = SHOP.html(low); }
</script>`);
const chrome = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
spawnSync(chrome, ["--headless=new", "--use-mock-keychain", "--no-first-run", `--user-data-dir=${path.join(dir, "p")}`, "--allow-file-access-from-files", "--hide-scrollbars", "--force-device-scale-factor=1.5", "--window-size=1040,920", "--virtual-time-budget=2000", `--screenshot=${path.join(HERE, "cart-phone.png")}`, pathToFileURL(path.join(dir, "i.html")).href], { stdio: "ignore", timeout: 60e3 });
fs.rmSync(dir, { recursive: true, force: true });
