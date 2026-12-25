#!/usr/bin/env node
// Pick a folder, in Add a workspace, on a new machine that shares nothing yet (plugin/cli/gate.ts), in a real browser:
// from the message box, through the home folder to one in Documents, added with no command, and a thread that starts in
// it. What the list leaves out, the way back from a folder that doesn't open, and what it says while macOS asks whether
// agentbook can open Downloads, and when that's refused.
// Run: node test/add-folder-ui.ts   (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> for pictures)

import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";

let person = "";
let claude = "";
const t = await start("add-folder-ui", 5290, 10, (home) => {
  [person, claude] = [path.join(home, "person"), path.join(home, "claude")];
  for (const d of ["Documents/Garden plan", "Downloads", "Library/Mail", ".ssh"]) fs.mkdirSync(path.join(person, d), { recursive: true });
  fs.symlinkSync("/usr", path.join(person, "Elsewhere"));
  fs.mkdirSync(claude);
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ starts_per_hour: 1000 }));
  const env = { HOME: person, CLAUDE_CONFIG_DIR: claude, FAKE_CLAUDE_DIR: claude };
  if (process.platform !== "darwin") return env;
  // Downloads as macOS has it: each read of it waits for the answer to its question, then fails if that's no. Not from a
  // file: agentbook-server, which takes NODE_OPTIONS too, may not read one here.
  const [downloads, reads, answered] = [path.join(person, "Downloads"), path.join(home, "reads"), path.join(home, "answer")].map((f) => JSON.stringify(f));
  const macos = `import fs from "node:fs";
const readdir = fs.promises.readdir;
fs.promises.readdir = async (dir, ...more) => {
  if (dir === ${downloads}) {
    fs.appendFileSync(${reads}, "x");
    while (!fs.existsSync(${answered})) await new Promise((r) => setTimeout(r, 50));
    fs.appendFileSync(${reads}, ".");
    if (fs.readFileSync(${answered}, "utf8") === "no") throw Object.assign(new Error("EPERM"), { code: "EPERM" });
  }
  return readdir(dir, ...more);
};`;
  return { ...env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(macos)}`, AGENTBOOK_ASKING_MS: "1500" };
});
const plan = path.join(person, "Documents", "Garden plan");
const shared = () => JSON.parse(fs.readFileSync(path.join(t.HOME, "cli", "gate.json"), "utf8")).folders || [];
const tab = await t.openTab();

// A press on a button or a menu's row by how what it says starts, in the box while it's open.
const press = (text: string) =>
  until(
    () =>
      tab.js(`(() => {
        const b = [...(document.querySelector(".modal--add[open]") || document).querySelectorAll("button, [role^=menuitem], [role=option]")].filter((x) => x.offsetParent && (x.innerText || "").trim().startsWith(${JSON.stringify(text)})).pop();
        b?.click();
        return !!b;
      })()`),
    8000,
  );
// The folder the picker is in, once it's `where`: its folders, whether it has its Add, and why it didn't open.
interface Seen {
  at: string;
  folders: string[];
  add: boolean;
  error: string;
}
const seen = (): Promise<Seen | null> =>
  tab.js(`(() => {
    const b = document.querySelector(".modal--add[open] .browser");
    return b && {
      at: b.querySelector(".browser-path")?.innerText,
      folders: [...b.querySelectorAll(".browser-dir")].map((x) => x.innerText.trim()),
      add: b.innerText.includes("Add this folder"),
      error: b.querySelector(".auth-err")?.innerText || "",
    };
  })()`) as Promise<Seen | null>;
const reach = async (where: string) => (await until(async () => ((await seen())?.at === where ? seen() : null), 8000)) || (await seen());
const up = () => tab.click('.modal--add[open] [aria-label="Up a folder"]');

await tab.go("#/");
await press("No workspace");
await press("Add a workspace");
await press("Pick a folder");
const home = await reach("~");
check(home?.folders.join() === (process.platform === "darwin" ? "Documents,Downloads,Elsewhere" : "Documents,Downloads,Elsewhere,Library"), "a new machine's picker lists Documents and Downloads, without what's hidden or a Mac's Library", JSON.stringify(home));
check(home?.add === false, "and doesn't offer to add the home folder");
await tab.shot("add-folder-home");

await press("Elsewhere");
const out = await reach("~/Elsewhere");
check(/outside the folders this machine shares/.test(out?.error || "") && !out?.add, "a link out of the home folder doesn't open, and says why", JSON.stringify(out));
await tab.shot("add-folder-error");
await press("Try again");
check(/outside the folders/.test((await reach("~/Elsewhere"))?.error || ""), "Try again asks again");
await up();
check((await reach("~"))?.folders.includes("Documents"), "and Up goes back from it");

if (process.platform === "darwin") {
  const error = async (is: RegExp) => is.test((await until(async () => (is.test((await seen())?.error || "") ? seen() : null), 8000))?.error || (await seen())?.error || "");
  const reads = () => fs.readFileSync(path.join(t.HOME, "reads"), "utf8");
  const answer = async (said: string) => (fs.writeFileSync(path.join(t.HOME, "answer"), said), await until(async () => reads().endsWith("."), 8000));
  await press("Downloads");
  check(await error(/^macOS is asking on .+ whether agentbook can open ~\/Downloads\. Answer there, then try again\.$/), "a folder macOS asks about says where to answer", JSON.stringify(await seen()));
  await tab.shot("add-folder-asking");
  for (let i = 0; i < 3; i++) {
    await press("Try again");
    await reach("~/Downloads");
  }
  check((await error(/^macOS is asking/)) && reads() === "x", "and trying again meanwhile doesn't read it once more");
  await answer("no");
  await press("Try again");
  check(await error(/^macOS keeps agentbook out of ~\/Downloads\. Turn on access in System Settings/), "answered no, it says where that's changed", JSON.stringify(await seen()));
  await answer("yes");
  await press("Try again");
  check(await until(async () => (await seen())?.add, 8000), "and yes, it opens", JSON.stringify(await seen()));
  await up();
  await reach("~");
}

await press("Documents");
const documents = await reach("~/Documents");
check(documents?.folders.join() === "Garden plan" && documents.add, "Documents opens, and can be added", JSON.stringify(documents));
await press("Garden plan");
check((await reach("~/Documents/Garden plan"))?.add, "so does a folder in it");
await tab.shot("add-folder-picked");
check(!shared().length, "with nothing shared by looking");
await press("Add this folder");
check(await until(() => tab.js(`!document.querySelector(".modal--add[open]") && [...document.querySelectorAll(".launch-opts .opt-v")].some((x) => x.innerText === "Garden plan")`), 8000), "added, it's the message box's workspace");
check(await until(async () => shared().join() === "~/Documents/Garden plan", 8000), "and shared, with no command", JSON.stringify(shared()));

await tab.js(`document.querySelector("[data-launch] :is(textarea, [contenteditable])")?.focus()`);
await tab.type("List what to plant in March.");
await press("Start");
const calls = () => fs.readFileSync(path.join(claude, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { args: string[]; cwd: string });
const started = await until(async () => calls().find((c) => c.args.includes("--bg") && c.args.some((a) => a.includes("plant in March"))), 15e3);
check(started && fs.realpathSync(started.cwd) === plan, "a thread starts in it", JSON.stringify(started || (await tab.js("document.body.innerText.slice(0, 600)"))));
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
