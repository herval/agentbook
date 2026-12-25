// Commands to a machine and reads of what it has: signed with its owner's passkey when it says they must be.

import crypto from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pageAt } from "../../plugin/shared/hosts.ts";
import { envelope, fingerprint, needsSignature, SIGNED_KINDS } from "../../plugin/shared/signed.ts";
import type { Device, GateSite } from "../relay.ts";
import type { PasskeySignature } from "../../plugin/shared/types.ts";
import { accounts, relay, storage } from "./state.ts";
import { PAGE_MACHINE_ID, pageAts } from "../config.ts";
import { PeerTables } from "../../plugin/shared/storage/peers.ts";
import { fail, ok, readBody } from "./http.ts";
import type { Req, Res, Viewer } from "./http.ts";
import type { Answer, Envelope, ReadAnswer, SignedBody } from "./types.ts";
import { isOwner, viewerName } from "./refs.ts";

// Another machine of its person's, linked to this one (linked: server/mesh.ts): it checks what comes from this page as
// from elsewhere, against the keys it took for this page when you OK'd it on that machine's own page (keys.vouch).
export const linkedHere = (D: Device) => !!storage.use(PeerTables).get(D.name);
// Whether this page's own machine is a spoke (design/hubs-and-spokes.md): then this page keeps no other machine's
// threads, and takes none from them. Said by api/mesh.ts, which knows its machine's hubs.
let spoke: () => boolean = () => false;
export const isSpokePage = (): boolean => spoke();
export const sayIfSpoke = (f: () => boolean) => void (spoke = f);
// What a person sends an agent of theirs puts it on what that names (api/agents-on.ts's toldIn, said by main.ts).
let told: (req: Viewer, D: Device, kind: string, args: Record<string, unknown>) => void = () => {};
export const sayTold = (f: typeof told) => void (told = f);
// This page among the ones another machine of yours takes what's signed on (`sites`, its gate's summary): the one of this
// page's machine, or null until it has that at every address this page has now (keys.fetch has it look again). One from
// before those said their machine goes by the address.
export function siteHere(sites: GateSite[] | undefined): GateSite | null {
  const ats = pageAts().map((a) => a.origin);
  const list = Array.isArray(sites) ? sites : [];
  const site = list.find((x) => x.machine && x.machine === PAGE_MACHINE_ID);
  if (site) return ats.every((o) => o === site.origin || site.also?.includes(o)) ? site : null;
  return list.find((x) => !x.machine && ats.includes(x.origin)) || null;
}
// A machine of yours that keeps your passkeys says so in its gate's summary: its id for what's signed for it, the
// page its keys sign on, and the kinds it takes only signed. Null for one that keeps none. Another machine of yours
// linked to this one: the keys it took for this page, or null until it took any.
export const signingOf = (D: Device) => {
  const s = relay.infoOf(D)?.machine?.gate?.signed;
  if (!s || typeof s.machine !== "string") return null;
  if (linkedHere(D)) {
    const site = siteHere(s.sites);
    return site ? { ...s, ...pageAt(site.origin), also: site.also, keys: site.keys } : null;
  }
  return Array.isArray(s.keys) && s.keys.length ? s : null;
};
// A machine whose server is elsewhere that keeps no passkeys yet (connected before signing was a must, or its keys
// taken off on it): its gate says so, and takes nothing that can run something until it keeps its owner's. One whose
// server is itself (agentbook up) takes commands unsigned, as does an agentbook-cli from before it said either way.
export const needsKeys = (D: Device) => !signingOf(D) && relay.infoOf(D)?.machine?.gate?.server_here === false;
// A machine that runs only what its person signs with their passkey, which nothing an agent sends is.
export const signedOnly = (D: Device): boolean => !!signingOf(D) || linkedHere(D) || needsKeys(D);
// Whether what an agent on it asks of its other threads there goes in: its own server is on it, and it takes that
// server's commands unsigned. So a thread there can be on Admin (shared/admin.ts), turned on from any page of its
// person's: one on another machine of theirs has them sign that, as any mode above Ask.
export const runsItself = (D: Device): boolean => {
  const g = relay.infoOf(D)?.machine?.gate;
  return linkedHere(D) ? g?.server_here === true && !g.signed?.keys?.length : !signingOf(D) && !needsKeys(D);
};
// The passkeys that may sign for a person, for the page to offer (and only those).
export const keysOf = (uid: string) => accounts.passkeys(uid).map((k) => k.id);
// How long a browser's key its passkey signed may sign for D, in hours, when D takes one now:
// 0 when the passkey signs it itself, as D takes no
// browser's key, or is off (what waits for it is checked once it's back, maybe after the browser's key ran out).
const sessionsOf = (D: Device) => {
  const h = signingOf(D)?.sessions;
  return relay.online(D) && Number.isFinite(h) && h > 0 ? Math.min(h, 24) : 0;
};
// What a 428 tells the page to sign for D, and with what.
export function toSignFor(req: Viewer, D: Device, need: Envelope) {
  const trusted = (signingOf(D)?.keys || []).map(k => k.fingerprint);
  const keys = isOwner(req, D) ? accounts.passkeys(req.user.id).filter(k => trusted.includes(fingerprint(k.spki))).map(k => k.id) : keysOf(req.user.id);
  return { sign: need, keys, signs_for: D.name, ...(sessionsOf(D) ? { session: sessionsOf(D) } : {}) };
}
// A command for D as its owner's passkey should sign it, or null when D takes it unsigned.
export function toSign(D: Device, kind: string, args: Record<string, unknown>, by: string | null, wait: number): Envelope | null {
  const s = signingOf(D);
  if (!s || !needsSignature({ kind, args }, Array.isArray(s.kinds) ? s.kinds : SIGNED_KINDS)) return null;
  const fitted = relay.fit(D, kind, args);
  args = ("args" in fitted && fitted.args) || args; // signed as it'll take it: one it can't is refused where it's sent
  const now = Date.now();
  return { v: 1, machine: s.machine, cid: `s${crypto.randomBytes(12).toString("base64url")}`, kind, args, by, at: new Date(now).toISOString(), expires: new Date(now + relay.lifetimeOf(kind, wait)).toISOString() };
}
// The signed command a request carries for D, checked for what it says (D checks the signature itself): its
// { envelope, sig }, or { error }.
export function signedFrom(body: SignedBody, D: Device, kind: string | null, by: string | null): { envelope: Envelope; sig: PasskeySignature } | { error: string } {
  const x = body?.signed;
  const e = x?.envelope;
  const s = signingOf(D);
  if (!e || typeof e !== "object" || !x.sig || typeof x.sig !== "object") return { error: "That isn't a signed command." };
  if (!s || e.machine !== s.machine) return { error: `That's signed for another machine than ${D.name}.` };
  if (e.v !== 1 || (kind && e.kind !== kind)) return { error: "That's signed for something else." };
  if (e.by !== by) return { error: "That's signed as someone else." };
  if (typeof e.cid !== "string" || !/^s[\w-]{8,40}$/.test(e.cid)) return { error: "That signed command has no id of its own." };
  if (!(Date.parse(e.expires) > Date.now()) || !(Date.parse(e.expires) - Date.parse(e.at) <= relay.lifetimeOf(e.kind) + 5 * 60e3)) return { error: "That signed command has expired. Try again." };
  return { envelope: envelope(e), sig: x.sig };
}
// Has a linked machine take your passkeys on this page now (keys.fetch, plugin/cli/page-keys.ts). -> its answer, once
// what it keeps of them is here too, for signingOf: its gate's summary goes up beside the answer, and can come seconds
// after it, as when that machine has just started.
export async function askToTake(D: Device, by: string | null): Promise<Answer> {
  const r = (await relay.command(D, "keys.fetch", {}, { by, wait: 15e3 })) as Answer & { keys?: number };
  for (let i = 0; i < 50 && r?.keys > 0 && !signingOf(D); i++) await sleep(100);
  return r;
}
// Why a linked machine doesn't take what you sign on this page yet, from its answer to askToTake.
export function takesNot(D: Device, r: Answer | null): string {
  if (r?.queued) return `${D.name} is offline.`;
  // An agentbook from before 0.8.3 keeps one page at an address, and one from before keys.fetch takes none by itself.
  const old = relay.infoOf(D)?.machine?.gate?.signed?.sites?.some((x) => x.machine === undefined);
  if (/isn't a command/.test(String(r?.error)) || (old && !r?.error)) return `Update agentbook on ${D.name}: the version there takes nothing you sign on this page.`;
  return r?.error || `${D.name} hasn't taken your passkeys on this page yet. Try again in a moment.`;
}
// Before steering D with what needs its owner's passkey: null when D takes it unsigned (send it as before), the
// signed command to send, or false once it answered itself, with 428 and what to sign (the page signs it and sends
// the same request again, with it) or why the signature it came with won't do.
export async function signedOr428(req: Req, res: Res, D: Device, kind: string, args: Record<string, unknown>, { wait = 20e3 } = {}) {
  const by = viewerName(req);
  const fitted = relay.fit(D, kind, args);
  if ("error" in fitted) {
    fail(res, 426, fitted.error);
    return false;
  }
  let need = toSign(D, kind, args, by, wait);
  // Another machine of yours takes your passkeys on this page by itself, as it links or as it's asked here: then it takes
  // what they sign here.
  if (!need && linkedHere(D) && needsSignature({ kind, args }, SIGNED_KINDS)) {
    const r = await askToTake(D, by);
    need = toSign(D, kind, args, by, wait);
    if (!need) {
      fail(res, r?.queued ? 409 : r?.status || 409, takesNot(D, r), keysOf(req.user.id).length ? {} : { needs_passkey: D.name });
      return false;
    }
  }
  // One whose server is elsewhere that keeps none of your keys yet takes it from nobody (its gate refuses it).
  if (!need && needsKeys(D) && needsSignature({ kind, args }, SIGNED_KINDS)) {
    fail(res, 409, `${D.name} takes this only signed with your passkey, and keeps none of yours yet: turn on Signing for it in Machines, on your profile.`, { needs_keys: D.name, ...(keysOf(req.user.id).length ? {} : { needs_passkey: D.name }) });
    return false;
  }
  if (!need) return null;
  const b = await readBody<SignedBody>(req).catch((): SignedBody => ({}));
  if (!b?.signed) {
    fail(res, 428, `${D.name} takes this only signed with your passkey.`, toSignFor(req, D, need));
    return false;
  }
  const signed = signedFrom(b, D, kind, by);
  if ("error" in signed) {
    fail(res, 400, signed.error);
    return false;
  }
  return signed;
}

// A machine's answer to a command for the page: what it said, or that it waits for the machine. One that needs its
// owner's passkey goes signed (signedOr428).
// `after`: what to do once it went, or waits for its machine, with what the page is answered.
// `sending`: what to keep before it goes, with the args it goes with. A signed one goes with the args of the request
// that was asked to sign it (its launch id, say), not this request's, so what's kept by them is kept here.
export async function steer(req: Req, res: Res, D: Device, kind: string, args: Record<string, unknown>, { wait = 20e3, done = (r: Answer): object => r, after = null, sending = null }: { wait?: number; done?: (r: Answer) => object; after?: ((out: object) => void) | null; sending?: ((args: Record<string, unknown>) => void) | null } = {}) {
  const inactive = relay.startError(D, kind, args);
  if (inactive) return fail(res, inactive.status, inactive.error);
  const signed = await signedOr428(req, res, D, kind, args, { wait });
  if (signed === false) return;
  // What of it they wrote (`own`) is this request's to say: a machine too old to take that has it left out of what's signed.
  const { own } = args;
  if (signed) args = signed.envelope.args;
  told(req, D, kind, { ...args, ...(own === undefined ? {} : { own }) });
  sending?.(args);
  const r = (await relay.command(D, kind, args, { by: viewerName(req), wait, signed })) as Answer;
  // A start that waits keeps its id, so its task follows it, and it shows on the feed meanwhile.
  if (r?.queued) {
    const out = { ok: true, queued: r.queued, waiting: D.name, offline: !!r.offline, ...(typeof args.lid === "string" && args.lid ? { lid: relay.idOf(D, args.lid) } : {}) };
    after?.(out);
    return ok(res, out);
  }
  // A failure says its status; an answer can carry an error that isn't one (a terminal that couldn't open).
  if (r?.error && r.status) return fail(res, r.status, r.error, { ...(r.cmd ? { cmd: r.cmd } : {}), ...(r.force ? { force: true } : {}), ...(typeof r.lid === "string" ? { lid: relay.idOf(D, r.lid) } : {}) });
  const out = { ok: true, ...done(r || {}) };
  after?.(out);
  ok(res, out);
}

// Check before a start's bookkeeping or signature request. The relay checks the final command again.
export function canStart(res: Res, D: Device, agent: string): boolean {
  const inactive = relay.startError(D, "post.start", { agent });
  if (inactive) fail(res, inactive.status, inactive.error);
  return !inactive;
}
// What a machine knows only it can say: its answer, or the last one with when it was read while it's off.
// `T`: what the machine answers this read.
export async function readOf<T extends Answer = Answer>(res: Res, D: Device, kind: string, args: Record<string, unknown>, { as = (d: T): object => d }: { as?: (d: T) => object } = {}) {
  const r = (await relay.read(D, kind, args)) as ReadAnswer<T>;
  if (r.error) return fail(res, r.status || 502, r.error, r.offline ? { offline: true } : {});
  const d = r.data;
  if (d?.error && d.status) return fail(res, d.status, d.error, d.cmd ? { cmd: d.cmd } : {});
  ok(res, { ...as(d), ...(r.cached && r.offline ? { as_of: r.fetched, offline: true } : {}) });
}
