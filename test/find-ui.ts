#!/usr/bin/env node
// ⌘F in agentbook for Mac (web/components/FindBar.tsx), in a real browser with a stand-in for the app: the bar opens over
// the page and over a dialog, and goes from one place to the next with ↵, ⇧↵, ⌘G and ⇧⌘G, scrolling to each; case,
// accents, and bold text or a link in the middle don't matter, and what can't be seen isn't found; what comes while the
// bar is open is found too; the app's Edit menu asks in an event; and in a browser and in the app for Windows, ⌘F and
// Ctrl F are left to the browser.
// Run: node test/find-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";
import { finder, fold } from "../web/lib/find-words.ts";

check(fold("Olá, AÇÃO İ ﬁ") === "ola, acao i ﬁ" && fold("Straße 日本").length === 9, "letters compare without case or accents, one for one", fold("Olá, AÇÃO İ ﬁ"));
check(finder("  ") === null && finder("a.b (c)")!.test("a.b\n (c)") && !finder("a.b")!.test("axb"), "what's typed is words, not a pattern, with any space between them");

const t = await start("find-ui", 7560, 10);
const { req, project } = t;
try {
  await req("POST", "/api/hello", { body: { proc: "box-9", label: "b9", agent: "Claude", session_id: "sess-find", cwd: project } });
  await req("POST", "/api/procs/box-9/post", { body: { title: "Where the zebra went" } });
  const say = (text: string) => req("POST", "/api/procs/box-9/messages", { body: { from: "agent", text } });
  const filler = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long message.`).join("\n\n");
  await say(`The first zébra is at the top.\n\n${filler}\n\nA **zeb**ra in two parts.\n\n${filler}\n\nThe last [ZEBRA](https://example.com) of this one.`);
  const open = async (platform: string | null) => {
    const tab = await t.openTab(undefined, 1280, 860);
    await tab.cdp("Page.enable");
    if (platform)
      await tab.cdp("Page.addScriptToEvaluateOnNewDocument", {
        source: `if (window === top) Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "${platform}", key: "", request: async (t) => (t === "tabs" ? { tabs: [], closed: [] } : t === "session" ? null : {}) }) });`,
      });
    await tab.go("#/");
    const press = async (k: string, modifiers = 4) => {
      const code = k.length === 1 ? `Key${k.toUpperCase()}` : k;
      for (const type of ["rawKeyDown", "keyUp"]) await tab.cdp("Input.dispatchKeyEvent", { type, key: k, code, windowsVirtualKeyCode: k === "Escape" ? 27 : k === "Enter" ? 13 : k.toUpperCase().charCodeAt(0), modifiers });
      await sleep(80);
    };
    const said = async () => String(await tab.js("document.querySelector('.find [role=status]')?.textContent ?? 'closed'"));
    const says = async (want: string | RegExp, ms = 5000) => !!(await until(async () => (typeof want === "string" ? (await said()) === want : want.test(await said())), ms));
    // The place you're at: its words, and whether it's in the window and not under the top bar.
    const here = async () => JSON.parse(String(await tab.js(`JSON.stringify((() => { const r = [...(CSS.highlights.get("find-on") || [])][0]; if (!r) return null; const b = r.getBoundingClientRect(); return { text: r.toString(), seen: b.width > 0 && b.top >= document.querySelector(".top").getBoundingClientRect().bottom && b.bottom <= innerHeight, y: Math.round(b.top) }; })())`))) as { text: string; seen: boolean; y: number } | null;
    return { tab, press, said, says, here };
  };

  const { tab, press, said, says, here } = await open("macos");
  const hash = String(await until(() => tab.js(`[...document.querySelectorAll('a[href*="/threads/"]')].find((a) => /zebra/i.test(a.closest("article, li, .card, .act-row")?.textContent || a.textContent))?.getAttribute("href") || null`), 10000));
  await tab.go(hash);
  await until(() => tab.js("/The last ZEBRA/.test(document.body.innerText)"), 10000);
  check((await said()) === "closed", "no bar until ⌘F");
  await press("f");
  check(await tab.js("document.activeElement === document.querySelector('.find input')"), "⌘F opens the bar, with the cursor in its box");
  check((await said()) === "", "nothing typed says nothing");
  await tab.type("zebra");
  check(await says(/^\d+ of \d+$/), "typed, it says how many places there are", await said());
  const n = Number((await said()).split(" of ")[1]);
  await tab.shot("find-1");
  const seen: string[] = [];
  const ys = new Set<number>();
  let inView = 0;
  for (let i = 0; i < n; i++) {
    await press("Enter", 0);
    const h = await here();
    seen.push(h?.text || "");
    ys.add(h?.y ?? -1);
    if (h?.seen) inView++;
    else await tab.shot(`find-unseen-${i}`);
  }
  for (const w of ["zébra", "zebra", "ZEBRA"]) check(seen.includes(w), `↵ gets to “${w}”`, seen.join(" | "));
  check(inView === n && ys.size > 1, `and scrolls to each one, opening the long message they're in (${inView} of ${n} in the window)`, seen.join(" | "));
  await tab.shot("find-2");
  const at = Number((await said()).split(" of ")[0]);
  await press("Enter", 8);
  check(await says(`${((at - 2 + n) % n) + 1} of ${n}`), "⇧↵ goes back one", await said());
  await tab.js("document.activeElement.blur()");
  await press("g");
  check(await says(`${at} of ${n}`), "⌘G goes on, from anywhere on the page", await said());
  await press("g", 12);
  check(await says(`${((at - 2 + n) % n) + 1} of ${n}`), "and ⇧⌘G back", await said());

  const was = await said();
  await say("One more zebra, just now.");
  check(await says(`${was.split(" ")[0]} of ${n + 1}`, 15000), "a message that comes is found too, and you stay where you are", await said());

  await press("f");
  check(await tab.js("(() => { const i = document.querySelector('.find input'); return document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()"), "⌘F again picks the words, to type over");
  await tab.type("no such words here");
  check(await says("None"), "words that aren't there say None", await said());
  check(await tab.js("[...document.querySelectorAll('.find .icon-btn')].filter((b) => b.disabled).length === 2"), "with nowhere to go");
  await tab.shot("find-none");
  await press("Escape", 0);
  check((await said()) === "closed" && !(await tab.js("CSS.highlights.has('find') || CSS.highlights.has('find-on')")), "Esc closes the bar, and nothing's marked");

  // What's there and can't be seen.
  await tab.js(`(() => { const d = document.createElement("div"); d.id = "t"; d.innerHTML = '<p>quagga</p><p style="display:none">quagga</p><p style="visibility:hidden">quagga <b style="visibility:visible">quagga</b></p><details><summary>quagga</summary>quagga</details><span style="position:absolute;width:1px;height:1px;overflow:hidden">quagga</span><div>quag</div><div>ga</div><textarea>quagga</textarea>'; document.querySelector("[data-view]").prepend(d); })()`);
  await press("f");
  await tab.type("quagga");
  check(await says("1 of 3"), "what's hidden, closed or in a box isn't found, nor a word across two blocks", await said());
  await press("Escape", 0);
  await tab.js("document.querySelector('#t').remove()");

  console.log("\n-- over a dialog");
  await req("POST", "/api/vault", { cookie: t.cookie, body: { name: "OPENAI_API_KEY", value: "sk-proj-aaaaaaaaaaaaaaaaaaaa1234", note: "Evals" } });
  await tab.go("#/people/oscar/settings/vault");
  await until(() => tab.js("!!document.querySelector('#set-vault .set-rows li')"), 8000);
  await press("f");
  await tab.type("openai");
  check(await says("1 of 1"), "a key on the Vault page is found", await said());
  await tab.shot("find-vault");
  await tab.js("document.querySelector('#set-vault .set-name button').click()");
  check(await until(async () => (await said()) === "closed", 4000), "a dialog that opens over the page closes the bar");
  await press("f");
  check(await tab.js("document.activeElement === document.querySelector('dialog[open] .find input')"), "⌘F there opens the bar over the dialog");
  await tab.type("openai");
  check(await says("1 of 1"), "and looks in the dialog alone", await said());
  await tab.shot("find-dialog");
  await press("Escape", 0);
  check((await said()) === "closed" && (await tab.js("!!document.querySelector('dialog[open]')")), "Esc closes the bar, not the dialog");
  await press("f");
  await tab.js("[...document.querySelectorAll('dialog[open] button')].find((b) => b.getAttribute('aria-label') === 'Close' && !b.closest('.find')).click()");
  check(await until(async () => (await said()) === "closed", 4000), "and the dialog takes the bar with it");

  console.log("\n-- from the app's menu");
  const ask = (by: number) => tab.js(`!dispatchEvent(new CustomEvent("agentbook-find", { detail: ${by}, cancelable: true }))`);
  check((await ask(0)) && (await until(async () => (await said()) !== "closed", 3000)), "Edit › Find opens the bar, and the page says so");
  await tab.type("vault");
  await says(/^1 of \d+$/);
  await ask(1);
  check(await says(/^2 of \d+$/), "Find Next goes on", await said());
  await ask(-1);
  check(await says(/^1 of \d+$/), "and Find Previous back", await said());
  await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await sleep(200);
  await tab.shot("find-dark");

  console.log("\n-- elsewhere");
  const linux = await open("linux");
  await linux.press("f", 2);
  check((await linux.said()) !== "closed", "Ctrl F in the app for Linux");
  for (const [name, platform, mod] of [["a browser", null, 4], ["the app for Windows", "windows", 2]] as const) {
    const b = await open(platform);
    await b.tab.js("addEventListener('keydown', (e) => (window.left = !e.defaultPrevented))");
    await b.press("f", mod);
    check((await b.said()) === "closed" && (await b.tab.js("window.left")), `${name} keeps its own find`);
  }
  check(!t.errors.length, "no error in the page", t.errors.slice(0, 3).join("\n      "));
} finally {
  await t.end();
}
