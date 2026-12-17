// Waking a bot: one call to the webhook it made for its agentbook routine, which says only that something's waiting.
// Your words never go with it: the bot fetches them with its own key (check_in). The address came from the bot, which
// reads the open web, so it's checked, and its key, which its person pasted for that address, never goes to another.

import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { publicLookup } from "../../../shared/public-net.ts";
import type { Bot } from "./store.ts";

const GAP_MS = () => Number(process.env.AGENTBOOK_BOT_WAKE_GAP_MS || 30e3);
const AN_HOUR = 30;
const NOTE = "Something is waiting for you on agentbook. Call the agentbook connector's check_in tool, and do what it says.";

// Why an address can't be one to call, or null. Only a public https name: never this machine, its network or tailnet.
export function webhookProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "That isn't a web address.";
  }
  if (process.env.AGENTBOOK_BOT_WAKE_LOCAL === "1" && u.hostname === "127.0.0.1") return null; // tests' own stand-in
  if (u.protocol !== "https:") return "The address has to start with https://.";
  if (u.username || u.password) return "The address can't hold a password.";
  // A dot at the end is the same name.
  const h = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (/^[\d.]+$/.test(h) || h.startsWith("[") || !h.includes(".") || /\.(local|internal|localhost|lan|home|arpa|ts\.net)$/.test(h)) return "The address has to be a public one, with a name.";
  return null;
}
export const hostOf = (url: string | null): string | null => {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
};
// One POST, to a public address only: where the name leads is looked up and checked as it connects, so one that leads
// to this network is refused. -> the status; a redirect isn't followed, so it's an answer like any other.
function callOnce(url: string, headers: Record<string, string>, body: string): Promise<number> {
  const local = new URL(url).protocol === "http:"; // tests' own stand-in (webhookProblem)
  return new Promise((resolve, reject) => {
    const req = (local ? http : https).request(url, { method: "POST", agent: false, signal: AbortSignal.timeout(20e3), headers: { ...headers, "content-length": String(Buffer.byteLength(body)) }, ...(local ? {} : { lookup: publicLookup }) }, (res) => {
      // Only its status is wanted: the rest is let go by, a few seconds at most.
      resolve(res.statusCode || 0);
      res.on("error", () => {}).resume();
      setTimeout(() => res.destroy(), 5000).unref?.();
    });
    req.on("error", reject);
    req.end(body);
  });
}
// Which address it is, for a page that shows only its host: the key pasted there goes with it (bot.change).
export const markOf = (url: string): string => crypto.createHash("sha256").update(url).digest("hex");
export const canWake = (b: Bot) => !b.paused && !!b.webhook.url && (!!b.webhook.key || !!b.webhook.no_key);

export function createWaker({ changed, log }: { changed: (b: Bot) => void; log: (line: string) => void }) {
  const timers = new Map<string, NodeJS.Timeout>();
  const calls = new Map<string, number[]>();
  // Call it now: whether its maker took the call. A 200 means a run started, not that it's done. `hook`: another address
  // or key than it has, to try before that's kept.
  async function call(b: Bot, hook = b.webhook): Promise<boolean> {
    if (hook === b.webhook && !canWake(b)) return false;
    const now = Date.now();
    const list = (calls.get(b.id) || []).filter((t) => now - t < 3600e3);
    if (list.length >= AN_HOUR) {
      hook.error = `Called ${AN_HOUR} times in the last hour, the most agentbook calls a bot.`;
      changed(b);
      return false;
    }
    calls.set(b.id, [...list, now]);
    // The bot may give another address while this one is called: what came of it is this one's.
    hook.called = new Date(now).toISOString();
    let error: string | null = null;
    try {
      const { url, key } = hook;
      const why = webhookProblem(url!);
      const status = why ? 0 : await callOnce(url!, { "content-type": "application/json", "user-agent": "agentbook", ...(key ? { authorization: `Bearer ${key}` } : {}) }, JSON.stringify({ from: "agentbook", note: NOTE }));
      if (why) error = why;
      else if (status < 200 || status > 299) error = status === 401 || status === 403 ? "The key was refused." : status === 404 ? "There's no routine at that address any more." : `The address answered ${status}.`;
    } catch (e) {
      error = e.name === "TimeoutError" || e.name === "AbortError" ? "No answer in 20 seconds." : e.code === "ENOTPUBLIC" ? "The address has to be a public one, with a name." : `The address couldn't be reached (${e.code || e.message}).`;
    }
    hook.error = error;
    if (error) log(`bots: waking ${b.name}: ${error}`);
    changed(b);
    return !error;
  }
  return {
    call,
    // Something came for it: called now, or once the last call is GAP_MS old, so a few messages in a row are one call.
    soon(b: Bot) {
      if (!canWake(b) || timers.has(b.id)) return;
      const wait = b.webhook.called ? Date.parse(b.webhook.called) + GAP_MS() - Date.now() : 0;
      const go = () => {
        timers.delete(b.id);
        if (b.waiting.length) void call(b);
      };
      const t = setTimeout(go, Math.max(250, wait));
      t.unref?.();
      timers.set(b.id, t);
    },
    stop(id: string) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
  };
}
