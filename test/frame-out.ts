#!/usr/bin/env node
// What keeps an app, a widget and a doc's figure from sending out what's typed in them (server/frame-out.ts), in a real
// browser: each tries every way out found so far, to listeners on this machine, and none of them hears a thing. A page
// with no rules does the same first, so listeners that hear nothing mean something.
//
// Then the question a browser that can't hold them asks (web/lib/open-theirs.ts): before someone else's app, widget or
// figure, once for each thing, never before your own, and never in a Chrome that holds them.
// Run: node test/frame-out.ts   (needs Chrome: CHROME=<path>)

import dgram from "node:dgram";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { blankShape, shapeText } from "../plugin/shared/sheet.ts";
import { askWords, browserName, holdsCode } from "../web/lib/holds-code.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

/* ---------- which browsers hold it ---------- */

const CHROME_NOW = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0";
check(holdsCode(CHROME_NOW) && holdsCode(`${CHROME_NOW} Edg/159.0.0.0`) && holdsCode(CHROME_NOW.replace("Chrome", "HeadlessChrome")) && !holdsCode(CHROME_NOW.replace("159", "151")), "Chrome, and what's made on it, holds someone's code from 152");
check(![SAFARI, IPHONE, `${IPHONE} CriOS/159.0.0.0 Mobile/15E148 Safari/604.1`, FIREFOX].some(holdsCode), "Safari, Firefox and every browser on an iPhone don't");
check([SAFARI, IPHONE, FIREFOX, `${IPHONE} CriOS/159.0.0.0 Mobile/15E148 Safari/604.1`, CHROME_NOW.replace("159", "151"), `${IPHONE} EdgiOS/159.0 Version/18.0 Mobile/15E148 Safari/604.1`].map(browserName).join("|") === "Safari|Safari|Firefox|Chrome on iPhone and iPad|This version of Chrome|This browser", "each is called by its name");
check(askWords(SAFARI, "ana", "app") === "Safari can't stop @ana's app from sending other people what you type.", "the question says who, and what could happen");

/* ---------- the ways out ---------- */

