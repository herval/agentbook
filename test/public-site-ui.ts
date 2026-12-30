#!/usr/bin/env node
// Publishing from Share, in a real browser, at a computer's width and a phone's, light and dark
// (web/components/people/PublicShare.tsx): nothing new while the site isn't open; Set up profile, and the switch once
// there's one; what's in the copy before Publish; its address and Copy link; a newer version; off again. Then what
// Artifacts says of each, an agent's card on Needs you, and a contact's artifact opened from its copy.
// Two agentbooks. Run: node test/public-site-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { browserFor, hasChrome } from "./harness-chrome.ts";
import { check, get, pastSetup, post, textOf, twoContacts, until } from "./harness-contacts.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { fakeSite } from "./fake-site.ts";

if (!hasChrome) {
  console.log("SKIP  no Chrome here (CHROME)");
  process.exit(0);
}
const site = await fakeSite();
Object.assign(process.env, { AGENTBOOK_PUBLIC_SITE: site.url, AGENTBOOK_PUBLIC_SITE_ME_MS: "200", AGENTBOOK_PUBLIC_SITE_RETRY_MS: "150", AGENTBOOK_PUBLIC_SITE_SOON_MS: "300" });
const short = (v: unknown) => (JSON.stringify(v) || "nothing").slice(0, 400);

