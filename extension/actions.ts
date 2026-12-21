// A side-panel conversation has one live reader. A grant in Chrome never
// authorizes other tabs. Auto applies to already shared pages and known links.
import { browserAction, maxScreenshot } from "../plugin/shared/browser.ts";
import type { BrowserRequest, Screenshot } from "../plugin/shared/browser.ts";
import { hostAccess } from "./connection.ts";
import type { Book } from "./connection.ts";
import type { SharedTabs, Snapshot } from "./tabs.ts";
import { site, pageUrl } from "./tabs.ts";

export type Mode = "Auto" | "Manual" | "Unattended";
export const runMinutes = 10;
export const runActions = 40;
export interface Review {
  verb: string;
  site?: string;
  target?: string;
  text?: string;
  grant?: string;
  allow?: string;
  tab?: number;
  parent?: string;
  preview?: Snapshot;
  decide: (allow: boolean, image?: Screenshot) => void;
}
export interface Activity {
  label: string;
  tab?: number;
  at: string;
  blocked?: boolean;
}
interface Actions {
  book: Book;
  tabs: SharedTabs;
  post: string;
  mode: () => Mode;
  until?: number;
  review: (review: Review | null) => void;
  log: (entry: Activity) => void;
  fail: (e: Error) => void;
}

export function listen({ book, tabs, post, mode, until, review, log, fail }: Actions) {
  const client = crypto.randomUUID();
  const links = new Map<string, Snapshot>();
  let stopped = false;
  let count = 0;
  let decline: (() => void) | undefined;
  const note = (label: string, tab?: number, blocked = false) => {
    if (!stopped) log({ label, tab, blocked, at: new Date().toISOString() });
  };

  async function run(request: BrowserRequest) {
    const command = browserAction(request.command);
    const id = request.id;
    const deadline = Math.min(until ?? Infinity, Date.now() + Math.min(request.left, 38000) - 350);
    const active = () => !stopped && Date.now() < deadline;
    const check = () => {
      if (!active()) throw new Error("Chrome request expired.");
    };
    const claim = async () => {
      check();
      await book.channel(post, client, "claim", id);
      check();
    };
    async function ask(details: Omit<Review, "decide">) {
      check();
      if (until) throw new Error("Action requires approval. Use Auto or Manual.");
      const decision = await new Promise<{ allow: boolean; image?: Screenshot }>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => finish(false), Math.max(0, deadline - Date.now()));
        function finish(allow: boolean, image?: Screenshot) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          decline = undefined;
          if (!stopped) review(null);
          resolve({ allow, image });
        }
        decline = () => finish(false);
        review({ ...details, decide: finish });
      });
      check();
      if (!decision.allow) throw new Error("Chrome action declined.");
      return decision.image;
    }

    if (!command) throw new Error("Invalid Chrome action.");
    const manual = mode() === "Manual";
    if (!until && mode() === "Unattended") throw new Error("Confirm an unattended run first.");
    if (command.action === "tabs") {
      if (manual) await ask({ verb: "List shared tabs" });
      await claim();
      const list = await tabs.describe();
      note(list.length === 1 ? "Checked 1 tab" : "Checked " + list.length + " tabs");
      return {
        tabs: list, mode: mode(),
        ...(until && { remaining: runActions - count, expires: new Date(until).toISOString(),
          limits: "Only approved pages, discovered same-site paths, navigation and disclosure controls, and empty text fields. No new permissions, screenshots, submits or replacements." }),
      };
    }
    if (command.action === "open") {
      const u = site(command.url, book.origin);
      if (!u) throw new Error("Chrome can't share the URL.");
      const granted = await chrome.permissions.contains(hostAccess(u.href));
      // Only a still-shared page can authorize following a link. Check again
      // after the round trip to the server in case the tab moved or navigated.
      const source = !manual && granted ? links.get(u.href) : undefined;
      const automatic = source && tabs.trusted(source) && await tabs.current(source);
      if (!automatic) await ask({ verb: "Open tab", site: u.origin, target: u.href, grant: granted ? undefined : u.href });
      await claim();
      if (automatic) await tabs.assert(source);
      const tab = await tabs.open(u.href, active);
      note("Opened " + u.hostname, tab);
      return { tab, site: u.origin };
    }

    const s = await tabs.snapshot(command.tab, "frame" in command ? command.frame : undefined);
    const url = new URL(pageUrl(s));
    const granted = await chrome.permissions.contains(hostAccess(url.href));
    const access = !tabs.trusted(s) || !granted;
    const details = { site: url.origin, tab: s.tab, ...(s.frame && { parent: new URL(s.url).origin }) };
    if (command.action === "screenshot") {
      if (access) throw new Error("Share the page before requesting a screenshot.");
      const saved = tabs.attachment;
      let image: Screenshot | undefined;
      if (saved && saved.tab.tab === s.tab) {
        tabs.attachment = undefined;
        await tabs.assert(saved.tab);
        image = saved.image;
      } else {
        if (until) throw new Error("Screenshots require a preview in the side panel.");
        image = await ask({ ...details, verb: "Share screenshot", preview: s });
      }
      if (!image || image.tab !== s.tab) throw new Error("Screenshot missing.");
      await claim();
      await tabs.assert(s);
      if (!tabs.trusted(s) || !await chrome.permissions.contains(hostAccess(s.url))) throw new Error("Site access removed.");
      note("Shared screenshot of " + url.hostname, s.tab);
      return image;
    }
    if (command.action === "frames") {
      if (access || manual) await ask({ ...details, verb: "List frames", grant: granted ? undefined : s.url, allow: access ? "Share tab" : undefined });
      if (access) await tabs.permit(s);
      await claim();
      const frames = await tabs.frames(s);
      note("Listed frames on " + url.hostname, s.tab);
      return { tab: s.tab, frames };
    }
    let control = "";
    if (command.action === "click" || command.action === "fill") {
      if (access) throw new Error("Read the tab before editing.");
      const { target } = await tabs.page(s, { op: "preview", command, ticket: id });
      if (!target) throw new Error("Control no longer available.");
      control = target.label;
      if (!until) await ask({ ...details, verb: command.action === "click" ? "Click" : target.replaces ? "Replace text" : "Fill", target: target.label + (target.link ? "\n" + target.link : ""), ...(command.action === "fill" ? { text: command.text } : {}) });
    } else if (access || manual) {
      const verb = command.action === "read" ? (s.frame ? "Read frame" : "Read page") : command.action === "scroll" ? "Scroll " + command.direction : "Highlight";
      await ask({ ...details, verb, grant: granted ? undefined : url.href,
        allow: access ? (s.frame ? "Share frame" : "Share tab") : undefined });
      if (access) await tabs.permit(s);
    }
    await claim();
    const result = await tabs.page(s, { op: "run", command, ticket: id });
    if (command.action === "read") {
      await tabs.assert(s);
      for (const control of result.controls || []) {
        if (!s.frame && control.link?.startsWith(url.origin + "/") && !control.link.includes("[redacted]")) {
          links.set(control.link, s);
          if (links.size > 250) links.delete(links.keys().next().value!);
        }
      }
    }
    const verb = { read: "Read", scroll: "Scrolled", highlight: "Highlighted on", click: "Clicked", fill: "Filled" }[command.action];
    note(verb + " " + (control || (s.frame ? url.hostname : s.title) || url.hostname), s.tab);
    return { tab: s.tab, ...(s.frame && { frame: s.frame.ref }), ...result };
  }

  async function readRequests() {
    while (!stopped) {
      if (until && (Date.now() >= until || count >= runActions)) throw new Error("Unattended limit reached.");
      const { request } = await book.channel(post, client, "next");
      if (stopped || !request) continue;
      count++;
      let result: string;
      try {
        result = JSON.stringify(await run(request));
        if (result.length > (request.command.action === "screenshot" ? maxScreenshot : 64000)) throw new Error("Page result too large.");
      } catch (e) {
        if (stopped) return;
        note(e.message, undefined, true);
        await book.channel(post, client, "refuse", request.id, e.message).catch(() => {});
        continue;
      }
      if (!stopped) await book.channel(post, client, "answer", request.id, result);
    }
  }

  function close() {
    if (stopped) return;
    stopped = true;
    decline?.();
    review(null);
    void book.channel(post, client, "close").catch(() => {});
  }
  void readRequests().catch((e) => {
    if (!stopped) {
      close();
      fail(e);
    }
  });
  return close;
}
