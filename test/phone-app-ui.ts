#!/usr/bin/env node
// The page inside agentbook's app, in a real browser with a stand-in for a phone around it: the phone's key signs in and
// signs commands, as the app's does (web/lib/shell.ts). Once the sign-in runs out the page signs in again by itself.
// Signed out in Settings, it stays out, opened again too, until Sign in is pressed. Remove, for the phone in your hand:
// its key goes off the page's list with it. And Sign out everywhere else, in a browser with a passkey: the phone and the
// Mac are off the page, and one signature takes both their keys off.
// Run: node test/phone-app-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";
import { type Passkey, makePasskey, signPayload } from "./fake-passkey.ts";
import type { Json } from "./harness-types.ts";

const t = await start("phone-app-ui", 7475, 15, () => ({ AGENTBOOK_PHONE_LOCAL: "1" }));
try {
  // The page as a phone has it, at a name: passkeys take none at an address.
  const site = { origin: t.URL.replace("127.0.0.1", "localhost"), rpId: "localhost" };
  const key = makePasskey(-7, "phone");
  const ask = (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => fetch(site.origin + p, { method, headers: { "content-type": "application/json", origin: site.origin, cookie }, ...(body ? { body: JSON.stringify(body) } : {}) }).then((r) => r.json());
  const me = (method: string, p: string, body?: unknown) => ask(method, p, body, t.cookie);
  const app = (p: string, body: object) => ask("POST", p, body);
  // A phone, or a Mac, paired: `by` signs your yes, once you have a passkey. -> its sign-in.
  const pair = async (k: Passkey, by: Passkey | null, name = "iPhone", platform = "ios"): Promise<string> => {
    const pairing = await me("POST", "/api/phones/pair", { origin: site.origin });
    const code = JSON.parse(Buffer.from(String(pairing.link).split("#v1.")[1], "base64url").toString("utf8")).c;
    const { id, alg, spki } = k.record;
    const { poll } = await app("/api/auth/phone/claim", { code, name, platform, key: { id, alg, spki }, sig: signPayload(k, { v: 1, kind: "phone.pair", code }, site) });
    const yes = await me("POST", `/api/phones/pair/${pairing.id}/approve`, {});
    if (by) await me("POST", `/api/phones/pair/${pairing.id}/approve`, { signed: { envelope: yes.sign, sig: signPayload(by, yes.sign, site) } });
    return (await app("/api/auth/phone/poll", { poll })).session.token;
  };
  const kid = key.record.id;
  let session = await pair(key, null);
  const phones = async () => (await me("GET", "/api/phones")).phones as Json[];

  const tab = await t.openTab("", 390, 844);
  // What the page asks of the app comes here (Runtime.addBinding), and the answer goes back in.
  const asked: string[] = [];
  const setCookie = () => tab.cdp("Network.setCookie", { url: site.origin, name: "agentbook_session", value: session, httpOnly: true });
  const answer = async (ask: string, body: Json): Promise<object> => {
    if (ask === "sign") return signPayload(key, JSON.parse(body.what), site);
    if (ask !== "signin") return {};
    const { nonce } = await app("/api/auth/phone/nonce", {});
    const r = await app("/api/auth/phone/signin", { nonce, origin: site.origin, sig: signPayload(key, { v: 1, kind: "phone.signin", nonce }, site) });
    if (!r.session) throw new Error(r.error);
    session = r.session.token;
    await setCookie();
    return {};
  };
  await tab.cdp("Page.enable");
  await tab.cdp("Runtime.addBinding", { name: "toApp" });
  tab.on("Runtime.bindingCalled", async ({ payload }) => {
    const { id, ask, body } = JSON.parse(payload);
    asked.push(ask);
    const said = await answer(ask, body).then((x) => ({ ok: x }), (e) => ({ no: e.message }));
    await tab.js(`window.fromApp(${JSON.stringify(id)}, ${JSON.stringify(said)})`);
  });
  await tab.cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (window === top) {
      const waiting = new Map();
      window.fromApp = (id, r) => { const w = waiting.get(id); waiting.delete(id); r.no ? w[1](new Error(r.no)) : w[0](r.ok); };
      Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "ios", key: ${JSON.stringify(kid)}, request: (ask, body) => new Promise((ok, no) => {
        const id = String(Math.random());
        waiting.set(id, [ok, no]);
        window.toApp(JSON.stringify({ id, ask, body }));
      }) }) });
    }`,
  });
  // As the app loads the page: with the sign-in it keeps.
  let loads = 0;
  const open = async (hash = "#/") => {
    await setCookie();
    await tab.cdp("Page.navigate", { url: `${site.origin}/?app=${++loads}${hash}` });
  };
  const inside = () => tab.js("!!document.querySelector('header.top') && !document.querySelector('[data-auth]')");
  const outside = () => tab.js("!!document.querySelector('[data-auth=phone]')");
  const button = (text: string) => `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute("aria-label") === ${JSON.stringify(text)})`;
  const press = (text: string) => until(() => tab.js(`(() => { const b = ${button(text)}; b?.click(); return !!b; })()`));

  await open();
  check(await until(inside), "the page opens in the app, signed in");

  // ---------- the sign-in runs out ----------
  // Ended on the server, with nothing said to the page: the app's own, by the token the app keeps.
  const runsOut = () => ask("POST", "/api/auth/logout", {}, `agentbook_session=${session}`);
  await runsOut();
  check(await until(async () => asked.includes("signin")), "once its sign-in is over, the app's key signs it in again by itself");
  check(await until(inside), "and the page is back");

  // ---------- you sign out ----------
  asked.length = 0;
  await open("#/people/oscar/settings/signout");
  check(await until(() => tab.js(`!!(${button("Sign out of this phone")})`)), "Settings has Sign out, of this phone");
  await tab.shot("phone-app-signout");
  await press("Sign out of this phone");
  check(await until(outside), "pressed, the page is signed out");
  await sleep(1200);
  check(!asked.includes("signin") && (await outside()), `and stays out (${asked.join()})`);
  check((await phones())[0].seen === null, "its sign-in is over on the server");
  await open();
  await until(outside);
  await sleep(1200);
  check(!asked.includes("signin") && (await outside()), "opened again, it's still out");
  await tab.shot("phone-app-signed-out");
  // Another tab, as agentbook for Mac has: out with it, and back with it.
  const other = await t.openTab("", 390, 844);
  await other.cdp("Page.navigate", { url: `${site.origin}/?other=1` });
  check(await until(() => other.js("!!document.querySelector('[data-auth]')")), "another tab is out too");
  await press("Sign in");
  check((await until(inside)) && asked.includes("signin"), "Sign in signs in, with the phone's key");
  check(await until(() => other.js("!!document.querySelector('header.top') && !document.querySelector('[data-auth]')")), "and the other tab is back with it");
  asked.length = 0;
  await runsOut();
  check((await until(async () => asked.includes("signin"))) && (await until(inside)), "after that, a sign-in that runs out comes back by itself again");

  // ---------- Remove, for the phone in your hand ----------
  asked.length = 0;
  await open("#/people/oscar/settings/phones");
  check(await until(() => tab.js(`[...document.querySelectorAll("#set-phones li")].some((r) => /iPhone/.test(r.textContent) && /This phone/.test(r.textContent))`)), "it's This phone under Phones");
  await tab.js(`document.querySelector("#set-phones li button").click()`);
  await press("Remove");
  await tab.shot("phone-app-remove");
  await press("Remove iPhone?");
  check(await until(outside), "Remove signs it out");
  const left = await me("GET", "/api/passkeys");
  check(!(await phones()).length && !left.passkeys.length && asked.includes("sign"), `its key signed itself off, and the phone is off the list (${JSON.stringify(left.passkeys)}, ${asked.join()})`);
  await sleep(800);
  check(!asked.includes("signin"), "it doesn't sign in again by itself");
  await tab.shot("phone-app-removed");
  await press("Sign in");
  const removed = () => tab.js("/This device was removed/.test(document.querySelector('.auth-err')?.textContent || '')");
  check(await until(removed), "nor when asked: the phone was removed");

  // ---------- Sign out everywhere else, in a browser with a passkey ----------
  const mine = makePasskey(-7, "my Mac");
  const { challenge } = await me("POST", "/api/passkeys/options", {});
  await me("POST", "/api/passkeys", { ...mine.record, clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin: site.origin })).toString("base64url") });
  session = await pair(key, mine);
  await pair(makePasskey(-7, "mac"), mine, "Mac", "macos");
  await open();
  check(await until(inside), "added again, the phone is back in");
  const web = await t.openTab(t.cookie, 1280, 900);
  await web.cdp("WebAuthn.enable");
  const { authenticatorId } = (await web.cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).result;
  await web.cdp("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: Buffer.from(mine.record.id, "base64url").toString("base64"), isResidentCredential: false, rpId: site.rpId, privateKey: mine.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), signCount: 1 } });
  await web.cdp("Page.enable");
  await web.cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.prompts = 0; const get = navigator.credentials.get; navigator.credentials.get = function (x) { window.prompts++; return get.call(this, x); };" });
  const prompts = () => web.js("window.prompts") as Promise<number>;
  const eq = t.cookie.indexOf("=");
  await web.cdp("Network.setCookie", { url: site.origin, name: t.cookie.slice(0, eq), value: t.cookie.slice(eq + 1), httpOnly: true });
  await web.cdp("Page.navigate", { url: `${site.origin}/?web=1#/people/oscar/settings` });
  const row = () => web.js(`[...document.querySelectorAll("#set-signout li")].find((r) => /Everywhere else/.test(r.textContent))?.innerText.replace(/\\s+/g, " ") || ""`) as Promise<string>;
  const pressed = (text: string) => until(() => web.js(`(() => { const b = ${button(text)}; b?.click(); return !!b; })()`));
  const toast = () => web.js("document.querySelector('.toast')?.textContent || ''") as Promise<string>;
  check(await until(async () => (await row()) === "Everywhere else Also removes iPhone and Mac. Sign out"), `Everywhere else says which go with it (${await row()})`);
  await web.js(`document.querySelector("#set-signout").scrollIntoView({ block: "center" })`);
  await web.shot("phone-app-elsewhere");
  await pressed("Sign out everywhere else");
  await sleep(300);
  check(/Sign out everywhere else\?$/.test(await row()) && (await phones()).length === 2, "the first press only asks");
  await web.shot("phone-app-elsewhere-sure");
  await pressed("Sign out everywhere else?");
  check(await until(async () => (await toast()) === "Signed out everywhere else."), `the second signs out (${await toast()})`);
  check(!(await phones()).length && (await until(async () => (await row()) === "Everywhere else Sign out")), "the phone and the Mac are off the list, and the row asks for nothing more");
  check((await me("GET", "/api/passkeys")).passkeys.map((k: Json) => k.name).join() === "my Mac" && (await prompts()) === 1, `with one signature for both keys (${await prompts()})`);
  await web.shot("phone-app-elsewhere-done");
  check(await until(removed), "and the phone's page says the phone was removed");
  // Nobody at the browser's Touch ID: the phone is off all the same, and the toast says whose key is left.
  await pair(makePasskey(-7, "phone 2"), mine);
  await web.cdp("Page.navigate", { url: `${site.origin}/?web=2#/people/oscar/settings` });
  await until(async () => /Also removes iPhone\./.test(await row()));
  await web.cdp("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await pressed("Sign out everywhere else");
  await sleep(300);
  await pressed("Sign out everywhere else?");
  check((await until(async () => (await toast()) === "Signed out everywhere else. Still to remove under Passkeys: iPhone.")) && !(await phones()).length, `not signed, the phone is off, and its key is still to remove (${await toast()})`);
  await web.shot("phone-app-elsewhere-unsigned");
  check(!t.errors.length, `no errors on the page (${t.errors.slice(0, 2).join(" | ")})`);
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  await t.end();
}
