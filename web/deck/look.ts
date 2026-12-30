// How agentbook draws a slide under its deck's own rules: what its decks were made for, and what an agent reads of them
// (plugin/cli/tools/artifact-guide.ts). Another app that opens relics draws one that says less otherwise.

import type { DeckSays } from "../../plugin/shared/deck.ts";

const BASE = `
*{margin:0}
html,body{display:block;width:100%;height:100%}
body{color:#000;font:400 32px/1.2 sans-serif;text-align:left}
section{display:block;position:relative;box-sizing:border-box;width:100%;height:100%;overflow:hidden;isolation:isolate;background:#fff}
section > *, section div{position:relative}
h1{font-size:96px;font-weight:600}
h2{font-size:64px;font-weight:600}
h3{font-size:44px;font-weight:600}
h4,h5,h6{font-size:inherit;font-weight:600}
h1,h2,h3,h4,p,li,td,th,div{overflow-wrap:break-word;text-wrap:pretty}
a{color:inherit}
hr{border:0;border-top:2px solid}
table{width:100%;border:2px solid #0003;border-collapse:collapse;font:inherit;text-align:left}
td,th{padding:.35em .6em;border-top:2px solid #0003;vertical-align:top}
th{font-weight:600}
img,video{object-fit:cover}
x-shape,x-icon,x-connector,x-embed{display:block}
x-shape{width:64px;height:32px}
x-shape[kind=rounded]{border-radius:24px}
x-shape[kind=ellipse]{border-radius:50%}
x-shape[kind=line]{height:4px;background:currentColor}
x-shape[kind=arrow-down],x-shape[kind=arrow-up]{width:32px;height:24px}
x-icon{flex:none;width:48px;height:48px}
x-connector{flex:none;border-width:2px;border-style:solid}
`;
const SHAPES = `
x-shape[kind=diamond]{clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%)}
x-shape[kind=arrow-right]{clip-path:polygon(0 25%,60% 25%,60% 0,100% 50%,60% 100%,60% 75%,0 75%)}
x-shape[kind=arrow-left]{clip-path:polygon(100% 25%,40% 25%,40% 0,0 50%,40% 100%,40% 75%,100% 75%)}
x-shape[kind=arrow-down]{clip-path:polygon(25% 0,25% 60%,0 60%,50% 100%,100% 60%,75% 60%,75% 0)}
x-shape[kind=arrow-up]{clip-path:polygon(25% 100%,25% 40%,0 40%,50% 0,100% 40%,75% 40%,75% 100%)}
x-connector{box-sizing:border-box}
`;
// A deck with its styles in the slides: lengths include a box's padding and border.
const INLINE = "*{box-sizing:border-box}";
// A step with no look of its own before its click: not there yet.
const FRAGMENT = ".fragment{opacity:0;transition:opacity .35s}.fragment.visible{opacity:1}";
// None of these outweighs a rule of the deck's.
const light = (css: string) => css.replace(/([^{}\n]+)(\{[^}]*\})/g, ":where($1)$2");

// data-crop="ZOOM X% Y%": a part of the picture, as someone cropped it.
function crops(slides: string[]): string {
  const said = new Set(slides.flatMap((html) => [...html.matchAll(/\bdata-crop\s*=\s*(?:"([^"\\\n]*)"|'([^'"\\\n]*)')/gi)].map((m) => m[1] ?? m[2])));
  return [...said].map((crop) => {
    const m = /^\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(crop);
    if (!m) return "";
    const cut = Math.max(0, 1 - 1 / Math.max(1, Number(m[1]))) * 100;
    const [x, y] = [Number(m[2]) / 100, Number(m[3]) / 100];
    return `img[data-crop="${crop}"]{object-view-box:inset(${cut * y}% ${cut * (1 - x)}% ${cut * (1 - y)}% ${cut * x}%)}`;
  }).join("\n");
}
export const lookOf = (says: DeckSays, css: string, slides: string[]): string =>
  [light(BASE), SHAPES, says.inline ? light(INLINE) : "", /\.fragment\b/.test(css) ? "" : light(FRAGMENT), crops(slides)].join("\n");
