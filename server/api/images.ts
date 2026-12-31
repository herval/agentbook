import crypto from "node:crypto";
import fs from "node:fs";
import { bundle, ticketOf } from "../cli-bundle.ts";
import type { KeptPasskeys } from "../../plugin/shared/connected-apps/process.ts";
import { digestOf, pageRefusal } from "../../plugin/shared/signed.ts";
import type { PasskeyKey } from "../../plugin/shared/signed.ts";
import { accounts, relay, state } from "../core/state.ts";
import { PAGE_MACHINE_ID, PUBLIC_ORIGIN } from "../config.ts";
import { fail, ok, readBody, route, send, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import type { SignedBody } from "../core/types.ts";
import { machineName } from "../core/machines.ts";
import { isOwner } from "../core/refs.ts";
import { connectors, images } from "../core/services.ts";
import { connectorsMine } from "./connectors.ts";

// A command's shape. The apps (SignRequest.swift, desktop/src/keys.rs) sign a command they don't know once they've asked
// their person, and refuse anything else they don't know, so a new kind works in one installed before it.
const asCommand = () => ({ machine: machineName(PAGE_MACHINE_ID) || "", cid: crypto.randomUUID(), args: {}, expires: new Date(Date.now() + 5 * 60e3).toISOString() });

// What spends your money on boat, or makes or deletes a machine, you confirm with a passkey when you have one:
// a session cookie alone doesn't do it. Unsigned, it's answered with what to sign
// (428, as a machine's signed commands are: the page signs it and sends it again): { v: 1, kind, user, ...more, ...about, at }.
// It holds on this page, within five minutes, once. -> true when it's confirmed; else it has answered.
// `kept`: the passkeys that count, and the page and site they sign on, when that isn't this page's own list and
// whichever page the request says it's from (./connected-apps.ts). `more`: what else is signed, which this doesn't look
// at: a command's shape, or {} for what the apps are to refuse.
const confirmedOnce = new Set();
export function confirmed(req: Req, res: Res, b: SignedBody, kind: string, about: Record<string, unknown> = {}, kept: KeptPasskeys | null = null, more: Record<string, unknown> = asCommand()) {
  const keys = kept?.keys || accounts.passkeys(req.user.id);
  if (!keys.length) return true;
  const e = b.signed?.envelope;
  if (!e || typeof e !== "object" || !b.signed.sig) return void send(res, 428, { error: "Confirm with your passkey.", sign: { v: 1, kind, user: req.user.username, ...more, ...about, at: new Date().toISOString() }, keys: keys.map((k) => k.id) });
  if (e.kind !== kind || e.user !== req.user.username || Object.entries(about).some(([k, v]) => e[k] !== v)) return void fail(res, 403, "What your passkey signed isn't this.");
  const why = unconfirmed(req, b.signed, keys, kept);
  if (why) return void fail(res, 403, why);
  return true;
}
// Why what a passkey signed on this page confirms nothing, or null when it does, once: it's from the last five minutes,
// wasn't used before, and one of `keys` signed it.
export function unconfirmed(req: Req, { envelope: e, sig }: SignedBody["signed"], keys: PasskeyKey[], kept: KeptPasskeys | null = null): string | null {
  if (!(Math.abs(Date.now() - Date.parse(e.at)) < 5 * 60e3)) return "That confirmation is too old. Confirm again.";
  const digest = digestOf(e);
  if (confirmedOnce.has(digest)) return "That confirmation was used already. Confirm again.";
  const why = pageRefusal(e, sig, { keys, origin: kept?.origin ?? String(req.headers.origin || PUBLIC_ORIGIN), rpId: kept?.rpId ?? String(req.headers.host || "").replace(/:\d+$/, ""), also: kept?.also });
  if (why) return `Not confirmed with your passkey: ${why}.`;
  confirmedOnce.add(digest);
  setTimeout(() => confirmedOnce.delete(digest), 6 * 60e3).unref();
  return null;
}
// Your images, what there is to pick, and your boat connectors to build them with.
route("GET", "/api/images", (req, res) => connectorsMine(req, res) && ok(res, { images: images.mine(req.user.id), ...images.catalog(), boat: connectors.ofKind(req.user.id, "boat"), signs: accounts.passkeys(req.user.id).length > 0 }));
// Make one, or change one's draft ({ id }).
route("POST", "/api/images", async (req, res) => {
  if (!connectorsMine(req, res)) return;
  const b = await readBody<{ id?: string; name?: string; connector?: string; def?: unknown }>(req);
  try {
    ok(res, images.save(req.user.id, { id: b.id ? str(b.id, 80) : null, name: b.name === undefined ? undefined : str(b.name, 60), connector: b.connector ? str(b.connector, 100) : null, def: b.def && typeof b.def === "object" ? b.def : undefined }));
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});
// Build its draft: its next version, on a builder sandbox on your boat account.
route("POST", "/api/images/:id/build", async (req, res, { params }) => {
  if (!connectorsMine(req, res)) return;
  const b = await readBody<SignedBody>(req);
  if (!confirmed(req, res, b, "image.build", { image: params.id })) return;
  try {
    ok(res, { image: await images.build(req.user.id, params.id) });
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});
route("POST", "/api/images/:id/delete", async (req, res, { params }) => {
  if (!connectorsMine(req, res)) return;
  const b = await readBody<SignedBody>(req);
  if (!confirmed(req, res, b, "image.delete", { image: params.id })) return;
  const used = [...relay.devices.values()].filter((D) => state.machine_cloud?.[D.id]?.image === params.id && isOwner(req, D));
  try {
    await images.remove(req.user.id, params.id);
    ok(res, { machines: used.map((D) => D.name) });
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});
// What a build's script printed, whole.
route("GET", "/api/images/:id/builds/:v/log", (req, res, { params }) => {
  if (!connectorsMine(req, res)) return;
  const text = images.log(req.user.id, params.id, Number(params.v));
  if (text == null) return fail(res, 404, "No such build of yours.");
  ok(res, { log: text });
});
// agentbook-cli and the plugin, for a build's or a new machine's script: with its ticket, for an hour.
route("GET", "/api/cli/bundle", (req, res, { query }) => {
  const t = ticketOf(query.get("t"));
  const b = t && bundle();
  if (!b) return fail(res, 404, "No such download, or it ran out.");
  res.writeHead(200, { "content-type": "application/gzip", "content-length": b.size, "cache-control": "no-store" });
  fs.createReadStream(b.file).pipe(res);
});
// Who git is on GitHub while a build clones its repos: the build's owner, with their GitHub connector's token, in
// the lines git's credential helpers speak. Only with the build's ticket, and only while it lasts.
route("GET", "/api/cli/git", (req, res, { query }) => {
  const t = ticketOf(query.get("t"));
  const token = t?.git ? connectors.keyFor(t.uid, "github") : null;
  if (!token) return fail(res, 404, "No GitHub sign-in for this.");
  res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
  res.end(`username=x-access-token\npassword=${token}\n`);
});
