// A side-panel conversation has one live reader. Auto reads the panel's own
// tab, organizes the window's and follows known links; reading any other tab,
// edits, new URLs and closing ask. Clicks and edits can be allowed for good on a
// site.
import { browserAction, eachTime, maxScreenshot } from "../plugin/shared/browser.ts";
import type { BrowserRequest, Screenshot } from "../plugin/shared/browser.ts";
import type { Book } from "./connection.ts";
import type { Tabs, Snapshot } from "./tabs.ts";
import { site, pageUrl, documentOf, siteAccess, tabName } from "./tabs.ts";
import { pause } from "./account.ts";
import { allowAlways, alwaysOn } from "./always.ts";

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
  // Makes the yes good for the site from now on (always.ts).
  always?: () => Promise<unknown>;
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
  tabs: Tabs;
  post: string;
  mode: () => Mode;
  until?: number;
  review: (review: Review | null) => void;
  log: (entry: Activity) => void;
  fail: (e: Error) => void;
}

const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");

export function listen({ book, tabs, post, mode, until, review, log, fail }: Actions) {
  const client = crypto.randomUUID();
  const links = new Map<string, Snapshot>();
  // Pages of other tabs the person let the agent read this turn. A yes is for the page as loaded, never its site: another
  // address, a reload or a frame inside asks again.
  const shared = new Set<string>();
  let stopped = false;
  let actions = 0;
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
        function finish(allow: boolean, image?: Screenshot) {
          if (settled) return;
          settled = true;
          decline = undefined;
          if (!stopped) review(null);
          resolve({ allow, image });
        }
        decline = () => finish(false);
        void pause(Math.max(0, deadline - Date.now())).then(decline);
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
      if (manual) await ask({ verb: "List tabs" });
      await claim();
      const { tabs: list, groups } = await tabs.describe();
      const always = (await alwaysOn(book.id)).filter((site) => list.some((t) => t.site === site));
      note("Checked " + count(list.length, "tab"));
      return {
        tabs: list, groups, mode: mode(),
        ...(until && { remaining: runActions - actions, expires: new Date(until).toISOString(),
          limits: "Only the listed tabs on their sites, discovered same-site paths, navigation and disclosure controls, empty text fields and tab groups. No new permissions, screenshots, submits, replacements or closing tabs." }),
        ...(!until && !manual && { limits: "The active tab is open to you. Reading any other tab, one you opened included, asks the person first: read only the ones the task needs."
          + (always.length ? " Clicks and text ask too, except on " + always.join(", ") + ", where the person always allows them. There: " + eachTime : " Clicks and text ask too, so don't ask about one with ab_ask as well.") }),
      };
    }
    if (command.action === "group" || command.action === "ungroup" || command.action === "close") {
      const picked = await tabs.pick(command.tabs);
      const names = picked.map(tabName).join("\n");
      const n = count(picked.length, "tab");
      if (command.action === "close") await ask({ verb: "Close " + n, target: names, allow: "Close" });
      else if (manual) await ask({ verb: command.action === "group" ? "Group " + (picked.length ? n : "tabs") : "Ungroup " + n, target: names || (command.action === "group" ? command.title : undefined) });
      await claim();
      if (command.action === "close") {
        await tabs.close(command.tabs);
        note("Closed " + n);
        return { closed: command.tabs };
      }
      if (command.action === "ungroup") {
        await tabs.ungroup(command.tabs);
        note("Ungrouped " + n);
        return { ungrouped: command.tabs };
      }
      const { tabs: ids, group: to, action: _, ...change } = command;
      const group = await tabs.group(ids, to, change);
      note(ids.length ? "Grouped " + n + (command.title ? " as " + command.title : "") : "Updated " + (command.title || "group"), ids[0]);
      return { group, tabs: ids };
    }
    if (command.action === "open") {
      const u = site(command.url, tabs.books);
      if (!u) throw new Error("Chrome can't open the URL.");
      const granted = await siteAccess(u.href);
      // Only a page that's still there, unchanged, can authorize following a
      // link. Check again after the round trip in case the tab navigated.
      const source = !manual && granted ? links.get(u.href) : undefined;
      const automatic = source && await tabs.current(source);
      if (!automatic) await ask({ verb: "Open tab", site: u.origin, target: u.href, grant: granted ? undefined : u.href });
      await claim();
      if (automatic) await tabs.assert(source);
      const tab = await tabs.open(u.href, active);
      note("Opened " + u.hostname, tab);
      return { tab, site: u.origin };
    }

    const s = await tabs.snapshot(command.tab, "frame" in command ? command.frame : undefined);
    const url = new URL(pageUrl(s));
    const other = s.tab !== tabs.home;
    const page = [documentOf(s), s.version, url.href].join(" ");
    const free = !manual && (!!until || !other || shared.has(page));
    const details = { site: url.origin, tab: s.tab, ...(other && { target: s.title }), ...(s.frame && { parent: new URL(s.url).origin }) };
    const verb = { read: s.frame ? "Read frame" : "Read page", scroll: "Scroll", highlight: "Highlight", frames: "List frames",
      screenshot: "Share screenshot", click: "Click", fill: "Fill" }[command.action];
    // Chrome can withhold a site from the extension. Ask Chrome for the site
    // once, with the person's click on the approval.
    let asked = false;
    if (!await siteAccess(url.href)) {
      await ask({ ...details, verb, grant: url.href });
      asked = true;
    }
    if (command.action === "screenshot") {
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
      if (!await siteAccess(s.url)) throw new Error("Site access removed.");
      note("Shared screenshot of " + url.hostname, s.tab);
      return image;
    }
    if (command.action === "frames") {
      if (!free && !asked) await ask({ ...details, verb });
      await claim();
      const frames = await tabs.frames(s);
      note("Listed frames on " + url.hostname, s.tab);
      return { tab: s.tab, frames };
    }
    let control = "";
    if (command.action === "click" || command.action === "fill") {
      const { target } = await tabs.page(s, { op: "preview", command, ticket: id });
      if (!target) throw new Error("Control no longer available.");
      control = target.label;
      // Never for good: a button that asks each time (graveWords in page.ts), a link to another site, and what another site
      // has embedded. In Manual, everything asks.
      const keeps = !manual && !target.grave && (!target.link || target.link.startsWith(url.origin + "/")) && (!s.frame || new URL(s.url).origin === url.origin);
      if (!until && !(keeps && (await alwaysOn(book.id)).includes(url.origin))) await ask({
        ...details, verb: command.action === "click" ? "Click" : target.replaces ? "Replace text" : "Fill", target: target.label + (target.link ? "\n" + target.link : ""), ...(command.action === "fill" ? { text: command.text } : {}),
        ...(keeps && { always: () => allowAlways(book.id, url.origin) }),
      });
    } else if (!free && !asked) {
      await ask({ ...details, verb: command.action === "scroll" ? "Scroll " + command.direction : verb, ...(!manual && command.action === "read" && { allow: "Allow" }) });
    }
    if (command.action === "read" && other) shared.add(page);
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
    const done = { read: "Read", scroll: "Scrolled", highlight: "Highlighted on", click: "Clicked", fill: "Filled" }[command.action];
    note(done + " " + (control || (s.frame ? url.hostname : s.title) || url.hostname), s.tab);
    return { tab: s.tab, ...(s.frame && { frame: s.frame.ref }), ...result };
  }

  async function readRequests() {
    while (!stopped) {
      if (until && (Date.now() >= until || actions >= runActions)) throw new Error("Unattended limit reached.");
      const { request } = await book.channel(post, client, "next");
      if (stopped || !request) continue;
      actions++;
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
