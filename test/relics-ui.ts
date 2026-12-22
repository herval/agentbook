#!/usr/bin/env node
// Open Relics packages in a real browser (test/relics.ts has the rest): Import takes a .relic of a page, a doc or a
// dashboard and opens what it became, and each has its Download, on a phone too.
// Run: node test/relics-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { zipOf } from "../server/api/artifacts.ts";
import { png } from "./board-sample.ts";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("relics-ui", 7950, 20);
const example = (name: string): [string, Buffer][] => {
  const root = path.join(import.meta.dirname, "relics", name);
  return (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p))]);
};
try {
  const a = await t.openTab(t.cookie);
  // The computer's file picker, answering with this file.
  const importing = async (name: string, files: [string, Buffer][]) => {
    await a.go("#/artifacts");
    await until(() => a.js("!!document.querySelector('.at-menu button[aria-label=\"Import\"]')"));
    await a.js(`(() => {
      const made = (window.madeWith ||= document.createElement.bind(document));
      document.createElement = (tag, ...more) => {
        const e = made(tag, ...more);
        if (tag === "input") e.click = () => {
          const all = new DataTransfer();
          all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(zipOf(files, true).toString("base64"))}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}));
          e.files = all.files;
          window.accepts = e.accept;
          e.dispatchEvent(new Event("change"));
        };
        return e;
      };
    })()`);
    await a.click('.at-menu button[aria-label="Import"]');
    await a.click('[data-import="file"]');
    await until(() => a.js("location.hash !== '#/artifacts'"), 8000);
    return await a.js("({ at: location.hash, said: document.querySelector('.toast')?.textContent || '', accepts: window.accepts })");
  };
  const downloads = `[...document.querySelectorAll('.at-down [role="menuitem"]')].map((x) => [x.textContent, x.getAttribute("href")])`;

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
  check(JSON.stringify(await a.js(downloads)) === JSON.stringify([["Files (.zip)", `/api/pages/${id}/download`], ["Open Relics (.relic)", `/api/pages/${id}/download?as=relic`]]), "Download offers its files, or all of it", JSON.stringify(await a.js(downloads)));
  await a.shot("relic-download");

  const doc = await importing("plan.relic", example("doc"));
  check(/^#\/notes\/[0-9a-f-]{36}$/.test(doc.at) && doc.said === "Imported Launch plan.", "a doc's opens as a doc", JSON.stringify(doc));
  check(await until(() => a.js(`document.querySelector('a[aria-label="Download"]')?.getAttribute("href") === "/api/notes/${doc.at.split("/")[2]}/download"`), 4000), "which has a Download");
  await a.shot("relic-doc");
  const grid = await importing("health.relic", example("dashboard-grid"));
  check(/^#\/pages\/[0-9a-f-]{36}$/.test(grid.at) && grid.said === "Imported API health.", "a grid's as a dashboard", JSON.stringify(grid));
  check(await until(() => a.js(`document.querySelector('a[aria-label="Download"]')?.getAttribute("href") === "/api/pages/${grid.at.split("/")[2]}/download" && /99\\.95/.test(document.body.innerText)`), 4000), "with its widgets, and a Download");
  await a.shot("relic-dashboard");

  await a.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await a.go(`#/pages/${id}`);
  await until(() => a.js(`!!document.querySelector('button[aria-label="Download"]')`));
  await a.click('button[aria-label="Download"]');
  const box = await a.js(`(() => { const r = document.querySelector(".at-down .fb-menu").getBoundingClientRect(); return [r.left, r.right, innerWidth, document.documentElement.scrollWidth]; })()`);
  check(box[0] >= 0 && box[1] <= box[2] && box[3] <= box[2], "on a phone the menu fits", JSON.stringify(box));
  await a.shot("relic-download-phone");
  check(!t.errors.length, "nothing broke in the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
}
await t.end();
