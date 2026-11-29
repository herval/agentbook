// Building and copying stable canonical share links (plugin/shared/links.ts).
// Uses `<relay>/open#<kind>/<acct>/<id>` whenever the server is signed in on a relay account, falling back to the
// local origin URL only on standalone / test servers without a relay account.
import { contentLink, type LinkKind } from "../../plugin/shared/links.ts";
import { getApp } from "./store.ts";
import { toast } from "./toast.ts";

export interface ShareOpts {
  acct?: string | null;
  w?: string | null;
  msg?: string | null;
  changes?: string | null;
  fallback?: string;
}

export function shareHref(kind: LinkKind, id: string, opts: ShareOpts = {}): string {
  const auth = getApp().auth;
  const relay = auth?.relay?.url;
  const acct = opts.acct ?? auth?.acct ?? null;
  if (relay && acct) {
    return contentLink(relay, { kind, acct, id, w: opts.w, msg: opts.msg, changes: opts.changes });
  }
  return opts.fallback ?? `${location.origin}${location.pathname}${location.hash}`;
}

export async function copyShareLink(kind: LinkKind, id: string, opts: ShareOpts = {}): Promise<void> {
  const url = shareHref(kind, id, opts);
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied.");
  } catch {
    toast("This browser wouldn't copy the link.");
  }
}
