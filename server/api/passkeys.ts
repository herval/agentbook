// Passkeys: what you sign commands with, and confirm here what costs money or makes or deletes a machine (./images.ts).
//
// Your list of them here changes only with one that's on it: a sign-in alone adds none and takes none off, or whoever
// took one could put a passkey of their own on it and confirm with that. One made while you have another waits, apart
// from the list, until you sign it in (spread), here or on any device with one of yours. Lost them all: agentbook keys
// recover, on the machine this page runs on, puts one that waits on the list. The first one has nothing to be signed
// with, so it's taken as it comes.

import crypto from "node:crypto";
import { isLocalhost, pageAt } from "../../plugin/shared/hosts.ts";
import { canonical, fingerprint, isKey, pageRefusal } from "../../plugin/shared/signed.ts";
import type { PasskeyKey } from "../../plugin/shared/signed.ts";
import { PAGE_MACHINE_ID } from "../config.ts";
import type { Device } from "../relay.ts";
import { accounts, EMBEDDED, log, relay, storage } from "../core/state.ts";
import { PeerTables } from "../../plugin/shared/storage/peers.ts";
import { PhoneTables } from "../storage/phones.ts";
import { live } from "../core/services.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import type { Answer, PinBody, SignedBody } from "../core/types.ts";
import { machineName } from "../core/machines.ts";
import { deviceFor, viewerName } from "../core/refs.ts";
import { askToTake, linkedHere, needsKeys, signingOf, takesNot } from "../core/commands.ts";
import { unconfirmed } from "./images.ts";
import { terminals } from "./terminals.ts";

