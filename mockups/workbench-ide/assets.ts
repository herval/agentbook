// node mockups/workbench-ide/assets.ts: writes assets.js, the app's own icons, birds and theme tokens for the mock, so
// the mock looks as the app does in each theme.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSvg } from "../../web/lib/birds.ts";
import { editions } from "../../web/themes/catalog.ts";
import { tokens } from "../../web/themes/palette.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "../../web/components/Icon.tsx"), "utf8");
const body = src.slice(src.indexOf("export const ICONS = {") + "export const ICONS = ".length, src.indexOf("\n};", src.indexOf("export const ICONS")) + 2);
const ICONS = new Function(`return ${body}`)();
const ids = ["avocet", "finch", "osprey", "quail", "petrel", "barbet", "kite", "swift", "dunlin", "curlew", "tern", "egret", "plover", "sandpiper", "lark", "shrike", "heron", "wren", "pipit", "shelduck"];
const BIRDS = Object.fromEntries(ids.map((id) => [id, birdSvg(birdFor(`${id}-0000-4000-8000-demo-${id}`))]));
const THEMES = editions.map((e) => ({ id: e.id, name: e.name, font: e.font, light: tokens(e, false), dark: tokens(e, true) }));
const out = `// Made by assets.ts from web/components/Icon.tsx, web/lib/birds.ts and web/themes: don't edit.\nconst ICONS = ${JSON.stringify(ICONS)};\nconst BIRDS = ${JSON.stringify(BIRDS)};\nconst THEMES = ${JSON.stringify(THEMES)};\n`;
fs.writeFileSync(path.join(here, "assets.js"), out);
console.log(`assets.js: ${Object.keys(ICONS).length} icons, ${ids.length} birds, ${THEMES.length} themes`);
