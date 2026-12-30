// Built-in themes, palettes and packaged assets. test/page.ts drives the picker.
import { DEFAULT_THEME, THEMES, isTheme, themeOrDefault } from "../plugin/shared/themes.ts";
import assert from "node:assert/strict";
import { buildWeb } from "../server/web-assets.ts";
import { editions, findEdition } from "../web/themes/catalog.ts";
import { SELECT_CONTRAST, bars, contrast, tokens } from "../web/themes/palette.ts";

const web = await buildWeb();
function asset(name: string, type: string): Buffer {
  const file = web.get(name);
  assert.ok(file?.body.length, name);
  assert.ok(file.type.startsWith(type), `${name} served as ${file.type}`);
  return file.body;
}

const original = JSON.parse(asset("manifest.webmanifest", "application/manifest+json").toString());
const css = asset("app.css", "text/css").toString();
assert.match(css, /::selection\s*\{\s*background:\s*var\(--ab-select\)/);
assert.doesNotMatch(css, /::selection\s*\{[^}]*--ab-active/, "a tint too faint to see on agents' bubbles");
asset("theme.js", "text/javascript");
assert.equal(DEFAULT_THEME, "cutout");
assert.equal(themeOrDefault(undefined), DEFAULT_THEME);
assert.equal(themeOrDefault("unrecognized"), DEFAULT_THEME);
for (const theme of THEMES) assert.equal(themeOrDefault(theme), theme);
const html = asset("index.html", "text/html").toString();
const initial = bars(findEdition(DEFAULT_THEME));
assert.ok(html.includes(`href="./themes/tabs/${DEFAULT_THEME}.svg"`));
assert.ok(html.includes(`href="./themes/icons/${DEFAULT_THEME}.png"`));
assert.ok(html.includes(`href="./theme-${DEFAULT_THEME}.webmanifest"`));
for (const mode of ["light", "dark"] as const) {
  assert.ok(html.toLowerCase().includes(`content="${initial[mode].toLowerCase()}" media="(prefers-color-scheme: ${mode})"`));
}
assert.deepEqual(THEMES, ["getaway", "cutout", "slip", "courier", "longhand", "crt", "original"]);
assert.deepEqual(editions.map((e) => e.id), THEMES.filter((id) => id !== "original"));
assert.deepEqual(editions.map((e) => e.name), ["Getaway", "Cutout", "Slip", "Courier", "Longhand", "CRT"]);
assert.equal(findEdition("original"), undefined);
assert.equal(findEdition(undefined), undefined);
for (const bad of [null, true, "classic", "bitmap", "__proto__", "toString", "SLIP", ["slip"]]) assert.equal(isTheme(bad), false);
for (const id of THEMES) assert.ok(isTheme(id));
assert.equal(findEdition("../unknown"), undefined);
assert.equal(findEdition("constructor"), undefined);
assert.equal(new Set(editions.map((e) => e.id)).size, editions.length);

for (const e of editions) {
  assert.match(e.id, /^[a-z0-9-]+$/);
  assert.ok(e.font && e.colors, `Incomplete theme ${e.id}`);
  assert.equal(findEdition(e.id), e);
  for (const name of [`art/${e.id}`, `type/${e.word}`, `tabs/${e.id}`]) {
    const svg = asset(`themes/${name}.svg`, "image/svg+xml").toString();
    assert.match(svg, /^<svg\b/);
    assert.doesNotMatch(svg, /<script|<foreignObject|(?:href|src)=["']https?:/i);
  }
  for (const family of [e.font.body, e.font.heading, e.font.mono]) {
    if (!family.startsWith("Geist")) assert.ok(css.includes(family), `Missing ${family}`);
  }
  const manifest = JSON.parse(asset(`theme-${e.id}.webmanifest`, "application/manifest+json").toString());
  for (const key of ["id", "start_url", "scope", "display"]) assert.equal(manifest[key], original[key]);
  assert.equal(manifest.theme_color, bars(e).light);
  assert.equal(manifest.background_color, tokens(e, false).bg);
  assert.ok(manifest.icons.some((icon) => icon.purpose?.includes("maskable")));
  for (const icon of manifest.icons) {
    if (icon.type === "image/svg+xml") {
      assert.equal(icon.sizes, "any");
      assert.ok(asset(icon.src.slice(2), icon.type).toString().includes(e.tile));
      continue;
    }
    const png = asset(icon.src.slice(2), "image/png");
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
  for (const dark of [false, true]) {
    const t = tokens(e, dark);
    assert.equal(t["ab-top"], bars(e)[dark ? "dark" : "light"]);
    const pairs: [keyof typeof t, keyof typeof t][] = [
      ["ink", "card"], ["ink-2", "bg"], ["ink-3", "card"], ["on-ink", "ink"], ["on-sun-2", "sun"],
      ["ab-label", "ab-cta"], ["ab-a", "ab-active"], ["ab-a", "card"], ["ab-badge-ink", "ab-badge"],
      ["ab-logo", "ab-top"], ["ab-logo", "ab-top-field"], ["ab-logo", "ab-press"],
      ["ab-muted", "ab-top-field"], ["ab-muted", "ab-press"], ["green", "card"], ["red", "card"], ["ink", "ab-select"],
    ];
    for (const [a, b] of pairs) {
      const ratio = contrast(String(t[a]), String(t[b]));
      assert.ok(ratio >= 4.5, `${e.name} ${dark ? "dark" : "light"} ${a} on ${b} = ${ratio.toFixed(2)}`);
    }
    for (const b of ["bg", "card", "well", "ab-tint", "ab-active"] as const) {
      const ratio = contrast(String(t["ab-select"]), String(t[b]));
      assert.ok(ratio >= SELECT_CONTRAST, `${e.name} ${dark ? "dark" : "light"} selected text on ${b} = ${ratio.toFixed(2)}`);
    }
  }
}
console.log(`PASS  ${THEMES.length} choices, light and dark palettes, artwork, fonts and install manifests`);
