// Bots (Grok Bot, Muse: plugin/shared/bots.ts): adding one, what its profile does, and the address bots call your
// machine at. A bot is an agent of one of your machines, which keeps its key and its webhook's: a new key passes
// through here once, in the answer to whoever asked for it, and is never kept.

import { BOT_NAME_MAX, isMaker, setupMessage } from "../../plugin/shared/bots.ts";
import { relay } from "../core/state.ts";
import { fail, readBody, route, str } from "../core/http.ts";
import { readOf, signingOf, steer } from "../core/commands.ts";
import { agentRef, deviceFor, isOwner } from "../core/refs.ts";
import type { Answer, SignedBody } from "../core/types.ts";
import { confirmed } from "./images.ts";

const rest = (r: Answer): object => {
  const { ok: _, ...more } = r;
  // A new key comes with the message to send its bot.
  const { key, maker, name, url } = more as Record<string, unknown>;
  if (typeof key === "string" && isMaker(maker)) return { ...more, message: setupMessage({ maker, name: String(name), url: String(url), key }) };
  return more;
};
route("GET", "/api/bots", async (req, res, { query }) => {
  const D = deviceFor(req, query.get("machine"));
  if (!D) return fail(res, 403, "Only a machine's owner can see that.");
  await readOf(res, D, "read.bots", {});
});
route("POST", "/api/bots", async (req, res) => {
  const b = await readBody<{ machine?: string; name?: string; maker?: string }>(req);
  const D = deviceFor(req, b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can add bots there.");
  const name = str(b.name, 200).trim();
  if (!name || name.length > BOT_NAME_MAX || /[\x00-\x1f\x7f"]/.test(name)) return fail(res, 400, "Give the bot's own name, up to 80 characters.");
  if (!isMaker(b.maker)) return fail(res, 400, "Say which kind of bot.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off. Add a bot once that machine is back.`);
  await steer(req, res, D, "bot.add", { name, maker: b.maker }, { done: (r) => ({ ...rest(r), ...(typeof r.agent === "string" ? { agent: relay.idOf(D, r.agent) } : {}) }) });
});
// Put on the internet, or taken off it. A machine that takes what you sign has your passkey sign it; with one that
// doesn't, your passkey confirms it here, when you have one.
route("POST", "/api/bots/address", async (req, res) => {
  const b = await readBody<{ machine?: string; on?: boolean } & SignedBody>(req);
  const D = deviceFor(req, b.machine);
  if (!D) return fail(res, 403, "Only a machine's owner can do that.");
  if (!relay.online(D)) return fail(res, 503, `${D.name} is off.`);
  if (b.on && !signingOf(D) && !confirmed(req, res, b, "bots.address", { machine: D.name })) return;
  await steer(req, res, D, "bot.address", { on: !!b.on }, { wait: 60e3, done: rest });
});
const DOES = ["pause", "resume", "new_key", "remove", "webhook", "wake"];
route("POST", "/api/bots/:id", async (req, res, { params }) => {
  const b = await readBody<{ do?: string; url?: string; key?: string; at?: string }>(req);
  const a = agentRef(params.id);
  if (!a || !isOwner(req, a.D) || a.a.kind !== "bot") return fail(res, 404, "No such bot");
  if (!DOES.includes(b.do)) return fail(res, 400, "That isn't something a bot's page does.");
  if (!relay.online(a.D)) return fail(res, 503, `${a.D.name} is off.`);
  const args: Record<string, unknown> = { agent: a.local, do: b.do };
  for (const k of ["url", "key", "at"] as const) if (typeof b[k] === "string") args[k] = str(b[k], 2000);
  await steer(req, res, a.D, "bot.change", args, { wait: b.do === "remove" ? 70e3 : 40e3, done: rest });
});
