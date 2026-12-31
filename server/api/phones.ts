// Phones with agentbook's app (design/mobile-app.md). A phone is paired from the page, signed in: the page shows a QR
// code (its address and a code good once), the phone claims it with a key of its own, made in its secure hardware, and
// you say yes to that phone on the page. Its key is then a passkey of yours like any other (./passkeys.ts): your
// machines take it once a passkey they trust signs it in, and check what it signs as they check a browser's.
//
// The app shows this page in a web view, where a browser's passkeys don't work and nobody signs in through the relay. So the
// phone's key does both: it signs commands, and signs the phone in again when its sign-in runs out.
//
// A phone's browser needs no pairing, only an address: this page's on its person's tailnet, which agentbook opens
// (../../plugin/cli/page-address.ts) as it's asked to here.
//
// A Mac with agentbook's app (mac/) pairs the same way, from a link the page opens on that Mac in place of a QR code:
// `mac` on the pairing. It can, at localhost, which no phone reaches. So does a PC with the app (desktop/), which always
// starts the pairing itself (`app`).
//
// What's open to anyone (/api/auth/phone/…): claiming a code, hearing what came of it, and signing in with a phone's key.

import crypto from "node:crypto";
import { assertionRefusal, fingerprint, isKey } from "../../plugin/shared/signed.ts";
import { PAIR_MS, PHONE_PLATFORMS, isComputer, pairLink, pairNumber, platformName } from "../../plugin/shared/phones.ts";
import type { PairPayload, PhoneClaim, PhonePush, SigninPayload } from "../../plugin/shared/phones.ts";
import type { PasskeyKey } from "../../plugin/shared/signed.ts";
import type { PasskeySignature } from "../../plugin/shared/types.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { isLocalhost } from "../../plugin/shared/hosts.ts";
import { PeerTables } from "../../plugin/shared/storage/peers.ts";
import { phoneAddress } from "../../plugin/shared/page-address.ts";
import type { PhoneAddress } from "../../plugin/shared/page-address.ts";
import { ACCOUNT, PUBLIC_ORIGIN } from "../config.ts";
import { accounts, firstAdmin, log, storage } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req } from "../core/http.ts";
import type { SignedBody } from "../core/types.ts";
import { live, phonePush } from "../core/services.ts";
import { PhoneTables } from "../storage/phones.ts";
import type { PhoneRow } from "../storage/phones.ts";
import { deviceFor } from "../core/refs.ts";
import { wantsOf } from "./phone-notes.ts";
import { prefsOf } from "./prefs.ts";
import { hubsView } from "./mesh.ts";
import { cookieToken } from "./people.ts";
import { PAGE_OK, bring, signedHere } from "./passkeys.ts";
import { terminals } from "./terminals.ts";

export const phones = storage.use(PhoneTables);

// A pairing going on: kept here, in memory, for PAIR_MS. `claim`: the phone that scanned it. `poll`: what that phone
// hears back with. `session`: its sign-in, once you said yes, until it picks it up.
interface Pairing {
  id: string;
  uid: string;
  code: string;
  origin: string;
  link?: string;
  until: number;
  // For the app on the computer showing the page, by a link, not a QR code.
  mac?: boolean;
  // Started by the app on a computer, for its own sign-in: the hash of a secret only the app has, which collects the
  // link (POST /api/auth/phone/link) in place of the page opening it.
  app?: string;
  claim?: { name: string; platform: PhoneClaim["platform"]; key: PasskeyKey; number: string };
  poll?: string;
  phone?: string;
  session?: { token: string; expires: string };
}
const pairings = new Map<string, Pairing>();
const random = () => crypto.randomBytes(32).toString("base64url");
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const open = (found: (p: Pairing) => boolean): Pairing | null => {
  for (const [id, p] of pairings) if (p.until <= Date.now()) pairings.delete(id);
  return [...pairings.values()].find(found) || null;
};
const siteOf = (origin: string) => ({ origin, rpId: new URL(origin).hostname });
const LOCAL = /^http:\/\/localhost(:\d+)?$/;
// A phone can't reach this computer's own "localhost". The Simulator can (AGENTBOOK_PHONE_LOCAL=1, for tests and demos).
const localOk = () => process.env.AGENTBOOK_PHONE_LOCAL === "1";

