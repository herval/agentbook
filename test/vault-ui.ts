#!/usr/bin/env node
// Settings › Vault in a real browser: a key added for some workspaces, its panel's switches for them and Rename, and what its
// row says after. What each does to what an agent gets is test/vault.ts's.
// Run: node test/vault-ui.ts   (AGENTBOOK_SHOT_DIR: a folder for its pictures, in light and dark, and on a phone)

import { check, SHOT_DIR, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("vault-ui", 5850, 20);
const { cookie, req } = t;
const post = (p: string, body: unknown = {}) => req("POST", p, { cookie, body });
const kept = async (name: string): Promise<Json> => (await req("GET", "/api/vault", { cookie })).keys.find((k: Json) => k.name === name);

const DLG = "document.querySelector('dialog[open]')";
const LIST = "document.querySelector('#set-vault')";
const words = (el: string) => `(${el}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const row = (scope: string, name: string) => `[...(${scope}?.querySelectorAll('.set-rows li') || [])].find((r) => r.querySelector('.set-name')?.textContent.trim() === ${JSON.stringify(name)})`;
const press = (scope: string, label: string) => `(() => { const b = [...(${scope}?.querySelectorAll('button') || [])].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`;
const flip = (name: string) => `(() => { const i = ${row(DLG, name)}?.querySelector('input[type=checkbox]'); i?.click(); return !!i; })()`;
const fill = (name: string, v: string) => `(() => { const i = ${DLG}?.querySelector('[name="${name}"]'); if (!i) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
const FITS = `document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('dialog[open] .modal-body')].every((b) => b.scrollWidth <= b.clientWidth)`;
type Tab = Awaited<ReturnType<typeof t.openTab>>;
const sees = (tab: Tab, expression: string) => until(() => tab.js(expression), 8000);
async function shot(tab: Tab, name: string) {
  check(await tab.js(FITS), `${name} fits the screen`);
  check(!/\b(it|its|itself|it's)\b/i.test(await tab.js(`${words(LIST)} + ' ' + ${words(DLG)}`)), `${name} never says "it"`);
  if (!SHOT_DIR) return;
  for (const scheme of ["light", "dark"]) {
    await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    await sleep(160);
    await tab.shot(`${name}-${scheme}`);
  }
  await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
}

try {
  for (const repo of ["shop", "platform", "ledger", "blog"]) await post("/api/workspaces", { repo: `acme/${repo}` });
  await post("/api/vault", { name: "OPENAI_API_KEY", value: "sk-proj-aaaaaaaaaaaaaaaaaaaa1234", note: "Evals" });
  const tab = await t.openTab(cookie, 1280, 1000);
  await tab.go("#/people/oscar/settings/vault");
  await sees(tab, `!!${row(LIST, "OPENAI_API_KEY")}`);

  console.log("\n-- a key added for some workspaces");
  await tab.js(press(LIST, "Add key"));
  await sees(tab, `!!${row(DLG, "All workspaces")}`);
  check(await tab.js(`${row(DLG, "All workspaces")}.querySelector('input').checked && !${row(DLG, "shop")}`), "a new key is for all workspaces, on one switch");
  await tab.js(fill("name", "STRIPE_KEY"));
  await tab.js(fill("value", ["sk", "live", "bbbbbbbbbbbbbbbbbbbb9876"].join("_")));
  await tab.js(flip("All workspaces"));
  check(await sees(tab, `!!${row(DLG, "shop")} && !${row(DLG, "shop")}.querySelector('input').checked`), "turned off, each workspace has a switch, off");
  await tab.js(flip("shop"));
  await sleep(100);
  await shot(tab, "add");
  await tab.js(press(DLG, "Add"));
  check(await sees(tab, `!${DLG} && /shop/.test(${words(row(LIST, "STRIPE_KEY"))}) && !/All/.test(${words(row(LIST, "OPENAI_API_KEY"))})`), "added, its row says shop", await tab.js(words(LIST)));
  check((await kept("STRIPE_KEY")).workspaces?.length === 1, "and it's kept for shop alone");
  await shot(tab, "list");

  console.log("\n-- its panel");
  await tab.js(`${row(LIST, "STRIPE_KEY")}.querySelector('.set-name button').click()`);
  check(await sees(tab, `${row(DLG, "shop")}?.querySelector('input').checked && !${row(DLG, "blog")}.querySelector('input').checked`), "each workspace's switch is there as the panel opens");
  await tab.js(flip("blog"));
  check((await until(async () => (await kept("STRIPE_KEY")).workspaces?.length === 2)) && (await sees(tab, `${row(DLG, "blog")}?.querySelector('input').checked && /blog, shop/.test(${words(row(LIST, "STRIPE_KEY"))})`)), "another workspace picked", await tab.js(words(DLG)));
  await shot(tab, "workspaces");
  await tab.js(press(row(DLG, "Name"), "Rename"));
  await sees(tab, `!!${DLG}.querySelector('input[name=name]')`);
  await tab.js(fill("name", "OPENAI_API_KEY"));
  await tab.js(press(DLG, "Save"));
  check(await sees(tab, `/You have OPENAI_API_KEY already/.test(${words(DLG)})`), "a name another key has says so");
  await tab.js(fill("name", "stripe live-key"));
  check(await sees(tab, `!${DLG}.querySelector('.auth-err')`), "and stops saying so as another is typed");
  await shot(tab, "rename");
  await tab.js(press(DLG, "Save"));
  check(await sees(tab, `${DLG}?.querySelector('.viewer-t')?.textContent.trim() === 'STRIPE_LIVE_KEY' && !!${row(LIST, "STRIPE_LIVE_KEY")} && !${row(LIST, "STRIPE_KEY")}`), "renamed, in its panel and on the list", await tab.js(words(DLG)));

  const phone = await t.openTab(cookie, 390, 844);
  await phone.go("#/people/oscar/settings/vault");
  await sees(phone, `!!${row(LIST, "STRIPE_LIVE_KEY")}`);
  check(/STRIPE_LIVE_KEY blog, shop/.test(await phone.js(words(LIST))), "on a phone its row says which workspaces too", await phone.js(words(LIST)));
  await shot(phone, "phone-list");
  await phone.js(`${row(LIST, "STRIPE_LIVE_KEY")}.querySelector('.set-name button').click()`);
  await sees(phone, `!!${row(DLG, "blog")}`);
  await shot(phone, "phone-panel");
  check(!t.errors.length, "no error in the page", t.errors.slice(0, 3).join("\n      "));
} finally {
  await t.end();
}
