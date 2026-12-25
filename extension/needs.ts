// What waits for the person on a web page, shown on that page as a card (card.tsx). The hub says what waits, and on which
// pages; which tabs those are is worked out here (placed.ts), and the hub never hears what's open in Chrome. This runs in
// the worker, which Chrome stops and starts as it likes: what's known is in chrome.storage.session, where the cards read
// it too.
import type { PageNeeds } from "../plugin/shared/chrome.ts";
import { sameWebPage } from "../plugin/shared/web-page.ts";
import { Book, BookError, pause } from "./connection.ts";
import { saved } from "./account.ts";
import { cardUrl, lastThread, tabOf } from "./home.ts";
import { placeCard } from "./host.ts";
import { placed } from "./placed.ts";
import type { Placed } from "./placed.ts";

export interface Needs extends PageNeeds, Placed {
  // The connection they came by.
  profile: string;
}
const none: Needs = { needs: [], working: [], rev: "", profile: "", on: {}, cards: {} };
const kept = async () => (await chrome.storage.session.get<{ needs?: Needs }>("needs")).needs || none;

// How long after the last sign of an agent or a person in the browser there may be something to hear of.
const LATELY = 60_000;
// An agentbook from before this has nothing to say: asked again after a while, in case there's a newer one.
const OLD = 10 * 60_000;

// `changed`: what waits with no card in front, each by the title of a tab that has it: that's behind another, or its page
// takes no card.
export function watchNeeds(changed: (unseen: string[]) => void) {
  let until = 0;
  let quiet = 0;
  let listening = false;
  let line: Promise<unknown> = Promise.resolve();
  // The active tabs whose page took no card.
  const bare = new Set<number>();

  // One at a time, each from what the last one kept. `next`: what the hub says now. `left`: a tab whose person went
  // somewhere else.
  function draw(next?: Partial<Needs>, left?: number): Promise<Needs> {
    const drawn = line.then(async () => {
      const was = await kept();
      const s = { ...was, ...next };
      if (left) s.on = Object.fromEntries(Object.entries(was.on).filter(([tab]) => Number(tab) !== left));
      if (!s.needs.length && !was.needs.length) {
        if (next) await chrome.storage.session.set({ needs: { ...s, on: {}, cards: {} } });
        changed([]);
        return s;
      }
      const tabs = await chrome.tabs.query({ windowType: "normal", url: ["http://*/*", "https://*/*"] });
      Object.assign(s, placed(tabs, s, s.on, await panels(s.profile)));
      await chrome.storage.session.set({ needs: s });
      const shows = tabs.filter((t) => s.cards[t.id!]);
      const tell = () => {
        const seen = new Set(shows.filter((t) => t.active && !bare.has(t.id!)).map((t) => s.cards[t.id!]));
        changed(Object.values(Object.fromEntries(shows.map((t) => [s.cards[t.id!], t.title || ""]).filter(([key]) => !seen.has(key)))));
      };
      tell();
      for (const { id } of shows.filter((t) => t.active)) void place(id!).then((there) => {
        if (there ? bare.delete(id!) : !bare.has(id!) && bare.add(id!)) tell();
      });
      return s;
    });
    line = drawn.catch(() => {});
    return drawn;
  }
  const place = (tabId: number) =>
    chrome.scripting.executeScript({ target: { tabId }, func: placeCard, args: [cardUrl()] }).then(([r]) => !!r?.result, () => false);

  // The thread each open panel shows, by the panel's tab.
  async function panels(profile: string) {
    const open = await chrome.runtime.getContexts({ contextTypes: ["SIDE_PANEL" as chrome.runtime.ContextType.SIDE_PANEL] });
    const tabs = open.map((c) => tabOf(c.documentUrl!));
    return new Map(await Promise.all(tabs.map(async (tab) => [tab, await lastThread(tab, profile)] as const)));
  }

  // Asks the hub for as long as there may be something to hear of: while an agent is in a browser, a card is in front, or
  // something changed a moment ago. Each answer that brings nothing new takes the hub 20 seconds, which is less than
  // Chrome gives a worker with nothing to do.
  async function listen() {
    if (listening || Date.now() < quiet) return;
    listening = true;
    let known: string | undefined;
    let failed = 0;
    try {
      for (;;) {
        const profile = await saved();
        if (!profile) return void await draw(none);
        let s: Needs;
        try {
          const next = await new Book(profile, chrome.windows.WINDOW_ID_NONE).needs(known);
          if ((await saved())?.id !== profile.id) continue;
          s = await draw({ ...next, profile: profile.id });
          known = s.rev;
          failed = 0;
        } catch (e) {
          // One from before this refuses the call. What else goes wrong is over in a while.
          if (e instanceof BookError && e.status >= 400 && e.status < 500) return void (quiet = Date.now() + OLD);
          await pause(Math.min(25_000, 1000 * 2 ** ++failed));
          s = await kept();
        }
        if (s.working.length) until = Math.max(until, Date.now() + LATELY);
        if (Date.now() > until && !await inFront(s)) return;
      }
    } finally { listening = false; }
  }
  async function inFront({ cards }: Needs) {
    if (!Object.keys(cards).length) return false;
    const w = await chrome.windows.getLastFocused({ populate: true });
    return w.focused && !!w.tabs?.some((t) => t.active && cards[t.id!]);
  }

  const look = (left?: number) => {
    until = Math.max(until, Date.now() + LATELY);
    draw(undefined, left).catch(() => {});
    void listen();
  };
  chrome.tabs.onActivated.addListener(() => look());
  chrome.tabs.onRemoved.addListener(() => look());
  chrome.tabs.onUpdated.addListener((_, change) => { if (change.url || change.status === "complete") look(); });
  chrome.windows.onFocusChanged.addListener((id) => { if (id !== chrome.windows.WINDOW_ID_NONE) look(); });
  chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, transitionType, transitionQualifiers }) => {
    if (frameId) return;
    // From the address bar or a bookmark, the person goes somewhere else. A link, a form or a redirect goes on.
    const elsewhere = transitionQualifiers.includes("from_address_bar") || ["typed", "auto_bookmark", "keyword", "generated"].includes(transitionType);
    look(elsewhere ? tabId : undefined);
  });
  // From Chrome 142. An open panel says which thread it has (home.ts).
  chrome.sidePanel.onClosed?.addListener(() => look());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && Object.keys(changes).some((k) => k.startsWith("thread:"))) look();
    if (area !== "local" || !changes.connection) return;
    quiet = 0;
    void draw(none);
    look();
  });

  // A link in agentbook to a page something waits on goes to the tab that has it, with what its agent did there.
  chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
    const [profile, from, to] = await Promise.all([saved(), chrome.tabs.get(sourceTabId), chrome.tabs.get(tabId)]);
    if (!profile || !to.active || !from.url || new URL(from.url).origin !== profile.origin) return;
    const next = await new Book(profile, from.windowId).needs();
    const { on, needs } = await draw({ ...next, profile: profile.id });
    const there = needs.filter((n) => n.pages.some((p) => sameWebPage(p.url, url)));
    const has = Object.keys(on).map(Number).filter((id) => id !== tabId && there.some((n) => on[id].includes(n.key)));
    const tab = has.find((id) => there.some((n) => n.pages.some((p) => p.tab === id))) || has[0];
    if (!tab) return;
    const { windowId } = await chrome.tabs.update(tab, { active: true }) || from;
    await chrome.windows.update(windowId, { focused: true });
    await chrome.tabs.remove(tabId);
  });
  look();
}
