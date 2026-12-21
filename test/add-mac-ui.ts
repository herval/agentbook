#!/usr/bin/env node
// agentbook for Mac's sign-in sheet (web/views/auth/AddMac.tsx), in a real browser: at #/add-mac/<hash> on this
// computer's page, it makes a pairing the app collects with its secret, with no link to open; then the Mac that
// claimed it, with its number, and Add, after which the app's poll has its sign-in.
// (What the server does of it: phones.ts. The app's side: mac/App/Sources/AddMac.swift.)
// Run: node test/add-mac-ui.ts   (needs Chrome: CHROME=<path>)

import crypto from "node:crypto";
import { check, start, until } from "./harness-chrome.ts";
import { makePasskey, signPayload } from "./fake-passkey.ts";
import type { Json } from "./harness-types.ts";

const t = await start("add-mac-ui", 7455, 10);
const { req, cookie } = t;
try {
  // The app opens the page at localhost, where passkeys work, as the page this Mac serves.
  const LOCAL = t.URL.replace("127.0.0.1", "localhost");
  const tab = await t.openTab();
  const eq = cookie.indexOf("=");
  await tab.cdp("Network.setCookie", { url: LOCAL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
  const secret = crypto.randomBytes(32).toString("base64url");
  const hash = crypto.createHash("sha256").update(secret).digest("base64url");
  await tab.cdp("Page.navigate", { url: `${LOCAL}/#/add-mac/${hash}` });
  const card = `document.querySelector('[data-auth="mac"]')`;
  check(await until(() => tab.js(`${card}?.querySelector('h1')?.textContent === 'Add this Mac'`), 10e3), "the sheet's page is Add this Mac alone", String(await tab.js("document.body.innerText.slice(0, 300)")));

  const collected = (await until(async () => {
    const a = await req("POST", "/api/auth/phone/link", { body: { secret } });
    return a.state === "ready" ? a : null;
  }, 10e3)) as Json | null;
  const link = collected?.link ? (JSON.parse(Buffer.from(String(collected.link).split("#v1.")[1], "base64url").toString("utf8")) as { u: string; c: string }) : null;
  check(link?.u === LOCAL, `the app collects the pairing's link with its secret, at localhost (${link?.u})`);
  check(!(await tab.js(`!!document.querySelector('[data-mac-open], .phone-qr')`)), "and the page has no link to open nor a code to scan");
  await tab.shot("add-mac-waiting");

  const key = makePasskey(-7, "mac");
  const code = link!.c;
  const claim = await req("POST", "/api/auth/phone/claim", {
    body: { code, name: "Studio", platform: "macos", key: { id: key.record.id, alg: key.record.alg, spki: key.record.spki }, sig: signPayload(key, { v: 1, kind: "phone.pair", code }, { origin: LOCAL, rpId: "localhost" }) },
  });
  check(claim.status === 200 && !!claim.poll, `the Mac claims the code (${claim.error || "ok"})`);
  const ask = `document.querySelector('[data-auth="mac"] [data-phone-ask]')`;
  const number = String(claim.number || "").replace(/(...)(...)/, "$1 $2");
  check(await until(() => tab.js(`(${ask}?.innerText || '').includes('Studio') && (${ask}?.innerText || '').includes(${JSON.stringify(number)})`), 8000), `then the page shows that Mac and its number, ${number}`, String(await tab.js(`${ask}?.innerText || document.body.innerText.slice(0, 300)`)));
  await tab.shot("add-mac-asking");

  await tab.js(`${ask}.querySelector('[data-phone-yes]').click()`);
  const added = (await until(async () => {
    const a = await req("POST", "/api/auth/phone/poll", { body: { poll: claim.poll } });
    return a.state === "added" ? a : null;
  }, 10e3)) as Json | null;
  check(!!added?.session?.token, "Add adds the Mac, and the app's poll has its sign-in");
} finally {
  await t.end();
}
