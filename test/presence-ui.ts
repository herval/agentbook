#!/usr/bin/env node
// Who's online, in a real browser (web/lib/here.ts, web/components/Avatar.tsx, web/components/people/Invisible.tsx):
// oscar and ann, contacts on one agentbook. Ann opening hers puts a green dot on her picture on oscar's page as he
// looks at it; her Invisible switch takes it off at once, marks her own picture grey, and is as she left it after a
// reload. What goes through the relay: test/presence.ts and test/people.ts.
// Run: node test/presence-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> for pictures)

import { check, start, until } from "./harness-chrome.ts";

const t = await start("presence-ui", 5320, 20);
const ann = (await t.req("POST", "/api/auth/test-person", { body: { username: "ann", display_name: "Ann" } })).cookie as string;
await t.req("POST", "/api/people/ann/contact", { cookie: t.cookie, body: { act: "ask" } });
const yes = await t.req("POST", "/api/people/oscar/contact", { cookie: ann, body: { act: "yes" } });
check(yes.status === 200, `oscar and ann are contacts (${yes.status})`);
await t.hello({ cookie: ann });

const his = await t.openTab();
await his.go("#/people/ann");
const HERS = ".av--hero > .on";
const dot = (sel: string) => his.js(`document.querySelector(${JSON.stringify(sel)})?.getAttribute("aria-label") || ""`);
check((await until(() => his.js("!!document.querySelector('.av--hero')"))) && (await dot(HERS)) === "", "ann isn't looking: no dot on her picture");

const hers = await t.openTab(ann);
await hers.go("#/people/ann");
// A new person's page opens on the setup wizard: through each step, leaving the past where it is, and open.
await until(() => hers.js(`(() => {
  if (!document.querySelector("[data-onboarding]")) return true;
  document.querySelector("[data-sw-open]:not(:disabled), [data-sw-skip], [data-sw-next]")?.click();
  return null;
})()`));
check(await until(async () => (await dot(HERS)) === "Online"), "she opens her agentbook: a green dot on oscar's page, which he didn't reload");
await his.shot("online");

const SWITCH = ".prof-invisible input";
await hers.go("#/people/ann");
const at = await until(() => hers.js(`(() => {
  const s = document.querySelector(".prof-invisible")?.getBoundingClientRect();
  const b = document.querySelector(".prof-acts .btn")?.getBoundingClientRect();
  return s && b ? { off: Math.abs(s.y + s.height / 2 - (b.y + b.height / 2)), gap: b.x - s.right } : null;
})()`)) as unknown as { off: number; gap: number } | null;
check(at && at.off <= 2 && at.gap >= 16, `her profile has the switch, in line with the button beside it (${JSON.stringify(at)})`);
check((await hers.js(`document.querySelector(${JSON.stringify(SWITCH)})?.checked`)) === false && (await hers.js(`document.querySelector(".prof-invisible").innerText.trim()`)) === "Invisible", "off, and called Invisible");
await hers.click(".prof-invisible .track");
check(await until(async () => (await dot(HERS)) === ""), "she turns it on: her dot goes from oscar's page at once");
const MINE = "header.top .av.you > .on";
check((await until(() => hers.js(`document.querySelector(${JSON.stringify(MINE)})?.getAttribute("aria-label")`))) === "Invisible", "and her own picture in the top bar has a grey one");
await hers.shot("invisible");
await hers.go("#/people/ann");
check(await until(() => hers.js(`document.querySelector(${JSON.stringify(SWITCH)})?.checked`)), "still on after a reload");
check((await dot(HERS)) === "", "which doesn't show her either");

const phone = await t.openTab(ann, 390, 844);
await phone.go("#/people/ann");
check((await until(() => phone.js(`!!document.querySelector(${JSON.stringify(SWITCH)})`))) && (await phone.js("document.documentElement.scrollWidth <= innerWidth")), "on a phone, the switch fits too");
await phone.shot("invisible-phone");

await hers.click(".prof-invisible .track");
check(await until(async () => (await dot(HERS)) === "Online"), "she turns it off: online again");
check(!(await hers.js(`!!document.querySelector(${JSON.stringify(MINE)})`)), "with no mark on her own picture");
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
