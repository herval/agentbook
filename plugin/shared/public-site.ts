// What agentbook and the public site (share.useagentbook.com, agentbook-share's PROTOCOL.md) say to each other: how a
// machine signs what it sends there, and how a copy for people you picked is sealed. A hub is server/public-site.ts; the
// tests' stand-in for the site is test/fake-site.ts.

import crypto from "node:crypto";

export const PUBLIC_SITE = "https://share.useagentbook.com";

/* ---------- a machine's requests ---------- */

// The body's hash, as a request and a copy say it.
export const bodyHash = (body: crypto.BinaryLike): string => crypto.createHash("sha256").update(body).digest("base64url");

// What a request's signature is over. The first line isn't the relay's, so neither takes the other's.
export const siteSigningInput = (host: string, method: string, path: string, at: number, sha256: string): Buffer =>
  Buffer.from(`agentbook-share-request\n${host}\n${method.toUpperCase()}\n${path}\n${at}\n${sha256}`);

// The headers that say whose request it is. `url`: whole, with its query. `at`: now, unless the site said its clock's.
export function siteHeaders(login: { machine: string; certificate: string; key: crypto.KeyObject }, method: string, url: string, body: Buffer = Buffer.alloc(0), at = Math.floor(Date.now() / 1000)): Record<string, string> {
  const u = new URL(url);
  const sha256 = bodyHash(body);
  const sig = crypto.sign(null, siteSigningInput(u.host, method, u.pathname + u.search, at, sha256), login.key).toString("base64url");
  return { "agentbook-certificate": login.certificate, authorization: `Agentbook machine=${login.machine}, at=${at}, sha256=${sha256}, sig=${sig}` };
}

/* ---------- a copy ---------- */

// The site's word for each kind of artifact, on its card.
export type CopyKind = "page" | "doc" | "slides" | "sheet" | "whiteboard" | "dashboard" | "canvas" | "design system" | "3D model";
export type Reader = { acct: string } | { email: string };
export type PublicMeta = { rev: number; sha256: string; sealed: false; kind: CopyKind; title: string; version?: number; listed?: boolean; open?: string };
export type SealedMeta = { rev: number; sha256: string; sealed: true; kind: CopyKind; by: string; readers: Reader[] };
// A copy as the site has it.
export interface SiteCopy {
  id: string;
  rev: number;
  sealed: boolean;
  kind: string;
  title: string | null;
  version: number | null;
  listed: boolean;
  state: "up" | "down";
  url: string;
  page: string | null;
  bytes: number;
  at: string;
}
// The account there. `start`: where its profile is made.
export interface SiteMe {
  username: string | null;
  profile: { name: string; url: string } | null;
  open: boolean;
  // Who may see a public copy: whoever is signed in there with an agentbook account, or everyone, which is also what a site
  // that doesn't say means.
  readers?: "accounts" | "everyone";
  used: { bytes: number; copies: number };
  limits: { copy: number; bytes: number; copies: number; day: number };
  start: string;
}
export const READERS_MAX = 200;
export const TITLE_MAX = 200;
export const BY_MAX = 80;

const COPY_ID = /^[A-Za-z0-9_-]{22}$/;
const COPY_KEY = /^[A-Za-z0-9_-]{43}$/;
export const isCopyId = (v: unknown): v is string => typeof v === "string" && COPY_ID.test(v);
export const isCopyKey = (v: unknown): v is string => typeof v === "string" && COPY_KEY.test(v);
export const newCopyId = (): string => crypto.randomBytes(16).toString("base64url");
export const newCopyKey = (): string => crypto.randomBytes(32).toString("base64url");
export const copyLink = (site: string, id: string, key?: string | null): string => `${site}/s/${id}${key ? `#${key}` : ""}`;

/* ---------- one sealed for the people you picked ---------- */

// Nothing of it is the site's to read, its title included: that's in the first line of what's sealed.
export interface Says {
  title: string;
  kind: CopyKind;
  by: string;
  at: string;
  open: string;
}
// The rev is part of what the key holds to, so the site can't pass an older one off as the latest.
const aadOf = (id: string, rev: number) => Buffer.from(`agentbook-share\n${id}\n${rev}`);
const IV = 12;
const TAG = 16;

export function sealCopy(key: string, id: string, rev: number, says: Says, html: string): Buffer {
  const iv = crypto.randomBytes(IV);
  const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(key, "base64url"), iv);
  c.setAAD(aadOf(id, rev));
  // (JSON has no line break in it, so the first one ends it.)
  return Buffer.concat([iv, c.update(`${JSON.stringify(says)}\n${html}`, "utf8"), c.final(), c.getAuthTag()]);
}
// -> null when the key, the id or the rev isn't the one it was sealed with, or it was changed.
export function openCopy(key: string, id: string, rev: number, bytes: Buffer): { says: Says; html: string } | null {
  if (!isCopyKey(key) || bytes.length < IV + TAG) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), bytes.subarray(0, IV));
    d.setAAD(aadOf(id, rev));
    d.setAuthTag(bytes.subarray(-TAG));
    const plain = Buffer.concat([d.update(bytes.subarray(IV, -TAG)), d.final()]);
    const end = plain.indexOf(10);
    if (end < 0) return null;
    return { says: JSON.parse(plain.subarray(0, end).toString("utf8")) as Says, html: plain.subarray(end + 1).toString("utf8") };
  } catch {
    return null;
  }
}
