// A rendezvous, in memory only, between one thread's MCP client and one side
// panel. No tab list or page snapshot is stored here. The command travels once.
// Even if an HTTP response is lost, another panel can't replay a click.
import { randomUUID } from "node:crypto";
import { screenshotResult } from "../plugin/shared/browser.ts";
import type { BrowserAction, BrowserRequest } from "../plugin/shared/browser.ts";

type Answer = { text: string } | { error: string; status: number };
interface Pending {
  id: string;
  command: BrowserAction;
  deadline: number;
  taken: boolean;
  claimed: boolean;
  finish: (result: Answer) => void;
}
interface Channel {
  owner: string;
  client?: string;
  waiting?: (request: BrowserRequest | null) => void;
  pending?: Pending;
  idle?: NodeJS.Timeout;
}

export function browserChannels({ deadline = 38_000, startup = 5_000, poll = 12_000 } = {}) {
  const channels = new Map<string, Channel>();
  const missing = { error: "No Chrome panel connected. Ask the person to send a message from the side panel.", status: 409 };
  const conflict = { error: "Another Chrome panel has the thread open.", status: 409 };

  function close(post: string, c: Channel) {
    clearTimeout(c.idle);
    channels.delete(post);
    c.waiting?.(null);
    c.pending?.finish({ error: "Chrome disconnected. Check before repeating an action.", status: 409 });
  }

  function offer(c: Channel) {
    const p = c.pending;
    if (!p || p.taken || !c.waiting || p.deadline <= Date.now()) return;
    p.taken = true;
    c.waiting({ id: p.id, command: p.command, left: p.deadline - Date.now() });
  }

  // An agent can reach the tool as soon as the thread exists, just before the
  // panel hears the id of the thread its launch became. Allow that handoff.
  async function ask(owner: string, post: string, command: BrowserAction): Promise<Answer> {
    const c: Channel = channels.get(post) || { owner };
    if (c.owner !== owner) return missing;
    // Only the initial tab listing can race registration. Never queue a
    // navigation, a page read or an edit for a future browser connection.
    if (!c.client && command.action !== "tabs") return missing;
    if (c.pending) return { error: "Wait for the previous Chrome action.", status: 409 };
    if (!c.client && channels.size >= 256) return missing;
    channels.set(post, c);
    clearTimeout(c.idle);
    if (!c.client) c.idle = setTimeout(() => {
      channels.delete(post);
      c.pending?.finish(missing);
    }, startup).unref();
    return new Promise((resolve) => {
      const timeout = setTimeout(() => finish({ error: "Chrome action expired. Check the page before retrying.", status: 408 }), deadline).unref();
      function finish(result: Answer) {
        clearTimeout(timeout);
        delete c.pending;
        if (channels.get(post) === c) c.idle = setTimeout(() => close(post, c), poll).unref();
        resolve(result);
      }
      c.pending = { id: randomUUID(), command, deadline: Date.now() + deadline, taken: false, claimed: false, finish };
      offer(c);
    });
  }

  async function next(owner: string, post: string, client: string): Promise<{ request: BrowserRequest | null } | typeof conflict> {
    const c: Channel = channels.get(post) || { owner };
    if (c.owner !== owner || (c.client && c.client !== client) || c.waiting || c.pending?.taken) return conflict;
    if (!channels.has(post) && channels.size >= 256) return { error: "Too many Chrome panels.", status: 429 };
    channels.set(post, c);
    c.client = client;
    clearTimeout(c.idle);
    return new Promise((resolve) => {
      const timeout = setTimeout(() => c.waiting?.(null), poll).unref();
      c.waiting = (request) => {
        clearTimeout(timeout);
        delete c.waiting;
        if (!request && channels.get(post) === c) c.idle = setTimeout(() => close(post, c), poll).unref();
        resolve({ request });
      };
      offer(c);
    });
  }

  // The panel claims immediately before executing, including after time spent
  // waiting for a human or a Chrome permission. A late OK grants nothing.
  function respond(owner: string, post: string, client: string, op: string, id: string, value?: string) {
    const c = channels.get(post);
    if (!c || c.owner !== owner || c.client !== client) return false;
    if (op === "close") {
      close(post, c);
      return true;
    }
    const p = c.pending;
    if (!p?.taken || p.id !== id || p.deadline <= Date.now()) return false;
    if (op === "claim" && !p.claimed) {
      p.claimed = true;
      return true;
    }
    if (op === "refuse") p.finish({ error: value?.slice(0, 300) || "Chrome action declined.", status: 403 });
    else if (op === "answer" && p.claimed && value) {
      if (p.command.action === "screenshot" ? !screenshotResult(value, p.command.tab) : value.length > 64000) return false;
      p.finish({ text: value });
    }
    else return false;
    return true;
  }

  // Paired panels prefix their random channel ID with the installation ID.
  // Revoke pending reads and approvals immediately, even during a long poll.
  function revoke(browser: string) {
    for (const [post, c] of channels) if (c.client?.startsWith(browser + "/")) close(post, c);
  }

  return { ask, next, respond, revoke };
}
