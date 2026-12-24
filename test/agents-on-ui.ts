#!/usr/bin/env node
// The agents on a page, a doc, a group and a task (web/components/people/Sharing.tsx), in a real browser: Add, and the role
// each gets there; another role, Remove and Undo; one named in a comment, added as a Viewer unless another role is picked
// under the box (MentionRoles.tsx); someone else's agent shows with no name; and putting a page in a group with other
// people says first who'll see it.
// (What the server does of it: agents-on.ts.)
// Run: node test/agents-on-ui.ts   (needs Chrome: CHROME=<path>)

import { check, sleep, start, until } from "./harness-chrome.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const t = await start("agents-on-ui", 7710, 25);
const { req, cookie } = t;
try {
  // A second agent of oscar's, and bob, a contact, with one of his own.
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "heron", agent: "Codex", session_id: "sess-b", cwd: "/work/app" } });
  const bob = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  await req("POST", "/api/people/bob/contact", { cookie, body: { act: "ask" } });
  await req("POST", "/api/people/oscar/contact", { cookie: bob, body: { act: "yes" } });
  const mine = async () => ((await stateOf((p) => req("GET", p, { cookie }))).agents || []) as Json[];
  const ids = await until(async () => {
    const a = await mine();
    const of = (name: string) => a.find((x) => x.name === name)?.id as string | undefined;
    return of("Claude") && of("Codex") ? { claude: of("Claude")!, codex: of("Codex")! } : null;
  });
  const page = (await req("POST", "/api/pages", { cookie, body: { title: "CVE Tracker" } })).id as string;
  const doc = (await req("POST", "/api/notes", { cookie, body: { title: "Launch plan", text: "We open the beta on Tuesday." } })).id as string;
  const group = (await req("POST", "/api/groups", { cookie, body: { name: "Checkout" } })).id as string;
  const task = (await req("POST", "/api/tasks", { cookie, body: { text: "Check the import totals" } })).id as string;
  await req("POST", `/api/pages/${page}/contributors`, { cookie, body: { user: "bob", role: "comment" } });
  await req("POST", `/api/groups/${group}/members`, { cookie, body: { user: "bob" } });
  check(!!ids && !!page && !!doc && !!group && !!task, "two agents, a page, a doc, a group and a task", JSON.stringify({ ids, page, doc, group }));

  const tab = await t.openTab();
  const LIST = `section[aria-label="Shared with"]`;
  const MENU = `document.querySelector('.role-pop')`;
  const at = (id: string) => `document.querySelector('${LIST} .ctb[data-on="${id}"]')`;
  const role = (id: string) => `(${at(id)}?.querySelector('.role, .role-pick')?.textContent || '').trim()`;
  const rows = `[...document.querySelectorAll('${LIST} .ctb:not(.ctb--new)')].map((r) => [r.querySelector('b')?.textContent, r.querySelector('.role, .role-pick')?.textContent?.trim() || ''].filter(Boolean).join(' ')).join()`;
  const open = async (o: typeof tab, kind: string) => {
    await o.go(kind === "page" ? `#/pages/${page}/contributors` : kind === "group" ? `#/groups/${group}/members` : kind === "task" ? `#/tasks/${task}` : `#/notes/${doc}`);
    if (kind === "doc" || kind === "task") {
      const share = `document.querySelector('${kind === "doc" ? ".nh-tools" : ".tk-page"} [data-share]')`;
      await until(() => o.js(`!!${share}`));
      await o.js(`${share}.click()`);
    }
    return until(() => o.js(`!!document.querySelector('${LIST}')`), 8000);
  };
  const click = async (o: typeof tab, what: string) => !!(await until(() => o.js(`(() => { const b = ${what}; b?.click(); return !!b; })()`), 4000));
  const toast = (o = tab) => o.js(`document.querySelector('.toast')?.textContent || ''`);
  const roles = `[...${MENU}.querySelectorAll('[role=menuitemradio]')].map((b) => b.textContent.trim()).join()`;
  for (const kind of ["page", "doc", "group", "task"]) {
    check(await open(tab, kind), `${kind}: one list of who it's shared with, with Add`, String(await tab.js("document.body.innerText.slice(0, 400)")));
    await tab.shot(`${kind}-empty`);
    check((await click(tab, `document.querySelector('${LIST} .ctb-add')`)) && (await click(tab, `${MENU}?.querySelector('[data-add="${ids!.codex}"]')`)), `${kind}: Add offers his agent`);
    const want = kind === "group" || kind === "task" ? "Viewer,Editor,Owner" : "Viewer,Commenter,Editor,Owner";
    check(await until(async () => (await tab.js(roles)) === want, 4000), `${kind}: then the roles there are on it, with none picked for him`, String(await tab.js(roles)));
    check(!(await tab.js(`!!${MENU}.querySelector('.is-on')`)) && !(await tab.js(`!!${at(ids!.codex)}`)), `${kind}: and it isn't on until he picks one`);
    await tab.shot(`${kind}-roles`);
    await click(tab, `${MENU}?.querySelector('[data-role=edit]')`);
    check((await until(async () => (await tab.js(role(ids!.codex))) === "Editor", 6000)) && (await until(async () => /^Codex added as Editor\./.test(String(await toast())), 3000)), `${kind}: picked, it's an Editor, and says so`, JSON.stringify([await tab.js(rows), await toast()]));
    // Another role, from the button on its row.
    check((await click(tab, `${at(ids!.codex)}?.querySelector('.role-pick')`)) && (await until(async () => (await tab.js(`${MENU}?.querySelector('.is-on')?.textContent.trim()`)) === "Editor", 3000)), `${kind}: its row's menu has the role it has ticked`);
    await click(tab, `${MENU}?.querySelector('[data-role=view]')`);
    check((await until(async () => (await tab.js(role(ids!.codex))) === "Viewer", 6000)) && (await until(async () => /^Codex is now a Viewer\./.test(String(await toast())), 3000)), `${kind}: made a Viewer there`, JSON.stringify([await tab.js(rows), await toast()]));
    await sleep(200);
    await tab.shot(`${kind}-one`);
  }

  // ---------- before the page has heard who's on it ----------
  // What says who's on each thing waits here until it's let go, as on a machine that's slow to answer.
  const slow = await t.openTab();
  await slow.cdp("Page.enable");
  await slow.cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const real = window.fetch;
      const go = new Promise((r) => (window.letGo = r));
      window.fetch = async (u, o) => {
        if (/^\\/api\\/(pages|groups|tasks)\\/[^/?]+$/.test(String(u)) && (o?.method || "GET") === "GET") await go;
        return real(u, o);
      };
    })()`,
  });
  for (const kind of ["page", "group", "task"]) {
    check(await open(slow, kind), `${kind}: the list is there before who's on it is`);
    const offers = async () => {
      await slow.js(`document.querySelector('${LIST} .ctb-add')?.click()`);
      await sleep(200);
      return slow.js(`!!${MENU}?.querySelector('[data-add="${ids!.codex}"]')`);
    };
    check(!(await offers()), `${kind}: and doesn't offer to add an agent that's on it already`, String(await slow.js(rows)));
    check(/Loading/.test(String(await slow.js(`document.querySelector('${LIST}').innerText`))), `${kind}: but says it's loading`, String(await slow.js(`document.querySelector('${LIST}').innerText`)));
    await slow.shot(`${kind}-loading`);
    await slow.js("window.letGo()");
    check((await until(async () => /Codex Viewer/.test(String(await slow.js(rows))) && (await slow.js(`!!document.querySelector('${LIST} .ctb-add')`)), 8000)) && !(await offers()), `${kind}: once it's come, the agent is listed, and Add is there without it`, String(await slow.js(rows)));
  }
  await tab.cdp("Page.bringToFront");

  // ---------- by its name in a comment ----------
  await tab.go(`#/pages/${page}`);
  await click(tab, `[...document.querySelectorAll('button, a')].find((b) => /^Comments/.test(b.textContent.trim()) && b.checkVisibility())`);
  await until(() => tab.js(`!!document.querySelector('.talk-foot ab-box')`));
  await tab.js(`document.querySelector('.talk-foot ab-box').focus()`);
  await tab.type("@");
  await tab.type("Clau");
  await until(() => tab.js(`/Claude/.test(document.querySelector('.mention-pop .mp-row')?.textContent || '')`), 4000);
  await tab.key("Enter");
  const adds = `document.querySelector('[data-adds="${ids!.claude}"]')`;
  check(await until(async () => /^Adds .*Claude as Viewer$/.test(String(await tab.js(`(${adds}?.innerText || '').replace(/\\s+/g, ' ').trim()`))), 5000), "an agent that isn't on the page, named in a comment, is added as a Viewer, and the box says so", String(await tab.js(`document.querySelector('.talk-foot')?.innerHTML.slice(0, 900)`)));
  await tab.shot("mention");
  check((await click(tab, `${adds}?.querySelector('.role-pick')`)) && (await click(tab, `${MENU}?.querySelector('[data-role=comment]')`)) && (await until(async () => /as Commenter$/.test(String(await tab.js(`(${adds}?.innerText || '').replace(/\\s+/g, ' ').trim()`))), 3000)), "another role can be picked before it's sent");
  await tab.js(`document.querySelector('.talk-foot ab-box').focus()`);
  await tab.type(" is this current?");
  await tab.key("Enter");
  const onPage = async () => ((await req("GET", `/api/pages/${page}`, { cookie })).agents || []) as Json[];
  check(await until(async () => (await onPage()).find((x) => x.id === ids!.claude)?.role === "comment", 6000), "sent, that's its role", JSON.stringify(await onPage()));
  check(await until(async () => !(await tab.js(`!!document.querySelector('.role-adds')`)), 3000), "and the box starts afresh");
  const again = await req("POST", `/api/pages/${page}/comments`, { cookie, body: { text: `@agent:${ids!.codex} and this?` } });
  check(again.status === 200 && (await onPage()).find((x) => x.id === ids!.codex)?.role === "view", "one that's on already keeps its role when it's named", JSON.stringify(await onPage()));
  await open(tab, "page");
  check(await until(async () => /Claude Commenter/.test(String(await tab.js(rows))) && /Codex Viewer/.test(String(await tab.js(rows))), 6000), "and both are listed", String(await tab.js(rows)));

  // ---------- taken off, and Undo ----------
  await click(tab, `${at(ids!.codex)}?.querySelector('.role-pick')`);
  await click(tab, `${MENU}?.querySelector('[data-role=off]')`);
  check(await until(async () => !/Codex/.test(String(await tab.js(rows))) && /^Codex removed\./.test(String(await toast())), 6000), "Remove takes one off, and says so", JSON.stringify([await tab.js(rows), await toast()]));
  await click(tab, `[...document.querySelectorAll('.toast button')].find((b) => /Undo/.test(b.textContent))`);
  check(await until(async () => /Codex Viewer/.test(String(await tab.js(rows))), 6000), "and Undo puts it back as it was", String(await tab.js(rows)));

  // ---------- what bob is shown ----------
  const his = await t.openTab(bob);
  check(await open(his, "page"), "bob sees the list");
  // The Undo above may still be on its way to him.
  await until(async () => /Agent Viewer/.test(String(await his.js(rows))), 6000);
  const told = String(await his.js(rows));
  check(/Agent Commenter/.test(told) && /Agent Viewer/.test(told) && !/Codex|Claude/.test(told), "oscar's private agents have no name there", told);
  check(!(await his.js(`!!document.querySelector('${LIST} .role-pick')`)), "and bob, a Commenter with no agents, has nothing to pick", told);
  await his.shot("page-bob");

  // ---------- one of oscar's put in a group bob is in ----------
  const secret = (await req("POST", "/api/pages", { cookie, body: { title: "Salaries" } })).id as string;
  await tab.go(`#/groups/${group}`);
  await until(() => tab.js(`!!document.querySelector('.gwip')`));
  await tab.shot("group-home");
  const boxed = `[...document.querySelectorAll('input')].find((x) => x.getAttribute('aria-label') === 'Put a dashboard in the group' && x.checkVisibility())`;
  await tab.cdp("Page.bringToFront");
  await tab.js(`${boxed}?.focus()`);
  await tab.type("Salar");
  check(await until(() => tab.js(`/Salaries/.test(document.querySelector('.find-list:not([hidden])')?.textContent || '')`), 4000), "the group can find a dashboard by title", JSON.stringify(await tab.js(`[${boxed}?.value, document.activeElement?.placeholder, document.querySelector('.find-list')?.innerText]`)));
  await tab.key("Enter");
  const asks = await until(() => tab.js(`document.querySelector('.gnote-ask')?.innerText`), 5000);
  check(asks && /@bob will see "Salaries"/.test(String(asks)) && !((await req("GET", `/api/groups/${group}`, { cookie })).pages || []).length, "who'll see it is said first, and it isn't in the group yet", String(asks));
  await tab.shot("group-ask");
  await tab.js(`[...document.querySelectorAll('.gnote-ask button')].find((b) => /^Put in/.test(b.textContent.trim()))?.click()`);
  check(await until(async () => ((await req("GET", `/api/groups/${group}`, { cookie: bob })).pages || []).some((x: Json) => x.id === secret), 6000), "and once he says so, bob sees it there");

  // ---------- at both widths ----------
  for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
    const o = await t.openTab(cookie, w, w === 390 ? 844 : 900);
    for (const scheme of ["light", "dark"]) {
      await o.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      for (const kind of ["page", "doc", "group", "task"]) {
        await open(o, kind);
        await o.js(`document.querySelector('[aria-label="Dismiss install banner"]')?.click()`);
        await o.js(`document.querySelector('${LIST}').scrollIntoView({ block: 'center' })`);
        await sleep(400);
        check(await o.js(`document.documentElement.scrollWidth <= ${w} && [...document.querySelectorAll('${LIST} .ctb > *')].every((e) => e.getBoundingClientRect().right <= ${w} && e.getBoundingClientRect().left >= 0)`), `${kind}, ${size}, ${scheme}: all of the list is on the screen`);
        await o.shot(`${kind}-${size}-${scheme}`);
      }
    }
  }
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
}
check(!t.errors.length, "nothing threw in the browser", t.errors.join("\n").slice(0, 600));
await t.end();
