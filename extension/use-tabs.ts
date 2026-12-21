import { useEffect, useState } from "react";
import type { Book } from "./connection.ts";
import { Tabs } from "./tabs.ts";

export function useTabs(book: Book, windowId: number) {
  const [tabs] = useState(() => new Tabs(windowId, book.origin));
  const [list, setList] = useState<chrome.tabs.Tab[]>([]);
  const [last, setLast] = useState<number>();
  const [, update] = useState(0);
  const changed = () => update((x) => x + 1);

  useEffect(() => {
    let disposed = false;
    let version = 0;
    async function refresh() {
      const own = ++version;
      const all = await chrome.tabs.query({ windowId });
      if (disposed || version !== own) return;
      setList(all);
      const active = all.find((t) => t.active);
      if (active?.id !== undefined && !active.url?.startsWith(book.origin + "/")) setLast(active.id);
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

  // The Agentbook tab is in front while it signs a request. The page before
  // it stays the current one.
  const web = list.filter((t) => tabs.usable(t));
  const active = list.find((t) => t.active);
  const visible = active?.url?.startsWith(book.origin + "/") ? list.find((t) => t.id === last) : active;
  const current = visible && tabs.usable(visible) ? visible : undefined;
  return { tabs, web, current, changed };
}
