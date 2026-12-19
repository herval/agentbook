#!/usr/bin/env node
// localStorage, sessionStorage and cookies in what agentbook frames (server/frame-store.ts, web/lib/frame-store.ts), in a
// real browser: an app that reads them as it starts, what it keeps from one visit to the next, its other files, a
// canvas's screens, an older version, another person on the same browser, and one opened alone.
// Run: node test/frame-store.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("frame-store", 7590, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const files = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, b64(v)]));
// It reads them at once, unguarded, as code that has always had them does.
const PAGE = (name: string, to: string) => `<!doctype html><html><head><title>${name}</title><script>
window.first = localStorage.getItem("visits");
localStorage.setItem("visits", String(Number(window.first || 0) + 1));
sessionStorage.tab = "yes";
document.cookie = "seen=1; path=/";
window.heard = [];
addEventListener("storage", (e) => heard.push([e.key, e.newValue]));
// A canvas's screen is two frames down, so it says what it has to the test's page, and does what that asks.
setInterval(() => top.postMessage({ screen: document.title, picked: localStorage.picked, heard }, "*"), 100);
addEventListener("message", (e) => { if (e.data && e.data.pick) localStorage.picked = e.data.pick; });
</script></head><body><h1>${name}</h1><a id="to" href="${to}">On</a></body></html>`;
try {
  const made = async (title: string, f: Record<string, string>, more: object = {}) => (await req("POST", "/api/procs/box-1/artifacts", { body: { title, files: files(f), ...more } })) as { id: string };
  const app = await made("Counter", { "index.html": PAGE("One", "two.html"), "two.html": PAGE("Two", "index.html") });
  const tab = await t.openTab();
  const open = async (id: string, not: string[] = [], on = tab) => {
    await on.go(`#/pages/${id}`);
    return (await t.frame(/api\/artifact/, not))!;
  };
  const f1 = await open(app.id);
  check((await until(() => f1.js("document.querySelector('h1')?.textContent"))) === "One" && (await f1.js("first")) === null && (await f1.js("localStorage.visits")) === "1", "an app that reads localStorage as it starts runs, and finds it empty at first");
  check((await f1.js(`(() => {
    localStorage.setItem("a b", 5); localStorage.two = { x: 1 };
    const out = [localStorage.length, localStorage["a b"], localStorage.getItem("two"), "two" in localStorage, Object.keys(localStorage).join(), JSON.stringify(localStorage), localStorage instanceof Storage, localStorage.key(0), localStorage.nope === undefined, localStorage.getItem("nope")];
    delete localStorage.two; localStorage.removeItem("a b");
    return JSON.stringify([...out, localStorage.length]);
  })()`)) === JSON.stringify([3, "5", "[object Object]", true, "visits,a b,two", '{"visits":"1","a b":"5","two":"[object Object]"}', true, "visits", true, null, 1]), "it's a Storage in all that code does with one");
  check((await f1.js(`(() => { try { localStorage.setItem("big", "x".repeat(6e6)); return "kept"; } catch (e) { return e.name + " " + localStorage.length; } })()`)) === "QuotaExceededError 1", "past 5 MB it says it's full, as a browser's does");
  check((await f1.js("document.cookie + '|' + (document.cookie = 'seen=; max-age=0', document.cookie)")) === "seen=1|", "a cookie holds for the document");
  check((await f1.js("window.name")) === "", "what it was given is off the frame's name");

  await f1.js("document.getElementById('to').click()");
  const f2 = await until(async () => ((await f1.js("document.querySelector('h1')?.textContent")) === "Two" ? f1 : null), 5000);
  check(!!f2 && (await f2.js("first + localStorage.visits + sessionStorage.tab")) === "12yes", "a link to another of its files finds what the first kept", await f1.js("[first, localStorage.visits, sessionStorage.tab]"));

  await sleep(600);
  const f3 = await open(app.id, [f1.id]);
  check((await until(() => f3.js("first"))) === "2" && (await f3.js("localStorage.visits")) === "3", "opened again, it has what it kept, though agentbook was loaded anew", await f3.js("[first, localStorage.visits]"));
  check((await tab.js("Object.keys(localStorage).some((k) => /visits|kept/.test(k) || localStorage[k].includes('visits'))")) === false, "none of it is in agentbook's own localStorage");

  // Another person, signed in on the same browser.
  const bea = (await req("POST", "/api/auth/test-person", { body: { username: "bea", display_name: "Bea" } })).cookie as string;
  await req("POST", `/api/pages/${app.id}/visibility`, { cookie, body: { visibility: "public" } });
  void bea;

  // An older version reads it and changes nothing.
  await req("POST", "/api/procs/box-1/artifacts", { body: { artifact: app.id, files: files({ "index.html": PAGE("One again", "two.html"), "two.html": PAGE("Two", "index.html") }) } });
  const f5 = (await t.frame(/api\/artifact/, [f1.id, f3.id])) || f3;
  const last = await until(async () => ((await f5.js("document.querySelector('h1')?.textContent")) === "One again" ? f5.js("localStorage.visits") : null), 5000); // it loaded again, at the new version
  await sleep(600);
  const before = [f1.id, f3.id, f5.id];
  await tab.go(`#/pages/${app.id}/at/1`);
  const old = await t.frame(/api\/artifact/, before);
  const oldFirst = old && (await until(() => old.js("first")));
  const oldIs = await old?.js("document.querySelector('h1').textContent");
  await sleep(600);
  const f4 = await open(app.id, [...before, old?.id || ""]);
  check(oldIs === "One" && oldFirst === last && (await until(() => f4.js("first"))) === last && (await f4.js("document.querySelector('h1').textContent")) === "One again", "an older version reads it, and what it changes isn't kept; a new version has it all", JSON.stringify([oldIs, last, oldFirst, await f4.js("first")]));

  // A canvas's screens share one, and hear each other.
  const canvas = await made("Flow", { "canvas.json": JSON.stringify({ boards: { "a.html": { x: 0, y: 0, w: 400, h: 300 }, "b.html": { x: 500, y: 0, w: 400, h: 300 } }, order: ["a.html", "b.html"] }), "a.html": PAGE("A", "b.html"), "b.html": PAGE("B", "a.html") });
  const screens = async () => {
    await tab.go(`#/pages/${canvas.id}`);
    await tab.js('window.said = {}; addEventListener("message", (e) => { if (e.data?.screen) said[e.data.screen] = e.data; })');
    return until(() => tab.js("!!(said.A && said.B)"), 8000);
  };
  const both = await screens();
  await tab.js('document.querySelector(".art-frame").contentWindow[0].postMessage({ pick: "blue" }, "*")');
  const told = await until(() => tab.js('said.B.picked === "blue" && JSON.stringify(said.B.heard.at(-1)) === JSON.stringify(["picked", "blue"])'), 3000);
  check(both && told, "a canvas's screens share it, and one hears what another keeps", JSON.stringify(await tab.js("said")));
  await sleep(600);
  check((await screens()) && (await tab.js("said.A.picked + said.B.picked")) === "blueblue", "and it's there the next time the canvas opens", JSON.stringify(await tab.js("said")));

  const link = (await req("GET", `/api/pages/${app.id}/artifact`, { cookie })) as { url: string };
  await tab.cdp("Page.navigate", { url: t.URL + link.url });
  const alone = await t.frame(/alone=1/);
  check((await until(() => alone?.js("localStorage.visits"))) === "1", "opened alone in a tab, it works for as long as it's open");
  check(!t.errors.length, "no error in any frame", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