// The page's button: a code for one phone, as a link to show as a QR code. The page's address is the one its browser
// has, which is the one your passkeys here sign for; from this computer's own, which no phone reaches, the one it has for
// phones. `mac`: for the app on this computer, a Mac's or a PC's.
route("POST", "/api/phones/pair", async (req, res) => {
  const { origin: raw, mac, app: rawApp } = await readBody<{ origin?: string; mac?: boolean; app?: string }>(req);
  const app = mac === true && typeof rawApp === "string" && /^[\w-]{43}$/.test(rawApp) ? rawApp : undefined;
  let origin = str(raw, 300) || String(req.headers.origin || "");
  if (mac === true && /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin)) {
    // Passkeys, which say yes to the computer, don't work at an IP address.
    const at = origin.replace("127.0.0.1", "localhost");
    return fail(res, 409, `Open ${new URL(at).host} to add this computer.`, { at });
  }
  if (!PAGE_OK.test(origin) || (LOCAL.test(origin) && !localOk() && mac !== true)) {
    if (!PUBLIC_ORIGIN.startsWith("https:")) return fail(res, 409, "A phone needs this page on https. Set up Tailscale Serve first.");
    origin = PUBLIC_ORIGIN;
  }
  for (const [id, p] of pairings) if (p.uid === req.user.id && !p.phone) pairings.delete(id);
  const p: Pairing = { id: crypto.randomUUID(), uid: req.user.id, code: random(), origin, until: Date.now() + PAIR_MS, ...(mac === true ? { mac: true } : {}), ...(app ? { app } : {}) };
  pairings.set(p.id, p);
  p.link = pairLink(origin, p.code, deviceFor(req)?.name || new URL(origin).hostname);
  ok(res, { id: p.id, link: p.link, origin, until: new Date(p.until).toISOString() });
});
// The app's side of a pairing it started: its secret, whose hash the page sent. -> the link, until it's claimed.
route("POST", "/api/auth/phone/link", async (req, res) => {
  const secret = str((await readBody<{ secret?: string }>(req)).secret, 100);
  const app = secret.length >= 43 ? crypto.createHash("sha256").update(secret).digest("base64url") : "";
  const p = app ? open((x) => !!x.app && !x.claim && same(x.app, app)) : null;
  ok(res, p ? { state: "ready", link: p.link } : { state: "waiting" });
});
const mine = (req: Req, id: string) => open((p) => p.id === id && p.uid === req.user.id);
// How it's going, for the page that shows the code: waiting for a phone, or a phone waits for your yes.
route("GET", "/api/phones/pair/:id", (req, res, { params }) => {
  const p = mine(req, params.id);
  if (!p) return ok(res, { state: "over" });
  if (p.phone) return ok(res, { state: "added" });
  ok(res, p.claim ? { state: "asking", name: p.claim.name, platform: p.claim.platform, number: p.claim.number } : { state: "waiting" });
});
// Your yes: its key is a passkey of yours, and the phone is signed in. One signature, with a passkey you have already,
// puts its key on this page's list and on your machines (./passkeys.ts). `pending`: the machines that don't take it yet.
route("POST", "/api/phones/pair/:id/approve", async (req, res, { params }) => {
  const b = await readBody<SignedBody>(req);
  const p = mine(req, params.id);
  if (!p?.claim || p.phone) return fail(res, 409, "That code ran out. Scan a new one.");
  const { key, name, platform } = p.claim;
  const signed = signedHere(req, res, b, { add: [key] });
  if (!signed) return;
  if (!accounts.addPasskey(p.uid, key)) return fail(res, 409, "That key is someone else's.");
  const session = accounts.startSession(p.uid, `agentbook app on ${name}`);
  p.phone = crypto.randomUUID();
  p.session = session;
  phones.add({ id: p.phone, user_id: p.uid, name, platform, key: key.id, created: new Date().toISOString(), session: sha256(session.token), push: null });
  log(`phone: ${name} added (key ${fingerprint(key.spki)})`);
  const { pending } = await bring(req, key, signed);
  ok(res, { phone: p.phone, key: key.id, pending });
});

