// Signed commands: what the page has the person's passkey sign, and what a machine
// checks. For every side but the page (which keeps its own copy of `canonical`): the server proposes what to sign
// and relays it as it is, and the CLI checks it (plugin/cli/signatures.ts) before its gate does anything else.
//
// A passkey signs three kinds of things, each as canonical JSON whose SHA-256 is its challenge:
// - a command, for one machine: its ENVELOPE fields;
// - routine.ok, OK'ing a routine's version: { v: 1, kind: "routine.ok", rid, version, name, use, hash, check?, root?, pages?, docs?, machine?, agent?, post? },
//   which every run of it carries (`hash`: of routineRunnable);
// - keys.change, adding or taking off a key: { v: 1, kind: "keys.change", add, remove, at }, for every machine of theirs.
// - keys.vouch, taking what's signed on another page of theirs, as they link another machine:
//   { v: 1, kind: "keys.vouch", machine, name, site: { machine, origin, rp_id, also, keys }, at }, for one machine
//   (`site.machine`: the id, on the relay, of the machine whose page it is).
// - mesh.hubs, which of their machines are hubs: { v: 1, kind: "mesh.hubs", hubs: [relay ids], at }, for every machine
//   of theirs at once (design/hubs-and-spokes.md). Each machine sends its threads to those and to no other.

import { sha256Bytes } from "./hash.ts";
import crypto from "node:crypto";
import type { PageAt } from "./hosts.ts";
import { reachesNothing } from "./routines.ts";
import type { Iso, PasskeySignature, RoutineReach } from "./types.ts";

// A passkey as a machine keeps it: its id, its algorithm (COSE: -7 ES256, -8 Ed25519, -257 RS256) and its public key
// (SPKI), base64url.
export interface PasskeyKey {
  id: string;
  alg: number;
  spki: string;
  name?: string;
}
// A command as the server relays it, as far as what's signed of it goes.
export interface SignedCommand {
  v?: number;
  machine?: string;
  cid?: string;
  kind?: string;
  args?: Record<string, unknown> & { skip?: unknown; archived?: unknown; value?: unknown; file?: unknown; reach?: Partial<RoutineReach> | null };
  by?: string | null;
  at?: Iso;
  expires?: Iso;
}

// The kinds a machine takes only when they're signed, once it keeps its owner's keys (gate.json can say otherwise):
// each can run something, lose work, tell an agent something as its owner, or read what they keep elsewhere (ChatGPT).
export const SIGNED_KINDS = ["post.start", "post.pipeline", "post.deliver", "post.side", "post.answer", "post.agent_answer", "post.mode", "post.goal", "post.goal_news", "post.notify", "folder.trust", "claude.full", "folder.restore", "workspace.clone", "wip.discard", "wip.clean", "cloud.pull", "post.apply", "post.run", "post.mcp_app", "page_routine.run", "routine.do", "openclaw.pair", "remote.connect", "bot.add", "bot.change", "bot.tell", "bot.address", "term.open", "term.lease", "claude.login", "cloud.setup", "seat.secret", "cli.update", "cli.alpha", "agent.create", "agent.dismiss", "agent.fallbacks", "runtime.install", "runtime.update", "runtime.channel", "runtime.configure", "runtime.login", "acp.install", "acp.configure", "acp.update", "history.pick", "chatgpt.list", "chatgpt.page", "chatgpt.site"];