// A page passkeys sign on, as a machine checks it (plugin/cli/signatures.ts): https anywhere, or http at localhost.
export const PAGE_OK = /^(https:\/\/[^/\s]+|http:\/\/localhost(:\d+)?)$/;
// What a machine is to keep of yours: your passkeys' public halves, and the page and site they sign on (the page's
// own address, as it says it). Null when you have none. The machine trusts this once, as it first meets your keys.
export function pinFor(req: Req, b: PinBody) {
  const mine = accounts.passkeys(req.user.id);
  if (!mine.length) return null;
  const host = String(req.headers.host || "").replace(/:\d+$/, "");
  const origin = str(b.origin, 300) || req.headers.origin || "";
  return { keys: mine.map(({ id, alg, spki, name }) => ({ id, alg, spki, ...(name ? { name } : {}) })), origin, rp_id: str(b.rp_id, 255) || host };
}
// Signing for a machine of yours, from its row on your profile or its page: it keeps your passkeys (one that keeps
// none takes them as they come). There's no off: a machine takes what can run something only signed.
route("POST", "/api/machines/:name/signing", async (req, res, { params }) => {
  const D = deviceFor(req, params.name);
  if (!D) return fail(res, 404, "No such machine of yours.");
  const b = await readBody<PinBody & { on?: boolean }>(req);
  const s = signingOf(D);
  // Another machine of yours takes your passkeys on this page by itself, as it's asked to.
  if (linkedHere(D)) {
    if (s) return ok(res, { signs: true });
    const r = await askToTake(D, viewerName(req));
    return signingOf(D) ? ok(res, { signs: true }) : fail(res, r?.status && !r?.queued ? r.status : 409, takesNot(D, r));
  }
  if (b.on) {
    if (s) return ok(res, { signs: true });
    const pin = pinFor(req, b);
    if (!pin) return fail(res, 409, "Make a passkey first.");
    const r = (await relay.command(D, "keys.pin", { pin }, { by: viewerName(req), wait: 20e3 })) as Answer;
    if (r?.error && r.status) return fail(res, r.status, r.error);
    return ok(res, { signs: !r?.queued, ...(r?.queued ? { queued: r.queued, waiting: D.name } : {}) });
  }
  if (!s) return ok(res, { signs: false });
  fail(res, 409, `${D.name} takes what can run something only signed with your passkey, and that can't be turned off. Disconnect it to stop it taking anything.`);
});
// Machine reports identify trusted public keys by fingerprint.
const keyView = (k) => ({ id: k.id, alg: k.alg, name: k.name || null, created: k.created, removing: !!k.removing, fingerprint: fingerprint(k.spki) });
// One that waits to be signed in, with what puts it on the list without a passkey: a command, on the machine this page
// runs on (recoverPasskey in plugin/cli/commands.ts; server/admin.ts, for a server that runs on its own).
const waitingView = (k) => {
  const fp = fingerprint(k.spki);
  return { ...keyView(k), waiting: true, recover: { machine: machineName(PAGE_MACHINE_ID), command: EMBEDDED ? `agentbook keys recover primary ${fp}` : `agentbook-server passkey ${fp}` } };
};
const machinesFor = (uid: string) => accounts.devices(uid).map(d => relay.devices.get(d.id)).filter(d => d && (linkedHere(d) || signingOf(d) || needsKeys(d)));
const trustedKeys = (D: Device): string[] => (signingOf(D)?.keys || []).map(k => k.fingerprint);
// The addresses of this page a machine takes what's signed at.
const signedAt = (D: Device): string[] => {
  const s = signingOf(D);
  return s ? [s.origin, ...(s.also || [])] : [];
};
function keepers(uid: string) {
  const machines = machinesFor(uid);
  const local = machines.every(D => !signingOf(D) || signedAt(D).some(isLocalhost));
  return machines.map(D => ({
    name: D.name, keys: trustedKeys(D), online: relay.online(D), source: linkedHere(D) ? PAGE_MACHINE_ID : "primary",
    // agentbook for Mac opens this page where they say (move in mac/App/Sources/Model.swift): at this computer's own
    // address while each of them takes what's signed there.
    origin: signedAt(D).find(o => isLocalhost(o) === local) || signingOf(D)?.origin,
  }));
}
function approvalInFlight(d: Device, id: string) {
  return relay.waiting(d).some(c => {
    if (c.kind !== "keys.change" && c.kind !== "keys.pin") return false;
    const args = c.args as { change?: { envelope?: { add?: { id: string }[] } }; pin?: { keys?: { id: string }[] } };
    return (args?.change?.envelope?.add || args?.pin?.keys || []).some(k => k.id === id);
  });
}
// Your pages on other machines, each with passkeys of its own: one signs only at the address it was made at. Not one that
// opens only on its own computer.
const otherPages = () => storage.use(PeerTables).list().filter((r) => r.site && !isLocalhost(r.site)).map((r) => ({ name: r.name, url: r.site }));
// Multiple browsers can enroll at the same time. A challenge belongs to one person and can be consumed once.
const passkeyChallenges = new Map<string, { uid: string; expires: number }>();
route("GET", "/api/passkeys", (req, res) => {
  const uid = req.user.id;
  const machines = machinesFor(uid);
  const passkeys = accounts.passkeys(uid, true).filter(k => {
    if (!k.removing || machines.some(d => trustedKeys(d).includes(fingerprint(k.spki)) || approvalInFlight(d, k.id))) return true;
    accounts.removePasskey(uid, k.id);
    return false;
  });
  ok(res, { passkeys: [...passkeys.map(keyView), ...accounts.waitingPasskeys(uid).map(waitingView)], machines: keepers(uid), pages: otherPages() });
});
// Making one: a challenge for the browser, and what it should make.
route("POST", "/api/passkeys/options", (req, res) => {
  const challenge = crypto.randomBytes(32).toString("base64url");
  for (const [id, entry] of passkeyChallenges) if (entry.expires <= Date.now()) passkeyChallenges.delete(id);
  passkeyChallenges.set(challenge, { uid: req.user.id, expires: Date.now() + 5 * 60e3 });
  const u = accounts.byId(req.user.id);
  // Where passkeys are kept (iCloud, a password manager), a new one for the same site and user takes the old one's place.
  // Every computer's own page is at localhost, so there the user is this machine's.
  const own = !!PAGE_MACHINE_ID && isLocalhost(req.headers.origin);
  const id = own ? crypto.createHash("sha256").update(`${PAGE_MACHINE_ID}\n${u.id}`).digest() : Buffer.from(u.id);
  const on = own ? machineName(PAGE_MACHINE_ID) : null;
  const name = on ? `${u.username} on ${on}` : u.username;
  ok(res, { challenge, user: { id: id.toString("base64url"), name, displayName: u.display_name || u.username }, exclude: [...accounts.passkeys(req.user.id), ...accounts.waitingPasskeys(req.user.id)].map((k) => k.id) });
});
// The one the browser made: its public half, kept for the machines to pin. While you have another, it waits for that
// one to sign it in (spread), as a machine that keeps your keys already does.
route("POST", "/api/passkeys", async (req, res) => {
  const b = await readBody<{ clientDataJSON?: string; id?: string; alg?: number; spki?: string; name?: string }>(req);
  let client = null;
  try {
    client = JSON.parse(Buffer.from(String(b.clientDataJSON || ""), "base64url").toString("utf8"));
  } catch {}
  const want = passkeyChallenges.get(client?.challenge);
  if (!want || want.uid !== req.user.id || want.expires <= Date.now() || client?.type !== "webauthn.create") return fail(res, 400, "That passkey wasn't made for this page just now. Try again.");
  if (req.headers.origin && client.origin !== req.headers.origin) return fail(res, 400, "That passkey was made on another page.");
  passkeyChallenges.delete(client.challenge);
  const key = { id: str(b.id, 1400), alg: Number(b.alg), spki: str(b.spki, 2000), name: str(b.name, 80) || "A passkey" };
  if (!isKey(key)) return fail(res, 400, "agentbook takes passkeys that sign with ES256, Ed25519 or RS256.");
  const uid = req.user.id;
  const listed = accounts.passkeys(uid, true).find(k => k.id === key.id);
  const existing = listed || accounts.waitingPasskeys(uid).find(k => k.id === key.id);
  if (existing && (existing.removing || existing.alg !== key.alg || existing.spki !== key.spki)) return fail(res, 409, "This credential ID is already registered. Create a new passkey.");
  const waits = !listed && accounts.passkeys(uid).length > 0;
  if (!(waits ? accounts.addWaitingPasskey(uid, key) : accounts.addPasskey(uid, key))) return fail(res, 409, "That passkey is someone else's.");
  const fp = fingerprint(key.spki);
  const made = { ...key, created: new Date().toISOString() };
  ok(res, { passkey: waits ? waitingView(made) : keyView(made), spread: keepers(uid).filter((m) => !m.keys.includes(fp)).map((m) => m.name) });
});
route("POST", "/api/passkeys/:id/rename", async (req, res, { params }) => {
  const { name } = await readBody<{ name?: string }>(req);
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80) return fail(res, 400, "Enter a name of up to 80 characters.");
  if (!accounts.renamePasskey(req.user.id, params.id, name.trim())) return fail(res, 404, "No such passkey of yours.");
  ok(res, { name: name.trim() });
});
// A request is complete for a machine once its gate reports the requested fingerprint change.
type ChangeResult = { sent: string[]; pending: { machine: string; reason: string }[] };
async function deliver(machines: Device[], fps: string[], adding: boolean, command: (d: Device) => Promise<Answer>): Promise<ChangeResult> {
  const results = await Promise.all(machines.map(async d => {
    const answer = await command(d).catch((): Answer => ({ error: "Could not reach this machine." }));
    if (answer?.error) return { machine: d.name, reason: answer.error };
    if (answer?.queued) return { machine: d.name, reason: "Queued. Refresh when the machine is back online." };
    if (fps.some(fp => trustedKeys(d).includes(fp) !== adding)) return { machine: d.name, reason: "Waiting for the machine to confirm. Refresh to check." };
    return { machine: d.name, reason: "" };
  }));
  return { sent: results.filter(r => !r.reason).map(r => r.machine), pending: results.filter(r => r.reason) };
}
// A change to your list here, signed by a passkey on it. What's signed is the change your machines check (keys.change),
// naming no machine, so one signature does for this page and for each of them. -> what was signed ("first" with none on
// the list to sign with); null when it has answered.
type Signed = SignedBody["signed"];
export function signedHere(req: Req, res: Res, b: SignedBody, change: { add?: PasskeyKey[]; remove?: string[] }): Signed | "first" | null {
  const keys = accounts.passkeys(req.user.id);
  if (!keys.length) return "first";
  const add = (change.add || []).map(added);
  const remove = change.remove || [];
  const no = (status: number, why: string, more: object = {}) => (fail(res, status, why, more), null);
  if (!b.signed?.sig) return no(428, "Approve with a passkey you have already.", { sign: { v: 1, kind: "keys.change", add, remove, at: new Date().toISOString() }, keys: keys.map((k) => k.id) });
  const e = b.signed.envelope;
  if (e?.v !== 1 || e.kind !== "keys.change" || e.machine !== undefined || canonical(e.add) !== canonical(add) || canonical(e.remove) !== canonical(remove)) return no(409, "The signed change does not match this request. Try again.");
  const why = unconfirmed(req, b.signed, keys);
  return why ? no(403, why) : b.signed;
}
const added = ({ id, alg, spki, name }: PasskeyKey) => ({ id, alg, spki, ...(name ? { name } : {}) });
// A signed change, of a key or a few, to each of `machines` that keeps the passkey that signed it.
const carry = (req: Req, machines: Device[], keys: PasskeyKey[], adding: boolean, signed: Signed) => {
  const signer = accounts.passkeys(req.user.id, true).find((k) => k.id === signed.sig.key);
  return deliver(machines, keys.map((k) => fingerprint(k.spki)), adding, async d => {
    if (!signer || !trustedKeys(d).includes(fingerprint(signer.spki))) return { error: "Approve with a passkey this machine trusts." };
    // A queued addition could restore a key after its owner removed it on this page.
    if (adding && !relay.online(d)) return { error: "Offline. Retry approval when this machine is back online." };
    return relay.command(d, "keys.change", { change: signed }, { by: viewerName(req), wait: 15e3 });
  });
};
// A passkey signedHere put on the list, to your machines that keep your passkeys already.
export async function bring(req: Req, key: PasskeyKey, signed: Signed | "first"): Promise<ChangeResult> {
  const fp = fingerprint(key.spki);
  const machines = machinesFor(req.user.id).filter(d => trustedKeys(d).length && !trustedKeys(d).includes(fp));
  if (signed !== "first") return carry(req, machines, [key], true, signed);
  return { sent: [], pending: machines.map(d => ({ machine: d.name, reason: "Approve with a passkey this machine trusts." })) };
}
// On the machine this page runs on, its person puts one that waits on the list with no passkey (agentbook keys recover):
// whoever runs commands there has this page's data anyway. -> its name, or null when none with that fingerprint waits.
export function approvePasskey(fp: string): { name: string } | null {
  const found = accounts.waitingPasskeys().filter((k) => fingerprint(k.spki) === fp);
  if (found.length !== 1) return null;
  const [key] = found;
  accounts.addPasskey(key.user_id, key);
  log(`passkeys: ${key.name || "a passkey"} (${fp}) approved on this machine`);
  live.check();
  return { name: key.name || "your passkey" };
}

