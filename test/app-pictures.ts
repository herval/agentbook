#!/usr/bin/env node
// The picture on an artifact's card in Artifacts (server/api/app-pictures.ts), taken by a machine of its owner's in
// headless Chrome (cardPicture in plugin/cli/artifact-look.ts):
//   - what it opens on, light and dark, soon after it's made or changed, and for what's there already when its owner
//     opens Artifacts; another only when its files change, and the one before it until then.
//   - of slides, the first one, without the strip and buttons around it; of a whiteboard and a sheet, what's on them.
//   - for its owner alone, and none of one whose first screen shows nothing: its card has its emoji.
//   - the tab that takes it loads the artifact's own files and no other address.
// Run: node test/app-pictures.ts   (needs Chrome; AGENTBOOK_SHOT_DIR=<dir> keeps screenshots)

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { cardPicture } from "../plugin/cli/artifact-look.ts";
import { imageType } from "../plugin/shared/pictures.ts";
import { boardFiles, inBase64 } from "./board-sample.ts";
import { check, start, until } from "./harness-chrome.ts";
import { sheetFiles } from "./sheet-sample.ts";
import type { Json } from "./harness-types.ts";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const page = (words: string, color: string) => `<!doctype html><title>${words}</title><style>body{margin:0;font:700 72px system-ui;background:${color};color:#fff}html[data-theme=dark] body{background:#111}</style><h1>${words}</h1>`;

