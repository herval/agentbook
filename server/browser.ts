// A rendezvous, in memory only, between one thread's MCP client and one side
// panel, or, with no panel on the thread, one paired Chrome's worker. No tab list or page snapshot is stored here. The command travels once.
// Even if an HTTP response is lost, another panel can't replay a click.
import { randomUUID } from "node:crypto";
import { screenshotResult, stepsResult } from "../plugin/shared/browser.ts";
import type { BrowserAction, BrowserRequest, StepsDone } from "../plugin/shared/browser.ts";

// `needs`: what the person has to allow first, in the worker's words (WorkNeed). Nothing was done, or the steps in `done`.
type Answer = { text: string } | { error: string; status: number } | { needs: string; done?: StepsDone };
// How a call goes to a worker. `granted`: its person allowed the thread to browse there. `approved`: what they allowed of
// this very call, as the worker said it.
export interface Leave {
  granted: boolean;
  approved?: string;
}
interface Pending {
  id: string;
  command: BrowserAction;
  deadline: number;
  taken: boolean;
  claimed: boolean;
  finish: (result: Answer) => void;
  leave?: Leave;
  at: Channel;
}
interface Channel {
  owner: string;
  client?: string;
  // Served by Chrome's worker, with no panel open. A panel takes the thread over.
  back?: boolean;
  waiting?: (request: BrowserRequest | null) => void;
  pending?: Pending;
  idle?: NodeJS.Timeout;
}

// A paired Chrome that waits to hear which threads want a browser.
interface Listener {
  owner: string;
  // When the person last had that Chrome in front.
  used: number;
  tell: (posts: string[]) => void;
}

