// An app's part of what agentbook frames (design/artifacts.md): what's put first in each HTML file of its as it's served.
// A page's widget and a doc's figure are live blocks, whose document is ./live-block.ts's.

import { CLAUDE_BRIDGE_JS } from "./app-bridge.ts";
import { NO_RTC_JS } from "./frame-out.ts";
import { STORE_JS } from "./frame-store.ts";

// An artifact is a whole document of its own, so its part has only what an artifact can use.
// - `agentbook.data`: what its live routine last returned, while it's open on its page (null until then), and
//   `agentbook.on(fn)`, called with it once it's known and whenever it changes.
// - `await agentbook.query(params)`: ask its live routine again, with params (ctx.params); the answer is its data.
// - `agentbook.ask(text)`: fill its page's "Ask for a change" box, for you to send.
// - `agentbook.open(url)`: a web page, in a new tab. A link clicked in it to anywhere but its own files opens the
//   same way, and so does window.open.
// - Its theme: data-theme="light" or "dark" on its <html>, as agentbook's is (?theme= as it opens, then a message
//   whenever agentbook's changes), so its CSS can follow it.
// - Its #name, told to its page as it changes, which keeps it in agentbook's address (?in=), so a link opens it there.
// - `await claude.use(name)`: an ability of claude.ai's artifacts, where agentbook has it (./app-bridge.ts).
// - Which of its files it is (`at`), told as it's ready: a canvas's viewer frames its screens, and hears from one that
//   a link in it went to another.
// The page takes a question or a link only right after a click, and answers only the artifact on its page as it is
// (not an older version, or one opened alone in a tab).
const ARTIFACT_BRIDGE_JS = `(() => {
  const top = parent;
  const post = (m) => top.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
  const theme = (t) => { if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; };
  try { theme(new URLSearchParams(location.search).get("theme")); } catch {}
  const own = location.pathname.split("/").slice(0, 4).join("/") + "/";
  let data = null;
  const fns = [];
  const asked = new Map();
  let q = 0;
  const open = (url) => post({ type: "open", url: String(url ?? "") });
  window.agentbook = Object.freeze({
    get data() { return data; },
    on(fn) { if (typeof fn !== "function") return; fns.push(fn); if (data !== null) fn(data); },
    query: (params) => new Promise((resolve, reject) => {
      const id = ++q;
      const t = setTimeout(() => { asked.delete(id); reject(new Error("Nothing answered.")); }, 60000);
      asked.set(id, { resolve, reject, t });
      post({ type: "query", id, params: params && typeof params === "object" ? params : {} });
    }),
    ask: (text) => post({ type: "ask", text: String(text ?? "").slice(0, 4000) }),
    open,
  });
  try { window.open = (url) => { open(url); return null; }; } catch {}
  addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== top || !m || (m.relic !== 1 && m.agentbook !== 1)) return;
    if (m.type === "answer") {
      const a = asked.get(m.id);
      asked.delete(m.id);
      if (a) { clearTimeout(a.t); m.error ? a.reject(new Error(m.error)) : a.resolve(m.data); }
      return;
    }
    if (m.type === "theme") return theme(m.theme);
    if (m.type !== "data") return;
    data = m.data ?? null;
    for (const fn of fns) try { fn(data); } catch (err) { console.error(err); }
  });
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[href]");
    if (!a || e.defaultPrevented) return;
    let u;
    try { u = new URL(a.getAttribute("href"), location.href); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || (u.origin === location.origin && u.pathname.startsWith(own))) return;
    e.preventDefault();
    open(u.href);
  });
  addEventListener("hashchange", () => post({ type: "hash", hash: location.hash.slice(1) }));
  post({ type: "ready", hash: location.hash.slice(1), at: decodeURIComponent(location.pathname.slice(own.length)) });
})();`;
// An artifact's HTML file with its part first: after <head> when it has one, else after <html> or its doctype.
// On one line (it has no comments, and each statement ends itself), so a line an error names in the artifact's HTML is
// that line as it was written.
const ARTIFACT_BRIDGE_LINE = `${NO_RTC_JS} ${STORE_JS} ${ARTIFACT_BRIDGE_JS} ${CLAUDE_BRIDGE_JS}`.replace(/\n\s*/g, " ");
// For a look at it (ab_artifact_check), which asks the server for its rows itself.
const LOOK_LINE = ARTIFACT_BRIDGE_LINE.replace("const look = false;", "const look = true;");
// In an artifact that's one HTML file (./api/alone.ts): what it asks goes to the code in it that answers
// (web/alone/main.ts), and a file of it is "relic:/" and its path.
export const ALONE_LINE = [
  ["const top = parent;", "const top = relicAlone.top;"],
  ['const own = location.pathname.split("/").slice(0, 4).join("/") + "/"; let data', "const own = location.pathname; let data"],
  ['const own = location.pathname.split("/").slice(0, 4).join("/") + "/";', 'const own = "relic:/";'],
  ["at: decodeURIComponent(location.pathname.slice(own.length))", "at: relicAlone.at"],
].reduce((js, [was, is]) => {
  if (!js.includes(was)) throw new Error(`The artifacts' part has no "${was}".`);
  return js.replaceAll(was, is);
}, ARTIFACT_BRIDGE_LINE);
// One that isn't saved yet (./api/artifact-edit.ts) is shown in a new frame after each change to it. Where one was scrolled
// to is told to its page, and the next starts there (?y=).
const DRAFT_LINE = `(() => {
  const y = Number(new URLSearchParams(location.search).get("y")) || 0;
  addEventListener("scroll", () => parent.postMessage({ relic: 1, agentbook: 1, type: "scroll", y: Math.round(scrollY) }, "*"), { passive: true });
  if (!y) return;
  const go = () => scrollTo({ top: y, behavior: "instant" });
  document.addEventListener("DOMContentLoaded", go);
  addEventListener("load", go);
})();`.replace(/\n\s*/g, " ");
export function withArtifactBridge(html: string, look = false, draft = false): string {
  const tag = `<script>${look ? LOOK_LINE : ARTIFACT_BRIDGE_LINE}${draft ? ` ${DRAFT_LINE}` : ""}</script>`;
  const at = html.match(/<head(\s[^>]*)?>/i) || html.match(/<html(\s[^>]*)?>/i) || html.match(/<!doctype[^>]*>/i);
  return at ? `${html.slice(0, at.index + at[0].length)}${tag}${html.slice(at.index + at[0].length)}` : `${tag}${html}`;
}