// Which of your machines are hubs, as your passkey signed it (mesh.hubs): their ids on the relay, sorted, and when.
// Every machine sends its threads, and every page its records, to these and to no other machine (a spoke gets only
// what's its own). `sig` is left out only where a machine that keeps no passkeys takes its own page's word.
export interface HubsEnvelope {
  v: 1;
  kind: "mesh.hubs";
  hubs: string[];
  at: Iso;
  // The hub you picked as primary (design/primary-hub.md): it runs your contacts connection, your connectors' syncs and
  // the background reads of your pull requests. A list from before there was a primary has none.
  primary?: string;
}
export interface HubList {
  envelope: HubsEnvelope;
  sig?: PasskeySignature;
}
// The most machines a list names, and the longest id.
export const HUBS_MAX = 200;
// Whether `e` is a list of hubs as one is signed: ids, each once, sorted (so the same list is the same bytes on every
// page), and a date.
export const isHubsEnvelope = (e: unknown): e is HubsEnvelope => {
  const x = e as Partial<HubsEnvelope> | null;
  if (!x || typeof x !== "object" || x.v !== 1 || x.kind !== "mesh.hubs" || typeof x.at !== "string" || !Number.isFinite(Date.parse(x.at))) return false;
  if (!Array.isArray(x.hubs) || x.hubs.length > HUBS_MAX || !x.hubs.every((h) => typeof h === "string" && !!h && h.length <= 120)) return false;
  if (x.primary !== undefined && (typeof x.primary !== "string" || !x.hubs.includes(x.primary))) return false;
  return x.hubs.every((h, i) => i === 0 || x.hubs[i - 1] < h);
};
// A list of hubs to sign, from ids in any order, and the one that's primary (none: left out).
export const hubsEnvelope = (hubs: string[], at: Iso = new Date().toISOString(), primary: string | null = null): HubsEnvelope => ({ v: 1, kind: "mesh.hubs", hubs: [...new Set(hubs)].sort(), at, ...(primary ? { primary } : {}) });
// The page a passkey's signature was made on, as its client data says, or null.
export function signedOrigin(sig: Partial<PasskeySignature> | null | undefined): string | null {
  try {
    const o = JSON.parse(Buffer.from(String(sig?.clientDataJSON || ""), "base64url").toString("utf8"))?.origin;
    return typeof o === "string" ? o : null;
  } catch {
    return null;
  }
}

// What's signed of a command: these fields and nothing else, so what a server adds to one can't change what's checked.
export const ENVELOPE = ["v", "machine", "cid", "kind", "args", "by", "at", "expires"];
export const envelope = (c: SignedCommand | null | undefined): Partial<SignedCommand> => Object.fromEntries(ENVELOPE.filter((k) => c?.[k] !== undefined).map((k) => [k, c[k]]));

// JSON with its keys sorted at every level and no spaces, so the page and the machine sign and check the same
// bytes (RFC 8785, for what JSON.stringify writes).
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonical(x))).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
// The SHA-256 of a value's canonical JSON, base64url: a challenge, or a routine version's hash.
export const digestOf = (v: unknown): string => crypto.createHash("sha256").update(canonical(v)).digest("base64url");
// A passkey as a machine keeps it: its id, its algorithm (ES256, Ed25519 or RS256) and its public key (SPKI), base64url.
export const isKey = (k: Partial<PasskeyKey> | null | undefined): k is PasskeyKey => !!k && typeof k.id === "string" && !!k.id && k.id.length <= 1400 && [-7, -8, -257].includes(k.alg) && typeof k.spki === "string" && !!k.spki && k.spki.length <= 2000;
// A key's short name, for people to compare across machines and the page: the start of its hash.
export const fingerprint = (spki: string | null | undefined): string => crypto.createHash("sha256").update(Buffer.from(String(spki || ""), "base64url")).digest("base64url").slice(0, 12);

// What a routine version's OK covers of how it runs: a code routine's code and what it may reach; an agent
// routine's prompt. From the version (the server) or from a run's fields (the machine), alike.
// `x`: a version, or a run's fields.
// A watcher's check runs as a code routine's code does, and its OK carries its hash as `check` (RoutineOkEnvelope).
export function routineRunnable(x: {
  code?: unknown; reach?: RoutineReach | null; prompt?: unknown; flow?: unknown;
  worktree?: boolean; mode?: string; model?: string | null; effort?: string;
}) {
  // Preserve existing grants byte for byte. Any new access or checkout choice is part
  // of the signed version. A graph covers the actual machine, root and all picks.
  if (x.flow) return { flow: x.flow };
  const place = x.worktree ? { worktree: true } : {};
  if (x.code != null) return { code: String(x.code), reach: x.reach || { tools: [], commands: [] }, ...place };
  return { prompt: String(x.prompt || ""), ...place, ...(x.mode || x.effort ? { mode: x.mode || "", effort: x.effort || "", model: x.model || "" } : {}) };
}

