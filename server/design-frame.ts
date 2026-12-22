// A design system as its frame gets it (plugin/shared/design-system.ts says how it's kept): its index.html with all the
// viewer draws (web/design/) put in as it's served, so one opens in one request and each has the newest viewer. Each
// component is drawn in a frame inside that one: its own preview.html, with the system's tokens.css, bundle and libraries
// put in where it doesn't load them, so it looks as it does in what's made with the system.

import { isText } from "../plugin/shared/artifacts.ts";
import { designData, designShell, previewWith } from "../plugin/shared/design-system.ts";
import type { DesignData, Read } from "../plugin/shared/design-system.ts";
import type { ArtifactFiles } from "../plugin/shared/types.ts";
import { webAssets } from "./web-assets.ts";

// Where the viewer's files are, beside the system's own.
const DIR = "_design/";
export async function designAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${DIR}design.js` && path !== `${DIR}design.css`) return null;
  return (await webAssets()).get(`design/${path.slice(DIR.length)}`) || null;
}
const inScript = (v: unknown) => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
// Read once for its files, when all of them are here (../page-bytes.ts): search and each opening of it ask.
const read = new WeakMap<ArtifactFiles, DesignData | { error: string }>();
export const designTexts = (files: ArtifactFiles): string[] => Object.keys(files).filter((path) => isText(files[path].type));
export function designOf(files: ArtifactFiles, text: Read): DesignData | { error: string } {
  let d = read.get(files);
  if (!d) {
    d = designData(Object.keys(files), text);
    if (designTexts(files).every((path) => text(path) != null)) read.set(files, d);
  }
  return d;
}
export function designDocument(title: string, files: ArtifactFiles, text: Read): string {
  const d = designOf(files, text);
  return designShell(title).replace(/<head>/i, () => `<head><link rel="stylesheet" href="${DIR}design.css"><script type="application/json" id="agentbook-design">${inScript("error" in d ? { ...d, title } : d)}</script><script src="${DIR}design.js" defer></script>`);
}

// One with a page of its own is shown with that. What agentbook's page does for the frames of
// its components in it is done here: they're in the theme it's in, and a comment on one goes to it, by its preview's frame
// or by its name as an id.
const OWN_JS = `(() => {
  const frames = () => [...document.querySelectorAll("iframe")].filter((f) => /(^|\\/)components\\/[^/]+\\/preview\\.html/.test(f.getAttribute("src") || ""));
  const theme = (f) => document.documentElement.dataset.theme && f.contentWindow?.postMessage({ relic: 1, type: "theme", theme: document.documentElement.dataset.theme }, "*");
  document.addEventListener("load", (e) => { if (frames().includes(e.target)) theme(e.target); }, true);
  new MutationObserver(() => frames().forEach(theme)).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.relic !== 1 || e.data.type !== "go") return;
    const at = String(e.data.at || "");
    (frames().find((f) => f.getAttribute("src").includes("components/" + at + "/")) || document.getElementById(at))?.scrollIntoView();
  });
})();`.replace(/\n\s*/g, " ");
export const ownDocument = (html: string): string => {
  const at = /<head(\s[^>]*)?>/i.exec(html) || /<html(\s[^>]*)?>/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
  const end = at ? at.index + at[0].length : 0;
  return `${html.slice(0, end)}<script>${OWN_JS}</script>${html.slice(end)}`;
};

export const isPreview = (path: string | null): boolean => /^components\/[^/]+\/preview\.html$/.test(path || "");
// First in a preview, before the system's own: the theme the viewer picked, by whatever name the system gives it, and how
// tall the component is, which its frame can't see. A look (ab_artifact_check) hears whether it's too wide, or draws nothing.
const PREVIEW_JS = `(() => {
  const set = (t) => { if (/^[\\w-]{1,64}$/.test(t || "")) document.documentElement.dataset.theme = t; };
  set(new URLSearchParams(location.search).get("theme"));
  addEventListener("message", (e) => { if (e.source === parent && e.data?.relic === 1 && e.data.type === "theme") set(e.data.theme); });
  const drawn = () => !!document.body.innerText.trim() || [...document.body.querySelectorAll("*")].some((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 1 && r.height > 1 && (/^(img|svg|canvas|video|input|hr)$/i.test(e.tagName) || c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none" || c.borderTopWidth !== "0px"); });
  const tell = () => document.body && parent.postMessage({ relic: 1, agentbook: 1, type: "size", height: Math.ceil(document.body.getBoundingClientRect().bottom + scrollY + (parseFloat(getComputedStyle(document.body).marginBottom) || 0)), wide: document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth : 0, empty: !drawn() }, "*");
  addEventListener("DOMContentLoaded", () => { new ResizeObserver(tell).observe(document.body); tell(); });
  addEventListener("load", () => setTimeout(tell, 60));
})();`.replace(/\n\s*/g, " ");
export const previewDocument = (html: string, files: ArtifactFiles, text: Read): string => previewWith(html, Object.keys(files), text, `<script>${PREVIEW_JS}</script>`);
