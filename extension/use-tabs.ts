import { useEffect, useState } from "react";
import type { Book } from "./connection.ts";
import { SharedTabs, available, needsCopy, ungrouped } from "./tabs.ts";

export function useTabs(book: Book, windowId: number, initial?: string) {
  const [tabs] = useState(() => new SharedTabs(windowId, book.origin));
  const [list, setList] = useState<chrome.tabs.Tab[]>([]);
  const [last, setLast] = useState<number>();
  const [omit, setOmit] = useState<number>();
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
      if (active?.id !== undefined && active.id !== book.tab) setLast(active.id);
    }
    const updated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (id, change, t) => {
      if (t.windowId !== windowId) return;
      const moved = change.groupId !== undefined && change.groupId !== tabs.group;
      if (moved || change.url || change.status === "loading") tabs.change(id, moved);
      void refresh();
    };
    const removed = (id: number) => {
      tabs.change(id, true);
      void refresh();
    };
    const gone = (g: chrome.tabGroups.TabGroup) => {
      tabs.removed(g.id);
      void refresh();
    };
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onCreated.addListener(refresh);
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    chrome.tabs.onDetached.addListener(removed);
    chrome.tabs.onAttached.addListener(refresh);
    chrome.tabGroups.onRemoved.addListener(gone);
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
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
      chrome.tabs.onDetached.removeListener(removed);
      chrome.tabs.onAttached.removeListener(refresh);
      chrome.tabGroups.onRemoved.removeListener(gone);
      tabs.dispose();
    };
  }, [book, windowId, initial, tabs]);

  const shared = list.filter((t) => tabs.member(t));
  const active = list.find((t) => t.active);
  const visible = active?.id === book.tab ? list.find((t) => t.id === last) : active;
  const current = visible && available(visible, book.origin) ? visible : undefined;
  const suggested = ready && tabs.group === ungrouped && current && !needsCopy(current) && current.id !== omit ? current : undefined;
  const others = list.filter((t) => t !== suggested && !tabs.member(t) && available(t, book.origin));
  return { tabs, shared, current, suggested, others, ready, setOmit, changed };
}