// ---------- the tab that takes it ----------
// A server that frames a page asking for things at another address, by a picture, a script's fetch and a redirect.
{
  const asked: string[] = [];
  const other = http.createServer((req, res) => (asked.push(String(req.url)), res.end("no")));
  await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
  const away = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const base = `/api/artifact/${"a".repeat(32)}/`;
  const own: string[] = [];
  const server = http.createServer((req, res) => {
    own.push(String(req.url));
    if (req.url === `${base}moved.png`) return void res.writeHead(302, { location: `${away}/redirected` }).end();
    if (req.url === `${base}style.css`) return void res.writeHead(200, { "content-type": "text/css" }).end("h1{color:teal}");
    res.writeHead(200, { "content-type": "text/html" });
    if (req.url?.startsWith(`${base}index.html?`)) return void res.end(`<iframe style="position:fixed;inset:0;width:100%;height:100%;border:0" src="inner.html"></iframe>`);
    res.end(`<link rel="stylesheet" href="style.css"><h1>Some words on the page</h1><img src="${away}/picture"><img src="moved.png"><img src="/api/elsewhere"><script>fetch("${away}/fetched").catch(() => {})</script>`);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const pic = await cardPicture(`http://127.0.0.1:${(server.address() as AddressInfo).port}${base}index.html`);
  check(pic && imageType(Buffer.from(pic.light, "base64")) === "image/jpeg" && imageType(Buffer.from(pic.dark, "base64")) === "image/jpeg", "a picture of it, light and dark");
  check(own.includes(`${base}style.css`) && own.every((u) => u.startsWith(base)), "its tab loads what's under the artifact's link, and nothing else there", own.join(" "));
  check(!asked.length, "nor any other address, by a picture, a script or a redirect", asked.join(" "));
  other.close();
  server.close();
}

// ---------- apps from before there were pictures ----------
// None is taken on a change here (an hour after), so it's their owner opening Artifacts that asks.
{
  const t = await start("app-pictures-old", 7660, 20, () => ({ AGENTBOOK_APP_PICTURES_MS: String(3600e3) }));
  await t.req("POST", "/api/procs/box-1/artifacts", { body: { title: "Old", files: { "index.html": b64(page("Here for years", "#333")) } } });
  const tab = await t.openTab();
  await tab.go("#/artifacts");
  check(await until(async () => (await tab.js("document.querySelector('.vz-pt-art > img')?.naturalWidth")) || null, 60e3), "opening Artifacts takes the ones that have none, and each shows up on the open list");
  await t.stop();
}

// ---------- the server ----------
const t = await start("app-pictures", 7640, 20, () => ({ AGENTBOOK_APP_PICTURES_MS: "300" }));
try {
  const row = async (id: string, cookie = t.cookie): Promise<Json | undefined> => (await t.req("GET", "/api/q/side", { cookie })).records?.[`page:${id}`];
  const shotOf = (id: string, not = "") => until(async () => ((s) => (s && s !== not ? (s as string) : null))((await row(id))?.shot), 60e3);
  const picture = async (id: string, query: string, cookie = t.cookie) => {
    const r = await fetch(`${t.URL}/api/pages/${id}/shot${query}`, { headers: { cookie } });
    return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
  };
  const write = async (body: object) => {
    const r = await t.req("POST", "/api/procs/box-1/artifacts", { body });
    if (r.status !== 200) throw new Error(`An app wasn't saved: ${r.text}`);
    return r;
  };

  const orders: string = (await write({ title: "Orders", files: { "index.html": b64(page("Orders this week", "#0a7")) } })).id;
  const empty: string = (await write({ title: "Empty", files: { "index.html": b64("<!doctype html><title>Empty</title>") } })).id;
  const first = await shotOf(orders);
  check(first, "a new app gets a picture on its own");
  const light = await picture(orders, `?theme=light&v=${first}`);
  const dark = await picture(orders, `?theme=dark&v=${first}`);
  check(light.status === 200 && imageType(light.buf) === "image/jpeg" && imageType(dark.buf) === "image/jpeg" && !light.buf.equals(dark.buf), "a JPEG for each theme", `${light.status} ${light.buf.length} ${dark.buf.length}`);
  check(/immutable/.test(light.headers.get("cache-control") || "") && (await picture(orders, "?theme=light&v=old")).headers.get("cache-control") === "no-store", "kept by the browser under its own version alone");

  const before = fs.readdirSync(path.join(t.HOME, "server", "app-pictures")).sort();
  check(before.length === 2 && before.every((n) => n.includes(first!)), "two files of it are kept, and none of an app with nothing on its first screen", before.join(" "));
  check((await row(empty)) && !(await row(empty))?.shot, "which has no picture on its row");

  await write({ artifact: orders, title: "Orders, all" });
  await write({ artifact: orders, files: { "index.html": b64(page("Orders this month", "#a30")) } });
  const second = await shotOf(orders, first!);
  check(second, "one whose files changed gets another", JSON.stringify(await row(orders)));
  const after = fs.readdirSync(path.join(t.HOME, "server", "app-pictures"));
  check(after.length === 2 && after.every((n) => n.includes(second!)), "in place of the one before", after.join(" "));

  // ---------- who sees it ----------
  const alice = (await t.req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie as string;
  await t.req("POST", "/api/people/oscar/contact", { cookie: alice, body: { act: "ask" } });
  await t.req("POST", "/api/people/alice/contact", { cookie: t.cookie, body: { act: "yes" } });
  await t.req("POST", `/api/pages/${orders}/contributors`, { cookie: t.cookie, body: { user: "alice" } });
  const hers = await until(() => row(orders, alice));
  check(hers && !hers.shot && (await picture(orders, "", alice)).status >= 400, "someone it's shared with sees the app, not the picture: it's drawn as its owner", JSON.stringify(hers));
  check((await fetch(`${t.URL}/api/pages/${orders}/shot`)).status === 401, "nor does anyone signed out");

  // ---------- on the page ----------
  const tab = await t.openTab();
  await tab.go("#/artifacts");
  const tiles = `[...document.querySelectorAll('.pg-tile')].map((t) => { const i = t.querySelector('.vz-pt-art > img'); return { title: t.querySelector('.ls-t b')?.textContent, src: i?.getAttribute('src') || '', drawn: i?.naturalWidth || 0, emoji: !!t.querySelector('.vz-pt-empty'), text: t.querySelector('.vz-pt-art')?.textContent } })`;
  const seen = (await until(async () => ((v: Json[]) => (v?.length === 2 && v.some((x) => x.drawn) ? v : null))(await tab.js(tiles)))) as Json[] | null;
  const card = seen?.find((x) => /^Orders/.test(x.title));
  check(card?.drawn === 960 && !card.emoji && card.src.includes(`theme=light&v=${second}`), "its card shows the picture", JSON.stringify(seen));
  check(seen?.find((x) => x.title === "Empty")?.emoji, "and the one with none its emoji", JSON.stringify(seen));
  await tab.shot("app-pictures");

  // ---------- slides, a whiteboard and a sheet ----------
  const harbour: string = (await write({ title: "Harbour", files: { "deck.json": b64(JSON.stringify({ title: "Harbour", order: ["one", "two"] })), "slides/one.html": b64('<section style="background:#b00020;color:#fff"><h1>Harbour plan</h1></section>'), "slides/two.html": b64('<section style="background:#003a8c;color:#fff"><h1>Costs</h1></section>') } })).id;
  for (const [title, files] of [["A board", inBase64(boardFiles())], ["A sheet", inBase64(sheetFiles())]] as const) {
    const r = await t.req("POST", "/api/pages/artifact", { cookie: t.cookie, body: { files, title } });
    if (!r.id) throw new Error(`${title} wasn't saved: ${r.text}`);
    check(await shotOf(r.id), `${title.toLowerCase()} gets a picture`);
  }
  const slide = await shotOf(harbour);
  // The colour at some places of a picture, as the browser draws it.
  const colors = await tab.js(`(async () => { const i = new Image(); i.src = "/api/pages/${harbour}/shot?theme=light&v=${slide}"; await i.decode(); const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext("2d"); x.drawImage(i, 0, 0); return [[8, 8], [0.5, 8], [8, 0.5], [0.97, 0.97]].map(([a, b]) => [...x.getImageData(a < 1 ? a * c.width : a, b < 1 ? b * c.height : b, 1, 1).data].slice(0, 3)); })()`);
  check(slide && colors?.length === 4 && colors.every(([r, g, b]: number[]) => r > 150 && g < 30 && b < 60), "slides' is the first slide, edge to edge", JSON.stringify(colors));
  await tab.go("#/artifacts");
  await until(async () => (await tab.js(`(${tiles}).filter((x) => x.drawn).length >= 4`)) || null);
  await tab.shot("app-pictures-types");
  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/artifacts?type=page");
  check(await until(async () => (await phone.js(`(${tiles}).some((x) => x.drawn) && document.documentElement.scrollWidth <= innerWidth`)) || null), "on a phone too");
  await phone.shot("app-pictures-phone");

  await write({ title: "Late", files: { "index.html": b64(page("Late to the list", "#509")) } });
  check(await until(async () => (await phone.js(`(${tiles}).find((x) => x.title === 'Late')?.drawn`)) || null, 60e3), "one made while the list is open shows up on it with its picture");
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  // Said before end() exits: thrown past it, the test would pass.
  check(false, "the test ran to its end", String((e as Error).stack));
} finally {
  await t.end();
}
