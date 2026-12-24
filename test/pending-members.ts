#!/usr/bin/env node
// Someone invited to a group, a page, a doc or a task shows as pending until they answer:
//   - in a group's Members card, its head, its Members tab and its Share button, and on a page's, a doc's and a task's
//     Share, at once, on a page that's open already;
//   - accepted, they're a member, on one row; declined or canceled, they're gone, with nothing loaded again;
//   - an Owner on another agentbook who invites someone sees them pending too, an Editor there doesn't.
// Three agentbooks and a real browser. Run: node test/pending-members.ts

import { browserFor, hasChrome } from "./harness-chrome.ts";
import { check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import type { Json } from "./harness-types.ts";

await twoContacts("pending-members", [6990, 7030, 7070], async ({ alice, bob, carol }) => {
  const group = (await post(alice, "/api/groups", { name: "Beta launch", brief: "Ship the beta to ten testers." })).id as string;
  const page = (await post(alice, "/api/pages", { title: "Launch plan" })).id as string;
  const note = (await post(alice, "/api/notes", { title: "Pricing", text: "Ten a month." })).id as string;
  const task = (await post(alice, "/api/tasks", { text: "Write the release notes" })).id as string;
  check(group && page && note && task, "alice has a group, a page, a doc and a task");
  const asked = async (key: string): Promise<Json[]> => (await get(alice, "/api/q/side")).data?.asked?.[key] || [];
  const answer = async (w: typeof bob, kind: string, id: string, yes: boolean) => {
    await until(async () => ((await get(w, "/api/people/alice/spaces")).spaces || []).some((x: Json) => x.space === `${kind}:${id}` && x.state === "asked"));
    return post(w, `/api/people/alice/spaces/${kind}/${encodeURIComponent(id)}`, { yes });
  };
  if (!hasChrome) return console.log("SKIP  no Chrome here (set CHROME to its path)");
  const b = await browserFor("pending-members", alice.base, alice.cookie);
  const bobs = await browserFor("pending-members-bob", bob.base, bob.cookie);
  try {
    const tab = await b.openTab(alice.cookie);
    await tab.go("#/");
    await pastSetup(tab);
    const sees = (sel: string, re: RegExp, ms = 8000) => until(async () => { const t = String(await tab.js(textOf(sel))); return re.test(t) ? t : null; }, ms);
    const label = `document.querySelector("[data-share]")?.getAttribute("aria-label") || ""`;
    const shareSays = (re: RegExp) => until(async () => { const t = String(await tab.js(label)); return re.test(t) ? t : null; }, 8000);

    // ---------- a group ----------
    await tab.go(`#/groups/${group}`);
    check(await sees(".gr-side .rail-card", /^Members Change Y? ?You Owner$/), `alone in the group (${await tab.js(textOf(".gr-side .rail-card"))})`);
    await post(alice, `/api/groups/${group}/members`, { user: "bob", role: "edit" });
    check(await sees(".gr-side .rail-card", /@bob Pending$/), `bob is in the Members card as pending, on the page that's open (${await tab.js(textOf(".gr-side .rail-card"))})`);
    check(await sees(".pg-by", /1 member, 1 pending$/), `and in the head's count (${await tab.js(textOf(".pg-by"))})`);
    check(await shareSays(/^Share: you, @bob \(pending\)$/), `and on Share (${await tab.js(label)})`);
    await tab.shot("pending-group");
    await tab.go(`#/groups/${group}/members`);
    check(await sees(".sharing", /Shared with 1 Y You Owner B Bob Pending · invited just now Editor/), `and on the Members tab (${await tab.js(textOf(".sharing"))})`);
    await tab.shot("pending-members");
    await answer(bob, "group", group, true);
    check(await sees(".sharing", /^Shared with 1 Y You Owner B Bob @bob Editor Add$/, 20e3), `he accepts: a member, on one row (${await tab.js(textOf(".sharing"))})`);
    check((await sees(".pg-by", /2 members$/)) && (await shareSays(/^Share: you, @bob$/)) && !(await asked(`group:${group}`)).length, `and pending nowhere (${await tab.js(textOf(".pg-by"))}; ${await tab.js(label)})`);

    // ---------- a page, a doc, a task ----------
    for (const [kind, id, way, at] of [["page", page, `pages/${page}/contributors`, `#/pages/${page}`], ["note", note, `notes/${note}/people`, `#/notes/${note}`], ["task", task, `tasks/${task}/people`, `#/tasks/${task}`]]) {
      await tab.go(at);
      check(await shareSays(/^Share: only you$/), `the ${kind} is alice's alone (${await tab.js(label)})`);
      await post(alice, `/api/${way}`, { user: "bob", role: "view" });
      check(await shareSays(/^Share: you, @bob \(pending\)$/), `bob, invited to it, is pending on Share (${await tab.js(label)})`);
      await tab.click("[data-share]");
      check(await sees(".share-pop", /Bob Pending · invited just now Viewer/), `and in its list (${await tab.js(textOf(".share-pop"))})`);
      await tab.shot(`pending-${kind}`);
      if (kind === "page") {
        // Canceled from his row.
        await tab.click('.share-pop [data-on="bob"] .role-pick');
        await tab.click('.role-pop [data-role="off"]');
      } else await answer(bob, kind, id, false);
      check(await sees(".share-pop", /^Shared with ×? ?Y You Owner Add$/, 20e3), `${kind === "page" ? "canceled" : "he declines"}: off the list (${await tab.js(textOf(".share-pop"))})`);
      check(await shareSays(/^Share: only you$/), `and off Share (${await tab.js(label)})`);
    }

    // ---------- an Owner on another agentbook ----------
    const copy = async () => (await get(bob, `/api/people/alice/things/${group}`)).thing?.body as Json | undefined;
    check(!!(await until(copy)) && !(await copy())!.asked, "bob's copy of the group names nobody pending");
    await post(alice, `/api/groups/${group}/members`, { user: "carol", role: "view" });
    check(await until(async () => (await asked(`group:${group}`))[0]?.user === "carol"), "alice invites carol");
    await post(alice, `/api/groups/${group}`, { brief: "Ship the beta to twenty testers." });
    check((await until(async () => /twenty/.test((await copy())?.brief || ""))) && !(await copy())!.asked, "bob, an Editor, isn't told who's pending");
    await answer(carol!, "group", group, false);
    await until(async () => !(await asked(`group:${group}`)).length);
    await post(alice, `/api/groups/${group}/members`, { user: "bob", role: "own" });
    check(await until(async () => (await copy())?.role === "own"), "alice makes bob an Owner");
    const his = await bobs.openTab(bob.cookie);
    await his.go("#/");
    await pastSetup(his);
    await his.go(`#/people/alice/things/${group}`);
    const on = `.their-share .sharing`;
    await until(() => his.js(`!!document.querySelector(${JSON.stringify(on)})`));
    const act = await post(bob, `/api/people/alice/acts/group/${group}`, { do: "people", acct: carol!.acct, role: "edit" });
    check(act.sent === true, `bob invites carol from his agentbook (${JSON.stringify(act)})`);
    const row = await until(async () => { const t = String(await his.js(textOf(on))); return /@carol Pending Editor/.test(t) ? t : null; }, 30e3);
    check(row, `where she's pending (${await his.js(textOf(on))})`);
    await his.shot("pending-theirs");
    check((await asked(`group:${group}`))[0]?.role === "edit", "and on alice's");
    await answer(carol!, "group", group, true);
    check(await until(async () => { const t = String(await his.js(textOf(on))); return /@carol/.test(t) && !/Pending/.test(t); }, 30e3), `carol accepts: a member there too (${await his.js(textOf(on))})`);
    check(!b.errors.length && !bobs.errors.length, `no errors on either page (${[...b.errors, ...bobs.errors].slice(0, 2).join(" | ")})`);
  } finally {
    await Promise.all([b.close(), bobs.close()]);
  }
});
