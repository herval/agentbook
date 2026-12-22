#!/usr/bin/env node
// What you just made, in a real browser: a group (web/components/groups/parts.tsx's NewGroupForm) and a Sheet
// (web/components/pages/artifact.tsx's makeSheet) each open at once, with nothing in between, though the page's stream
// tells of them only later (web/lib/side.ts's heardMade); and one that isn't there says so once the server has.
// Run: node test/made-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> for pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const t = await start("made-ui", 5420, 10);
const tab = await t.openTab();
// The stream's word of what changed held back a second, as on a busy agentbook.
await tab.cdp("Page.enable");
await tab.cdp("Page.addScriptToEvaluateOnNewDocument", {
  source: `(() => {
    const set = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage").set;
    Object.defineProperty(WebSocket.prototype, "onmessage", { set(fn) { set.call(this, (e) => (JSON.parse(e.data).event === "side" ? setTimeout(() => fn.call(this, e), 1000) : fn.call(this, e))); } });
  })()`,
});
const js = async (expression: string) => String(await tab.js(expression));

// Make one from its form (its name's box and its button): its name on its page, with every message shown in place of it
// on the way kept in `said`.
async function make(box: string, button: string, name: string, head: string) {
  await until(() => tab.js(`!!document.querySelector(${JSON.stringify(box)})`), 8000);
  await tab.click(box);
  await tab.type(name);
  await tab.js(`(() => {
    window.said = [];
    const look = () => { const p = document.querySelector('.shell-msg p, .shell-msg [role="status"]')?.textContent; if (p && window.said.at(-1) !== p) window.said.push(p); };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  })()`);
  await tab.click(button);
  return until(() => tab.js(`document.querySelector(${JSON.stringify(head)})?.textContent === ${JSON.stringify(name)}`), 8000);
}

let budget = "";
for (const x of [
  { what: "a group", list: "#/groups", box: '.gnf input[name="name"]', button: '.gnf button[type="submit"]', name: "Release week", head: ".gr-head h1", at: "#/groups/" },
  { what: "a Sheet", list: "#/artifacts?type=sheet", box: ".at-doc-new input", button: '.at-doc-new button[type="submit"]', name: "Budget", head: ".prof-head h1", at: "#/pages/" },
]) {
  await tab.go(x.list);
  check(await make(x.box, x.button, x.name, x.head), `${x.what} you make opens`, await js("document.querySelector('#app, main, body').innerText.slice(0, 400)"));
  check((await js("JSON.stringify(window.said)")) === "[]", "with nothing shown before it", await js("JSON.stringify(window.said)"));
  const at = (await js("location.hash")) as string;
  check(at.startsWith(x.at) && isUuid(at.slice(x.at.length)), "at its address", at);
  await tab.shot(`made-${x.name.toLowerCase().replace(/\W+/g, "-")}`);
  await sleep(1500);
  check((await js(`document.querySelector(${JSON.stringify(x.head)})?.textContent`)) === x.name, "and stays open once the stream has told of it");
  if (x.what === "a Sheet") budget = at;
  await tab.js(`location.hash = ${JSON.stringify(x.list)}`);
  check(await until(() => tab.js(`document.querySelectorAll('main a[href="${at}"]').length === 1`), 4000), "its list has it once", await js(`document.querySelectorAll('main a[href="${at}"]').length`));
}

// A Sheet's own page has a line for an agentbook that can't open Sheets, which this one never shows while its grid loads.
await tab.go(budget);
const sheet = await t.frame(/\/api\/artifact\//);
check((await sheet?.js(`(() => { const p = document.createElement("p"); p.id = "sheet-old"; document.body.append(p); const d = getComputedStyle(p).display; p.remove(); return d; })()`)) === "none", "a Sheet never asks for an update while its grid loads");

for (const [at, says] of [["#/groups/nowhere", "No group here"], ["#/pages/nowhere", "No artifact here"]]) {
  await tab.js(`location.hash = ${JSON.stringify(at)}`);
  check(await until(() => tab.js(`(document.querySelector(".shell-msg p")?.textContent || "").startsWith(${JSON.stringify(says)})`), 4000), `${at} says so`, await js(`document.querySelector(".shell-msg p")?.textContent`));
}
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
