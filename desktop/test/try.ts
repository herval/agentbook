#!/usr/bin/env node
// The app for Windows and Linux, tried as someone who just installed it: from no agentbook at all (on Windows no Linux
// either) to signed in, an agent's question answered from the menu, and off again. It runs the real app on a real
// screen, and takes a picture at each step: dist/desktop/try/. The sign-in service and the agents are made up
// (relay.ts, agents.ts); the rest is what people get.
//
//   node desktop/test/try.ts <the app's program> [--start | --wsl-1 | --locks-up]
//
// --start: only until agentbook runs, which takes no browser; on Windows only as far as that gets with no WSL 2.
// --wsl-1: Windows has an Ubuntu already, on WSL 1, with robin in it.
// --locks-up: Ubuntu locks up as its setup ends.
// Only for a machine that's thrown away after (.github/workflows/desktop.yml): it uses agentbook's own folder and ports,
// and on Windows it installs Ubuntu. On Linux it wants a desktop session to run in (session.sh).

import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { browser } from "./browser.ts";

const APP = path.resolve(process.argv[2]);
const HERE = import.meta.dirname;
const OUT = path.resolve(HERE, "..", "..", "dist", "desktop", "try");
const LOOK = path.join(OUT, "look");
const WIN = process.platform === "win32";
const START = process.argv.includes("--start");
const WSL_1 = process.argv.includes("--wsl-1");
const LOCKS_UP = process.argv.includes("--locks-up");
const RELAY = 4999;
const PASSWORD = "Correct-Horse-7";
if (!process.env.GITHUB_ACTIONS && !process.argv.includes("--here")) {
  console.error("This uses agentbook's own folder and ports, so it's for a machine that's thrown away after. --here says this is one.");
  process.exit(1);
}
fs.mkdirSync(LOOK, { recursive: true });

