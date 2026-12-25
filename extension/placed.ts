// Which tabs show what waits on a web page, and which one each shows. Pure, for the worker (needs.ts) and its test
// (test/web-pages.ts).
import type { PageNeeds } from "../plugin/shared/chrome.ts";
import type { WebPage } from "../plugin/shared/types.ts";
import { sameWebPage, sameWebSite } from "../plugin/shared/web-page.ts";

export interface Placed {
  // What each tab is about, by the tab's id and what waits' keys.
  on: Record<number, string[]>;
  // The one each tab shows, if any.
  cards: Record<number, string>;
}
interface Tab {
  id?: number;
  url?: string;
}
// Which tabs each belongs on: the one its agent was in, by Chrome's id for the tab, while that's on the same site, and
// any that's on that page. A tab it was on already (`was`) keeps it, as the page changes with a sign-in, or a link. One
// at a time, the one that has waited longest first; none where an agent is at work, whose clicks Chrome can't tell from
// its person's, and not the one of the thread in the tab's own panel (`panels`), which has it already.
export function placed(tabs: Tab[], { needs, working }: Pick<PageNeeds, "needs" | "working">, was: Placed["on"] = {}, panels = new Map<number, string | undefined>()): Placed {
  const isOn = (p: WebPage, t: Tab) => (p.tab === t.id && sameWebSite(p.url, t.url)) || sameWebPage(p.url, t.url);
  const on: Placed["on"] = {}, cards: Placed["cards"] = {};
  for (const t of tabs) {
    const id = t.id!;
    const here = needs.filter((n) => was[id]?.includes(n.key) || n.pages.some((p) => isOn(p, t)));
    if (!here.length) continue;
    on[id] = here.map((n) => n.key);
    const first = here.find((n) => n.thread.id !== panels.get(id));
    if (first && !working.some((p) => (p.tab ? p.tab === id : sameWebPage(p.url, t.url)))) cards[id] = first.key;
  }
  return { on, cards };
}