type Key = ReturnType<typeof accounts.passkeys>[number];
// Keys of theirs added to `machines`, or taken off them, with one signature for them all.
async function signedChange(req: Req, res: Res, machines: Device[], keys: Key[], adding: boolean, b: SignedBody & { machine?: string }) {
  const ids = keys.map(k => k.id);
  const fps = keys.map(k => fingerprint(k.spki));
  const add = adding ? keys.map(added) : [];
  const remove = adding ? [] : ids;
  const changes = machines.filter(d => fps.some(fp => trustedKeys(d).includes(fp) !== adding));
  if (!changes.length) return { sent: machines.map(d => d.name), pending: [] };
  const mine = accounts.passkeys(req.user.id, !adding).filter(k => !k.removing || ids.includes(k.id));
  const target = adding && b.machine ? signingOf(changes[0])?.machine : undefined;
  const signers = mine.filter(k => (!adding || !ids.includes(k.id)) && changes.some(d => trustedKeys(d).includes(fingerprint(k.spki))));
  if (!signers.length) return void fail(res, 409, "No registered passkey can approve this change. Open Settings → Passkeys and recover a key on the machine.");
  if (!b.signed) return void fail(res, 428, "Approve with a passkey the machine already trusts.", {
    sign: { v: 1, kind: "keys.change", ...(target ? { machine: target } : {}), add, remove, at: new Date().toISOString() }, keys: signers.map(k => k.id), ...(changes.length === 1 ? { signs_for: changes[0].name } : {}),
  });
  const { envelope, sig } = b.signed;
  const signer = signers.find(k => k.id === sig?.key);
  if (!signer || envelope?.kind !== "keys.change" || envelope.machine !== target || canonical(envelope.add) !== canonical(add) || canonical(envelope.remove) !== canonical(remove)) {
    return void fail(res, 409, "The signed change does not match this request. Try again.");
  }
  if (!adding) {
    if (envelope.v !== 1 || !Number.isFinite(Date.parse(envelope.at)) || Math.abs(Date.now() - Date.parse(envelope.at)) > 5 * 60e3) return void fail(res, 409, "Removal approval expired. Try again.");
    // With an offline machine the page must authenticate the removal before recording it.
    const valid = changes.some(d => {
      const site = signingOf(d);
      return site?.origin && trustedKeys(d).includes(fingerprint(signer.spki)) && !pageRefusal(envelope, sig, { keys: [signer], origin: site.origin, rpId: site.rp_id || pageAt(site.origin).rp_id, also: (site.also || []).map(pageAt) });
    });
    if (!valid) return void fail(res, 403, "Could not verify the passkey that approved this removal.");
    for (const id of ids) accounts.markRemoving(req.user.id, id);
  }
  return carry(req, changes, keys, adding, { envelope, sig });
}
// Signed in: one that waits joins your list here and goes to your machines; one on the list goes to those that don't
// keep it yet, or to `machine`.
route("POST", "/api/passkeys/:id/spread", async (req, res, { params }) => {
  const b = await readBody<SignedBody & { machine?: string }>(req);
  const waits = accounts.waitingPasskeys(req.user.id).find(k => k.id === params.id);
  if (waits) {
    const signed = signedHere(req, res, b, { add: [waits] });
    if (!signed) return;
    accounts.addPasskey(req.user.id, waits);
    log(`passkeys: ${waits.name || "a passkey"} (${fingerprint(waits.spki)}) ${signed === "first" ? "added" : "signed in"}`);
    return ok(res, await bring(req, waits, signed));
  }
  const key = accounts.passkeys(req.user.id).find(k => k.id === params.id);
  if (!key) return fail(res, 404, "No such passkey of yours.");
  const machines = machinesFor(req.user.id).filter(d => b.machine === undefined || b.machine === d.name);
  if (b.machine !== undefined && !machines.length) return fail(res, 404, "No such machine of yours.");
  const result = await signedChange(req, res, machines, [key], true, b);
  if (result) ok(res, result);
});
route("POST", "/api/passkeys/:id/remove", async (req, res, { params }) => {
  const b = await readBody<SignedBody>(req);
  // One that waits signs nothing yet, so taking it off changes nothing.
  if (accounts.removeWaitingPasskey(req.user.id, params.id)) return ok(res, { removed: true, sent: [], pending: [] });
  const key = accounts.passkeys(req.user.id, true).find(k => k.id === params.id);
  if (!key) return fail(res, 404, "No such passkey of yours.");
  await takeOff(req, res, [key], b);
});
// A few at once, with one signature: the keys of the phones that Sign out everywhere else removed (./people.ts).
route("POST", "/api/passkeys/remove", async (req, res) => {
  const b = await readBody<SignedBody & { ids?: string[] }>(req);
  const keys = accounts.passkeys(req.user.id, true).filter(k => Array.isArray(b.ids) && b.ids.includes(k.id));
  if (!keys.length) return fail(res, 404, "No such passkey of yours.");
  await takeOff(req, res, keys, b);
});
async function takeOff(req: Req, res: Res, keys: Key[], b: SignedBody) {
  const ids = keys.map(k => k.id);
  const fps = keys.map(k => fingerprint(k.spki));
  const all = machinesFor(req.user.id);
  const approving = all.filter(d => ids.some(id => approvalInFlight(d, id)));
  if (approving.length) return fail(res, 409, `An approval is still awaiting confirmation on ${approving.map(d => d.name).join(", ")}. Retry removal once it returns.`);
  const machines = all.filter(d => fps.some(fp => trustedKeys(d).includes(fp)));
  const primary = machines.filter(d => !linkedHere(d));
  const alternatives = new Set(accounts.passkeys(req.user.id).filter(k => !ids.includes(k.id)).map(k => fingerprint(k.spki)));
  const alone = primary.filter(d => !trustedKeys(d).some(f => alternatives.has(f))).map(d => d.name);
  if (alone.length) return fail(res, 409, `${alone.join(", ")} ${alone.length === 1 ? "keeps" : "keep"} only ${ids.length === 1 ? "this passkey" : "these passkeys"}. Approve another passkey there first.`);
  // With no machine of this page's own to check who takes it off, this page does: once, as what's left is telling your
  // other machines.
  if (!primary.length && keys.some(k => !k.removing)) {
    if (!signedHere(req, res, b, { remove: ids })) return;
    for (const id of ids) accounts.markRemoving(req.user.id, id);
  }
  const result = await signedChange(req, res, primary, keys, false, b);
  if (!result) return;
  // A phone's key (./phones.ts): the phone is off with it.
  const tables = storage.use(PhoneTables);
  for (const phone of ids.map(id => tables.byKey(id))) {
    if (!phone) continue;
    accounts.endSessionHashed(phone.session);
    tables.remove(phone.id);
    live.check();
    terminals.check();
  }
  // A linked page may take access away even when the person lost the old passkey.
  const linked = await deliver(machines.filter(linkedHere), fps, false, d => relay.command(d, "keys.vouch", { forget: ids }, { by: viewerName(req), wait: 15e3 }));
  const pending = [...result.pending, ...linked.pending];
  if (!pending.length) for (const id of ids) accounts.removePasskey(req.user.id, id);
  ok(res, { removed: !pending.length, sent: [...result.sent, ...linked.sent], pending });
}
