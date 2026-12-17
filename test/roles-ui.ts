#!/usr/bin/env node
// What someone who can't edit an artifact is shown of it (plugin/shared/roles.ts), in a real browser: a doc, a page, a
// dashboard, an app and a canvas, as someone who can comment on them and as someone who can only view them. Each says so
// on its head, and has no control they can't use: no editor, no Archive, nothing that changes it, and no comment box for
// who can only view it. Words someone who can comment picks in a doc get Comment, and Suggest, by hand.
// (The panel where the roles are picked: sharing-ui.ts. What the server takes from each: roles.ts.)
// Run: node test/roles-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("roles-ui", 7760, 25);
const { req, cookie } = t;
const b64 = (s: string) => Buffer.from(s).toString("base64");
try {
  const as: Record<string, string> = {};
  for (const [user, name] of [["ed", "Ed Sato"], ["cam", "Cam Ito"], ["vic", "Vic Roy"]]) {
    as[user] = (await req("POST", "/api/auth/test-person", { body: { username: user, display_name: name } })).cookie;
    await req("POST", `/api/people/${user}/contact`, { cookie, body: { act: "ask" } });
    await req("POST", "/api/people/oscar/contact", { cookie: as[user], body: { act: "yes" } });
  }
  const ROLES = { ed: "edit", cam: "comment", vic: "view" };

  // ---------- one of each, all three on it ----------
  const made: Record<string, string> = {};
  const agent = (p: string, body: unknown) => req("POST", `/api/procs/box-1/${p}`, { body });
  made.doc = (await req("POST", "/api/notes", { cookie, body: { title: "Launch plan", text: "We open the beta on Tuesday, to the first two hundred people on the list.\n\n- [ ] Write the email\n- [x] Pick the list\n\n## Pricing\n\nThe pro plan stays at twelve dollars a month.\n\nOne week. One price. One page." } })).id;
  made.page = (await agent("pages", { title: "Beta numbers", widgets: [{ id: "signups", type: "metric", title: "Sign-ups", data: { value: 212 } }, { id: "todo", type: "list", title: "Before Tuesday", data: { items: [{ text: "Write the email", done: false }, { text: "Pick the list", done: true }] } }, { id: "words", type: "note", title: "What it is", data: { text: "How the beta goes, day by day." } }] })).id;
  made.dashboard = (await agent("dashboards", { title: "Checkout health", panels: [{ id: "n", type: "note", title: "What it is", data: { text: "Latency and errors." } }] })).id;
  made.app = (await agent("artifacts", { title: "Guest list", files: { "index.html": b64("<!doctype html><title>Guest list</title><h1>Guest list</h1><p>Forty people</p>") } })).id;
  made.canvas = (await agent("artifacts", { title: "Checkout screens", files: { "canvas.json": b64(JSON.stringify({ boards: { "cart.html": { x: 0, y: 0, w: 600, h: 400, title: "The cart" }, "pay.html": { x: 680, y: 0, w: 600, h: 400 } } })), "cart.html": b64("<!doctype html><h1>Cart</h1>"), "pay.html": b64("<!doctype html><h1>Pay</h1>") } })).id;
  // A second version of each, so there's one to restore.
  await agent("pages", { page: made.page, widgets: [{ id: "signups", type: "metric", data: { value: 240 } }] });
  await agent("dashboards", { dashboard: made.dashboard, panels: [{ id: "n", type: "note", data: { text: "Latency, errors and cost." } }] });
  await agent("artifacts", { artifact: made.app, files: { "index.html": b64("<!doctype html><title>Guest list</title><h1>Guest list</h1><p>Fifty people</p>") } });
  const api = (kind: string) => `/api/${kind === "doc" ? "notes" : "pages"}/${made[kind]}`;
  for (const kind of Object.keys(made)) {
    for (const [user, role] of Object.entries(ROLES)) await req("POST", `${api(kind)}/${kind === "doc" ? "people" : "contributors"}`, { cookie, body: { user, role } });
    await req("POST", kind === "doc" ? `${api(kind)}/comments` : `${api(kind)}/comments`, { cookie, body: { text: "Is this the final one?", quote: kind === "doc" ? "two hundred people" : undefined } });
  }
  check(Object.values(made).every(Boolean), "a doc, a page, a dashboard, an app and a canvas, each with someone who can edit it, comment on it, and view it", JSON.stringify(made));

  // ---------- what each is shown of it ----------
  // What's on the page to press or type in, by its name, outside the app's own bar and sidebar.
  const CONTROLS = `[...document.querySelectorAll('button, a.btn, input, textarea, select, [contenteditable]')].filter((e) => !e.closest('header.top, nav, .install-bar') && e.checkVisibility() && e.getAttribute('contenteditable') !== 'false').map((e) => (e.isContentEditable ? 'types in ' : '') + (e.getAttribute('aria-label') || e.textContent.trim() || e.title || e.placeholder || e.className))`;
  const CHANGES = /^(types in (?!Comment|Reply)|Edit|Archive|Share|Upload|Tidy|Ask|Aa|How it looks|Add (a block|instructions|someone|a )|Keep it up to date|Drag|Restore|Undo v|Rename|Accept|Reject|Delete|Resolve|New thread|What @|What they can do|Take @|Invite|Change)/;
  const hash = (kind: string, tab = "") => `#/${kind === "doc" ? "notes" : "pages"}/${made[kind]}${tab && `/${tab}`}`;
  type Tab = Awaited<ReturnType<typeof t.openTab>>;
  const tabs: Record<string, Tab> = {};
  const controls = async (tab: Tab): Promise<string[]> => (await tab.js(CONTROLS)) || [];
  const changes = async (tab: Tab) => (await controls(tab)).filter((c) => CHANGES.test(c));
  const said = `(document.querySelector('.pg-title .role, .nh-tools .role')?.textContent || '')`;
  const ready = (kind: string) => (kind === "doc" ? "document.querySelectorAll('.blk').length > 4 && !!document.querySelector('.cc')" : "!!document.querySelector('.pg-title h1') && !!document.querySelector('.pg-bar')");
  for (const [user, role] of Object.entries(ROLES)) {
    const tab = (tabs[user] = await t.openTab(as[user], 1280, 900));
    for (const kind of Object.keys(made)) {
      await tab.go(hash(kind));
      await until(() => tab.js(ready(kind)));
      await sleep(400);
      const all = await controls(tab);
      const can = all.filter((c) => CHANGES.test(c));
      if (role === "edit") {
        check((await tab.js(said)) === "" && (can.length > 0 || kind === "dashboard"), `${kind}: who can edit it is shown how, and no word of what they may do`, JSON.stringify(all));
        continue;
      }
      check((await tab.js(said)) === (role === "comment" ? "Can comment" : "View only") && !can.length, `${kind}: who can ${role === "comment" ? "comment on" : "only view"} it is told so, with nothing that changes it`, JSON.stringify([await tab.js(said), can]));
      if (kind === "doc") continue;
      const box = all.some((c) => /^types in Comment/.test(c));
      check(role === "comment" ? box && all.includes("Comments1") : !box && !all.some((c) => /Comment/.test(c)), `${kind}: ${role === "comment" ? "with the comments on it, and a box for theirs" : "no comments on it, and no box for one"}`, JSON.stringify(all));
    }
    // A page's other tabs: its versions, with no Restore, and its people, each one's role a word.
    for (const kind of ["page", "dashboard", "app"]) {
      await tab.go(hash(kind, "versions"));
      if (role === "edit") {
        check(await until(async () => (await changes(tab)).some((c) => /^Undo v2/.test(c)), 5000), `${kind}: who can edit it can undo its last version`, JSON.stringify(await controls(tab)));
        continue;
      }
      const one = `(/v2/.test(document.body.innerText) && /v1/.test(document.body.innerText))`;
      const two = !!(await until(() => tab.js(one), 5000));
      const v = await changes(tab);
      await tab.go(hash(kind, "contributors"));
      await until(() => tab.js(`document.querySelectorAll('section[aria-label="People"] .ctb').length === 4`));
      const roles = await tab.js(`[...document.querySelectorAll('section[aria-label="People"] .ctb')].map((r) => (r.querySelector('b')?.textContent || '') + ' ' + (r.querySelector('.role')?.textContent || '')).join()`);
      const want = "@oscar Owner,@ed Can edit,@cam Can comment,@vic Can view".replace(`@${user}`, "You");
      check(two && !v.length && roles === want && !(await changes(tab)).length && (await controls(tab)).includes("Leave"), `${kind}: its versions to look at and not restore; on People each one's role as a word, and Leave`, JSON.stringify([v, roles, await changes(tab)]));
    }
  }

  // ---------- who can comment, in the doc ----------
  const { cam, vic } = tabs;
  const doc = () => req("GET", api("doc"), { cookie });
  const pickWords = (words: string) => `(() => { for (const b of document.querySelectorAll('.bt')) { const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(${JSON.stringify(words)}); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${words.length}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event('selectionchange')); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true; } } return false; })()`;
  const TOOLS = `[...document.querySelectorAll('.nb-tb button')].map((b) => b.textContent.trim() + (b.disabled ? ' (off)' : '')).join()`;
  for (const tab of [cam, vic]) {
    await tab.go(hash("doc"));
    await until(() => tab.js(ready("doc")));
    await tab.js(pickWords("twelve dollars"));
  }
  check(await until(async () => (await cam.js(TOOLS)) === "Comment,Suggest", 5000), "words picked in the doc by who can comment get Comment and Suggest", String(await cam.js(TOOLS)));
  await sleep(500);
  check((await vic.js(TOOLS)) === "" && !(await vic.js(`!!document.querySelector('.cc .nbox, .cc textarea, .cc input')`)), "by who can only view it, nothing, and its comments have no box to answer in", String(await vic.js(TOOLS)));
  await cam.shot("doc-cam-words");
  // Suggest: other words for them.
  const suggest = `[...document.querySelectorAll('.nb-tb button')].find((b) => b.textContent.trim() === 'Suggest')`;
  await cam.js(`${suggest}.click()`);
  await until(() => cam.js(`document.activeElement?.getAttribute('aria-label') === 'What it should say instead'`));
  await cam.type("ten dollars");
  await cam.shot("doc-cam-suggest");
  await cam.key("Enter");
  const suggested = await until(async () => (await doc()).suggestions?.find((x: Json) => x.by?.user === "cam"), 6000);
  const text = String((await doc()).text);
  check(suggested?.find === "twelve dollars" && suggested.replace === "ten dollars" && /twelve dollars a month/.test(text), "what they type in its place is a suggestion, and the doc still says what it said", JSON.stringify([suggested, text]));
  check(await until(() => cam.js(`document.querySelector('del.sg')?.textContent === 'twelve dollars' && document.querySelector('ins.sg')?.textContent === 'ten dollars'`), 6000), "struck out and written in where it goes");
  const acts = await changes(cam);
  check(!acts.some((c) => /^(Accept|Reject)/.test(c)), "with no Accept or Reject for them", JSON.stringify(acts));
  await cam.shot("doc-cam-suggested");
  // Words the doc has more than once can't say which: Suggest is off, Comment isn't.
  await cam.js(pickWords("One p"));
  check(await until(async () => (await cam.js(TOOLS)) === "Comment,Suggest (off)", 5000), "words it has twice get Comment only", String(await cam.js(TOOLS)));
  // Comment, by the button and by its key.
  await cam.js(pickWords("the first"));
  await until(async () => /^Comment/.test(String(await cam.js(TOOLS))));
  await cam.js(`[...document.querySelectorAll('.nb-tb button')][0].click()`);
  await until(() => cam.js(`!!document.activeElement?.closest('.cc, .nc, aside, [class*=rail]') && document.activeElement.matches('.nbox, textarea, [contenteditable]')`), 5000);
  await cam.type("Who are they?");
  await cam.key("Enter");
  check(await until(async () => (await doc()).comments?.some((c: Json) => c.quote === "the first" && c.msgs[0].text === "Who are they?" && c.msgs[0].by.user === "cam"), 6000), "Comment says something on them", JSON.stringify((await doc()).comments));
  check(await until(async () => (await controls(cam)).some((c) => /^Resolve/.test(c)), 4000), "their own comment is theirs to resolve", JSON.stringify(await controls(cam)));
  // It's oscar's to settle.
  const mine = await t.openTab();
  await mine.go(hash("doc"));
  check(await until(async () => (await controls(mine)).some((c) => /^Accept/.test(c)), 8000), "the owner is asked to accept it", JSON.stringify(await controls(mine)));
  await mine.shot("doc-owner-suggested");

  // ---------- who's on the doc, and leaving it ----------
  await vic.go(hash("doc"));
  await until(() => vic.js(ready("doc")));
  await vic.js(`[...document.querySelectorAll('.nh-tools button')].find((b) => b.textContent.trim() === 'People').click()`);
  const rows = `[...document.querySelectorAll('section[aria-label="People"] .ctb')].map((r) => (r.querySelector('b')?.textContent || '') + ' ' + (r.querySelector('.role')?.textContent || '') + (r.querySelector('button')?.textContent || '')).join()`;
  check(await until(async () => (await vic.js(rows)) === "@oscar Owner,@ed Can edit,@cam Can comment,You Can viewLeave", 5000), "People says what each may do, with Leave on your own row and nothing to pick", String(await vic.js(rows)));
  await vic.shot("doc-viewer-people");

  // ---------- a page, commented on ----------
  await cam.go(hash("page"));
  await until(() => cam.js(`!!document.querySelector('.talk-foot .nbox')`));
  await cam.js(`document.querySelector('.talk-foot .nbox').focus()`);
  await cam.type("Is this since Monday?");
  await cam.key("Enter");
  check(await until(async () => (await req("GET", api("page"), { cookie })).comments?.some((c: Json) => c.msgs[0].text === "Is this since Monday?" && c.msgs[0].by.user === "cam"), 6000), "who can comment on a page says something on it");

  // ---------- a role changed while they look ----------
  await vic.go(hash("page"));
  await until(() => vic.js(ready("page")));
  await req("POST", `${api("page")}/contributors`, { cookie, body: { user: "vic", role: "comment" } });
  check(await until(async () => (await vic.js(said)) === "Can comment" && (await controls(vic)).some((c) => /^types in Comment/.test(c)), 8000), "let comment on it while they look, they get the box without a reload", JSON.stringify([await vic.js(said), await controls(vic)]));
  await req("POST", `${api("page")}/contributors`, { cookie, body: { user: "vic", role: "view" } });
  check(await until(async () => (await vic.js(said)) === "View only" && !(await controls(vic)).some((c) => /Comment/.test(c)), 8000), "and lose it when it's taken back", JSON.stringify(await controls(vic)));

  // ---------- left ----------
  const ed = tabs.ed;
  await ed.go(hash("doc"));
  await until(() => ed.js(`!!document.querySelector('.nh-tools')`));
  await ed.js(`[...document.querySelectorAll('.nh-tools button')].find((b) => b.textContent.trim() === 'People').click()`);
  await until(() => ed.js(`!!document.querySelector('section[aria-label="People"] .ctb button')`));
  await ed.js(`[...document.querySelectorAll('section[aria-label="People"] .ctb button')].find((b) => b.textContent.trim() === 'Leave').click()`);
  check(await until(async () => !(await doc()).people?.some((x: Json) => x.user === "ed") && /artifacts/.test(String(await ed.js("location.hash"))), 6000), "Leave takes them off it, and back to the docs", String(await ed.js("location.hash")));

  // ---------- each, light and dark, at both widths ----------
  for (const [user, name] of [["cam", "commenter"], ["vic", "viewer"]]) {
    for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
      const tab = await t.openTab(as[user], w, w === 390 ? 844 : 900);
      for (const scheme of ["light", "dark"]) {
        await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
        for (const kind of ["doc", "page"]) {
          await tab.go(hash(kind));
          await until(() => tab.js(kind === "doc" ? "document.querySelectorAll('.blk').length > 4" : "!!document.querySelector('.pg-title h1')"));
          await tab.js(`document.querySelector('.install-bar [aria-label="Dismiss install banner"], [aria-label="Dismiss install banner"]')?.click()`);
          await sleep(500);
          if (scheme === "light") check(await tab.js(`document.documentElement.scrollWidth <= ${w} && [...document.querySelectorAll('.nh-tools > *, .pg-title > *')].every((e) => e.getBoundingClientRect().right <= ${w})`), `${name}, a ${kind} at ${w}: its head fits`);
          await tab.shot(`${kind}-${name}-${size}-${scheme}`);
        }
      }
    }
  }
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
check(!t.errors.length, "nothing threw in the browser", t.errors.join("\n").slice(0, 600));
await t.end();
