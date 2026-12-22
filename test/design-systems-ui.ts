#!/usr/bin/env node
// Design systems in the app, in a real browser (web/design/; test/design-systems.ts has the rest): New asks an agent for
// one, Import takes a .relic of one and opens it, its page draws its colors, type, components and pictures and follows
// the app's theme, one with a page of its own opens on that, a comment on a component goes to it, and it fits a phone.
// Run: node test/design-systems-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { zipOf } from "../server/api/artifacts.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("design-systems-ui", 7625, 15, (home) => {
  const [fake, config] = ["fake", "claude"].map((x) => path.join(home, x));
  for (const x of [fake, config]) fs.mkdirSync(x, { recursive: true });
  return { AGENTBOOK_APP_PICTURES_MS: "300", FAKE_CLAUDE_DIR: fake, CLAUDE_CONFIG_DIR: config };
});
const root = path.join(import.meta.dirname, "relics", "design-system");
const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p): [string, Buffer] => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p))]);
try {
  const a = await t.openTab(t.cookie);
  await a.go("#/artifacts");
  await a.click(".at-new button");
  await until(() => a.js(`!!document.querySelector('[data-new="design system"]')`));
  check((await a.js(`document.querySelector('[data-new="design system"]').textContent`)) === "Design system", "New has a design system");
  await a.shot("design-new-menu");
  await a.click('[data-new="design system"]');
  const box = await until(() => a.js(`document.querySelector(".ls-page .compose ab-box")?.getAttribute("data-ph")`));
  check(/Whose design system\?/.test(String(box)), "which asks whose", String(box));
  await a.shot("design-new");
  await a.js(`(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes("/api/launch") && (window.launched = JSON.parse(o.body).prompt), f(u, o)); document.querySelector(".ls-page .compose ab-box").focus(); })()`);
  await a.type("Acme's, from the attached logo");
  await a.js(`[...document.querySelectorAll(".ls-page .compose button")].find((b) => /^Start/.test(b.textContent)).click()`);
  const asked = await until(() => a.js("window.launched || null"), 8000);
  check(/Make a design system[^]*topic design-system, first[^]*Acme's, from the attached logo/.test(String(asked)), "and an agent is asked for it, by the guide's topic", String(asked));
  const toast = await until(() => a.js(`document.querySelector(".toast")?.textContent || ""`), 8000);
  check(/started on the design system/.test(String(toast)), "and the toast says so", String(toast));

  await a.go("#/artifacts");
  await until(() => a.js(`!!document.querySelector('.at-menu button[aria-label="Import"]')`));
  // The computer's file picker, answering with this file. The example has a page of its own: without it first.
  const bring = async (list: [string, Buffer][]) => {
    await a.js(`(() => {
      const made = (window.madeBefore ||= document.createElement.bind(document));
      document.createElement = (tag, ...more) => {
        const e = made(tag, ...more);
        if (tag === "input") e.click = () => {
          const all = new DataTransfer();
          all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(zipOf(list, true).toString("base64"))}), (c) => c.charCodeAt(0))], "harbor.relic"));
          e.files = all.files;
          e.dispatchEvent(new Event("change"));
        };
        return e;
      };
    })()`);
    await a.click('.at-menu button[aria-label="Import"]');
    await a.click('[data-import="file"]');
    await until(() => a.js("location.hash.startsWith('#/pages/')"), 8000);
  };
  await bring(files.filter(([p]) => p !== "index.html"));
  const came = await a.js("({ at: location.hash, said: document.querySelector('.toast')?.textContent || '', tabs: [...document.querySelectorAll('nav.tabs a')].map((x) => x.textContent).join() })");
  const HARBOR_ID = String(came.at).split("/").pop()!;
  check(/^#\/pages\/[0-9a-f-]{36}$/.test(came.at) && came.said === "Imported Harbor." && /^Design system,/.test(came.tabs), "Import takes a .relic of one, and opens it", JSON.stringify(came));

  const f = (await t.frame(/\/api\/artifact\/[0-9a-f]+\/index\.html/))!;
  const drawn = await until(() => f.js(`(() => { const h = [...document.querySelectorAll("h2")].map((x) => x.textContent); return h.length > 3 ? h.join() : ""; })()`));
  check(drawn === "Color,Type,Space,Radius and shadow,Other values,Actions,Board,Pictures,Guide", "its page has its colors, type, sizes, components, pictures and guide", String(drawn));
  await sleep(400);
  await a.shot("design-page");
  await f.js(`document.getElementById("Button").scrollIntoView()`);
  check(await until(() => f.js(`document.querySelector("iframe[data-part=Button]")?.dataset.said`), 6000), "its components are drawn, each in a frame of its own");
  await sleep(400);
  await a.shot("design-page-parts");
  const theme = () => f.js(`document.querySelector(".themes [aria-pressed=true]")?.textContent`);
  const was = await theme();
  // The computer's light or dark, which the app follows on System.
  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  check(was === "Light" && (await until(async () => (await theme()) === "Dark", 4000)), "it follows the app's theme", `${was} then ${await theme()}`);
  await sleep(300);
  await a.shot("design-page-dark");
  await f.js(`[...document.querySelectorAll(".themes button")].find((b) => b.textContent === "Light").click()`);
  check((await theme()) === "Light", "until one is picked");

  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  // A comment on a component.
  await a.js(`[...document.querySelectorAll("button, a")].find((x) => /^Comment/.test(x.textContent)).click()`);
  const places = await until(() => a.js(`(() => { const s = document.querySelector(".pg-bar select, .cc-new select, select"); return s ? [...s.options].map((o) => o.textContent).join() : ""; })()`), 4000);
  check(/Button,Sailing/.test(String(places)), "a comment can be on a component", String(places));
  await a.shot("design-comment");
  // On the last one, from the top of the page: its place in the list goes there.
  await a.js(`(() => { const s = [...document.querySelectorAll("select")].find((x) => /Sailing/.test(x.textContent)); s.value = [...s.options].find((o) => o.textContent === "Sailing").value; s.dispatchEvent(new Event("change", { bubbles: true })); document.querySelector('[data-nbox="page-comment"]').focus(); })()`);
  await a.type("Show the boat's name");
  await a.js(`document.querySelector('[data-nbox="page-comment"]').closest(".talk-foot").querySelector("button").click()`);
  await until(() => a.js(`!!document.querySelector(".cc-on")`), 6000);
  await f.js(`scrollTo(0, 0)`);
  const top = () => f.js(`Math.round(document.getElementById("Sailing").getBoundingClientRect().top)`);
  const far = await top();
  const placed = await a.js(`(() => { const b = document.querySelector(".cc-on"); b?.click(); return b?.textContent; })()`);
  check(/Sailing/.test(String(placed)) && (await until(async () => { const y = await top(); return y >= 0 && y < 200; }, 4000)), "and its place goes to that component", `${placed}: ${far} then ${await top()}`);

  await a.go("#/artifacts?type=design system");
  const list = await until(() => a.js(`(() => { const c = document.querySelector(".pg-tile"); return c && { h: document.querySelector("h1").textContent, type: c.querySelector(".at-type")?.textContent, on: document.querySelector('.ls-pills .is-on')?.textContent }; })()`));
  check(list?.h === "Design systems" && list.type === "Design system" && /Design systems/.test(list.on || "") , "Artifacts lists it under its own type", JSON.stringify(list));
  await until(() => a.js(`!!document.querySelector(".pg-tile img")?.naturalWidth`), 25000);
  await a.shot("design-list");

  // One with a page of its own opens on that, in the same frame.
  await a.go("#/artifacts");
  await until(() => a.js(`!!document.querySelector('.at-menu button[aria-label="Import"]')`));
  await bring(files);
  const ownId = String(await a.js("location.hash")).split("/").pop();
  const o = (await t.frame(/\/api\/artifact\/[0-9a-f]+\/index\.html/, [f.id]))!;
  const own = await until(() => o.js(`document.querySelectorAll("#colors li").length && { h: document.querySelector("h1")?.textContent, colors: document.querySelectorAll("#colors li").length, ours: !!document.querySelector(".themes"), frames: document.querySelectorAll("iframe").length }`), 6000);
  check(own?.h === "Harbor" && own.colors === 9 && own.frames === 2 && !own.ours, "one with a page of its own opens on that page", JSON.stringify(own));
  await sleep(500);
  await a.shot("design-own");
  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  // The frames in it run beside it, so they're read by its own session.
  const sid = (await t.send("Target.attachToTarget", { targetId: o.id, flatten: true })).result.sessionId;
  const themes = async () => {
    const inside = (await t.send("Page.getFrameTree", {}, sid)).result?.frameTree?.childFrames || [];
    return Promise.all(inside.map(async (x: Json) => {
      const { executionContextId: contextId } = (await t.send("Page.createIsolatedWorld", { frameId: x.frame.id }, sid)).result || {};
      return (await t.send("Runtime.evaluate", { expression: "document.documentElement.dataset.theme", contextId, returnByValue: true }, sid)).result?.result?.value;
    }));
  };
  check(await until(async () => (await themes()).join() === "dark,dark", 5000), "with its components in agentbook's theme too", (await themes()).join());
  await sleep(300);
  await a.shot("design-own-dark");
  await a.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await o.js(`document.body.style.paddingBottom = "2000px"; scrollTo(0, 0)`);
  await a.js(`document.querySelector(".pg-main .art-frame").contentWindow.postMessage({ relic: 1, agentbook: 1, type: "go", at: "Sailing" }, "*")`);
  check(await until(async () => { const y = await o.js(`document.querySelectorAll("iframe")[1].getBoundingClientRect().top`); return y >= 0 && y < 60; }, 4000), "and a comment's place goes to the component there");

  // New's Design system menu: there once you have one, for what can follow one, starting at your last pick.
  const make = async (type: string) => {
    await a.go("#/artifacts");
    await until(() => a.js(`!!document.querySelector(".at-new button")`));
    await a.click(".at-new button");
    await a.click(`[data-new="${type}"]`);
    await until(() => a.js(`!!document.querySelector(".ls-page .compose ab-box")`));
    return a.js(`document.querySelector('.ls-page .compose [data-pk$=":system"] .opt-v')?.textContent || ""`);
  };
  const ask = async (what: string) => {
    await a.js(`(() => { const f = (window.realFetch ||= window.fetch); window.launched = null; window.fetch = (u, o) => (String(u).includes("/api/launch") && (window.launched = JSON.parse(o.body).prompt), f(u, o)); document.querySelector(".ls-page .compose ab-box").focus(); })()`);
    await a.type(what);
    await a.js(`[...document.querySelectorAll(".ls-page .compose button")].find((b) => /^Start/.test(b.textContent)).click()`);
    const said = await until(() => a.js("window.launched || null"), 8000);
    return String(said || (await a.js(`JSON.stringify({ box: document.querySelector(".ls-page .compose ab-box")?.textContent, toast: document.querySelector(".toast")?.textContent })`)));
  };
  const pickSystem = async (name: string) => {
    await a.click('.ls-page .compose [data-pk$=":system"] button');
    await until(() => a.js(`!!document.querySelector(".pk-menu")`));
    const rows = await a.js(`[...document.querySelectorAll(".pk-menu [role^=menuitem]")].map((x) => x.textContent.trim()).join()`);
    await a.shot(`design-pick-${name ? "open" : "open-phone"}`);
    await a.js(`[...document.querySelectorAll(".pk-menu [role^=menuitem]")].find((x) => x.textContent.includes(${JSON.stringify(name || "No design system")})).click()`);
    return rows;
  };
  // The one with a page of its own came in under the same name: archived, it's in no menu.
  await t.req("POST", `/api/pages/${ownId}/archive`, { cookie: t.cookie, body: { archived: true } });
  const readers = async () => ((await t.req("GET", `/api/pages/${HARBOR_ID}`, { cookie: t.cookie })).agents || []).length;
  const first = await make("page");
  check(first === "No design system", "New → Page has a Design system menu, with none picked", first);
  const plain = await ask("A page about tides");
  check(/Don't draw it with a design system of mine, unless I name one below\. It should be: A page about tides/.test(plain) && (await readers()) === 0, "and none is what the agent is told", plain);
  await make("page");
  const rows = await pickSystem("Harbor");
  check(/^No design system,[^,]*Harbor$/.test(String(rows)), "it lists yours, without the archived ones", String(rows));
  const drawnWith = await ask("A page about winds");
  check(drawnWith.includes(`my design system @${HARBOR_ID}: `) && drawnWith.includes(`design: "${HARBOR_ID}". It should be: A page about winds`), "one picked is named to the agent", drawnWith);
  check(await until(async () => (await readers()) === 1, 5000), "which can read it from then on", String(await readers()));
  const later = [await make("canvas"), await make("slides"), await make("dashboard")];
  check(later.join() === "Harbor,Harbor,Harbor", "a canvas, slides and a dashboard start with it", later.join());
  await a.shot("design-pick-dashboard");
  const dash = await ask("Signups by day");
  check(/^Make a dashboard with a layout of its own \(ab_artifact_write\)[^]*Signups by day$/.test(dash) && dash.includes(`@${HARBOR_ID}`), "a dashboard with one has a layout of its own", dash);
  check((await make("design system")) === "" && (await a.js(`!document.querySelector('[data-pk$=":system"]')`)), "a new design system has no such menu");
  await a.js("location.reload()");
  await sleep(500);
  check((await make("page")) === "Harbor", "the pick is there after a reload");

  await a.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  check((await make("page")) === "Harbor" && (await a.js("document.documentElement.scrollWidth <= innerWidth")), "and on a phone, no wider than the screen");
  await a.shot("design-pick-phone");
  const seen = await a.js(`(() => { const r = document.querySelector('.ls-page .compose [data-pk$=":system"]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`);
  check(seen, "where the menu shows without scrolling");
  await pickSystem("");
  check((await make("slides")) === "No design system", "none is remembered too");
  await a.go(`#/pages/${HARBOR_ID}`);
  const g = (await t.frame(/\/api\/artifact\/[0-9a-f]+\/index\.html/, [f.id, o.id]))!;
  await until(() => g.js(`!!document.querySelector("iframe[data-part=Button]")?.dataset.said || document.querySelectorAll("h2").length > 3`), 6000);
  const wide = await g.js("[document.documentElement.scrollWidth, innerWidth]");
  check(wide?.[0] <= wide?.[1] && (await a.js("document.documentElement.scrollWidth <= innerWidth")), "on a phone it isn't wider than the screen", JSON.stringify(wide));
  await a.shot("design-phone");
  check(!t.errors.length, "nothing broke in the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack || String(e));
}
await t.end();
