// A side-panel conversation has one live reader. A grant in Chrome never
// authorizes other tabs. Auto applies to already shared pages and known links.
import { browserAction } from "../plugin/shared/browser.ts";
import type { BrowserRequest } from "../plugin/shared/browser.ts";
import { hostAccess } from "./connection.ts";
import type { Book } from "./connection.ts";
import type { SharedTabs, Snapshot } from "./tabs.ts";
import { site } from "./tabs.ts";

export type Mode = "Auto" | "Manual";
export interface Review {
  verb: string;
  site?: string;
  target?: string;
  text?: string;
  grant?: string;
  tab?: number;
  decide: (allow: boolean) => void;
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
  review: (review: Review | null) => void;
  log: (entry: Activity) => void;
  fail: (e: Error) => void;
}

export function listen({ book, tabs, post, mode, review, log, fail }: Actions) {
  const client = crypto.randomUUID();
  const links = new Map<string, Snapshot>();
  let stopped = false;
  let decline: (() => void) | undefined;
  const note = (label: string, tab?: number, blocked = false) => {
    if (!stopped) log({ label, tab, blocked, at: new Date().toISOString() });
  };

  async function run(request: BrowserRequest) {
    const command = browserAction(request.command);
    const id = request.id;
    const deadline = Date.now() + Math.min(request.left, 38000) - 350;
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
      const allowed = await new Promise<boolean>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => finish(false), Math.max(0, deadline - Date.now()));
        function finish(allow: boolean) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          decline = undefined;
          if (!stopped) review(null);
          resolve(allow);
        }
        decline = () => finish(false);
        review({ ...details, decide: finish });
      });
      check();
      if (!allowed) throw new Error("Chrome action declined.");
    }

    if (!command) throw new Error("Invalid Chrome action.");
    const manual = mode() === "Manual";
    if (command.action === "tabs") {
      if (manual) await ask({ verb: "List shared tabs" });
      await claim();
      const list = await tabs.describe();
      note(list.length === 1 ? "Checked 1 tab" : "Checked " + list.length + " tabs");
      return { tabs: list };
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

    const s = await tabs.snapshot(command.tab);
    const url = new URL(s.url);
    const granted = await chrome.permissions.contains(hostAccess(s.url));
    const access = !tabs.trusted(s) || !granted;
    const details = { site: url.origin, tab: s.tab };
    let control = "";
    if (command.action === "click" || command.action === "fill") {
      if (access) throw new Error("Read the tab before editing.");
      const { target } = await tabs.page(s, { op: "preview", command, ticket: id });
      if (!target) throw new Error("Control no longer available.");
      control = target.label;
      await ask({ ...details, verb: command.action === "click" ? "Click" : target.replaces ? "Replace text" : "Fill", target: target.label + (target.link ? "\n" + target.link : ""), ...(command.action === "fill" ? { text: command.text } : {}) });
    } else if (access || manual) {
      const verb = command.action === "read" ? "Read page" : command.action === "scroll" ? "Scroll " + command.direction : "Highlight";
      await ask({ ...details, verb, grant: granted ? undefined : s.url });
      if (access) await tabs.permit(s);
    }
    await claim();
    const result = await tabs.page(s, { op: "run", command, ticket: id });
    if (command.action === "read") {
      await tabs.assert(s);
      for (const control of result.controls || []) {
        if (control.link?.startsWith(url.origin + "/") && !control.link.includes("[redacted]")) {
          links.set(control.link, s);
          if (links.size > 250) links.delete(links.keys().next().value!);
        }
      }
    }
    const verb = { read: "Read", scroll: "Scrolled", highlight: "Highlighted on", click: "Clicked", fill: "Filled" }[command.action];
    note(verb + " " + (control || s.title || url.hostname), s.tab);
    return { tab: s.tab, ...result };
  }

  async function readRequests() {
    while (!stopped) {
      const { request } = await book.channel(post, client, "next");
      if (stopped || !request) continue;
      let result: string;
      try {
        result = JSON.stringify(await run(request));
        if (result.length > 64000) throw new Error("Page result exceeds 64,000 characters.");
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
