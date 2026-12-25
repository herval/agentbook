// agentbook's app on a phone (design/mobile-app.md), on a Mac (mac/, docs/mac.md) and on a PC with Windows or Linux
// (desktop/, docs/desktop.md): what the page's server and the app agree on, for both to read. The phone's side is in its
// own repo (agentbook-ios, Sources/AgentbookKit), which the Mac app builds on too. Server-side, a computer with the app
// is one more "phone": paired, signed in and notified the same.

import crypto from "node:crypto";
import type { PasskeyKey } from "./signed.ts";
import type { PasskeySignature } from "./types.ts";

export type PhonePlatform = "ios" | "android" | "macos" | "windows" | "linux";
export const PHONE_PLATFORMS: PhonePlatform[] = ["ios", "android", "macos", "windows", "linux"];
export const platformName = (p: string) => (p === "android" ? "Android" : p === "macos" ? "Mac" : p === "windows" || p === "linux" ? "PC" : "iPhone");
// A computer is where its person sits: what it's told isn't held for their being at a browser (server/phone-push.ts),
// and using the app there is being at the desk, as a browser is.
export const isComputer = (p: { platform?: string } | null | undefined) => ["macos", "windows", "linux"].includes(p?.platform);

// The link a phone pairs with, in the QR code: agentbook://pair#v1.<base64url JSON>. `u`: the page's address, which
// the phone's key signs for; `c`: the code, good once, for PAIR_MS; `n`: the machine's name.
export const PAIR_MS = 5 * 60e3;
export const pairLink = (url: string, code: string, name: string) => `agentbook://pair#v1.${Buffer.from(JSON.stringify({ u: url, c: code, n: name })).toString("base64url")}`;

// What a phone's key signs to show the phone has it, as any passkey signs (assertionRefusal in ./signed.ts).
// - pairing: { v: 1, kind: "phone.pair", code };
// - signing in again: { v: 1, kind: "phone.signin", nonce }.
export interface PairPayload {
  v: 1;
  kind: "phone.pair";
  code: string;
}
export interface SigninPayload {
  v: 1;
  kind: "phone.signin";
  nonce: string;
}
// POST /api/auth/phone/claim: the phone that scanned the code, its key, and the key's signature on the pairing.
export interface PhoneClaim {
  code: string;
  name: string;
  platform: PhonePlatform;
  key: PasskeyKey;
  sig: PasskeySignature;
}
// The number both sides show while a phone waits for its OK, made from the code and the phone's key: another phone
// that scanned the same code shows another one.
export const pairNumber = (code: string, spki: string) => String(crypto.createHash("sha256").update(`agentbook pair\n${code}\n${spki}`).digest().readUInt32BE(0) % 1e6).padStart(6, "0");

// Where a phone's notifications go, as it registers them (POST /api/phones/push): its push service's token, and the
// key they're sealed with, which it made.
export interface PhonePush {
  provider: "apns" | "fcm";
  token: string;
  environment: "sandbox" | "production";
  topic: string;
  secret: string;
}

// A notification, as the phone opens it. The push service and the relay see only that there is one.
// - question: something an agent asks (`question`: what its buttons answer);
// - needs: a thread that stopped on you; news: a line of the bell;
// - clear: what was shown and is seen to now (`keys`).
export interface PhoneNote {
  v: 1;
  kind: "question" | "needs" | "news" | "clear";
  // Names it, for the next one about the same thing to take its place, and for `clear`.
  key: string;
  title?: string;
  subtitle?: string;
  body?: string;
  // Where a tap goes: the page's address after the #.
  hash?: string;
  // Its thread, for the phone to keep a thread's together, and to send a reply to.
  thread?: string;
  // Whether what you type under the notification can go to the thread.
  reply?: boolean;
  question?: { id: string; options: { value: string; label: string; bad?: boolean }[] };
  // What's waiting for you in all, for the app's icon.
  badge?: number;
  keys?: string[];
  at: string;
}

// Sealed with the phone's key: AES-256-GCM, bound to the phone's id. base64url of the nonce, the ciphertext, the tag.
export function sealNote(note: PhoneNote, secret: string, phone: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", Buffer.from(secret, "base64url"), iv);
  c.setAAD(Buffer.from(`agentbook-note-v1\n${phone}`));
  return Buffer.concat([iv, c.update(JSON.stringify(note), "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
}
export function openNote(sealed: string, secret: string, phone: string): PhoneNote {
  const b = Buffer.from(sealed, "base64url");
  const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(secret, "base64url"), b.subarray(0, 12));
  d.setAAD(Buffer.from(`agentbook-note-v1\n${phone}`));
  d.setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8"));
}
// The longest sealed note that fits in a push (4 KB in all, with what the relay puts around it).
export const NOTE_MAX = 3400;
