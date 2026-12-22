#!/usr/bin/env node
// A page and a doc shared with someone on another agentbook, from the Share button to them reading each:
//   - shared while their agentbook is off: the one who shares is told, at once and in Shared with, and the invite goes the
//     moment the other is back (the retry here is a minute away, so only being back can send it);
//   - at theirs, with a page already open: a count beside Artifacts, a row with Accept and Decline on top of Artifacts, and a row in
//     quick search; a copied link leads to those two, not to "Nothing here";
//   - Accept says yes and shows the page, whose tile stays in Artifacts, under Shared with you; Decline takes the row away;
//   - an agent of theirs isn't told of any of these;
//   - archived by alice, the doc's tile goes, and comes back with the doc; taken off the page, that tile goes.
// Two agentbooks and a real browser. Run: node test/shared-with-you.ts

import fs from "node:fs";
import path from "node:path";
import { browserFor, hasChrome } from "./harness-chrome.ts";
import { answer, check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import type { Json } from "./harness-types.ts";

await twoContacts("shared-with-you", [7500, 7540], async ({ alice, bob, stop, start }) => {
  const pageId = (await post(alice, "/api/pages", { title: "How Muse works", about: "What Muse does, step by step." })).id as string;
  const docId = (await post(alice, "/api/notes", { title: "Launch plan", text: "We launch on Tuesday." })).id as string;
  const other = (await post(alice, "/api/notes", { title: "Old ideas", text: "None." })).id as string;
  const elsewhere = async (kind: string, id: string) => ((await get(alice, `/api/spaces/${kind}/${encodeURIComponent(id)}/elsewhere`)).people || []).find((p: Json) => p.username === "bob");

  // ---------- shared while bob's agentbook is off ----------
  await stop(bob);
  const first = await post(alice, `/api/pages/${encodeURIComponent(pageId)}/contributors`, { user: "bob", role: "view" });
  check(first.asked === true, `the page is shared: bob is asked (${JSON.stringify(first).slice(0, 160)})`);
  const waits = await until(async () => {
    const p = await elsewhere("page", pageId);
    return p?.sent === false && p.off ? p : null;
  }, 15e3);
  check(!!waits && !Number.isNaN(Date.parse(waits.off)), `Shared with knows the invite wasn't delivered, and since when bob's agentbook is off (${JSON.stringify(waits)})`);
  const second = await post(alice, `/api/notes/${encodeURIComponent(docId)}/people`, { user: "bob", role: "view" });
  check(second.asked === true && !!second.off, `sharing with someone who's off says so at once (${JSON.stringify(second).slice(0, 160)})`);
  await post(alice, `/api/notes/${encodeURIComponent(other)}/people`, { user: "bob", role: "view" });

  const chrome = hasChrome ? await browserFor("shared-a", alice.base, alice.cookie) : null;
  if (chrome) {
    const tab = await chrome.openTab(alice.cookie);
    await tab.go("#/");
    await pastSetup(tab);
    await tab.go(`#/pages/${encodeURIComponent(pageId)}`);
    await until(() => tab.js(`[...document.querySelectorAll("button")].some((b) => /^Share/.test(b.innerText.trim()))`), 10e3);
    await tab.js(`[...document.querySelectorAll("button")].find((b) => /^Share/.test(b.innerText.trim())).click()`);
    const said = await until(() => tab.js(`(document.body.innerText.match(/Not delivered: agentbook offline, last online [^\\n]+/) || [])[0] || null`), 10e3);
    check(!!said, `the Share panel says so (${said})`);
    await tab.shot("sharer-not-delivered");
    check(!chrome.errors.length, `no errors on alice's page ${chrome.errors.join("\n")}`);
    await chrome.close();
  } else console.log("SKIP  no Chrome here (set CHROME to its path)");

  // ---------- bob is back ----------
  const back = Date.now();
  await start(bob);
  const asks = await until(async () => {
    const s = ((await get(bob, "/api/people/alice/spaces")).spaces || []).filter((x: Json) => x.state === "asked");
    return s.length === 3 ? s : null;
  }, 40e3);
  check(!!asks && Date.now() - back < 40e3, `the three invites arrive as bob is back, not at the next try a minute on (${Math.round((Date.now() - back) / 1000)} s)`);
  check(await until(async () => { const p = await elsewhere("page", pageId); return p?.state === "asked" && p.sent !== false; }), "and Shared with says invited, no longer undelivered");

  const link = await get(bob, `/api/open/page/${alice.acct}/${encodeURIComponent(pageId)}`);
  const there = `#/people/alice/things/${encodeURIComponent(pageId)}`;
  check(link.href === there, `a link to the page, opened before saying yes, leads there (${JSON.stringify(link)})`);
  const unknown = await get(bob, `/api/open/page/${alice.acct}/nothing-like-this`);
  check(unknown.status === 404, "one to a page bob was never asked into is still a 404");
  check(((await get(bob, "/api/people/alice/spaces")).spaces || []).every((x: Json) => x.state === "asked"), "and opening the link said yes to nothing");

  if (chrome) {
    const b = await browserFor("shared-b", bob.base, bob.cookie);
    try {
      const tab = await b.openTab(bob.cookie);
      await tab.go("#/");
      await pastSetup(tab);
      await tab.go("#/artifacts");
      check((await until(() => tab.js(`${textOf(".nav-unread-pill--blue")} || null`), 10e3)) === "3", "the sidebar counts three beside Artifacts");
      const rows = await until(() => tab.js(`document.querySelectorAll(".shared-asks .ctb").length === 3 ? ${textOf(".shared-asks")} : null`), 10e3);
      check(/How Muse works/.test(rows || "") && /Launch plan/.test(rows || "") && /@alice/.test(rows || ""), `Artifacts has the three on top (${rows})`);
      await tab.shot("artifacts-new");

      // One more, shared while the page is open.
      const late = (await post(alice, "/api/notes", { title: "Pricing", text: "Free." })).id as string;
      await post(alice, `/api/notes/${encodeURIComponent(late)}/people`, { user: "bob", role: "view" });
      check(await until(() => tab.js(`!!document.querySelector('[data-asked="${late}"]')`), 10e3), "one shared while the page is open shows with no reload");

      // Its link, before yes.
      await tab.go(`#/open/page/${alice.acct}/${encodeURIComponent(pageId)}`);
      const wait = await until(() => tab.js(`${textOf('.shared-wait[data-state="asked"]')} || null`), 10e3);
      check(/How Muse works/.test(wait || "") && /@alice/.test(wait || "") && /Accept/.test(wait || "") && /Decline/.test(wait || ""), `the link shows whose page, with Accept and Decline (${wait})`);
      await tab.shot("link-before-open");
      await tab.click(`.shared-wait [data-accept="${pageId}"]`);
      const body = await until(() => tab.js(`!document.querySelector(".shared-wait") && /How Muse works/.test(document.body.innerText) && /step by step/.test(document.body.innerText) ? true : null`), 15e3);
      check(body, "Accept shows the page");
      await tab.shot("page-open");

      // Accept from Artifacts; Decline.
      await tab.go("#/artifacts");
      await tab.click(`.shared-asks [data-accept="${docId}"]`);
      check(await until(() => tab.js(`location.hash === ${JSON.stringify(`#/people/alice/things/${encodeURIComponent(docId)}`)} && /We launch on Tuesday/.test(document.body.innerText)`), 15e3), "Accept in Artifacts shows the doc");
      await tab.go("#/artifacts");
      await until(() => tab.js(`!!document.querySelector('[data-asked="${other}"]')`), 10e3);
      await tab.js(`[...document.querySelector('[data-asked="${other}"]').querySelectorAll("button")].find((x) => x.innerText.trim() === "Decline").click()`);
      check(await until(() => tab.js(`!document.querySelector('[data-asked="${other}"]')`), 10e3), "Decline takes the row away");

      const tiles = await until(() => tab.js(`document.querySelectorAll(".pg-tile[data-shared]").length === 2 && !/on the way/.test(document.body.innerText) ? [...document.querySelectorAll(".pg-tile[data-shared]")].map((x) => x.innerText.replace(/\\s+/g, " ")).join(" | ") : null`), 15e3);
      check(/How Muse works/.test(tiles || "") && /Launch plan/.test(tiles || "") && /@alice's/.test(tiles || ""), `both stay in Artifacts (${tiles})`);
      await tab.shot("artifacts-after");
      await tab.click("[data-theirs]");
      check(await until(() => tab.js(`document.querySelector("[data-theirs]")?.getAttribute("aria-pressed") === "true" && [...document.querySelectorAll(".pg-tile")].every((x) => x.dataset.shared) && document.querySelectorAll(".pg-tile").length === 2`), 6000), "Shared with you shows those alone");
      await tab.shot("artifacts-shared-with-you");

      const phone = await b.openTab(bob.cookie, 390, 844);
      await phone.go("#/artifacts");
      await until(() => phone.js("!!document.querySelector('.shared-asks .ctb')"), 10e3);
      check(await phone.js("document.documentElement.scrollWidth <= innerWidth"), "a phone's Artifacts doesn't scroll sideways");
      await phone.shot("phone-artifacts");

      // Archived there, and back.
      await post(alice, `/api/notes/${encodeURIComponent(docId)}/archive`, { archived: true });
      check(await until(() => tab.js(`!document.querySelector('[data-shared="${docId}"]')`), 15e3), "archived by alice, the doc's tile goes, not left as on the way");
      await post(alice, `/api/notes/${encodeURIComponent(docId)}/archive`, { archived: false });
      check(await until(() => tab.js(`!!document.querySelector('[data-shared="${docId}"]')`), 15e3), "and is back once alice brings the doc back");

      // An agent of bob's, asking as agents do (/api/cli/ask), reads none of these: nobody put it on one.
      const hello = await post(bob, "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: bob.home });
      const token = JSON.parse(fs.readFileSync(path.join(bob.home, "cli", "device.json"), "utf8")).token;
      const ask = async (what: string): Promise<Json> => answer(await fetch(`${bob.base}/api/cli/ask/${what}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ agent: "claude", post: "sess-a" }) }));
      const told = await until(async () => {
        const all = await Promise.all(["show", "pages/list", "notes/list"].map(ask));
        return all.every((r) => r.status === 200) ? all : null;
      }, 10e3);
      check(hello.status === 200 && !!told && !/How Muse works|Launch plan|Pricing/.test(JSON.stringify(told)), `an agent of bob's isn't told of any (${JSON.stringify(told).slice(0, 200)})`);

      // Taken off: gone.
      await post(alice, `/api/pages/${encodeURIComponent(pageId)}/contributors`, { user: "bob", remove: true });
      check(await until(() => tab.js(`!document.querySelector('[data-shared="${pageId}"]')`), 15e3), "taken off the page, the tile goes");
      check(!b.errors.length, `no errors on bob's page ${b.errors.join("\n")}`);
    } finally {
      await b.close();
    }
  }
});
