import { useEffect, useState } from "react";
import type { Book } from "./connection.ts";
import { bookTab, Tabs } from "./tabs.ts";

// The web page that was in front last. A panel stays in one window, and keeps
// the page as threads come and go.
let last: number | undefined;

export function useTabs(book: Book, windowId: number) {
  const [tabs] = useState(() => new Tabs(windowId, book.origin));
  const [list, setList] = useState<chrome.tabs.Tab[]>([]);
  const [, update] = useState(0);
  const changed = () => update((x) => x + 1);

  useEffect(() => {
    let disposed = false;
    let version = 0;
    async function refresh() {
      const own = ++version;
      const all = await chrome.tabs.query({ windowId });
      if (disposed || version !== own) return;
      const active = all.find((t) => t.active);
      if (active && tabs.usable(active)) last = active.id;
      setList(all);
    }
    const unobserve = tabs.observe(refresh);
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onCreated.addListener(refresh);
    chrome.tabs.onAttached.addListener(refresh);
    void refresh();
    return () => {
      disposed = true;
      chrome.tabs.onActivated.removeListener(refresh);
      chrome.tabs.onCreated.removeListener(refresh);
      chrome.tabs.onAttached.removeListener(refresh);
      unobserve();
      tabs.dispose();
    };
  }, [book, windowId, tabs]);

  // With Agentbook in front (the person reads a thread there, or it signs a
  // request), the page before it stays the current one. A panel that opened
  // there takes the newest by Chrome's dates: when a tab came to the front, or
  // was opened behind another.
  const web = list.filter((t) => tabs.usable(t));
  const active = list.find((t) => t.active);
  const before = () => web.find((t) => t.id === last) || web.filter((t) => t.lastAccessed).sort((a, b) => b.lastAccessed! - a.lastAccessed!)[0];
  const current = active && (bookTab(active, book.origin) ? before() : web.find((t) => t.id === active.id));
  // Why there's no page to point to or take a screenshot of.
  const none = current ? "" : web.length ? `Can't read “${active?.title || "the tab"}”. Open a web page.` : "No web tabs in the window.";
  return { tabs, web, current, none, changed };
}
