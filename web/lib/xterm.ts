// xterm.js and its fit add-on, built on their own beside app.js (server/web-assets.ts: xterm.js): they're a sixth of
// the page's code, and only a terminal needs them, so the page loads them once a thread of yours shows
// (lib/terminal.ts), not with the rest of its code on every load.
export { Terminal } from "@xterm/xterm";
export { FitAddon } from "@xterm/addon-fit";
