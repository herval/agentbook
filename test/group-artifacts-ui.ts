#!/usr/bin/env node
// A group's Artifacts box (web/components/groups/Home.tsx), in a real browser: its dashboards, pages and docs in one
// list; the box adds one of yours of either kind, or makes a doc or a dashboard by the title typed; × takes one out;
// and in a group with other people, who'll see one is said first.
// Run: node test/group-artifacts-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("group-artifacts-ui", 7535, 15);
const { req, cookie } = t;
try {
  const bob = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  await req("POST", "/api/people/bob/contact", { cookie, body: { act: "ask" } });
  await req("POST", "/api/people/oscar/contact", { cookie: bob, body: { act: "yes" } });
  await req("POST", "/api/pages", { cookie, body: { title: "Import times" } });
  await req("POST", "/api/notes", { cookie, body: { title: "Import plan" } });
  const alone = (await req("POST", "/api/groups", { cookie, body: { name: "Billing" } })).id as string;
  const shared = (await req("POST", "/api/groups", { cookie, body: { name: "Checkout" } })).id as string;
  await req("POST", `/api/groups/${shared}/members`, { cookie, body: { user: "bob" } });

  const tab = await t.openTab(cookie, 1440, 1000);
  // The right column's card: the narrow copy of it is hidden at this width.
  const CARD = `[...document.querySelectorAll('.gthings')].find((e) => e.checkVisibility())`;
  const text = () => tab.js(`(${CARD}?.innerText || '').replace(/\\s+/g, ' ').trim()`).then(String);
  const rows = () => tab.js(`[...(${CARD}?.querySelectorAll('.gwips .t') || [])].map((e) => e.textContent)`) as Promise<string[]>;
  const list = () => tab.js(`[...(${CARD}?.querySelectorAll('.find-list .fb-nm') || [])].map((e) => e.textContent)`) as Promise<string[]>;
  const has = (...names: string[]) => until(async () => { const r = await rows(); return r?.length === names.length && names.every((n) => r.includes(n)); }, 8000);
  const focus = () => tab.js(`(() => { const i = ${CARD}.querySelector('input'); i.blur(); i.focus(); })()`);
  const pick = (name: string) => tab.js(`(() => { const b = [...${CARD}.querySelectorAll('.find-list .fb-row')].find((x) => x.textContent.includes(${JSON.stringify(name)})); b?.click(); return !!b; })()`);

  // ---------- one box ----------
  await tab.go(`#/groups/${alone}`);
  check(await until(async () => (await text()) === "Artifacts All yours No artifacts yet."), "one Artifacts box, with nothing in it", await text());
  const heads = String(await tab.js(`[...document.querySelectorAll('.rail-h')].filter((h) => h.checkVisibility()).map((h) => h.textContent).join('|')`));
  check(!/Docs|Dashboards/.test(heads), "and no box of docs or dashboards alone", heads);
  await tab.shot("empty");

  // ---------- yours ----------
  await focus();
  const all = (await until(async () => (await list()).length && (await list()), 5000)) || [];
  check(all.includes("Import times") && all.includes("Import plan") && !all.some((x) => x.startsWith("New ")), "the box lists his dashboard and his doc", String(all));
  check((await pick("Import times")) && (await has("Import times")), "the dashboard goes in", await text());
  await focus();
  await sleep(200);
  check(!(await list()).includes("Import times"), "and is no longer listed", String(await list()));
  check((await pick("Import plan")) && (await has("Import times", "Import plan")), "the doc goes in the same list", await text());

  // ---------- a new one ----------
  await focus();
  await tab.type("Launch notes");
  await until(async () => (await list()).length === 2, 4000);
  check((await list()).join("|") === 'New doc "Launch notes"|New dashboard "Launch notes"', "a title nothing has offers a doc or a dashboard", String(await list()));
  check(!(await tab.js(`!!${CARD}.querySelector('.find-list .tf-h')`)), "with no heading of his over them");
  await tab.shot("new");
  await tab.key("Enter");
  check(await has("Import times", "Import plan", "Launch notes"), "Enter makes the doc", await text());
  check(/^Made the doc "Launch notes" in Billing\./.test(String(await tab.js(`document.querySelector('.toast')?.textContent`))), "and says so");
  await focus();
  await tab.type("Launch numbers");
  await until(async () => (await list()).length === 2, 4000);
  check((await pick("New dashboard")) && (await has("Import times", "Import plan", "Launch notes", "Launch numbers")), "a dashboard is made from the same box", await text());
  const kinds = String(await tab.js(`[...${CARD}.querySelectorAll('.gwips a')].map((a) => a.textContent + ' ' + a.getAttribute('href')).join('|')`));
  check(/Launch notes[^|]*#\/notes\//.test(kinds) && /Launch numbers[^|]*#\/pages\//.test(kinds), "each opens as what each is", kinds);
  const icons = (await tab.js(`['Launch notes', 'Launch numbers'].map((n) => [...${CARD}.querySelectorAll('.gwips li')].find((l) => l.textContent.includes(n)).querySelector('.gi-ico svg')?.innerHTML)`)) as string[];
  check(icons[0] && icons[1] && icons[0] !== icons[1], "a doc and a dashboard have icons of their own", String(icons));
  await tab.shot("full");

  // ---------- × ----------
  await tab.js(`[...${CARD}.querySelectorAll('.gwips li')].find((l) => l.textContent.includes('Import plan')).querySelector('[aria-label="Take out"]').click()`);
  check(await has("Import times", "Launch notes", "Launch numbers"), "× takes a doc out", await text());

  // ---------- a group with bob in it ----------
  await tab.go(`#/groups/${shared}`);
  await until(async () => /^Artifacts/.test(await text()));
  for (const name of ["Import plan", "Import times"]) {
    await focus();
    await until(async () => (await list()).includes(name), 5000);
    await pick(name);
    const ask = String(await until(() => tab.js(`${CARD}.querySelector('.gnote-ask')?.innerText`), 5000));
    check(ask.includes(`@bob will see "${name}"`) && !(await rows()).includes(name), `who'll see "${name}" is said first`, ask);
    await tab.js(`${CARD}.querySelector('.gnote-ask .btn').click()`);
    check(await until(async () => (await rows()).includes(name), 6000), "and in once he says so", await text());
  }
  check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
} finally {
  await t.end();
}
