#!/usr/bin/env node
// Import from ChatGPT as a person does it (web/components/artifacts/FromChatGPT.tsx), in a real browser, with a stand-in
// for Codex that has a ChatGPT in it (fake-codex-cli.ts): Artifacts' Import, what there is to pick from, a page that
// comes in and opens as a doc with its figure as it was set, a site handed to an agent, one by its link, and on a phone.
// Run: node test/chatgpt-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness.ts";
import { zipOf } from "./harness-zip.ts";
import { pptxParts } from "./pptx-sample.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const id = (n: number) => `page_${String(n).padStart(32, "0")}`;
let n = 0;
const md = (markdown: string, metadata: object = {}) => ({ id: `b${++n}`, kind: "markdown", markdown, metadata });
// A figure as ChatGPT makes one: only the inside of a page, with its names for colours and its place to keep things.
const FIGURE = `<div id="plan" class="card"><label class="form-label" for="years">Years</label><input id="years" class="form-range" type="range" min="1" max="30"><p class="viz-stat-value" id="total" style="color:var(--viz-series-1)"></p></div>
<script>{ const el = document.getElementById("years"); const draw = () => { const y = window.openai.widgetState?.years ?? 5; el.value = y; document.getElementById("total").textContent = "$" + (y * 1200).toLocaleString("en-US"); }; el.addEventListener("input", () => { window.openai.setWidgetState({ years: Number(el.value) }); draw(); }); window.addEventListener("openai:set_globals", draw); draw(); }</script>`;
let world = "";
const t = await start("chatgpt-ui", 5310, 10, (HOME) => {
  const put = (p: string, text: string) => (fs.mkdirSync(path.dirname(path.join(HOME, p)), { recursive: true }), fs.writeFileSync(path.join(HOME, p), text));
  put("work/flat/.openai/hosting.json", JSON.stringify({ project_id: "s_flat", static: { directory: "dist" } }));
  put("work/flat/dist/index.html", '<!doctype html><title>Tide table</title><script src="/app.js" defer></script><h1>Tides</h1>');
  put("work/flat/dist/app.js", 'document.querySelector("h1").textContent = "Tides today";');
  put("work/srv/.openai/hosting.json", JSON.stringify({ project_id: "s_srv" }));
  world = path.join(HOME, "chatgpt.json");
  fs.writeFileSync(world, JSON.stringify({
    spaces: [{ id: "sp", name: "Harbour team" }],
    pages: [
      { id: id(1), title: "Savings guide", symbol: { kind: "emoji", value: "💰" }, updated: new Date(Date.now() - 3 * 3600e3).toISOString(), blocks: [md("## The idea"), md("> [!CALLOUT] ⚠️\n>\n> Rates move every month.\n>\n> - Check them first"), md("![How it grows](visualize:file_f)", { visualization_state: { file_id: "file_f", state: { years: 12 } } }), md("| Plan | Rate |\n| - | -: |\n| Basic | 2% |\n| Plus | 4% |", { tableWidths: [[220, 120]] }), md("```codex-prompt\nCheck the rates again\n```"), md('![](video:library-file:fde1_v "Walkthrough.mp4")')], refs: { "visualize:file_f": { type: "text/html", text: FIGURE } }, threads: [{ id: "c", state: "open", createdAt: "2026-12-09T10:00:00Z", selectionContext: { status: "attached", text: "Rates move" }, messages: [{ id: "m", author: { displayName: "Maya" }, body: "Since when?", createdAt: "2026-12-09T10:00:00Z" }] }] },
      { id: id(2), parent: id(1), title: "Rates", blocks: [md("2% and 4%.")] },
      { id: id(3), title: "Berth plan", space: "sp", updated: new Date(Date.now() - 2 * 86400e3).toISOString(), blocks: [md("Six berths.")] },
      { id: id(4), title: "Q3 deck", type: "granola_presentation", updated: new Date(Date.now() - 30 * 86400e3).toISOString() },
      { id: id(6), title: "Budget", type: "granola_workbook" },
      { id: id(5), title: "Shared", shared: true, blocks: [md("By its link.")] },
    ],
    sites: [
      { id: "s_flat", title: "Tide table", description: "", status: "active", current_live_url: "https://tides.oscar.chatgpt.site", updated_at: new Date(Date.now() - 5 * 86400e3).toISOString(), latest_edit_context: { codex_thread_id: "th" } },
      { id: "s_srv", title: "Guest book", status: "active", current_live_url: "https://guests.oscar.chatgpt.site", updated_at: new Date(Date.now() - 9 * 86400e3).toISOString() },
      { id: "s_gone", title: "Old landing page", status: "active", current_live_url: "https://old.oscar.chatgpt.site", updated_at: new Date(Date.now() - 40 * 86400e3).toISOString() },
    ],
    threads: { th: path.join(HOME, "work") },
  }));
  const sock = path.join(HOME, "codex.sock");
  spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), sock, path.join(HOME, "codex.jsonl"), path.join(HOME, "dev", "app")], { stdio: "ignore", env: { ...process.env } });
  return { AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_HOME: path.join(HOME, "codex"), AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CHATGPT: world };
});
const { cookie, req } = t;
type Tab = Awaited<ReturnType<typeof t.openTab>>;
const rows = (tab: Tab) => tab.js(`[...document.querySelectorAll(".gpt-row")].map((r) => r.innerText.replace(/\\s+/g, " ").trim())`);
const pick = async (tab: Tab) => {
  await tab.go("#/artifacts");
  await until(() => tab.js(`!!document.querySelector(".at-menu .menu-btn-x")`));
  await tab.click('.at-menu .menu-btn-x');
  await tab.click('[data-import="chatgpt"]');
  return until(async () => ((r) => (r?.length ? r : null))(await rows(tab)), 15e3);
};
try {
  await until(async () => ((await req("GET", "/api/q/side", { cookie })).order?.agent || []).some((k: string) => /codex/.test(k)));
  const a = await t.openTab();
  const list = await pick(a);
  check(list?.length === 6 && /^💰 ?Savings guide Page · Edited 3h ago Import$/.test(list[0]) && /Berth plan Page · Harbour team · Edited 2d ago Import/.test(list[1]), "Import lists what's in ChatGPT, newest first, with each one's Space", JSON.stringify(list));
  check(/Tide table Site .* Import$/.test(list?.[2]) && /Guest book Site .* Ask an agent$/.test(list?.[3]) && /Old landing page Site .*No code on your machines$/.test(list?.[5]), "a site that's only files can be imported, one with a server goes to an agent, and one whose code isn't here says so", JSON.stringify(list));
  check(/^Q3 deck Slides · Edited .* Import$/.test(list?.[4]) && (await a.js(`/1 sheet: no import yet/.test(document.querySelector(".gpt").innerText)`)), "slides are there too, and it says what there is that can't come", JSON.stringify(list));
  await a.shot("list");

  await a.click(`[data-gpt="${id(1)}"] .btn`);
  const done = await until(async () => ((x) => (/Open$/.test(x) ? x : null))((await rows(a))[0]), 15e3);
  check(/With 1 page inside/.test(done) && /Walkthrough\.mp4.*left in ChatGPT/.test(done), "a page that's picked comes in where it is, and says what came with it and what didn't", done);
  await a.shot("imported");
  await a.click(`[data-gpt="${id(1)}"] .btn`);
  const doc = await until(() => a.js(`(() => { const d = document.querySelector("[data-note-doc]"); return d && d.querySelectorAll("[data-b]").length > 5 && !document.querySelector("dialog[open]") ? { text: d.innerText, kinds: [...d.querySelectorAll("[data-b], .or-callout, .nb-sub")].map((b) => b.dataset.is || b.className).join(), head: document.querySelector(".nh, .note-head, header.nh-top")?.innerText || document.body.innerText.slice(0, 600), rail: document.querySelector(".note-rail")?.innerText } : null; })()`), 10e3);
  check(doc && /Rates move every month\.\s+• Check them first/.test(doc.text) && ["or-callout", "table", "ask", "nb-sub"].every((kind) => doc.kinds.split(",").includes(kind)), "Open goes to the doc, with its callout, its table, its prompt as a question and the page inside it", JSON.stringify(doc));
  check(await a.js(`/From ChatGPT/.test(document.body.innerText) && !!document.querySelector('a[href="https://chatgpt.com/space/${id(1)}"]')`), "which says where it's from");
  check(/Maya[^]*Since when\?/.test(doc?.rail || ""), "and what was said on it", doc?.rail);
  const fig = await t.frame(/savings|how-it-grows/i);
  const total = await until(async () => ((x) => (/\$/.test(x) ? x : null))(await fig?.js(`document.getElementById("total").textContent`)), 6000);
  check(total === "$14,400", "its figure is drawn, as it was set there", String(total));
  await fig?.js(`(() => { const e = document.getElementById("years"); e.value = 20; e.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  const noteId = await a.js(`location.hash.split("/")[2].split("?")[0]`);
  check(await until(async () => Object.values((await req("GET", `/api/notes/${noteId}`, { cookie })).states || {}).some((s) => (s as { v: { years: number } }).v?.years === 20), 6000), "and what's set in it here is kept here");
  await sleep(600);
  await a.shot("doc");

  // Again: what's here already opens, and can be brought once more.
  const again = await pick(a);
  check(/Savings guide Page · Edited 3h ago · Import again Open$/.test(again?.[0] || ""), "one that's here already opens from the list", again?.[0]);
  await a.click(".gpt-find input");
  await a.type("berth");
  check((await until(async () => ((r) => (r.length === 1 ? r : null))(await rows(a))))?.[0].startsWith("Berth plan"), "the box finds one by its words");
  await a.js(`(() => { const i = document.querySelector(".gpt-find input"); i.focus(); i.select(); })()`);
  await a.type(`https://chatgpt.com/space/${id(5)}?x=1`);
  check((await until(async () => ((r) => (r.length === 1 && /at that link/.test(r[0]) ? r : null))(await rows(a)))), "and one that isn't in it by its link");
  await a.click(".gpt-row .btn");
  check(await until(async () => /Open$/.test((await rows(a))[0])), "which comes in too");

  // Slides: where to get the PowerPoint file, then that file.
  await pick(a);
  await a.click(`[data-gpt="${id(4)}"] .btn`);
  check(/Download the deck as PowerPoint in ChatGPT, then choose the file\. Choose file$/.test((await rows(a))[4]), "slides ask for the PowerPoint file ChatGPT exports", (await rows(a))[4]);
  await a.shot("slides");
  await a.js(`(() => {
    const made = document.createElement.bind(document);
    document.createElement = (tag, ...more) => {
      const e = made(tag, ...more);
      if (tag === "input") e.click = () => {
        const all = new DataTransfer();
        all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(zipOf(pptxParts()).toString("base64"))}), (c) => c.charCodeAt(0))], "deck.pptx"));
        e.files = all.files;
        window.accepts = e.accept;
        e.dispatchEvent(new Event("change"));
      };
      return e;
    };
  })()`);
  await a.click(`[data-gpt="${id(4)}"] .btn`);
  const went = await until(async () => ((x) => (/Open$/.test(x) ? x : null))((await rows(a))[4]), 10e3);
  check(/1 picture left out/.test(went || "") && (await a.js("window.accepts")) === ".pptx", "which comes in with what didn't said", String(went || (await rows(a))[4]));
  await a.click(`[data-gpt="${id(4)}"] .btn`);
  await until(() => a.js(`/^#\\/pages\\/[0-9a-f-]{36}/.test(location.hash)`));
  const deck = await req("GET", `/api/pages/${await a.js(`location.hash.split("/")[2].split("?")[0]`)}`, { cookie });
  check(deck.title === "Q3 deck" && deck.from === `https://chatgpt.com/space/${id(4)}` && deck.screens?.length === 3, "as slides, by the name they have there and with where they're from", JSON.stringify([deck.title, deck.from, deck.screens]));

  // A site: only files, then one for an agent.
  await pick(a);
  await a.click('[data-gpt="s_flat"] .btn');
  await until(async () => /Open$/.test((await rows(a)).find((r: string) => /Tide table/.test(r)) || ""));
  await a.click('[data-gpt="s_flat"] .btn');
  const app = await t.frame(/index\.html|artifact|\/a\//i, fig ? [fig.id] : []);
  check(await until(async () => (await app?.js(`document.querySelector("h1")?.textContent`)) === "Tides today", 8000), "a site that's only files opens as an app, and its code runs", String(await app?.js(`document.documentElement.outerHTML.slice(0, 400)`)));
  await sleep(400);
  await a.shot("app");
  await pick(a);
  await a.click('[data-gpt="s_srv"] .btn');
  const box = await until(() => a.js(`(() => { const b = document.querySelector(".ls-page .compose"); return !document.querySelector("dialog[open]") && b && /Guest book/.test(b.innerText) ? b.innerText : null })()`));
  check(/My ChatGPT site “Guest book” \(https:\/\/guests\.oscar\.chatgpt\.site\)\. Its code is in .*work\/srv on /.test(box || "") && /Codex/.test(box || ""), "one with a server is put to an agent, Codex first, with where its code is", String(box));
  await a.shot("agent");

  const p = await t.openTab(cookie, 390, 800);
  await pick(p);
  const wide = await p.js("({ page: document.documentElement.scrollWidth, screen: innerWidth, box: document.querySelector('.gpt').scrollWidth - document.querySelector('.gpt').clientWidth })");
  check(wide.page <= wide.screen && wide.box <= 0, "on a phone it fits", JSON.stringify(wide));
  await p.shot("phone");
  if (process.env.AGENTBOOK_SHOT_DIR) {
    await p.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
    await sleep(400);
    await p.shot("phone-dark");
  }
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
