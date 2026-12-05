#!/usr/bin/env node
// The page's text follows the phone's text size. Chrome on Android makes 1rem the OS's size when a page says
// <meta name="text-scale" content="scale">, so the page says it, and sizes its text in rem: a px size stays the same
// however big the person asked their text to be (a Rabbit R1 at 2x text showed agentbook at half the size of
// everything else). The one place px text belongs is a box fixed in px (an avatar's initial, a badge's digit), which
// bigger text would spill out of. Nothing here starts a server: the files themselves.
// Run: node test/text-scale.ts

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { widgetDocument } from "../server/page-frame.ts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const META = /<meta name="text-scale" content="scale">/;
check(META.test(read("web/index.html")), "the page asks for the OS's text size");
check(META.test(read("web/privacy.html")), "and so does the privacy note");
check(META.test(widgetDocument({ title: "w", data: { html: "<p>hi</p>" } })), "and a page's widget, in its frame");

// Each rule of a stylesheet, comments left out: its selector and its declarations.
function rules(css: string): { sel: string; body: string }[] {
  const out = [];
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] });
  return out;
}
const PX_TEXT = /(?:^|[;\s])(?:font-size:\s*[\d.]+px|font:[^;]*?\s[\d.]+px|line-height:\s*[\d.]+px)/;
const FIXED_BOX = /(?:^|[;\s])height:\s*[\d.]+px/; // height, not min-height or line-height
function pxText(css: string): string[] {
  return rules(css)
    .filter((r) => !r.sel.startsWith("@") && PX_TEXT.test(r.body) && !FIXED_BOX.test(r.body))
    .map((r) => `${r.sel} { ${r.body.trim().match(/(?:font-size|font|line-height):[^;]*/)?.[0]} }`);
}

const css = read("web/agentbook.css");
const loose = pxText(css);
check(loose.length === 0, `agentbook.css sizes its text in rem (px / 16: 13px is 0.8125rem), px only in a box of a fixed px height${loose.length ? `; in px:\n      ${loose.slice(0, 20).join("\n      ")}${loose.length > 20 ? `\n      and ${loose.length - 20} more` : ""}` : ""}`);
const roots = rules(css).filter((r) => /(^|,\s*)(html|:root)(\s*,|$)/.test(r.sel) && /(?:^|[;\s])font(-size)?:/.test(r.body));
check(roots.length === 0, `nothing sets the root's font size, which would replace the OS's${roots.length ? `: ${roots.map((r) => r.sel).join(", ")}` : ""}`);
const privacy = read("web/privacy.html").match(/<style>([\s\S]*?)<\/style>/)?.[1] || "";
check(pxText(privacy).length === 0, "the privacy note's text is in rem too");
const frame = widgetDocument({ title: "w", data: {} }).match(/<style>([\s\S]*?)<\/style>/)?.[1] || "";
check(frame.includes("font: 400 0.9375rem") && pxText(frame.replace(/@font-face\s*\{[^}]*\}/g, "")).length === 0, "and a widget's frame starts its text in rem, so a widget's own em sizes follow");

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
