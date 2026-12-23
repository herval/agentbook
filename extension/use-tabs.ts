import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Book } from "./connection.ts";
import { Tabs } from "./tabs.ts";

// Whether the person sees the panel. With another tab in front, the panel's page goes on unseen.
function watchShown(changed: () => void) {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
}
export const useShown = () => useSyncExternalStore(watchShown, () => !document.hidden);

// The web tabs of the window the panel's tab is in, and that tab's own page.
export function useTabs(book: Book, windowId: number, home: number) {
  const tabs = useMemo(() => new Tabs(windowId, book.origin, home), [book, windowId, home]);
  const [list, setList] = useState<chrome.tabs.Tab[]>([]);
  const [, update] = useState(0);
  const changed = () => update((x) => x + 1);

  useEffect(() => {
    let disposed = false;
    let version = 0;
    async function refresh() {
      const own = ++version;
      const all = await chrome.tabs.query({ windowId });
      if (!disposed && version === own) setList(all);
    }
    const unobserve = tabs.observe(refresh);
    chrome.tabs.onCreated.addListener(refresh);
    chrome.tabs.onAttached.addListener(refresh);
    void refresh();
    return () => {
      disposed = true;
      chrome.tabs.onCreated.removeListener(refresh);
      chrome.tabs.onAttached.removeListener(refresh);
      unobserve();
      tabs.dispose();
    };
  }, [tabs]);

  const web = list.filter((t) => tabs.usable(t));
  const own = list.find((t) => t.id === home);
  const current = web.find((t) => t.id === home);
  // Why there's no page to point to or take a screenshot of.
  const none = current ? "" : `Can't read “${own?.title || "the tab"}”. Open a web page.`;
  return { tabs, web, title: own?.title || "", current, none, changed };
}
