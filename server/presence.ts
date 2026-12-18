// Who's online. While a person has agentbook on their screen, their page says so (POST /api/live/here, web/lib/here.ts),
// about every EVERY seconds. For someone on this agentbook that's all there is to know. For contacts on their own
// agentbooks, each of those beats is a ping to agentbook-relay (its PROTOCOL.md, "Presence"), which answers which of
// the person's contacts are online. Nobody looking, nothing is sent.
//
// The relay never learns who knows whom. The person has a presence key, a secret made where their contacts connection
// runs; their contacts get its SHA-256 (the id), on the person's own record (publish.ts), and nobody else does: not in
// an invite link, nor to someone who's only in a group with them. A ping carries the key, the relay keeps its hash and
// until when, and a contact asks by the hash. The key is changed as a contact goes, so what they have is nobody's any
// more. Your hubs get the key with the rest of your contacts (contacts-copy.ts), so each of their pages pings as you.
//
// Invisible (a setting, on all your machines' pages: profile.ts) stops the pings, and takes back the last one at once.
// To contacts it's the same as being away. You still see who's online.

import crypto from "node:crypto";
import { sha256Bytes } from "../plugin/shared/hash.ts";

// How often a page says it's on the screen, as web/lib/here.ts does, and how long that holds.
export const EVERY = 45e3;
const LASTS = 150e3;
// One ping for several pages of one person's, each saying so at its own moment.
const APART = EVERY - 5e3;
// The most ids the relay takes in one request, and the most requests one ping makes.
const ASK_MAX = 80;
const ASKS = 10;
// A relay from before it knew who's online: asked again this much later.
const AGAIN = 600e3;
const KEY = "presence_key";
// "1" while the key is to be changed, once the person's contacts connection is up here.
const OWED = "presence_owed";
const B64 = /^[A-Za-z0-9_-]{43}$/;

export const presenceId = (key: string) => sha256Bytes(key).toString("base64url");
export interface PresenceAsk {
  key?: string;
  on?: boolean;
  ask?: string[];
}
interface Deps {
  // The person whose contacts connection this page has, if any, and whether they're invisible (anyone on this page).
  person: () => string | null;
  invisible: (uid: string) => boolean;
  // Someone's contacts (their ids here), and the presence id each gave, for one on another agentbook (`null`: their
  // agentbook gives none); undefined for someone on this one.
  contacts: (uid: string) => string[];
  idOf: (uid: string) => string | null | undefined;
  // Whether the person's contacts connection runs here, where their key is made and changed; and whether this machine
  // is one that's sent the key as it changes (that one, or a hub).
  home: () => boolean;
  keeps: () => boolean;
  meta: { get: (k: string) => string | null; set: (k: string, v: string) => void };
  relay: (body: PresenceAsk) => Promise<{ status: number; body: { online?: unknown; error?: string } }>;
  // Who's online changed for someone looking; and the key did, so the contacts are to get the new id.
  changed: () => void;
  moved: () => void;
  log: (line: string) => void;
  now?: () => number;
}

