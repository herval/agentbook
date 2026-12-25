// The web page something an agent asks is about (WebPage): checked before it's kept, and matched to a tab of its
// person's Chrome, where the extension shows what waits for them (extension/needs.ts). Pure, for a machine, the server
// and the extension.
import type { WebPage } from "./types.ts";

const LONGEST = 2000;
const parsed = (u: unknown): URL | null => {
  if (typeof u !== "string" || !u || u.length > LONGEST) return null;
  try {
    const url = new URL(u);
    return /^https?:$/.test(url.protocol) && url.hostname ? url : null;
  } catch {
    return null;
  }
};

const pathOf = (u: URL) => u.pathname.replace(/\/+$/, "") || "/";
const hostOf = (u: URL) => u.host.toLowerCase().replace(/^www\./, "");
// The view of an app that keeps it after the # (#/settings, #inbox/12), and not a place on the page (#pricing).
const viewOf = (u: URL) => (/^#!?\/|^#[\w-]+\//.test(u.hash) && !/token=|code=/i.test(u.hash) ? u.hash.replace(/\/+$/, "").replace(/^#!?$/, "") : "");

// What an address has that would let someone in: a sign-in's code, a session, a key.
const SECRET = /^(?:code|state|nonce|ticket|otp|sid|sig|signature|auth|session|password|passwd|pwd|secret|key)$|token|api_?key|session_?id|client_secret/i;

// A page as it's kept: an http(s) address without what would let someone in (above, or a user:password@), its title on
// one line, and Chrome's id for its tab. Null for anything else.
export function webPageOf(v: unknown): WebPage | null {
  const p = v && typeof v === "object" ? (v as { url?: unknown; title?: unknown; tab?: unknown }) : null;
  const url = parsed(p?.url);
  if (!url) return null;
  url.username = url.password = "";
  for (const k of new Set(url.searchParams.keys())) if (SECRET.test(k)) url.searchParams.delete(k);
  if (!viewOf(url)) url.hash = "";
  const title = typeof p.title === "string" ? p.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return { url: url.href, ...(title && !parsed(title) ? { title } : {}), ...(Number.isSafeInteger(p.tab) && (p.tab as number) > 0 ? { tab: p.tab as number } : {}) };
}

// A site, near enough: the last two parts of its name, or three under a country's own com or org (bbc.co.uk,
// uol.com.br). An IP address or localhost is itself.
function siteOf(url: URL): string {
  const host = url.hostname.toLowerCase();
  const parts = host.split(".");
  if (parts.length < 3 || /^[\d.]+$/.test(host) || host.startsWith("[")) return host;
  return parts.slice(parts.at(-1).length === 2 && /^(?:com?|org?|net?|gov?|gob|edu|ac|mil)$/.test(parts.at(-2)) ? -3 : -2).join(".");
}
export function sameWebSite(a: unknown, b: unknown): boolean {
  const x = parsed(a);
  const y = parsed(b);
  return !!x && !!y && siteOf(x) === siteOf(y);
}

// Whether a tab at `b` is on page `a`: the same place, with everything `a` asks for (?v=…) and the same view. What else
// the tab's address has (a campaign's tag, a place scrolled to) doesn't change the page.
export function sameWebPage(a: unknown, b: unknown): boolean {
  const x = parsed(a);
  const y = parsed(b);
  if (!x || !y || x.protocol !== y.protocol || hostOf(x) !== hostOf(y) || pathOf(x) !== pathOf(y) || viewOf(x) !== viewOf(y)) return false;
  return [...x.searchParams].every(([k, v]) => /^utm_|^(?:gclid|fbclid)$/i.test(k) || y.searchParams.getAll(k).includes(v));
}

// A page's site, as a link to it says: "instagram.com".
export const webSiteName = (url: unknown): string => {
  const u = parsed(url);
  return u ? hostOf(u) : "";
};
