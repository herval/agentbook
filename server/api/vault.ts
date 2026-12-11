// Settings › Vault (vault.ts): a person's keys, as their page lists, adds, replaces and removes them, and the log of
// each one's handouts. No route ever answers with a value. After a change, their machines hear it now, not at their
// next poll (their prefs' `vault` stamp), so agentbook-cli drops what it held and the next command has the new value.

import { relay } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import type { Device } from "../relay.ts";
import { isSpokePage } from "../core/commands.ts";
import { spokeAsking } from "../core/machines.ts";
import { isOwner, ownerOf } from "../core/refs.ts";
import { vault } from "../core/services.ts";
import { VaultError } from "../vault.ts";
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
route("GET", "/api/vault", (req, res) => {
  const me = mine(req, res);
  if (!me) return;
  ok(res, { ready: vault.ready, problem: vault.problem, keys: vault.ready ? vault.list(me) : [] });
});
route("POST", "/api/vault", async (req, res) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ name?: unknown; value?: unknown; note?: unknown }>(req);
  answer(res, () => {
    const key = vault.add(me, b);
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
route("POST", "/api/vault/:id/note", async (req, res, { params }) => {
  const me = mine(req, res);
  if (!me) return;
  const b = await readBody<{ note?: unknown }>(req);
  answer(res, () => ({ key: vault.note(me, params.id, b.note) }));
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