type Button = { id: string; name: string };
type State = {
  state: string;
  runs: { version: string; page: string } | null;
  screen: { title: string; text: string; big: string; busy: boolean; rows: (Button & { note: string })[]; buttons: Button[] };
  window: { visible: boolean; url: string; page: string | null; name: string };
  menu: string[];
  tray: boolean;
  badge: number;
  waiting: { key: string; title: string; options: string[] }[];
  opened: string | null;
};
let failures = 0;
const log = (line: string) => (console.log(line), fs.appendFileSync(path.join(OUT, "try.txt"), `${line}\n`));
const check = (ok: unknown, what: string, more: unknown = "") => {
  log(`${ok ? "PASS" : "FAIL"}  ${what}${!ok && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!ok) failures++;
  return !!ok;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | Promise<T>, seconds = 30): Promise<T | null> {
  for (const end = Date.now() + seconds * 1000; ; await sleep(250)) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v || Date.now() > end) return v || null;
  }
}
const state = (): State => JSON.parse(fs.readFileSync(path.join(LOOK, "state.json"), "utf8"));
const says = () => {
  const { title, text, big, busy, rows, buttons } = state().screen;
  return [title, big, text, ...rows.map((r) => `${r.name} (${r.note})`), ...buttons.map((b) => `[${b.name}]`), busy ? "…" : ""].filter(Boolean).join(" / ");
};
async function press(id: string) {
  fs.writeFileSync(path.join(LOOK, "next"), id);
  fs.renameSync(path.join(LOOK, "next"), path.join(LOOK, "do"));
  await until(() => !fs.existsSync(path.join(LOOK, "do")), 10);
}
/** Code in the page that the app has on screen: its value. */
async function inApp(code: string): Promise<unknown> {
  const said = path.join(LOOK, "said.json");
  fs.rmSync(said, { force: true });
  fs.writeFileSync(path.join(LOOK, "next"), code);
  fs.renameSync(path.join(LOOK, "next"), path.join(LOOK, "js"));
  await until(() => fs.existsSync(said), 10);
  return fs.existsSync(said) ? JSON.parse(fs.readFileSync(said, "utf8") || "null") : undefined;
}
const run = (program: string, ...words: string[]) => spawnSync(program, words, { encoding: "utf8", timeout: 60e3 });
const ps = (file: string, ...words: string[]) => run("powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(HERE, file), ...words);
let pictures = 0;
async function shot(name: string) {
  await sleep(1200);
  const file = path.join(OUT, `${String(++pictures).padStart(2, "0")}-${name}.png`);
  const r = WIN ? ps("shot.ps1", "-Out", file) : run("import", "-window", "root", file);
  if (!fs.existsSync(file)) log(`      no picture: ${r.stderr || r.error?.message}`);
}
/** Text and Enter, to whatever window is in front, once `back` letters there are gone. Says which window that was. */
function type(text: string, back = 0) {
  const front = WIN ? "" : `keys to: ${run("xdotool", "getactivewindow", "getwindowname").stdout.trim()}`;
  const r = WIN ? ps("keys.ps1", "-Back", String(back), "-Text", text, "-Enter") : run("xdotool", "type", "--delay", "40", text);
  if (!WIN) run("xdotool", "key", "Return");
  const said = `${front}${r.stdout}${r.stderr}`.trim() || r.error?.message || "";
  log(`      ${said}`);
  return said;
}
const escape = () => (WIN ? ps("keys.ps1", "-Escape") : run("xdotool", "key", "Escape"));

// The Linux that agentbook runs in.
const wsl = (words: string[]) => (WIN ? ["wsl.exe", "-d", "Ubuntu", "--cd", "~", "--exec", ...words] : words);
const linux = (...words: string[]) =>
  new Promise<string>((done) => {
    const [program, ...rest] = wsl(words);
    const p = spawn(program, rest, { env: { ...process.env, WSL_UTF8: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    const said = ["", ""];
    [p.stdout, p.stderr].forEach((s, i) => s.setEncoding("utf8").on("data", (d) => (said[i] += d)));
    const over = (why: string) => (clearTimeout(late), done(`${said[0]}${why && (said[1] || why)}`.trim()));
    // Not when its output ends: something it started can keep that open for good.
    const late = setTimeout(() => (p.kill(), over("nothing more within 2 minutes")), 120e3);
    p.on("error", (e) => over(e.message));
    p.on("exit", (code) => setTimeout(over, 200, code ? `exit ${code}` : ""));
  });
const sh = (script: string) => linux("sh", "-c", script);
// WSL starts a user's session with a command that it waits for, and until that ends every call into that Linux waits too.
// Now and then that's for good, by a mistake of WSL's own (3.0.5). With this in place the command itself doesn't end, once.
const trap = (root = "") =>
  `cd ${root}/usr/bin && { [ -e systemctl.real ] || { mv systemctl systemctl.real && printf '%s\\n' '#!/bin/sh' 'case "$*" in "is-active user@"*) [ -e /var/lib/locked-up ] || { touch /var/lib/locked-up; exec sleep 9999; };; esac' 'exec /usr/bin/systemctl.real "$@"' > systemctl && chmod +x systemctl; }; } && rm -f ${root}/var/lib/locked-up && echo set`;
/** A line for root in the machine that WSL runs every Linux in: what comes back. Ubuntu lets nobody else in during its setup. */
async function underneath(line: string): Promise<string> {
  const p = spawn("wsl.exe", ["--debug-shell"], { env: { ...process.env, WSL_UTF8: "1" }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let said = "";
  for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (d) => (said += d));
  for (const words of ["", "stty -echo", `${line}; echo THE-""END`]) await sleep(2500), p.stdin.write(`${words}\n`);
  await until(() => said.includes("THE-END"), 20);
  p.kill();
  return said;
}
const there = (file: string) => (WIN ? `/mnt/${file[0].toLowerCase()}${file.slice(2).replaceAll("\\", "/")}` : file);
const kids: ChildProcess[] = [];
function inLinux(words: string[], name: string): ChildProcess {
  const [program, ...rest] = wsl(words);
  const p = spawn(program, rest, { stdio: ["pipe", "pipe", "pipe"] });
  for (const s of [p.stdout, p.stderr]) s!.on("data", (d) => fs.appendFileSync(path.join(OUT, `${name}.log`), d));
  kids.push(p);
  return p;
}
const heard = (name: string, what: RegExp, seconds = 30) => until(() => what.exec(fs.readFileSync(path.join(OUT, `${name}.log`), "utf8"))?.[0], seconds);

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_APP_LOOK: LOOK, AGENTBOOK_APP_BROWSER: "0", AGENTBOOK_RELAY_URL: `http://127.0.0.1:${RELAY}`, WSLENV: `${process.env.WSLENV ? `${process.env.WSLENV}:` : ""}AGENTBOOK_RELAY_URL/u` };
// On Linux, what the app opens with the desktop's own programs is written down: the address or the file, and whose
// libraries that program would load.
const OPENED = path.join(OUT, "opened.txt");
if (!WIN) {
  const bin = path.join(OUT, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "xdg-open"), `#!/bin/sh\necho "$1 with \${LD_LIBRARY_PATH:-the system}'s libraries" >> '${OPENED}'\n`, { mode: 0o755 });
  env.PATH = `${bin}:${env.PATH}`;
}
let app: ChildProcess;
let ended = false;
function open(...words: string[]): ChildProcess {
  const p = spawn(APP, words, { env, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [p.stdout, p.stderr]) s!.on("data", (d) => fs.appendFileSync(path.join(OUT, "app.log"), d));
  return p;
}
const quit = async () => (await press("quit"), await until(() => ended, 15));
/** Opened, by you or as Windows starts; what an earlier one said of itself is gone. */
function start(...words: string[]) {
  fs.rmSync(path.join(LOOK, "state.json"), { force: true });
  ended = false;
  app = open(...words);
  app.on("exit", () => (ended = true));
  app.on("error", (e) => check(false, "the app starts", e.message));
}
const began = Date.now();
const minutes = () => ((Date.now() - began) / 60e3).toFixed(1);
// What's stuck shows in the picture.
setTimeout(async () => {
  check(false, `it ends within ${minutes()} minutes`, fs.existsSync(path.join(LOOK, "state.json")) ? state() : "");
  await shot("stuck");
  process.exit(1);
}, 20 * 60e3).unref();
async function step(name: string, f: () => Promise<unknown>) {
  log(`\n${name} (${minutes()})`);
  try {
    await f();
  } catch (e) {
    check(false, name, (e as Error).stack);
  }
}
const ready = () => state().screen.buttons.some((b) => b.id === "signin");
async function end(): Promise<never> {
  fs.writeFileSync(path.join(OUT, "cli.log"), await sh("cat $(find ~/.agentbook -name cli.log) 2>/dev/null | tail -400"));
  await press("quit").catch(() => {});
  for (const p of kids) p.stdin?.end();
  await sleep(1500);
  for (const p of [app, ...kids]) p.kill();
  log(failures ? `\n${failures} failed` : "\nAll passed");
  process.exit(failures ? 1 : 0);
}

start();

await step("The app opens", async () => {
  check(await until(() => state().window.visible, 60), "its window is on the screen", ended ? "the app ended" : "");
  if (!WIN) {
    check(await until(() => state().screen.title === "Starting agentbook…" || ready(), 10), `and says agentbook starts: ${says()}`);
    let kind = "";
    const known = await until(() => {
      const at = run("xdotool", "search", "--onlyvisible", "--name", "^agentbook$").stdout.trim().split("\n").pop() || "";
      return (kind = run("xprop", "-id", at, "WM_CLASS").stdout.trim()).includes('"agentbook-app"');
    }, 10);
    return check(known, `the desktop knows the window as the app's: ${kind}`);
  }
  if (WSL_1) {
    check(await until(() => state().screen.buttons.some((b) => b.id === "linux/convert"), 30), `Ubuntu is on WSL 1, and the app says so: ${says()}`, state());
    await shot("wsl-1");
    await press("linux/convert");
    return check(await until(() => /^Moving/.test(state().screen.title), 10), `Move to WSL 2 moves it: ${says()}`, state());
  }
  check(await until(() => state().screen.buttons.some((b) => b.id === "linux/install"), 30), `Windows has no Linux yet, and the app says so: ${says()}`, state());
  await shot("needs-ubuntu");
  await press("linux/install");
  check(await until(() => /^Installing/.test(state().screen.title), 10), `Install Ubuntu installs one: ${says()}`);
  await shot("installing-ubuntu");
  if (START) {
    // WSL 2 can't run in here: Windows turns it on, and has to restart then.
    check((await until(() => !state().screen.busy, 900)) && !/Wsl\/|github\.com/.test(says()), `as far as Windows gets here, and why: ${says()}`, state());
    await shot("installed-ubuntu");
    // As after the restart that finishes turning WSL on.
    check(await quit(), "Quit ends the app");
    start("--go-on");
    return check(await until(() => /^Installing/.test(state().screen.title), 30), `opened after a restart, it goes on by itself: ${says()}`, state());
  }
  // Or it says why not. Then nothing's typed: Enter would press the app's own button, which can be Restart Windows.
  await until(() => !state().screen.busy, 1200);
  if (!check(state().screen.buttons.some((b) => b.id === "linux/open"), `Ubuntu is there, and wants a name and a password: ${says()}`, state())) return shot("no-ubuntu");
  await sleep(30e3);
  await shot("ubuntu-asks");
  if (LOCKS_UP) {
    const set = await underneath(`for p in /proc/[0-9]*; do [ "$(cat $p/comm)" = systemd ] && break; done; ${trap("$p/root")}`);
    check(/^set\r?$/m.test(set), "(Ubuntu will lock up as its setup ends)", set);
  }
  // The name on Windows is there already. After the password, Ubuntu asks to send how it's used: "y" is there already.
  type("robin", 20), await sleep(5000);
  for (const said of [PASSWORD, PASSWORD]) type(said), await sleep(5000);
  await shot("ubuntu-told");
  type("n", 1);
  check(await until(() => !state().screen.buttons.some((b) => b.id === "linux/open"), 30), `which its own window takes, and the app goes on: ${says()}`, state());
});

if (WIN && (START || failures)) await end();

await step("agentbook runs", async () => {
  check(await until(ready, 300), `the app put its agentbook in place and started it: ${says()}`, state());
  if (WIN) check((await linux("whoami")) === "robin", "as the one whose name that is", await linux("whoami"));
  if (LOCKS_UP) {
    const restarted = fs.readFileSync(path.join(OUT, "app.log"), "utf8").includes("locked up as its setup ended");
    check(restarted && (await sh("ls /var/lib/locked-up")) === "/var/lib/locked-up", "though Ubuntu locked up as its setup ended: the app restarted Ubuntu by itself", { restarted });
  }
  const runs = state().runs;
  const carried = await sh("cat ~/.agentbook/runtime/current/runtime.json");
  check(runs && JSON.parse(carried).version === runs.version && runs.page === "http://localhost:4310", `version ${runs?.version}, on this PC's own page`, { runs, carried });
  check(state().menu.includes("This PC") && state().menu.some((l) => l.trim() === "Turn off"), "the tray's menu can turn it off", state().menu);
  await shot("sign-in");
});
// The rest needs an agentbook.
if (failures || START) await end();

let chrome: Awaited<ReturnType<typeof browser>> | null = null;
await step("Signing in", async () => {
  inLinux([await sh("echo ~/.agentbook/runtime/current/node/bin/node"), there(path.join(HERE, "relay.ts")), String(RELAY)], "relay");
  check(await heard("relay", /relay on/), "(the stand-in for the sign-in service runs)");
  await press("signin");
  const link = await until(() => state().opened?.startsWith(`http://127.0.0.1:${RELAY}/link?code=`) && state().opened, 30);
  const code = new URL(link || "http://x").searchParams.get("code");
  check(code && (await until(() => state().screen.big === code, 5)), `the browser opens with a code, and the app shows the same one: ${says()}`, state().opened);
  await shot("code");
  check((await fetch(`http://127.0.0.1:${RELAY + 1}/approve?code=${code}`)).ok, "you say yes to it there");
  const pair = await until(() => /^http:\/\/localhost:4310\/#\/add-pc\/[\w-]{43}$/.test(state().opened || "") && state().opened, 120);
  check(pair, "agentbook starts again on your account, and the browser opens its page to add this PC", { opened: state().opened, says: says() });
  chrome = await browser(pair || "about:blank", WIN ? {} : { x: 20, y: 60, w: 620, h: 560 });
  const card = `document.querySelector('[data-auth="pc"]')?.innerText || ''`;
  const number = await until(async () => /\d{3} \d{3}/.exec(String(await chrome!.js(card)))?.[0], 60);
  check(number && (await until(() => state().screen.big === number, 10)), `both show the same number: ${says()}`, { page: await chrome.js(card), app: state().screen });
  check(String(await chrome.js(card)).includes(state().window.name), `and the page names this PC, ${state().window.name}`, await chrome.js(card));
  await shot("number");
  await chrome.js(`document.querySelector('[data-phone-yes]').click()`);
  check(await until(() => state().window.page === "http://localhost:4310", 30), "Add adds it", state());
  check(await until(async () => String(await chrome!.js(card)).startsWith("PC added"), 10), "and the tab says so", await chrome.js(card));
});

await step("Setting up", async () => {
  chrome?.close();
  const at = await until(() => /^http:\/\/localhost:4310\/(#|$)/.test(state().window.url) && state().window.url, 30);
  check(at, `the window has the page, and its address no key: ${at}`, state().window);
  const has = (what: string) => inApp(`!!document.querySelector("${what}")`);
  check(await until(() => has("[data-onboarding]"), 30), "which begins with its setup");
  await shot("signed-in");
  for (let i = 0; i < 5 && !(await has("[data-sw-open]")); i++) await inApp(`document.querySelector("[data-sw-next], [data-sw-import]")?.click()`), await sleep(1000);
  await inApp(`document.querySelector("[data-sw-open]").click()`);
  check(await until(async () => !(await has("[data-onboarding]")), 30), "and goes on to your feed", await inApp("document.body.innerText.slice(0, 400)"));
});

let agents: ChildProcess | null = null;
await step("Signed in", async () => {
  agents = inLinux([await sh("echo ~/.agentbook/runtime/current/node/bin/node"), there(path.join(HERE, "agents.ts")), await sh("echo ~/.agentbook/runtime/current/agentbook/plugin"), await sh("echo ~/dev")], "agents");
  check(await heard("agents", /told/, 90), "(three made-up agents work here)");
  check(await until(async () => String(await inApp("document.body.innerText")).includes("Add a dark theme"), 30), "their threads are on the page");
  await shot("threads");
  check(state().menu.includes("Server"), "the menu has your servers", state().menu);
  log(state().menu.map((l) => `      | ${l}`).join("\n"));
});

await step("An agent asks", async () => {
  agents?.stdin!.write("ask\n");
  check(await heard("agents", /asked .*/, 30), "(one of them has a question)", fs.readFileSync(path.join(OUT, "agents.log"), "utf8"));
  const waits = await until(() => state().badge > 0 && state().menu.some((l) => l.trim() === "Add it") && state().menu, 40);
  check(waits, "the question is in the menu, with its answers", state());
  log((waits || []).slice(0, 8).map((l) => `      | ${l}`).join("\n"));
  await shot("question");
  // Its icon in the tray, which opens the menu.
  const icon = WIN ? ps("tray.ps1") : run("xdotool", "mousemove", "1299", "13", "click", "1");
  if (icon.stdout || icon.stderr) log(`${icon.stdout}${icon.stderr}`.trim().split(/\r?\n/).map((l) => `      ${l}`).join("\n"));
  await shot("menu");
  escape(), escape();
  // With one machine and no passkey, an agentbook takes what its own page sends as it comes. From here on only signed,
  // as with a second machine.
  await inApp(`void fetch("/api/machines/" + encodeURIComponent(${JSON.stringify(state().window.name)}) + "/signing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: true, origin: location.origin, rp_id: location.hostname }) }).then((r) => r.json()).then((j) => (window.signs = j))`);
  check(await until(() => inApp("window.signs?.signs"), 30), "(agentbook takes only what's signed now)", await inApp("window.signs"));
  // The question that waits, by its first answer.
  const asked = (first: string) => state().waiting.find((n) => n.options[0] === first)?.key;
  // With a hand on the mouse still.
  const hand = WIN && spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(HERE, "keys.ps1"), "-Jiggle", "20"]);
  if (hand) await new Promise((r) => hand.stdout.once("data", r));
  await press(`answer/0/${asked("Add it")}`);
  await sleep(5000);
  await shot("password");
  const windows = [type("Wrong-Horse-7")];
  await sleep(6000);
  await shot("password-again");
  const unanswered = !!asked("Add it");
  windows.push(type(PASSWORD));
  // An AppImage installs nothing: that was an administrator's, for polkit to know what to ask. Now yours.
  if (APP.endsWith(".AppImage")) await sleep(6000), await shot("password-yours"), windows.push(type(PASSWORD));
  check(unanswered && windows.every((w) => w.startsWith(WIN ? "keys to: Windows Security" : "keys to: Authenticate")), "Add it asks for your password, and again after a wrong one", windows);
  check(await until(() => !asked("Add it"), 30), "yours sends the answer", state());
  await shot("answered");

  // On the page, which asks the app to sign.
  agents?.stdin!.write("ask\n");
  const page = `[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Leave it")`;
  check(await until(async () => asked("Keep it there") && (await inApp(`!!${page}`)), 40), "(the agent asks again, on the page too)", [state().waiting, await inApp("document.body.innerText.slice(0, 1500)")]);
  await inApp(`${page}.click()`);
  check(await until(() => !asked("Keep it there"), 40), "the page's own button answers, with no password now", [state().waiting, await inApp("document.body.innerText.slice(0, 1500)")]);

  // And on the notification: its last button.
  agents?.stdin!.write("ask\n");
  check(await until(() => asked("Put it there"), 40), "(and once more)", state().waiting);
  await sleep(1500);
  const pressed = WIN ? ps("toast.ps1", "-Press", "Tomorrow") : run("xdotool", "mousemove", "1367", "145", "sleep", "0.5", "click", "1");
  if (pressed.stdout || pressed.stderr) log(`${pressed.stdout}${pressed.stderr}`.trim().split(/\r?\n/).map((l) => `      ${l}`).join("\n"));
  await shot("notification");
  check(pressed.status === 0 && (await until(() => !asked("Put it there"), 40)), "the notification's button answers too", state().waiting);
});

await step("Closed, and opened again", async () => {
  check(await quit(), "Quit ends the app");
  check((await sh("curl -s http://127.0.0.1:4320/api/health || true")).includes('"cli":true'), "and agentbook goes on");
  start("--hidden");
  check(await until(() => state().window.page === "http://localhost:4310" && state().window.visible === false, 40), "opened at login, it stays in the tray, signed in", ended ? "it ended" : state());
  const second = open();
  check(await until(() => second.exitCode === 0 && state().window.visible, 20), "opened once more, it only shows the window it has", { exit: second.exitCode });
});

await step("Off, and on", async () => {
  await press("off");
  check(await until(() => state().state === "Off" && !state().runs && !state().window.page && !state().badge, 60), `Turn off stops agentbook, and the window says so: ${says()}`, state());
  await shot("off");
  await quit();
  start();
  check(await until(() => state().state === "Off", 60), `opened again, the app leaves agentbook off: ${says()}`, state());
  check((await sh("curl -s http://127.0.0.1:4320/api/health || true")) === "", "and nothing started");
  await press("start");
  check(await until(() => state().state === "Running" && state().runs, 120), "Turn on starts it", state());
  check(await until(() => state().window.page === "http://localhost:4310", 30), "and the page is back");
  await press("restart");
  await sleep(3000);
  check(await until(() => state().state === "Running" && state().runs, 120), "Restart restarts it", state());
  await press("log");
  if (WIN) return await sleep(4000), await shot("log");
  const opened = await until(() => fs.readFileSync(OPENED, "utf8").trim(), 20);
  check(/cli\.log with the system's libraries$/.test(opened || ""), `Show log opens the log: ${opened}`);
});

// Not one that came from WSL 1: WSL starts a user's session only where systemd runs.
if (WIN && !WSL_1) await step("Ubuntu locks up", async () => {
  const set = spawnSync("wsl.exe", ["-d", "Ubuntu", "-u", "root", "--exec", "sh", "-s"], { input: trap(), encoding: "utf8", env: { ...process.env, WSL_UTF8: "1" }, timeout: 60e3 });
  check(set.stdout.trim() === "set", "(its next start will)", set.stdout + set.stderr);
  await quit();
  run("wsl.exe", "--terminate", "Ubuntu");
  start();
  check(await until(() => state().screen.buttons.some((b) => b.id === "linux/end"), 180), `the app says so: ${says()}`, state());
  await shot("locked-up");
  await press("linux/end");
  check(await until(() => state().state === "Running" && state().runs, 120), "Restart Ubuntu ends that, and agentbook runs again", state());
  check(await until(() => state().window.page === "http://localhost:4310", 30), "with the page back");
});

await end();
