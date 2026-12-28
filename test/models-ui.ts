#!/usr/bin/env node
// 3D models in the app, in a real browser (web/model/; test/models.ts has the rest): New asks an agent for one, Import takes
// a .glb and a .relic, its page draws the parts and the scene (with the pictures inside the .glb), a size changes a part,
// it follows the app's theme, a link in one of its tabs opens, it fits a phone, and one HTML file of it opens from a disk.
// Run: node test/models-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures, AGENTBOOK_TEST_NO_GPU=1 draws as CI does)

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SHOT_DIR, check, sleep, start, until } from "./harness-chrome.ts";
import { png } from "./board-sample.ts";
import { zipOf } from "./harness-zip.ts";
import { PENCIL_BOX, glb, modelFiles } from "./model-sample.ts";

// Without a graphics card (CI's machines) Chrome draws WebGL in software only when it's told it may.
const SOFTWARE = ["--enable-unsafe-swiftshader"];
const t = await start("models-ui", 7965, 14, (home) => {
  const [fake, config] = ["fake", "claude"].map((x) => path.join(home, x));
  for (const x of [fake, config]) fs.mkdirSync(x, { recursive: true });
  return { AGENTBOOK_APP_PICTURES_MS: "300", FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: config };
}, undefined, [...SOFTWARE, ...(process.env.AGENTBOOK_TEST_NO_GPU ? ["--disable-gpu"] : [])]);
// The share of a canvas's middle that isn't one flat color, and its average color: whether something is drawn there. A
// canvas is empty again once it's on the screen, so each try asks for the scene's drawing again and reads right after that.
// Asked for outside a frame: from inside one, every read came just before the redraw and saw nothing, for as long as the
// scene kept drawing.
const LOOK = (canvas: string) => `new Promise((done) => {
  const c = document.querySelector(${JSON.stringify(canvas)});
  if (!c || !c.width) return done(null);
  let tries = 0;
  const look = () => {
    c.dispatchEvent(new WheelEvent("wheel", { deltaY: 0.001, bubbles: true, cancelable: true }));
    requestAnimationFrame(() => {
      const s = document.createElement("canvas");
      s.width = 64; s.height = 48;
      const x = s.getContext("2d");
      x.drawImage(c, 0, 0, 64, 48);
      const d = x.getImageData(16, 12, 32, 24).data, seen = new Set(), sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) { seen.add([d[i] >> 4, d[i + 1] >> 4, d[i + 2] >> 4, d[i + 3] >> 7].join()); for (const k of [0, 1, 2]) sum[k] += d[i + k] / (d.length / 4); }
      if (seen.size < 3 && ++tries < 40) return setTimeout(look, 20);
      done({ colors: seen.size, mean: sum.map(Math.round) });
    });
  };
  look();
})`;
type Seen = { colors: number; mean: number[] };
// Long, as CI draws in software on a busy machine; it goes on as soon as the picture is there.
const drawn = (js: (x: string) => Promise<unknown>, canvas: string) => until(async () => ((x) => (x && x.colors > 2 ? x : null))((await js(LOOK(canvas))) as Seen | null), 90000);
try {
  const a = await t.openTab(t.cookie);
  await a.go("#/artifacts");
  await a.click(".at-new button");
  await until(() => a.js(`!!document.querySelector('[data-new="3D model"]')`));
  check((await a.js(`document.querySelector('[data-new="3D model"]').textContent`)) === "3D model", "New has a 3D model");
  await a.shot("model-new-menu");
  await a.click('[data-new="3D model"]');
  const box = await until(() => a.js(`document.querySelector(".ls-page .compose ab-box")?.getAttribute("data-ph")`));
  check(/What should the 3D model be\?/.test(String(box)), "which asks what", String(box));
  await a.js(`(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/launch") && (window.launched = JSON.parse(o.body).prompt), f(u, o)); document.querySelector(".ls-page .compose ab-box").focus(); })()`);
  await a.type("A box for 24 pencils");
  await a.js(`[...document.querySelectorAll(".ls-page .compose button")].find((b) => /^Start/.test(b.textContent)).click()`);
  const asked = await until(() => a.js("window.launched || null"), 8000);
  check(/Make a 3D model[^]*topic 3d, first[^]*A box for 24 pencils/.test(String(asked)), "and an agent is asked for it, by the guide's topic", String(asked));
  const toast = await until(() => a.js(`document.querySelector(".toast")?.textContent || ""`), 8000);
  check(/started on the 3D model/.test(String(toast)), "and the toast says so", String(toast));

  // The computer's file picker, answering with this file.
  const bring = async (name: string, bytes: Buffer, by = "file") => {
    await a.go("#/artifacts");
    await until(() => a.js(`!!document.querySelector('.at-menu button[aria-label="Import"]')`));
    await a.js(`(() => {
      const made = (window.madeBefore ||= document.createElement.bind(document));
      document.createElement = (tag, ...more) => {
        const e = made(tag, ...more);
        if (tag === "input") e.click = () => {
          const all = new DataTransfer();
          all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(bytes.toString("base64"))}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}));
          e.files = all.files;
          e.dispatchEvent(new Event("change"));
        };
        return e;
      };
    })()`);
    await a.click('.at-menu button[aria-label="Import"]');
    await a.click(`[data-import="${by}"]`);
  };
  const opened = async (not: string[] = []) => {
    await until(() => a.js("location.hash.startsWith('#/pages/')"), 8000);
    return (await t.frame(/\/api\/artifact\/[0-9a-f]+\/index\.html/, not))!;
  };
  await bring("film.blend", Buffer.from("BLENDER"));
  const blend = await until(() => a.js(`[...document.querySelectorAll(".toast")].map((x) => x.textContent).find((x) => /blend/.test(x)) || null`), 6000);
  check(blend === "film.blend opens only in Blender. Export a .glb there: File, Export, glTF 2.0.", "a .blend says what to export", String(blend));

  // Preview .relic, whose reader has no 3D: the model's picture, or that there's none.
  const preview = async (files: Record<string, Buffer>) => {
    await bring("box.relic", zipOf(files), "preview");
    const seen = await until(() => a.js(`(() => { const v = document.querySelector(".viewer-text"), i = v?.querySelector("img"); return v && !/Loading/.test(v.textContent) && (!i || i.naturalWidth) ? { said: v.textContent, wide: i?.naturalWidth || 0 } : null; })()`), 8000);
    await a.click('.viewer button[aria-label="Close"]');
    return seen;
  };
  const [plain, pictured] = [await preview(modelFiles()), await preview({ ...modelFiles({ ...PENCIL_BOX, poster: "poster.png" }), "poster.png": png(40, 30, [40, 120, 90]) })];
  check(plain?.said === "No preview for 3D models." && pictured?.wide === 40 && !pictured.said, "Preview .relic shows a model's picture, or says there's none", JSON.stringify([plain, pictured]));

  /* A .glb by itself. */
  await bring("pencil_box.glb", glb());
  const g = await opened();
  const came = await a.js("({ said: [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | '), tabs: [...document.querySelectorAll('nav.tabs a')].map((x) => x.textContent).join() })");
  check(/Imported pencil box\./.test(came.said) && /^3D model,/.test(came.tabs), "Import takes a .glb, and opens it", JSON.stringify(came));
  const alone = await drawn(g.js, ".sv canvas");
  check(alone, "and its scene is drawn", JSON.stringify(alone));
  check((await g.js(`[...document.querySelectorAll(".sv-bar button")].map((b) => b.textContent.trim()).join()`)) === "Front,Side,Open", "with its cameras to look from, and its animation");
  await a.shot("model-glb");

  /* One with parts and a scene. */
  await bring("pencil-box.relic", zipOf(modelFiles()));
  await until(() => a.js("location.hash.startsWith('#/pages/')"), 8000);
  const f = await opened([g.id]);
  const BOX = String(await a.js("location.hash")).split("/").pop();
  const parts = await drawn(f.js, ".mv > canvas");
  check(parts, "a package's parts are drawn", JSON.stringify(parts));
  const says = await f.js(`({ tabs: [...document.querySelectorAll(".mv header nav button")].map((b) => b.textContent).join(), h1: getComputedStyle(document.querySelector(".mv h1")).display, parts: [...document.querySelectorAll(".mv-parts li b")].map((b) => b.textContent).join() })`);
  check(says.tabs === "Model,Scene,Fit,Build" && says.parts === "Box,Lid" && says.h1 === "none", "with its tabs and its parts, and its title only where agentbook has it", JSON.stringify(says));
  await a.shot("model-parts");

  // A size: Manifold makes the part again.
  await f.js(`document.querySelector(".mv-parts li button").click()`);
  const size = () => f.js(`document.querySelector(".mv-parts dl")?.textContent || ""`);
  const was = await size();
  await f.js(`(() => { const i = document.querySelector("input[data-param=width]"); i.value = 120; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const now = await until(async () => ((x) => (/120/.test(x) ? x : null))(String(await size())), 15000);
  check(/80 × 30 × 20/.test(was) && /120 × 30 × 20/.test(String(now)), "a size changes the part it's for", `${was} then ${now || (await size())}`);

  await f.js(`document.querySelector('[data-tab="scene"]').click()`);
  const scene = await drawn(f.js, ".sv canvas");
  // The painted picture inside the .glb is orange: without it, the box would be white.
  check(!!scene && scene.mean[0] > scene.mean[2] + 25, "its scene is drawn, with the picture inside the .glb on it", JSON.stringify(scene));
  await a.shot("model-scene");

  // A page of its own in a tab, whose link opens as any artifact's does.
  await f.js(`document.querySelector('[data-tab="tab:fit"]').click()`);
  check(await until(() => f.js(`(() => { const i = document.querySelector(".mv-page iframe"); return i && /tabs\\/fit\\.html\\?theme=light/.test(i.src); })()`), 5000), "a tab opens its page, in the theme the app is in");
  await sleep(500);
  await a.shot("model-tab");

  await f.js(`document.querySelector('[data-tab="build"]').click()`);
  check(/Print both/.test(await f.js(`document.querySelector(".mv-side").textContent`)), "and its steps are there");
  await f.js(`document.querySelector('[data-tab="model"]').click()`);
  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  check(await until(async () => (await f.js(`getComputedStyle(document.querySelector(".mv")).backgroundColor`)) === "rgb(22, 28, 33)", 5000), "it follows the app's theme", String(await f.js(`getComputedStyle(document.querySelector(".mv")).backgroundColor`)));
  await sleep(500);
  await a.shot("model-dark");
  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  const errors = await f.js(`document.querySelector("#model > p")?.textContent || ""`);
  check(!errors, "nothing went wrong in it", String(errors));

  // A phone.
  await a.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(900);
  const phone = await f.js(`({ wide: document.documentElement.scrollWidth, at: innerWidth, side: Math.round(document.querySelector(".mv-side").getBoundingClientRect().width) })`);
  check(phone.wide <= phone.at && phone.side === phone.at, "on a phone it fits, with its parts below", JSON.stringify(phone));
  await a.shot("model-phone");
  await f.js(`document.querySelector('[data-tab="scene"]').click()`);
  await sleep(600);
  await a.shot("model-phone-scene");
  await a.cdp("Emulation.clearDeviceMetricsOverride");

  await a.go("#/artifacts?type=3D model");
  const list = await until(() => a.js(`(() => { const c = document.querySelector(".pg-tile"); return c && { h: document.querySelector("h1").textContent, type: c.querySelector(".at-type")?.textContent, n: document.querySelectorAll(".pg-tile").length }; })()`));
  check(list?.h === "3D models" && list.type === "3D model" && list.n === 2, "Artifacts lists them under their own type", JSON.stringify(list));
  check(await until(() => a.js(`document.querySelectorAll(".pg-tile img").length === 2 && [...document.querySelectorAll(".pg-tile img")].every((i) => i.naturalWidth)`), 40000), "with a picture of each");
  await a.shot("model-list");

  /* One HTML file, from a disk, with no network. */
  const html = await (await fetch(`${t.URL}/api/pages/${BOX}/download?as=html`, { headers: { cookie: t.cookie } })).text();
  const file = path.join(SHOT_DIR || t.HOME, "pencil-box.html");
  fs.writeFileSync(file, html);
  await a.cdp("Network.enable");
  await a.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await a.cdp("Page.navigate", { url: String(pathToFileURL(file)) });
  const js = (x: string) => Promise.race([a.js(x), sleep(4000)]);
  await until(() => js("location.protocol === 'file:' && !!document.querySelector('[data-tab=scene]')"), 15000);
  await js(`document.querySelector('[data-tab="scene"]').click()`);
  const home = await drawn(js, ".sv canvas");
  check(!!home && home.mean[0] > home.mean[2] + 25, "one HTML file of it opens from a disk, scene and all", JSON.stringify(home));
  await a.shot("model-alone");
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
}
await t.end();
