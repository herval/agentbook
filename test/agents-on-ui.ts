#!/usr/bin/env node
// Which agents are on a page, a doc and a group (web/components/people/AgentsOn.tsx), in a real browser: the list under
// the people, Add agent and what each may do there, × and Undo; naming one in a comment puts it on, and says so; someone
// else's agent shows with no name; and putting a page in a group with other people says first who'll see it.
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
  await req("POST", `/api/pages/${page}/contributors`, { cookie, body: { user: "bob", role: "comment" } });
  await req("POST", `/api/groups/${group}/members`, { cookie, body: { user: "bob" } });
  check(!!ids && !!page && !!doc && !!group, "two agents, a page, a doc and a group", JSON.stringify({ ids, page, doc, group }));

  const tab = await t.openTab();
  const LIST = `section[aria-label="Agents"]`;
  const rows = `[...document.querySelectorAll('${LIST} .ctb:not(.ctb--new)')].map((r) => [r.querySelector('b')?.textContent, r.querySelector('.role, .role-pick, .ctb button:not(.icon-btn)')?.textContent?.trim() || ''].filter(Boolean).join(' ')).join()`;
  const open = async (o: typeof tab, kind: string) => {
    await o.go(kind === "page" ? `#/pages/${page}/contributors` : kind === "doc" ? `#/notes/${doc}` : `#/groups/${group}/members`);
    if (kind === "doc") {
      await until(() => o.js(`!!document.querySelector('.nh-tools')`));
      await o.js(`[...document.querySelectorAll('.nh-tools button')].find((b) => /^(Share|People)/.test(b.textContent.trim())).click()`);
    }
    return until(() => o.js(`!!document.querySelector('${LIST}')`), 8000);
  };
  const add = async (name: string) => {
    await tab.js(`document.querySelector('${LIST} .ctb-add').click()`);
    await until(() => tab.js(`!!document.querySelector('[role="menuitemradio"]')`), 4000);
    return tab.js(`(() => { const b = [...document.querySelectorAll('[role="menuitemradio"]')].find((x) => x.textContent.includes(${JSON.stringify(name)})); b?.click(); return !!b; })()`);
  };
  for (const kind of ["page", "doc", "group"]) {
    check(await open(tab, kind), `${kind}: the agents on it are listed, with Add agent`, String(await tab.js("document.body.innerText.slice(0, 400)")));
    await tab.shot(`${kind}-empty`);
    check(await add("Codex"), `${kind}: Add agent offers his`);
    check(await until(async () => /^Codex/.test(String(await tab.js(rows))), 6000), `${kind}: picked, it's on`, String(await tab.js(rows)));
    await sleep(300);
    await tab.shot(`${kind}-one`);
  }
  // A group has no roles, and a page has.
  check(!(await tab.js(`!!document.querySelector('${LIST} [aria-label*="may"], ${LIST} .role')`)), "in a group there's no role to pick");

  // ---------- by its name in a comment ----------
  const say = await req("POST", `/api/pages/${page}/comments`, { cookie, body: { text: `@agent:${ids!.claude} is this current?` } });
  check(say.status === 200 && (say.added_agents || []).some((x: string) => /Claude/.test(x) && /CVE Tracker/.test(x)), "named in a comment, the server says whom that put on", JSON.stringify(say));
  await open(tab, "page");
  check(await until(async () => /Claude/.test(String(await tab.js(rows))) && /Codex/.test(String(await tab.js(rows))), 6000), "and both are listed", String(await tab.js(rows)));

  // ---------- taken off, and Undo ----------
  await tab.js(`[...document.querySelectorAll('${LIST} button')].find((b) => b.getAttribute('aria-label') === 'Remove Codex').click()`);
  check(await until(async () => !/Codex/.test(String(await tab.js(rows))) && /^Codex removed from "CVE Tracker"\./.test(String(await tab.js(`document.querySelector('.toast')?.textContent || ''`))), 6000), "× takes one off, and says so", String(await tab.js(rows)));
  await tab.js(`[...document.querySelectorAll('.toast button')].find((b) => /Undo/.test(b.textContent))?.click()`);
  check(await until(async () => /Codex/.test(String(await tab.js(rows))), 6000), "and Undo puts it back", String(await tab.js(rows)));

  // ---------- what bob is shown ----------
  const his = await t.openTab(bob);
  check(await open(his, "page"), "bob sees the list");
  const told = String(await his.js(rows));
  check(/An agent of @oscar/.test(told) && !/Codex|Claude/.test(told), "oscar's private agents have no name there", told);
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
      for (const kind of ["page", "doc", "group"]) {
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
