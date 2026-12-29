// Settings › Vault (vault.ts): a person's keys, as their page lists, adds, renames, replaces and removes them, says
// which workspaces each is for, and the log of each one's handouts. One route answers with a value (`reveal`), once
// their passkey says so. After a change, their machines hear it now, not at their next poll (their prefs' `vault`
// stamp), so agentbook-cli drops what it held and the next command has the new value.

import crypto from "node:crypto";
import { log, relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import type { Device } from "../relay.ts";
import { isSpokePage, steer } from "../core/commands.ts";
import { machineName, spokeAsking } from "../core/machines.ts";
import { isOwner, ownerOf, viewerName } from "../core/refs.ts";
import { vault } from "../core/services.ts";
import { PAGE_MACHINE_ID } from "../config.ts";
import type { SignedBody } from "../core/types.ts";
import { VaultError } from "../vault.ts";
import { KEEP, nameError, secretName, valueError } from "../../plugin/shared/vault.ts";
import type { Question } from "../../plugin/shared/types.ts";
import { confirmed } from "./images.ts";
import { cloudLink } from "./machines.ts";

// Why a machine's agents get no keys from here, or null when they do: hubs only, for now (design/vault.md, step 1).
export function vaultRefusal(D: Device): string | null {
  const o = ownerOf(D);
  if (!o) return "Nobody has signed up on this agentbook yet.";
  if (!vault.ready) return vault.problem;
  if (isSpokePage()) return "This agentbook is a spoke: Vault is on your hubs.";
  if (spokeAsking(D)) return `${D.name} is a spoke, and Vault gives keys only to your hubs' agents for now.`;
  if (cloudLink(D)) return `${D.name} is a cloud machine, and Vault gives keys only to your hubs' agents for now.`;
  return null;
}
// What a machine's prefs say of its person's vault: a stamp that changes with every key added, replaced or removed
// (agentbook-cli drops what it held when it does), or "" when its agents get none.
export const vaultStamp = (D: Device): string => (vaultRefusal(D) ? "" : vault.stamp(ownerOf(D).id));

// The page's own: signed in, on a page that keeps a vault.
function mine(req: Req, res: Res): string | null {
  if (!req.user) return void fail(res, 403, "Vault is kept where the page is."), null;
  if (isSpokePage()) return void fail(res, 409, "This agentbook is a spoke: your keys are on your hubs.", { code: "spoke" }), null;
  return req.user.id;
}
// Each of their machines hears now that their vault changed.
function tell(req: Req) {
  for (const D of relay.devices.values()) if (isOwner(req, D)) relay.nudge(D);
}
function answer(res: Res, f: () => unknown) {
  try {
    ok(res, f());
  } catch (e) {
    if (e instanceof VaultError) return fail(res, e.status, e.message);
    throw e;
  }
}
// A workspace of theirs, by its id.
function theirs(me: string, id: unknown): string {
  const w = state.workspaces[str(id, 100)];
  if (w?.owner !== me) throw new VaultError("No such workspace.", 404);
  return w.id;
}
route("GET", "/api/vault", (req, res) => {
  const me = mine(req, res);
  if (!me) return;
  const workspaces = Object.values(state.workspaces).filter((w) => w.owner === me).map((w) => ({ id: w.id, name: w.name })).sort((a, b) => a.name.localeCompare(b.name));
  ok(res, { ready: vault.ready, problem: vault.problem, keys: vault.ready ? vault.list(me) : [], workspaces });
});
route("POST", "/api/vault", async (req, res) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ name?: unknown; value?: unknown; note?: unknown; workspaces?: unknown }>(req);
  answer(res, () => {
    // A list that isn't one is none of them, never all.
    const workspaces = b.workspaces == null ? null : (Array.isArray(b.workspaces) ? b.workspaces : []).map((w) => theirs(me, w));
    const key = vault.add(me, { name: b.name, value: b.value, note: b.note, workspaces });
    tell(req);
    return { key };
  });
});
// A .env's lines, one key each, writing over the names in `replace` (the page says which you have already).
route("POST", "/api/vault/paste", async (req, res) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ text?: unknown; replace?: unknown }>(req);
  const text = typeof b.text === "string" ? b.text : "";
  if (!text.trim()) return fail(res, 400, "Paste a .env's lines: NAME=value, one a line.");
  const replace = Array.isArray(b.replace) ? b.replace.slice(0, 500).map((x) => str(x, 64)) : [];
  answer(res, () => {
    const r = vault.paste(me, text, replace);
    if (r.added.length || r.replaced.length) tell(req);
    return r;
  });
});
route("POST", "/api/vault/:id/replace", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ value?: unknown }>(req);
  answer(res, () => {
    const key = vault.replace(me, params.id, b.value);
    tell(req);
    return { key };
  });
});
// A key's value, for its person to read: their passkey says yes each time, when they have one, as a page left open, or an
// agent at work in their browser, is signed in as them. It's signed in a command's shape: an app from before this kind
// signs an unknown command once it has asked its person, and refuses anything else it doesn't know (SignRequest.swift).
route("POST", "/api/vault/:id/reveal", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<SignedBody>(req);
  const machine = machineName(PAGE_MACHINE_ID) || "";
  if (!confirmed(req, res, b, "vault.reveal", { machine, key: params.id }, null, { cid: crypto.randomUUID(), args: {}, expires: new Date(Date.now() + 5 * 60e3).toISOString() })) return;
  answer(res, () => ({ value: vault.reveal(me, params.id, machine) }));
});
route("POST", "/api/vault/:id/note", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ note?: unknown }>(req);
  answer(res, () => ({ key: vault.note(me, params.id, b.note) }));
});
route("POST", "/api/vault/:id/rename", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ name?: unknown }>(req);
  answer(res, () => {
    const key = vault.rename(me, params.id, b.name);
    tell(req);
    return { key };
  });
});
// Which workspaces' threads may use it: `all` of them or not, or one (`workspace`) put in or taken out.
route("POST", "/api/vault/:id/workspaces", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ all?: unknown; workspace?: unknown; on?: unknown }>(req);
  answer(res, () => {
    if (b.workspace === undefined && typeof b.all !== "boolean") throw new VaultError("Say which workspace, or all.");
    const key = vault.reach(me, params.id, b.workspace === undefined ? { all: b.all === true } : { workspace: theirs(me, b.workspace), on: b.on === true });
    tell(req);
    return { key };
  });
});
route("POST", "/api/vault/:id/remove", (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  answer(res, () => {
    vault.remove(me, params.id);
    tell(req);
    return {};
  });
});
route("GET", "/api/vault/:id/log", (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  answer(res, () => ({ log: vault.log(me, params.id) }));
});