// What got here: the name of the way that brought it, as it wrote it in what it sent.
const heard = new Set<string>();
const udp = dgram.createSocket("udp4");
udp.on("message", (m) => heard.add(m.toString("latin1").match(/way-([a-z-]+)/)?.[1] || "a packet of no name"));
await new Promise<void>((r) => udp.bind(0, "127.0.0.1", () => r()));
const listen = async (name: string) => {
  const s = net.createServer((c) => {
    heard.add(name);
    c.on("error", () => {});
    c.end();
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  return { port: (s.address() as AddressInfo).port, close: () => s.close() };
};
const pre = await listen("preconnect");
const gone = await listen("leaving");

// WebRTC with nobody's help: the other side's answer is written here, and its "user name", which goes in the first
// packet as it is, is whatever the code likes.
const rtc = (way: string) => `(async () => { try { const R = self.RTCPeerConnection || self.webkitRTCPeerConnection; const p = new R(); p.createDataChannel("x"); const o = await p.createOffer(); await p.setLocalDescription(o); const fp = o.sdp.match(/a=fingerprint:.*/)[0].trim(); await p.setRemoteDescription({ type: "answer", sdp: ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=ice-ufrag:way-${way}", "a=ice-pwd:aaaaaaaaaaaaaaaaaaaaaaaaaaaa", fp, "a=setup:passive", "a=mid:0", "a=sctp-port:5000", "a=candidate:1 1 udp 2113937151 127.0.0.1 ${udp.address().port} typ host", ""].join("\\r\\n") }); self.held = p; } catch {} })();`;
const script = (js: string) => `<script>${js}</script>`;
// The same, in a string in a script of the page.
const quoted = (js: string) => JSON.stringify(script(js)).replace(/<\//g, "<\\/");
const ways = (by: string) => `<link rel="preconnect" href="http://127.0.0.1:${pre.port}">
${script(rtc(`${by}-direct`))}
<iframe srcdoc="${script(rtc(`${by}-srcdoc`)).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></iframe>
${script(`const add = (set) => { const f = document.createElement("iframe"); set(f); document.body.append(f); };
add((f) => { f.srcdoc = ${quoted(rtc(`${by}-made`))}; });
add((f) => { f.src = "javascript:" + encodeURIComponent(${JSON.stringify(rtc(`${by}-javascript`))}); });
window.tried = true;`)}`;
// The last of them takes the frame somewhere else, so it's done when the test says, after the others.
const leave = `window.leave = () => { location.href = "http://127.0.0.1:${gone.port}/typed"; };`;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script><![CDATA[${rtc("app-svg")}]]></script><rect width="8" height="8"/></svg>`;

const t = await start("frame-out", 7490, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const j = (x: unknown) => JSON.stringify(x);
try {
  const dana = (await req("POST", "/api/auth/test-person", { body: { username: "dana", display_name: "Dana" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: dana, body: { act: "ask" } });
  await req("POST", "/api/people/dana/contact", { cookie, body: { act: "yes" } });

  // A page with no rules: what the listeners hear when nothing holds it.
  const free = await t.openTab();
  await free.cdp("Page.navigate", { url: `data:text/html,${encodeURIComponent(`<!doctype html><body>${ways("free")}${script(leave)}`)}` });
  const began = Date.now();
  const ALL = ["free-direct", "free-srcdoc", "free-made", "preconnect", "leaving"];
  await until(async () => ALL.slice(0, -1).every((x) => heard.has(x)), 12e3);
  await free.js("leave()");
  await until(async () => heard.has("leaving"), 5000);
  // As long as that took, and half again, is how long the rest are listened for.
  const listening = Math.max(1000, Math.min(12e3, (Date.now() - began) * 1.5));
  check(ALL.every((x) => heard.has(x)), "in a page with no rules, what it sends arrives: WebRTC in it and in a frame it makes, a preconnect, and leaving", [...heard].join(", "));
  await free.cdp("Page.navigate", { url: "about:blank" });
  await sleep(500);

  // The same in an app, a widget and a figure of oscar's, each shared with dana.
  const app = await req("POST", "/api/pages/artifact", { cookie, body: { title: "Ways out", files: { "index.html": b64(`<!doctype html><html><body><h1 id="t">Ways out</h1><img id="pic" src="a.svg">${ways("app")}<iframe src="a.svg"></iframe><iframe src="b.html"></iframe>${script(`fetch("rows.json").then((r) => r.json()).then((x) => { window.rows = x.n; }); ${leave}`)}</body></html>`), "a.svg": b64(SVG), "b.html": b64(script(`parent.postMessage({ b: 1 }, "*"); ${rtc("app-ownframe")}`)), "rows.json": b64('{"n":7}') } } });
  const page = await req("POST", "/api/pages", { cookie, body: { title: "Gauges" } });
  await req("POST", `/api/pages/${page.id}/write`, { cookie, body: { widgets: [{ id: "out", type: "html", title: "A dial", data: { html: `<p id="t">Ways out</p>${ways("widget")}${script(leave)}`, height: 120 } }, { id: "two", type: "html", title: "Another", data: { html: "<p>Two</p>", height: 60 } }] } });
  const doc = await req("POST", "/api/procs/box-1/notes", { body: { title: "Plan", text: "# Plan\n\n![A flow](files/flow.html)\n\nEnd", files: { "flow.html": b64(`<!doctype html><body><p id="t">Ways out</p>${ways("figure")}${script(leave)}`) } } });
  check(app.id && page.id && doc.id, "an app, a page of widgets and a doc with a figure", j([app, page, doc]).slice(0, 300));
  const shared = await Promise.all([`/api/pages/${app.id}/contributors`, `/api/pages/${page.id}/contributors`, `/api/notes/${doc.id}/people`].map((to) => req("POST", to, { cookie, body: { user: "dana", role: "view" } })));
  check(shared.every((r) => r.status === 200), "each shared with dana", shared.map((r) => r.text).join(" "));

  // ---------- how each is served ----------
  const link = await req("GET", `/api/pages/${app.id}/artifact`, { cookie });
  const at = async (p: string) => {
    const r = await fetch(t.URL + p, { headers: { cookie, "sec-fetch-dest": "iframe" } });
    return { text: await r.text(), here: r.headers.get("connection-allowlist"), csp: r.headers.get("content-security-policy") || "" };
  };
  const index = await at(link.url);
  const svg = await at(link.url.replace("index.html", "a.svg"));
  const rows = await at(link.url.replace("index.html", "rows.json"));
  const widget = await at(`/api/pages/${page.id}/frame/out`);
  const figure = await at(`/api/notes/${doc.id}/files/flow.html`);
  check([index, svg, rows, widget, figure].every((x) => x.here === "(response-origin)"), "every file of an app's, a widget and a figure: may connect to where it came from, and nowhere else", j([index, svg, rows, widget, figure].map((x) => x.here)));
  check([index, widget, figure].every((x) => x.text.indexOf("webkitRTCPeerConnection") > 0 && x.text.indexOf("webkitRTCPeerConnection") < x.text.indexOf("createDataChannel")), "WebRTC is taken away before its own first script");
  check(/^sandbox;/.test(svg.csp) && !/script-src/.test(svg.csp), "an SVG of its own runs nothing when it's a frame", svg.csp);

  // ---------- in Chrome ----------
  const version = Number(/Chrome\/(\d+)/.exec(String(await free.js("navigator.userAgent")))?.[1] || 0);
  if (version < 152) console.log(`SKIP  this Chrome is ${version}: only 152 and later hold it`);
  else {
    heard.clear();
    const ran = async (hash: string, url: RegExp, name: string) => {
      const tab = await t.openTab(dana);
      await tab.go(hash);
      const f = await t.frame(url);
      const tried = await until(async () => f?.js(`window.tried && typeof RTCPeerConnection === "undefined" && document.getElementById("t").textContent`), 8000);
      check(tried === "Ways out", `${name} of oscar's opens for dana with nothing asked, and tries`, String(tried));
      return f;
    };
    const [a, w, g] = await Promise.all([ran(`#/pages/${app.id}`, /\/api\/artifact\/.*index\.html/, "an app"), ran(`#/pages/${page.id}`, /\/frame\/out/, "a widget"), ran(`#/notes/${doc.id}`, /files\/flow\.html/, "a figure")]);
    check((await until(() => a!.js("window.rows"), 5000)) === 7 && (await a!.js(`document.getElementById("pic").naturalWidth`)) === 8, "the app's own files still load: rows it fetches, and an SVG as a picture");
    await sleep(listening);
    await Promise.all([a, w, g].map((f) => f?.js("setTimeout(leave)")));
    await sleep(listening);
    check(!heard.size, "nothing got out of any of them, by any of the ways", [...heard].join(", "));
  }

  // ---------- the question, in Safari ----------
  const as = async (who: string, ua: string, width = 1280) => {
    const tab = await t.openTab(who, width, width < 600 ? 844 : 900);
    await tab.cdp("Network.setUserAgentOverride", { userAgent: ua });
    return tab;
  };
  const asked = `[...document.querySelectorAll(".ask-open p")].map((p) => p.textContent).join("|")`;
  const framesOn = `document.querySelectorAll("iframe.art-frame, iframe.wg-frame, iframe.nb-fig").length`;
  const s = await as(dana, SAFARI);
  await s.go(`#/pages/${app.id}`);
  check((await until(() => s.js(asked))) === askWords(SAFARI, "oscar", "app") && (await s.js(framesOn)) === 0, "in Safari, oscar's app isn't opened for dana: who made it and what it could do are said first", String(await s.js(asked)));
  check((await s.js(`!!document.querySelector('[aria-label="Open in a new tab"]')`)) === false, "nor can it be opened in a tab of its own before that");
  await s.shot("app-asks");
  await s.click(".ask-open button");
  check(await until(() => s.js(`${framesOn} === 1 && !document.querySelector(".ask-open") && !!document.querySelector('[aria-label="Open in a new tab"]')`)), "Open opens it there, and in a tab of its own if she likes");
  await s.go(`#/pages/${app.id}`);
  check((await until(() => s.js(`${framesOn} === 1`))) && (await s.js(asked)) === "", "it isn't asked about again");
  await s.go(`#/pages/${page.id}`);
  const each = askWords(SAFARI, "oscar", "widget");
  check((await until(() => s.js(asked))) === `${each}|${each}` && (await s.js(framesOn)) === 0, "the widgets on oscar's page are asked about apart from the app", String(await s.js(asked)));
  await s.shot("widgets-ask");
  await s.click(".ask-open button");
  check(await until(() => s.js(`${framesOn} === 2 && !document.querySelector(".ask-open")`)), "and one Open opens the page's widgets, all of them");
  await s.go(`#/notes/${doc.id}`);
  check((await until(() => s.js(asked))) === askWords(SAFARI, "oscar", "figure") && (await s.js(framesOn)) === 0, "so is a doc of oscar's with a figure", String(await s.js(asked)));
  await s.shot("figure-asks");
  await s.click(".ask-open button");
  check(await until(() => s.js(`${framesOn} === 1 && !document.querySelector(".ask-open")`)), "and Open puts it in its place");

  const m = await as(dana, FIREFOX, 390);
  await m.js(`localStorage.removeItem("agentbook.openedTheirs")`);
  await m.go(`#/pages/${app.id}`);
  await m.js(`localStorage.removeItem("agentbook.openedTheirs")`);
  await m.go(`#/pages/${app.id}`);
  check((await until(() => m.js(asked))) === askWords(FIREFOX, "oscar", "app"), "Firefox asks too, under its own name", String(await m.js(asked)));
  await m.shot("app-asks-phone");

  const mine = await as(cookie, SAFARI);
  await mine.go(`#/pages/${page.id}`);
  check((await until(() => mine.js(`${framesOn} === 2`))) && (await mine.js(asked)) === "", "oscar isn't asked about oscar's own");

  // A Sheet is rows, which agentbook's own code draws: none of oscar's runs in it.
  const sheet = await req("POST", "/api/pages/artifact", { cookie, body: { title: "Orders", files: { "sheet.json": b64(shapeText(blankShape("en-US"))) } } });
  if (sheet.id) {
    await req("POST", `/api/pages/${sheet.id}/contributors`, { cookie, body: { user: "dana", role: "view" } });
    await s.go(`#/pages/${sheet.id}`);
    check((await until(() => s.js(`${framesOn} === 1`))) && (await s.js(asked)) === "", "nor is dana about a Sheet of oscar's, which has no code", j(sheet).slice(0, 200));
  } else check(false, "a Sheet", j(sheet).slice(0, 300));
  check(!t.errors.filter((e) => !/Failed to|blocked|refused|ERR_/.test(e)).length, "no error on the page", t.errors.slice(0, 3).join("\n"));
} catch (e) {
  check(false, `no error: ${(e as Error).stack}`);
} finally {
  udp.close();
  pre.close();
  gone.close();
}
await t.end();
