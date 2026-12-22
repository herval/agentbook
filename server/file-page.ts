// An HTML file on a thread (one its agent handed over, one you sent), as a page: what keeps it from sending anything out, as
// an app's frame does (./frame-out.ts), and what opens in its place.
//
// - In a frame of agentbook's (the viewer, a claude.ai artifact's copy in the conversation): its document, with
//   agentbook's part first. It has no network, so what it loads from elsewhere doesn't come. A link clicked in it, and
//   window.open, are told to the page around it, which opens a web page in a new tab.
// - Alone in a tab: a page of agentbook's with the file in a frame, so its code can't take the tab elsewhere.
// - Before that, when it's someone else's and the browser can't keep its code from sending out what you type
//   (plugin/shared/holds-code.ts): who made it, what it could do, and Open, as web/components/AskToOpen.tsx has it. What
//   you open is remembered where the page remembers it (web/lib/open-theirs.ts), so neither asks about it again.

import crypto from "node:crypto";
import { askWords, holdsCode } from "../plugin/shared/holds-code.ts";
import { NO_RTC_JS, ONLY_HERE } from "./frame-out.ts";
import { THEME_CSS } from "./live-block.ts";
import type { Req } from "./core/http.ts";

// Scripts run, but as no site at all. A form in it is the file's own code's to read: it's sent nowhere.
const FILE_SANDBOX = "allow-scripts allow-forms";
export const FILE_HEADERS = {
  "content-security-policy": [
    `sandbox ${FILE_SANDBOX}`,
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
    "style-src 'unsafe-inline' data:",
    "font-src data:",
    "img-src data: blob:",
    "media-src data: blob:",
    "connect-src data: blob:",
    "worker-src blob:",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; "),
  "referrer-policy": "no-referrer",
  ...ONLY_HERE,
};

// How a browser asks for a page: for a frame, alone in a tab, or as bytes (a fetch). Over plain http a browser doesn't
// say (Sec-Fetch-Dest), so agentbook's own frames do (?in=1), and a tab is told from a fetch by what it takes.
export function shownIn(req: Pick<Req, "headers">, query: URLSearchParams): "frame" | "tab" | "bytes" {
  const dest = req.headers["sec-fetch-dest"];
  if (dest === "document") return "tab";
  if (dest) return dest === "iframe" || dest === "frame" ? "frame" : "bytes";
  return query.get("in") === "1" ? "frame" : /text\/html/.test(String(req.headers.accept || "")) ? "tab" : "bytes";
}

const LINKS_JS = `(() => { const top = parent; const open = (url) => top.postMessage({ relic: 1, agentbook: 1, type: "open", url: String(url ?? "") }, "*"); try { window.open = (url) => { open(url); return null; }; } catch {} document.addEventListener("click", (e) => { const a = e.target instanceof Element && e.target.closest("a[href]"); if (!a || e.defaultPrevented || a.getAttribute("href").startsWith("#")) return; let u; try { u = new URL(a.getAttribute("href"), location.href); } catch { return; } if (!/^https?:$/.test(u.protocol)) return; e.preventDefault(); open(u.href); }); })();`;
export function fileDocument(html: string): string {
  const tag = `<script>${NO_RTC_JS} ${LINKS_JS}</script>`;
  const at = html.match(/<head(\s[^>]*)?>/i) || html.match(/<html(\s[^>]*)?>/i) || html.match(/<!doctype[^>]*>/i);
  return at ? `${html.slice(0, at.index! + at[0].length)}${tag}${html.slice(at.index! + at[0].length)}` : `${tag}${html}`;
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const jsIn = (v: unknown) => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
// A small page of agentbook's own, with one script.
function ours(title: string, css: string, body: string, js: string, also: string[] = []): { html: string; headers: Record<string, string> } {
  const nonce = crypto.randomBytes(16).toString("base64");
  return {
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${css}</style></head><body>${body}<script nonce="${nonce}">${js}</script></body></html>`,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": ["default-src 'none'", "style-src 'unsafe-inline'", `script-src 'nonce-${nonce}'`, ...also, "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'"].join("; "),
    },
  };
}

// The file at `src`, alone in a tab. `host`: the name it's asked under, for what the frame may show.
export function aloneDocument(title: string, src: string, host: string) {
  const at = `${host}${src.split("?")[0]}`;
  const js = `const f = document.querySelector("iframe"); addEventListener("message", (e) => { const m = e.data; if (e.source !== f.contentWindow || !m || (m.relic !== 1 && m.agentbook !== 1) || m.type !== "open") return; if (navigator.userActivation && !navigator.userActivation.isActive) return; let u; try { u = new URL(m.url); } catch { return; } if (/^https?:$/.test(u.protocol)) window.open(u.href, "_blank", "noopener,noreferrer"); });`;
  return ours(title, "html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}", `<iframe src="${escapeHtml(src)}" sandbox="${FILE_SANDBOX}" title="${escapeHtml(title)}"></iframe>`, js, [`frame-src http://${at} https://${at}`]);
}

// Whether someone else's code, opened alone in a tab, is asked about first in the browser that asks.
export const asksFirst = (req: Pick<Req, "headers">): boolean => !holdsCode(String(req.headers["user-agent"] || ""));
// The question. `who` made it, `what` it is, `key` what the page remembers it by, for the person signed in as `me`; `to`
// is where Open goes.
export function askDocument(req: Pick<Req, "headers">, x: { title: string; who: string | null; what: string; key: string; me: string; to: string }) {
  const js = `const P = "agentbook.openedTheirs", key = ${jsIn(`${x.me}|${x.key}`)}, go = () => location.replace(${jsIn(x.to)}); let was = []; try { const v = JSON.parse(localStorage.getItem(P) || "[]"); if (Array.isArray(v)) was = v; } catch {} if (was.includes(key)) go(); document.querySelector("button").onclick = () => { try { localStorage.setItem(P, JSON.stringify([...was.filter((k) => k !== key), key].slice(-300))); } catch {} go(); };`;
  const css = `${THEME_CSS} html,body{margin:0;height:100%;background:var(--well)}body{display:grid;place-content:center;justify-items:center;gap:12px;padding:20px;box-sizing:border-box;color:var(--ink-2);font:400 0.9375rem/1.45 var(--font);text-align:center}p{max-width:44ch;margin:0;text-wrap:balance}button{padding:7px 13px;border:0;border-radius:8px;background:var(--ink);color:var(--on-ink);font:550 0.875rem var(--font);cursor:pointer}`;
  return ours(x.title, css, `<p>${escapeHtml(askWords(String(req.headers["user-agent"] || ""), x.who, x.what))}</p><button type="button">Open</button>`, js);
}
// Where Open goes is good for the one who was asked, so a link that skips the question can't be made for them.
const opens = new Map<string, { what: string; user: string; until: number }>();
export function openToken(what: string, user: string): string {
  const now = Date.now();
  for (const [t, o] of opens) if (o.until < now) opens.delete(t);
  const t = crypto.randomBytes(16).toString("hex");
  opens.set(t, { what, user, until: now + 60 * 60e3 });
  return t;
}
export function saidOpen(t: string | null, what: string, user: string): boolean {
  const o = opens.get(String(t || ""));
  return !!o && o.what === what && o.user === user && o.until > Date.now();
}