await twoContacts("public-site-ui", [6400, 6435], async ({ alice, bob, stop, start, relay }) => {
  site.relay = relay.url;
  const html = (h: string, says: string) => `<!doctype html><title>${h}</title><style>body{margin:0;display:grid;place-content:center;min-height:100vh;font:600 32px system-ui;background:#eef3f8;color:#123}p{font-size:17px;font-weight:450}</style><h1>${h}</h1><p>${says}</p><script>claude.use("db")</script>`;
  const RULES = JSON.stringify({ capabilities: { db: { rules: [{ path: "", read: "view", write: "interact" }] } } });
  const files = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).map(([p, t]) => [p, Buffer.from(t).toString("base64")]));
  const make = async (title: string, says: string, rows = 0) => {
    const { id } = await post(alice, "/api/pages/artifact", { title, files: files({ "index.html": html(title, says), "agentbook.json": RULES }) });
    for (let i = 0; i < rows; i++) await post(alice, `/api/pages/${id}/use`, { op: "db.set", args: { path: `notes/n${i}`, data: { text: `Note ${i}`, by: i ? "a sailor" : "Bob" } } });
    return id as string;
  };
  const newer = (id: string, title: string, says: string) => post(alice, `/api/pages/${id}/files`, { files: files({ "index.html": html(title, says) }) });
  const zipper = await make("How a zipper holds together", "Two rows of teeth and a wedge.", 12);
  const tide = await make("Tide clock", "High at 6:12.", 4);
  const dough = await make("Dough for 4 loaves", "Flour, water, salt, time.");
  await make("Six ducks, told apart", "Look at the bill.");

  const chrome = await browserFor("public-site-ui", alice.base, alice.cookie);
  const his = await browserFor("public-site-ui-bob", bob.base, bob.cookie);
  try {
    const tab = await chrome.openTab(alice.cookie, 1280, 900);
    const text = (sel: string) => tab.js(textOf(sel)) as Promise<string>;
    const LINK = ".share-link";
    const open = async (id: string, t = tab) => {
      await t.go(`#/pages/${id}`);
      await until(() => t.js("!!document.querySelector('[data-share]')"));
      await t.click("[data-share]");
      return until(() => t.js("!!document.querySelector(':is(.share-pop, .sheet) .sharing')"));
    };
    const looks = async (name: string, t = tab) => {
      for (const scheme of ["light", "dark"]) {
        await t.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
        await new Promise((r) => setTimeout(r, 250));
        await t.shot(`${name}-${scheme}`);
      }
      await t.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    };
    await tab.go("#/");
    await pastSetup(tab);

    // ---------- the site isn't open ----------
    await open(zipper);
    await until(() => site.asked.length > 0);
    await new Promise((r) => setTimeout(r, 500));
    check(!(await tab.js(`!!document.querySelector("${LINK}")`)) && /Shared with/.test(await text(".share-pop")), "while the site isn't open to her, Share is as it was");

    // ---------- no profile yet ----------
    site.open = true;
    site.readers = "everyone";
    await open(zipper);
    await until(() => text(LINK));
    const start0 = await tab.js(`(() => { const a = document.querySelector("${LINK} .pubrow a"); return [a?.textContent, a?.href, a?.target, document.querySelector("${LINK} input").disabled].join("|"); })()`);
    check(start0 === `Set up profile|${site.url}/start?username=alice|_blank|true`, `with no profile, the switch waits for one, and Set up profile opens the site (${start0})`);
    await looks("pub-1-no-profile-1280");
    check(await until(() => tab.js(`document.querySelector("${LINK} label.switch b")?.textContent === "Anyone with the link"`)), "on a site that asks for no sign-in, the switch says anyone");
    site.readers = "accounts";
    site.profiles[alice.acct] = { name: "Alice", username: "alice" };
    await tab.js("window.dispatchEvent(new Event('focus'))");
    check(await until(() => tab.js(`document.querySelector("${LINK} input")?.disabled === false && !document.querySelector("${LINK} .pubrow")`)), "back from the site with one, the switch works");
    check(await until(() => tab.js(`document.querySelector("${LINK} label.switch b")?.textContent === "Any account with the link"`)), "and says any account, on a site people sign in to");

    // ---------- on ----------
    await tab.click(`${LINK} label.switch`);
    const says = await until(async () => ((s) => (/saved rows/.test(s) ? s : null))(await text(LINK)));
    check(/Version 1, with 12 saved rows, 1 name as initials\./.test(says || "") && /On your profile/.test(says!) && / Publish$/.test(says!) && !site.puts().length, `turned on, it says what's in the copy, and Publish waits to be pressed (${says})`);
    await looks("pub-2-check-1280");
    await tab.click(`${LINK} .share-copy`);
    const at = await until(() => text(`${LINK} .share-addr`));
    const c = site.of(alice.acct)[0];
    check(at?.replace(" ", "") === c?.page?.replace("http://", "") && /\/u\/alice\/ how-a-zipper-holds-together-[0-9a-f]{9}$/.test(at!), `published, its public address shows (${at})`);
    check(!!c && !!(await until(() => tab.js("/people with the link/.test(document.querySelector('[data-share]').getAttribute('aria-label'))"))), "and the Share button says people with the link");
    await looks("pub-3-public-1280");
    await tab.js("(window.copied = null, Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => (window.copied = t, Promise.resolve()) } }))");
    await tab.click(`${LINK} .share-copy`);
    check((await until(() => tab.js("window.copied"))) === c.page, "Copy link copies that address");

    // ---------- off the profile, a newer version, off ----------
    await tab.click(`${LINK} label.sub`);
    check(await until(() => site.of(alice.acct)[0].listed === false), "On your profile, off, takes it off the profile");
    check(await until(async () => (await text(`${LINK} .share-addr`)).includes("/s/")), "and the address is its link's");
    await tab.click(`${LINK} label.sub`);
    await until(() => site.of(alice.acct)[0].listed);
    // The tide clock, public at 1 and then changed.
    await post(alice, `/api/site/pages/${tide}`, { act: "publish" });
    await until(() => site.of(alice.acct).length === 2);
    await newer(tide, "Tide clock", "High at 6:40.");
    await open(tide);
    const row = await until(async () => ((s) => (/Version 1 is published/.test(s) ? s : null))(await text(`${LINK} .pubrow`)));
    check(row === "Version 1 is published Publish version 2", `a newer version waits for its button (${row})`);
    await until(() => tab.js(`!document.querySelector("${LINK} .pubrow button").disabled`));
    await looks("pub-4-newer-1280");
    const phone = await chrome.openTab(alice.cookie, 390, 844);
    await phone.go("#/");
    await open(zipper, phone);
    await until(() => phone.js(`!!document.querySelector("${LINK} .share-addr")`));
    await looks("pub-3-public-390", phone);
    const wide = await phone.js(`(() => { const s = document.querySelector(".sheet"); return [s.scrollWidth - s.clientWidth, document.documentElement.scrollWidth - innerWidth].join(); })()`);
    check(wide === "0,0", `on a phone it fits the sheet (${wide})`);
    await open(tide, phone);
    await until(() => phone.js(`!!document.querySelector("${LINK} .pubrow button:not(:disabled)")`));
    await looks("pub-4-newer-390", phone);

    // ---------- who sees each, on Artifacts ----------
    await post(alice, `/api/pages/${dough}/contributors`, { user: "bob", role: "view" });
    await until(async () => ((await get(bob, "/api/people/alice/spaces")).spaces || []).some((x: Json) => x.space === `page:${dough}`));
    await post(bob, `/api/people/alice/spaces/page/${dough}`, { yes: true });
    await tab.go("#/artifacts");
    const seen = await until(async () => {
      const all = (await tab.js(`Object.fromEntries([...document.querySelectorAll(".pg-tile")].map((t) => [t.querySelector(".ls-t b").textContent, t.querySelector(".at-seen")?.innerText.trim()]))`)) as Record<string, string>;
      return /Bob/.test(all?.["Dough for 4 loaves"] || "") ? all : null;
    });
    check(seen?.["How a zipper holds together"] === "On your profile" && seen["Tide clock"] === "Version 1 of 2 published" && /Bob$/.test(seen["Dough for 4 loaves"]) && seen["Six ducks, told apart"] === "Only you", `Artifacts says who sees each one (${short(seen)})`);
    await looks("pub-5-list-1280");
    await phone.go("#/artifacts");
    await until(() => phone.js("!!document.querySelector('.at-seen')"));
    await looks("pub-5-list-390", phone);

    // ---------- an agent asks ----------
    await post(alice, "/api/hello", { proc: "p-pub", label: "swift", agent: "Claude", session_id: "sess-pub", cwd: alice.home });
    const claude = (await stateOf((p) => get(alice, p))).agents.find((a: Json) => a.mine !== false)?.id;
    await post(alice, `/api/pages/${tide}/agents`, { agent: claude, role: "edit" });
    const asked = await post({ ...alice, cookie: "" }, "/api/procs/p-pub/publish", { artifact: tide });
    await tab.go("#/threads/sess-pub");
    const card = await until(async () => ((s) => (/Not now/.test(s) ? s : null))(await tab.js("document.body.innerText.replace(/\\s+/g, ' ')")));
    check(/Publish Tide clock, version 2\?/.test(card || "") && /Every agentbook account can see the page\. 4 saved rows, 1 name as initials\./.test(card!) && !!(await tab.js("!!document.querySelector('.ask-shot')")), `an agent's ask shows the artifact and what's in it (${short(asked)})`);
    await looks("pub-6-ask-1280");
    await phone.go("#/threads/sess-pub");
    await until(() => phone.js("!!document.querySelector('.ask-shot')"));
    await looks("pub-6-ask-390", phone);
    await tab.js("[...document.querySelectorAll('.ask-acts .btn')].find((b) => b.textContent.trim() === 'Publish')?.click()");
    check(await until(() => site.of(alice.acct).some((x) => x.meta.title === "Tide clock" && x.meta.version === 2)), "Publish on it publishes version 2");

    await open(zipper);
    await until(() => text(`${LINK} .share-addr`));
    await tab.click(`${LINK} label.switch`);
    check(await until(() => site.of(alice.acct).length === 1), "Anyone with the link, off, takes it off the site");
    check(await until(() => tab.js("/only you/.test(document.querySelector('[data-share]').getAttribute('aria-label'))")), "and the Share button says only you");

    // ---------- bob's, while alice's agentbook is off ----------
    check(await until(async () => (await get(bob, `/api/people/alice/things/${dough}`)).thing?.body?.copy, 30e3), "bob's agentbook has the sealed copy of the one he's on");
    await stop(alice);
    const b = await his.openTab(bob.cookie, 1280, 900);
    await b.go("#/");
    await pastSetup(b);
    await b.go(`#/people/alice/things/${dough}`);
    const line = await until(() => b.js(textOf(".art-copy")), 60e3);
    check(/^@alice’s agentbook is offline\. Copy from Today, \d/.test(String(line)), `with hers off, it opens from the copy, which says whose and from when (${line})`);
    const frame = await his.frame(/\/api\/artifact\//);
    check(await until(() => frame?.js("document.body.innerText.includes('Flour, water, salt, time.')")), "and draws it");
    await looks("pub-7-contact-1280", b);
    const bp = await his.openTab(bob.cookie, 390, 844);
    await bp.go(`#/people/alice/things/${dough}`);
    await until(() => bp.js("!!document.querySelector('.art-copy')"));
    await looks("pub-7-contact-390", bp);
    check(!chrome.errors.length && !his.errors.length, `no errors in either page (${short([...chrome.errors, ...his.errors])})`);
    await start(alice);
  } finally {
    chrome.close();
    his.close();
  }
});