// The phone's side. Its first word: the code it scanned, its key, and the key's signature, for this page's address.
route("POST", "/api/auth/phone/claim", async (req, res) => {
  const b = await readBody<Partial<PhoneClaim>>(req);
  const code = str(b.code, 100);
  const p = code ? open((x) => same(x.code, code)) : null;
  if (!p || p.claim) return fail(res, 410, "That code ran out. Show a new one on the computer and scan again.");
  if (!isKey(b.key) || b.key.alg !== -7 || !PHONE_PLATFORMS.includes(b.platform)) return fail(res, 400, "This app is too old for this agentbook. Update the app.");
  if (p.mac && !isComputer(b)) return fail(res, 400, "That link is for agentbook on a computer.");
  const key = { id: b.key.id, alg: b.key.alg, spki: b.key.spki };
  const payload: PairPayload = { v: 1, kind: "phone.pair", code };
  const why = assertionRefusal(payload, b.sig, { keys: [key], ...siteOf(p.origin) });
  if (why) return fail(res, 400, "The phone's key didn't sign this pairing. Scan the code again.");
  // Named as it's shown everywhere: "iPhone", or "iPhone 2" for a second one.
  const want = str(b.name, 60).trim() || platformName(b.platform);
  const taken = new Set(phones.of(p.uid).map((x) => x.name));
  let name = want;
  for (let n = 2; taken.has(name); n++) name = `${want} ${n}`;
  p.claim = { name, platform: b.platform, key: { ...key, name: `agentbook on ${name}` }, number: pairNumber(code, key.spki) };
  p.poll = random();
  ok(res, { poll: p.poll, number: p.claim.number, until: new Date(p.until).toISOString() });
});
// What came of it. The sign-in is handed over once.
route("POST", "/api/auth/phone/poll", async (req, res) => {
  const poll = str((await readBody<{ poll?: string }>(req)).poll, 100);
  const p = poll ? open((x) => !!x.poll && same(x.poll, poll)) : null;
  if (!p) return ok(res, { state: "over" });
  if (!p.session) return ok(res, { state: "waiting" });
  const user = accounts.byId(p.uid);
  pairings.delete(p.id);
  ok(res, { state: "added", phone: p.phone, session: p.session, user: { username: user.username, name: user.display_name || user.username } });
});

// Signing in again, once the phone's sign-in ran out: a nonce for its key to sign. Nothing here says whether a key is
// one of a phone's; signing in does.
const nonces = new Map<string, number>();
route("POST", "/api/auth/phone/nonce", (req, res) => {
  const now = Date.now();
  for (const [n, until] of nonces) if (until <= now || nonces.size > 1000) nonces.delete(n);
  const nonce = random();
  nonces.set(nonce, now + 2 * 60e3);
  ok(res, { nonce });
});
route("POST", "/api/auth/phone/signin", async (req, res) => {
  const b = await readBody<{ nonce?: string; origin?: string; sig?: PasskeySignature }>(req);
  const nonce = str(b.nonce, 100);
  const good = (nonces.get(nonce) || 0) > Date.now();
  nonces.delete(nonce);
  const phone = phones.byKey(str(b.sig?.key, 1400));
  const key = phone && accounts.passkeys(phone.user_id).find((k) => k.id === phone.key);
  if (!phone || !key) return fail(res, 410, "This device was removed. Add the device again.");
  const origin = str(b.origin, 300);
  const payload: SigninPayload = { v: 1, kind: "phone.signin", nonce };
  // The address it says has to be the one it reached this page at, so a sign-in for another page is no good here.
  if (!good || !PAGE_OK.test(origin) || new URL(origin).host !== req.headers.host || assertionRefusal(payload, b.sig, { keys: [key], ...siteOf(origin) })) return fail(res, 400, "Couldn't sign in with this device's key. Try again.");
  accounts.endSessionHashed(phone.session);
  const session = accounts.startSession(phone.user_id, `agentbook app on ${phone.name}`);
  phones.setSession(phone.id, sha256(session.token));
  const user = accounts.byId(phone.user_id);
  ok(res, { phone: phone.id, session, user: { username: user.username, name: user.display_name || user.username } });
});

// The phone a request is from, by its sign-in; null from a browser.
export const phoneOf = (req: Req): PhoneRow | null => {
  const token = cookieToken(req);
  return token ? phones.bySession(sha256(token)) : null;
};

// The page's address for a phone, which only its own person opens and turns off.
const ownPerson = (req: Req) => req.user.id === firstAdmin()?.id;
function addressFor(req: Req): PhoneAddress {
  const host = ownPerson(req) ? phoneAddress() : null;
  return { ours: false, opening: false, error: null, link: null, ...host?.now(), at: PUBLIC_ORIGIN.startsWith("https:") ? PUBLIC_ORIGIN : null, can: !!host };
}
// `on`: open it, or turn it off. Without, how it is now: Tailscale can be back, or have it turned off.
route("POST", "/api/phones/address", async (req, res) => {
  const { on } = await readBody<{ on?: boolean }>(req);
  const host = phoneAddress();
  if (!host) return fail(res, 409, "AGENTBOOK_SERVER_URL sets this page's address.");
  if (!ownPerson(req)) return fail(res, 403, "Only this page's person changes the address.");
  // It takes up to a minute the first time (its certificate): the page asks how it's going (GET /api/phones).
  if (on === true) void host.open();
  else await (on === false ? host.close() : host.look());
  ok(res, { address: addressFor(req) });
});