// A prompt a machine has on record as its own agent's (gate.ts), as it tells its server when an agent writes a routine:
// its hash (routineRunnable), the folders it takes a run of it in, whether the thread writing now is the one that wrote
// it, where it may go too, and whether it may start a thread of its own (not one written in a thread that asks).
export interface WrotePrompt {
  hash: string;
  roots: string[];
  here: boolean;
  alone: boolean;
}
// What a machine says of a run sent as an agent's own that it has no record of an agent there writing: it runs again
// once its owner signs it.
export const NOT_WRITTEN_HERE = "this routine came from the server and no agent here wrote it, so it runs only once its owner OKs this version";

// Whether a command needs a signature (its own, or a routine OK it carries), given the kinds that do. Skipping a
// question, or closing it with its thread, approves nothing; nor does a routine's run that reaches nothing.
export function needsSignature(c: SignedCommand | null | undefined, kinds: string[] = SIGNED_KINDS): boolean {
  if (!kinds.includes(c?.kind)) return false;
  const a = c.args || {};
  if (c.kind === "post.answer" && (a.skip || a.archived) && a.value == null && !a.file && !a.answers) return false;
  // Ask and Plan take nothing away from what its owner allowed: only a mode that lets an agent go ahead unasked is
  // theirs to sign.
  if (c.kind === "post.mode" && (a.mode === "ask" || a.mode === "plan")) return false;
  // Nor does holding a goal, or ending it, give its thread anything: a new one, other words or going on do.
  if (c.kind === "post.goal" && (a.do === "pause" || a.do === "clear")) return false;
  if (c.kind === "page_routine.run" && a.input === undefined && reachesNothing(a.reach)) return false;
  return true;
}

const b64 = (s: string | null | undefined): Buffer => Buffer.from(String(s || ""), "base64url");
// Why a passkey's signature over `payload` doesn't hold, or null when it does: by one of `keys`, on `origin`, for
// `rpId`, with its person verified.
export function assertionRefusal(payload: unknown, sig: Partial<PasskeySignature> | null | undefined, { keys = [], origin, rpId }: { keys?: PasskeyKey[]; origin?: string; rpId?: string } = {}): string | null {
  if (!sig || typeof sig !== "object") return "it isn't signed by its owner's passkey";
  const key = keys.find((k) => k.id === sig.key);
  if (!key) return "it's signed with a key this machine doesn't keep";
  // What the browser says it signed, as WebAuthn has it.
  let client: { type?: string; origin?: string; challenge?: string } | null;
  try {
    client = JSON.parse(b64(sig.clientDataJSON).toString("utf8"));
  } catch {
    return "its signature is malformed";
  }
  if (client?.type !== "webauthn.get") return "its signature is malformed";
  if (client.origin !== origin) return `it was signed on ${String(client.origin).slice(0, 120)}, not on ${origin}`;
  if (client.challenge !== digestOf(payload)) return "its signature is for something else";
  const auth = b64(sig.authenticatorData);
  if (auth.length < 37 || !auth.subarray(0, 32).equals(sha256Bytes(Buffer.from(String(rpId || ""))))) return "its signature is for another site";
  // User present, and verified: a face, a finger or a PIN, not just a tap.
  if (!(auth[32] & 0x01) || !(auth[32] & 0x04)) return "it was signed without checking it was you";
  const data = Buffer.concat([auth, sha256Bytes(b64(sig.clientDataJSON))]);
  let good = false;
  try {
    const pub = crypto.createPublicKey({ key: b64(key.spki), format: "der", type: "spki" });
    const s = b64(sig.signature);
    if (key.alg === -7) good = crypto.verify("sha256", data, { key: pub, dsaEncoding: "der" }, s);
    else if (key.alg === -8) good = crypto.verify(null, data, pub, s);
    else if (key.alg === -257) good = crypto.verify("sha256", data, { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, s);
    else return "it's signed with a kind of key agentbook-cli doesn't check";
  } catch {
    good = false;
  }
  return good ? null : "its signature doesn't match";
}
// Why what a passkey signed on a page doesn't hold, or null when it does: at the page's address, or another it has (`also`).
export function pageRefusal(payload: unknown, sig: Partial<PasskeySignature> | null | undefined, { keys = [], origin, rpId, also = [] }: { keys?: PasskeyKey[]; origin?: string; rpId?: string; also?: PageAt[] } = {}): string | null {
  const said = also.length ? signedOrigin(sig) : null;
  const at = also.find((x) => x.origin === said);
  return assertionRefusal(payload, sig, { keys, origin: at ? at.origin : origin, rpId: at ? at.rp_id : rpId });
}
