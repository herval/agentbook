// KaTeX, built on its own beside the page's code (server/web-assets.ts: tex/tex.js): only a formula needs it, so the page
// loads it once one shows (components/visual/Tex.tsx). It draws MathML, which browsers set themselves, so it needs none
// of KaTeX's fonts or styles.
import katex from "katex";

// A formula as HTML, or what's wrong with it. Nothing it names is fetched, linked or styled (`trust`).
export function draw(tex: string, display: boolean): { html?: string; error?: string } {
  try {
    return { html: katex.renderToString(tex, { displayMode: display, output: "mathml", throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 500 }) };
  } catch (e) {
    return { error: String((e as Error)?.message || e).replace(/^KaTeX parse error:\s*/, "") };
  }
}
