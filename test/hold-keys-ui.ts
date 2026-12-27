#!/usr/bin/env node
// Holding ⌘ in agentbook for Mac (web/components/HoldKeys.tsx), in a real browser with a stand-in for the app: the keys
// show after a moment on the tabs, the first nine threads and New thread, and not for a quick ⌘C; ⌥⌘ and a number opens
// that thread in each mode, from a box you're writing in too; the app's New Thread starts one from any screen; an app
// that doesn't start threads with ⌘N shows no key there; and in a browser there's none of it.
// Run: node test/hold-keys-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder>: pictures of each)

import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("hold-keys-ui", 7780, 10);
const { req, project } = t;
try {
  for (let i = 1; i <= 11; i++) {
    await req("POST", "/api/hello", { body: { proc: `box-${i}`, label: `b${i}`, agent: "Claude", session_id: `sess-${i}`, cwd: project } });
    await req("POST", `/api/procs/box-${i}/post`, { body: { title: `Thread ${i}` } });
    await req("POST", `/api/procs/box-${i}/messages`, { body: { from: "agent", text: `Thread ${i} started.` } });
  }
  const open = async (shell: string) => {
    const tab = await t.openTab(undefined, 1440, 900);
    await tab.cdp("Page.enable");
    if (shell)
      await tab.cdp("Page.addScriptToEvaluateOnNewDocument", {
        source: `if (window === top) {
          const tabs = Array.from({ length: 10 }, (_, i) => ({ id: "t" + i, title: "Tab " + (i + 1), on: !i, at: "/" }));
          Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: "", ${shell} request: async (t) => (t === "tabs" ? { tabs, closed: [] } : t === "session" ? null : {}) }) });
        }`,
      });
    await tab.go("#/");
    const press = (type: string, key: string, code: string, modifiers: number) => tab.cdp("Input.dispatchKeyEvent", { type, key, code, modifiers });
    const hold = () => press("rawKeyDown", "Meta", "MetaLeft", 4);
    const letGo = () => press("keyUp", "Meta", "MetaLeft", 0);
    const keys = async () => String(await tab.js("[...document.querySelectorAll('.hold-keys kbd')].map((k) => k.textContent).join(' ')"));
    // As the mode last picked in any tab, which a tab with none of its own opens in (web/lib/tab-prefs.ts).
    const mode = async (m: string, hash = "#/") => {
      await tab.js(`localStorage.setItem("agentbook.feedView", ${JSON.stringify(m)}); localStorage.removeItem("agentbook.wbOpen"); sessionStorage.removeItem("agentbook.tab")`);
      await tab.go(hash);
    };
    return { tab, press, hold, letGo, keys, mode };
  };
  const { tab, press, hold, letGo, keys, mode } = await open("newThread: true,");
  const TABS = "⌘1 ⌘2 ⌘3 ⌘4 ⌘5 ⌘6 ⌘7 ⌘8 ⌘9";
  const ROWS = TABS.replaceAll("⌘", "⌥⌘");
  const HASH = "decodeURIComponent(location.hash)";

  const LISTS: [string, string, string][] = [
    ["workbench", ".wb-rail .wb-row", "e.dataset.wbRow"],
    ["chat", ".cm-rows .cm-row", "e.dataset.chatThread"],
    ["compact", ".act-row:has(.act-row-t)", "e.querySelector('.act-row-t').hash.split('/').pop()"],
    ["board", ".board-col .bcard[data-thread]", "e.dataset.thread"],
  ];
  for (const [m, rows, id] of LISTS) {
    await mode(m);
    check(await until(() => tab.js(`document.querySelectorAll(${JSON.stringify(rows)}).length >= 3 && document.querySelectorAll(".mac-tab").length === 10`), 8000), `${m}: its threads and ten tabs are there`);
    await sleep(400);
    check((await keys()) === "", `${m}: no keys before ⌘`);
    await hold();
    await until(async () => (await keys()) !== "", 2000);
    await sleep(100);
    const said = await keys();
    const n = said.split(" ").filter((k) => k.startsWith("⌥")).length;
    check(said === `${TABS} ${ROWS.split(" ").slice(0, n).join(" ")} ⌘N` && n >= 3, `${m}: ⌘ held shows the tabs', the threads' (${n}) and New thread's`, said);
    const spots = JSON.parse(String(await tab.js(`JSON.stringify([...document.querySelectorAll(".hold-keys kbd")].map((k) => { const r = k.getBoundingClientRect(); return [k.textContent, r.x, r.y, r.right, r.bottom]; }))`))) as [string, number, number, number, number][];
    check(spots.every(([, x, y, r, b]) => x >= 0 && y >= 0 && r <= 1440 && b <= 900) && !spots.some((a, i) => spots.some((b, j) => j > i && a[1] < b[3] && b[1] < a[3] && a[2] < b[4] && b[2] < a[4])), `${m}: each in the window, and none on another`, JSON.stringify(spots));
    await tab.shot(`hold-keys-${m}`);
    const third = await tab.js(`(() => { const e = document.querySelectorAll(${JSON.stringify(rows)})[2]; return ${id}; })()`);
    await press("rawKeyDown", "Alt", "AltLeft", 5);
    // ⌥ makes another character of a number.
    await press("rawKeyDown", "£", "Digit3", 5);
    check(await until(() => tab.js(`${HASH}.includes(${JSON.stringify(third)})`), 4000), `${m}: ⌥⌘3 opens the third thread (${third})`, String(await tab.js(HASH)));
    await letGo();
    await sleep(80);
    check((await keys()) === "", `${m}: ⌘ let go, no keys`);
  }

  // Cards and Pictures have no list of threads: no keys for one, nor for what needs you beside them.
  await req("POST", "/api/procs/box-2/questions", { body: { title: "Which one?", options: ["This", "That"] } });
  for (const m of ["cards", "pictures"]) {
    await mode(m);
    if (m === "cards") check(await until(() => tab.js("!!document.querySelector('.rail-need-row')"), 8000), "cards: a thread needs you, beside the cards");
    await sleep(300);
    await hold();
    await until(async () => (await keys()) !== "", 2000);
    check((await keys()) === `${TABS} ⌘N`, `${m}: ⌘ held shows the tabs' and New thread's alone`, await keys());
    await tab.shot(`hold-keys-${m}`);
    await press("rawKeyDown", "¡", "Digit1", 5);
    await sleep(300);
    check(!String(await tab.js(HASH)).includes("sess-"), `${m}: and ⌥⌘1 goes nowhere`, String(await tab.js(HASH)));
    await letGo();
  }

  // ---------- what isn't a hold ----------
  await mode("workbench");
  await until(() => tab.js("document.querySelectorAll('.wb-rail .wb-row').length >= 3"), 8000);
  await hold();
  await press("rawKeyDown", "c", "KeyC", 4);
  await sleep(350);
  check((await keys()) === "", "a quick ⌘C shows none");
  await letGo();
  await hold();
  await until(async () => (await keys()) !== "", 2000);
  await tab.js("dispatchEvent(new Event('blur'))");
  await sleep(80);
  check((await keys()) === "", "nor does a window you've left (⌘⇥)");
  await letGo();

  // ---------- New thread ----------
  const start = () => tab.js("!window.dispatchEvent(new CustomEvent('agentbook-new-thread', { cancelable: true }))");
  const writing = () => until(() => tab.js(`!!document.activeElement?.closest("form[data-launch]")`), 5000);
  for (const m of ["workbench", "chat", "cards", "compact", "board", "inbox", "pictures"])
    for (const from of ["#/", "#/threads/sess-3", "#/artifacts"]) {
      await mode(m, from);
      await sleep(300);
      check((await start()) === true && (await writing()), `${m}: New Thread at ${from} puts you in a new thread's box`, String(await tab.js(HASH)));
      if (m === "inbox" && from === "#/") await tab.shot("hold-keys-inbox-new");
    }

  // From a box you're writing in, a thread's key still goes to the thread.
  await mode("workbench");
  await until(() => tab.js("document.querySelectorAll('.wb-rail .wb-row').length >= 3"), 8000);
  await start();
  await writing();
  const first = await tab.js("document.querySelector('.wb-rail .wb-row').dataset.wbRow");
  await press("rawKeyDown", "¡", "Digit1", 5);
  check(await until(() => tab.js(`${HASH}.includes(${JSON.stringify(first)})`), 4000), "⌥⌘1 goes to the first thread from a box you're writing in");

  // ---------- an app from before, and a browser ----------
  const old = await open("");
  check(!(await old.tab.js("!!window.agentbookShell")), "a browser has no app around the page");
  await old.mode("workbench");
  await until(() => old.tab.js("document.querySelectorAll('.wb-rail .wb-row').length >= 3"), 8000);
  await old.hold();
  await sleep(350);
  check((await old.keys()) === "", "in a browser ⌘ shows none");
  const before = await open("key2: 1,");
  await before.mode("workbench");
  await until(() => before.tab.js("document.querySelectorAll('.wb-rail .wb-row').length >= 3"), 8000);
  await before.hold();
  await until(async () => (await before.keys()) !== "", 2000);
  check((await before.keys()).startsWith(TABS) && !(await before.keys()).includes("⌘N"), "an app whose ⌘N opens a window shows none on New thread", await before.keys());
  check(!t.errors.length, "no errors", t.errors.join("\n"));
} finally {
  await t.end();
}
