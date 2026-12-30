// Copying and opening stable canonical share links (plugin/shared/links.ts).
// Uses `<relay>/open#<kind>/<acct>/<id>` whenever the server is signed in on a relay account, falling back to the
// local origin URL only on standalone / test servers without a relay account.
import { contentHash, contentLink, parseContentLink, placeOf, placeWithoutAcct, sameRelayOrigin, subQuery, type LinkKind } from "../../plugin/shared/links.ts";
import { webUrl } from "./format.ts";
import { go } from "./route.ts";
import { getApp } from "./store.ts";
import { toast } from "./toast.ts";

export interface ShareOpts {
  acct?: string | null;
  w?: string | null;
  msg?: string | null;
  changes?: string | null;
}

export function shareHref(kind: LinkKind, id: string, opts: ShareOpts = {}): string {
  const auth = getApp().auth;
  const relay = auth?.relay?.url;
  const acct = opts.acct ?? auth?.acct ?? null;
  if (relay && acct) {
    return contentLink(relay, { kind, acct, id, w: opts.w, msg: opts.msg, changes: opts.changes });
  }
  return `${location.origin}${location.pathname}${placeOf(kind, id)}`;
}

export async function copyShareLink(kind: LinkKind, id: string, opts: ShareOpts = {}): Promise<void> {
  await copyUrl(shareHref(kind, id, opts));
}
export async function copyUrl(url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied.");
  } catch {
    toast("This browser wouldn't copy the link.");
  }
}

// Where a share link goes on this page, or null when the address isn't one (or is another relay's). One of your own
// goes straight to the thing, as the Workbench and the chat open a thread in place by its address; someone else's is
// looked up first (views/OpenLink.tsx). One with no account in it is taken for yours.
export function hereHref(url: string): string | null {
  if (!/^https?:/i.test(url)) return null;
  const auth = getApp().auth;
  const relay = auth?.relay?.url;
  const ref = parseContentLink(url, relay);
  if (!ref) return relay && sameRelayOrigin(url, relay) && new URL(url).pathname === "/open" ? placeWithoutAcct(new URL(url).hash) : null;
  if ("error" in ref) return null;
  return auth?.acct && ref.acct === auth.acct ? placeOf(ref.kind, ref.id) + subQuery(ref) : contentHash(ref);
}

// A web page a widget or an artifact asked to open: in a new tab, or here when it's a share link.
export function openWeb(raw: unknown) {
  const url = webUrl(raw);
  const here = url && hereHref(url);
  if (here) go(here);
  else if (url) window.open(url, "_blank", "noopener,noreferrer");
}

// A click on a share link anywhere on the page (a task, a feed post, a doc) opens it here. Through the relay it would
// come back to this same agentbook in a new tab, and out of an installed app into the browser. A cmd-, ctrl-, shift- or
// middle-click is the browser's or the app's to answer, with a tab or a window of its own: for that one click the link
// has its address on this page, which the app keeps to itself. An alt-click still goes to the relay, and a link in text
// you're writing isn't followed.
export function initLinks() {
  const click = (e: MouseEvent) => {
    // In a shadow root (a package's preview), the page hears of the click as one on the root's host.
    const at = e.composedPath()[0];
    if (e.defaultPrevented || e.button > 1 || e.altKey || !(at instanceof Element)) return;
    const a = at.closest<HTMLElement>("a[href]");
    const href = a?.getAttribute("href") || "";
    const here = a && !a.isContentEditable && hereHref(href);
    if (!here) return;
    if (!e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      return go(here);
    }
    // Without its target, a cmd-click's tab opens behind this one, as any link's of the page does.
    const target = a.getAttribute("target");
    a.setAttribute("href", here);
    a.removeAttribute("target");
    setTimeout(() => {
      a.setAttribute("href", href);
      if (target !== null) a.setAttribute("target", target);
    });
  };
  document.addEventListener("click", click);
  document.addEventListener("auxclick", click);
}
