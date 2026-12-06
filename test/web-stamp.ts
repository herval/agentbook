#!/usr/bin/env node
// The page's stamp (server/web-assets.ts webStamp): each open page hears it, and one that loaded an older page loads
// again. It must move when any of the page's files does, the stylesheet alone included: it once hashed only the code,
// so a stylesheet-only change never reached a page already open. Source maps don't move it.
// Run: node test/web-stamp.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-web-stamp-"));
let failures = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
}

const page = { "index.html": "<!doctype html><title>agentbook</title>", "agentbook.css": ".post-acts { display: flex; }", "app.js": "console.log(1)", "app.css": ".a{}", "app.js.map": "{}", "fonts/fonts.css": "@font-face{}" };
// A built page in a folder of its own, as bin/agentbook-server's launcher leaves it (AGENTBOOK_WEB_DIR), and the stamp
// a fresh server gives it.
function stampOf(name: string, changes: Record<string, string> = {}): string {
  const dir = path.join(BASE, name);
  for (const [f, body] of Object.entries({ ...page, ...changes })) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(REPO, "server", "web-assets.ts"))}); console.log(await m.webStamp());`], { env: { PATH: process.env.PATH, HOME: BASE, AGENTBOOK_WEB_DIR: dir }, encoding: "utf8" });
  if (r.status !== 0) console.error(r.stderr);
  return r.stdout.trim();
}

const base = stampOf("base");
check(/^[0-9a-f]{12}$/.test(base), `a page has a stamp (${base})`);
check(stampOf("same") === base, "the same page has the same stamp");
check(stampOf("css", { "agentbook.css": ".post-acts { display: grid; }" }) !== base, "a change to the stylesheet alone moves it");
check(stampOf("code", { "app.js": "console.log(2)" }) !== base, "a change to its code moves it");
check(stampOf("html", { "index.html": "<!doctype html><title>agentbook!</title>" }) !== base, "a change to index.html moves it");
check(stampOf("map", { "app.js.map": '{"version":3}' }) === base, "a change to a source map alone doesn't");

fs.rmSync(BASE, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
