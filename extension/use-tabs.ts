import { useEffect, useState } from "react";
import type { Book } from "./connection.ts";
import { SharedTabs, available, needsCopy } from "./tabs.ts";

export function useTabs(book: Book, windowId: number, initial?: string) {
  const [tabs] = useState(() => new SharedTabs(windowId, book.origin));
  const [list, setList] = useState<chrome.tabs.Tab[]>([]);
  const [last, setLast] = useState<number>();
  const [ready, setReady] = useState(!initial);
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
    const load = async () => {
      if (initial) await tabs.bind(book.user!, initial);
      await refresh();
      if (!disposed) setReady(true);
    };
    void load();
    return () => {
      disposed = true;
      chrome.tabs.onActivated.removeListener(refresh);
      chrome.tabs.onCreated.removeListener(refresh);
      chrome.tabs.onAttached.removeListener(refresh);
      unobserve();
      tabs.dispose();
    };
  }, [book, windowId, initial, tabs]);

  const shared = list.filter((t) => tabs.member(t));
  const active = list.find((t) => t.active);
  const visible = active?.url?.startsWith(book.origin + "/") ? list.find((t) => t.id === last) : active;
  const current = visible && available(visible, book.origin) ? visible : undefined;
  const suggested = ready && tabs.suggestActive && current && !needsCopy(current) ? current : undefined;
  const others = list.filter((t) => t !== suggested && !tabs.member(t) && available(t, book.origin));
  return { tabs, shared, current, suggested, others, ready, changed };
}