// Your phones, for Settings.
route("GET", "/api/phones", (req, res) => {
  const here = phoneOf(req)?.id;
  const prints = new Map(accounts.passkeys(req.user.id, true).map((k) => [k.id, fingerprint(k.spki)]));
  ok(res, { address: addressFor(req), phones: phones.of(req.user.id).map((p) => ({ id: p.id, name: p.name, platform: p.platform, key: p.key, created: p.created, seen: p.seen, notifies: !!p.push, fingerprint: prints.get(p.key) || null, ...(p.id === here ? { here: true } : {}) })) });
});
// Phones of theirs off, at once: signed out, what's up on them taken back, and nothing more goes to them. -> each, with
// its key while that's on the list: it comes off there, and your machines, as any passkey does, signed by another
// (./passkeys.ts).
export function dropPhones(uid: string, which: (p: PhoneRow) => boolean): { name: string; key: string | null }[] {
  const gone = phones.of(uid).filter(which);
  phonePush.quiet(uid, which);
  for (const p of gone) {
    accounts.endSessionHashed(p.session);
    phones.remove(p.id);
    log(`phone: ${p.name} removed`);
  }
  live.check();
  terminals.check();
  const listed = new Set(accounts.passkeys(uid, true).map((k) => k.id));
  return gone.map((p) => ({ name: p.name, key: listed.has(p.key) ? p.key : null }));
}
// One of them (the page goes on with /api/passkeys/:id/remove).
route("POST", "/api/phones/:id/remove", (req, res, { params }) => {
  const [p] = dropPhones(req.user.id, (x) => x.id === params.id);
  if (!p) return fail(res, 404, "No such phone of yours.");
  ok(res, { key: p.key });
});
// What waits on you, for the menu of the app on a computer: what your phones are told of, newest first, with the turns
// that ended on you in the last day.
const MENU_MS = 24 * 3600e3;
route("GET", "/api/phones/waiting", (req, res) => {
  const { wants, badge } = wantsOf(req.user.id, new Set(phones.up(req.user.id)), MENU_MS);
  const waiting = wants.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  // The theme too: the app's icon in the menu bar is the theme's.
  ok(res, { badge, waiting, theme: prefsOf(req.user.id).theme });
});

// Your hubs, each with every thread, for the app to go on at another one it's paired with while this one is off
// (AgentbookKit's Standby.swift in agentbook-ios). `page`: where a phone opens it, so not one that opens only on its own
// computer. `here`: this one. `primary`: the one you picked, where the app goes back to.
export interface PhoneHub {
  id: string;
  name: string;
  page: string;
  here: boolean;
  primary: boolean;
}
route("GET", "/api/phones/hubs", (req, res) => {
  const view = req.user.id === ACCOUNT?.person ? hubsView() : null;
  const machines = view?.machines || [];
  const peers = storage.use(PeerTables);
  const hubs = machines.filter((m) => m.hub).flatMap((m): PhoneHub[] => {
    // This page's own machine comes first (hubsView).
    const here = m === machines[0];
    const page = here ? PUBLIC_ORIGIN : peers.byMachine(m.id)?.site;
    return page && (here || localOk() || !isLocalhost(page)) ? [{ id: m.id, name: m.name, page, here, primary: view.primary?.chosen === m.id }] : [];
  });
  ok(res, { hubs });
});

// Where this phone's notifications go, from the phone itself; `token` null for none.
route("POST", "/api/phones/push", async (req, res) => {
  const p = phoneOf(req);
  if (!p) return fail(res, 403, "Only a phone with the app sets that.");
  const b = await readBody<Partial<PhonePush>>(req);
  if (b.token === null) {
    phones.setPush(p.id, null);
    return ok(res, { notifies: false });
  }
  const push: PhonePush = { provider: b.provider === "fcm" ? "fcm" : "apns", token: str(b.token, 4096), environment: b.environment === "sandbox" ? "sandbox" : "production", topic: str(b.topic, 200), secret: str(b.secret, 100) };
  if (!/^[\w:.-]{16,4096}$/.test(push.token) || !/^[\w.-]{3,200}$/.test(push.topic) || Buffer.from(push.secret, "base64url").length !== 32) return fail(res, 400, "That isn't where a phone's notifications go.");
  phonePush.keep(p, push);
  ok(res, { notifies: true });
});