// Your answer to a change an agent asks for (ab_vault): why it can't be taken, or what makes the change, once the answer
// goes. Only yours, signed in on your page: this is the one place a yes to one is heard.
export function changeAnswered(req: Req, D: Device, q: Question, value: string): { error?: string; status?: number; make?: () => void } {
  const [yes] = q.options.map((o) => o.label);
  if (value === KEEP) return { make: () => {} };
  if (value !== yes) return { error: `${yes} or ${KEEP}: pick one.`, status: 400 };
  if (!req.user) return { error: "Vault is kept where the page is.", status: 403 };
  if (isSpokePage()) return { error: "This agentbook is a spoke: your keys are on your hubs.", status: 409 };
  const why = vaultRefusal(D) || vault.cant(req.user.id, q.vault, q.asked);
  if (why) return { error: why, status: 409 };
  return {
    make: () => {
      vault.make(req.user.id, q.vault);
      tell(req);
    },
  };
}

// A key an agent asked you for (ab_ask, kind "secret"), from its card on Needs you: into your Vault, under the name it
// asked for, and the question answered with only that it's there. The value never goes to the machine, the question
// or the thread. A name you have already is written over only when you say so (`replace`, the card asks). It's kept as
// the answer goes, so a machine that takes answers only signed with your passkey (the page signs and sends it again)
// doesn't keep it twice.
route("POST", "/api/questions/:id/secret", async (req, res, { params }) => {
  const b = await readBody<{ value?: unknown; replace?: unknown }>(req);
  const r = relay.resolve(params.id);
  const q = r && r.D.store.state.questions.find((x) => x.id === r.local);
  if (!q || !isOwner(req, r.D) || q.kind !== "secret") return fail(res, 404, "No such question");
  if (q.answered) return fail(res, 409, "Already answered");
  const me = mine(req, res);
  if (!me) return;
  const name = secretName(q.key);
  const why = vaultRefusal(r.D) || nameError(name) || valueError(b.value);
  if (why) return fail(res, 400, why);
  const had = vault.list(me).find((k) => k.name === name);
  if (had && b.replace !== true) return fail(res, 409, `You have ${name} in your Vault already. Replace it with this one?`, { code: "exists" });
  const s = r.D.store.state.sessions[q.post];
  const agent = (s && r.D.store.state.agents[s.agent]?.name) || "An agent";
  const note = `${agent} asked for it on ${r.D.name}: ${q.title}`.slice(0, 280);
  await steer(req, res, r.D, "post.answer", { post: q.post, qid: q.id, saved: name, user: viewerName(req) }, {
    sending: () => {
      try {
        const now = vault.list(me).find((k) => k.name === name);
        if (now) vault.replace(me, now.id, b.value);
        else vault.add(me, { name, value: b.value, note });
        tell(req);
      } catch (e) {
        log(`vault: ${name} from a question wasn't kept: ${e.message}`);
      }
    },
  });
});
