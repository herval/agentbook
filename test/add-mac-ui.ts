#!/usr/bin/env node
// The page an app on a computer signs in with (web/views/auth/AddMac.tsx), in a real browser: at #/add-mac/<hash>, or
// #/add-pc/<hash> for the app on Windows and Linux, on this computer's page, it makes a pairing the app collects with its
// secret, with no link to open; then the computer that claimed it, with its number, and Add, after which the app's poll
// has its sign-in. A PC's is a browser's tab, which stays and says it's done.
// (What the server does of it: phones.ts. The apps' side: mac/App/Sources/AddMac.swift, desktop/src/signin.rs.)
// Each on an agentbook of its own: adding the second would take a passkey's signature.
// Run: node test/add-mac-ui.ts [mac|pc]   (needs Chrome: CHROME=<path>)

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { check, start, until } from "./harness-chrome.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import type { Json } from "./harness-types.ts";

const APPS = [
  { at: "mac", name: "Studio", platform: "macos", title: "Add this Mac", shows: "agentbook for Mac shows this number" },
  { at: "pc", name: "DESKTOP-7", platform: "windows", title: "Add this PC", shows: "the agentbook app shows this number" },
];
const i = APPS.findIndex((x) => x.at === process.argv[2]);
if (i < 0) {
  const failed = APPS.filter((x) => spawnSync(process.execPath, [process.argv[1], x.at], { stdio: "inherit" }).status !== 0);
  process.exit(failed.length ? 1 : 0);
}
const { at, name, platform, title, shows } = APPS[i];
const t = await start(`add-${at}-ui`, 7455 + i * 10, 10);
const { req, cookie } = t;
try {
  // The app opens the page at localhost, where passkeys work, as the page this computer serves.
  const LOCAL = t.URL.replace("127.0.0.1", "localhost");
  const tab = await t.openTab();
  const eq = cookie.indexOf("=");
  await tab.cdp("Network.setCookie", { url: LOCAL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
  const secret = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(secret).digest("base64url");
  await tab.cdp("Page.navigate", { url: `${LOCAL}/#/add-${at}/${hash}` });
  const card = `document.querySelector('[data-auth="${at}"]')`;
  check(await until(() => tab.js(`${card}?.querySelector('h1')?.textContent === ${JSON.stringify(title)}`), 10e3), `the page is ${title} alone`, String(await tab.js("document.body.innerText.slice(0, 200)")));

  const collected = (await until(async () => {
    const a = await req("POST", "/api/auth/phone/link", { body: { secret } });
    return a.state === "ready" ? a : null;
  }, 10e3)) as Json | null;
  const link = collected?.link ? (JSON.parse(Buffer.from(String(collected.link).split("#v1.")[1], "base64url").toString("utf8")) as { u: string; c: string }) : null;
  check(link?.u === LOCAL, `the app collects the pairing's link with its secret, at localhost (${link?.u})`);
  check(!(await tab.js(`!!document.querySelector('[data-mac-open], .phone-qr')`)), "and the page has no link to open nor a code to scan");
  await tab.shot(`add-${at}-waiting`);

  const key = makePasskey(-7, at);
  const code = link!.c;
  const claim = await req("POST", "/api/auth/phone/claim", {
    body: { code, name, platform, key: { id: key.record.id, alg: key.record.alg, spki: key.record.spki }, sig: signPayload(key, { v: 1, kind: "phone.pair", code }, { origin: LOCAL, rpId: "localhost" }) },
  });
  check(claim.status === 200 && !!claim.poll, `the app claims the code (${claim.error || "ok"})`);
  const ask = `document.querySelector('[data-auth="${at}"] [data-phone-ask]')`;
  const number = String(claim.number || "").replace(/(...)(...)/, "$1 $2");
  const wants = JSON.stringify([name, number, shows]);
  check(await until(() => tab.js(`${wants}.every((w) => (${ask}?.innerText || '').includes(w))`), 8000), `then the page shows ${name}, its number, ${number}, and where that shows`, String(await tab.js(`${ask}?.innerText || ''`)));
  await tab.shot(`add-${at}-asking`);

  await tab.js(`${ask}.querySelector('[data-phone-yes]').click()`);
  const added = (await until(async () => {
    const a = await req("POST", "/api/auth/phone/poll", { body: { poll: claim.poll } });
    return a.state === "added" ? a : null;
  }, 10e3)) as Json | null;
  check(!!added?.session?.token, `Add adds ${name}, and the app's poll has its sign-in`);
  if (at === "pc") {
    check(await until(() => tab.js(`${card}?.innerText.startsWith('PC added')`), 8000), "and the tab says so", String(await tab.js("document.body.innerText.slice(0, 200)")));
    await tab.shot("add-pc-added");
  }
} finally {
  await t.end();
}