export function createPresence(d: Deps) {
  const now = d.now ?? Date.now;
  // When each person's page last said it's on the screen.
  const seen = new Map<string, number>();
  const looking = (uid: string) => (seen.get(uid) ?? -Infinity) > now() - LASTS;

  // ---------- the key ----------
  const key = (): string | null => {
    const k = d.meta.get(KEY);
    return k && B64.test(k) ? k : null;
  };
  function setKey(k: string): void {
    const was = key();
    if (was === k) return;
    d.meta.set(KEY, k);
    // Whoever has the old one's id, and isn't given the new one, sees nobody from now on.
    if (was) void say({ key: was, on: false });
    d.moved();
  }
  function newKey(): void {
    d.meta.set(OWED, "");
    setKey(crypto.randomBytes(32).toString("base64url"));
  }
  // What the person's contacts get: the key's hash. The key is made the first time, where their connection runs.
  function id(): string | null {
    if (!key() && d.home()) newKey();
    const k = key();
    return k && d.keeps() ? presenceId(k) : null;
  }

  // ---------- the relay ----------
  let pinged = -Infinity;
  let until = 0; // a relay that doesn't know of this yet: not before then
  let trouble = "";
  let online: { ids: Set<string>; at: number } = { ids: new Set(), at: -Infinity };
  // One at a time, so an "on" that left first never lands after the "off" that came after it.
  let line: Promise<unknown> = Promise.resolve();
  function say(body: PresenceAsk): Promise<string[] | null> {
    const r = line.then(async () => {
      if (until > now()) return null;
      const a = await d.relay(body).catch((e: Error) => ({ status: 0, body: { online: undefined, error: e.message } }));
      const why = a.status === 200 ? "" : a.status === 404 ? "the relay doesn't say who's online yet" : `the relay didn't say who's online (${a.body.error || a.status})`;
      if (a.status === 404) until = now() + AGAIN;
      if (why !== trouble) d.log(`presence: ${why || "the relay says who's online again"}`);
      trouble = why;
      return a.status === 200 && Array.isArray(a.body.online) ? a.body.online.filter((x) => typeof x === "string") : null;
    });
    line = r.catch(() => {});
    return r;
  }
  // The person is looking: says so (unless they're invisible), and asks who of their contacts is online. Someone with no
  // contacts elsewhere has nobody to tell.
  async function ping(uid: string): Promise<void> {
    const there = d.contacts(uid).flatMap((c) => {
      const x = d.idOf(c);
      return x === undefined ? [] : [x];
    });
    if (!there.length) return;
    pinged = now();
    const ids = [...new Set(there.filter((x): x is string => !!x && B64.test(x)))];
    const got = new Set<string>();
    let answered = false;
    for (let i = 0; i < ASKS && (!i || i * ASK_MAX < ids.length); i++) {
      const k = !i && !d.invisible(uid) && id() ? key() : null;
      const ask = ids.slice(i * ASK_MAX, (i + 1) * ASK_MAX);
      if (!k && !ask.length) break;
      const said = await say({ ...(k ? { key: k, on: true } : {}), ask });
      if (!said) return tell();
      answered = true;
      for (const x of said) got.add(x);
    }
    if (answered) online = { ids: got, at: now() };
    tell();
  }

  // ---------- who's online ----------
  // Someone's contacts who are online now, as this page knows: their ids here.
  function of(uid: string): string[] {
    const heard = online.at > now() - LASTS ? online.ids : null;
    return d.contacts(uid).filter((c) => {
      const x = d.idOf(c);
      if (x === undefined) return looking(c) && !d.invisible(c);
      // The relay answers for the page's person alone, as their contacts elsewhere are.
      return !!x && uid === d.person() && !!heard?.has(x);
    });
  }
  // What each person looking was last told, so their pages hear only of a change.
  const told = new Map<string, string>();
  function tell(): void {
    let news = false;
    for (const uid of [...seen.keys()]) {
      if (!looking(uid)) {
        seen.delete(uid);
        told.delete(uid);
        continue;
      }
      const s = of(uid).sort().join(" ");
      if ((told.get(uid) ?? "") !== s) news = true;
      told.set(uid, s);
    }
    if (news) d.changed();
  }

  // The person's next ping now, not with their page's next beat, when they're looking.
  function again(): void {
    pinged = -Infinity;
    const uid = d.person();
    if (uid && looking(uid)) void ping(uid).catch((e) => d.log(`presence: ${e.message}`));
  }

  // A page of someone's says it's on their screen.
  function here(uid: string): void {
    seen.set(uid, now());
    if (uid === d.person() && now() - pinged >= APART) void ping(uid).catch((e) => d.log(`presence: ${e.message}`));
    tell();
  }
  // They turned Invisible on or off, here or on another page of theirs.
  function hid(uid: string): void {
    if (uid === d.person()) {
      const k = key();
      if (!d.invisible(uid)) again();
      else if (k) void say({ key: k, on: false });
    }
    tell();
  }
  // Someone isn't a contact any more: what they have of the key is nobody's. Heard while the connection isn't up (it's
  // starting again, say), the key is changed once it is: `up`.
  function left(): void {
    if (!key()) return;
    if (!d.home()) return d.meta.set(OWED, "1");
    newKey();
    again();
  }
  function up(): void {
    if (d.meta.get(OWED) === "1" && d.home()) left();
  }
  // The key as the page with the connection keeps it (contacts-copy.ts).
  function take(k: unknown): void {
    if (typeof k !== "string" || !B64.test(k)) return;
    // The page with the connection changes it, not this one.
    d.meta.set(OWED, "");
    if (k === key()) return;
    setKey(k);
    again();
  }

  return { here, hid, left, up, id, key: () => (id() ? key() : null), take, of, flush: () => line };
}
export type Presence = ReturnType<typeof createPresence>;
