#!/usr/bin/env node
// A form in a real browser (web/components/post/AskForm.tsx): filled in on its thread and under its thread's row in a
// compact feed, with a file; an empty field stops Send; what you put in outlives a reload; sent, the thread keeps it.
// Run: node test/forms-ui.ts   (AGENTBOOK_SHOT_DIR=<dir> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";

const t = await start("forms-ui", 7400);
const FIELDS = [
  { label: "Release name", value: "Winter release" },
  { label: "Ship date", kind: "date", value: "2027-01-12" },
  { label: "Audience", options: ["Everyone", "Beta teams", "Staff"] },
  { label: "Platforms", kind: "several", options: ["Mac", "Windows", "Linux", "Phone"], value: "Mac, Windows" },
  { label: "Seats", kind: "number", value: "40", min: 1, max: 500 },
  { label: "Budget in dollars", kind: "number", optional: true },
  { label: "Banner", kind: "file", optional: true },
  { label: "Email 1,200 teams", kind: "switch" },
];
try {
  const ask = async (proc: string) => {
    await t.hello({ proc, label: proc, session_id: `sess-${proc}` });
    const p = `/api/procs/${proc}`;
    await t.req("POST", `${p}/post`, { body: { title: "Ship the winter release" } });
    await t.req("POST", `${p}/messages`, { body: { from: "agent", text: "The build passes on all four platforms. I need a few details before I publish." } });
    await t.req("POST", `${p}/questions`, { body: { kind: "form", title: "Winter release details", fields: FIELDS } });
    await t.req("POST", `${p}/status`, { body: { state: "idle", turn: "end" } });
  };
  await ask("wren");
  await ask("kite");
  const q = async (proc: string): Promise<Json> => (await t.req("GET", `/api/sessions/sess-${proc}`, { cookie: t.cookie })).questions[0];
  const banner = path.join(t.HOME, "banner.png");
  fs.writeFileSync(banner, "a picture");

  type Tab = Awaited<ReturnType<typeof t.openTab>>;
  const at = (box: string, label: string) => `${box} [data-field="${label}"]`;
  const pick = (tab: Tab, box: string, label: string, option: string) => tab.js(`[...document.querySelectorAll('${at(box, label)} .ask-pick')].find((b) => b.textContent === ${JSON.stringify(option)}).click()`);
  const on = (tab: Tab, box: string, label: string): Promise<string> => tab.js(`[...document.querySelectorAll('${at(box, label)} [aria-pressed=true]')].map((b) => b.textContent).join("|")`);
  const value = (tab: Tab, box: string, label: string): Promise<string> => tab.js(`document.querySelector('${at(box, label)} input').value`);
  const write = async (tab: Tab, box: string, label: string, text: string) => {
    await tab.js(`(() => { const i = document.querySelector('${at(box, label)} input'); i.focus(); i.select(); })()`);
    await tab.type(text);
    await sleep(60);
  };
  const send = (tab: Tab, box: string) => tab.js(`document.querySelector('${box} .ask-form-send').click()`);
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");

  // ---------- on its thread ----------
  const tab = await t.openTab(t.cookie, 1280, 1000);
  await tab.go("#/threads/sess-wren");
  const BOX = ".ask";
  check(await until(() => tab.js("document.querySelectorAll('.ask [data-field]').length === 8")), "a form is one card on its thread, with a field for each thing asked");
  check((await value(tab, BOX, "Release name")) === "Winter release" && (await on(tab, BOX, "Platforms")) === "Mac|Windows" && (await value(tab, BOX, "Seats")) === "40", "filled in with what its agent guessed");
  await tab.js("document.querySelector('.ask').scrollIntoView({ block: 'center' })");
  await tab.shot("form-desktop");
  await send(tab, BOX);
  check((await until(() => tab.js("document.querySelector('.ask-miss')?.textContent"))) === "Pick one." && (await tab.js("document.activeElement.textContent")) === "Everyone" && !(await q("wren")).answered, "Send with a field empty says so there, goes to the field, and sends nothing");
  await tab.shot("form-missing");
  await pick(tab, BOX, "Audience", "Beta teams");
  check(!(await until(() => tab.js("!!document.querySelector('.ask-miss')"), 400)), "which goes as you fill the field in");
  await write(tab, BOX, "Seats", "900");
  await send(tab, BOX);
  check((await until(() => tab.js("document.querySelector('.ask-miss')?.textContent"))) === "At most 500.", "a number over its limit says the limit");
  await write(tab, BOX, "Seats", "120");
  await write(tab, BOX, "Release name", "Winter 2027");
  await pick(tab, BOX, "Platforms", "Windows");
  await tab.go("#/threads/sess-wren");
  await until(() => tab.js("document.querySelectorAll('.ask [data-field]').length === 8"));
  check((await value(tab, BOX, "Release name")) === "Winter 2027" && (await value(tab, BOX, "Seats")) === "120" && (await on(tab, BOX, "Audience")) === "Beta teams" && (await on(tab, BOX, "Platforms")) === "Mac", "what you put in is there after a reload");

  await tab.cdp("Page.enable");
  await tab.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  tab.on("Page.fileChooserOpened", (p) => tab.cdp("DOM.setFileInputFiles", { files: [banner], backendNodeId: p.backendNodeId }));
  await tab.click(`${at(BOX, "Banner")} .btn`);
  check(await until(() => tab.js(`document.querySelector('${at(BOX, "Banner")} .btn').textContent === "banner.png"`)), "a file shows by its name");
  await tab.click(`${at(BOX, "Email 1,200 teams")} .switch`);
  await send(tab, BOX);
  const done = await until(async () => ((x) => x.answered && x)(await q("wren")));
  check(JSON.stringify(done?.answers) === JSON.stringify(["Winter 2027", "2027-01-12", "Beta teams", ["Mac"], 120, null, "banner.png", true]) && fs.readFileSync(done?.files?.[0]?.file.path || "/dev/null", "utf8") === "a picture", `Send sends them all, and the file (${JSON.stringify(done?.answers)})`);
  const said = await until(() => tab.js("document.querySelector('[data-answered] .ask-said')?.innerText"));
  check(/Release name\s+Winter 2027/.test(said || "") && /Jan 12, 2027/.test(said || "") && !/Budget/.test(said || "") && !(await tab.js("!!document.querySelector('.ask')")), `the thread keeps what you said, without the field you left empty (${JSON.stringify(said)})`);
  check(!(await tab.js("Object.keys(sessionStorage).some((k) => k.startsWith('agentbook.form.'))")), "and the tab keeps none of the form");
  await tab.shot("form-answered");

  // ---------- in a compact feed, on a phone ----------
  const phone = await t.openTab(t.cookie, 390, 844);
  await phone.go("#/");
  await phone.js("localStorage.setItem('agentbook.feedView', 'compact')");
  await phone.go("#/");
  const ROW = '[data-row-ask="sess-kite"]';
  check(await until(() => phone.js(`document.querySelectorAll('${ROW} [data-field]').length === 8`)), "in Compact the form is whole under its thread's row");
  await phone.js(`document.querySelector('${ROW}').scrollIntoView()`);
  await phone.js("scrollBy(0, -130)");
  await sleep(200);
  await phone.shot("form-compact-phone");
  check(await fits(phone), "and no wider than a phone");
  const small = await phone.js(`[...document.querySelectorAll('${ROW} .ask-pick, ${ROW} .ask-fields input:not([type=checkbox]), ${ROW} .ask-file .btn, ${ROW} .ask-form-send')].filter((e) => e.getBoundingClientRect().height < 44).length`);
  check(small === 0, `everything there is tall enough for a finger (${small} aren't)`);
  await write(phone, ROW, "Release name", "Folded");
  await phone.js(`document.querySelector('${ROW} .row-box-less').click()`);
  check(await until(() => phone.js(`!document.querySelector('${ROW} [data-field]') && [...document.querySelectorAll('${ROW} button')].some((b) => b.textContent === "Fill in 8 fields")`)), "Show less folds it to its title and how much there is to fill in");
  await phone.js(`[...document.querySelectorAll('${ROW} button')].find((b) => b.textContent === "Fill in 8 fields").click()`);
  await until(() => phone.js(`!!document.querySelector('${ROW} [data-field]')`));
  check((await value(phone, ROW, "Release name")) === "Folded", "opened again, it has what you'd put in");
  await pick(phone, ROW, "Audience", "Staff");
  await send(phone, ROW);
  check(await until(async () => (await q("kite")).answers?.[2] === "Staff"), "and it's sent from the row");
  check(await until(() => phone.js(`!document.querySelector('${ROW}')`)), "which is an ordinary one again");
  await phone.shot("form-compact-after");
  check(!t.errors.length, `no errors on the page (${t.errors.join("\n")})`);
} catch (e) {
  check(false, "the form, in a browser", String((e as Error).stack || e));
}
await t.end();
