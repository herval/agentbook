#!/usr/bin/env node
// Open Relics in a browser: preview a package locally, then import and download a page, doc or dashboard.
// Run: node test/relics-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { png } from "./board-sample.ts";
import { check, start, until } from "./harness-chrome.ts";
import { zipOf } from "./harness-zip.ts";

const t = await start("relics-ui", 7950, 20);
const example = (name: string): [string, Buffer][] => {
  const root = path.join(import.meta.dirname, "relics", name);
  return (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p))]);
};
try {
  const a = await t.openTab(t.cookie);
  // The computer's file picker, answering with this file.
  const pick = async (action: "file" | "preview", name: string, files: [string, Buffer][]) => {
    await until(() => a.js("!!document.querySelector('.at-menu button[aria-label=\"Import\"]')"));
    await a.js(`(() => {
      const made = (window.madeWith ||= document.createElement.bind(document));
      document.createElement = (tag, ...more) => {
        const e = made(tag, ...more);
        if (tag === "input") e.click = () => {
          document.createElement = made;
          const all = new DataTransfer();
          all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(zipOf(Object.fromEntries(files)).toString("base64"))}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}));
          e.files = all.files;
          window.accepts = e.accept;
          e.dispatchEvent(new Event("change"));
        };
        return e;
      };
    })()`);
    await a.click('.at-menu button[aria-label="Import"]');
    await a.click(`[data-import="${action}"]`);
  };
  const importing = async (name: string, files: [string, Buffer][]) => {
    await a.go("#/artifacts");
    await pick("file", name, files);
    await until(() => a.js("location.hash !== '#/artifacts'"), 8000);
    return await a.js("({ at: location.hash, said: document.querySelector('.toast')?.textContent || '', accepts: window.accepts })");
  };
  const downloads = `[...document.querySelectorAll('.at-down [role="menuitem"]')].map((x) => [x.textContent, x.getAttribute("href")])`;
  // A doc, and a dashboard of widgets: one HTML file, or a package.
  const two = (at: string) => [["HTML (.html)", `${at}?as=html`], ["Open Relics (.relic)", `${at}?as=relic`]];

  // An unimported file can supply static content and its own assets. No script, host bridge or connector runs.
  await a.go("#/artifacts");
  const preview = `document.querySelector('[data-relic-preview]')?.shadowRoot`;
  const resources = `performance.getEntriesByType('resource').map(r => new URL(r.name).pathname)`;
  check(await a.js(`!${resources}.includes('/relic/relic.js')`), "the reader stays out of the initial page load");
  const examples = [
    ["page", "s.querySelector('.or-page .or-shadow')?.shadowRoot?.querySelector('#sample')?.naturalWidth === 40"],
    ["dashboard-html", "s.querySelector('.or-page .or-shadow')?.shadowRoot?.textContent.includes('Signups')"],
    ["dashboard-grid", "s.querySelector('.or-dashboard')?.textContent.includes('99.95') && s.textContent.includes('GET /cart')"],
    ["canvas", "s.querySelectorAll('.or-canvas .or-screen').length === 2"],
    ["slides", "s.querySelector('.or-deck .or-shadow')?.shadowRoot?.textContent.includes('Three bets')"],
    ["whiteboard", "s.querySelector('.or-board')?.textContent.includes('continue')"],
    ["doc", "s.querySelector('.or-doc')?.textContent.includes('Write the spec') && !!s.querySelector('.or-doc math[display=block]')"],
    ["sheet", "s.querySelector('.or-sheet')?.textContent.includes('4,320')"],
  ];
  for (const [name, drawn] of examples) {
    const files = example(name);
    if (name === "page") {
      const html = files.find(([p]) => p === "index.html")!;
      html[1] = Buffer.from(html[1].toString().replace("</body>", '<img id="sample" src="/_blob/photo"><img src="/preview-missing.png"><script>window.packageRan = true</script></body>'));
      files.push(["_blob/photo.png", png(40, 30, [200, 60, 20])]);
    }
    if (name === "sheet") {
      await a.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    }
    await pick("preview", `${name}.relic`, files);
    const ready = await until(() => a.js(`(() => { const s = ${preview}; return s && (${drawn}); })()`), 5000);
    check(ready, `preview renders ${name} from a local archive`, String(await a.js(`${preview}?.textContent.slice(0, 180) || document.querySelector('dialog[open], .toast')?.innerText`)));
    if (name === "sheet") {
      await a.js(`${preview}?.querySelector('[aria-label="Show formula E4"]')?.click()`);
      check(await until(() => a.js(`${preview}?.querySelector('.or-formula')?.textContent.includes('SUM(E2:E3)')`), 2000), "the phone reader can inspect a saved formula");
      check(await a.js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('dialog[open]')?.scrollWidth <= innerWidth`), "the preview fits a phone");
      check(await a.js(`document.querySelector('dialog[open] .viewer-t')?.textContent === 'sheet.relic'`), "an untitled package shows the filename");
    }
    await a.shot(`relic-preview-${name}`);
    if (name === "canvas") {
      await a.js(`${preview}?.querySelector('[aria-label="Open Cart"]')?.click()`);
      check(await until(() => a.js(`${preview}?.querySelector('.or-tools strong')?.textContent === 'Cart'`), 2000), "a screen opens inside the preview");
    }
    if (name === "slides") {
      await a.js(`${preview}?.querySelector('[aria-label="Next step"]')?.click()`);
      check(await until(() => a.js(`${preview}?.querySelector('.or-deck .or-shadow')?.shadowRoot?.textContent.includes('Ship sheets')`), 2000), "the preview advances to the next slide");
    }
    await a.click('dialog[open] button[aria-label="Close"]');
    await until(() => a.js(`!document.querySelector('[data-relic-preview]')`), 2000);
  }
  check(await a.js(`location.hash === '#/artifacts' && !window.packageRan && !${resources}.some(p => p === '/preview-missing.png' || p === '/api/pages/artifact' || p.endsWith('/panels') || p.endsWith('/use'))`), "preview never runs a script, fetches a missing image, uploads the archive or requests private data");
  await a.cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await a.cdp("Emulation.setEmulatedMedia", { features: [] });
  await pick("preview", "incomplete.relic", example("canvas").filter(([p]) => p !== "screens/pay.html"));
  check(await until(() => a.js(`document.querySelector('.toast')?.textContent.includes('screens/pay.html') && !${preview}`), 2000), "preview rejects a package with a missing screen");

  // A page, with a picture someone put in it where it came from, and what was said on it.
  const files = example("page").map(([p, b]): [string, Buffer] => (p === "index.html" ? [p, Buffer.from(b.toString().replace("</body>", '<img id="pic" src="/_blob/pic1"></body>'))] : [p, b]));
  const poll = await importing("lunch.relic", [...files, ["_blob/pic1.png", png(40, 30, [200, 60, 20])], ["comments.json", Buffer.from(JSON.stringify([{ id: "x1", on: { kind: "text", ref: "index.html", quote: "Where do we eat" }, by: "ana@x", name: "Ana", at: "2026-05-04T10:00:00Z", text: "Not tacos again" }]))]]);
  check(/^#\/pages\/[0-9a-f-]{36}$/.test(poll.at) && poll.said === "Imported Lunch poll." && /\.relic/.test(poll.accepts), "Import takes a .relic, and opens the page it became", JSON.stringify(poll));
  const f = await t.frame(/\/api\/artifact\//);
  check(await until(() => f.js(`/Where do we eat on Friday/.test(document.body.innerText)`), 6000), "which draws its starting rows", String(await f.js("document.body.innerText.slice(0, 300)")));
  check(await until(() => f.js(`document.getElementById("pic")?.naturalWidth === 40`), 4000), "and the picture it came with");
  const press = await until(() => f.js(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /Ramen/.test(x.textContent)); if (!b) return null; b.click(); return true; })()`), 3000);
  const id = poll.at.split("/")[2];
  const votes = async () => Object.keys((await t.req("POST", `/api/pages/${id}/use`, { cookie: t.cookie, body: { op: "db.query", args: { path: "votes" } } })).value?.rows || {}).length;
  check(press && (await until(async () => (await votes()) === 1, 4000)), "a vote in it is kept", String(await votes()));
  await a.js(`[...document.querySelectorAll("button, a")].find((x) => /^Comments/.test(x.textContent)).click()`);
  await until(() => a.js("!!document.querySelector('.cc')"), 3000);
  check(/Ana/.test(String(await a.js("document.body.innerText"))) && /Not tacos again/.test(String(await a.js("document.body.innerText"))) && (await a.js(`[...document.querySelectorAll(".cc-q")].map((x) => x.textContent).join()`)) === "Where do we eat", "what Ana said there is a comment, with the words it was on");
  await a.click('button[aria-label="Download"]');
  check(JSON.stringify(await a.js(downloads)) === JSON.stringify([["HTML (.html)", `/api/pages/${id}/download?as=html`], ["Files (.zip)", `/api/pages/${id}/download`], ["Open Relics (.relic)", `/api/pages/${id}/download?as=relic`]]), "Download offers one HTML file, its files, or all of it", JSON.stringify(await a.js(downloads)));
  await a.shot("relic-download");

  await a.go("#/artifacts");
  await pick("preview", "plan.relic", example("doc"));
  await until(() => a.js(`!!${preview}?.querySelector('.or-doc')`));
  await a.click('dialog[open] button.btn');
  await until(() => a.js("location.hash !== '#/artifacts'"), 8000);
  const doc = await a.js("({ at: location.hash, said: document.querySelector('.toast')?.textContent || '' })");
  check(/^#\/notes\/[0-9a-f-]{36}$/.test(doc.at) && doc.said === "Imported Launch plan.", "a doc's opens as a doc", JSON.stringify(doc));
  check(await until(() => a.js(`!!document.querySelector('button[aria-label="Download"]')`), 4000) && (await a.click('button[aria-label="Download"]'), JSON.stringify(await a.js(downloads)) === JSON.stringify(two(`/api/notes/${doc.at.split("/")[2]}/download`))), "which downloads as one HTML file or a package", JSON.stringify(await a.js(downloads)));
  await a.shot("relic-doc");
  const grid = await importing("health.relic", example("dashboard-grid"));
  check(/^#\/pages\/[0-9a-f-]{36}$/.test(grid.at) && grid.said === "Imported API health.", "a grid's as a dashboard", JSON.stringify(grid));
  check(await until(() => a.js("/99\\.95/.test(document.body.innerText)"), 4000) && (await a.click('button[aria-label="Download"]'), JSON.stringify(await a.js(downloads)) === JSON.stringify(two(`/api/pages/${grid.at.split("/")[2]}/download`))), "with its widgets, and the same Download", JSON.stringify(await a.js(downloads)));
  await a.shot("relic-dashboard");

  await a.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  for (const [at, shot] of [[`#/pages/${id}`, "relic-download-phone"], [doc.at, "relic-doc-phone"]]) {
    await a.go(at);
    await until(() => a.js(`!!document.querySelector('button[aria-label="Download"]')`));
    await a.click('button[aria-label="Download"]');
    const box = await a.js(`(() => { const r = document.querySelector(".at-down .fb-menu").getBoundingClientRect(); return [r.left, r.right, innerWidth, document.documentElement.scrollWidth]; })()`);
    await a.shot(shot);
    check(box[0] >= 0 && box[1] <= box[2] && box[3] <= box[2], `on a phone the menu fits (${at.split("/")[1]})`, JSON.stringify(box));
  }
  check(!t.errors.length, "nothing broke in the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
}
await t.end();
