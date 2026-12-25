#!/usr/bin/env node
// Add phone on a page with no address for a phone, in a real browser, with a stand-in for tailscale (fake-tailscale.ts):
// pressing Add opens one, then shows it as a code for the phone's camera, with the iPhone app's code a press away. What
// stands in the way is said, with the button that puts it right, and it goes on by itself once that's done. Address has
// it from then on, with Turn off.
// Run: node test/phone-address-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
let TS = "";
const set = (state: object) => fs.writeFileSync(TS, JSON.stringify({ serve: {}, ...state }));
const ts = (): Json => JSON.parse(fs.readFileSync(TS, "utf8"));
const change = (state: object) => fs.writeFileSync(TS, JSON.stringify({ ...ts(), ...state }));

const t = await start("phone-address-ui", 7590, 15, (home) => {
  TS = path.join(home, "ts.json");
  const bin = path.join(home, "tailscale");
  fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
  set({});
  return { AGENTBOOK_HARNESS_ONE: "1", AGENTBOOK_HARNESS_SERVER_URL: "", AGENTBOOK_TAILSCALE: bin, FAKE_TAILSCALE: TS, AGENTBOOK_ADDRESS_CHECK_MS: "0" };
});
const AT = "mybox.tail0.ts.net:4443";
const HERE = "#/people/oscar/settings/phones";
try {
  const tab = await t.openTab();
  const dialog = "dialog.modal--phone";
  const text = (sel: string) => tab.js(`(document.querySelector(${JSON.stringify(sel)})?.innerText || "").replace(/\\s+/g, " ").trim()`) as Promise<string>;
  const says = (sel: string, re: RegExp) => until(async () => re.test(await text(sel)));
  const code = () => tab.js(`document.querySelector("${dialog} .phone-qr")?.dataset.link || ""`) as Promise<string>;
  const press = (label: string, within = "dialog[open]") => until(() => tab.js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${within} :is(button, a)`)})].find((x) => (x.getAttribute("aria-label") || x.innerText).trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`));
  const hash = () => tab.js("location.hash") as Promise<string>;
  const closed = () => until(() => tab.js(`!document.querySelector("${dialog}[open]")`));

  await tab.go(HERE);
  check(await says("#set-phones", /^Phones( and Macs)? .*No phones yet\.$/), "Settings has no phones yet", await text("#set-phones"));
  check(!ts().asked?.some((x: string) => /serve --bg/.test(x)), "and nothing is opened by looking");

  // ---------- Add opens it, then has the code ----------
  change({ slow: 1200 });
  await tab.click("#set-phones [data-phone-add]");
  check(await says(dialog, /Opening an address for phones\. Up to a minute\./), "Add opens this page's address for phones", await text(dialog));
  await tab.shot("phone-address-opening");
  check((await until(code)) === `https://${AT}/`, "then shows it as a code, which the phone's camera opens", await code());
  check(/On the phone, turn on Tailscale with the same account, then scan\./.test(await text(dialog)) && (await text(dialog)).includes(AT), "with what the phone needs, and the address to type", await text(dialog));
  await tab.shot("phone-address-code");
  await press("Use the iPhone app");
  const link = await until(async () => /^agentbook:\/\/pair#v1\./.test(await code()) && (await code()));
  check(link && JSON.parse(Buffer.from(String(link).split("#v1.")[1], "base64url").toString("utf8")).u === `https://${AT}`, "a phone with the app has a code of its own, for the same address", link);
  await tab.shot("phone-address-app");
  await press("Use the browser");
  check((await until(code)) === `https://${AT}/`, "and back");
  await tab.js("window.stay = 1");
  await press("Close");
  check((await closed()) && (await hash()) === HERE && (await tab.js("window.stay")) === 1, "closed, it's Settings again", await hash());

  // ---------- Address, with Turn off ----------
  check(await says("#set-phones", new RegExp(`Address ${AT}`)), "Address has it from then on", await text("#set-phones"));
  await tab.shot("phone-address-row");
  await press("Address", "#set-phones");
  check((await text("dialog[open]")) === `Address ${AT} Copy Turn off`, "with Copy and Turn off", await text("dialog[open]"));
  await tab.shot("phone-address-panel");
  await press("Turn off");
  check(await press("Turn off for every phone?"), "Turn off asks first", await text("dialog[open]"));
  check(await says("#set-phones", /No phones yet\.$/), "off, there's none", await text("#set-phones"));
  check(!Object.keys(ts().serve.TCP || {}).length, "in Tailscale either", ts().serve);

  // ---------- what stands in the way ----------
  set({ asks: true });
  await tab.click("#set-phones [data-phone-add]");
  check(await says(dialog, /No address for phones Tailscale wants your approval first\. Open Tailscale/), "a tailnet with no https yet: Open Tailscale, where that's allowed", await text(dialog));
  check((await tab.js(`document.querySelector("${dialog} .err-box a")?.href`)) === "https://login.tailscale.com/f/serve?node=abc", "with Tailscale's own link");
  await tab.shot("phone-address-approve");
  change({ asks: false });
  await tab.js(`window.dispatchEvent(new Event("focus"))`);
  check((await until(code)) === `https://${AT}/`, "allowed there, it goes on as you come back", await text(dialog));
  await press("Close");
  await closed();
  await press("Address", "#set-phones");
  await press("Turn off");
  await press("Turn off for every phone?");
  await says("#set-phones", /No phones yet\.$/);
  set({ stopped: true });
  await tab.click("#set-phones [data-phone-add]");
  check(await says(dialog, /Tailscale isn't running on this machine, or isn't signed in\. Try again/), "Tailscale off: Try again", await text(dialog));
  await tab.shot("phone-address-off");
  set({});
  await press("Try again");
  check((await until(code)) === `https://${AT}/`, "which goes on once it's there", await text(dialog));

  // ---------- the machine's name, as long as one gets ----------
  const LONG = "oscars-macbook-pro-16-inch.tail00371c.ts.net:4443";
  await press("Close");
  await closed();
  await press("Address", "#set-phones");
  await press("Turn off");
  await press("Turn off for every phone?");
  await says("#set-phones", /No phones yet\.$/);
  set({ name: LONG.split(":")[0] });
  await tab.click("#set-phones [data-phone-add]");
  check((await until(code)) === `https://${LONG}/`, "a long name", await text(dialog));

  // ---------- the dialog's own address: agentbook for Mac can load the page at another one while it's open ----------
  check((await hash()) === `${HERE}?open=add`, "the dialog is in the page's address", await hash());
  await tab.go(`${HERE}?open=add`);
  check((await until(code)) === `https://${LONG}/`, "so the page opened again there has it open too");
  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  const wide = await tab.js(`(() => { const b = document.querySelector("${dialog}").getBoundingClientRect(); const out = [...document.querySelectorAll("${dialog} *")].filter((e) => e.getBoundingClientRect().right > b.right + 1).map((e) => e.className || e.tagName); return b.width <= 390 && !out.length ? "" : [b.width, ...out].join(); })()`);
  check(wide === "", "in a narrow window everything in it fits", wide);
  await tab.shot("phone-address-narrow");
  await press("Close");
  await closed();
  await tab.js(`document.querySelector("#set-phones").scrollIntoView({ block: "center" })`);
  const row = await tab.js(`(() => { const c = document.querySelector("#set-phones").getBoundingClientRect(); return [...document.querySelectorAll("#set-phones *")].filter((e) => e.getBoundingClientRect().right > c.right + 1).map((e) => e.className || e.tagName).join(); })()`);
  check(row === "", "and in its card", row);
  await tab.shot("phone-address-narrow-card");
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} catch (e) {
  check(false, "the test ran", e.stack || e);
}
await t.end();