// `hear`: how long a Chrome's call waits. Chrome stops a worker that hears nothing for 30 seconds.
export function browserChannels({ deadline = 38_000, startup = 5_000, poll = 12_000, hear = 20_000 } = {}) {
  const channels = new Map<string, Channel>();
  const listeners = new Map<string, Listener>();
  // Threads that want a browser, by the Chrome that's to serve each, until that one's next call.
  const wanted = new Map<string, Set<string>>();
  // The Chrome that served a thread, which is where the thread's tabs are.
  const served = new Map<string, string>();
  const missing = { error: "No Chrome connected. Ask the person to open the Chrome paired with Agentbook, or to send a message from the side panel.", status: 409 };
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
    c.waiting({ id: p.id, command: p.command, left: p.deadline - Date.now(), ...(c.back && p.leave) });
  }

  // Whether a panel has the thread, or else the paired Chrome that serves it, or would: the one that did before, else the one
  // its person used last.
  function where(owner: string, post: string): { panel: true } | { browser: string } | null {
    const c = channels.get(post);
    if (c?.client && c.owner === owner) return c.back ? { browser: c.client.split("/")[0] } : { panel: true };
    const mine = [...listeners].filter(([, l]) => l.owner === owner).sort(([, a], [, b]) => b.used - a.used);
    const [browser] = mine.find(([id]) => id === served.get(post)) || mine[0] || [];
    return browser ? { browser } : null;
  }
  function want(owner: string, post: string) {
    const at = where(owner, post);
    const browser = at && "browser" in at && at.browser;
    const l = browser && listeners.get(browser);
    if (!browser || !l) return;
    const posts = wanted.get(browser) || new Set();
    wanted.set(browser, posts.add(post));
    l.tell([...posts]);
  }
  // The threads that want this Chrome: at once, or as soon as one does. `idle`: how long ago its person used that
  // Chrome. `over`: the caller has gone.
  function work(owner: string, browser: string, idle: number, over: (end: () => void) => void = () => {}): Promise<string[]> {
    listeners.get(browser)?.tell([]);
    return new Promise((resolve) => {
      const timer = setTimeout(() => tell([]), hear).unref();
      let told = false;
      const l: Listener = { owner, used: Date.now() - Math.max(0, idle), tell };
      function tell(posts: string[]) {
        clearTimeout(timer);
        told = true;
        // Between two calls a Chrome still counts, for a moment, and what's wanted then waits for the next one.
        l.tell = () => {};
        setTimeout(() => { if (listeners.get(browser) === l) forget(); }, startup / 2).unref();
        if (posts.length) wanted.delete(browser);
        resolve(posts);
      }
      function forget() {
        listeners.delete(browser);
        wanted.delete(browser);
      }
      listeners.set(browser, l);
      over(() => {
        if (told) return;
        clearTimeout(timer);
        if (listeners.get(browser) === l) forget();
        resolve([]);
      });
      const waiting = [...wanted.get(browser) || []].filter((post) => channels.get(post)?.pending && !channels.get(post)?.client);
      if (waiting.length) tell(waiting);
    });
  }

  // An agent can reach the tool as soon as the thread exists, just before the
  // panel hears the id of the thread its launch became. Allow that handoff.
  async function ask(owner: string, post: string, command: BrowserAction, leave?: Leave): Promise<Answer> {
    const c: Channel = channels.get(post) || { owner };
    if (c.owner !== owner) return missing;
    // Only the initial tab listing can race registration. Never queue a
    // navigation, a page read or an edit for a future panel. A worker takes
    // one within seconds, for the thread's own tabs alone.
    const early = command.action === "tabs" || !!leave?.granted;
    if (!c.client && !early) return missing;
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
        const { at } = pending;
        delete at.pending;
        if (channels.get(post) === at) at.idle = setTimeout(() => close(post, at), poll).unref();
        resolve(result);
      }
      const pending: Pending = { id: randomUUID(), command, deadline: Date.now() + deadline, taken: false, claimed: false, finish, leave, at: c };
      c.pending = pending;
      if (!c.client) want(owner, post);
      else if (c.waiting || !c.back) offer(c);
      // Between two calls of a worker's, or Chrome stopped the worker there: then a look at the tabs goes to another.
      else setTimeout(() => {
        if (c.pending !== pending || pending.taken) return;
        if (!early) return close(post, c);
        delete c.client;
        delete c.back;
        c.idle = setTimeout(() => {
          channels.delete(post);
          pending.finish(missing);
        }, startup).unref();
        want(owner, post);
      }, startup / 4).unref();
    });
  }

  async function next(owner: string, post: string, client: string, back = false, over: (end: () => void) => void = () => {}): Promise<{ request: BrowserRequest | null } | typeof conflict> {
    const before = channels.get(post);
    // The person sent a message from a panel: what the worker was at ends there. A look at the tabs that the worker
    // hasn't answered is the panel's to answer.
    let look: Pending | undefined;
    if (before?.back && !back && before.owner === owner) {
      if (before.pending?.command.action === "tabs" && !before.pending.claimed) {
        look = before.pending;
        delete before.pending;
      }
      close(post, before);
    }
    const c: Channel = channels.get(post) || { owner };
    if (look) Object.assign(look, { at: c, taken: false, leave: undefined }), c.pending = look;
    if (c.owner !== owner || (c.client && c.client !== client) || c.waiting || c.pending?.taken) return conflict;
    if (!channels.has(post) && channels.size >= 256) return { error: "Too many Chrome panels.", status: 429 };
    channels.set(post, c);
    c.client = client;
    c.back = back;
    if (back) {
      served.delete(post);
      served.set(post, client.split("/")[0]);
      if (served.size > 1000) served.delete(served.keys().next().value!);
    }
    clearTimeout(c.idle);
    return new Promise((resolve) => {
      const timeout = setTimeout(() => c.waiting?.(null), poll).unref();
      c.waiting = (request) => {
        clearTimeout(timeout);
        delete c.waiting;
        if (!request && channels.get(post) === c) c.idle = setTimeout(() => close(post, c), poll).unref();
        resolve({ request });
      };
      // A worker Chrome stopped while waiting: the thread is free for the next one at once.
      const mine = c.waiting;
      over(() => { if (back && c.waiting === mine && channels.get(post) === c) close(post, c); });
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
    // Whether to go on with the next step.
    if (op === "still") return p.claimed;
    if (op === "needs" && c.back && !p.claimed && value) p.finish({ needs: value.slice(0, 4000) });
    // Partway through steps: those before are done, and stay so.
    else if (op === "needs" && c.back && p.command.action === "steps" && value) {
      const at = value.indexOf("\n");
      const done = at > 0 && stepsResult(value.slice(at + 1), p.command.tab);
      if (!done) return false;
      p.finish({ needs: value.slice(0, at).slice(0, 4000), done });
    }
    else if (op === "refuse") p.finish({ error: value?.slice(0, 300) || "Chrome action declined.", status: 403 });
    else if (op === "answer" && p.claimed && value) {
      if (p.command.action === "screenshot" ? !screenshotResult(value, p.command.tab) : p.command.action === "steps" ? !stepsResult(value, p.command.tab) : value.length > 64000) return false;
      p.finish({ text: value });
    }
    else return false;
    return true;
  }

  // Paired panels prefix their random channel ID with the installation ID.
  // Revoke pending reads and approvals immediately, even during a long poll.
  function revoke(browser: string) {
    for (const [post, c] of channels) if (c.client?.startsWith(browser + "/")) close(post, c);
    listeners.get(browser)?.tell([]);
    listeners.delete(browser);
    wanted.delete(browser);
    for (const [post, id] of served) if (id === browser) served.delete(post);
  }

  // The person stopped the thread, or archived it: the worker's steps end at the one it's on.
  function end(post: string) {
    const c = channels.get(post);
    if (c?.back) close(post, c);
  }

  return { ask, next, respond, revoke, work, where, end };
}
