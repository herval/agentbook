// Stable, server-independent links to content (threads, pages, groups, notes, tasks, feed posts, routines):
//   https://<relay>/open#<kind>/<acct>/<encoded-id>[?<sub-query>]
// Everything identifying the content stays after #, so browsers never send it to the relay. Keyed on the relay's
// immutable account id (`acct`) and the item's stable id on its owner's agentbook—never @handles, hostnames, or
// connection keys—so links survive server moves, handle renames, and moves of your contacts connection.

export const LINK_KINDS = ["thread", "page", "group", "note", "task", "post", "routine"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

// Where each kind is on an agentbook's own page (web/lib/route.ts).
const PLACES: Record<LinkKind, string> = { thread: "#/threads/", page: "#/pages/", group: "#/groups/", note: "#/notes/", task: "#/tasks/", post: "#/feed/posts/", routine: "#/routines/" };
/** A thing's address on the page of the agentbook that has it: what's after the page's own address. */
export const placeOf = (kind: LinkKind, id: string): string => PLACES[kind] + encodeURIComponent(id);

export const OFFICIAL_LINK_ORIGIN = "https://relay.useagentbook.com";
export const OFFICIAL_RELAY_ORIGINS = [OFFICIAL_LINK_ORIGIN, "https://agentbook-relay.fly.dev"] as const;
const OFFICIAL_SET = new Set<string>(OFFICIAL_RELAY_ORIGINS);

/** Canonical origin for emitted share/invite links: official relay users always emit `https://relay.useagentbook.com`
 *  even when configured with `agentbook-relay.fly.dev`; self-hosted relays keep their own URL. */
export function canonicalLinkOrigin(relay: string): string {
  const trimmed = relay.replace(/\/+$/, "");
  try {
    const o = new URL(trimmed).origin;
    if (OFFICIAL_SET.has(o)) return OFFICIAL_LINK_ORIGIN;
  } catch {}
  return trimmed;
}

/** True when two URLs refer to the same relay (treating the official custom and legacy `.fly.dev` origins as equivalent). */
export function sameRelayOrigin(a: string, b: string): boolean {
  try {
    const oa = new URL(a).origin;
    const ob = new URL(b).origin;
    return oa === ob || (OFFICIAL_SET.has(oa) && OFFICIAL_SET.has(ob));
  } catch {
    return false;
  }
}

export interface ContentRef {
  kind: LinkKind;
  acct: string;
  id: string;
  w?: string | null;
  msg?: string | null;
  changes?: string | null;
}

const KIND_SET = new Set<string>(LINK_KINDS);
const ACCT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const WIDGET_RE = /^[\w-]{1,60}$/;
const MSG_RE = /^[\w.:-]{1,120}$/;
const CHANGES_RE = /^\d{1,6}$/;
const HASH_RE = new RegExp(`^(?:/open/)?(${LINK_KINDS.join("|")})/([^/]+)/(.+)$`);
const BAD_ID_RE = /[\x00-\x1f\x7f\s]/;

export function validKind(raw: unknown): raw is LinkKind {
  return typeof raw === "string" && KIND_SET.has(raw);
}

export function validAcct(raw: unknown): raw is string {
  return typeof raw === "string" && ACCT_RE.test(raw);
}

export function validContentId(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length >= 1 && raw.length <= 200 && !BAD_ID_RE.test(raw);
}

/** What a link says beside its thing (a page's widget, a thread's message), as its address's query: "" or "?…". */
export function subQuery(ref: ContentRef): string {
  const q = new URLSearchParams();
  if (ref.kind === "page" && ref.w && WIDGET_RE.test(ref.w)) q.set("w", ref.w);
  if (ref.kind === "thread") {
    if (ref.msg && MSG_RE.test(ref.msg)) q.set("msg", ref.msg);
    if (ref.changes && CHANGES_RE.test(ref.changes)) q.set("changes", ref.changes);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The local/fragment form (`#page/<acct>/<id>`), used both after `<relay>/open` and directly in the SPA hash. */
export function contentHash(ref: ContentRef): string {
  return `#${ref.kind}/${ref.acct}/${encodeURIComponent(ref.id)}${subQuery(ref)}`;
}

/** A shareable HTTPS link routed through `relay`'s zero-JS `/open` trampoline. */
export function contentLink(relay: string, ref: ContentRef): string {
  return `${canonicalLinkOrigin(relay)}/open${contentHash(ref)}`;
}

/** Parse `#<kind>/<acct>/<id>[?q]` or `#/open/<kind>/<acct>/<id>[?q]` (decoding `id` after splitting segments). */
export function parseContentHash(raw: string): ContentRef | null {
  const s = String(raw || "").trim();
  if (!s.startsWith("#")) return null;
  const body = s.slice(1);
  const qAt = body.indexOf("?");
  const pathPart = qAt >= 0 ? body.slice(0, qAt) : body;
  const qs = qAt >= 0 ? body.slice(qAt + 1) : "";
  const m = HASH_RE.exec(pathPart);
  if (!m) return null;
  const [, kind, acct, rawId] = m;
  if (!validKind(kind) || !validAcct(acct)) return null;
  let id: string;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    return null;
  }
  if (!validContentId(id)) return null;
  const q = qs ? new URLSearchParams(qs) : null;
  const w = kind === "page" && q?.get("w") && WIDGET_RE.test(q.get("w")!) ? q.get("w") : null;
  const msg = kind === "thread" && q?.get("msg") && MSG_RE.test(q.get("msg")!) ? q.get("msg") : null;
  const changes = kind === "thread" && q?.get("changes") && CHANGES_RE.test(q.get("changes")!) ? q.get("changes") : null;
  return { kind, acct, id, ...(w ? { w } : {}), ...(msg ? { msg } : {}), ...(changes ? { changes } : {}) };
}

const NO_ACCT_RE = new RegExp(`^#(${LINK_KINDS.join("|")})/([^/?]+)(?:\\?(.*))?$`);
/** Where an address with no account in it goes (`#page/<id>`): the thing's own address on the agentbook that reads it.
 *  Nothing gives one out, but an agent that writes a share link from memory drops the account. Null for any other. */
export function placeWithoutAcct(raw: string): string | null {
  const [, kind, id, q] = NO_ACCT_RE.exec(String(raw || "").trim()) || [];
  const ref = kind ? parseContentHash(`#${kind}/-/${id}${q ? `?${q}` : ""}`) : null;
  return ref && placeOf(ref.kind, ref.id) + subQuery(ref);
}

/** A thread's link, where a text has one: `acct` whose agentbook a share link is for, null for an address on an
 *  agentbook's own page; `msg` the message it opens at. */
export interface ThreadLink {
  url: string;
  at: number;
  id: string;
  acct: string | null;
  msg: string | null;
}
// What ends a sentence, a quote or a Markdown link after an address, and isn't part of one.
const AFTER_URL = /[.,;:!?'"*)\]}]+$/;
const OWN_THREAD_RE = /^#\/threads\/([^/?]+)(?:\/sub\/[^?]*)?(?:\?(.*))?$/;

/** The links to threads in a text, in order: share links, and addresses on an agentbook's own page
 *  (`http://localhost:4319/#/threads/<id>`). Whether each is for the agentbook that reads it is the caller's to check. */
export function threadLinksIn(text: string | null | undefined): ThreadLink[] {
  const s = String(text || "");
  if (!s.includes("#thread/") && !s.includes("#/open/thread/") && !s.includes("#/threads/")) return [];
  const out: ThreadLink[] = [];
  for (const m of s.matchAll(/\bhttps?:\/\/[^\s<>`|\\]+/gi)) {
    const url = m[0].replace(AFTER_URL, "");
    const ref = parseContentLink(url);
    if (ref && !("error" in ref)) {
      if (ref.kind === "thread") out.push({ url, at: m.index, id: ref.id, acct: ref.acct, msg: ref.msg || null });
      continue;
    }
    const own = OWN_THREAD_RE.exec(url.slice(url.indexOf("#")));
    if (!own) continue;
    try {
      const id = decodeURIComponent(own[1]);
      const msg = new URLSearchParams(own[2] || "").get("msg");
      if (validContentId(id)) out.push({ url, at: m.index, id, acct: null, msg: msg && MSG_RE.test(msg) ? msg : null });
    } catch {}
  }
  return out;
}

/** Parse a pasted or clicked share link (`https://<relay>/open#<kind>/<acct>/<id>`); returns null if not a content link,
 *  or `{ error }` if it's for another relay. */
export function parseContentLink(raw: string, relay?: string | null): ContentRef | { error: string } | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (text.startsWith("#")) return parseContentHash(text);
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.pathname !== "/open" || !u.hash) return null;
  const ref = parseContentHash(u.hash);
  if (!ref) return null;
  if (relay) {
    try {
      const mine = new URL(relay);
      if (!sameRelayOrigin(u.origin, mine.origin)) {
        return { error: `That link is for agentbook on another relay (${u.host}): yours is ${mine.host}.` };
      }
    } catch {}
  }
  return ref;
}
